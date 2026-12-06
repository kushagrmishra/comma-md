import { describe, expect, it } from "vitest";
import {
  CreateJobsBatchSchema,
  InitUploadSchema,
  MAX_BATCH_FILES,
  MAX_FILE_SIZE_BYTES,
  buildOutputFilename,
  sanitizeFilename,
  validateConversionPair,
} from "@convertkit/shared";

describe("filename sanitization", () => {
  it("strips path traversal, control chars, and bidi overrides", () => {
    expect(sanitizeFilename("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFilename("..\\..\\windows\\system32\\cmd.exe")).toBe("cmd.exe");
    expect(sanitizeFilename("safe\u202Efdp.exe")).toBe("safefdp.exe");
    expect(sanitizeFilename("CON.pdf")).toBe("file_CON.pdf");
    expect(sanitizeFilename("...hidden")).toBe("hidden");
  });

  it("builds safe .md output filenames", () => {
    expect(buildOutputFilename("report.docx", "MD")).toBe("report.md");
    expect(buildOutputFilename("scan.pdf", "MD", { suffix: "ocr" })).toBe(
      "scan-ocr.md",
    );
  });
});

describe("API Zod schemas & limits", () => {
  it("enforces 500 MB max file size on upload init", () => {
    expect(
      InitUploadSchema.safeParse({
        filename: "ok.pdf",
        declaredSizeBytes: MAX_FILE_SIZE_BYTES,
      }).success,
    ).toBe(true);

    expect(
      InitUploadSchema.safeParse({
        filename: "too-big.pdf",
        declaredSizeBytes: MAX_FILE_SIZE_BYTES + 1,
      }).success,
    ).toBe(false);

    expect(
      InitUploadSchema.safeParse({
        filename: "empty.pdf",
        declaredSizeBytes: 0,
      }).success,
    ).toBe(false);
  });

  it("enforces 30-file batch cap", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const thirty = Array.from({ length: MAX_BATCH_FILES }, () => ({
      fileId: id,
      targetFormat: "MD" as const,
      ocrEnabled: false,
      ocrLanguage: "eng" as const,
    }));

    expect(
      CreateJobsBatchSchema.safeParse({ batchId: id, items: thirty }).success,
    ).toBe(true);

    expect(
      CreateJobsBatchSchema.safeParse({
        batchId: id,
        items: [...thirty, thirty[0]!],
      }).success,
    ).toBe(false);
  });

  it("validates working document -> MD pairs identically to matrix", () => {
    expect(validateConversionPair("PDF", "MD", false).ok).toBe(true);
    expect(validateConversionPair("PDF", "MD", true).ok).toBe(true);
    expect(validateConversionPair("DOC", "MD", false).ok).toBe(true);
    expect(validateConversionPair("EPUB", "MD", false).ok).toBe(true);
  });
});
