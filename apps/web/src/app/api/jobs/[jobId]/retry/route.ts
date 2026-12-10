import type { NextRequest } from "next/server";
import {
  CommaMdError,
  OcrLanguageSchema,
  RetryJobSchema,
  SourceFormatSchema,
  TargetFormatSchema,
  validateConversionPair,
} from "@comma-md/shared";
import { prisma } from "@comma-md/db";
import { resolveClientIdentity } from "@/lib/client-identity";
import { handleApiError, jsonOk } from "@/lib/http";
import {
  consumeRateLimitToken,
  enforceClientConcurrencyCap,
} from "@/lib/rate-limit";
import { getEnv } from "@/lib/env";
import { getConvertQueue } from "@/lib/redis";
import { processServerlessConversionJob } from "@/lib/serverless-convert";

export const runtime = "nodejs";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ jobId: string }> },
) {
  try {
    const identity = resolveClientIdentity(req);
    await consumeRateLimitToken(`job-retry:${identity.ipHash}`, 1);

    const { jobId } = await context.params;
    const rawBody: unknown = await req.json().catch(() => ({}));
    const parsed = RetryJobSchema.parse(rawBody);

    const job = await prisma.conversionJob.findUnique({
      where: { id: jobId },
      include: { batch: true, sourceFile: true },
    });

    if (!job || job.batch.clientIdHash !== identity.clientIdHash) {
      throw new CommaMdError("NOT_FOUND", "Conversion job not found.", 404);
    }

    const isServerlessMode = !getEnv().REDIS_URL && !getEnv().WORKER_URL;

    if (job.status === "QUEUED" || job.status === "PROCESSING") {
      if (!isServerlessMode) {
        throw new CommaMdError(
          "VALIDATION_ERROR",
          "Job is already queued or processing.",
          409,
        );
      }

      if (job.status === "PROCESSING") {
        const refTime = job.startedAt ?? job.createdAt;
        const isStale = Date.now() - refTime.getTime() > 45_000;
        if (!isStale) {
          return jsonOk(
            {
              jobId: job.id,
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
            },
            200,
            identity,
          );
        }
      }
    }

    if (job.sourceFile.status === "REJECTED" || job.sourceFile.status === "EXPIRED") {
      throw new CommaMdError(
        "FILE_EXPIRED",
        "Source file is no longer available.",
        410,
      );
    }

    await enforceClientConcurrencyCap(
      identity.clientIdHash,
      1,
      identity.ipHash,
    );

    const sourceFormat = SourceFormatSchema.parse(job.sourceFile.detectedFormat);
    const targetFormat = parsed.targetFormat ?? TargetFormatSchema.parse(job.targetFormat);
    const ocrEnabled = parsed.ocrEnabled ?? job.ocrEnabled;
    const ocrLanguage = parsed.ocrLanguage ?? OcrLanguageSchema.parse(job.ocrLanguage);

    const check = validateConversionPair(sourceFormat, targetFormat, ocrEnabled);
    if (!check.ok) {
      throw new CommaMdError("CONVERSION_NOT_ALLOWED", check.message, 400);
    }

    await prisma.conversionJob.update({
      where: { id: job.id },
      data: {
        targetFormat,
        ocrEnabled,
        ocrLanguage,
        status: "QUEUED",
        progress: 0,
        stage: "queued",
        errorCode: null,
        errorMessage: null,
        outputKey: null,
        outputName: null,
        outputSizeBytes: null,
        completedAt: null,
      },
    });

    const queue = getConvertQueue();
    if (queue) {
      await queue.add(
        `convert:${job.id}:retry:${Date.now()}`,
        {
          jobId: job.id,
          batchId: job.batchId,
          sourceFileId: job.sourceFileId,
          sourceKey: job.sourceFile.storageKey,
          sourceFormat,
          sanitizedName: job.sourceFile.sanitizedName,
          targetFormat,
          ocrEnabled,
          ocrLanguage,
        },
      );
    } else if (!getEnv().WORKER_URL) {
      await processServerlessConversionJob(job.id);
    }

    const refreshed = await prisma.conversionJob.findUnique({
      where: { id: job.id },
    });

    return jsonOk(
      {
        jobId: job.id,
        status: refreshed?.status ?? "QUEUED",
        progress: refreshed?.progress ?? 0,
        stage: refreshed?.stage ?? "queued",
        outputName: refreshed?.outputName ?? null,
        outputSizeBytes: refreshed?.outputSizeBytes
          ? Number(refreshed.outputSizeBytes)
          : null,
        isZipOutput: refreshed?.isZipOutput ?? false,
        durationMs: refreshed?.durationMs ?? null,
        errorCode: refreshed?.errorCode ?? null,
        errorMessage: refreshed?.errorMessage ?? null,
      },
      200,
      identity,
    );
  } catch (err) {
    return handleApiError(err, "POST /api/jobs/[jobId]/retry");
  }
}
