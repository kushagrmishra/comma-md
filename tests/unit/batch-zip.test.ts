import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import {
  createBatchZipNodeStream,
  deduplicateEntryName,
} from "../../apps/web/src/lib/zip-stream.js";

async function collectStreamBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

describe("batch streaming ZIP", () => {
  it("deduplicates colliding output filenames while sanitizing traversal", () => {
    const used = new Set<string>();
    expect(deduplicateEntryName("../report.pdf", used)).toBe("report.pdf");
    expect(deduplicateEntryName("report.pdf", used)).toBe("report (2).pdf");
    expect(deduplicateEntryName("REPORT.PDF", used)).toBe("REPORT (3).pdf");
  });

  it("streams completed files and appends _batch_summary.txt on partial failures", async () => {
    const { stream } = createBatchZipNodeStream({
      batchId: "batch-1234",
      entries: [
        {
          outputName: "a.txt",
          openStream: async () => Readable.from(["hello world"]),
        },
        {
          outputName: "a.txt",
          openStream: async () => Readable.from(["second file"]),
        },
      ],
      failedItems: [
        {
          sourceName: "locked.pdf",
          targetFormat: "DOCX",
          errorCode: "ENCRYPTED_FILE",
          errorMessage: "Password-protected PDF",
        },
      ],
    });

    const zipBuf = await collectStreamBuffer(stream);
    // ZIP magic bytes PK\x03\x04
    expect(zipBuf[0]).toBe(0x50);
    expect(zipBuf[1]).toBe(0x4b);
    expect(zipBuf[2]).toBe(0x03);
    expect(zipBuf[3]).toBe(0x04);

    // Entry names present in ZIP central directory / local headers
    const zipText = zipBuf.toString("latin1");
    expect(zipText).toContain("a.txt");
    expect(zipText).toContain("a (2).txt");
    expect(zipText).toContain("_batch_summary.txt");
  });
});
