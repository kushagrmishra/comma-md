import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { Readable } from "node:stream";
import { getEnv } from "./env";

const globalForS3 = globalThis as unknown as {
  commaMdS3Internal?: S3Client;
  commaMdS3Signer?: S3Client;
};

export function getS3Internal(): S3Client {
  if (!globalForS3.commaMdS3Internal) {
    const env = getEnv();
    globalForS3.commaMdS3Internal = new S3Client({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      credentials: {
        accessKeyId: env.S3_ACCESS_KEY,
        secretAccessKey: env.S3_SECRET_KEY,
      },
    });
  }
  return globalForS3.commaMdS3Internal;
}

export function getS3PublicSigner(): S3Client {
  if (!globalForS3.commaMdS3Signer) {
    const env = getEnv();
    globalForS3.commaMdS3Signer = new S3Client({
      endpoint: env.S3_PUBLIC_ENDPOINT,
      region: env.S3_REGION,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      credentials: {
        accessKeyId: env.S3_ACCESS_KEY,
        secretAccessKey: env.S3_SECRET_KEY,
      },
    });
  }
  return globalForS3.commaMdS3Signer;
}

export async function createMultipartUpload(
  key: string,
  contentType: string,
): Promise<string> {
  const env = getEnv();
  const res = await getS3Internal().send(
    new CreateMultipartUploadCommand({
      Bucket: env.S3_BUCKET,
      Key: key,
      ContentType: contentType,
    }),
  );
  if (!res.UploadId) {
    throw new Error("S3 did not return an UploadId.");
  }
  return res.UploadId;
}

export async function signUploadPartUrls(
  key: string,
  uploadId: string,
  partNumbers: readonly number[],
  expiresInSeconds = 900,
): Promise<Array<{ partNumber: number; url: string }>> {
  const env = getEnv();
  const signer = getS3PublicSigner();
  return Promise.all(
    partNumbers.map(async (partNumber) => {
      const cmd = new UploadPartCommand({
        Bucket: env.S3_BUCKET,
        Key: key,
        UploadId: uploadId,
        PartNumber: partNumber,
      });
      const url = await getSignedUrl(signer, cmd, {
        expiresIn: expiresInSeconds,
      });
      return { partNumber, url };
    }),
  );
}

export interface ListedPartInfo {
  readonly partNumber: number;
  readonly size: number;
  readonly etag: string;
}

export async function listAllUploadedParts(
  key: string,
  uploadId: string,
): Promise<ListedPartInfo[]> {
  const env = getEnv();
  const s3 = getS3Internal();
  const collected: ListedPartInfo[] = [];
  let partNumberMarker: string | undefined;

  while (true) {
    const res = await s3.send(
      new ListPartsCommand({
        Bucket: env.S3_BUCKET,
        Key: key,
        UploadId: uploadId,
        PartNumberMarker: partNumberMarker,
      }),
    );
    for (const part of res.Parts ?? []) {
      if (part.PartNumber && part.ETag) {
        collected.push({
          partNumber: part.PartNumber,
          size: Number(part.Size ?? 0),
          etag: part.ETag,
        });
      }
    }
    if (!res.IsTruncated || !res.NextPartNumberMarker) {
      break;
    }
    partNumberMarker = res.NextPartNumberMarker;
  }

  return collected;
}

export async function completeMultipartUpload(
  key: string,
  uploadId: string,
  parts: readonly { partNumber: number; etag: string }[],
): Promise<void> {
  const env = getEnv();
  const sorted = [...parts]
    .sort((a, b) => a.partNumber - b.partNumber)
    .map((p) => ({
      PartNumber: p.partNumber,
      ETag: p.etag.startsWith('"') ? p.etag : `"${p.etag}"`,
    }));

  await getS3Internal().send(
    new CompleteMultipartUploadCommand({
      Bucket: env.S3_BUCKET,
      Key: key,
      UploadId: uploadId,
      MultipartUpload: { Parts: sorted },
    }),
  );
}

export async function abortMultipartUpload(
  key: string,
  uploadId: string,
): Promise<void> {
  const env = getEnv();
  await getS3Internal().send(
    new AbortMultipartUploadCommand({
      Bucket: env.S3_BUCKET,
      Key: key,
      UploadId: uploadId,
    }),
  );
}

export async function headObject(
  key: string,
): Promise<{ contentLength: number }> {
  const env = getEnv();
  const res = await getS3Internal().send(
    new HeadObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: key,
    }),
  );
  return { contentLength: Number(res.ContentLength ?? 0) };
}

export async function readObjectRange(
  key: string,
  start: number,
  endInclusive: number,
): Promise<Uint8Array> {
  const env = getEnv();
  const res = await getS3Internal().send(
    new GetObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: key,
      Range: `bytes=${start}-${endInclusive}`,
    }),
  );
  if (!res.Body) {
    return new Uint8Array(0);
  }
  return res.Body.transformToByteArray();
}

export async function getObjectNodeStream(key: string): Promise<Readable> {
  const env = getEnv();
  const res = await getS3Internal().send(
    new GetObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: key,
    }),
  );
  if (!res.Body) {
    throw new Error(`Missing S3 body for key ${key}`);
  }
  return res.Body as unknown as Readable;
}

export async function deleteS3Object(key: string): Promise<void> {
  const env = getEnv();
  await getS3Internal().send(
    new DeleteObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: key,
    }),
  );
}

export function isS3NotFoundError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as {
    name?: string;
    Code?: string;
    code?: string;
    message?: string;
    $metadata?: { httpStatusCode?: number };
  };
  return (
    e.name === "NoSuchKey" ||
    e.name === "NotFound" ||
    e.Code === "NoSuchKey" ||
    e.code === "NoSuchKey" ||
    e.$metadata?.httpStatusCode === 404 ||
    (typeof e.message === "string" &&
      (e.message.includes("NoSuchKey") ||
        e.message.includes("The specified key does not exist")))
  );
}

export async function readObjectBuffer(key: string): Promise<Buffer> {
  const env = getEnv();
  const res = await getS3Internal().send(
    new GetObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: key,
    }),
  );
  if (!res.Body) {
    throw new Error(`Missing S3 body for key ${key}`);
  }
  const bytes = await res.Body.transformToByteArray();
  return Buffer.from(bytes);
}

export async function putObjectBuffer(
  key: string,
  body: Buffer | string,
  contentType: string,
): Promise<number> {
  const env = getEnv();
  const payload = typeof body === "string" ? Buffer.from(body, "utf8") : body;
  await getS3Internal().send(
    new PutObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: key,
      Body: payload,
      ContentType: contentType,
    }),
  );
  return payload.byteLength;
}

export async function createSignedDownloadUrl(
  key: string,
  downloadFilename: string,
  contentType: string,
): Promise<string> {
  const env = getEnv();
  const asciiFallback = downloadFilename.replace(/[^\x20-\x7E]/g, "_").replace(/"/g, "");
  const cmd = new GetObjectCommand({
    Bucket: env.S3_BUCKET,
    Key: key,
    ResponseContentDisposition: `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(downloadFilename)}`,
    ResponseContentType: contentType,
  });
  return getSignedUrl(getS3PublicSigner(), cmd, {
    expiresIn: env.DOWNLOAD_URL_TTL_SEC,
  });
}

export async function checkS3Health(): Promise<boolean> {
  const env = getEnv();
  await getS3Internal().send(
    new HeadBucketCommand({
      Bucket: env.S3_BUCKET,
    }),
  );
  return true;
}
