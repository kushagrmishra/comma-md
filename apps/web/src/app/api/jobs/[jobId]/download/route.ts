import { NextResponse, type NextRequest } from "next/server";
import {
  CommaMdError,
  TargetFormatSchema,
  getMimeTypeForFormat,
} from "@comma-md/shared";
import { prisma } from "@comma-md/db";
import { resolveClientIdentity } from "@/lib/client-identity";
import { handleApiError, jsonOk } from "@/lib/http";
import { consumeRateLimitToken } from "@/lib/rate-limit";
import { createSignedDownloadUrl } from "@/lib/s3";

export const runtime = "nodejs";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ jobId: string }> },
) {
  try {
    const identity = resolveClientIdentity(req);
    await consumeRateLimitToken(`job-download:${identity.ipHash}`, 1);

    const { jobId } = await context.params;
    const job = await prisma.conversionJob.findUnique({
      where: { id: jobId },
      include: { batch: true },
    });

    if (!job || job.batch.clientIdHash !== identity.clientIdHash) {
      throw new CommaMdError("NOT_FOUND", "Conversion job not found.", 404);
    }

    if (job.expiresAt <= new Date()) {
      throw new CommaMdError(
        "FILE_EXPIRED",
        "Converted output expired after 24 hours.",
        410,
      );
    }

    if (job.status !== "DONE" || !job.outputKey || !job.outputName) {
      throw new CommaMdError(
        "UPLOAD_INCOMPLETE",
        "Converted file is not ready for download.",
        409,
      );
    }

    const parsedTarget = TargetFormatSchema.safeParse(job.targetFormat);
    const contentType = job.isZipOutput
      ? "application/zip"
      : parsedTarget.success
        ? getMimeTypeForFormat(parsedTarget.data)
        : "application/octet-stream";

    const url = await createSignedDownloadUrl(
      job.outputKey,
      job.outputName,
      contentType,
    );

    if (req.nextUrl.searchParams.get("redirect") === "1") {
      return NextResponse.redirect(url, 302);
    }

    return jsonOk(
      {
        jobId: job.id,
        filename: job.outputName,
        sizeBytes: job.outputSizeBytes ? Number(job.outputSizeBytes) : null,
        url,
      },
      200,
      identity,
    );
  } catch (err) {
    return handleApiError(err, "GET /api/jobs/[jobId]/download");
  }
}
