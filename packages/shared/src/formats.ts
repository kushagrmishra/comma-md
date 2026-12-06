export const SOURCE_FORMATS = [
  "PDF",
  "DOCX",
  "DOC",
  "XLSX",
  "XLS",
  "PPTX",
  "PPT",
  "ODT",
  "RTF",
  "HTML",
  "TXT",
  "CSV",
  "EPUB",
  "RST",
] as const;

export type SourceFormat = (typeof SOURCE_FORMATS)[number];

export const TARGET_FORMATS = ["MD"] as const;

export type TargetFormat = (typeof TARGET_FORMATS)[number];

export const JOB_STATUSES = ["QUEUED", "PROCESSING", "DONE", "FAILED"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const FILE_STATUSES = [
  "INITIATED",
  "UPLOADED",
  "VALIDATED",
  "REJECTED",
  "EXPIRED",
] as const;
export type FileStatus = (typeof FILE_STATUSES)[number];

export type FormatCategory =
  | "document"
  | "spreadsheet"
  | "presentation"
  | "markup"
  | "pdf";

export interface FormatMetadata {
  readonly id: SourceFormat;
  readonly label: string;
  readonly extension: string;
  readonly aliases: readonly string[];
  readonly mimeTypes: readonly string[];
  readonly category: FormatCategory;
  readonly supportsOcr: boolean;
}

export const FORMAT_METADATA: Record<SourceFormat, FormatMetadata> = {
  PDF: {
    id: "PDF",
    label: "PDF Document (.pdf)",
    extension: "pdf",
    aliases: ["pdf"],
    mimeTypes: ["application/pdf"],
    category: "pdf",
    supportsOcr: true,
  },
  DOCX: {
    id: "DOCX",
    label: "Word Document (.docx)",
    extension: "docx",
    aliases: ["docx"],
    mimeTypes: [
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ],
    category: "document",
    supportsOcr: false,
  },
  DOC: {
    id: "DOC",
    label: "Legacy Word (.doc)",
    extension: "doc",
    aliases: ["doc"],
    mimeTypes: ["application/msword"],
    category: "document",
    supportsOcr: false,
  },
  XLSX: {
    id: "XLSX",
    label: "Excel Workbook (.xlsx)",
    extension: "xlsx",
    aliases: ["xlsx"],
    mimeTypes: [
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ],
    category: "spreadsheet",
    supportsOcr: false,
  },
  XLS: {
    id: "XLS",
    label: "Legacy Excel (.xls)",
    extension: "xls",
    aliases: ["xls"],
    mimeTypes: ["application/vnd.ms-excel"],
    category: "spreadsheet",
    supportsOcr: false,
  },
  PPTX: {
    id: "PPTX",
    label: "PowerPoint (.pptx)",
    extension: "pptx",
    aliases: ["pptx"],
    mimeTypes: [
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ],
    category: "presentation",
    supportsOcr: false,
  },
  PPT: {
    id: "PPT",
    label: "Legacy PowerPoint (.ppt)",
    extension: "ppt",
    aliases: ["ppt"],
    mimeTypes: ["application/vnd.ms-powerpoint"],
    category: "presentation",
    supportsOcr: false,
  },
  ODT: {
    id: "ODT",
    label: "OpenDocument Text (.odt)",
    extension: "odt",
    aliases: ["odt"],
    mimeTypes: ["application/vnd.oasis.opendocument.text"],
    category: "document",
    supportsOcr: false,
  },
  RTF: {
    id: "RTF",
    label: "Rich Text (.rtf)",
    extension: "rtf",
    aliases: ["rtf"],
    mimeTypes: ["application/rtf", "text/rtf"],
    category: "document",
    supportsOcr: false,
  },
  HTML: {
    id: "HTML",
    label: "HTML Page (.html)",
    extension: "html",
    aliases: ["html", "htm"],
    mimeTypes: ["text/html"],
    category: "markup",
    supportsOcr: false,
  },
  TXT: {
    id: "TXT",
    label: "Plain Text (.txt)",
    extension: "txt",
    aliases: ["txt", "text", "log"],
    mimeTypes: ["text/plain"],
    category: "markup",
    supportsOcr: false,
  },
  CSV: {
    id: "CSV",
    label: "CSV Spreadsheet (.csv)",
    extension: "csv",
    aliases: ["csv"],
    mimeTypes: ["text/csv", "application/csv"],
    category: "spreadsheet",
    supportsOcr: false,
  },
  EPUB: {
    id: "EPUB",
    label: "EPUB E-Book (.epub)",
    extension: "epub",
    aliases: ["epub"],
    mimeTypes: ["application/epub+zip"],
    category: "document",
    supportsOcr: false,
  },
  RST: {
    id: "RST",
    label: "reStructuredText (.rst)",
    extension: "rst",
    aliases: ["rst", "rest"],
    mimeTypes: ["text/x-rst", "text/plain"],
    category: "markup",
    supportsOcr: false,
  },
};

export const TARGET_METADATA: Record<
  TargetFormat,
  { readonly extension: string; readonly mimeType: string; readonly label: string }
> = {
  MD: {
    extension: "md",
    mimeType: "text/markdown; charset=utf-8",
    label: "Markdown (.md)",
  },
};

export const DISALLOWED_MEDIA_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "heic",
  "heif",
  "avif",
  "tif",
  "tiff",
  "bmp",
  "ico",
  "svg",
  "raw",
  "cr2",
  "nef",
  "dng",
  "mp4",
  "mov",
  "m4v",
  "mkv",
  "webm",
  "avi",
  "wmv",
  "flv",
  "mpeg",
  "mpg",
  "3gp",
  "ts",
  "m2ts",
]);

export const OCR_LANGUAGES = [
  { code: "eng", label: "English" },
  { code: "spa", label: "Spanish" },
  { code: "fra", label: "French" },
  { code: "deu", label: "German" },
  { code: "ita", label: "Italian" },
  { code: "por", label: "Portuguese" },
  { code: "nld", label: "Dutch" },
  { code: "pol", label: "Polish" },
  { code: "rus", label: "Russian" },
  { code: "jpn", label: "Japanese" },
  { code: "kor", label: "Korean" },
  { code: "chi_sim", label: "Chinese (Simplified)" },
  { code: "chi_tra", label: "Chinese (Traditional)" },
  { code: "ara", label: "Arabic" },
  { code: "hin", label: "Hindi" },
] as const;

export type OcrLanguageCode = (typeof OCR_LANGUAGES)[number]["code"];

export const MAX_FILE_SIZE_BYTES = 500 * 1024 * 1024; // 500 MiB
export const MAX_BATCH_FILES = 30;
export const MULTIPART_CHUNK_SIZE_BYTES = 10 * 1024 * 1024; // 10 MiB
export const RETENTION_HOURS = 24;
export const MAX_PDF_PAGES = 1000;
export const MAX_EXPANDED_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB bomb cap

export function getExtensionForFormat(format: SourceFormat | TargetFormat): string {
  if (format === "MD") {
    return TARGET_METADATA.MD.extension;
  }
  return FORMAT_METADATA[format].extension;
}

export function getMimeTypeForFormat(format: SourceFormat | TargetFormat): string {
  if (format === "MD") {
    return TARGET_METADATA.MD.mimeType;
  }
  return FORMAT_METADATA[format].mimeTypes[0] ?? "application/octet-stream";
}
