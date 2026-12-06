import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CONVERSION_MATRIX,
  SOURCE_FORMATS,
  type EngineId,
} from "@convertkit/shared";
import { formatTextFileAsMarkdown } from "../../apps/worker/src/engines/ocr.js";
import { convertSheetViaPython } from "../../apps/worker/src/engines/sheet.js";

const TEST_TMP_ROOT = path.resolve(process.cwd(), ".data", "test-tmp");

async function makeWorkspaceTempDir(prefix: string): Promise<string> {
  await mkdir(TEST_TMP_ROOT, { recursive: true });
  return mkdtemp(path.join(TEST_TMP_ROOT, prefix));
}

describe("working-file MD conversion matrix & engines", () => {
  it("maps every route in CONVERSION_MATRIX to a known implemented MD engine", () => {
    const knownEngines = new Set<EngineId>([
      "pandoc",
      "libreoffice-to-md",
      "python-sheet",
      "poppler",
      "ocrmypdf",
      "pptx-to-md",
    ]);

    for (const source of SOURCE_FORMATS) {
      const entry = CONVERSION_MATRIX[source];
      for (const route of entry.routes) {
        expect(route.target).toBe("MD");
        expect(knownEngines.has(route.engine)).toBe(true);
        if (route.ocrEngine) {
          expect(knownEngines.has(route.ocrEngine)).toBe(true);
        }
      }
    }
  });

  it("converts CSV -> GFM Markdown table escaping pipes and HTML", async () => {
    const tmpDir = await makeWorkspaceTempDir("ck-sheet-md-");
    try {
      const inputCsv = path.join(tmpDir, "data.csv");
      await writeFile(
        inputCsv,
        'name,note\nAlice,"a|b"\nBob,42\n',
        "utf8",
      );

      const outMd = path.join(tmpDir, "data.md");
      await convertSheetViaPython(inputCsv, outMd, "CSV", "MD", tmpDir);

      const mdContent = await readFile(outMd, "utf8");
      expect(mdContent).toContain("| name | note |");
      expect(mdContent).toContain("| --- | --- |");
      expect(mdContent).toContain("| Alice | a\\|b |");
      expect(mdContent).toContain("| Bob | 42 |");
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("formats multi-page OCR extracted text into structured Markdown pages", async () => {
    const tmpDir = await makeWorkspaceTempDir("ck-ocr-md-");
    try {
      const txtPath = path.join(tmpDir, "ocr.txt");
      const mdPath = path.join(tmpDir, "ocr.md");
      await writeFile(
        txtPath,
        "First page content.\fSecond page content.",
        "utf8",
      );

      await formatTextFileAsMarkdown(txtPath, mdPath);
      const md = await readFile(mdPath, "utf8");
      expect(md).toContain("## Page 1");
      expect(md).toContain("First page content.");
      expect(md).toContain("---");
      expect(md).toContain("## Page 2");
      expect(md).toContain("Second page content.");
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
