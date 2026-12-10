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
import { getEnv } from "@/lib/env";
import { getConvertQueue } from "@/lib/redis";
import { createSignedDownloadUrl } from "@/lib/s3";
import { processServerlessConversionJob } from "@/lib/serverless-convert";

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
    } else if (!getEnv().WORKER_URL) {
      for (const p of validatedPayloads) {
        await processServerlessConversionJob(p.jobId);
      }
    }

    const updatedJobs = await prisma.conversionJob.findMany({
      where: { id: { in: validatedPayloads.map((p) => p.jobId) } },
      orderBy: { createdAt: "asc" },
    });
    const byId = new Map(updatedJobs.map((j) => [j.id, j]));

    logEvent("info", "jobs.batch_enqueued", {
      batchId: batch.id,
      count: validatedPayloads.length,
    });

    return jsonOk(
      {
        batchId: batch.id,
        jobs: validatedPayloads.map((p) => {
          const row = byId.get(p.jobId);
          return {
            jobId: p.jobId,
            sourceFileId: p.file.id,
            targetFormat: p.targetFormat,
            ocrEnabled: p.ocrEnabled,
            ocrLanguage: p.ocrLanguage,
            status: row?.status ?? "QUEUED",
            progress: row?.progress ?? 0,
            stage: row?.stage ?? "queued",
            outputName: row?.outputName ?? null,
            outputSizeBytes: row?.outputSizeBytes
              ? Number(row.outputSizeBytes)
              : null,
            isZipOutput: row?.isZipOutput ?? false,
            durationMs: row?.durationMs ?? null,
            errorCode: row?.errorCode ?? null,
            errorMessage: row?.errorMessage ?? null,
          };
        }),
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

    if (!getEnv().REDIS_URL && !getEnv().WORKER_URL) {
      const staleProcessing = batch.jobs.filter((j) => {
        if (j.status !== "PROCESSING") return false;
        const refTime = j.startedAt ?? j.createdAt;
        return Date.now() - refTime.getTime() > 45_000;
      });
      if (staleProcessing.length > 0) {
        await prisma.conversionJob.updateMany({
          where: {
            id: { in: staleProcessing.map((j) => j.id) },
            status: "PROCESSING",
          },
          data: {
            status: "FAILED",
            progress: 100,
            stage: "failed",
            errorCode: "ENGINE_TIMEOUT",
            errorMessage: "Conversion timed out. Please retry.",
            completedAt: new Date(),
          },
        });
      }

      const queuedJobs = batch.jobs.filter((j) => j.status === "QUEUED");
      if (queuedJobs.length > 0 || staleProcessing.length > 0) {
        for (const qj of queuedJobs) {
          await processServerlessConversionJob(qj.id);
        }
        const refreshed = await prisma.conversionJob.findMany({
          where: { batchId },
          orderBy: { createdAt: "asc" },
        });
        batch.jobs.splice(0, batch.jobs.length, ...refreshed);
      }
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
