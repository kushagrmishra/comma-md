import { z } from "zod";

const EnvSchema = z.object({
  DATABASE_URL: z
    .string()
    .min(1)
    .default("postgresql://comma_md:comma_md_dev_pw@localhost:5432/comma_md?schema=public"),
  REDIS_URL: z.string().min(1).default("redis://localhost:6379"),
  S3_ENDPOINT: z.string().url().default("http://localhost:9000"),
  S3_PUBLIC_ENDPOINT: z.string().url().default("http://localhost:9000"),
  S3_REGION: z.string().min(1).default("us-east-1"),
  S3_BUCKET: z.string().min(1).default("comma-md"),
  S3_ACCESS_KEY: z.string().min(1).default("comma_md_minio"),
  S3_SECRET_KEY: z.string().min(1).default("comma_md_minio_secret"),
  S3_FORCE_PATH_STYLE: z
    .string()
    .optional()
    .transform((v) => v !== "false"),
  GOTENBERG_URL: z.string().url().optional(),
  WORKER_URL: z.string().url().optional(),
  RETENTION_HOURS: z.coerce.number().int().positive().default(24),
  RATE_LIMIT_WINDOW_SEC: z.coerce.number().int().positive().default(60),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(120),
  MAX_CONCURRENT_JOBS_PER_CLIENT: z.coerce.number().int().positive().default(15),
  DOWNLOAD_URL_TTL_SEC: z.coerce.number().int().positive().default(900),
  CLIENT_SESSION_SECRET: z
    .string()
    .min(16)
    .default("local-dev-session-secret-comma-md-2026"),
});

export type ServerEnv = z.infer<typeof EnvSchema>;

let cachedEnv: ServerEnv | null = null;

export function getEnv(): ServerEnv {
  if (!cachedEnv) {
    const rawDatabaseUrl =
      process.env.DATABASE_URL?.trim() ||
      process.env.POSTGRES_PRISMA_URL?.trim() ||
      process.env.POSTGRES_URL?.trim() ||
      process.env.NEON_DATABASE_URL?.trim();
    const rawKvUrl = process.env.KV_URL?.trim();
    const rawRedisUrl =
      process.env.REDIS_URL?.trim() ||
      (rawKvUrl?.startsWith("redis://") || rawKvUrl?.startsWith("rediss://")
        ? rawKvUrl
        : undefined);

    cachedEnv = EnvSchema.parse({
      ...process.env,
      ...(rawDatabaseUrl ? { DATABASE_URL: rawDatabaseUrl } : {}),
      ...(rawRedisUrl ? { REDIS_URL: rawRedisUrl } : {}),
    });
  }
  return cachedEnv;
}
