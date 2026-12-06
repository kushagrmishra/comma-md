import { describe, expect, it } from "vitest";
import { detectFormatFromBytes } from "@convertkit/shared";

function makeZipLocalHeader(name: string, payload = ""): Uint8Array {
  const nameBytes = Buffer.from(name, "utf8");
  const payloadBytes = Buffer.from(payload, "utf8");
  const buf = Buffer.alloc(30 + nameBytes.length + payloadBytes.length);
  buf.writeUInt32LE(0x04034b50, 0);
  buf.writeUInt16LE(20, 4);
  buf.writeUInt16LE(0, 8);
  buf.writeUInt32LE(payloadBytes.length, 18);
  buf.writeUInt32LE(payloadBytes.length, 22);
  buf.writeUInt16LE(nameBytes.length, 26);
  buf.writeUInt16LE(0, 28);
  nameBytes.copy(buf, 30);
  payloadBytes.copy(buf, 30 + nameBytes.length);
  return new Uint8Array(buf);
}

function makeZipCentralDirEntry(name: string): Uint8Array {
  const nameBytes = Buffer.from(name, "utf8");
  const buf = Buffer.alloc(46 + nameBytes.length);
  buf.writeUInt32LE(0x02014b50, 0);
  buf.writeUInt16LE(nameBytes.length, 28);
  nameBytes.copy(buf, 46);
  return new Uint8Array(buf);
}

describe("magic-byte detection (working documents only, photos & videos blocked)", () => {
  it("rejects all photo and video magic bytes regardless of extension", () => {
    const samples: Array<{ name: string; bytes: Uint8Array }> = [
      {
        name: "photo.png",
        bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
      },
      {
        name: "spoofed.pdf",
        bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00]),
      },
      {
        name: "scan.tif",
        bytes: new Uint8Array([0x49, 0x49, 0x2a, 0x00, 0x08]),
      },
      {
        name: "pic.webp",
        bytes: Buffer.from("RIFF\x24\x00\x00\x00WEBPVP8 "),
      },
      {
        name: "iphone.heic",
        bytes: Buffer.from("\x00\x00\x00\x18ftypheic\x00\x00\x00\x00mif1heic"),
      },
      {
        name: "clip.mp4",
        bytes: Buffer.from("\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom"),
      },
      {
        name: "movie.mkv",
        bytes: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42]),
      },
      {
        name: "vector.svg",
        bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
      },
    ];

    for (const s of samples) {
      const res = detectFormatFromBytes(s.bytes, { originalFilename: s.name });
      expect(res.detectedFormat).toBeNull();
      expect(res.reason).toBe("MEDIA_NOT_ALLOWED");
    }
  });

  it("detects PDF, RTF, legacy OLE2 DOC/XLS/PPT, and rejects encrypted OOXML OLE2", () => {
    expect(
      detectFormatFromBytes(Buffer.from("%PDF-1.7\n%"), {
        originalFilename: "doc.pdf",
      }).detectedFormat,
    ).toBe("PDF");

    expect(
      detectFormatFromBytes(Buffer.from("{\\rtf1\\ansi\\deff0"), {
        originalFilename: "notes.rtf",
      }).detectedFormat,
    ).toBe("RTF");

    const ole2 = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    expect(
      detectFormatFromBytes(ole2, { originalFilename: "legacy.doc" }).detectedFormat,
    ).toBe("DOC");
    expect(
      detectFormatFromBytes(ole2, { originalFilename: "legacy.xls" }).detectedFormat,
    ).toBe("XLS");
    expect(
      detectFormatFromBytes(ole2, { originalFilename: "legacy.ppt" }).detectedFormat,
    ).toBe("PPT");

    const encDocx = detectFormatFromBytes(ole2, { originalFilename: "locked.docx" });
    expect(encDocx.detectedFormat).toBeNull();
    expect(encDocx.reason).toBe("ENCRYPTED_OFFICE");
  });

  it("distinguishes DOCX, XLSX, PPTX, ODT, and EPUB ZIP containers", () => {
    const docxHeader = Buffer.concat([
      makeZipLocalHeader("[Content_Types].xml", "<Types/>"),
      makeZipLocalHeader("word/document.xml", "<w:document/>"),
    ]);
    expect(
      detectFormatFromBytes(docxHeader, { originalFilename: "report.docx" })
        .detectedFormat,
    ).toBe("DOCX");

    const xlsxTail = makeZipCentralDirEntry("xl/workbook.xml");
    const needsMore = detectFormatFromBytes(
      makeZipLocalHeader("[Content_Types].xml", "<Types/>"),
      { originalFilename: "sheet.xlsx" },
    );
    expect(needsMore.reason).toBe("NEEDS_ZIP_CENTRAL_DIR");

    expect(
      detectFormatFromBytes(
        makeZipLocalHeader("[Content_Types].xml", "<Types/>"),
        { originalFilename: "sheet.xlsx", tail: xlsxTail },
      ).detectedFormat,
    ).toBe("XLSX");

    const pptxHeader = makeZipLocalHeader("ppt/presentation.xml", "<p:presentation/>");
    expect(
      detectFormatFromBytes(pptxHeader, { originalFilename: "deck.pptx" })
        .detectedFormat,
    ).toBe("PPTX");

    const odtHeader = makeZipLocalHeader(
      "mimetype",
      "application/vnd.oasis.opendocument.text",
    );
    expect(
      detectFormatFromBytes(odtHeader, { originalFilename: "writer.odt" })
        .detectedFormat,
    ).toBe("ODT");

    const epubHeader = makeZipLocalHeader("mimetype", "application/epub+zip");
    expect(
      detectFormatFromBytes(epubHeader, { originalFilename: "book.epub" })
        .detectedFormat,
    ).toBe("EPUB");
  });

  it("rejects executables, generic ZIPs, and binary payloads renamed to .txt", () => {
    const peExe = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);
    const exeResult = detectFormatFromBytes(peExe, {
      originalFilename: "invoice.pdf",
    });
    expect(exeResult.detectedFormat).toBeNull();
    expect(exeResult.reason).toBe("EXTENSION_MISMATCH");

    const plainZip = makeZipLocalHeader("readme.txt", "hello");
    const badArchive = detectFormatFromBytes(plainZip, {
      originalFilename: "fake.docx",
    });
    expect(badArchive.detectedFormat).toBeNull();
    expect(badArchive.reason).toBe("UNSUPPORTED_ARCHIVE");

    const nulInTxt = Buffer.from([0x48, 0x69, 0x00, 0x01, 0x02]);
    expect(
      detectFormatFromBytes(nulInTxt, { originalFilename: "fake.txt" })
        .detectedFormat,
    ).toBeNull();
  });

  it("validates UTF-8 text formats including HTML, CSV, RST, and TXT", () => {
    expect(
      detectFormatFromBytes(Buffer.from("<!DOCTYPE html><html><body>Hi</body></html>"), {
        originalFilename: "index.html",
      }).detectedFormat,
    ).toBe("HTML");

    expect(
      detectFormatFromBytes(Buffer.from("name,age\nAlice,30\n"), {
        originalFilename: "people.csv",
      }).detectedFormat,
    ).toBe("CSV");

    expect(
      detectFormatFromBytes(Buffer.from("Heading\n=======\n\nSome RST text.\n"), {
        originalFilename: "docs.rst",
      }).detectedFormat,
    ).toBe("RST");
  });
});
