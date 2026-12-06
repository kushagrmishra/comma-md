import path from "node:path";
import { Worker } from "bullmq";
import { prisma } from "@convertkit/db";
import {
  QUEUE_NAMES,
  isConvertKitError,
  type OcrChunkJobData,
} from "@convertkit/shared";
import { runSinglePdfOcrToMarkdown } from "../engines/ocr.js";
import { getWorkerEnv } from "../env.js";
import { logWorker } from "../logger.js";
import { publishBatchEvent } from "../progress.js";
import { getWorkerRedis } from "../redis.js";
import { downloadObjectToFile, uploadFileToS3 } from "../s3.js";
import { withJobSandboxDir } from "../security/sandbox.js";

export function startOcrChunkWorker(): Worker<OcrChunkJobData> {
  const env = getWorkerEnv();
  const redis = getWorkerRedis();

  const worker = new Worker<OcrChunkJobData>(
    QUEUE_NAMES.OCR_CHUNK,
    async (job) => {
      const data = job.data;

      await withJobSandboxDir(
        `ocr-chunk-${data.parentJobId}-${data.chunkIndex}`,
        async (dir) => {
          const inputPdf = path.join(dir, "chunk-in.pdf");
          await downloadObjectToFile(data.sourceKey, inputPdf);

          const outPath = path.join(dir, "chunk-out.txt");
          await runSinglePdfOcrToMarkdown({
            inputPdf,
            outputPath: outPath,
            language: data.ocrLanguage,
            jobDir: dir,
            extractRawTextOnly: true,
          });

          await uploadFileToS3(
            outPath,
            data.outputChunkKey,
            "text/plain; charset=utf-8",
          );

          const completed = await redis.hincrby(
            `ck:ocr:${data.parentJobId}`,
            "completed",
            1,
          );
          const progress = Math.min(
            85,
            25 + Math.round((completed / Math.max(1, data.totalChunks)) * 60),
          );
          const stage = `OCR chunks ${completed}/${data.totalChunks} (pages ${data.startPage}-${data.endPage})`;

          const updated = await prisma.conversionJob.update({
            where: { id: data.parentJobId },
            data: { progress, stage },
            select: { sourceFileId: true },
          });

          await publishBatchEvent({
            type: "job.update",
            batchId: data.batchId,
            jobId: data.parentJobId,
            sourceFileId: updated.sourceFileId,
            status: "PROCESSING",
            progress,
            stage,
          });
        },
      );
    },
    {
      connection: redis,
      concurrency: env.OCR_CHUNK_CONCURRENCY,
    },
  );

  worker.on("failed", async (job, err) => {
    if (!job) return;
    const maxAttempts = job.opts.attempts ?? 1;
    if (job.attemptsMade < maxAttempts) return;

    const code = isConvertKitError(err) ? err.code : "ENGINE_FAILED";
    const msg = err instanceof Error ? err.message : "OCR chunk failed.";
    const parent = await prisma.conversionJob
      .update({
        where: { id: job.data.parentJobId },
        data: {
          status: "FAILED",
          progress: 100,
          stage: "failed",
          errorCode: code,
          errorMessage: msg,
          completedAt: new Date(),
        },
        select: { sourceFileId: true },
      })
      .catch(() => null);

    if (parent) {
      await publishBatchEvent({
        type: "job.update",
        batchId: job.data.batchId,
        jobId: job.data.parentJobId,
        sourceFileId: parent.sourceFileId,
        status: "FAILED",
        progress: 100,
        stage: "failed",
        errorCode: code,
        errorMessage: msg,
      }).catch(() => {});
    }

    logWorker("error", "ocr.chunk_failed", {
      parentJobId: job.data.parentJobId,
      chunkIndex: job.data.chunkIndex,
      error: msg,
    });
  });

  return worker;
}
