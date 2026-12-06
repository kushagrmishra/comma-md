import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ConvertKitError,
  type SourceFormat,
  type TargetFormat,
} from "@convertkit/shared";
import { getWorkerEnv } from "../env.js";
import { runSandboxedCommand } from "../security/sandbox.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHEET_SCRIPT = path.resolve(__dirname, "../../python/sheet_convert.py");

export async function convertSheetViaPython(
  inputPath: string,
  outputPath: string,
  sourceFormat: SourceFormat,
  targetFormat: TargetFormat,
  jobDir: string,
): Promise<void> {
  const env = getWorkerEnv();
  const res = await runSandboxedCommand(
    env.PYTHON_BIN,
    [SHEET_SCRIPT, sourceFormat, targetFormat, inputPath, outputPath],
    {
      cwd: jobDir,
      timeoutMs: env.JOB_TIMEOUT_MS,
    },
  );

  if (res.exitCode !== 0) {
    throw new ConvertKitError(
      "ENGINE_FAILED",
      `Spreadsheet conversion failed: ${(res.stderr || res.stdout).slice(0, 260)}`,
      500,
    );
  }
}
