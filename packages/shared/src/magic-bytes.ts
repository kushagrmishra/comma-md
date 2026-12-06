import { extractSanitizedExtension } from "./filename.js";
import {
  DISALLOWED_MEDIA_EXTENSIONS,
  FORMAT_METADATA,
  type SourceFormat,
} from "./formats.js";

export interface MagicDetectionResult {
  readonly detectedFormat: SourceFormat | null;
  readonly reason:
    | "MATCHED"
    | "MEDIA_NOT_ALLOWED"
    | "EXTENSION_MISMATCH"
    | "ENCRYPTED_OFFICE"
    | "UNSUPPORTED_ARCHIVE"
    | "NEEDS_ZIP_CENTRAL_DIR"
    | "INVALID_BINARY"
    | "EMPTY_BUFFER"
    | "UNRECOGNIZED";
  readonly detail?: string;
}

function startsWithBytes(
  buf: Uint8Array,
  signature: readonly number[],
  offset = 0,
): boolean {
  if (buf.length < offset + signature.length) {
    return false;
  }
  for (let i = 0; i < signature.length; i += 1) {
    if (buf[offset + i] !== signature[i]) {
      return false;
    }
  }
  return true;
}

function findAsciiSubsequence(
  buf: Uint8Array,
  needle: string,
  maxOffset: number,
): number {
  const limit = Math.min(buf.length, maxOffset);
  const needleLen = needle.length;
  for (let i = 0; i <= limit - needleLen; i += 1) {
    let matched = true;
    for (let j = 0; j < needleLen; j += 1) {
      if (buf[i + j] !== needle.charCodeAt(j)) {
        matched = false;
        break;
      }
    }
    if (matched) {
      return i;
    }
  }
  return -1;
}

function readUint16LE(buf: Uint8Array, offset: number): number {
  return (buf[offset] ?? 0) | ((buf[offset + 1] ?? 0) << 8);
}

function readUint32LE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset] ?? 0) |
      ((buf[offset + 1] ?? 0) << 8) |
      ((buf[offset + 2] ?? 0) << 16) |
      ((buf[offset + 3] ?? 0) << 24)) >>>
    0
  );
}

export interface ZipInspection {
  readonly entryNames: string[];
  readonly mimetypeContent?: string;
}

/**
 * Extracts ZIP local file entry names from an initial header slice and/or
 * Central Directory entries from a tail buffer without decompressing payloads.
 */
export function inspectZipMetadataBuffers(
  header: Uint8Array,
  tail?: Uint8Array,
): ZipInspection {
  const names = new Set<string>();
  let mimetypeContent: string | undefined;
  const decoder = new TextDecoder("utf-8", { fatal: false });

  let pos = 0;
  while (pos + 30 <= header.length) {
    if (
      header[pos] !== 0x50 ||
      header[pos + 1] !== 0x4b ||
      header[pos + 2] !== 0x03 ||
      header[pos + 3] !== 0x04
    ) {
      break;
    }
    const compressionMethod = readUint16LE(header, pos + 8);
    const compressedSize = readUint32LE(header, pos + 18);
    const filenameLen = readUint16LE(header, pos + 26);
    const extraLen = readUint16LE(header, pos + 28);
    const nameStart = pos + 30;
    const nameEnd = nameStart + filenameLen;
    if (nameEnd > header.length) {
      break;
    }
    const entryName = decoder.decode(header.subarray(nameStart, nameEnd));
    names.add(entryName);

    const dataStart = nameEnd + extraLen;
    if (
      entryName === "mimetype" &&
      compressionMethod === 0 &&
      compressedSize > 0 &&
      compressedSize < 256 &&
      dataStart + compressedSize <= header.length
    ) {
      mimetypeContent = decoder
        .decode(header.subarray(dataStart, dataStart + compressedSize))
        .trim();
    }

    if (compressedSize === 0xffffffff) {
      break;
    }
    const nextPos = dataStart + compressedSize;
    if (nextPos <= pos || nextPos + 30 > header.length) {
      break;
    }
    pos = nextPos;
  }

  if (tail && tail.length >= 46) {
    for (let i = 0; i <= tail.length - 46; i += 1) {
      if (
        tail[i] === 0x50 &&
        tail[i + 1] === 0x4b &&
        tail[i + 2] === 0x01 &&
        tail[i + 3] === 0x02
      ) {
        const filenameLen = readUint16LE(tail, i + 28);
        const extraLen = readUint16LE(tail, i + 30);
        const commentLen = readUint16LE(tail, i + 32);
        const nameStart = i + 46;
        const nameEnd = nameStart + filenameLen;
        if (nameEnd <= tail.length && filenameLen > 0 && filenameLen < 512) {
          names.add(decoder.decode(tail.subarray(nameStart, nameEnd)));
          i = nameEnd + extraLen + commentLen - 1;
        }
      }
    }
  }

  return {
    entryNames: [...names],
    mimetypeContent,
  };
}

function classifyZipEntries(
  inspection: ZipInspection,
): SourceFormat | "NEEDS_MORE" | null {
  if (
    inspection.mimetypeContent === "application/vnd.oasis.opendocument.text"
  ) {
    return "ODT";
  }
  if (inspection.mimetypeContent === "application/epub+zip") {
    return "EPUB";
  }

  const lower = inspection.entryNames.map((n) => n.toLowerCase());
  const hasOdtManifest =
    lower.includes("mimetype") &&
    (lower.includes("content.xml") || lower.includes("meta-inf/manifest.xml"));
  if (hasOdtManifest && !lower.some((n) => n.endsWith(".opf"))) {
    return "ODT";
  }

  if (lower.includes("meta-inf/container.xml") || lower.some((n) => n.endsWith(".opf"))) {
    return "EPUB";
  }

  if (lower.some((n) => n.startsWith("word/"))) {
    return "DOCX";
  }
  if (lower.some((n) => n.startsWith("xl/"))) {
    return "XLSX";
  }
  if (lower.some((n) => n.startsWith("ppt/"))) {
    return "PPTX";
  }

  if (lower.includes("[content_types].xml") || lower.includes("_rels/.rels")) {
    return "NEEDS_MORE";
  }
  return null;
}

function isLikelyUtf16Text(buf: Uint8Array): boolean {
  if (buf.length < 4) return false;
  const isLE = buf[0] === 0xff && buf[1] === 0xfe;
  const isBE = buf[0] === 0xfe && buf[1] === 0xff;
  if (!isLE && !isBE) return false;

  const limit = Math.min(buf.length - (buf.length % 2), 4096);
  let printableCount = 0;
  let totalChars = 0;
  for (let i = 2; i + 1 < limit; i += 2) {
    const code = isLE
      ? (buf[i] ?? 0) | ((buf[i + 1] ?? 0) << 8)
      : ((buf[i] ?? 0) << 8) | (buf[i + 1] ?? 0);
    if (code === 0) return false;
    totalChars += 1;
    if (
      code === 9 ||
      code === 10 ||
      code === 13 ||
      (code >= 32 && code !== 127)
    ) {
      printableCount += 1;
    }
  }
  return totalChars > 0 && printableCount / totalChars >= 0.9;
}

function decodeValidatedText(buf: Uint8Array): string | null {
  if (buf.length === 0) return null;

  if (isLikelyUtf16Text(buf)) {
    const encoding = buf[0] === 0xfe && buf[1] === 0xff ? "utf-16be" : "utf-16le";
    const evenLen = buf.length - (buf.length % 2);
    try {
      return new TextDecoder(encoding, { fatal: true }).decode(
        buf.subarray(0, evenLen),
      );
    } catch {
      return null;
    }
  }

  const checkLen = Math.min(buf.length, 65536);
  let controlCount = 0;
  for (let i = 0; i < checkLen; i += 1) {
    const b = buf[i] ?? 0;
    if (b === 0x00) {
      return null;
    }
    if (
      b < 0x09 ||
      b === 0x0b ||
      b === 0x0c ||
      (b >= 0x0e && b < 0x20) ||
      b === 0x7f
    ) {
      controlCount += 1;
    }
  }
  if (controlCount / checkLen > 0.02) {
    return null;
  }

  for (let trim = 0; trim <= Math.min(3, checkLen - 1); trim += 1) {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(
        buf.subarray(0, checkLen - trim),
      );
    } catch {
      // boundary-safe retry
    }
  }
  return null;
}

function detectTextSubtype(
  text: string,
  expectedFromExtension: SourceFormat | null,
): SourceFormat | "SVG_DISALLOWED" {
  const trimmed = text.replace(/^\uFEFF/, "").trimStart();
  const lowerHead = trimmed.slice(0, 2048).toLowerCase();

  if (lowerHead.startsWith("<svg") || (lowerHead.startsWith("<?xml") && /<svg\b/i.test(lowerHead))) {
    return "SVG_DISALLOWED";
  }

  if (
    lowerHead.startsWith("<!doctype html") ||
    lowerHead.startsWith("<html") ||
    /<(html|head|body|title|section|article|table|div)\b/i.test(
      trimmed.slice(0, 4096),
    )
  ) {
    return "HTML";
  }

  if (
    expectedFromExtension === "CSV" ||
    expectedFromExtension === "HTML" ||
    expectedFromExtension === "RST" ||
    expectedFromExtension === "TXT"
  ) {
    return expectedFromExtension;
  }

  const lines = trimmed
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0)
    .slice(0, 12);
  if (lines.length >= 2) {
    const commaCounts = lines.map((l) => (l.match(/,/g) ?? []).length);
    const first = commaCounts[0] ?? 0;
    if (first >= 1 && commaCounts.every((c) => c === first)) {
      return "CSV";
    }
  }
  if (/^\.\.\s+[a-z-]+::/m.test(trimmed) || /^={4,}$/m.test(trimmed)) {
    return "RST";
  }
  return "TXT";
}

function isDisallowedMediaMagic(header: Uint8Array): string | null {
  // Photo signatures: PNG, JPEG, GIF, TIFF, BMP, WEBP
  if (startsWithBytes(header, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "PNG image";
  }
  if (startsWithBytes(header, [0xff, 0xd8, 0xff])) {
    return "JPEG image";
  }
  if (
    startsWithBytes(header, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) ||
    startsWithBytes(header, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  ) {
    return "GIF image";
  }
  if (
    startsWithBytes(header, [0x49, 0x49, 0x2a, 0x00]) ||
    startsWithBytes(header, [0x4d, 0x4d, 0x00, 0x2a]) ||
    startsWithBytes(header, [0x49, 0x49, 0x2b, 0x00]) ||
    startsWithBytes(header, [0x4d, 0x4d, 0x00, 0x2b])
  ) {
    return "TIFF image";
  }
  if (startsWithBytes(header, [0x42, 0x4d])) {
    return "BMP image";
  }
  if (
    startsWithBytes(header, [0x52, 0x49, 0x46, 0x46]) &&
    startsWithBytes(header, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return "WebP image";
  }

  // Video signatures: AVI, MKV/WebM (EBML), FLV, ISO-BMFF (HEIC/AVIF/MP4/MOV)
  if (
    startsWithBytes(header, [0x52, 0x49, 0x46, 0x46]) &&
    startsWithBytes(header, [0x41, 0x56, 0x49, 0x20], 8)
  ) {
    return "AVI video";
  }
  if (startsWithBytes(header, [0x1a, 0x45, 0xdf, 0xa3])) {
    return "MKV/WebM video";
  }
  if (startsWithBytes(header, [0x46, 0x4c, 0x56, 0x01])) {
    return "FLV video";
  }
  if (
    header.length >= 16 &&
    startsWithBytes(header, [0x66, 0x74, 0x79, 0x70], 4)
  ) {
    const brandBytes = new TextDecoder("ascii").decode(
      header.subarray(8, Math.min(header.length, 64)),
    );
    const mediaBrands = [
      "heic",
      "heix",
      "hevc",
      "hevx",
      "mif1",
      "msf1",
      "avif",
      "avis",
      "isom",
      "iso2",
      "mp41",
      "mp42",
      "avc1",
      "m4v ",
      "qt  ",
      "3gp",
    ];
    const matched = mediaBrands.find((b) => brandBytes.toLowerCase().includes(b));
    if (matched) {
      return `photo/video container (${matched.trim()})`;
    }
  }
  return null;
}

export function mapExtensionToFormat(filename?: string): SourceFormat | null {
  if (!filename) return null;
  const ext = extractSanitizedExtension(filename);
  if (!ext) return null;
  for (const meta of Object.values(FORMAT_METADATA)) {
    if (meta.aliases.includes(ext)) {
      return meta.id;
    }
  }
  return null;
}

export function isDisallowedMediaExtension(filename?: string): boolean {
  if (!filename) return false;
  const ext = extractSanitizedExtension(filename);
  return ext.length > 0 && DISALLOWED_MEDIA_EXTENSIONS.has(ext);
}

/**
 * Validates working document types strictly from magic bytes / containers / text rules.
 * Rejects photos, videos, executables, encrypted containers, and spoofed extensions.
 */
export function detectFormatFromBytes(
  header: Uint8Array,
  options?: {
    originalFilename?: string;
    tail?: Uint8Array;
    zipEntryNames?: readonly string[];
  },
): MagicDetectionResult {
  if (header.length === 0) {
    return {
      detectedFormat: null,
      reason: "EMPTY_BUFFER",
      detail: "File is empty (0 bytes).",
    };
  }

  const ext = options?.originalFilename
    ? extractSanitizedExtension(options.originalFilename)
    : "";

  // 1. Reject photo & video magic bytes first regardless of extension
  const mediaMatch = isDisallowedMediaMagic(header);
  if (mediaMatch) {
    return {
      detectedFormat: null,
      reason: "MEDIA_NOT_ALLOWED",
      detail: `Photo and video files (${mediaMatch}) are not accepted. Upload working document files only.`,
    };
  }

  if (ext && DISALLOWED_MEDIA_EXTENSIONS.has(ext)) {
    return {
      detectedFormat: null,
      reason: "MEDIA_NOT_ALLOWED",
      detail: `Photo and video files (.${ext}) are not accepted. Upload working document files only.`,
    };
  }

  if (ext === "md" || ext === "markdown") {
    return {
      detectedFormat: null,
      reason: "UNSUPPORTED_ARCHIVE",
      detail: "File is already Markdown (.md); upload source documents to convert into .md.",
    };
  }

  const expected = mapExtensionToFormat(options?.originalFilename);

  const checkMismatch = (detected: SourceFormat): MagicDetectionResult => {
    if (expected && expected !== detected) {
      return {
        detectedFormat: null,
        reason: "EXTENSION_MISMATCH",
        detail: `File extension expects ${expected}, but magic bytes identify ${detected}.`,
      };
    }
    return { detectedFormat: detected, reason: "MATCHED" };
  };

  // 2. PDF: %PDF- within first 1024 bytes
  if (findAsciiSubsequence(header, "%PDF-", 1024) !== -1) {
    return checkMismatch("PDF");
  }

  // 3. RTF: {\rtf
  const leadingAscii = new TextDecoder("latin1")
    .decode(header.subarray(0, Math.min(header.length, 32)))
    .replace(/^\xEF\xBB\xBF/, "")
    .trimStart();
  if (leadingAscii.startsWith("{\\rtf")) {
    return checkMismatch("RTF");
  }

  // 4. OLE2 Compound Binary: legacy DOC / XLS / PPT OR encrypted OOXML
  if (startsWithBytes(header, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    if (expected === "DOC" || expected === "XLS" || expected === "PPT") {
      return { detectedFormat: expected, reason: "MATCHED" };
    }
    if (expected === "DOCX" || expected === "XLSX" || expected === "PPTX") {
      return {
        detectedFormat: null,
        reason: "ENCRYPTED_OFFICE",
        detail:
          "File appears to be an encrypted or password-protected Office document.",
      };
    }
    return {
      detectedFormat: null,
      reason: expected ? "EXTENSION_MISMATCH" : "UNRECOGNIZED",
      detail:
        "OLE2 binary container requires a valid .doc, .xls, or .ppt file extension.",
    };
  }

  // 5. ZIP / OOXML / ODT / EPUB containers (PK\x03\x04 or PK\x05\x06)
  if (
    startsWithBytes(header, [0x50, 0x4b, 0x03, 0x04]) ||
    startsWithBytes(header, [0x50, 0x4b, 0x05, 0x06])
  ) {
    const parsed = options?.zipEntryNames
      ? { entryNames: [...options.zipEntryNames] }
      : inspectZipMetadataBuffers(header, options?.tail);
    const zipType = classifyZipEntries(parsed);
    if (zipType === "NEEDS_MORE") {
      return {
        detectedFormat: null,
        reason: "NEEDS_ZIP_CENTRAL_DIR",
        detail:
          "OOXML container signature matched; central directory needed to distinguish DOCX/XLSX/PPTX.",
      };
    }
    if (zipType === null) {
      return {
        detectedFormat: null,
        reason: "UNSUPPORTED_ARCHIVE",
        detail:
          "Generic ZIP archives are not supported directly; upload DOCX, XLSX, PPTX, ODT, or EPUB files.",
      };
    }
    return checkMismatch(zipType);
  }

  // 6. Reject executables & unsupported binary containers (ELF, PE/MZ, Mach-O, GZIP, RAR, 7z)
  if (
    startsWithBytes(header, [0x7f, 0x45, 0x4c, 0x46]) ||
    startsWithBytes(header, [0x4d, 0x5a]) ||
    startsWithBytes(header, [0xfe, 0xed, 0xfa, 0xce]) ||
    startsWithBytes(header, [0xfe, 0xed, 0xfa, 0xcf]) ||
    startsWithBytes(header, [0xcf, 0xfa, 0xed, 0xfe]) ||
    startsWithBytes(header, [0x1f, 0x8b]) ||
    startsWithBytes(header, [0x52, 0x61, 0x72, 0x21]) ||
    startsWithBytes(header, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])
  ) {
    return {
      detectedFormat: null,
      reason: expected ? "EXTENSION_MISMATCH" : "INVALID_BINARY",
      detail: "Binary or executable payload does not match any supported working document format.",
    };
  }

  // 7. Validated UTF-8 / UTF-16 text formats (HTML, CSV, RST, TXT)
  const decodedText = decodeValidatedText(header);
  if (decodedText !== null) {
    const textType = detectTextSubtype(decodedText, expected);
    if (textType === "SVG_DISALLOWED") {
      return {
        detectedFormat: null,
        reason: "MEDIA_NOT_ALLOWED",
        detail: "SVG image files are not accepted; upload working document files only.",
      };
    }
    if (
      expected &&
      expected !== "HTML" &&
      expected !== "CSV" &&
      expected !== "RST" &&
      expected !== "TXT"
    ) {
      return {
        detectedFormat: null,
        reason: "EXTENSION_MISMATCH",
        detail: `File extension expects binary format ${expected}, but file contains plain text (${textType}).`,
      };
    }
    return { detectedFormat: textType, reason: "MATCHED" };
  }

  return {
    detectedFormat: null,
    reason: expected ? "EXTENSION_MISMATCH" : "UNRECOGNIZED",
    detail: "File header does not match any supported working document signature.",
  };
}
