/**
 * Full-stack integration tests against the running ConvertKit stack (Web + Worker + Postgres + Redis + S3/MinIO).
 * Set CONVERTKIT_E2E_URL=http://127.0.0.1:3000 when running `docker compose up -d`.
 */
import { describe, expect, it } from "vitest";

const BASE_URL = process.env.CONVERTKIT_E2E_URL;

function extractCookie(setCookieHeader: string | null): string {
  if (!setCookieHeader) return "";
  return setCookieHeader.split(";")[0] ?? "";
}

function buildMinimalTextPdf(text: string): Buffer {
  const escaped = text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const stream = `BT /F1 18 Tf 50 720 Td (${escaped}) Tj ET`;
  const objs = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
    `4 0 obj\n<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream\nendobj\n`,
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const obj of objs) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    pdf += `${String(off).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, "utf8");
}

describe.skipIf(!BASE_URL)("ConvertKit E2E integration (live Docker stack)", () => {
  it("reports healthy backend dependencies", async () => {
    const res = await fetch(`${BASE_URL}/api/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string };
    expect(body.status).toBe("healthy");
  });

  it("rejects photo/video files at upload complete by magic bytes", async () => {
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const initRes = await fetch(`${BASE_URL}/api/uploads/init`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename: "disguised.pdf",
        declaredSizeBytes: pngBytes.length,
      }),
    });
    expect(initRes.status).toBe(201);
    const cookie = extractCookie(initRes.headers.get("set-cookie"));
    const initData = (await initRes.json()) as {
      fileId: string;
      parts: Array<{ partNumber: number; url: string }>;
    };

    const putRes = await fetch(initData.parts[0]!.url, {
      method: "PUT",
      body: new Uint8Array(pngBytes),
    });
    expect(putRes.ok).toBe(true);
    const etag = (putRes.headers.get("etag") ?? "").replace(/"/g, "");

    const compRes = await fetch(`${BASE_URL}/api/uploads/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        fileId: initData.fileId,
        parts: [{ partNumber: 1, etag }],
      }),
    });
    expect(compRes.status).toBe(415);
    const errBody = (await compRes.json()) as { error?: { code?: string } };
    expect(errBody.error?.code).toBe("MEDIA_NOT_ALLOWED");
  });

  it("uploads CSV, HTML, RST, and PDF (OCR), converts all to .md via BullMQ, previews MD, and downloads ZIP", async () => {
    const samples = [
      {
        name: "table.csv",
        bytes: Buffer.from("feature,status\nMarkdown,ready\nOCR,enabled\n"),
        ocr: false,
      },
      {
        name: "page.html",
        bytes: Buffer.from("<h1>Hello ConvertKit</h1><p>Converted to Markdown.</p>"),
        ocr: false,
      },
      {
        name: "guide.rst",
        bytes: Buffer.from("ConvertKit Guide\n================\n\n- Bullet item\n"),
        ocr: false,
      },
      {
        name: "scan.pdf",
        bytes: buildMinimalTextPdf("ConvertKit OCR Markdown PDF"),
        ocr: true,
      },
    ];

    let cookie = "";
    let batchId: string | undefined;
    const uploaded: Array<{ fileId: string; ocr: boolean }> = [];

    for (const s of samples) {
      const initRes = await fetch(`${BASE_URL}/api/uploads/init`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body: JSON.stringify({
          batchId,
          filename: s.name,
          declaredSizeBytes: s.bytes.length,
        }),
      });
      expect(initRes.status).toBe(201);
      const setCookie = extractCookie(initRes.headers.get("set-cookie"));
      if (setCookie) cookie = setCookie;

      const initData = (await initRes.json()) as {
        batchId: string;
        fileId: string;
        parts: Array<{ partNumber: number; url: string }>;
      };
      batchId = initData.batchId;

      const partUrl = initData.parts[0]!.url;
      const putRes = await fetch(partUrl, {
        method: "PUT",
        body: new Uint8Array(s.bytes),
      });
      expect(putRes.ok).toBe(true);
      const etag = (putRes.headers.get("etag") ?? "").replace(/"/g, "");
      expect(etag.length).toBeGreaterThan(0);

      const compRes = await fetch(`${BASE_URL}/api/uploads/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          fileId: initData.fileId,
          parts: [{ partNumber: 1, etag }],
        }),
      });
      expect(compRes.status).toBe(200);
      uploaded.push({ fileId: initData.fileId, ocr: s.ocr });
    }

    const jobsRes = await fetch(`${BASE_URL}/api/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        batchId,
        items: uploaded.map((u) => ({
          fileId: u.fileId,
          targetFormat: "MD",
          ocrEnabled: u.ocr,
          ocrLanguage: "eng",
        })),
      }),
    });
    expect(jobsRes.status).toBe(201);

    let doneJobs: Array<{
      jobId: string;
      status: string;
      outputName?: string | null;
      errorMessage?: string;
    }> = [];
    for (let attempt = 0; attempt < 45; attempt += 1) {
      await new Promise((r) => setTimeout(r, 1000));
      const statusRes = await fetch(`${BASE_URL}/api/jobs?batchId=${batchId}`, {
        headers: { Cookie: cookie },
      });
      const statusData = (await statusRes.json()) as {
        jobs: Array<{
          jobId: string;
          status: string;
          outputName?: string | null;
          errorMessage?: string;
        }>;
      };
      if (statusData.jobs.every((j) => j.status === "DONE")) {
        doneJobs = statusData.jobs;
        break;
      }
      const failed = statusData.jobs.find((j) => j.status === "FAILED");
      if (failed) {
        throw new Error(`Job failed during E2E test: ${failed.errorMessage}`);
      }
    }
    expect(doneJobs.length).toBe(samples.length);

    // Verify Markdown preview endpoint works on CSV -> MD finished job
    const csvJob = doneJobs.find((j) => j.outputName === "table.md");
    expect(csvJob).toBeDefined();
    expect(doneJobs.some((j) => j.outputName === "scan-ocr.md")).toBe(true);
    const previewRes = await fetch(
      `${BASE_URL}/api/jobs/${csvJob!.jobId}/preview`,
      { headers: { Cookie: cookie } },
    );
    expect(previewRes.status).toBe(200);
    const previewJson = (await previewRes.json()) as { markdown: string };
    expect(previewJson.markdown).toContain("| feature | status |");

    const zipRes = await fetch(`${BASE_URL}/api/batches/${batchId}/zip`, {
      headers: { Cookie: cookie },
    });
    expect(zipRes.status).toBe(200);
    const zipBytes = new Uint8Array(await zipRes.arrayBuffer());
    expect(zipBytes[0]).toBe(0x50);
    expect(zipBytes[1]).toBe(0x4b);
  });
});
