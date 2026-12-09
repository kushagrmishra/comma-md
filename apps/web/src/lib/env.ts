import { z } from "zod";

const EnvSchema = z.object({
  DATABASE_URL: z
    .string()
    .min(1)
    .default("postgresql://comma_md:comma_md_dev_pw@localhost:5432/comma_md?schema=public"),
  REDIS_URL: z.string().min(1).optional(),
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

function cleanEnvValue(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  return trimmed.replace(/^["']|["']$/g, "").trim() || undefined;
}

export function getEnv(): ServerEnv {
  if (!cachedEnv) {
    const rawDatabaseUrl =
      cleanEnvValue(process.env.DATABASE_URL) ||
      cleanEnvValue(process.env.POSTGRES_PRISMA_URL) ||
      cleanEnvValue(process.env.POSTGRES_URL) ||
      cleanEnvValue(process.env.NEON_DATABASE_URL);
    const rawKvUrl = cleanEnvValue(process.env.KV_URL);
    const rawRedisUrl =
      cleanEnvValue(process.env.REDIS_URL) ||
      (rawKvUrl?.startsWith("redis://") || rawKvUrl?.startsWith("rediss://")
        ? rawKvUrl
        : undefined);
    const awsEndpoint =
      cleanEnvValue(process.env.AWS_ENDPOINT_URL_S3) ||
      cleanEnvValue(process.env.S3_ENDPOINT_URL_S3);
    const s3Endpoint =
      cleanEnvValue(process.env.S3_ENDPOINT) ||
      awsEndpoint ||
      cleanEnvValue(process.env.S3_PUBLIC_ENDPOINT);
    const s3PublicEndpoint =
      cleanEnvValue(process.env.S3_PUBLIC_ENDPOINT) || s3Endpoint;
    const s3Region =
      cleanEnvValue(process.env.S3_REGION) ||
      cleanEnvValue(process.env.AWS_REGION);
    const s3Bucket = cleanEnvValue(process.env.S3_BUCKET);
    const s3AccessKey =
      cleanEnvValue(process.env.S3_ACCESS_KEY) ||
      cleanEnvValue(process.env.S3_ACCESS_KEY_ID) ||
      cleanEnvValue(process.env.AWS_ACCESS_KEY_ID);
    const s3SecretKey =
      cleanEnvValue(process.env.S3_SECRET_KEY) ||
      cleanEnvValue(process.env.S3_SECRET_ACCESS_KEY) ||
      cleanEnvValue(process.env.AWS_SECRET_ACCESS_KEY);
    const forcePathStyle = s3Endpoint?.includes(".neon.tech")
      ? "true"
      : cleanEnvValue(process.env.S3_FORCE_PATH_STYLE);

    cachedEnv = EnvSchema.parse({
      ...process.env,
      ...(rawDatabaseUrl ? { DATABASE_URL: rawDatabaseUrl } : {}),
      ...(rawRedisUrl ? { REDIS_URL: rawRedisUrl } : {}),
      ...(s3Endpoint ? { S3_ENDPOINT: s3Endpoint } : {}),
      ...(s3PublicEndpoint ? { S3_PUBLIC_ENDPOINT: s3PublicEndpoint } : {}),
      ...(s3Region ? { S3_REGION: s3Region } : {}),
      ...(s3Bucket ? { S3_BUCKET: s3Bucket } : {}),
      ...(s3AccessKey ? { S3_ACCESS_KEY: s3AccessKey } : {}),
      ...(s3SecretKey ? { S3_SECRET_KEY: s3SecretKey } : {}),
      ...(forcePathStyle ? { S3_FORCE_PATH_STYLE: forcePathStyle } : {}),
    });
  }
  return cachedEnv;
}
