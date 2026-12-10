import { describe, expect, it } from "vitest";
import JSZip from "../../apps/web/node_modules/jszip";
import * as XLSX from "../../apps/web/node_modules/xlsx";
import { convertBufferToMarkdown } from "../../apps/web/src/lib/serverless-convert";

describe("serverless pure-JS converter", () => {
  it("converts PPTX slides and notes into Markdown", async () => {
    const zip = new JSZip();
    zip.file(
      "ppt/slides/slide1.xml",
      `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
        <p:cSld><p:spTree><p:sp><p:txBody>
          <a:p><a:r><a:t>Quarterly Review</a:t></a:r></a:p>
          <a:p><a:r><a:t>Revenue grew 24%</a:t></a:r></a:p>
        </p:txBody></p:sp></p:spTree></p:cSld>
      </p:sld>`,
    );
    zip.file(
      "ppt/notesSlides/notesSlide1.xml",
      `<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
        <p:cSld><p:spTree><p:sp><p:txBody>
          <a:p><a:r><a:t>Mention APAC growth.</a:t></a:r></a:p>
        </p:txBody></p:sp></p:spTree></p:cSld>
      </p:notes>`,
    );

    const buf = await zip.generateAsync({ type: "nodebuffer" });
    const md = await convertBufferToMarkdown(buf, "PPTX");
    expect(md).toContain("## Slide 1");
    expect(md).toContain("Quarterly Review");
    expect(md).toContain("Revenue grew 24%");
    expect(md).toContain("> Notes: Mention APAC growth.");
  });

  it("converts CSV into a Markdown table", async () => {
    const csv = Buffer.from("name,score\nAda,99\nGrace,100\n", "utf8");
    const md = await convertBufferToMarkdown(csv, "CSV");
    expect(md).toContain("| name | score |");
    expect(md).toContain("| Ada | 99 |");
    expect(md).toContain("| Grace | 100 |");
  });

  it("converts ODT content.xml into Markdown headings and paragraphs", async () => {
    const zip = new JSZip();
    zip.file(
      "content.xml",
      `<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">
        <office:body><office:text>
          <text:h text:outline-level="1">Project Notes</text:h>
          <text:p>Converted cleanly without binaries.</text:p>
        </office:text></office:body>
      </office:document-content>`,
    );
    const buf = await zip.generateAsync({ type: "nodebuffer" });
    const md = await convertBufferToMarkdown(buf, "ODT");
    expect(md).toBe("# Project Notes\n\nConverted cleanly without binaries.");
  });

  it("converts RTF into clean Markdown text", async () => {
    const rtf = Buffer.from(
      "{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}\\pard Hello {\\b World}\\par Second line\\par}",
      "latin1",
    );
    const md = await convertBufferToMarkdown(rtf, "RTF");
    expect(md).toContain("Hello World");
    expect(md).toContain("Second line");
  });

  it("converts multi-sheet XLSX Excel workbooks into Markdown tables", async () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ["Metric", "Value"],
        ["MRR", 12500],
      ]),
      "Revenue",
    );
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ["Region", "Active"],
        ["APAC", 42],
      ]),
      "Users",
    );
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    const md = await convertBufferToMarkdown(buf, "XLSX");
    expect(md).toContain("## Revenue");
    expect(md).toContain("| Metric | Value |");
    expect(md).toContain("| MRR | 12500 |");
    expect(md).toContain("## Users");
    expect(md).toContain("| APAC | 42 |");
  });
});
