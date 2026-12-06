import path from "node:path";
import { z } from "zod";

const WorkerEnvSchema = z.object({
  DATABASE_URL: z
    .string()
    .min(1)
    .default("postgresql://convertkit:convertkit_dev_pw@localhost:5432/convertkit?schema=public"),
  REDIS_URL: z.string().min(1).default("redis://localhost:6379"),
  S3_ENDPOINT: z.string().url().default("http://localhost:9000"),
  S3_REGION: z.string().min(1).default("us-east-1"),
  S3_BUCKET: z.string().min(1).default("convertkit"),
  S3_ACCESS_KEY: z.string().min(1).default("convertkit_minio"),
  S3_SECRET_KEY: z.string().min(1).default("convertkit_minio_secret"),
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
    .transform((v) => v === "true"),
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
    cached = WorkerEnvSchema.parse(process.env);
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
