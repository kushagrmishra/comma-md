import {
  MAX_FILE_SIZE_BYTES,
  MULTIPART_CHUNK_SIZE_BYTES,
  type SourceFormat,
  type TargetFormat,
} from "@comma-md/shared";

export interface UploadInitResponse {
  readonly batchId: string;
  readonly fileId: string;
  readonly uploadId: string;
  readonly storageKey: string;
  readonly sanitizedName: string;
  readonly partSize: number;
  readonly partCount: number;
  readonly parts: Array<{ partNumber: number; url: string }>;
  readonly expiresAt: string;
}

export interface UploadCompleteResponse {
  readonly fileId: string;
  readonly batchId: string;
  readonly sanitizedName: string;
  readonly actualSizeBytes: number;
  readonly detectedFormat: SourceFormat;
  readonly mimeType: string;
  readonly status: string;
  readonly isLikelyScanned: boolean;
  readonly allowedTargets: TargetFormat[];
  readonly allowedOcrTargets: TargetFormat[];
  readonly defaultTarget: TargetFormat;
  readonly expiresAt: string;
}

interface StoredResumeState {
  readonly batchId: string;
  readonly fileId: string;
  readonly partSize: number;
  readonly partCount: number;
}

function resumeStorageKey(file: File): string {
  return `comma_md_resume:${file.name}:${file.size}:${file.lastModified}`;
}

function readResumeState(file: File): StoredResumeState | null {
  try {
    const raw = localStorage.getItem(resumeStorageKey(file));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredResumeState>;
    if (
      typeof parsed.batchId === "string" &&
      typeof parsed.fileId === "string" &&
      typeof parsed.partSize === "number" &&
      typeof parsed.partCount === "number"
    ) {
      return parsed as StoredResumeState;
    }
    return null;
  } catch {
    return null;
  }
}

function saveResumeState(file: File, state: StoredResumeState): void {
  try {
    localStorage.setItem(resumeStorageKey(file), JSON.stringify(state));
  } catch {
    // ignore storage quota issues
  }
}

function clearResumeState(file: File): void {
  try {
    localStorage.removeItem(resumeStorageKey(file));
  } catch {
    // ignore
  }
}

async function parseErrorMessage(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as {
      error?: { message?: string };
    };
    return data.error?.message ?? `Request failed (${res.status})`;
  } catch {
    return `Request failed (${res.status})`;
  }
}

function putChunkWithProgress(
  url: string,
  chunk: Blob,
  signal: AbortSignal,
  onLoadedBytes: (loaded: number) => void,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url, true);

    const onAbort = () => {
      xhr.abort();
      reject(new DOMException("Upload aborted", "AbortError"));
    };
    if (signal.aborted) {
      reject(new DOMException("Upload aborted", "AbortError"));
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        onLoadedBytes(ev.loaded);
      }
    };

    xhr.onload = () => {
      signal.removeEventListener("abort", onAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        const etag =
          xhr.getResponseHeader("ETag") ??
          xhr.getResponseHeader("etag") ??
          "";
        if (!etag) {
          reject(
            new Error(
              "Storage server did not expose ETag header on multipart upload.",
            ),
          );
          return;
        }
        onLoadedBytes(chunk.size);
        resolve(etag.replace(/"/g, ""));
      } else {
        reject(new Error(`Chunk upload failed with HTTP ${xhr.status}`));
      }
    };

    xhr.onerror = () => {
      signal.removeEventListener("abort", onAbort);
      reject(new Error("Network error while uploading file chunk."));
    };

    xhr.send(chunk);
  });
}

export interface MultipartUploadCallbacks {
  readonly batchId?: string;
  readonly signal: AbortSignal;
  readonly onSessionReady?: (info: { batchId: string; fileId: string }) => void;
  readonly onProgress: (pct: number, uploadedBytes: number) => void;
}

/**
 * Streams a browser File in 10 MB S3 multipart chunks without buffering the
 * entire file in memory. Supports resuming partial uploads via /api/uploads/parts.
 */
export async function uploadFileMultipart(
  file: File,
  callbacks: MultipartUploadCallbacks,
): Promise<UploadCompleteResponse> {
  if (file.size <= 0) {
    throw new Error(`"${file.name}" is empty (0 bytes).`);
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    throw new Error(`"${file.name}" exceeds the 500 MB per-file limit.`);
  }

  let batchId = callbacks.batchId;
  let fileId: string | undefined;
  let partSize = MULTIPART_CHUNK_SIZE_BYTES;
  let partCount = Math.max(1, Math.ceil(file.size / partSize));
  let signedUrls = new Map<number, string>();
  const completedParts = new Map<number, { partNumber: number; etag: string }>();
  const partBytesLoaded = new Map<number, number>();

  const existingResume = readResumeState(file);
  if (existingResume && (!batchId || existingResume.batchId === batchId)) {
    const allPartNumbers = Array.from(
      { length: existingResume.partCount },
      (_, idx) => idx + 1,
    );
    const resumeRes = await fetch("/api/uploads/parts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fileId: existingResume.fileId,
        partNumbers: allPartNumbers,
      }),
      signal: callbacks.signal,
    });
    if (resumeRes.ok) {
      const resumeData = (await resumeRes.json()) as {
        fileId: string;
        parts: Array<{ partNumber: number; url: string }>;
        uploadedParts: Array<{ partNumber: number; size: number; etag: string }>;
      };
      batchId = existingResume.batchId;
      fileId = existingResume.fileId;
      partSize = existingResume.partSize;
      partCount = existingResume.partCount;
      for (const p of resumeData.parts) {
        signedUrls.set(p.partNumber, p.url);
      }
      for (const up of resumeData.uploadedParts) {
        completedParts.set(up.partNumber, {
          partNumber: up.partNumber,
          etag: up.etag.replace(/"/g, ""),
        });
        partBytesLoaded.set(up.partNumber, up.size);
      }
    } else {
      clearResumeState(file);
    }
  }

  if (!fileId) {
    const initRes = await fetch("/api/uploads/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        batchId,
        filename: file.name,
        declaredSizeBytes: file.size,
      }),
      signal: callbacks.signal,
    });
    if (!initRes.ok) {
      throw new Error(await parseErrorMessage(initRes));
    }
    const initData = (await initRes.json()) as UploadInitResponse;
    batchId = initData.batchId;
    fileId = initData.fileId;
    partSize = initData.partSize;
    partCount = initData.partCount;
    signedUrls = new Map(initData.parts.map((p) => [p.partNumber, p.url]));
    saveResumeState(file, { batchId, fileId, partSize, partCount });
  }

  callbacks.onSessionReady?.({ batchId: batchId!, fileId });

  const emitProgress = () => {
    let loaded = 0;
    for (const v of partBytesLoaded.values()) {
      loaded += v;
    }
    const pct = Math.min(99, Math.round((loaded / file.size) * 100));
    callbacks.onProgress(pct, loaded);
  };
  emitProgress();

  const pendingPartNumbers = Array.from(
    { length: partCount },
    (_, i) => i + 1,
  ).filter((num) => !completedParts.has(num));

  const concurrency = 3;
  let cursor = 0;

  async function worker(): Promise<void> {
    while (cursor < pendingPartNumbers.length) {
      const partNumber = pendingPartNumbers[cursor];
      cursor += 1;
      if (!partNumber) continue;

      const url = signedUrls.get(partNumber);
      if (!url) {
        throw new Error(`Missing presigned URL for part ${partNumber}`);
      }
      const start = (partNumber - 1) * partSize;
      const end = Math.min(file.size, start + partSize);
      const blobSlice = file.slice(start, end);

      const etag = await putChunkWithProgress(
        url,
        blobSlice,
        callbacks.signal,
        (loaded) => {
          partBytesLoaded.set(partNumber, loaded);
          emitProgress();
        },
      );
      completedParts.set(partNumber, { partNumber, etag });
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, pendingPartNumbers.length) }, () =>
      worker(),
    ),
  );

  const completeRes = await fetch("/api/uploads/complete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      fileId,
      parts: [...completedParts.values()].sort(
        (a, b) => a.partNumber - b.partNumber,
      ),
    }),
    signal: callbacks.signal,
  });

  if (!completeRes.ok) {
    clearResumeState(file);
    throw new Error(await parseErrorMessage(completeRes));
  }

  clearResumeState(file);
  callbacks.onProgress(100, file.size);
  return (await completeRes.json()) as UploadCompleteResponse;
}

export async function abortRemoteUpload(fileId: string): Promise<void> {
  await fetch("/api/uploads/abort", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fileId }),
  }).catch(() => {});
}
