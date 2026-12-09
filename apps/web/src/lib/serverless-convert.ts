import JSZip from "jszip";
import mammoth from "mammoth";
import TurndownService from "turndown";
import * as XLSX from "xlsx";
import { extractText } from "unpdf";
import {
  CommaMdError,
  SourceFormatSchema,
  buildOutputFilename,
  getMimeTypeForFormat,
  type SourceFormat,
} from "@comma-md/shared";
import { prisma } from "@comma-md/db";
import { logEvent } from "./logger";
import { deleteS3Object, putObjectBuffer, readObjectBuffer } from "./s3";

const SERVERLESS_SUPPORTED_FORMATS = new Set<SourceFormat>([
  "DOCX",
  "XLSX",
  "XLS",
  "CSV",
  "PPTX",
  "HTML",
  "TXT",
  "RST",
  "EPUB",
  "PDF",
]);

export function canConvertInServerless(
  sourceFormat: SourceFormat,
  ocrEnabled: boolean,
): boolean {
  if (ocrEnabled) return false;
  return SERVERLESS_SUPPORTED_FORMATS.has(sourceFormat);
}

function createTurndown(): TurndownService {
  const td = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
  });
  td.remove(["script", "style", "noscript"]);
  return td;
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function escapePipeCell(cell: unknown): string {
  return String(cell ?? "")
    .replace(/\r?\n+/g, " ")
    .replace(/\|/g, "\\|")
    .trim();
}

function rowsToMarkdownTable(rows: unknown[][]): string {
  const nonEmpty = rows.filter((r) =>
    r.some((c) => c !== null && c !== undefined && String(c).trim() !== ""),
  );
  if (nonEmpty.length === 0) return "";
  const colCount = Math.max(...nonEmpty.map((r) => r.length), 1);
  const padRow = (r: unknown[]) =>
    Array.from({ length: colCount }, (_, i) => escapePipeCell(r[i]));

  const header = padRow(nonEmpty[0] ?? []);
  const sep = Array.from({ length: colCount }, () => "---");
  const lines = [
    `| ${header.join(" | ")} |`,
    `| ${sep.join(" | ")} |`,
    ...nonEmpty.slice(1).map((r) => `| ${padRow(r).join(" | ")} |`),
  ];
  return lines.join("\n");
}

async function convertDocxBuffer(buffer: Buffer): Promise<string> {
  const { value: html } = await mammoth.convertToHtml({ buffer });
  return createTurndown().turndown(html).trim();
}

function convertSpreadsheetBuffer(buffer: Buffer, isCsv: boolean): string {
  const workbook = isCsv
    ? XLSX.read(buffer.toString("utf8"), { type: "string" })
    : XLSX.read(buffer, { type: "buffer" });

  const sections: string[] = [];
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: "",
    });
    const table = rowsToMarkdownTable(rows);
    if (!table) continue;
    if (workbook.SheetNames.length > 1) {
      sections.push(`## ${sheetName}\n\n${table}`);
    } else {
      sections.push(table);
    }
  }
  return sections.join("\n\n").trim();
}

function extractXmlParagraphs(xml: string): string[] {
  return Array.from(xml.matchAll(/<(?:[a-z0-9_-]+:)?p\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?p>/gi))
    .map((m) =>
      Array.from(
        (m[1] ?? "").matchAll(/<(?:[a-z0-9_-]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?t>/gi),
      )
        .map((t) => decodeXmlEntities(t[1] ?? ""))
        .join("")
        .trim(),
    )
    .filter(Boolean);
}

async function convertPptxBuffer(buffer: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);
  const slideEntries = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
      const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
      return na - nb;
    });

  if (slideEntries.length === 0) {
    throw new CommaMdError(
      "ENGINE_FAILED",
      "No slides found inside PPTX archive.",
      422,
    );
  }

  const sections: string[] = [];
  for (let i = 0; i < slideEntries.length; i += 1) {
    const entryName = slideEntries[i];
    if (!entryName) continue;
    const slideNum = entryName.match(/slide(\d+)\.xml/i)?.[1] ?? String(i + 1);
    const xml = await zip.file(entryName)!.async("string");
    const paragraphs = extractXmlParagraphs(xml);

    const lines: string[] = [`## Slide ${i + 1}`];
    if (paragraphs.length > 0) {
      lines.push("", ...paragraphs);
    } else {
      lines.push("", "_(No extractable text on slide)_");
    }

    const notesEntry = zip.file(`ppt/notesSlides/notesSlide${slideNum}.xml`);
    if (notesEntry) {
      const notesXml = await notesEntry.async("string");
      const notesParas = extractXmlParagraphs(notesXml).filter(
        (p) => p !== slideNum,
      );
      if (notesParas.length > 0) {
        lines.push("", `> Notes: ${notesParas.join(" ")}`);
      }
    }

    sections.push(lines.join("\n"));
  }
  return sections.join("\n\n").trim();
}

async function convertEpubBuffer(buffer: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);
  const htmlEntries = Object.keys(zip.files)
    .filter((name) => /\.(xhtml|html|htm)$/i.test(name) && !name.includes("nav."))
    .sort();
  const td = createTurndown();
  const parts: string[] = [];
  for (const name of htmlEntries) {
    const html = await zip.file(name)?.async("string");
    if (!html) continue;
    const md = td.turndown(html).trim();
    if (md) parts.push(md);
  }
  return parts.join("\n\n---\n\n").trim();
}

async function convertPdfBuffer(buffer: Buffer): Promise<string> {
  const result = await extractText(new Uint8Array(buffer), {
    mergePages: false,
  });
  const pages = Array.isArray(result.text)
    ? result.text
    : [String(result.text ?? "")];
  const nonEmptyPages = pages
    .map((p, idx) => ({ text: p.trim(), page: idx + 1 }))
    .filter((p) => p.text.length > 0);

  if (nonEmptyPages.length === 0) {
    throw new CommaMdError(
      "OCR_REQUIRED",
      "This PDF appears to contain scanned images with no selectable text. Enable OCR with a running Docker worker to convert scanned PDFs.",
      422,
    );
  }

  return nonEmptyPages
    .map((p) =>
      nonEmptyPages.length > 1 ? `<!-- Page ${p.page} -->\n\n${p.text}` : p.text,
    )
    .join("\n\n")
    .trim();
}

export async function convertBufferToMarkdown(
  buffer: Buffer,
  sourceFormat: SourceFormat,
): Promise<string> {
  switch (sourceFormat) {
    case "DOCX":
      return convertDocxBuffer(buffer);
    case "XLSX":
    case "XLS":
      return convertSpreadsheetBuffer(buffer, false);
    case "CSV":
      return convertSpreadsheetBuffer(buffer, true);
    case "PPTX":
      return convertPptxBuffer(buffer);
    case "HTML":
      return createTurndown().turndown(buffer.toString("utf8")).trim();
    case "TXT":
    case "RST":
      return buffer.toString("utf8").replace(/\r\n/g, "\n").trim();
    case "EPUB":
      return convertEpubBuffer(buffer);
    case "PDF":
      return convertPdfBuffer(buffer);
    default:
      throw new CommaMdError(
        "ENGINE_FAILED",
        `${sourceFormat} conversion requires the Docker worker container.`,
        422,
      );
  }
}

export async function processServerlessConversionJob(
  jobId: string,
): Promise<void> {
  const claimed = await prisma.conversionJob.updateMany({
    where: { id: jobId, status: "QUEUED" },
    data: {
      status: "PROCESSING",
      progress: 25,
      stage: "converting",
    },
  });
  if (claimed.count === 0) return;

  const startedMs = Date.now();
  const job = await prisma.conversionJob.findUnique({
    where: { id: jobId },
    include: { sourceFile: true },
  });
  if (!job || !job.sourceFile) return;

  const sourceFormat = SourceFormatSchema.parse(
    job.sourceFile.detectedFormat ?? "TXT",
  );

  if (!canConvertInServerless(sourceFormat, job.ocrEnabled)) {
    await prisma.conversionJob.update({
      where: { id: job.id },
      data: {
        status: "FAILED",
        progress: 100,
        stage: "failed",
        errorCode: "WORKER_REQUIRED",
        errorMessage: job.ocrEnabled
          ? "OCR requires the Docker worker container. Uncheck OCR for selectable-text PDFs."
          : `${sourceFormat} requires the Docker worker container.`,
        completedAt: new Date(),
      },
    });
    return;
  }

  try {
    const sourceBytes = await readObjectBuffer(job.sourceFile.storageKey);
    const markdown = await convertBufferToMarkdown(sourceBytes, sourceFormat);
    const outputName = buildOutputFilename(job.sourceFile.sanitizedName, "MD");
    const outputKey = `outputs/${job.batchId}/${job.id}/${outputName}`;
    const outputSizeBytes = await putObjectBuffer(
      outputKey,
      markdown.length > 0 ? `${markdown}\n` : "",
      getMimeTypeForFormat("MD"),
    );

    // Delete uploaded source object immediately once converted
    await deleteS3Object(job.sourceFile.storageKey).catch(() => {});

    const durationMs = Date.now() - startedMs;
    await prisma.conversionJob.update({
      where: { id: job.id },
      data: {
        status: "DONE",
        progress: 100,
        stage: "done",
        outputKey,
        outputName,
        outputSizeBytes: BigInt(outputSizeBytes),
        isZipOutput: false,
        durationMs,
        completedAt: new Date(),
      },
    });
  } catch (err) {
    const errorCode = err instanceof CommaMdError ? err.code : "ENGINE_FAILED";
    const errorMessage =
      err instanceof Error ? err.message : "Conversion failed.";
    logEvent("error", "job.serverless_convert_failed", {
      jobId: job.id,
      error: errorMessage,
    });
    await prisma.conversionJob.update({
      where: { id: job.id },
      data: {
        status: "FAILED",
        progress: 100,
        stage: "failed",
        errorCode,
        errorMessage,
        completedAt: new Date(),
      },
    });
  }
}
