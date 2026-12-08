import { createWriteStream, openAsBlob } from "node:fs";
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { CommaMdError, buildServiceUrl } from "@comma-md/shared";
import { getWorkerEnv } from "../env.js";
import { sanitizeHtmlForConversion } from "../security/html-sanitize.js";

async function postMultipartToGotenberg(
  endpointPath: string,
  form: FormData,
  outputPath: string,
  timeoutMs: number,
): Promise<void> {
  const env = getWorkerEnv();
  const url = buildServiceUrl(env.GOTENBERG_URL, endpointPath);
  const res = await fetch(url, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    if (/password|encrypted/i.test(errText)) {
      throw new CommaMdError(
        "ENCRYPTED_FILE",
        "Password-protected or encrypted documents cannot be converted.",
        422,
      );
    }
    throw new CommaMdError(
      "ENGINE_FAILED",
      `Gotenberg failed (${res.status}): ${errText.slice(0, 300) || "conversion error"}`,
      500,
    );
  }

  if (!res.body) {
    throw new CommaMdError("ENGINE_FAILED", "Gotenberg returned an empty response.", 500);
  }

  const nodeStream = Readable.fromWeb(res.body as unknown as WebReadableStream<Uint8Array>);
  await pipeline(nodeStream, createWriteStream(outputPath));

  const outStat = await stat(outputPath);
  if (outStat.size === 0) {
    throw new CommaMdError("ENGINE_FAILED", "Gotenberg generated an empty PDF.", 500);
  }
}

export async function convertOfficeViaGotenberg(
  inputPath: string,
  outputPath: string,
): Promise<void> {
  const env = getWorkerEnv();
  const blob = await openAsBlob(inputPath);
  const form = new FormData();
  form.append("files", blob, path.basename(inputPath));
  await postMultipartToGotenberg(
    "/forms/libreoffice/convert",
    form,
    outputPath,
    env.JOB_TIMEOUT_MS,
  );
}

export async function convertHtmlViaGotenberg(
  inputPath: string,
  outputPath: string,
): Promise<void> {
  const env = getWorkerEnv();
  const rawHtml = await readFile(inputPath, "utf8");
  const sanitizedHtml = sanitizeHtmlForConversion(rawHtml);
  const sanitizedPath = `${inputPath}.sanitized.html`;
  await writeFile(sanitizedPath, sanitizedHtml, "utf8");

  const blob = await openAsBlob(sanitizedPath);
  const form = new FormData();
  // Gotenberg Chromium requires the entry HTML file to be named index.html
  form.append("files", blob, "index.html");
  await postMultipartToGotenberg(
    "/forms/chromium/convert/html",
    form,
    outputPath,
    env.JOB_TIMEOUT_MS,
  );
}
