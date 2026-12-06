import { Queue } from "bullmq";
import { NextResponse, type NextRequest } from "next/server";
import { QUEUE_NAMES } from "@convertkit/shared";
import { prisma } from "@convertkit/db";
import { getRedis } from "@/lib/redis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const redis = getRedis();
  const queues = [
    QUEUE_NAMES.PREFLIGHT,
    QUEUE_NAMES.CONVERT,
    QUEUE_NAMES.OCR_CHUNK,
    QUEUE_NAMES.OCR_MERGE,
  ] as const;

  const queueDepth: Record<
    string,
    { waiting: number; active: number; delayed: number; failed: number }
  > = {};

  for (const qName of queues) {
    const q = new Queue(qName, { connection: redis });
    try {
      const counts = await q.getJobCounts(
        "waiting",
        "active",
        "delayed",
        "failed",
      );
      queueDepth[qName] = {
        waiting: counts.waiting ?? 0,
        active: counts.active ?? 0,
        delayed: counts.delayed ?? 0,
        failed: counts.failed ?? 0,
      };
    } catch {
      queueDepth[qName] = { waiting: 0, active: 0, delayed: 0, failed: 0 };
    } finally {
      await q.close().catch(() => {});
    }
  }

  const [totalJobs, doneJobs, failedJobs, activeJobs, durations] =
    await Promise.all([
      prisma.conversionJob.count().catch(() => 0),
      prisma.conversionJob.count({ where: { status: "DONE" } }).catch(() => 0),
      prisma.conversionJob.count({ where: { status: "FAILED" } }).catch(() => 0),
      prisma.conversionJob
        .count({ where: { status: { in: ["QUEUED", "PROCESSING"] } } })
        .catch(() => 0),
      prisma.conversionJob
        .findMany({
          where: { status: "DONE", durationMs: { not: null } },
          select: { durationMs: true },
          orderBy: { completedAt: "desc" },
          take: 500,
        })
        .catch(() => []),
    ]);

  const finishedCount = doneJobs + failedJobs;
  const failureRate = finishedCount > 0 ? failedJobs / finishedCount : 0;
  const sortedDurations = durations
    .map((d) => d.durationMs ?? 0)
    .sort((a, b) => a - b);
  const avgDurationMs =
    sortedDurations.length > 0
      ? Math.round(
          sortedDurations.reduce((a, b) => a + b, 0) / sortedDurations.length,
        )
      : 0;
  const p95DurationMs =
    sortedDurations.length > 0
      ? (sortedDurations[Math.floor(sortedDurations.length * 0.95)] ?? 0)
      : 0;

  if (req.nextUrl.searchParams.get("format") === "prometheus") {
    const lines: string[] = [
      "# HELP convertkit_jobs_total Total conversion jobs by status",
      "# TYPE convertkit_jobs_total counter",
      `convertkit_jobs_total{status="done"} ${doneJobs}`,
      `convertkit_jobs_total{status="failed"} ${failedJobs}`,
      `convertkit_jobs_active ${activeJobs}`,
      `convertkit_job_failure_rate ${failureRate.toFixed(4)}`,
      `convertkit_job_duration_avg_ms ${avgDurationMs}`,
      `convertkit_job_duration_p95_ms ${p95DurationMs}`,
    ];
    for (const [name, counts] of Object.entries(queueDepth)) {
      lines.push(`convertkit_queue_waiting{queue="${name}"} ${counts.waiting}`);
      lines.push(`convertkit_queue_active{queue="${name}"} ${counts.active}`);
      lines.push(`convertkit_queue_failed{queue="${name}"} ${counts.failed}`);
    }
    return new NextResponse(lines.join("\n") + "\n", {
      status: 200,
      headers: { "Content-Type": "text/plain; version=0.0.4; charset=utf-8" },
    });
  }

  return NextResponse.json({
    queues: queueDepth,
    jobs: {
      total: totalJobs,
      done: doneJobs,
      failed: failedJobs,
      active: activeJobs,
      failureRate: Number(failureRate.toFixed(4)),
      avgDurationMs,
      p95DurationMs,
    },
    timestamp: new Date().toISOString(),
  });
}
