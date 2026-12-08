import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommaMdError, buildServiceUrl } from "@comma-md/shared";
import { resetWorkerEnvCache } from "../../apps/worker/src/env.js";
import {
  convertHtmlViaGotenberg,
  convertOfficeViaGotenberg,
} from "../../apps/worker/src/engines/gotenberg.js";
import {
  runSandboxedCommand,
  withJobSandboxDir,
} from "../../apps/worker/src/security/sandbox.js";

const TEST_TMP_ROOT = path.resolve(process.cwd(), ".data", "test-tmp");

async function makeWorkspaceTempDir(prefix: string): Promise<string> {
  await mkdir(TEST_TMP_ROOT, { recursive: true });
  return mkdtemp(path.join(TEST_TMP_ROOT, prefix));
}

describe("worker sandbox runner", () => {
  it("strips secret environment variables from child processes", async () => {
    process.env.DATABASE_URL = "postgresql://secret";
    process.env.S3_SECRET_KEY = "super-secret-key";

    const tmpDir = await makeWorkspaceTempDir("md-sb-");
    try {
      const res = await runSandboxedCommand(
        process.execPath,
        [
          "-e",
          "console.log(JSON.stringify({ db: process.env.DATABASE_URL ?? null, s3: process.env.S3_SECRET_KEY ?? null, home: process.env.HOME }))",
        ],
        { cwd: tmpDir, timeoutMs: 5000 },
      );
      expect(res.exitCode).toBe(0);
      const parsed = JSON.parse(res.stdout.trim()) as {
        db: string | null;
        s3: string | null;
        home: string;
      };
      expect(parsed.db).toBeNull();
      expect(parsed.s3).toBeNull();
      expect(parsed.home).toBe(tmpDir);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("enforces hard timeout and rejects with ENGINE_TIMEOUT", async () => {
    const tmpDir = await makeWorkspaceTempDir("md-timeout-");
    try {
      await expect(
        runSandboxedCommand(
          process.execPath,
          ["-e", "setTimeout(() => {}, 30000)"],
          { cwd: tmpDir, timeoutMs: 250 },
        ),
      ).rejects.toMatchObject({
        code: "ENGINE_TIMEOUT",
      } satisfies Partial<CommaMdError>);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("allocates isolated LOCAL_TMP_DIR workspace inside project and cleans up", async () => {
    process.env.LOCAL_TMP_DIR = "./.data/worker-tmp";
    resetWorkerEnvCache();
    let capturedDir = "";
    await withJobSandboxDir("test-job-1", async (dir) => {
      capturedDir = dir;
      expect(dir).toContain(path.join(".data", "worker-tmp"));
      await writeFile(path.join(dir, "sample.txt"), "hello");
    });
    await expect(readFile(path.join(capturedDir, "sample.txt"))).rejects.toThrow();
  });
});

describe("gotenberg engine streaming", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetWorkerEnvCache();
  });

  it("streams multipart upload to Gotenberg LibreOffice endpoint and writes PDF to disk", async () => {
    const tmpDir = await makeWorkspaceTempDir("md-gotenberg-");
    const inputPath = path.join(tmpDir, "sample.docx");
    const outputPath = path.join(tmpDir, "output.pdf");
    await writeFile(inputPath, Buffer.from("PK\x03\x04dummy-docx"));

    let capturedUrl = "";
    let capturedBody: BodyInit | null | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        capturedUrl = String(url);
        capturedBody = init?.body;
        return new Response(Buffer.from("%PDF-1.7\n%mocked-gotenberg-pdf\n"), {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        });
      }),
    );

    process.env.GOTENBERG_URL = "http://gotenberg:3000";
    resetWorkerEnvCache();

    try {
      await convertOfficeViaGotenberg(inputPath, outputPath);
      expect(capturedUrl).toBe("http://gotenberg:3000/forms/libreoffice/convert");
      expect(capturedBody).toBeInstanceOf(FormData);
      const result = await readFile(outputPath, "utf8");
      expect(result).toContain("%PDF-1.7");
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("uses index.html for Gotenberg Chromium HTML endpoint and surfaces ENCRYPTED_FILE errors", async () => {
    const tmpDir = await makeWorkspaceTempDir("md-gotenberg-html-");
    const inputPath = path.join(tmpDir, "page.html");
    const outputPath = path.join(tmpDir, "output.pdf");
    await writeFile(inputPath, "<html><body>Hello</body></html>");

    let uploadedFilename = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string | URL, init?: RequestInit) => {
        const fd = init?.body as FormData;
        const entry = fd.get("files") as File;
        uploadedFilename = entry.name;
        return new Response("Document is encrypted or password protected", {
          status: 400,
        });
      }),
    );

    try {
      await expect(
        convertHtmlViaGotenberg(inputPath, outputPath),
      ).rejects.toMatchObject({
        code: "ENCRYPTED_FILE",
      } satisfies Partial<CommaMdError>);
      expect(uploadedFilename).toBe("index.html");
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("resolves service binding URLs with or without trailing slashes and path prefixes", () => {
    expect(buildServiceUrl("http://gotenberg:3000", "/health")).toBe(
      "http://gotenberg:3000/health",
    );
    expect(buildServiceUrl("http://gotenberg:3000/", "health")).toBe(
      "http://gotenberg:3000/health",
    );
    expect(
      buildServiceUrl("https://internal.vercel.app/gotenberg", "/forms/libreoffice/convert"),
    ).toBe("https://internal.vercel.app/gotenberg/forms/libreoffice/convert");
  });
});
