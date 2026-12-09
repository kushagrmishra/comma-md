import { NextResponse } from "next/server";
import { buildServiceUrl } from "@comma-md/shared";
import { prisma } from "@comma-md/db";
import { getEnv } from "@/lib/env";
import { getRedis } from "@/lib/redis";
import { checkS3Health } from "@/lib/s3";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  timeoutMessage: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(timeoutMessage)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function checkHttpHealth(
  baseUrl: string,
  unreachableLabel: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(buildServiceUrl(baseUrl, "/health"), {
      signal: AbortSignal.timeout(2500),
    });
    return { ok: res.ok };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : unreachableLabel,
    };
  }
}

function isLocalhostUrl(value: string): boolean {
  return value.includes("localhost") || value.includes("127.0.0.1");
}

export async function GET() {
  const env = getEnv();
  const isProd = process.env.NODE_ENV === "production";
  const checks: Record<string, { ok: boolean; error?: string }> = {};

  const checkPostgres = async () => {
    try {
      await withTimeout(
        prisma.$queryRaw`SELECT 1`,
        3000,
        "Postgres health check timed out",
      );
      checks.postgres = { ok: true };
    } catch (err) {
      checks.postgres = {
        ok: false,
        error: err instanceof Error ? err.message : "DB error",
      };
    }
  };

  const checkRedis = async () => {
    if (isProd && isLocalhostUrl(env.REDIS_URL)) {
      checks.redis = { ok: false, error: "REDIS_URL is not configured" };
      return;
    }
    try {
      const pong = await withTimeout(
        getRedis().ping(),
        2500,
        "Redis health check timed out",
      );
      checks.redis = { ok: pong === "PONG" };
    } catch (err) {
      checks.redis = {
        ok: false,
        error: err instanceof Error ? err.message : "Redis error",
      };
    }
  };

  const checkStorage = async () => {
    if (isProd && isLocalhostUrl(env.S3_ENDPOINT)) {
      checks.storage = { ok: false, error: "S3_ENDPOINT is not configured" };
      return;
    }
    try {
      await withTimeout(
        checkS3Health(),
        2500,
        "Object storage health check timed out",
      );
      checks.storage = { ok: true };
    } catch (err) {
      checks.storage = {
        ok: false,
        error: err instanceof Error ? err.message : "Storage error",
      };
    }
  };

  await Promise.all([
    checkPostgres(),
    checkRedis(),
    checkStorage(),
    ...(env.GOTENBERG_URL
      ? [
          checkHttpHealth(env.GOTENBERG_URL, "Gotenberg unreachable").then(
            (res) => {
              checks.gotenberg = res;
            },
          ),
        ]
      : []),
    ...(env.WORKER_URL
      ? [
          checkHttpHealth(env.WORKER_URL, "Worker unreachable").then((res) => {
            checks.worker = res;
          }),
        ]
      : []),
  ]);

  const coreOk = Boolean(
    checks.postgres?.ok && checks.redis?.ok && checks.storage?.ok,
  );
  return NextResponse.json(
    {
      status: coreOk ? "healthy" : "unhealthy",
      checks,
      timestamp: new Date().toISOString(),
    },
    { status: coreOk ? 200 : 503 },
  );
}
