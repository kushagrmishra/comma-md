import { z } from "zod";

const EnvSchema = z.object({
  DATABASE_URL: z
    .string()
    .min(1)
    .default("postgresql://convertkit:convertkit_dev_pw@localhost:5432/convertkit?schema=public"),
  REDIS_URL: z.string().min(1).default("redis://localhost:6379"),
  S3_ENDPOINT: z.string().url().default("http://localhost:9000"),
  S3_PUBLIC_ENDPOINT: z.string().url().default("http://localhost:9000"),
  S3_REGION: z.string().min(1).default("us-east-1"),
  S3_BUCKET: z.string().min(1).default("convertkit"),
  S3_ACCESS_KEY: z.string().min(1).default("convertkit_minio"),
  S3_SECRET_KEY: z.string().min(1).default("convertkit_minio_secret"),
  S3_FORCE_PATH_STYLE: z
    .string()
    .optional()
    .transform((v) => v !== "false"),
  GOTENBERG_URL: z.string().url().optional(),
  RETENTION_HOURS: z.coerce.number().int().positive().default(24),
  RATE_LIMIT_WINDOW_SEC: z.coerce.number().int().positive().default(60),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(120),
  MAX_CONCURRENT_JOBS_PER_CLIENT: z.coerce.number().int().positive().default(15),
  DOWNLOAD_URL_TTL_SEC: z.coerce.number().int().positive().default(900),
  CLIENT_SESSION_SECRET: z
    .string()
    .min(16)
    .default("local-dev-session-secret-convertkit-2026"),
});

export type ServerEnv = z.infer<typeof EnvSchema>;

let cachedEnv: ServerEnv | null = null;

export function getEnv(): ServerEnv {
  if (!cachedEnv) {
    cachedEnv = EnvSchema.parse(process.env);
  }
  return cachedEnv;
}
