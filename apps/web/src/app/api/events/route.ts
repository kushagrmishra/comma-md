import type { NextRequest } from "next/server";
import { ConvertKitError, batchChannelName } from "@convertkit/shared";
import { prisma } from "@convertkit/db";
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
      throw new ConvertKitError("VALIDATION_ERROR", "Missing batchId.", 400);
    }

    const batch = await prisma.batch.findUnique({
      where: { id: batchId },
      select: { id: true, clientIdHash: true },
    });
    if (!batch || batch.clientIdHash !== identity.clientIdHash) {
      throw new ConvertKitError("NOT_FOUND", "Batch not found.", 404);
    }

    const channel = batchChannelName(batchId);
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
        safeEnqueue(`event: connected\ndata: ${JSON.stringify({ batchId })}\n\n`);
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
