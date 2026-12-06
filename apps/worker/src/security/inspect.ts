import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ConvertKitError,
  type ErrorCode,
  type SourceFormat,
} from "@convertkit/shared";
import { getWorkerEnv } from "../env.js";
import { runSandboxedCommand } from "./sandbox.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PYTHON_INSPECT_SCRIPT = path.resolve(
  __dirname,
  "../../python/inspect_file.py",
);

export interface FileInspectionResult {
  readonly pageCount: number | null;
  readonly isLikelyScanned: boolean;
}

interface RawInspectResponse {
  readonly ok: boolean;
  readonly errorCode?: ErrorCode;
  readonly errorMessage?: string;
  readonly pageCount?: number | null;
  readonly isLikelyScanned?: boolean | null;
  readonly fallbackPdfInfo?: boolean;
}

export async function inspectDownloadedFile(
  localPath: string,
  format: SourceFormat,
  cwd: string,
): Promise<FileInspectionResult> {
  const env = getWorkerEnv();

  if (
    format === "DOCX" ||
    format === "XLSX" ||
    format === "PPTX" ||
    format === "ODT" ||
    format === "EPUB" ||
    format === "DOC" ||
    format === "XLS" ||
    format === "PPT" ||
    format === "PDF"
  ) {
    const pyRes = await runSandboxedCommand(
      env.PYTHON_BIN,
      [
        PYTHON_INSPECT_SCRIPT,
        format,
        localPath,
        String(env.MAX_PDF_PAGES),
        String(env.MAX_EXPANDED_BYTES),
      ],
      { cwd, timeoutMs: 30_000 },
    );

    if (pyRes.exitCode !== 0 && !pyRes.stdout.trim()) {
      throw new ConvertKitError(
        "CORRUPT_FILE",
        `File inspection failed: ${pyRes.stderr.slice(0, 200)}`,
        422,
      );
    }

    const parsed = JSON.parse(pyRes.stdout.trim()) as RawInspectResponse;
    if (!parsed.ok) {
      throw new ConvertKitError(
        parsed.errorCode ?? "CORRUPT_FILE",
        parsed.errorMessage ?? "File validation failed.",
        422,
      );
    }

    if (format !== "PDF") {
      return { pageCount: null, isLikelyScanned: false };
    }

    let pageCount = parsed.pageCount ?? null;

    if (parsed.fallbackPdfInfo || pageCount === null) {
      const infoRes = await runSandboxedCommand(env.PDFINFO_BIN, [localPath], {
        cwd,
        timeoutMs: 20_000,
      }).catch(() => null);
      if (infoRes && infoRes.exitCode !== 0) {
        if (/password|encrypted/i.test(infoRes.stderr)) {
          throw new ConvertKitError(
            "ENCRYPTED_FILE",
            "Password-protected PDFs are not supported.",
            422,
          );
        }
        throw new ConvertKitError(
          "CORRUPT_FILE",
          `PDF could not be parsed: ${infoRes.stderr.slice(0, 180)}`,
          422,
        );
      }
      if (infoRes) {
        if (/Encrypted:\s+yes/i.test(infoRes.stdout)) {
          throw new ConvertKitError(
            "ENCRYPTED_FILE",
            "Password-protected PDFs are not supported.",
            422,
          );
        }
        const pagesMatch = /Pages:\s+(\d+)/i.exec(infoRes.stdout);
        if (pagesMatch?.[1]) {
          pageCount = Number(pagesMatch[1]);
        }
      }
    }

    if (pageCount !== null && pageCount > env.MAX_PDF_PAGES) {
      throw new ConvertKitError(
        "PAGE_LIMIT_EXCEEDED",
        `PDF has ${pageCount} pages, exceeding the ${env.MAX_PDF_PAGES}-page safety cap.`,
        422,
      );
    }

    const sampleLastPage = Math.max(1, Math.min(pageCount ?? 5, 5));
    const txtPath = path.join(cwd, "preflight-sample.txt");
    const txtRes = await runSandboxedCommand(
      env.PDFTOTEXT_BIN,
      ["-f", "1", "-l", String(sampleLastPage), localPath, txtPath],
      { cwd, timeoutMs: 20_000 },
    ).catch(() => null);

    let isLikelyScanned = false;
    if (txtRes && txtRes.exitCode === 0) {
      const sampleText = await readFile(txtPath, "utf8").catch(() => "");
      const nonWhitespaceChars = sampleText.replace(/\s+/g, "").length;
      const avgPerPage = nonWhitespaceChars / sampleLastPage;
      isLikelyScanned = avgPerPage < 25;
    }

    return {
      pageCount,
      isLikelyScanned,
    };
  }

  return { pageCount: null, isLikelyScanned: false };
}
