import { createReadStream, createWriteStream } from "node:fs";
import path from "node:path";
import { Worker } from "bullmq";
import {
  QUEUE_NAMES,
  buildOutputFilename,
  getMimeTypeForFormat,
  isCommaMdError,
  type OcrMergeJobData,
} from "@comma-md/shared";
import { prisma } from "@comma-md/db";
import { formatTextFileAsMarkdown } from "../engines/ocr.js";
import { getWorkerEnv } from "../env.js";
import { logWorker } from "../logger.js";
import { updateJobState } from "../progress.js";
import { getWorkerRedis } from "../redis.js";
import {
  deleteWorkerS3Object,
  downloadObjectToFile,
  uploadFileToS3,
} from "../s3.js";
import { withJobSandboxDir } from "../security/sandbox.js";

async function concatenateTextFiles(
  inputs: readonly string[],
  outputTxt: string,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const out = createWriteStream(outputTxt, { encoding: "utf8" });
    out.on("error", reject);

    const writeNext = (index: number) => {
      if (index >= inputs.length) {
        out.end(() => resolve());
        return;
      }
      const file = inputs[index];
      if (!file) {
        writeNext(index + 1);
        return;
      }
      if (index > 0) {
        out.write("\n\f\n");
      }
      const rs = createReadStream(file, { encoding: "utf8" });
      rs.on("error", reject);
      rs.on("end", () => writeNext(index + 1));
      rs.pipe(out, { end: false });
    };

    writeNext(0);
  });
}

export function startOcrMergeWorker(): Worker<OcrMergeJobData> {
  const env = getWorkerEnv();
  const redis = getWorkerRedis();

  const worker = new Worker<OcrMergeJobData>(
    QUEUE_NAMES.OCR_MERGE,
    async (job) => {
      const data = job.data;

      try {
        await updateJobState({
          jobId: data.jobId,
          batchId: data.batchId,
          sourceFileId: data.sourceFileId,
          status: "PROCESSING",
          progress: 88,
          stage: "merging OCR chunks to Markdown",
        });

        await withJobSandboxDir(`ocr-merge-${data.jobId}`, async (dir) => {
          const localChunkPaths: string[] = [];

          for (let i = 0; i < data.chunkKeys.length; i += 1) {
            const key = data.chunkKeys[i];
            if (!key) continue;
            const localPath = path.join(
              dir,
              `part-${String(i).padStart(4, "0")}.txt`,
            );
            await downloadObjectToFile(key, localPath);
            localChunkPaths.push(localPath);
          }

          const combinedTxt = path.join(dir, "combined.txt");
          const outputPath = path.join(dir, "merged.md");
          await concatenateTextFiles(localChunkPaths, combinedTxt);
          await formatTextFileAsMarkdown(combinedTxt, outputPath);

          const outputName = buildOutputFilename(data.sanitizedName, "MD", {
            suffix: "ocr",
          });
          const outputKey = `outputs/${data.batchId}/${data.jobId}/${outputName}`;
          const outputSizeBytes = await uploadFileToS3(
            outputPath,
            outputKey,
            getMimeTypeForFormat("MD"),
          );

          if (env.EPHEMERAL_DELETE_SOURCE) {
            const srcFile = await prisma.uploadedFile
              .findUnique({
                where: { id: data.sourceFileId },
                select: { storageKey: true },
              })
              .catch(() => null);
            if (srcFile?.storageKey) {
              await deleteWorkerS3Object(srcFile.storageKey).catch(() => {});
            }
          }

          const durationMs = Date.now() - data.startedAtMs;
          await updateJobState({
            jobId: data.jobId,
            batchId: data.batchId,
            sourceFileId: data.sourceFileId,
            status: "DONE",
            progress: 100,
            stage: "done",
            outputKey,
            outputName,
            outputSizeBytes,
            isZipOutput: false,
            durationMs,
            completedAt: new Date(),
          });

          logWorker("info", "ocr.merged", {
            jobId: data.jobId,
            chunks: data.totalChunks,
            targetFormat: data.targetFormat,
            durationMs,
            outputSizeBytes,
          });
        });
      } catch (err) {
        const errorCode = isCommaMdError(err) ? err.code : "ENGINE_FAILED";
        const errorMessage =
          err instanceof Error ? err.message : "Failed merging OCR chunks.";
        await updateJobState({
          jobId: data.jobId,
          batchId: data.batchId,
          sourceFileId: data.sourceFileId,
          status: "FAILED",
          progress: 100,
          stage: "failed",
          errorCode,
          errorMessage,
          completedAt: new Date(),
        }).catch(() => {});
        throw err;
      } finally {
        await redis.del(`comma-md:ocr:${data.jobId}`).catch(() => {});
        for (let i = 0; i < data.chunkKeys.length; i += 1) {
          const outKey = data.chunkKeys[i];
          const inKey = `tmp-chunks/${data.jobId}/in-${i}.pdf`;
          if (outKey) await deleteWorkerS3Object(outKey).catch(() => {});
          await deleteWorkerS3Object(inKey).catch(() => {});
        }
      }
    },
    {
      connection: redis,
      concurrency: env.WORKER_CONCURRENCY,
    },
  );

  return worker;
}
