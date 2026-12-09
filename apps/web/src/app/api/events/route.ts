import type { NextRequest } from "next/server";
import {
  CommaMdError,
  batchChannelName,
  type JobStatus,
  type RealtimeEvent,
} from "@comma-md/shared";
import { prisma } from "@comma-md/db";
import { resolveClientIdentity } from "@/lib/client-identity";
import { handleApiError } from "@/lib/http";
import { consumeRateLimitToken } from "@/lib/rate-limit";
import { createRedisSubscriber } from "@/lib/redis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const identity = resolveClientIdentity(req);
    await consumeRateLimitToken(`events:${identity.ipHash}`, 1);
    const batchId = req.nextUrl.searchParams.get("batchId");
    if (!batchId) {
      throw new CommaMdError("VALIDATION_ERROR", "Missing batchId.", 400);
    }

    const batch = await prisma.batch.findUnique({
      where: { id: batchId },
      select: { id: true, clientIdHash: true },
    });
    if (!batch || batch.clientIdHash !== identity.clientIdHash) {
      throw new CommaMdError("NOT_FOUND", "Batch not found.", 404);
    }

    const subscriber = createRedisSubscriber();
    const encoder = new TextEncoder();

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let closed = false;

        const safeEnqueue = (chunk: string) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(chunk));
          } catch {
            closed = true;
          }
        };

        if (subscriber) {
          const channel = batchChannelName(batchId);
          const cleanup = async () => {
            if (closed) return;
            closed = true;
            clearInterval(pingTimer);
            await subscriber.unsubscribe(channel).catch(() => {});
            await subscriber.quit().catch(() => {});
            try {
              controller.close();
            } catch {
              // already closed
            }
          };

          const pingTimer = setInterval(() => {
            safeEnqueue(`: ping ${Date.now()}\n\n`);
          }, 15_000);

          req.signal.addEventListener(
            "abort",
            () => {
              void cleanup();
            },
            { once: true },
          );

          subscriber.on("message", (_ch: string, message: string) => {
            safeEnqueue(`event: update\ndata: ${message}\n\n`);
          });

          await subscriber.subscribe(channel);
          safeEnqueue(
            `event: connected\ndata: ${JSON.stringify({ batchId })}\n\n`,
          );
          return;
        }

        // Neon Postgres polling SSE fallback (zero Redis required)
        const lastSnapshots = new Map<string, string>();
        let pollTimer: ReturnType<typeof setInterval> | undefined;

        const pollPostgres = async () => {
          if (closed) return;
          try {
            const [files, jobs] = await Promise.all([
              prisma.uploadedFile.findMany({
                where: { batchId },
                select: {
                  id: true,
                  status: true,
                  isLikelyScanned: true,
                  pageCount: true,
                  errorCode: true,
                  errorMessage: true,
                },
              }),
              prisma.conversionJob.findMany({
                where: { batchId },
                select: {
                  id: true,
                  sourceFileId: true,
                  status: true,
                  progress: true,
                  stage: true,
                  outputName: true,
                  outputSizeBytes: true,
                  isZipOutput: true,
                  durationMs: true,
                  errorCode: true,
                  errorMessage: true,
                },
              }),
            ]);

            for (const f of files) {
              const ev: RealtimeEvent = {
                type: "file.preflight",
                batchId,
                fileId: f.id,
                status: f.status === "REJECTED" ? "REJECTED" : "VALIDATED",
                isLikelyScanned: f.isLikelyScanned,
                pageCount: f.pageCount,
                errorCode: f.errorCode ?? undefined,
                errorMessage: f.errorMessage ?? undefined,
              };
              const sig = JSON.stringify(ev);
              if (
                (f.status === "VALIDATED" || f.status === "REJECTED") &&
                lastSnapshots.get(`f:${f.id}`) !== sig
              ) {
                lastSnapshots.set(`f:${f.id}`, sig);
                safeEnqueue(`event: update\ndata: ${sig}\n\n`);
              }
            }

            for (const j of jobs) {
              const ev: RealtimeEvent = {
                type: "job.update",
                batchId,
                jobId: j.id,
                sourceFileId: j.sourceFileId,
                status: j.status as JobStatus,
                progress: j.progress,
                stage: j.stage,
                outputName: j.outputName ?? undefined,
                outputSizeBytes: j.outputSizeBytes
                  ? Number(j.outputSizeBytes)
                  : undefined,
                isZipOutput: j.isZipOutput,
                durationMs: j.durationMs ?? undefined,
                errorCode: j.errorCode ?? undefined,
                errorMessage: j.errorMessage ?? undefined,
              };
              const sig = JSON.stringify(ev);
              if (lastSnapshots.get(`j:${j.id}`) !== sig) {
                lastSnapshots.set(`j:${j.id}`, sig);
                safeEnqueue(`event: update\ndata: ${sig}\n\n`);
              }
            }
          } catch {
            // keep stream alive on transient DB poll error
          }
        };

        const cleanup = () => {
          if (closed) return;
          closed = true;
          clearInterval(pingTimer);
          if (pollTimer) clearInterval(pollTimer);
          try {
            controller.close();
          } catch {
            // already closed
          }
        };

        const pingTimer = setInterval(() => {
          safeEnqueue(`: ping ${Date.now()}\n\n`);
        }, 15_000);

        req.signal.addEventListener("abort", cleanup, { once: true });
        safeEnqueue(
          `event: connected\ndata: ${JSON.stringify({ batchId })}\n\n`,
        );
        await pollPostgres();
        pollTimer = setInterval(() => {
          void pollPostgres();
        }, 1500);
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (err) {
    return handleApiError(err, "GET /api/events");
  }
}
