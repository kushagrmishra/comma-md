import crypto from "node:crypto";
import type { NextRequest } from "next/server";
import {
  CommaMdError,
  CreateJobsBatchSchema,
  RETENTION_HOURS,
  SourceFormatSchema,
  validateConversionPair,
} from "@comma-md/shared";
import { prisma } from "@comma-md/db";
import { resolveClientIdentity } from "@/lib/client-identity";
import { handleApiError, jsonOk } from "@/lib/http";
import { logEvent } from "@/lib/logger";
import {
  consumeRateLimitToken,
  enforceClientConcurrencyCap,
} from "@/lib/rate-limit";
import { getConvertQueue } from "@/lib/redis";
import { createSignedDownloadUrl } from "@/lib/s3";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const identity = resolveClientIdentity(req);
    await consumeRateLimitToken(`jobs-create:${identity.ipHash}`, 2);

    const body: unknown = await req.json();
    const parsed = CreateJobsBatchSchema.parse(body);

    const batch = await prisma.batch.findUnique({
      where: { id: parsed.batchId },
      include: { files: true },
    });
    if (!batch || batch.clientIdHash !== identity.clientIdHash) {
      throw new CommaMdError("NOT_FOUND", "Batch not found.", 404);
    }

    await enforceClientConcurrencyCap(
      identity.clientIdHash,
      parsed.items.length,
      identity.ipHash,
    );

    const fileMap = new Map(batch.files.map((f) => [f.id, f]));
    const now = new Date();
    const expiresAt = new Date(now.getTime() + RETENTION_HOURS * 3600 * 1000);

    const validatedPayloads = parsed.items.map((item) => {
      const file = fileMap.get(item.fileId);
      if (!file) {
        throw new CommaMdError(
          "NOT_FOUND",
          `File ${item.fileId} does not belong to this batch.`,
          404,
        );
      }
      if (file.status !== "UPLOADED" && file.status !== "VALIDATED") {
        throw new CommaMdError(
          "UPLOAD_INCOMPLETE",
          `File "${file.sanitizedName}" is not ready for conversion (status: ${file.status}).`,
          409,
        );
      }
      if (!file.detectedFormat) {
        throw new CommaMdError(
          "UNSUPPORTED_FORMAT",
          `File "${file.sanitizedName}" has no verified format.`,
          422,
        );
      }

      const sourceFormat = SourceFormatSchema.parse(file.detectedFormat);
      const check = validateConversionPair(
        sourceFormat,
        item.targetFormat,
        item.ocrEnabled,
      );
      if (!check.ok) {
        throw new CommaMdError("CONVERSION_NOT_ALLOWED", check.message, 400);
      }

      return {
        jobId: crypto.randomUUID(),
        file,
        sourceFormat,
        targetFormat: item.targetFormat,
        ocrEnabled: item.ocrEnabled,
        ocrLanguage: item.ocrLanguage,
      };
    });

    await prisma.$transaction(
      validatedPayloads.map((p) =>
        prisma.conversionJob.create({
          data: {
            id: p.jobId,
            batchId: batch.id,
            sourceFileId: p.file.id,
            targetFormat: p.targetFormat,
            ocrEnabled: p.ocrEnabled,
            ocrLanguage: p.ocrLanguage,
            status: "QUEUED",
            progress: 0,
            stage: "queued",
            expiresAt,
          },
        }),
      ),
    );

    const queue = getConvertQueue();
    if (queue) {
      await queue.addBulk(
        validatedPayloads.map((p) => ({
          name: `convert:${p.jobId}`,
          data: {
            jobId: p.jobId,
            batchId: batch.id,
            sourceFileId: p.file.id,
            sourceKey: p.file.storageKey,
            sourceFormat: p.sourceFormat,
            sanitizedName: p.file.sanitizedName,
            targetFormat: p.targetFormat,
            ocrEnabled: p.ocrEnabled,
            ocrLanguage: p.ocrLanguage,
          },
          opts: { jobId: p.jobId },
        })),
      );
    }

    logEvent("info", "jobs.batch_enqueued", {
      batchId: batch.id,
      count: validatedPayloads.length,
    });

    return jsonOk(
      {
        batchId: batch.id,
        jobs: validatedPayloads.map((p) => ({
          jobId: p.jobId,
          sourceFileId: p.file.id,
          targetFormat: p.targetFormat,
          ocrEnabled: p.ocrEnabled,
          ocrLanguage: p.ocrLanguage,
          status: "QUEUED",
          progress: 0,
          stage: "queued",
        })),
      },
      201,
      identity,
    );
  } catch (err) {
    return handleApiError(err, "POST /api/jobs");
  }
}

export async function GET(req: NextRequest) {
  try {
    const identity = resolveClientIdentity(req);
    const batchId = req.nextUrl.searchParams.get("batchId");
    if (!batchId) {
      throw new CommaMdError("VALIDATION_ERROR", "Missing batchId.", 400);
    }

    const batch = await prisma.batch.findUnique({
      where: { id: batchId },
      include: {
        files: { orderBy: { createdAt: "asc" } },
        jobs: { orderBy: { createdAt: "asc" } },
      },
    });
    if (!batch || batch.clientIdHash !== identity.clientIdHash) {
      throw new CommaMdError("NOT_FOUND", "Batch not found.", 404);
    }

    const jobsWithUrls = await Promise.all(
      batch.jobs.map(async (job) => {
        let downloadUrl: string | null = null;
        if (
          job.status === "DONE" &&
          job.outputKey &&
          job.outputName &&
          job.expiresAt > new Date()
        ) {
          const contentType = job.isZipOutput
            ? "application/zip"
            : "application/octet-stream";
          downloadUrl = await createSignedDownloadUrl(
            job.outputKey,
            job.outputName,
            contentType,
          );
        }
        return {
          jobId: job.id,
          sourceFileId: job.sourceFileId,
          targetFormat: job.targetFormat,
          ocrEnabled: job.ocrEnabled,
          ocrLanguage: job.ocrLanguage,
          status: job.status,
          progress: job.progress,
          stage: job.stage,
          outputName: job.outputName,
          outputSizeBytes: job.outputSizeBytes
            ? Number(job.outputSizeBytes)
            : null,
          isZipOutput: job.isZipOutput,
          durationMs: job.durationMs,
          errorCode: job.errorCode,
          errorMessage: job.errorMessage,
          downloadUrl,
        };
      }),
    );

    return jsonOk(
      {
        batchId: batch.id,
        expiresAt: batch.expiresAt.toISOString(),
        files: batch.files.map((f) => ({
          fileId: f.id,
          sanitizedName: f.sanitizedName,
          actualSizeBytes: Number(f.actualSizeBytes ?? f.declaredSizeBytes),
          detectedFormat: f.detectedFormat,
          status: f.status,
          isLikelyScanned: f.isLikelyScanned,
          pageCount: f.pageCount,
          errorCode: f.errorCode,
          errorMessage: f.errorMessage,
        })),
        jobs: jobsWithUrls,
      },
      200,
      identity,
    );
  } catch (err) {
    return handleApiError(err, "GET /api/jobs");
  }
}
