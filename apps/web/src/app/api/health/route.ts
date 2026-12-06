import { NextResponse } from "next/server";
import { prisma } from "@convertkit/db";
import { getEnv } from "@/lib/env";
import { getRedis } from "@/lib/redis";
import { checkS3Health } from "@/lib/s3";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const env = getEnv();
  const checks: Record<string, { ok: boolean; error?: string }> = {};

  try {
    await prisma.$queryRaw`SELECT 1`;
    checks.postgres = { ok: true };
  } catch (err) {
    checks.postgres = {
      ok: false,
      error: err instanceof Error ? err.message : "DB error",
    };
  }

  try {
    const pong = await getRedis().ping();
    checks.redis = { ok: pong === "PONG" };
  } catch (err) {
    checks.redis = {
      ok: false,
      error: err instanceof Error ? err.message : "Redis error",
    };
  }

  try {
    await checkS3Health();
    checks.storage = { ok: true };
  } catch (err) {
    checks.storage = {
      ok: false,
      error: err instanceof Error ? err.message : "Storage error",
    };
  }

  if (env.GOTENBERG_URL) {
    try {
      const res = await fetch(`${env.GOTENBERG_URL}/health`, {
        signal: AbortSignal.timeout(2500),
      });
      checks.gotenberg = { ok: res.ok };
    } catch (err) {
      checks.gotenberg = {
        ok: false,
        error: err instanceof Error ? err.message : "Gotenberg unreachable",
      };
    }
  }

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
