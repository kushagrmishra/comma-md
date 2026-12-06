import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { ConvertKitError } from "@convertkit/shared";
import { resolveWorkerTmpRoot } from "../env.js";

export interface SandboxRunOptions {
  readonly cwd: string;
  readonly timeoutMs: number;
  readonly maxOutputBytes?: number;
  readonly extraEnv?: Record<string, string>;
}

export interface SandboxRunResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

/**
 * Allocates an isolated per-job directory under LOCAL_TMP_DIR and guarantees cleanup.
 */
export async function withJobSandboxDir<T>(
  jobId: string,
  fn: (jobDir: string) => Promise<T>,
): Promise<T> {
  const tmpRoot = resolveWorkerTmpRoot();
  const safeId = jobId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
  const jobDir = path.join(
    tmpRoot,
    `${safeId}-${crypto.randomBytes(4).toString("hex")}`,
  );
  await mkdir(jobDir, { recursive: true, mode: 0o700 });
  try {
    return await fn(jobDir);
  } finally {
    await rm(jobDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Runs a conversion/OCR binary with stripped secrets, isolated HOME/TMPDIR,
 * process-group termination, and hard timeout.
 */
export async function runSandboxedCommand(
  binary: string,
  args: readonly string[],
  options: SandboxRunOptions,
): Promise<SandboxRunResult> {
  const maxCapture = options.maxOutputBytes ?? 512 * 1024;
  const cleanEnv: NodeJS.ProcessEnv = {
    PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
    LANG: "C.UTF-8",
    LC_ALL: "C.UTF-8",
    HOME: options.cwd,
    TMPDIR: options.cwd,
    TEMP: options.cwd,
    TMP: options.cwd,
    OMP_THREAD_LIMIT: "2",
    ...(options.extraEnv ?? {}),
  };

  return new Promise((resolve, reject) => {
    const child = spawn(binary, [...args], {
      cwd: options.cwd,
      env: cleanEnv,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;

    const killProcessGroup = (signal: NodeJS.Signals) => {
      if (!child.pid) return;
      try {
        process.kill(-child.pid, signal);
      } catch {
        try {
          child.kill(signal);
        } catch {
          // ignore
        }
      }
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessGroup("SIGTERM");
      setTimeout(() => {
        killProcessGroup("SIGKILL");
      }, 2500).unref();
    }, options.timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      if (stdout.length < maxCapture) {
        stdout += chunk.toString("utf8", 0, maxCapture - stdout.length);
      }
    });

    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < maxCapture) {
        stderr += chunk.toString("utf8", 0, maxCapture - stderr.length);
      }
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      reject(
        new ConvertKitError(
          "ENGINE_FAILED",
          `Failed to start conversion engine "${binary}": ${err.message}`,
          500,
        ),
      );
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      if (timedOut) {
        reject(
          new ConvertKitError(
            "ENGINE_TIMEOUT",
            `Conversion process "${binary}" timed out after ${Math.round(options.timeoutMs / 1000)}s.`,
            504,
          ),
        );
        return;
      }
      resolve({
        stdout,
        stderr,
        exitCode: code ?? 1,
      });
    });
  });
}
