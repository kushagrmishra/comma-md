import type { JobStatus, OcrLanguageCode, SourceFormat, TargetFormat } from "./formats.js";

export const QUEUE_NAMES = {
  PREFLIGHT: "convertkit-preflight",
  CONVERT: "convertkit-convert",
  OCR_CHUNK: "convertkit-ocr-chunk",
  OCR_MERGE: "convertkit-ocr-merge",
  CLEANUP: "convertkit-cleanup",
} as const;

export interface PreflightJobData {
  readonly fileId: string;
  readonly batchId: string;
  readonly storageKey: string;
  readonly detectedFormat: SourceFormat;
}

export interface ConvertJobData {
  readonly jobId: string;
  readonly batchId: string;
  readonly sourceFileId: string;
  readonly sourceKey: string;
  readonly sourceFormat: SourceFormat;
  readonly sanitizedName: string;
  readonly targetFormat: TargetFormat;
  readonly ocrEnabled: boolean;
  readonly ocrLanguage: OcrLanguageCode;
}

export interface OcrChunkJobData {
  readonly parentJobId: string;
  readonly batchId: string;
  readonly sourceKey: string;
  readonly chunkIndex: number;
  readonly totalChunks: number;
  readonly startPage: number;
  readonly endPage: number;
  readonly targetFormat: "MD";
  readonly ocrLanguage: OcrLanguageCode;
  readonly outputChunkKey: string;
}

export interface OcrMergeJobData {
  readonly jobId: string;
  readonly batchId: string;
  readonly sourceFileId: string;
  readonly sanitizedName: string;
  readonly targetFormat: "MD";
  readonly totalChunks: number;
  readonly chunkKeys: readonly string[];
  readonly startedAtMs: number;
}

export type RealtimeEvent =
  | {
      readonly type: "file.preflight";
      readonly batchId: string;
      readonly fileId: string;
      readonly isLikelyScanned: boolean;
      readonly pageCount: number | null;
      readonly status: "VALIDATED" | "REJECTED";
      readonly errorCode?: string;
      readonly errorMessage?: string;
    }
  | {
      readonly type: "job.update";
      readonly batchId: string;
      readonly jobId: string;
      readonly sourceFileId: string;
      readonly status: JobStatus;
      readonly progress: number;
      readonly stage: string;
      readonly outputName?: string;
      readonly outputSizeBytes?: number;
      readonly isZipOutput?: boolean;
      readonly durationMs?: number;
      readonly errorCode?: string;
      readonly errorMessage?: string;
    };

export function batchChannelName(batchId: string): string {
  return `convertkit:batch:${batchId}`;
}
