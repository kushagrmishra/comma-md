import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

try {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const rootEnv = path.resolve(here, "../../../.env");
  if (fs.existsSync(rootEnv)) {
    process.loadEnvFile?.(rootEnv);
  }
} catch {
  // ignore missing root .env inside container runtime
}

const WorkerEnvSchema = z.object({
  DATABASE_URL: z
    .string()
    .min(1)
    .default("postgresql://comma_md:comma_md_dev_pw@localhost:5432/comma_md?schema=public"),
  REDIS_URL: z.string().min(1).optional(),
  S3_ENDPOINT: z.string().url().default("http://localhost:9000"),
  S3_REGION: z.string().min(1).default("us-east-1"),
  S3_BUCKET: z.string().min(1).default("comma-md"),
  S3_ACCESS_KEY: z.string().min(1).default("comma_md_minio"),
  S3_SECRET_KEY: z.string().min(1).default("comma_md_minio_secret"),
  S3_FORCE_PATH_STYLE: z
    .string()
    .optional()
    .transform((v) => v !== "false"),
  GOTENBERG_URL: z.string().url().default("http://localhost:3001"),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(3),
  OCR_CHUNK_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(4),
  OCR_PAGE_CHUNK_SIZE: z.coerce.number().int().min(1).max(100).default(10),
  OCR_PARALLEL_THRESHOLD_PAGES: z.coerce.number().int().min(2).max(200).default(15),
  MAX_PDF_PAGES: z.coerce.number().int().min(1).max(10_000).default(1000),
  MAX_EXPANDED_BYTES: z.coerce.number().int().positive().default(2 * 1024 * 1024 * 1024),
  JOB_TIMEOUT_MS: z.coerce.number().int().min(5000).default(300_000),
  OCR_TIMEOUT_MS: z.coerce.number().int().min(5000).default(300_000),
  RETENTION_HOURS: z.coerce.number().int().positive().default(24),
  EPHEMERAL_DELETE_SOURCE: z
    .string()
    .optional()
    .transform((v) => v !== "false"),
  LOCAL_TMP_DIR: z.string().min(1).default("./.data/worker-tmp"),
  PYTHON_BIN: z.string().min(1).default("python3"),
  LIBREOFFICE_BIN: z.string().min(1).default("soffice"),
  PANDOC_BIN: z.string().min(1).default("pandoc"),
  OCRMYPDF_BIN: z.string().min(1).default("ocrmypdf"),
  TESSERACT_BIN: z.string().min(1).default("tesseract"),
  PDFTOPPM_BIN: z.string().min(1).default("pdftoppm"),
  PDFTOTEXT_BIN: z.string().min(1).default("pdftotext"),
  PDFTOHTML_BIN: z.string().min(1).default("pdftohtml"),
  PDFINFO_BIN: z.string().min(1).default("pdfinfo"),
  QPDF_BIN: z.string().min(1).default("qpdf"),
  MAGICK_BIN: z.string().min(1).default("convert"),
  HEIF_CONVERT_BIN: z.string().min(1).default("heif-convert"),
  HEIF_INFO_BIN: z.string().min(1).default("heif-info"),
  TIFFCP_BIN: z.string().min(1).default("tiffcp"),
});

export type WorkerEnv = z.infer<typeof WorkerEnvSchema>;

let cached: WorkerEnv | null = null;

export function getWorkerEnv(): WorkerEnv {
  if (!cached) {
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

    const awsEndpoint = process.env.AWS_ENDPOINT_URL_S3?.trim();
    const s3Endpoint = process.env.S3_ENDPOINT?.trim() || awsEndpoint;
    const s3Region =
      process.env.S3_REGION?.trim() || process.env.AWS_REGION?.trim();
    const s3AccessKey =
      process.env.S3_ACCESS_KEY?.trim() ||
      process.env.AWS_ACCESS_KEY_ID?.trim();
    const s3SecretKey =
      process.env.S3_SECRET_KEY?.trim() ||
      process.env.AWS_SECRET_ACCESS_KEY?.trim();

    cached = WorkerEnvSchema.parse({
      ...process.env,
      ...(rawDatabaseUrl ? { DATABASE_URL: rawDatabaseUrl } : {}),
      ...(rawRedisUrl ? { REDIS_URL: rawRedisUrl } : {}),
      ...(s3Endpoint ? { S3_ENDPOINT: s3Endpoint } : {}),
      ...(s3Region ? { S3_REGION: s3Region } : {}),
      ...(s3AccessKey ? { S3_ACCESS_KEY: s3AccessKey } : {}),
      ...(s3SecretKey ? { S3_SECRET_KEY: s3SecretKey } : {}),
    });
  }
  return cached;
}

export function resetWorkerEnvCache(): void {
  cached = null;
}

export function resolveWorkerTmpRoot(): string {
  const env = getWorkerEnv();
  return path.resolve(process.cwd(), env.LOCAL_TMP_DIR);
}
