import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import type { NextRequest } from "next/server";
import { ConvertKitError } from "@convertkit/shared";
import { prisma } from "@convertkit/db";
import { resolveClientIdentity } from "@/lib/client-identity";
import { handleApiError } from "@/lib/http";
import { logEvent } from "@/lib/logger";
import { consumeRateLimitToken } from "@/lib/rate-limit";
import { getObjectNodeStream } from "@/lib/s3";
import { createBatchZipNodeStream } from "@/lib/zip-stream";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ batchId: string }> },
) {
  try {
    const identity = resolveClientIdentity(req);
    await consumeRateLimitToken(`batch-zip:${identity.ipHash}`, 2);

    const { batchId } = await context.params;
    const batch = await prisma.batch.findUnique({
      where: { id: batchId },
      include: {
        jobs: {
          orderBy: { createdAt: "asc" },
          include: { sourceFile: true },
        },
      },
    });

    if (!batch || batch.clientIdHash !== identity.clientIdHash) {
      throw new ConvertKitError("NOT_FOUND", "Batch not found.", 404);
    }

    if (batch.expiresAt <= new Date()) {
      throw new ConvertKitError(
        "FILE_EXPIRED",
        "Batch outputs expired after 24 hours.",
        410,
      );
    }

    const completedJobs = batch.jobs.filter(
      (j) => j.status === "DONE" && j.outputKey && j.outputName,
    );
    const failedJobs = batch.jobs.filter((j) => j.status === "FAILED");

    if (completedJobs.length === 0) {
      throw new ConvertKitError(
        "UPLOAD_INCOMPLETE",
        "No completed conversions in this batch are available to archive.",
        409,
      );
    }

    const { stream, abort } = createBatchZipNodeStream({
      batchId: batch.id,
      entries: completedJobs.map((job) => ({
        outputName: job.outputName!,
        openStream: () => getObjectNodeStream(job.outputKey!),
      })),
      failedItems: failedJobs.map((fj) => ({
        sourceName: fj.sourceFile.sanitizedName,
        targetFormat: fj.targetFormat,
        errorCode: fj.errorCode,
        errorMessage: fj.errorMessage,
      })),
      onWarn: (message) => logEvent("warn", "zip.archive_warning", { batchId, message }),
      onError: (err) =>
        logEvent("error", "zip.stream_failed", { batchId, error: err.message }),
    });

    req.signal.addEventListener("abort", abort, { once: true });

    const webStream = Readable.toWeb(
      stream,
    ) as unknown as WebReadableStream<Uint8Array>;

    const shortId = batch.id.slice(0, 8);
    return new Response(webStream as unknown as BodyInit, {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="md-batch-${shortId}.zip"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return handleApiError(err, "GET /api/batches/[batchId]/zip");
  }
}
