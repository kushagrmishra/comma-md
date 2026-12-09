import { PrismaClient } from "@prisma/client";

const DEFAULT_LOCAL_DATABASE_URL =
  "postgresql://comma_md:comma_md_dev_pw@localhost:5432/comma_md?schema=public";

/**
 * Resolves Neon / Vercel Postgres connection strings automatically whether set
 * manually (`DATABASE_URL`) or injected via the Neon / Vercel Marketplace integration
 * (`POSTGRES_PRISMA_URL`, `POSTGRES_URL`, `NEON_DATABASE_URL`).
 */
export function resolveDatabaseUrl(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const candidate =
    env.DATABASE_URL?.trim() ||
    env.POSTGRES_PRISMA_URL?.trim() ||
    env.POSTGRES_URL?.trim() ||
    env.NEON_DATABASE_URL?.trim();
  return candidate && candidate.length > 0
    ? candidate
    : DEFAULT_LOCAL_DATABASE_URL;
}

const globalForPrisma = globalThis as unknown as {
  commaMdPrisma?: PrismaClient;
};

export const prisma: PrismaClient =
  globalForPrisma.commaMdPrisma ??
  new PrismaClient({
    datasources: {
      db: {
        url: resolveDatabaseUrl(),
      },
    },
    log:
      process.env.NODE_ENV === "development"
        ? ["error", "warn"]
        : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.commaMdPrisma = prisma;
}

export * from "@prisma/client";
