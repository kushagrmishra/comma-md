import http from "node:http";
import { mkdir } from "node:fs/promises";
import { getWorkerEnv, resolveWorkerTmpRoot } from "./env.js";
import { logWorker } from "./logger.js";
import { getPublisherRedis, getWorkerRedis } from "./redis.js";
import { startCleanupWorker } from "./workers/cleanup.worker.js";
import { startConvertWorker } from "./workers/convert.worker.js";
import { startOcrChunkWorker } from "./workers/ocr-chunk.worker.js";
import { startOcrMergeWorker } from "./workers/ocr-merge.worker.js";
import { startPreflightWorker } from "./workers/preflight.worker.js";

async function main(): Promise<void> {
  const env = getWorkerEnv();
  const tmpRoot = resolveWorkerTmpRoot();
  await mkdir(tmpRoot, { recursive: true });

  const preflightWorker = startPreflightWorker();
  const convertWorker = startConvertWorker();
  const ocrChunkWorker = startOcrChunkWorker();
  const ocrMergeWorker = startOcrMergeWorker();
  const cleanupWorker = await startCleanupWorker();

  let healthServer: http.Server | null = null;
  const rawPort = process.env.PORT;
  if (rawPort) {
    const port = Number(rawPort);
    if (Number.isInteger(port) && port > 0 && port <= 65535) {
      healthServer = http.createServer((req, res) => {
        if (req.method === "GET" && (req.url === "/health" || req.url === "/")) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, service: "comma-md-worker" }));
          return;
        }
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Not found" }));
      });
      await new Promise<void>((resolve, reject) => {
        healthServer!.once("error", reject);
        healthServer!.listen(port, "0.0.0.0", () => resolve());
      });
    }
  }

  logWorker("info", "worker.started", {
    concurrency: env.WORKER_CONCURRENCY,
    ocrChunkConcurrency: env.OCR_CHUNK_CONCURRENCY,
    tmpRoot,
    port: rawPort ? Number(rawPort) : undefined,
  });

  const shutdown = async (signal: string) => {
    logWorker("info", "worker.stopping", { signal });
    if (healthServer) {
      await new Promise<void>((resolve) => healthServer!.close(() => resolve()));
    }
    await Promise.allSettled([
      preflightWorker.close(),
      convertWorker.close(),
      ocrChunkWorker.close(),
      ocrMergeWorker.close(),
      cleanupWorker.close(),
    ]);
    await Promise.allSettled([
      getWorkerRedis().quit(),
      getPublisherRedis().quit(),
    ]);
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  logWorker("error", "worker.fatal", {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
