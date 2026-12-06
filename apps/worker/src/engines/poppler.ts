import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { ConvertKitError, type TargetFormat } from "@convertkit/shared";
import { getWorkerEnv } from "../env.js";
import { runSandboxedCommand } from "../security/sandbox.js";
import { convertViaPandoc } from "./pandoc.js";

export interface PopplerConversionResult {
  readonly isZipOutput: boolean;
}

export async function convertPdfViaPoppler(
  inputPath: string,
  outputPath: string,
  targetFormat: TargetFormat,
  jobDir: string,
): Promise<PopplerConversionResult> {
  const env = getWorkerEnv();

  if (targetFormat !== "MD") {
    throw new ConvertKitError(
      "CONVERSION_NOT_ALLOWED",
      `Unsupported Poppler target ${targetFormat}.`,
      400,
    );
  }

  const htmlDir = path.join(jobDir, "poppler-md-html");
  await mkdir(htmlDir, { recursive: true });
  const outPrefix = path.join(htmlDir, "document.html");
  const htmlRes = await runSandboxedCommand(
    env.PDFTOHTML_BIN,
    ["-s", "-noframes", "-enc", "UTF-8", inputPath, outPrefix],
    { cwd: htmlDir, timeoutMs: env.JOB_TIMEOUT_MS },
  ).catch(() => null);

  if (htmlRes && htmlRes.exitCode === 0) {
    const entries = await readdir(htmlDir);
    const mainHtml =
      entries.find((e) => e === "document.html") ??
      entries.find((e) => e.endsWith(".html"));
    if (mainHtml) {
      await convertViaPandoc(
        path.join(htmlDir, mainHtml),
        outputPath,
        "HTML",
        "MD",
        jobDir,
      );
      const mdText = await readFile(outputPath, "utf8").catch(() => "");
      if (mdText.trim().length > 0) {
        return { isZipOutput: false };
      }
    }
  }

  // Fallback to pdftotext formatted into Markdown paragraphs
  const rawTxt = path.join(jobDir, "poppler-md-fallback.txt");
  const txtRes = await runSandboxedCommand(
    env.PDFTOTEXT_BIN,
    ["-enc", "UTF-8", inputPath, rawTxt],
    { cwd: jobDir, timeoutMs: env.JOB_TIMEOUT_MS },
  );
  if (txtRes.exitCode !== 0) {
    throw new ConvertKitError(
      "ENGINE_FAILED",
      `PDF -> MD failed: ${(txtRes.stderr || txtRes.stdout).slice(0, 240)}`,
      500,
    );
  }
  const raw = await readFile(rawTxt, "utf8").catch(() => "");
  const pages = raw
    .split("\f")
    .map((p) => p.trim())
    .filter(Boolean);
  const md =
    pages.length > 1
      ? pages.map((p, i) => `## Page ${i + 1}\n\n${p}`).join("\n\n---\n\n") + "\n"
      : (pages[0] ?? "") + "\n";
  await writeFile(outputPath, md, "utf8");
  return { isZipOutput: false };
}
