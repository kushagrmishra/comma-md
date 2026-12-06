import { describe, expect, it } from "vitest";
import {
  CONVERSION_MATRIX,
  SOURCE_FORMATS,
  TARGET_FORMATS,
  findCommonTargets,
  getAllowedTargets,
  getConversionRoute,
  getLossyWarning,
  isConversionAllowed,
} from "@convertkit/shared";

describe("conversion matrix (working files -> MD only)", () => {
  it("supports MD as the sole target format across all 14 working document formats", () => {
    expect(TARGET_FORMATS).toEqual(["MD"]);
    for (const source of SOURCE_FORMATS) {
      expect(CONVERSION_MATRIX[source]).toBeDefined();
      expect(getAllowedTargets(source, false)).toEqual(["MD"]);
      expect(getAllowedTargets(source, true)).toEqual(["MD"]);
      expect(isConversionAllowed(source, "MD", false)).toBe(true);
      expect(isConversionAllowed(source, "MD", true)).toBe(true);
    }
  });

  it("maps legacy Office (.doc/.xls/.ppt) and e-book/markup (.epub/.rst) routes cleanly", () => {
    expect(getConversionRoute("DOC", "MD", false)?.engine).toBe("libreoffice-to-md");
    expect(getConversionRoute("XLS", "MD", false)?.engine).toBe("libreoffice-to-md");
    expect(getConversionRoute("PPT", "MD", false)?.engine).toBe("libreoffice-to-md");
    expect(getConversionRoute("EPUB", "MD", false)?.engine).toBe("pandoc");
    expect(getConversionRoute("RST", "MD", false)?.engine).toBe("pandoc");
    expect(getConversionRoute("PPTX", "MD", false)?.engine).toBe("pptx-to-md");
  });

  it("routes PDF to poppler by default and ocrmypdf when OCR is enabled", () => {
    const pdfRoute = getConversionRoute("PDF", "MD", true);
    expect(pdfRoute?.engine).toBe("poppler");
    expect(pdfRoute?.ocrEngine).toBe("ocrmypdf");
    expect(getLossyWarning("PDF", "MD")).toMatch(/OCR/i);
  });

  it("returns MD as the common target across any mixed batch", () => {
    expect(findCommonTargets(["PDF", "DOC", "XLSX", "EPUB"], false)).toEqual(["MD"]);
  });
});
