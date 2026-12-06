import path from "node:path";
import { ConvertKitError, type SourceFormat } from "@convertkit/shared";
import { convertViaLibreOffice } from "./libreoffice.js";
import { convertViaPandoc } from "./pandoc.js";
import { convertPptxToMarkdown } from "./pptx-to-md.js";
import { convertSheetViaPython } from "./sheet.js";

/**
 * Converts legacy OLE2 binary Office formats (.doc, .xls, .ppt) via LibreOffice
 * into modern OpenXML intermediates and then into clean Markdown.
 */
export async function convertLegacyOfficeToMarkdown(
  inputPath: string,
  outputPath: string,
  sourceFormat: SourceFormat,
  jobDir: string,
): Promise<void> {
  if (sourceFormat === "DOC") {
    const intermediateDocx = path.join(jobDir, "legacy.docx");
    await convertViaLibreOffice(
      inputPath,
      intermediateDocx,
      "DOC",
      "docx",
      jobDir,
    );
    await convertViaPandoc(intermediateDocx, outputPath, "DOCX", "MD", jobDir);
    return;
  }

  if (sourceFormat === "XLS") {
    const intermediateXlsx = path.join(jobDir, "legacy.xlsx");
    await convertViaLibreOffice(
      inputPath,
      intermediateXlsx,
      "XLS",
      "xlsx",
      jobDir,
    );
    await convertSheetViaPython(
      intermediateXlsx,
      outputPath,
      "XLSX",
      "MD",
      jobDir,
    );
    return;
  }

  if (sourceFormat === "PPT") {
    const intermediatePptx = path.join(jobDir, "legacy.pptx");
    await convertViaLibreOffice(
      inputPath,
      intermediatePptx,
      "PPT",
      "pptx",
      jobDir,
    );
    await convertPptxToMarkdown(intermediatePptx, outputPath, jobDir);
    return;
  }

  throw new ConvertKitError(
    "CONVERSION_NOT_ALLOWED",
    `Format ${sourceFormat} is not a legacy Office binary.`,
    400,
  );
}
