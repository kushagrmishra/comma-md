import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConvertKitError } from "@convertkit/shared";
import { runSandboxedCommand } from "../../apps/worker/src/security/sandbox.js";

const TEST_TMP_ROOT = path.resolve(process.cwd(), ".data", "test-tmp");

async function makeWorkspaceTempDir(prefix: string): Promise<string> {
  await mkdir(TEST_TMP_ROOT, { recursive: true });
  return mkdtemp(path.join(TEST_TMP_ROOT, prefix));
}

describe("OCR pipeline", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it("invokes ocrmypdf with deskew, rotate-pages, language, and skip-text flags", async () => {
    const tmpDir = await makeWorkspaceTempDir("ck-ocr-args-");
    const binDir = path.join(tmpDir, "bin");
    await mkdir(binDir, { recursive: true });
    const argsLog = path.join(tmpDir, "args.json");
    const fakeOcrmypdf = path.join(binDir, "ocrmypdf");
    await writeFile(
      fakeOcrmypdf,
      `#!/usr/bin/env node
const fs = require('node:fs');
fs.writeFileSync(${JSON.stringify(argsLog)}, JSON.stringify(process.argv.slice(2)));
const outPdf = process.argv[process.argv.length - 1];
fs.writeFileSync(outPdf, '%PDF-1.7\\n%searchable');
const sidecarIdx = process.argv.indexOf('--sidecar');
if (sidecarIdx !== -1) fs.writeFileSync(process.argv[sidecarIdx + 1], 'Extracted text');
`,
      { mode: 0o755 },
    );

    process.env.OCRMYPDF_BIN = fakeOcrmypdf;
    const { resetWorkerEnvCache } = await import("../../apps/worker/src/env.js");
    resetWorkerEnvCache();
    const { runOcrmypdf } = await import("../../apps/worker/src/engines/ocr.js");

    try {
      const inPdf = path.join(tmpDir, "in.pdf");
      const outPdf = path.join(tmpDir, "out.pdf");
      const sidecar = path.join(tmpDir, "out.txt");
      await writeFile(inPdf, "%PDF-1.7\n");

      await runOcrmypdf({
        inputPdf: inPdf,
        outputPdf: outPdf,
        sidecarTxtPath: sidecar,
        language: "deu",
        forceOcr: false,
        jobDir: tmpDir,
      });

      const recorded = JSON.parse(await readFile(argsLog, "utf8")) as string[];
      expect(recorded).toContain("--deskew");
      expect(recorded).toContain("--rotate-pages");
      expect(recorded).toContain("--skip-text");
      expect(recorded).toContain("-l");
      expect(recorded).toContain("deu");
      expect(recorded).toContain("--sidecar");
      expect(await readFile(sidecar, "utf8")).toBe("Extracted text");
    } finally {
      delete process.env.OCRMYPDF_BIN;
      resetWorkerEnvCache();
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("maps EncryptedPdfError from ocrmypdf to ENCRYPTED_FILE", async () => {
    const tmpDir = await makeWorkspaceTempDir("ck-ocr-enc-");
    const fakeOcrmypdf = path.join(tmpDir, "ocrmypdf");
    await writeFile(
      fakeOcrmypdf,
      `#!/usr/bin/env node
process.stderr.write('EncryptedPdfError: Input PDF is encrypted');
process.exit(8);
`,
      { mode: 0o755 },
    );

    process.env.OCRMYPDF_BIN = fakeOcrmypdf;
    const { resetWorkerEnvCache } = await import("../../apps/worker/src/env.js");
    resetWorkerEnvCache();
    const { runOcrmypdf } = await import("../../apps/worker/src/engines/ocr.js");

    try {
      await expect(
        runOcrmypdf({
          inputPdf: path.join(tmpDir, "locked.pdf"),
          outputPdf: path.join(tmpDir, "out.pdf"),
          language: "eng",
          forceOcr: false,
          jobDir: tmpDir,
        }),
      ).rejects.toMatchObject({
        code: "ENCRYPTED_FILE",
      } satisfies Partial<ConvertKitError>);
    } finally {
      delete process.env.OCRMYPDF_BIN;
      resetWorkerEnvCache();
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("runs real Tesseract OCR on rendered text PNG inside sandbox", async () => {
    const tmpDir = await makeWorkspaceTempDir("ck-tess-real-");
    try {
      // Generate PNG containing clear black text on white background via worker's sharp
      const imgPath = path.join(tmpDir, "ocr-test.png");
      const genScript = `
        const sharp = require('./apps/worker/node_modules/sharp');
        const svg = '<svg width="420" height="120" xmlns="http://www.w3.org/2000/svg">' +
          '<rect width="100%" height="100%" fill="white"/>' +
          '<text x="24" y="74" font-family="sans-serif" font-size="42" fill="black">CONVERTKIT 2026</text>' +
          '</svg>';
        sharp(Buffer.from(svg)).png().toFile(${JSON.stringify(imgPath)}).then(() => process.exit(0));
      `;
      const genRes = await runSandboxedCommand(process.execPath, ["-e", genScript], {
        cwd: process.cwd(),
        timeoutMs: 10_000,
      });
      expect(genRes.exitCode).toBe(0);

      const tessRes = await runSandboxedCommand(
        "tesseract",
        [imgPath, "stdout", "-l", "eng", "--psm", "7"],
        { cwd: tmpDir, timeoutMs: 15_000 },
      );
      expect(tessRes.exitCode).toBe(0);
      expect(tessRes.stdout.toUpperCase()).toContain("CONVERTKIT");
      expect(tessRes.stdout).toContain("2026");
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
