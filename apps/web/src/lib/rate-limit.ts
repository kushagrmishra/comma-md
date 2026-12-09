import { CommaMdError } from "@comma-md/shared";
import { prisma } from "@comma-md/db";
import { getEnv } from "./env";
import { getRedis } from "./redis";

const TOKEN_BUCKET_LUA = `
local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local refill_per_sec = tonumber(ARGV[2])
local now_ms = tonumber(ARGV[3])
local cost = tonumber(ARGV[4])
local ttl_sec = tonumber(ARGV[5])

local data = redis.call("HMGET", key, "tokens", "ts")
local tokens = tonumber(data[1])
local last_ts = tonumber(data[2])

if tokens == nil or last_ts == nil then
  tokens = capacity
  last_ts = now_ms
else
  local elapsed_sec = math.max(0, (now_ms - last_ts) / 1000.0)
  tokens = math.min(capacity, tokens + elapsed_sec * refill_per_sec)
  last_ts = now_ms
end

if tokens < cost then
  local missing = cost - tokens
  local retry_after = math.ceil(missing / math.max(refill_per_sec, 0.001))
  redis.call("HMSET", key, "tokens", tokens, "ts", last_ts)
  redis.call("EXPIRE", key, ttl_sec)
  return {0, math.floor(tokens), retry_after}
end

tokens = tokens - cost
redis.call("HMSET", key, "tokens", tokens, "ts", last_ts)
redis.call("EXPIRE", key, ttl_sec)
return {1, math.floor(tokens), 0}
`;

const memoryBuckets = new Map<
  string,
  { tokens: number; lastTs: number }
>();

function consumeRateLimitTokenMemory(
  bucketKey: string,
  capacity: number,
  refillPerSec: number,
  cost: number,
): { remaining: number } {
  const nowMs = Date.now();
  const entry = memoryBuckets.get(bucketKey);
  let tokens = entry
    ? Math.min(
        capacity,
        entry.tokens + Math.max(0, (nowMs - entry.lastTs) / 1000) * refillPerSec,
      )
    : capacity;

  if (tokens < cost) {
    const retryAfter = Math.ceil(
      (cost - tokens) / Math.max(refillPerSec, 0.001),
    );
    memoryBuckets.set(bucketKey, { tokens, lastTs: nowMs });
    throw new CommaMdError(
      "RATE_LIMITED",
      `Too many requests. Please retry in ${retryAfter}s.`,
      429,
      { retryAfterSec: retryAfter },
    );
  }

  tokens -= cost;
  memoryBuckets.set(bucketKey, { tokens, lastTs: nowMs });
  if (memoryBuckets.size > 5000) {
    const oldestKey = memoryBuckets.keys().next().value;
    if (oldestKey) memoryBuckets.delete(oldestKey);
  }
  return { remaining: Math.floor(tokens) };
}

export async function consumeRateLimitToken(
  bucketKey: string,
  cost = 1,
): Promise<{ remaining: number }> {
  const env = getEnv();
  const capacity = env.RATE_LIMIT_MAX_REQUESTS;
  const refillPerSec = capacity / env.RATE_LIMIT_WINDOW_SEC;
  const ttlSec = Math.max(env.RATE_LIMIT_WINDOW_SEC * 2, 120);

  const redis = getRedis();
  if (!redis) {
    return consumeRateLimitTokenMemory(bucketKey, capacity, refillPerSec, cost);
  }

  const raw = (await redis.eval(
    TOKEN_BUCKET_LUA,
    1,
    `comma-md:rl:${bucketKey}`,
    String(capacity),
    String(refillPerSec),
    String(Date.now()),
    String(cost),
    String(ttlSec),
  )) as [number, number, number];

  const allowed = Number(raw[0] ?? 0) === 1;
  const remaining = Number(raw[1] ?? 0);
  const retryAfter = Number(raw[2] ?? 1);

  if (!allowed) {
    throw new CommaMdError(
      "RATE_LIMITED",
      `Too many requests. Please retry in ${retryAfter}s.`,
      429,
      { retryAfterSec: retryAfter },
    );
  }

  return { remaining };
}

export async function enforceClientConcurrencyCap(
  clientIdHash: string,
  incomingCount: number,
  ipHash?: string,
): Promise<void> {
  const env = getEnv();
  const activeCount = await prisma.conversionJob.count({
    where: {
      batch: ipHash
        ? { OR: [{ clientIdHash }, { ipHash }] }
        : { clientIdHash },
      status: { in: ["QUEUED", "PROCESSING"] },
    },
  });

  if (activeCount + incomingCount > env.MAX_CONCURRENT_JOBS_PER_CLIENT) {
    throw new CommaMdError(
      "CONCURRENCY_LIMIT",
      `Fair-use limit reached: ${activeCount} active conversions running (max ${env.MAX_CONCURRENT_JOBS_PER_CLIENT} concurrent per session). Wait for active jobs to finish before queuing more.`,
      429,
      {
        activeCount,
        incomingCount,
        limit: env.MAX_CONCURRENT_JOBS_PER_CLIENT,
      },
    );
  }
}
