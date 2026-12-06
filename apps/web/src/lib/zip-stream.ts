import { PassThrough, Readable } from "node:stream";
import archiver from "archiver";
import { sanitizeFilename } from "@convertkit/shared";

export interface ZipStreamEntry {
  readonly outputName: string;
  readonly openStream: () => Promise<Readable>;
}

export interface FailedBatchItemSummary {
  readonly sourceName: string;
  readonly targetFormat: string;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
}

export function deduplicateEntryName(
  rawName: string,
  usedNames: Set<string>,
): string {
  const safe = sanitizeFilename(rawName);
  if (!usedNames.has(safe.toLowerCase())) {
    usedNames.add(safe.toLowerCase());
    return safe;
  }
  const dot = safe.lastIndexOf(".");
  const stem = dot > 0 ? safe.slice(0, dot) : safe;
  const ext = dot > 0 ? safe.slice(dot) : "";
  let counter = 2;
  while (true) {
    const candidate = `${stem} (${counter})${ext}`;
    if (!usedNames.has(candidate.toLowerCase())) {
      usedNames.add(candidate.toLowerCase());
      return candidate;
    }
    counter += 1;
  }
}

export function createBatchZipNodeStream(params: {
  readonly batchId: string;
  readonly entries: readonly ZipStreamEntry[];
  readonly failedItems: readonly FailedBatchItemSummary[];
  readonly onWarn?: (msg: string) => void;
  readonly onError?: (err: Error) => void;
}): { stream: PassThrough; abort: () => void } {
  const passThrough = new PassThrough();
  const archive = archiver("zip", { zlib: { level: 5 } });

  archive.on("warning", (warnErr) => {
    params.onWarn?.(warnErr.message);
  });

  archive.on("error", (archErr) => {
    params.onError?.(archErr);
    passThrough.destroy(archErr);
  });

  archive.pipe(passThrough);

  const usedNames = new Set<string>();

  void (async () => {
    try {
      for (const entry of params.entries) {
        const entryName = deduplicateEntryName(entry.outputName, usedNames);
        const sourceStream = await entry.openStream();
        await new Promise<void>((resolve, reject) => {
          sourceStream.on("error", reject);
          sourceStream.on("end", resolve);
          archive.append(sourceStream, { name: entryName });
        });
      }

      if (params.failedItems.length > 0) {
        const lines = [
          `,md Batch Summary (${params.batchId})`,
          `Completed: ${params.entries.length}`,
          `Failed: ${params.failedItems.length}`,
          "",
          "Failed items (excluded from archive):",
          ...params.failedItems.map(
            (fj) =>
              `- ${fj.sourceName} -> ${fj.targetFormat}: [${fj.errorCode ?? "FAILED"}] ${fj.errorMessage ?? "Unknown error"}`,
          ),
          "",
        ];
        archive.append(lines.join("\n"), { name: "_batch_summary.txt" });
      }

      await archive.finalize();
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      params.onError?.(error);
      passThrough.destroy(error);
    }
  })();

  return {
    stream: passThrough,
    abort: () => {
      archive.abort();
      passThrough.destroy();
    },
  };
}
