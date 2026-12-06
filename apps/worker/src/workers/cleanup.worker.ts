import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Worker } from "bullmq";
import { prisma } from "@convertkit/db";
import { QUEUE_NAMES } from "@convertkit/shared";
import { getWorkerEnv, resolveWorkerTmpRoot } from "../env.js";
import { logWorker } from "../logger.js";
import { getCleanupQueue, getWorkerRedis } from "../redis.js";
import { deleteWorkerS3Object, listExpiredS3Keys } from "../s3.js";

export async function runRetentionCleanup(): Promise<{
  deletedDbBatches: number;
  deletedS3Objects: number;
  deletedTempDirs: number;
}> {
  const env = getWorkerEnv();
  const now = new Date();
  const cutoff = new Date(now.getTime() - env.RETENTION_HOURS * 3600 * 1000);
  let deletedS3Objects = 0;

  // 1. Delete S3 objects for expired jobs and uploaded files
  const expiredJobs = await prisma.conversionJob.findMany({
    where: { expiresAt: { lte: now } },
    select: { id: true, outputKey: true },
    take: 500,
  });

  for (const job of expiredJobs) {
    if (job.outputKey) {
      await deleteWorkerS3Object(job.outputKey)
        .then(() => {
          deletedS3Objects += 1;
        })
        .catch(() => {});
    }
  }

  const expiredFiles = await prisma.uploadedFile.findMany({
    where: { expiresAt: { lte: now } },
    select: { id: true, storageKey: true },
    take: 500,
  });

  for (const file of expiredFiles) {
    await deleteWorkerS3Object(file.storageKey)
      .then(() => {
        deletedS3Objects += 1;
      })
      .catch(() => {});
  }

  const deletedBatchesResult = await prisma.batch.deleteMany({
    where: { expiresAt: { lte: now } },
  });

  // 2. Sweep any orphaned S3 objects older than retention cutoff
  for (const prefix of ["uploads/", "outputs/", "tmp-chunks/"]) {
    const staleKeys = await listExpiredS3Keys(prefix, cutoff).catch(() => []);
    for (const key of staleKeys) {
      await deleteWorkerS3Object(key)
        .then(() => {
          deletedS3Objects += 1;
        })
        .catch(() => {});
    }
  }

  // 3. Clean stale local worker temp directories older than 2 hours
  let deletedTempDirs = 0;
  const tmpRoot = resolveWorkerTmpRoot();
  const tmpCutoffMs = now.getTime() - 2 * 3600 * 1000;
  const entries = await readdir(tmpRoot).catch(() => []);
  for (const name of entries) {
    const full = path.join(tmpRoot, name);
    const info = await stat(full).catch(() => null);
    if (info && info.mtimeMs < tmpCutoffMs) {
      await rm(full, { recursive: true, force: true }).catch(() => {});
      deletedTempDirs += 1;
    }
  }

  return {
    deletedDbBatches: deletedBatchesResult.count,
    deletedS3Objects,
    deletedTempDirs,
  };
}

export async function startCleanupWorker(): Promise<Worker> {
  const queue = getCleanupQueue();
  await queue.upsertJobScheduler(
    "retention-cleanup-15m",
    { every: 15 * 60 * 1000 },
    { name: "retention-cleanup", data: {} },
  );

  // Trigger an initial pass shortly after boot
  await queue.add("retention-cleanup-startup", {}, { delay: 5000 }).catch(() => {});

  const worker = new Worker(
    QUEUE_NAMES.CLEANUP,
    async () => {
      const summary = await runRetentionCleanup();
      logWorker("info", "cleanup.completed", summary);
    },
    {
      connection: getWorkerRedis(),
      concurrency: 1,
    },
  );

  return worker;
}
