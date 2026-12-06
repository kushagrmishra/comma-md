import { getExtensionForFormat, type TargetFormat } from "./formats.js";

const WINDOWS_RESERVED_NAMES = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  "COM1",
  "COM2",
  "COM3",
  "COM4",
  "COM5",
  "COM6",
  "COM7",
  "COM8",
  "COM9",
  "LPT1",
  "LPT2",
  "LPT3",
  "LPT4",
  "LPT5",
  "LPT6",
  "LPT7",
  "LPT8",
  "LPT9",
]);

const MAX_FILENAME_LENGTH = 160;

/**
 * Strips path traversal segments, control/bidi characters, and unsafe punctuation
 * while preserving readable basenames and extensions.
 */
export function sanitizeFilename(rawName: string): string {
  const normalizedSeparators = rawName.replace(/\\/g, "/");
  const baseSegment = normalizedSeparators.split("/").pop() ?? "";

  // Remove control chars, null bytes, and Unicode bidirectional override characters
  const stripped = baseSegment
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/[\u202A-\u202E\u2066-\u2069]/g, "")
    .replace(/[<>:"/\\|?*]/g, "_")
    .replace(/\s+/g, " ")
    .trim();

  // Prevent hidden files or traversal dot-names
  const withoutLeadingDots = stripped.replace(/^\.+/, "");
  if (!withoutLeadingDots || withoutLeadingDots === "." || withoutLeadingDots === "..") {
    return "file";
  }

  const lastDot = withoutLeadingDots.lastIndexOf(".");
  let stem = lastDot > 0 ? withoutLeadingDots.slice(0, lastDot) : withoutLeadingDots;
  const ext = lastDot > 0 ? withoutLeadingDots.slice(lastDot + 1).toLowerCase().replace(/[^a-z0-9]/g, "") : "";

  stem = stem.replace(/^\.+|\.+$/g, "").trim();
  if (!stem || WINDOWS_RESERVED_NAMES.has(stem.toUpperCase())) {
    stem = `file_${stem || "upload"}`;
  }

  const safeExt = ext.slice(0, 12);
  const maxStemLen = safeExt ? MAX_FILENAME_LENGTH - safeExt.length - 1 : MAX_FILENAME_LENGTH;
  const truncatedStem = stem.slice(0, Math.max(8, maxStemLen));

  return safeExt ? `${truncatedStem}.${safeExt}` : truncatedStem;
}

export function extractSanitizedExtension(rawName: string): string {
  const sanitized = sanitizeFilename(rawName);
  const idx = sanitized.lastIndexOf(".");
  return idx > 0 ? sanitized.slice(idx + 1).toLowerCase() : "";
}

export function buildOutputFilename(
  sanitizedSourceName: string,
  targetFormat: TargetFormat,
  options?: { isZipOutput?: boolean; suffix?: string },
): string {
  const idx = sanitizedSourceName.lastIndexOf(".");
  const base = idx > 0 ? sanitizedSourceName.slice(0, idx) : sanitizedSourceName;
  const suffix = options?.suffix ? `-${options.suffix}` : "";
  const ext = options?.isZipOutput ? "zip" : getExtensionForFormat(targetFormat);
  const safeBase = base.slice(0, 120) || "converted";
  return `${safeBase}${suffix}.${ext}`;
}
