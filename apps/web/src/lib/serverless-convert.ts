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
import {
  deleteS3Object,
  isS3NotFoundError,
  putObjectBuffer,
  readObjectBuffer,
} from "./s3";

const SERVERLESS_SUPPORTED_FORMATS = new Set<SourceFormat>([
  "DOCX",
  "DOC",
  "XLSX",
  "XLS",
  "CSV",
  "PPTX",
  "PPT",
  "ODT",
  "RTF",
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
  if (cell instanceof Date) {
    return Number.isNaN(cell.getTime()) ? "" : cell.toISOString().split("T")[0]!;
  }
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
    ? XLSX.read(buffer.toString("utf8"), { type: "string", cellDates: true })
    : XLSX.read(buffer, { type: "buffer", cellDates: true });

  const sections: string[] = [];
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: "",
      raw: false,
    });
    const table = rowsToMarkdownTable(rows);
    if (!table) continue;
    if (workbook.SheetNames.length > 1) {
      sections.push(`## ${sheetName}\n\n${table}`);
    } else {
      sections.push(table);
    }
  }
  return sections.length > 0 ? sections.join("\n\n").trim() : "_(Empty spreadsheet)_";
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

async function convertOdtBuffer(buffer: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);
  const contentFile = zip.file("content.xml");
  if (!contentFile) {
    throw new CommaMdError("ENGINE_FAILED", "Missing content.xml in ODT archive.", 422);
  }
  const xml = await contentFile.async("string");
  const blocks: string[] = [];
  const blockRegex = /<text:(h|p)\b([^>]*)>([\s\S]*?)<\/text:\1>/gi;
  for (const match of xml.matchAll(blockRegex)) {
    const tag = (match[1] ?? "p").toLowerCase();
    const attrs = match[2] ?? "";
    const inner = decodeXmlEntities(
      (match[3] ?? "")
        .replace(/<text:line-break\s*\/?>/gi, "\n")
        .replace(/<text:tab\s*\/?>/gi, " ")
        .replace(/<[^>]+>/g, ""),
    )
      .replace(/[ \t]+/g, " ")
      .trim();
    if (!inner) continue;
    if (tag === "h") {
      const levelMatch = attrs.match(/text:outline-level=["'](\d+)["']/i);
      const level = Math.min(6, Math.max(1, Number(levelMatch?.[1] ?? 2)));
      blocks.push(`${"#".repeat(level)} ${inner}`);
    } else {
      blocks.push(inner);
    }
  }
  return blocks.join("\n\n").trim();
}

function convertRtfBuffer(buffer: Buffer): string {
  const rtf = buffer.toString("latin1");
  const skipDestinations = new Set([
    "fonttbl",
    "colortbl",
    "stylesheet",
    "info",
    "pict",
    "object",
    "header",
    "footer",
    "headerl",
    "headerr",
    "headerf",
    "footerl",
    "footerr",
    "footerf",
    "fldinst",
    "datafield",
  ]);

  let out = "";
  const stack: Array<{ uc: number; skip: boolean }> = [];
  let uc = 1;
  let skip = false;
  let i = 0;

  while (i < rtf.length) {
    const ch = rtf[i]!;
    if (ch === "{") {
      stack.push({ uc, skip });
      if (rtf[i + 1] === "\\" && rtf[i + 2] === "*") {
        skip = true;
        i += 3;
        continue;
      }
      i += 1;
      continue;
    }
    if (ch === "}") {
      const prev = stack.pop();
      if (prev) {
        uc = prev.uc;
        skip = prev.skip;
      }
      i += 1;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      i += 1;
      continue;
    }
    if (ch === "\\") {
      const next = rtf[i + 1];
      if (!next) break;
      if (next === "\\" || next === "{" || next === "}") {
        if (!skip) out += next;
        i += 2;
        continue;
      }
      if (next === "'") {
        const hex = rtf.slice(i + 2, i + 4);
        const code = Number.parseInt(hex, 16);
        if (!skip && Number.isFinite(code)) {
          out += String.fromCharCode(code);
        }
        i += 4;
        continue;
      }
      if (next === "~") {
        if (!skip) out += " ";
        i += 2;
        continue;
      }
      if (next === "-" || next === "_") {
        if (!skip && next === "_") out += "-";
        i += 2;
        continue;
      }
      const ctrlMatch = rtf.slice(i + 1).match(/^([a-zA-Z]+)(-?\d+)? ?/);
      if (ctrlMatch) {
        const word = ctrlMatch[1]!;
        const arg = ctrlMatch[2];
        i += 1 + ctrlMatch[0].length;
        if (skipDestinations.has(word)) {
          skip = true;
        } else if (word === "uc" && arg !== undefined) {
          uc = Math.max(0, Number(arg));
        } else if (word === "u" && arg !== undefined) {
          let codePoint = Number(arg);
          if (codePoint < 0) codePoint += 65536;
          if (!skip) out += String.fromCharCode(codePoint);
          // Skip fallback characters
          let skipped = 0;
          while (skipped < uc && i < rtf.length && rtf[i] !== "\\" && rtf[i] !== "{" && rtf[i] !== "}") {
            i += 1;
            skipped += 1;
          }
        } else if (!skip && (word === "par" || word === "line")) {
          out += "\n\n";
        } else if (!skip && word === "tab") {
          out += "\t";
        }
        continue;
      }
      i += 2;
      continue;
    }
    if (!skip) out += ch;
    i += 1;
  }

  return out
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractReadableTextRuns(bytes: Uint8Array): string {
  // Check if a file with .doc extension is actually RTF or HTML
  const head = Buffer.from(bytes.slice(0, 64)).toString("latin1").trimStart();
  if (head.startsWith("{\\rtf")) {
    return convertRtfBuffer(Buffer.from(bytes));
  }
  if (head.toLowerCase().startsWith("<html") || head.toLowerCase().startsWith("<!doctype html")) {
    return createTurndown().turndown(Buffer.from(bytes).toString("utf8")).trim();
  }

  // Extract clean UTF-16LE and ASCII runs from binary Word stream
  const buf = Buffer.from(bytes);
  const lines: string[] = [];
  let current = "";
  for (let i = 0; i + 1 < buf.length; i += 2) {
    const code = buf.readUInt16LE(i);
    if (code === 0x000d || code === 0x000a) {
      if (current.trim().length >= 3) lines.push(current.trim());
      current = "";
    } else if (
      (code >= 0x0020 && code <= 0x007e) ||
      (code >= 0x00a0 && code <= 0x024f)
    ) {
      current += String.fromCharCode(code);
    } else {
      if (current.trim().length >= 4) lines.push(current.trim());
      current = "";
    }
  }
  if (current.trim().length >= 4) lines.push(current.trim());

  if (lines.length > 0) {
    return lines.join("\n\n").trim();
  }

  // Fallback ASCII runs
  const asciiMatches = buf
    .toString("latin1")
    .replace(/\r/g, "\n")
    .match(/[\x20-\x7E\n]{6,}/g);
  return (asciiMatches ?? []).join("\n\n").trim();
}

function convertDocBuffer(buffer: Buffer): string {
  try {
    const cfb = XLSX.CFB.read(buffer, { type: "buffer" });
    const wordEntry = XLSX.CFB.find(cfb, "/WordDocument");
    if (wordEntry?.content) {
      const text = extractReadableTextRuns(Uint8Array.from(wordEntry.content));
      if (text) return text;
    }
  } catch {
    // Fallback if .doc is RTF/HTML/plain text saved with .doc extension
  }
  const fallback = extractReadableTextRuns(buffer);
  if (!fallback) {
    throw new CommaMdError(
      "ENGINE_FAILED",
      "Could not extract text from legacy .doc binary.",
      422,
    );
  }
  return fallback;
}

function convertPptBuffer(buffer: Buffer): string {
  const cfb = XLSX.CFB.read(buffer, { type: "buffer" });
  const pptEntry = XLSX.CFB.find(cfb, "/PowerPoint Document");
  if (!pptEntry?.content) {
    throw new CommaMdError(
      "ENGINE_FAILED",
      "Missing PowerPoint Document stream in .ppt binary.",
      422,
    );
  }

  const stream = Buffer.from(pptEntry.content);
  const chunks: string[] = [];
  let offset = 0;

  while (offset + 8 <= stream.length) {
    const verAndInst = stream.readUInt16LE(offset);
    const recVer = verAndInst & 0x0f;
    const recType = stream.readUInt16LE(offset + 2);
    const recLen = stream.readUInt32LE(offset + 4);
    offset += 8;

    if (recVer === 0x0f) {
      // Container record: descend into children
      continue;
    }
    if (offset + recLen > stream.length) break;

    if (recType === 0x0fa0) {
      // TextCharsAtom (UTF-16LE)
      const text = stream
        .subarray(offset, offset + recLen)
        .toString("utf16le")
        .replace(/[\r\x0b]+/g, "\n")
        .trim();
      if (text) chunks.push(text);
    } else if (recType === 0x0fa8) {
      // TextBytesAtom (Latin-1)
      const text = stream
        .subarray(offset, offset + recLen)
        .toString("latin1")
        .replace(/[\r\x0b]+/g, "\n")
        .trim();
      if (text) chunks.push(text);
    }

    offset += recLen;
  }

  return chunks.join("\n\n").trim();
}

export async function convertBufferToMarkdown(
  buffer: Buffer,
  sourceFormat: SourceFormat,
): Promise<string> {
  switch (sourceFormat) {
    case "DOCX":
      return convertDocxBuffer(buffer);
    case "DOC":
      return convertDocBuffer(buffer);
    case "XLSX":
    case "XLS":
      return convertSpreadsheetBuffer(buffer, false);
    case "CSV":
      return convertSpreadsheetBuffer(buffer, true);
    case "PPTX":
      return convertPptxBuffer(buffer);
    case "PPT":
      return convertPptBuffer(buffer);
    case "ODT":
      return convertOdtBuffer(buffer);
    case "RTF":
      return convertRtfBuffer(buffer);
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
      startedAt: new Date(),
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
    let sourceBytes: Buffer;
    try {
      sourceBytes = await readObjectBuffer(job.sourceFile.storageKey);
    } catch (readErr) {
      if (isS3NotFoundError(readErr)) {
        await prisma.uploadedFile
          .update({
            where: { id: job.sourceFileId },
            data: { status: "EXPIRED" },
          })
          .catch(() => {});
        throw new CommaMdError(
          "FILE_EXPIRED",
          "Source file is no longer available in storage. Please re-upload the file.",
          410,
        );
      }
      throw readErr;
    }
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
    await prisma.uploadedFile
      .update({
        where: { id: job.sourceFileId },
        data: { status: "EXPIRED" },
      })
      .catch(() => {});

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
