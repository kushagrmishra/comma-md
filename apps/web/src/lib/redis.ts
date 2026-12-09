import { Queue } from "bullmq";
import Redis from "ioredis";
import {
  QUEUE_NAMES,
  type ConvertJobData,
  type PreflightJobData,
} from "@comma-md/shared";
import { getEnv } from "./env";

const globalForRedis = globalThis as unknown as {
  commaMdRedis?: Redis;
  commaMdPreflightQueue?: Queue<PreflightJobData>;
  commaMdConvertQueue?: Queue<ConvertJobData>;
};

export function getRedis(): Redis | null {
  const env = getEnv();
  if (!env.REDIS_URL) {
    return null;
  }
  if (!globalForRedis.commaMdRedis) {
    globalForRedis.commaMdRedis = new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      lazyConnect: true,
      tls: env.REDIS_URL.startsWith("rediss://") ? {} : undefined,
    });
  }
  return globalForRedis.commaMdRedis;
}

export function createRedisSubscriber(): Redis | null {
  const env = getEnv();
  if (!env.REDIS_URL) {
    return null;
  }
  return new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    tls: env.REDIS_URL.startsWith("rediss://") ? {} : undefined,
  });
}

export function getPreflightQueue(): Queue<PreflightJobData> | null {
  const redis = getRedis();
  if (!redis) return null;
  if (!globalForRedis.commaMdPreflightQueue) {
    globalForRedis.commaMdPreflightQueue = new Queue<PreflightJobData>(
      QUEUE_NAMES.PREFLIGHT,
      {
        connection: redis,
        defaultJobOptions: {
          removeOnComplete: 500,
          removeOnFail: 500,
          attempts: 2,
        },
      },
    );
  }
  return globalForRedis.commaMdPreflightQueue;
}

export function getConvertQueue(): Queue<ConvertJobData> | null {
  const redis = getRedis();
  if (!redis) return null;
  if (!globalForRedis.commaMdConvertQueue) {
    globalForRedis.commaMdConvertQueue = new Queue<ConvertJobData>(
      QUEUE_NAMES.CONVERT,
      {
        connection: redis,
        defaultJobOptions: {
          removeOnComplete: 1000,
          removeOnFail: 1000,
          attempts: 2,
          backoff: {
            type: "exponential",
            delay: 2000,
          },
        },
      },
    );
  }
  return globalForRedis.commaMdConvertQueue;
}
