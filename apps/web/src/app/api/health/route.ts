import { NextResponse } from "next/server";
import { buildServiceUrl } from "@comma-md/shared";
import { prisma } from "@comma-md/db";
import { getEnv } from "@/lib/env";
import { getRedis } from "@/lib/redis";
import { checkS3Health } from "@/lib/s3";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
    checks.gotenberg = await checkHttpHealth(
      env.GOTENBERG_URL,
      "Gotenberg unreachable",
    );
  }

  if (env.WORKER_URL) {
    checks.worker = await checkHttpHealth(
      env.WORKER_URL,
      "Worker unreachable",
    );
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
