import { FlowProducer, Queue } from "bullmq";
import Redis from "ioredis";
import {
  QUEUE_NAMES,
  type OcrChunkJobData,
  type OcrMergeJobData,
} from "@convertkit/shared";
import { getWorkerEnv } from "./env.js";

let redisClient: Redis | null = null;
let publisherClient: Redis | null = null;
let flowProducer: FlowProducer | null = null;
let cleanupQueue: Queue | null = null;

export function getWorkerRedis(): Redis {
  if (!redisClient) {
    const env = getWorkerEnv();
    redisClient = new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      tls: env.REDIS_URL.startsWith("rediss://") ? {} : undefined,
    });
  }
  return redisClient;
}

export function getPublisherRedis(): Redis {
  if (!publisherClient) {
    const env = getWorkerEnv();
    publisherClient = new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      tls: env.REDIS_URL.startsWith("rediss://") ? {} : undefined,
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
