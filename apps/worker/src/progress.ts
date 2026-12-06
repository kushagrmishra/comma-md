import { prisma } from "@convertkit/db";
import {
  batchChannelName,
  type JobStatus,
  type RealtimeEvent,
} from "@convertkit/shared";
import { getPublisherRedis } from "./redis.js";

export async function publishBatchEvent(event: RealtimeEvent): Promise<void> {
  const channel = batchChannelName(event.batchId);
  await getPublisherRedis().publish(channel, JSON.stringify(event));
}

export async function updateJobState(params: {
  readonly jobId: string;
  readonly batchId: string;
  readonly sourceFileId: string;
  readonly status: JobStatus;
  readonly progress: number;
  readonly stage: string;
  readonly outputKey?: string;
  readonly outputName?: string;
  readonly outputSizeBytes?: number;
  readonly isZipOutput?: boolean;
  readonly durationMs?: number;
  readonly errorCode?: string;
  readonly errorMessage?: string;
  readonly startedAt?: Date;
  readonly completedAt?: Date;
  readonly incrementAttempt?: boolean;
}): Promise<void> {
  await prisma.conversionJob.update({
    where: { id: params.jobId },
    data: {
      status: params.status,
      progress: Math.max(0, Math.min(100, Math.round(params.progress))),
      stage: params.stage,
      ...(params.outputKey !== undefined ? { outputKey: params.outputKey } : {}),
      ...(params.outputName !== undefined ? { outputName: params.outputName } : {}),
      ...(params.outputSizeBytes !== undefined
        ? { outputSizeBytes: BigInt(params.outputSizeBytes) }
        : {}),
      ...(params.isZipOutput !== undefined
        ? { isZipOutput: params.isZipOutput }
        : {}),
      ...(params.durationMs !== undefined ? { durationMs: params.durationMs } : {}),
      ...(params.errorCode !== undefined ? { errorCode: params.errorCode } : {}),
      ...(params.errorMessage !== undefined
        ? { errorMessage: params.errorMessage }
        : {}),
      ...(params.startedAt ? { startedAt: params.startedAt } : {}),
      ...(params.completedAt ? { completedAt: params.completedAt } : {}),
      ...(params.incrementAttempt ? { attempts: { increment: 1 } } : {}),
    },
  });

  await publishBatchEvent({
    type: "job.update",
    batchId: params.batchId,
    jobId: params.jobId,
    sourceFileId: params.sourceFileId,
    status: params.status,
    progress: Math.max(0, Math.min(100, Math.round(params.progress))),
    stage: params.stage,
    outputName: params.outputName,
    outputSizeBytes: params.outputSizeBytes,
    isZipOutput: params.isZipOutput,
    durationMs: params.durationMs,
    errorCode: params.errorCode,
    errorMessage: params.errorMessage,
  });
}
