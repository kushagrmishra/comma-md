import path from "node:path";
import { Worker } from "bullmq";
import { prisma } from "@convertkit/db";
import {
  QUEUE_NAMES,
  isConvertKitError,
  type PreflightJobData,
} from "@convertkit/shared";
import { getWorkerEnv } from "../env.js";
import { logWorker } from "../logger.js";
import { publishBatchEvent } from "../progress.js";
import { getWorkerRedis } from "../redis.js";
import { deleteWorkerS3Object, downloadObjectToFile } from "../s3.js";
import { inspectDownloadedFile } from "../security/inspect.js";
import { withJobSandboxDir } from "../security/sandbox.js";

export function startPreflightWorker(): Worker<PreflightJobData> {
  const env = getWorkerEnv();

  const worker = new Worker<PreflightJobData>(
    QUEUE_NAMES.PREFLIGHT,
    async (job) => {
      const { fileId, batchId, storageKey, detectedFormat } = job.data;

      await withJobSandboxDir(`preflight-${fileId}`, async (dir) => {
        const localPath = path.join(dir, path.basename(storageKey));
        await downloadObjectToFile(storageKey, localPath);

        try {
          const result = await inspectDownloadedFile(
            localPath,
            detectedFormat,
            dir,
          );

          await prisma.uploadedFile.update({
            where: { id: fileId },
            data: {
              status: "VALIDATED",
              pageCount: result.pageCount,
              isLikelyScanned: result.isLikelyScanned,
            },
          });

          await publishBatchEvent({
            type: "file.preflight",
            batchId,
            fileId,
            status: "VALIDATED",
            pageCount: result.pageCount,
            isLikelyScanned: result.isLikelyScanned,
          });
        } catch (err) {
          const code = isConvertKitError(err) ? err.code : "CORRUPT_FILE";
          const message =
            err instanceof Error ? err.message : "File inspection failed.";

          await deleteWorkerS3Object(storageKey).catch(() => {});

          await prisma.uploadedFile.update({
            where: { id: fileId },
            data: {
              status: "REJECTED",
              errorCode: code,
              errorMessage: message,
            },
          });

          await publishBatchEvent({
            type: "file.preflight",
            batchId,
            fileId,
            status: "REJECTED",
            pageCount: null,
            isLikelyScanned: false,
            errorCode: code,
            errorMessage: message,
          });
        }
      });
    },
    {
      connection: getWorkerRedis(),
      concurrency: env.WORKER_CONCURRENCY,
    },
  );

  worker.on("failed", (job, err) => {
    logWorker("error", "preflight.worker_failed", {
      jobId: job?.id,
      error: err.message,
    });
  });

  return worker;
}
