import { createReadStream, createWriteStream } from "node:fs";
import { stat } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { getWorkerEnv } from "./env.js";

let s3Client: S3Client | null = null;

export function getWorkerS3(): S3Client {
  if (!s3Client) {
    const env = getWorkerEnv();
    s3Client = new S3Client({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      credentials: {
        accessKeyId: env.S3_ACCESS_KEY,
        secretAccessKey: env.S3_SECRET_KEY,
      },
    });
  }
  return s3Client;
}

export async function downloadObjectToFile(
  key: string,
  destPath: string,
): Promise<number> {
  const env = getWorkerEnv();
  const res = await getWorkerS3().send(
    new GetObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: key,
    }),
  );
  if (!res.Body) {
    throw new Error(`Empty response body downloading S3 key ${key}`);
  }
  await pipeline(
    res.Body as unknown as Readable,
    createWriteStream(destPath),
  );
  const info = await stat(destPath);
  return info.size;
}

export async function uploadFileToS3(
  localPath: string,
  key: string,
  contentType: string,
): Promise<number> {
  const env = getWorkerEnv();
  const info = await stat(localPath);
  const upload = new Upload({
    client: getWorkerS3(),
    params: {
      Bucket: env.S3_BUCKET,
      Key: key,
      Body: createReadStream(localPath),
      ContentType: contentType,
    },
    queueSize: 4,
    partSize: 10 * 1024 * 1024,
  });
  await upload.done();
  return info.size;
}

export async function deleteWorkerS3Object(key: string): Promise<void> {
  const env = getWorkerEnv();
  await getWorkerS3().send(
    new DeleteObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: key,
    }),
  );
}

export async function listExpiredS3Keys(
  prefix: string,
  olderThan: Date,
): Promise<string[]> {
  const env = getWorkerEnv();
  const keys: string[] = [];
  let continuationToken: string | undefined;

  while (true) {
    const res = await getWorkerS3().send(
      new ListObjectsV2Command({
        Bucket: env.S3_BUCKET,
        Prefix: prefix,
        ContinuationToken: continuationToken,
      }),
    );
    for (const obj of res.Contents ?? []) {
      if (obj.Key && obj.LastModified && obj.LastModified < olderThan) {
        keys.push(obj.Key);
      }
    }
    if (!res.IsTruncated || !res.NextContinuationToken) {
      break;
    }
    continuationToken = res.NextContinuationToken;
  }

  return keys;
}
