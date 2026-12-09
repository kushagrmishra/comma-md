import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, "..");
const rootEnv = path.resolve(pkgRoot, "../../.env");

if (fs.existsSync(rootEnv)) {
  try {
    process.loadEnvFile?.(rootEnv);
  } catch {
    // ignore
  }
}

const directUrl = (
  process.env.DATABASE_URL_UNPOOLED ||
  process.env.POSTGRES_URL_NON_POOLING ||
  process.env.DATABASE_URL ||
  process.env.POSTGRES_PRISMA_URL ||
  process.env.POSTGRES_URL ||
  process.env.NEON_DATABASE_URL ||
  ""
).trim();

const prismaCli = path.join(pkgRoot, "node_modules", "prisma", "build", "index.js");
const res = spawnSync(
  process.execPath,
  [prismaCli, "migrate", "deploy", ...process.argv.slice(2)],
  {
    cwd: pkgRoot,
    stdio: "inherit",
    env: {
      ...process.env,
      ...(directUrl ? { DATABASE_URL: directUrl } : {}),
    },
  },
);

process.exit(res.status ?? 1);
