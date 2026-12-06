import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { sanitizeHtmlForConversion } from "../../apps/worker/src/security/html-sanitize.js";
import { runSandboxedCommand } from "../../apps/worker/src/security/sandbox.js";

const TEST_TMP_ROOT = path.resolve(process.cwd(), ".data", "test-tmp");

async function makeWorkspaceTempDir(prefix: string): Promise<string> {
  await mkdir(TEST_TMP_ROOT, { recursive: true });
  return mkdtemp(path.join(TEST_TMP_ROOT, prefix));
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeZipBuffer(
  entries: Array<{ name: string; content: Buffer; encryptedFlag?: boolean }>,
): Buffer {
  const localChunks: Buffer[] = [];
  const cdChunks: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const compressed = zlib.deflateRawSync(entry.content);
    const flag = entry.encryptedFlag ? 0x0001 : 0x0000;
    const sum = crc32(entry.content);

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(flag, 6);
    lfh.writeUInt16LE(8, 8);
    lfh.writeUInt32LE(sum, 14);
    lfh.writeUInt32LE(compressed.length, 18);
    lfh.writeUInt32LE(entry.content.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);

    localChunks.push(lfh, nameBuf, compressed);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(flag, 8);
    cdh.writeUInt16LE(8, 10);
    cdh.writeUInt32LE(sum, 16);
    cdh.writeUInt32LE(compressed.length, 20);
    cdh.writeUInt32LE(entry.content.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt32LE(offset, 42);

    cdChunks.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + compressed.length;
  }

  const cd = Buffer.concat(cdChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localChunks, cd, eocd]);
}

describe("security hardening", () => {
  it("strips scripts, inline handlers, and external URLs from HTML inputs", () => {
    const dirty =
      '<html><body><script>fetch("https://evil.test")</script><img src="https://tracker.test/p.png" onerror="alert(1)"><iframe src="http://169.254.169.254/latest"></iframe><p>Safe</p></body></html>';
    const clean = sanitizeHtmlForConversion(dirty);
    expect(clean).not.toContain("<script");
    expect(clean).not.toContain("<iframe");
    expect(clean).not.toContain("onerror=");
    expect(clean).not.toContain("https://tracker.test");
    expect(clean).toContain("<p>Safe</p>");
  });

  it("rejects password-protected DOCX, ODT manifest encryption, and encrypted OLE2 DOC", async () => {
    const tmpDir = await makeWorkspaceTempDir("ck-sec-enc-");
    const inspectPy = path.resolve(
      process.cwd(),
      "apps/worker/python/inspect_file.py",
    );
    try {
      const encDocx = path.join(tmpDir, "enc.docx");
      await writeFile(
        encDocx,
        makeZipBuffer([
          {
            name: "word/document.xml",
            content: Buffer.from("<w:document/>"),
            encryptedFlag: true,
          },
        ]),
      );
      const docxRes = await runSandboxedCommand(
        "python3",
        [inspectPy, "DOCX", encDocx, "1000", String(2 * 1024 * 1024 * 1024)],
        { cwd: tmpDir, timeoutMs: 10_000 },
      );
      expect(JSON.parse(docxRes.stdout)).toMatchObject({
        ok: false,
        errorCode: "ENCRYPTED_FILE",
      });

      const encOdt = path.join(tmpDir, "enc.odt");
      await writeFile(
        encOdt,
        makeZipBuffer([
          {
            name: "mimetype",
            content: Buffer.from("application/vnd.oasis.opendocument.text"),
          },
          {
            name: "META-INF/manifest.xml",
            content: Buffer.from(
              "<manifest:manifest><manifest:file-entry><manifest:encryption-data/></manifest:file-entry></manifest:manifest>",
            ),
          },
        ]),
      );
      const odtRes = await runSandboxedCommand(
        "python3",
        [inspectPy, "ODT", encOdt, "1000", String(2 * 1024 * 1024 * 1024)],
        { cwd: tmpDir, timeoutMs: 10_000 },
      );
      expect(JSON.parse(odtRes.stdout)).toMatchObject({
        ok: false,
        errorCode: "ENCRYPTED_FILE",
      });

      const encLegacyDoc = path.join(tmpDir, "enc.doc");
      await writeFile(
        encLegacyDoc,
        Buffer.concat([
          Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
          Buffer.from("EncryptedPackage", "utf16le"),
        ]),
      );
      const docRes = await runSandboxedCommand(
        "python3",
        [inspectPy, "DOC", encLegacyDoc, "1000", String(2 * 1024 * 1024 * 1024)],
        { cwd: tmpDir, timeoutMs: 10_000 },
      );
      expect(JSON.parse(docRes.stdout)).toMatchObject({
        ok: false,
        errorCode: "ENCRYPTED_FILE",
      });
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("blocks decompression zip bombs and XML entity bombs", async () => {
    const tmpDir = await makeWorkspaceTempDir("ck-sec-bomb-");
    const inspectPy = path.resolve(
      process.cwd(),
      "apps/worker/python/inspect_file.py",
    );
    try {
      const bombDocx = path.join(tmpDir, "bomb.docx");
      await writeFile(
        bombDocx,
        makeZipBuffer([
          { name: "word/document.xml", content: Buffer.alloc(15 * 1024 * 1024, 65) },
        ]),
      );
      const bombRes = await runSandboxedCommand(
        "python3",
        [inspectPy, "DOCX", bombDocx, "1000", String(10 * 1024 * 1024)],
        { cwd: tmpDir, timeoutMs: 10_000 },
      );
      expect(JSON.parse(bombRes.stdout)).toMatchObject({
        ok: false,
        errorCode: "BOMB_DETECTED",
      });

      const xxeEpub = path.join(tmpDir, "xxe.epub");
      await writeFile(
        xxeEpub,
        makeZipBuffer([
          {
            name: "content.xml",
            content: Buffer.from('<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol">]><root/>'),
          },
        ]),
      );
      const xxeRes = await runSandboxedCommand(
        "python3",
        [inspectPy, "EPUB", xxeEpub, "1000", String(2 * 1024 * 1024 * 1024)],
        { cwd: tmpDir, timeoutMs: 10_000 },
      );
      expect(JSON.parse(xxeRes.stdout)).toMatchObject({
        ok: false,
        errorCode: "BOMB_DETECTED",
      });
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("rejects corrupt ZIP archives and corrupt OLE2 DOC files with CORRUPT_FILE", async () => {
    const tmpDir = await makeWorkspaceTempDir("ck-sec-corrupt-");
    const inspectPy = path.resolve(
      process.cwd(),
      "apps/worker/python/inspect_file.py",
    );
    try {
      const badZip = path.join(tmpDir, "corrupt.docx");
      await writeFile(badZip, Buffer.from("PK\x03\x04truncated-garbage"));
      const zipRes = await runSandboxedCommand(
        "python3",
        [inspectPy, "DOCX", badZip, "1000", String(2 * 1024 * 1024 * 1024)],
        { cwd: tmpDir, timeoutMs: 10_000 },
      );
      expect(JSON.parse(zipRes.stdout)).toMatchObject({
        ok: false,
        errorCode: "CORRUPT_FILE",
      });

      const badDoc = path.join(tmpDir, "corrupt.doc");
      await writeFile(badDoc, Buffer.from("not-an-ole2-header"));
      const docRes = await runSandboxedCommand(
        "python3",
        [inspectPy, "DOC", badDoc, "1000", String(2 * 1024 * 1024 * 1024)],
        { cwd: tmpDir, timeoutMs: 10_000 },
      );
      expect(JSON.parse(docRes.stdout)).toMatchObject({
        ok: false,
        errorCode: "CORRUPT_FILE",
      });
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("enforces token-bucket rate limits and rejects exhausted requests with 429", async () => {
    vi.resetModules();
    const evalMock = vi.fn().mockResolvedValue([0, 0, 12]);
    vi.doMock("../../apps/web/src/lib/redis.js", () => ({
      getRedis: () => ({ eval: evalMock }),
    }));
    const { consumeRateLimitToken } = await import(
      "../../apps/web/src/lib/rate-limit.js"
    );

    await expect(consumeRateLimitToken("ip:test", 1)).rejects.toMatchObject({
      code: "RATE_LIMITED",
      statusCode: 429,
    });

    vi.doUnmock("../../apps/web/src/lib/redis.js");
  });
});
