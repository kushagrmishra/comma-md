import { copyFile, mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import {
  ConvertKitError,
  getExtensionForFormat,
  type SourceFormat,
  type TargetFormat,
} from "@convertkit/shared";
import { getWorkerEnv } from "../env.js";
import { runSandboxedCommand } from "../security/sandbox.js";

export async function convertViaLibreOffice(
  inputPath: string,
  outputPath: string,
  sourceFormat: SourceFormat,
  targetExtOrFormat: TargetFormat | "docx" | "xlsx" | "pptx",
  jobDir: string,
): Promise<void> {
  const env = getWorkerEnv();
  const profileDir = path.join(jobDir, "lo-profile");
  const outDir = path.join(jobDir, "lo-out");
  await Promise.all([
    mkdir(profileDir, { recursive: true }),
    mkdir(outDir, { recursive: true }),
  ]);

  const targetExt =
    targetExtOrFormat === "docx" ||
    targetExtOrFormat === "xlsx" ||
    targetExtOrFormat === "pptx"
      ? targetExtOrFormat
      : getExtensionForFormat(targetExtOrFormat);
  const args: string[] = [
    "--headless",
    "--norestore",
    "--invisible",
    "--nodefault",
    "--nolockcheck",
    `-env:UserInstallation=file://${profileDir}`,
  ];

  if (sourceFormat === "PDF" && targetExt === "docx") {
    args.push("--infilter=writer_pdf_import");
  }

  args.push("--convert-to", targetExt, "--outdir", outDir, inputPath);

  const res = await runSandboxedCommand(env.LIBREOFFICE_BIN, args, {
    cwd: jobDir,
    timeoutMs: env.JOB_TIMEOUT_MS,
  });

  if (res.exitCode !== 0) {
    if (/password|encrypted/i.test(res.stderr + res.stdout)) {
      throw new ConvertKitError(
        "ENCRYPTED_FILE",
        "Password-protected file cannot be converted.",
        422,
      );
    }
    throw new ConvertKitError(
      "ENGINE_FAILED",
      `LibreOffice conversion failed (${res.exitCode}): ${(res.stderr || res.stdout).slice(0, 260)}`,
      500,
    );
  }

  const entries = await readdir(outDir);
  const expected = entries.find((f) =>
    f.toLowerCase().endsWith(`.${targetExt.toLowerCase()}`),
  );
  if (!expected) {
    throw new ConvertKitError(
      "ENGINE_FAILED",
      `LibreOffice produced no .${targetExt} output file.`,
      500,
    );
  }

  await copyFile(path.join(outDir, expected), outputPath);
}
