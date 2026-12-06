import { z } from "zod";
import {
  MAX_BATCH_FILES,
  MAX_FILE_SIZE_BYTES,
  OCR_LANGUAGES,
  SOURCE_FORMATS,
  TARGET_FORMATS,
} from "./formats.js";
import { isConversionAllowed } from "./conversion-matrix.js";

export const SourceFormatSchema = z.enum(SOURCE_FORMATS);
export const TargetFormatSchema = z.enum(TARGET_FORMATS);
export const OcrLanguageSchema = z.enum(
  OCR_LANGUAGES.map((l) => l.code) as [
    (typeof OCR_LANGUAGES)[number]["code"],
    ...(typeof OCR_LANGUAGES)[number]["code"][],
  ],
);

export const InitUploadSchema = z.object({
  batchId: z.string().uuid().optional(),
  filename: z.string().min(1).max(512),
  declaredSizeBytes: z
    .number()
    .int()
    .positive("File cannot be empty.")
    .max(MAX_FILE_SIZE_BYTES, "File exceeds 500 MB maximum size."),
});

export const SignUploadPartsSchema = z.object({
  fileId: z.string().uuid(),
  partNumbers: z.array(z.number().int().min(1).max(10_000)).min(1).max(100),
});

export const CompletedPartSchema = z.object({
  partNumber: z.number().int().min(1).max(10_000),
  etag: z.string().min(1).max(256),
});

export const CompleteUploadSchema = z.object({
  fileId: z.string().uuid(),
  parts: z.array(CompletedPartSchema).min(1).max(10_000),
});

export const AbortUploadSchema = z.object({
  fileId: z.string().uuid(),
});

export const ConversionItemRequestSchema = z.object({
  fileId: z.string().uuid(),
  targetFormat: TargetFormatSchema.default("MD"),
  ocrEnabled: z.boolean().default(false),
  ocrLanguage: OcrLanguageSchema.default("eng"),
});

export const CreateJobsBatchSchema = z.object({
  batchId: z.string().uuid(),
  items: z
    .array(ConversionItemRequestSchema)
    .min(1, "At least one conversion item is required.")
    .max(MAX_BATCH_FILES, `Batch cannot exceed ${MAX_BATCH_FILES} files.`),
});

export const RetryJobSchema = z.object({
  targetFormat: TargetFormatSchema.optional(),
  ocrEnabled: z.boolean().optional(),
  ocrLanguage: OcrLanguageSchema.optional(),
});

export function validateConversionPair(
  source: z.infer<typeof SourceFormatSchema>,
  target: z.infer<typeof TargetFormatSchema>,
  ocrEnabled: boolean,
): { ok: true } | { ok: false; message: string } {
  if (!isConversionAllowed(source, target, ocrEnabled)) {
    return {
      ok: false,
      message: `Conversion ${source} → ${target}${ocrEnabled ? " (OCR)" : ""} is not supported.`,
    };
  }
  return { ok: true };
}
