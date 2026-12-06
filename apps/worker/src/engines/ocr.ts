import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ConvertKitError, type OcrLanguageCode } from "@convertkit/shared";
import { getWorkerEnv } from "../env.js";
import { runSandboxedCommand } from "../security/sandbox.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PDF_CHUNKS_SCRIPT = path.resolve(__dirname, "../../python/pdf_chunks.py");

export interface PdfChunkInfo {
  readonly index: number;
  readonly startPage: number;
  readonly endPage: number;
  readonly path: string;
}

export async function splitPdfIntoChunks(
  inputPdf: string,
  outDir: string,
  chunkSize: number,
  jobDir: string,
): Promise<{ pageCount: number; chunks: PdfChunkInfo[] }> {
  const env = getWorkerEnv();
  const res = await runSandboxedCommand(
    env.PYTHON_BIN,
    [PDF_CHUNKS_SCRIPT, "split", inputPdf, outDir, String(chunkSize)],
    { cwd: jobDir, timeoutMs: env.JOB_TIMEOUT_MS },
  );
  if (res.exitCode !== 0) {
    throw new ConvertKitError(
      "ENGINE_FAILED",
      `PDF chunk splitting failed: ${(res.stderr || res.stdout).slice(0, 240)}`,
      500,
    );
  }
  return JSON.parse(res.stdout.trim()) as {
    pageCount: number;
    chunks: PdfChunkInfo[];
  };
}

export async function runOcrmypdf(options: {
  readonly inputPdf: string;
  readonly outputPdf: string;
  readonly sidecarTxtPath?: string;
  readonly language: OcrLanguageCode;
  readonly forceOcr: boolean;
  readonly jobDir: string;
}): Promise<void> {
  const env = getWorkerEnv();
  const args: string[] = [
    "--deskew",
    "--rotate-pages",
    "--optimize",
    "1",
    "--jobs",
    "2",
    "-l",
    options.language,
  ];

  if (options.forceOcr) {
    args.push("--force-ocr");
  } else {
    args.push("--skip-text");
  }

  if (options.sidecarTxtPath) {
    args.push("--sidecar", options.sidecarTxtPath);
  }

  args.push(options.inputPdf, options.outputPdf);

  const res = await runSandboxedCommand(env.OCRMYPDF_BIN, args, {
    cwd: options.jobDir,
    timeoutMs: env.OCR_TIMEOUT_MS,
  });

  if (res.exitCode !== 0) {
    const combined = `${res.stderr}\n${res.stdout}`;
    if (/EncryptedPdfError|password/i.test(combined)) {
      throw new ConvertKitError(
        "ENCRYPTED_FILE",
        "Password-protected PDFs cannot be OCR'd.",
        422,
      );
    }
    throw new ConvertKitError(
      "ENGINE_FAILED",
      `OCRmyPDF failed (${res.exitCode}): ${combined.slice(0, 280)}`,
      500,
    );
  }
}

export async function formatTextFileAsMarkdown(
  inputTxt: string,
  outputMd: string,
): Promise<void> {
  const raw = await readFile(inputTxt, "utf8").catch(() => "");
  const pages = raw
    .split("\f")
    .map((p) => p.replace(/[ \t]+\n/g, "\n").trim())
    .filter((p) => p.length > 0);
  const md =
    pages.length > 1
      ? pages.map((p, idx) => `## Page ${idx + 1}\n\n${p}`).join("\n\n---\n\n") + "\n"
      : (pages[0] ?? "") + (pages.length > 0 ? "\n" : "");
  await writeFile(outputMd, md, "utf8");
}

export async function runSinglePdfOcrToMarkdown(params: {
  readonly inputPdf: string;
  readonly outputPath: string;
  readonly language: OcrLanguageCode;
  readonly jobDir: string;
  readonly extractRawTextOnly?: boolean;
}): Promise<void> {
  const env = getWorkerEnv();
  const searchablePdf = path.join(params.jobDir, "ocr-single.pdf");
  const sidecarPath = path.join(params.jobDir, "ocr-single-sidecar.txt");

  await runOcrmypdf({
    inputPdf: params.inputPdf,
    outputPdf: searchablePdf,
    sidecarTxtPath: sidecarPath,
    language: params.language,
    forceOcr: false,
    jobDir: params.jobDir,
  });

  const extractedTxt = path.join(params.jobDir, "ocr-extracted.txt");
  const txtRes = await runSandboxedCommand(
    env.PDFTOTEXT_BIN,
    ["-enc", "UTF-8", "-layout", searchablePdf, extractedTxt],
    { cwd: params.jobDir, timeoutMs: env.JOB_TIMEOUT_MS },
  ).catch(() => null);

  const textSource =
    txtRes && txtRes.exitCode === 0 ? extractedTxt : sidecarPath;

  if (params.extractRawTextOnly) {
    const raw = await readFile(textSource, "utf8").catch(() => "");
    await writeFile(params.outputPath, raw, "utf8");
    return;
  }

  await formatTextFileAsMarkdown(textSource, params.outputPath);
}
