import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Automatically pushes the Prisma metadata schema to Neon during Vercel builds
 * whenever a non-local Neon/Postgres connection URL is present in environment variables.
 */
if (process.env.VERCEL !== "1") {
  process.exit(0);
}

const directUrl = (
  process.env.DATABASE_URL_UNPOOLED ||
  process.env.POSTGRES_URL_NON_POOLING ||
  process.env.DATABASE_URL ||
  process.env.POSTGRES_URL ||
  process.env.POSTGRES_PRISMA_URL ||
  process.env.NEON_DATABASE_URL ||
  ""
).trim();

if (
  !directUrl ||
  directUrl.includes("localhost") ||
  directUrl.includes("127.0.0.1")
) {
  console.log(
    "[comma-md/db] No remote Neon DATABASE_URL detected during build; skipping automatic prisma db push.",
  );
  process.exit(0);
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, "..");
const prismaCli = path.join(pkgRoot, "node_modules", "prisma", "build", "index.js");

console.log("[comma-md/db] Syncing Prisma metadata tables to Neon...");
const res = spawnSync(
  process.execPath,
  [prismaCli, "db", "push", "--skip-generate"],
  {
    cwd: pkgRoot,
    stdio: "inherit",
    env: {
      ...process.env,
      DATABASE_URL: directUrl,
    },
  },
);

if (res.status !== 0) {
  console.warn(
    `[comma-md/db] Warning: automatic prisma db push exited with code ${res.status}. Run 'pnpm db:push' if tables are not yet initialized.`,
  );
}
