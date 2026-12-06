import { Queue } from "bullmq";
import Redis from "ioredis";
import {
  QUEUE_NAMES,
  type ConvertJobData,
  type PreflightJobData,
} from "@convertkit/shared";
import { getEnv } from "./env";

const globalForRedis = globalThis as unknown as {
  ckRedis?: Redis;
  ckPreflightQueue?: Queue<PreflightJobData>;
  ckConvertQueue?: Queue<ConvertJobData>;
};

export function getRedis(): Redis {
  if (!globalForRedis.ckRedis) {
    const env = getEnv();
    globalForRedis.ckRedis = new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      lazyConnect: true,
      tls: env.REDIS_URL.startsWith("rediss://") ? {} : undefined,
    });
  }
  return globalForRedis.ckRedis;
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
  if (!globalForRedis.ckPreflightQueue) {
    globalForRedis.ckPreflightQueue = new Queue<PreflightJobData>(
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
  return globalForRedis.ckPreflightQueue;
}

export function getConvertQueue(): Queue<ConvertJobData> {
  if (!globalForRedis.ckConvertQueue) {
    globalForRedis.ckConvertQueue = new Queue<ConvertJobData>(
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
  return globalForRedis.ckConvertQueue;
}
