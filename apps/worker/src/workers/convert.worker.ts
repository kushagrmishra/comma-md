import path from "node:path";
import { Worker } from "bullmq";
import {
  ConvertKitError,
  QUEUE_NAMES,
  buildOutputFilename,
  getConversionRoute,
  getExtensionForFormat,
  getMimeTypeForFormat,
  isConvertKitError,
  type ConvertJobData,
  type OcrChunkJobData,
  type OcrMergeJobData,
} from "@convertkit/shared";
import { getWorkerEnv } from "../env.js";
import { convertLegacyOfficeToMarkdown } from "../engines/legacy-office.js";
import {
  runSinglePdfOcrToMarkdown,
  splitPdfIntoChunks,
} from "../engines/ocr.js";
import { convertViaPandoc } from "../engines/pandoc.js";
import { convertPdfViaPoppler } from "../engines/poppler.js";
import { convertPptxToMarkdown } from "../engines/pptx-to-md.js";
import { convertSheetViaPython } from "../engines/sheet.js";
import { logWorker } from "../logger.js";
import { updateJobState } from "../progress.js";
import { getFlowProducer, getWorkerRedis } from "../redis.js";
import {
  deleteWorkerS3Object,
  downloadObjectToFile,
  uploadFileToS3,
} from "../s3.js";
import { inspectDownloadedFile } from "../security/inspect.js";
import { withJobSandboxDir } from "../security/sandbox.js";

export async function processConversionJob(data: ConvertJobData): Promise<void> {
  const startedAt = new Date();
  const startedMs = startedAt.getTime();
  const env = getWorkerEnv();

  const route = getConversionRoute(
    data.sourceFormat,
    data.targetFormat,
    data.ocrEnabled,
  );
  if (!route) {
    throw new ConvertKitError(
      "CONVERSION_NOT_ALLOWED",
      `Conversion ${data.sourceFormat} -> ${data.targetFormat} is not allowed.`,
      400,
    );
  }

  await updateJobState({
    jobId: data.jobId,
    batchId: data.batchId,
    sourceFileId: data.sourceFileId,
    status: "PROCESSING",
    progress: 10,
    stage: "downloading",
    startedAt,
    incrementAttempt: true,
  });

  await withJobSandboxDir(`convert-${data.jobId}`, async (dir) => {
    const ext = getExtensionForFormat(data.sourceFormat);
    const inputPath = path.join(dir, `input.${ext}`);
    await downloadObjectToFile(data.sourceKey, inputPath);

    await updateJobState({
      jobId: data.jobId,
      batchId: data.batchId,
      sourceFileId: data.sourceFileId,
      status: "PROCESSING",
      progress: 30,
      stage: "validating",
    });

    const inspection = await inspectDownloadedFile(
      inputPath,
      data.sourceFormat,
      dir,
    );

    const activeEngine =
      data.ocrEnabled && route.ocrEngine ? route.ocrEngine : route.engine;

    // Parallel or single-pass OCR for PDF -> MD
    if (data.sourceFormat === "PDF" && data.ocrEnabled) {
      const pageCount = inspection.pageCount ?? 1;
      if (pageCount > env.OCR_PARALLEL_THRESHOLD_PAGES) {
        await updateJobState({
          jobId: data.jobId,
          batchId: data.batchId,
          sourceFileId: data.sourceFileId,
          status: "PROCESSING",
          progress: 22,
          stage: `splitting ${pageCount} pages into parallel OCR chunks`,
        });

        const chunksDir = path.join(dir, "pdf-chunks");
        const split = await splitPdfIntoChunks(
          inputPath,
          chunksDir,
          env.OCR_PAGE_CHUNK_SIZE,
          dir,
        );

        const chunkKeys: string[] = [];
        const children: Array<{
          name: string;
          queueName: string;
          data: OcrChunkJobData;
          opts: { failParentOnFailure: boolean; attempts: number };
        }> = [];

        for (const chunk of split.chunks) {
          const sourceChunkKey = `tmp-chunks/${data.jobId}/in-${chunk.index}.pdf`;
          const outputChunkKey = `tmp-chunks/${data.jobId}/out-${chunk.index}.txt`;
          await uploadFileToS3(chunk.path, sourceChunkKey, "application/pdf");
          chunkKeys.push(outputChunkKey);

          children.push({
            name: `ocr-chunk:${data.jobId}:${chunk.index}`,
            queueName: QUEUE_NAMES.OCR_CHUNK,
            data: {
              parentJobId: data.jobId,
              batchId: data.batchId,
              sourceKey: sourceChunkKey,
              chunkIndex: chunk.index,
              totalChunks: split.chunks.length,
              startPage: chunk.startPage,
              endPage: chunk.endPage,
              targetFormat: "MD",
              ocrLanguage: data.ocrLanguage,
              outputChunkKey,
            },
            opts: { failParentOnFailure: true, attempts: 2 },
          });
        }

        const redis = getWorkerRedis();
        await redis.hset(`ck:ocr:${data.jobId}`, {
          completed: "0",
          total: String(split.chunks.length),
        });
        await redis.expire(`ck:ocr:${data.jobId}`, 3600 * 6);

        const mergeData: OcrMergeJobData = {
          jobId: data.jobId,
          batchId: data.batchId,
          sourceFileId: data.sourceFileId,
          sanitizedName: data.sanitizedName,
          targetFormat: "MD",
          totalChunks: split.chunks.length,
          chunkKeys,
          startedAtMs: startedMs,
        };

        await getFlowProducer().add({
          name: `ocr-merge:${data.jobId}`,
          queueName: QUEUE_NAMES.OCR_MERGE,
          data: mergeData,
          children,
        });

        await updateJobState({
          jobId: data.jobId,
          batchId: data.batchId,
          sourceFileId: data.sourceFileId,
          status: "PROCESSING",
          progress: 25,
          stage: `OCR queued across ${split.chunks.length} parallel chunks`,
        });
        return;
      }

      await updateJobState({
        jobId: data.jobId,
        batchId: data.batchId,
        sourceFileId: data.sourceFileId,
        status: "PROCESSING",
        progress: 55,
        stage: `running OCR (${data.ocrLanguage}) -> MD`,
      });
      const outputPath = path.join(dir, "output.md");
      await runSinglePdfOcrToMarkdown({
        inputPdf: inputPath,
        outputPath,
        language: data.ocrLanguage,
        jobDir: dir,
      });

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
        await deleteWorkerS3Object(data.sourceKey).catch(() => {});
      }
      const durationMs = Date.now() - startedMs;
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
      return;
    }

    await updateJobState({
      jobId: data.jobId,
      batchId: data.batchId,
      sourceFileId: data.sourceFileId,
      status: "PROCESSING",
      progress: 55,
      stage: `converting (${activeEngine})`,
    });

    const outputPath = path.join(dir, "output.md");

    if (route.engine === "pandoc") {
      await convertViaPandoc(
        inputPath,
        outputPath,
        data.sourceFormat,
        "MD",
        dir,
      );
    } else if (route.engine === "libreoffice-to-md") {
      await convertLegacyOfficeToMarkdown(
        inputPath,
        outputPath,
        data.sourceFormat,
        dir,
      );
    } else if (route.engine === "python-sheet") {
      await convertSheetViaPython(
        inputPath,
        outputPath,
        data.sourceFormat,
        "MD",
        dir,
      );
    } else if (route.engine === "poppler") {
      await convertPdfViaPoppler(inputPath, outputPath, "MD", dir);
    } else if (route.engine === "pptx-to-md") {
      await convertPptxToMarkdown(inputPath, outputPath, dir);
    } else {
      throw new ConvertKitError(
        "ENGINE_FAILED",
        `Unsupported engine "${route.engine}" for ${data.sourceFormat} -> MD.`,
        500,
      );
    }

    await updateJobState({
      jobId: data.jobId,
      batchId: data.batchId,
      sourceFileId: data.sourceFileId,
      status: "PROCESSING",
      progress: 85,
      stage: "uploading result",
    });

    const outputName = buildOutputFilename(data.sanitizedName, "MD");
    const outputKey = `outputs/${data.batchId}/${data.jobId}/${outputName}`;
    const outputSizeBytes = await uploadFileToS3(
      outputPath,
      outputKey,
      getMimeTypeForFormat("MD"),
    );

    if (env.EPHEMERAL_DELETE_SOURCE) {
      await deleteWorkerS3Object(data.sourceKey).catch(() => {});
    }

    const completedAt = new Date();
    const durationMs = completedAt.getTime() - startedMs;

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
      completedAt,
    });

    logWorker("info", "job.completed", {
      jobId: data.jobId,
      sourceFormat: data.sourceFormat,
      targetFormat: data.targetFormat,
      engine: activeEngine,
      durationMs,
      outputSizeBytes,
    });
  });
}

export function startConvertWorker(): Worker<ConvertJobData> {
  const env = getWorkerEnv();

  const worker = new Worker<ConvertJobData>(
    QUEUE_NAMES.CONVERT,
    async (job) => {
      try {
        await processConversionJob(job.data);
      } catch (err) {
        const errorCode = isConvertKitError(err) ? err.code : "ENGINE_FAILED";
        const errorMessage =
          err instanceof Error ? err.message : "Conversion failed.";
        await updateJobState({
          jobId: job.data.jobId,
          batchId: job.data.batchId,
          sourceFileId: job.data.sourceFileId,
          status: "FAILED",
          progress: 100,
          stage: "failed",
          errorCode,
          errorMessage,
          completedAt: new Date(),
        }).catch(() => {});

        logWorker("error", "job.failed", {
          jobId: job.data.jobId,
          sourceFormat: job.data.sourceFormat,
          targetFormat: job.data.targetFormat,
          errorCode,
          errorMessage,
        });
        throw err;
      }
    },
    {
      connection: getWorkerRedis(),
      concurrency: env.WORKER_CONCURRENCY,
    },
  );

  return worker;
}
