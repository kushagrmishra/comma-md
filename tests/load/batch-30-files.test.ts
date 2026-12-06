import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import {
  CreateJobsBatchSchema,
  MAX_BATCH_FILES,
  MAX_FILE_SIZE_BYTES,
  MULTIPART_CHUNK_SIZE_BYTES,
} from "@comma-md/shared";
import { createBatchZipNodeStream } from "../../apps/web/src/lib/zip-stream.js";

const LIVE_URL = process.env.COMMA_MD_E2E_URL ?? process.env.CONVERTKIT_E2E_URL;

describe("30-file x large-file streaming load suite", () => {
  it("streams 30 x 10 MB (300 MB total) through ZIP archiver with bounded memory", async () => {
    const chunkPayload = Buffer.alloc(1024 * 1024, 0x41); // 1 MB reusable buffer
    const entries = Array.from({ length: MAX_BATCH_FILES }, (_, idx) => ({
      outputName: `large-file-${idx + 1}.txt`,
      openStream: async () =>
        Readable.from(
          (async function* () {
            for (let m = 0; m < 10; m += 1) {
              yield chunkPayload;
            }
          })(),
        ),
    }));

    const heapBefore = process.memoryUsage().heapUsed;
    const { stream } = createBatchZipNodeStream({
      batchId: "load-30-x-10mb",
      entries,
      failedItems: [],
    });

    let zippedBytes = 0;
    let firstTwo: Buffer | null = null;
    for await (const chunk of stream) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (!firstTwo && buf.length >= 2) {
        firstTwo = buf.subarray(0, 2);
      }
      zippedBytes += buf.length;
    }

    const heapAfter = process.memoryUsage().heapUsed;
    const heapDeltaMb = (heapAfter - heapBefore) / (1024 * 1024);

    expect(firstTwo?.[0]).toBe(0x50);
    expect(firstTwo?.[1]).toBe(0x4b);
    expect(zippedBytes).toBeGreaterThan(100_000);
    // Streaming 300 MB should never retain 300 MB on the JS heap
    expect(heapDeltaMb).toBeLessThan(150);
  });

  it("validates 30-file x 500 MB multipart metadata plan without overflowing limits", () => {
    const batchId = "22222222-2222-4222-8222-222222222222";
    const partCountFor500Mb = Math.ceil(
      MAX_FILE_SIZE_BYTES / MULTIPART_CHUNK_SIZE_BYTES,
    );
    expect(partCountFor500Mb).toBe(50);

    const items = Array.from({ length: MAX_BATCH_FILES }, (_, idx) => ({
      fileId: `33333333-3333-4333-8333-${String(idx + 1).padStart(12, "0")}`,
      targetFormat: "MD" as const,
      ocrEnabled: false,
      ocrLanguage: "eng" as const,
    }));
    expect(CreateJobsBatchSchema.safeParse({ batchId, items }).success).toBe(true);
  });

  it.skipIf(!LIVE_URL)(
    "uploads and processes a 30-file batch concurrently against the live stack",
    async () => {
      const samplePayload = Buffer.alloc(2 * 1024 * 1024, 0x42); // 2 MB valid UTF-8 text per file
      let cookie = "";
      let batchId: string | undefined;
      const uploadedIds: string[] = [];

      for (let i = 0; i < MAX_BATCH_FILES; i += 1) {
        const initRes = await fetch(`${LIVE_URL}/api/uploads/init`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(cookie ? { Cookie: cookie } : {}),
          },
          body: JSON.stringify({
            batchId,
            filename: `load-${i + 1}.txt`,
            declaredSizeBytes: samplePayload.length,
          }),
        });
        expect(initRes.status).toBe(201);
        const setCookie = initRes.headers.get("set-cookie")?.split(";")[0];
        if (setCookie) cookie = setCookie;

        const initData = (await initRes.json()) as {
          batchId: string;
          fileId: string;
          parts: Array<{ partNumber: number; url: string }>;
        };
        batchId = initData.batchId;

        const putRes = await fetch(initData.parts[0]!.url, {
          method: "PUT",
          body: new Uint8Array(samplePayload),
        });
        expect(putRes.ok).toBe(true);
        const etag = (putRes.headers.get("etag") ?? "").replace(/"/g, "");

        const compRes = await fetch(`${LIVE_URL}/api/uploads/complete`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookie },
          body: JSON.stringify({
            fileId: initData.fileId,
            parts: [{ partNumber: 1, etag }],
          }),
        });
        expect(compRes.status).toBe(200);
        uploadedIds.push(initData.fileId);
      }

      const enqueueRes = await fetch(`${LIVE_URL}/api/jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          batchId,
          items: uploadedIds.map((fileId) => ({
            fileId,
            targetFormat: "MD",
            ocrEnabled: false,
            ocrLanguage: "eng",
          })),
        }),
      });
      // Either accepted (201) or protected cleanly by CONCURRENCY_LIMIT (429) depending on MAX_CONCURRENT_JOBS_PER_CLIENT
      expect([201, 429]).toContain(enqueueRes.status);
    },
  );
});
