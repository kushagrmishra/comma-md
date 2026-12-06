import { Queue } from "bullmq";
import Redis from "ioredis";
import {
  QUEUE_NAMES,
  type ConvertJobData,
  type PreflightJobData,
} from "@comma-md/shared";
import { getEnv } from "./env";

const globalForRedis = globalThis as unknown as {
  commaMdRedis?: Redis;
  commaMdPreflightQueue?: Queue<PreflightJobData>;
  commaMdConvertQueue?: Queue<ConvertJobData>;
};

export function getRedis(): Redis {
  if (!globalForRedis.commaMdRedis) {
    const env = getEnv();
    globalForRedis.commaMdRedis = new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      lazyConnect: true,
      tls: env.REDIS_URL.startsWith("rediss://") ? {} : undefined,
    });
  }
  return globalForRedis.commaMdRedis;
}

export function createRedisSubscriber(): Redis {
  const env = getEnv();
  return new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    tls: env.REDIS_URL.startsWith("rediss://") ? {} : undefined,
  });
}

export function getPreflightQueue(): Queue<PreflightJobData> {
  if (!globalForRedis.commaMdPreflightQueue) {
    globalForRedis.commaMdPreflightQueue = new Queue<PreflightJobData>(
      QUEUE_NAMES.PREFLIGHT,
      {
        connection: getRedis(),
        defaultJobOptions: {
          removeOnComplete: 500,
          removeOnFail: 500,
          attempts: 2,
        },
      },
    );
  }
  return globalForRedis.commaMdPreflightQueue;
}

export function getConvertQueue(): Queue<ConvertJobData> {
  if (!globalForRedis.commaMdConvertQueue) {
    globalForRedis.commaMdConvertQueue = new Queue<ConvertJobData>(
      QUEUE_NAMES.CONVERT,
      {
        connection: getRedis(),
        defaultJobOptions: {
          removeOnComplete: 1000,
          removeOnFail: 1000,
          attempts: 2,
          backoff: {
            type: "exponential",
            delay: 2000,
          },
        },
      },
    );
  }
  return globalForRedis.commaMdConvertQueue;
}
