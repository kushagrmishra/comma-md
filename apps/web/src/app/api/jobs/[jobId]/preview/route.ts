import type { NextRequest } from "next/server";
import { ConvertKitError } from "@convertkit/shared";
import { prisma } from "@convertkit/db";
import { resolveClientIdentity } from "@/lib/client-identity";
import { handleApiError, jsonOk } from "@/lib/http";
import { consumeRateLimitToken } from "@/lib/rate-limit";
import { readObjectRange } from "@/lib/s3";

export const runtime = "nodejs";

const MAX_PREVIEW_BYTES = 262_144; // 256 KB

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ jobId: string }> },
) {
  try {
    const identity = resolveClientIdentity(req);
    await consumeRateLimitToken(`job-preview:${identity.ipHash}`, 2);

    const { jobId } = await context.params;
    const job = await prisma.conversionJob.findUnique({
      where: { id: jobId },
      include: { batch: true },
    });

    if (!job || job.batch.clientIdHash !== identity.clientIdHash) {
      throw new ConvertKitError("NOT_FOUND", "Conversion job not found.", 404);
    }
    if (job.expiresAt <= new Date()) {
      throw new ConvertKitError("FILE_EXPIRED", "Converted file expired.", 410);
    }
    if (job.status !== "DONE" || !job.outputKey || !job.outputName) {
      throw new ConvertKitError(
        "UPLOAD_INCOMPLETE",
        "Converted Markdown is not ready yet.",
        409,
      );
    }

    const totalBytes = Number(job.outputSizeBytes ?? 0);
    const endByte = Math.max(0, Math.min(totalBytes - 1, MAX_PREVIEW_BYTES - 1));
    const bytes = totalBytes > 0 ? await readObjectRange(job.outputKey, 0, endByte) : new Uint8Array(0);
    const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    const truncated = totalBytes > MAX_PREVIEW_BYTES;

    return jsonOk(
      {
        jobId: job.id,
        filename: job.outputName,
        sizeBytes: totalBytes,
        truncated,
        markdown: text,
      },
      200,
      identity,
    );
  } catch (err) {
    return handleApiError(err, "GET /api/jobs/[jobId]/preview");
  }
}
