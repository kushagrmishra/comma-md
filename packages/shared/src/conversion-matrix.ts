import type { SourceFormat, TargetFormat } from "./formats.js";

export type EngineId =
  | "pandoc"
  | "libreoffice-to-md"
  | "python-sheet"
  | "poppler"
  | "ocrmypdf"
  | "pptx-to-md";

export interface ConversionRouteSpec {
  readonly target: TargetFormat;
  readonly engine: EngineId;
  readonly ocrEngine?: EngineId;
  readonly requiresOcr?: boolean;
  readonly lossyWarning?: string;
}

export interface SourceMatrixEntry {
  readonly source: SourceFormat;
  readonly routes: readonly ConversionRouteSpec[];
}

export const CONVERSION_MATRIX: Record<SourceFormat, SourceMatrixEntry> = {
  PDF: {
    source: "PDF",
    routes: [
      {
        target: "MD",
        engine: "poppler",
        ocrEngine: "ocrmypdf",
        lossyWarning:
          "Complex multi-column PDF layouts simplify in Markdown; enable OCR for scanned PDFs.",
      },
    ],
  },
  DOCX: {
    source: "DOCX",
    routes: [
      {
        target: "MD",
        engine: "pandoc",
        lossyWarning:
          "Word styling, page layout, and floating positioning simplify into Markdown.",
      },
    ],
  },
  DOC: {
    source: "DOC",
    routes: [
      {
        target: "MD",
        engine: "libreoffice-to-md",
        lossyWarning:
          "Legacy .doc layout converts via LibreOffice into Markdown syntax.",
      },
    ],
  },
  ODT: {
    source: "ODT",
    routes: [
      {
        target: "MD",
        engine: "pandoc",
        lossyWarning: "OpenDocument formatting simplifies into Markdown.",
      },
    ],
  },
  RTF: {
    source: "RTF",
    routes: [
      {
        target: "MD",
        engine: "pandoc",
        lossyWarning: "Rich text styling simplifies into Markdown.",
      },
    ],
  },
  EPUB: {
    source: "EPUB",
    routes: [{ target: "MD", engine: "pandoc" }],
  },
  HTML: {
    source: "HTML",
    routes: [
      {
        target: "MD",
        engine: "pandoc",
        lossyWarning: "Scripts and external assets are stripped for safety.",
      },
    ],
  },
  TXT: {
    source: "TXT",
    routes: [{ target: "MD", engine: "pandoc" }],
  },
  RST: {
    source: "RST",
    routes: [{ target: "MD", engine: "pandoc" }],
  },
  XLSX: {
    source: "XLSX",
    routes: [
      {
        target: "MD",
        engine: "python-sheet",
        lossyWarning:
          "Exports the active worksheet as a GitHub-Flavored Markdown table without formulas.",
      },
    ],
  },
  XLS: {
    source: "XLS",
    routes: [
      {
        target: "MD",
        engine: "libreoffice-to-md",
        lossyWarning:
          "Legacy .xls converts via LibreOffice and exports values as a Markdown table.",
      },
    ],
  },
  CSV: {
    source: "CSV",
    routes: [{ target: "MD", engine: "python-sheet" }],
  },
  PPTX: {
    source: "PPTX",
    routes: [
      {
        target: "MD",
        engine: "pptx-to-md",
        lossyWarning:
          "Extracts slide titles, bullet text, tables, and speaker notes without slide positioning.",
      },
    ],
  },
  PPT: {
    source: "PPT",
    routes: [
      {
        target: "MD",
        engine: "libreoffice-to-md",
        lossyWarning:
          "Legacy .ppt converts via LibreOffice and extracts slide text, tables, and notes to Markdown.",
      },
    ],
  },
};

export function getRoutesForSource(
  source: SourceFormat,
  ocrEnabled: boolean,
): ConversionRouteSpec[] {
  const entry = CONVERSION_MATRIX[source];
  return entry.routes.filter((route) => {
    if (route.requiresOcr && !ocrEnabled) {
      return false;
    }
    return true;
  });
}

export function getAllowedTargets(
  source: SourceFormat,
  ocrEnabled: boolean,
): TargetFormat[] {
  return getRoutesForSource(source, ocrEnabled).map((r) => r.target);
}

export function getConversionRoute(
  source: SourceFormat,
  target: TargetFormat,
  ocrEnabled: boolean,
): ConversionRouteSpec | null {
  const entry = CONVERSION_MATRIX[source];
  const found = entry.routes.find((r) => r.target === target);
  if (!found) {
    return null;
  }
  if (found.requiresOcr && !ocrEnabled) {
    return null;
  }
  return found;
}

export function isConversionAllowed(
  source: SourceFormat,
  target: TargetFormat,
  ocrEnabled: boolean,
): boolean {
  return getConversionRoute(source, target, ocrEnabled) !== null;
}

export function getLossyWarning(
  source: SourceFormat,
  target: TargetFormat,
): string | null {
  const entry = CONVERSION_MATRIX[source];
  const found = entry.routes.find((r) => r.target === target);
  return found?.lossyWarning ?? null;
}

export function getDefaultTargetForSource(
  _source: SourceFormat,
  _ocrEnabled: boolean,
): TargetFormat {
  return "MD";
}

export function findCommonTargets(
  sources: readonly SourceFormat[],
  _ocrEnabled: boolean,
): TargetFormat[] {
  if (sources.length === 0) {
    return [];
  }
  return ["MD"];
}
