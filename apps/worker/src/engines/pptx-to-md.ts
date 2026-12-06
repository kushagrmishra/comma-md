import path from "node:path";
import { fileURLToPath } from "node:url";
import { ConvertKitError } from "@convertkit/shared";
import { getWorkerEnv } from "../env.js";
import { runSandboxedCommand } from "../security/sandbox.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PPTX_TO_MD_SCRIPT = path.resolve(
  __dirname,
  "../../python/pptx_to_md.py",
);

export async function convertPptxToMarkdown(
  inputPptx: string,
  outputMd: string,
  jobDir: string,
): Promise<void> {
  const env = getWorkerEnv();
  const res = await runSandboxedCommand(
    env.PYTHON_BIN,
    [PPTX_TO_MD_SCRIPT, inputPptx, outputMd],
    { cwd: jobDir, timeoutMs: env.JOB_TIMEOUT_MS },
  );
  if (res.exitCode !== 0) {
    throw new ConvertKitError(
      "ENGINE_FAILED",
      `PPTX -> MD extraction failed: ${(res.stderr || res.stdout).slice(0, 240)}`,
      500,
    );
  }
}
