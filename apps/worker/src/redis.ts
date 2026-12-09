import { FlowProducer, Queue } from "bullmq";
import Redis from "ioredis";
import {
  QUEUE_NAMES,
  type OcrChunkJobData,
  type OcrMergeJobData,
} from "@comma-md/shared";
import { getWorkerEnv } from "./env.js";

let redisClient: Redis | null = null;
let publisherClient: Redis | null = null;
let flowProducer: FlowProducer | null = null;
let cleanupQueue: Queue | null = null;

export function getWorkerRedis(): Redis {
  if (!redisClient) {
    const env = getWorkerEnv();
    const redisUrl = env.REDIS_URL ?? "redis://localhost:6379";
    redisClient = new Redis(redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      tls: redisUrl.startsWith("rediss://") ? {} : undefined,
    });
  }
  return redisClient;
}

export function getPublisherRedis(): Redis {
  if (!publisherClient) {
    const env = getWorkerEnv();
    const redisUrl = env.REDIS_URL ?? "redis://localhost:6379";
    publisherClient = new Redis(redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      tls: redisUrl.startsWith("rediss://") ? {} : undefined,
    });
  }
  return publisherClient;
}

export function getFlowProducer(): FlowProducer {
  if (!flowProducer) {
    flowProducer = new FlowProducer({
      connection: getWorkerRedis(),
    });
  }
  return flowProducer;
}

export function getCleanupQueue(): Queue {
  if (!cleanupQueue) {
    cleanupQueue = new Queue(QUEUE_NAMES.CLEANUP, {
      connection: getWorkerRedis(),
    });
  }
  return cleanupQueue;
}

export type OcrFlowJobNames = {
  chunk: OcrChunkJobData;
  merge: OcrMergeJobData;
};
