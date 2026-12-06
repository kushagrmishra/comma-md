import { readFile, writeFile } from "node:fs/promises";
import {
  ConvertKitError,
  type SourceFormat,
  type TargetFormat,
} from "@convertkit/shared";
import { getWorkerEnv } from "../env.js";
import { sanitizeHtmlForConversion } from "../security/html-sanitize.js";
import { runSandboxedCommand } from "../security/sandbox.js";

function mapPandocFormat(
  fmt: SourceFormat | TargetFormat,
  direction: "from" | "to",
): string {
  switch (fmt) {
    case "MD":
      return direction === "to" ? "gfm-raw_html" : "gfm";
    case "TXT":
      return "plain";
    case "HTML":
      return "html";
    case "DOCX":
      return "docx";
    case "ODT":
      return "odt";
    case "RTF":
      return "rtf";
    case "EPUB":
      return "epub";
    case "RST":
      return "rst";
    default:
      throw new ConvertKitError(
        "CONVERSION_NOT_ALLOWED",
        `Format ${fmt} is not supported by Pandoc.`,
        400,
      );
  }
}

export async function convertViaPandoc(
  inputPath: string,
  outputPath: string,
  sourceFormat: SourceFormat,
  targetFormat: TargetFormat,
  jobDir: string,
): Promise<void> {
  const env = getWorkerEnv();
  const fromFmt = mapPandocFormat(sourceFormat, "from");
  const toFmt = mapPandocFormat(targetFormat, "to");

  let effectiveInput = inputPath;
  if (sourceFormat === "HTML") {
    const rawHtml = await readFile(inputPath, "utf8");
    const safeHtml = sanitizeHtmlForConversion(rawHtml);
    effectiveInput = `${inputPath}.sanitized.html`;
    await writeFile(effectiveInput, safeHtml, "utf8");
  }

  const args: string[] = [
    effectiveInput,
    "-f",
    fromFmt,
    "-t",
    toFmt,
    "-o",
    outputPath,
    "--wrap=none",
  ];

  const res = await runSandboxedCommand(env.PANDOC_BIN, args, {
    cwd: jobDir,
    timeoutMs: env.JOB_TIMEOUT_MS,
  });

  if (res.exitCode !== 0) {
    throw new ConvertKitError(
      "ENGINE_FAILED",
      `Pandoc failed (${res.exitCode}): ${(res.stderr || res.stdout).slice(0, 260)}`,
      500,
    );
  }
}
