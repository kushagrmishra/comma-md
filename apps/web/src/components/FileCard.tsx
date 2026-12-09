"use client";

import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  FileText,
  Play,
  RotateCcw,
  ScanText,
  Trash2,
  XCircle,
} from "lucide-react";
import { LoaderGooeyBlobs } from "./ui/loaders-gooey-blobs";
import {
  FORMAT_METADATA,
  OCR_LANGUAGES,
  getLossyWarning,
  type JobStatus,
  type OcrLanguageCode,
  type SourceFormat,
  type TargetFormat,
} from "@comma-md/shared";
import { formatBytes } from "@/lib/format-bytes";

export interface WorkspaceFileItem {
  readonly localId: string;
  readonly file: File;
  readonly fileId?: string;
  readonly uploadState: "uploading" | "ready" | "error";
  readonly uploadProgress: number;
  readonly detectedFormat?: SourceFormat;
  readonly isLikelyScanned: boolean;
  readonly pageCount: number | null;
  readonly selectedTarget?: TargetFormat;
  readonly ocrEnabled: boolean;
  readonly ocrLanguage: OcrLanguageCode;
  readonly jobId?: string;
  readonly jobStatus?: JobStatus;
  readonly jobProgress: number;
  readonly jobStage?: string;
  readonly outputName?: string;
  readonly outputSizeBytes?: number;
  readonly isZipOutput?: boolean;
  readonly durationMs?: number;
  readonly errorMessage?: string;
  readonly errorCode?: string;
}

interface FileCardProps {
  readonly item: WorkspaceFileItem;
  readonly onToggleOcr: (localId: string, enabled: boolean) => void;
  readonly onChangeOcrLanguage: (localId: string, lang: OcrLanguageCode) => void;
  readonly onConvert: (localId: string) => void;
  readonly onRetry: (localId: string) => void;
  readonly onRemove: (localId: string) => void;
  readonly onDownload: (jobId: string) => void;
}

export function FileCard({
  item,
  onToggleOcr,
  onChangeOcrLanguage,
  onConvert,
  onRetry,
  onRemove,
  onDownload,
}: FileCardProps) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [previewTruncated, setPreviewTruncated] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (
      item.jobStatus !== "DONE" ||
      !item.jobId ||
      item.isZipOutput ||
      previewText !== null
    ) {
      return;
    }
    let active = true;
    fetch(`/api/jobs/${encodeURIComponent(item.jobId)}/preview`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { markdown?: string; truncated?: boolean } | null) => {
        if (active && data?.markdown !== undefined) {
          setPreviewText(data.markdown);
          setPreviewTruncated(Boolean(data.truncated));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [item.jobStatus, item.jobId, item.isZipOutput, previewText]);

  const supportsOcr = item.detectedFormat
    ? FORMAT_METADATA[item.detectedFormat].supportsOcr
    : false;
  const lossyWarning = item.detectedFormat
    ? getLossyWarning(item.detectedFormat, "MD")
    : null;

  const isBusy =
    item.uploadState === "uploading" ||
    item.jobStatus === "QUEUED" ||
    item.jobStatus === "PROCESSING";

  const handleTogglePreview = async () => {
    if (previewOpen) {
      setPreviewOpen(false);
      return;
    }
    setPreviewOpen(true);
    if (previewText !== null || !item.jobId) return;

    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const res = await fetch(
        `/api/jobs/${encodeURIComponent(item.jobId)}/preview`,
      );
      if (!res.ok) {
        throw new Error(`Preview failed (${res.status})`);
      }
      const data = (await res.json()) as {
        markdown: string;
        truncated: boolean;
      };
      setPreviewText(data.markdown);
      setPreviewTruncated(data.truncated);
    } catch (err) {
      setPreviewError(
        err instanceof Error ? err.message : "Could not load Markdown preview.",
      );
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleCopyMarkdown = async () => {
    if (!item.jobId) return;

    const copyTextFallback = (text: string): boolean => {
      try {
        const el = document.createElement("textarea");
        el.value = text;
        el.setAttribute("readonly", "");
        el.style.position = "fixed";
        el.style.opacity = "0";
        document.body.appendChild(el);
        el.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(el);
        return ok;
      } catch {
        return false;
      }
    };

    try {
      if (previewText !== null) {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(previewText);
        } else if (!copyTextFallback(previewText)) {
          return;
        }
      } else if (
        typeof ClipboardItem !== "undefined" &&
        navigator.clipboard?.write
      ) {
        const jobId = item.jobId;
        const textPromise = fetch(
          `/api/jobs/${encodeURIComponent(jobId)}/preview`,
        )
          .then((res) => (res.ok ? res.json() : null))
          .then((data: { markdown?: string; truncated?: boolean } | null) => {
            const md = data?.markdown ?? "";
            setPreviewText(md);
            setPreviewTruncated(Boolean(data?.truncated));
            return new Blob([md], { type: "text/plain" });
          });
        await navigator.clipboard.write([
          new ClipboardItem({ "text/plain": textPromise }),
        ]);
      } else {
        const res = await fetch(
          `/api/jobs/${encodeURIComponent(item.jobId)}/preview`,
        ).catch(() => null);
        if (!res?.ok) return;
        const data = (await res.json()) as {
          markdown: string;
          truncated?: boolean;
        };
        setPreviewText(data.markdown);
        setPreviewTruncated(Boolean(data.truncated));
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(data.markdown);
        } else if (!copyTextFallback(data.markdown)) {
          return;
        }
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      if (previewText !== null && copyTextFallback(previewText)) {
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      }
    }
  };

  const statusStamp = () => {
    if (item.uploadState === "uploading") {
      return (
        <span className="font-mono-tech inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--ink-soft)]">
          <LoaderGooeyBlobs
            size={5}
            duration={1.3}
            color="var(--ink-soft)"
            aria-label="Uploading"
          />
          uploading {item.uploadProgress}%
        </span>
      );
    }
    if (item.uploadState === "error" || item.jobStatus === "FAILED") {
      return (
        <span className="font-mono-tech inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-vermilion)]">
          <XCircle className="h-3 w-3" aria-hidden="true" />
          failed
        </span>
      );
    }
    if (item.jobStatus === "QUEUED") {
      return (
        <span className="font-mono-tech inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-amber)]">
          queued
        </span>
      );
    }
    if (item.jobStatus === "PROCESSING") {
      return (
        <span className="font-mono-tech inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--ink)]">
          <LoaderGooeyBlobs
            size={5}
            duration={1.2}
            color="var(--ink)"
            aria-label="Pressing file"
          />
          pressing {item.jobProgress}%
        </span>
      );
    }
    if (item.jobStatus === "DONE") {
      return (
        <span className="font-mono-tech inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-forest)]">
          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
          done
        </span>
      );
    }
    return (
      <span className="font-mono-tech inline-flex items-center gap-1 text-[11px] text-[var(--ink-soft)]">
        ready
      </span>
    );
  };

  return (
    <li className="ink-card rounded-xs p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xs border border-[var(--ink-line)] bg-[var(--paper)] text-[var(--ink-soft)]">
            <FileText className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <p className="truncate text-sm font-semibold tracking-tight">
                {item.file.name}
              </p>
              {statusStamp()}
            </div>
            <div className="font-mono-tech flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-[var(--ink-soft)]">
              <span>{formatBytes(item.file.size)}</span>
              {item.detectedFormat && (
                <span className="text-[var(--ink)]">
                  [{item.detectedFormat.toLowerCase()} → .md]
                </span>
              )}
              {item.pageCount !== null && (
                <span>
                  {item.pageCount} pg{item.pageCount === 1 ? "" : "s"}
                </span>
              )}
              {item.isLikelyScanned && (
                <span className="inline-flex items-center gap-1 text-[var(--accent-amber)]">
                  <ScanText className="h-3 w-3" aria-hidden="true" />
                  scanned · ocr recommended
                </span>
              )}
              {item.outputSizeBytes !== undefined && item.jobStatus === "DONE" && (
                <span>
                  out {formatBytes(item.outputSizeBytes)}
                  {item.durationMs !== undefined
                    ? ` · ${(item.durationMs / 1000).toFixed(1)}s`
                    : ""}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 lg:shrink-0 lg:flex-nowrap">
          {item.uploadState === "ready" && (
            <>
              {supportsOcr && (
                <label className="font-mono-tech inline-flex cursor-pointer items-center gap-1.5 rounded-xs border border-[var(--ink-line)] bg-[var(--paper)] px-2.5 py-1 text-[11px]">
                  <input
                    type="checkbox"
                    disabled={isBusy}
                    checked={item.ocrEnabled}
                    onChange={(e) => onToggleOcr(item.localId, e.target.checked)}
                    className="accent-[var(--ink)]"
                  />
                  ocr
                </label>
              )}

              {supportsOcr && item.ocrEnabled && (
                <select
                  aria-label={`OCR language for ${item.file.name}`}
                  disabled={isBusy}
                  value={item.ocrLanguage}
                  onChange={(e) =>
                    onChangeOcrLanguage(
                      item.localId,
                      e.target.value as OcrLanguageCode,
                    )
                  }
                  className="font-mono-tech rounded-xs border border-[var(--ink-line)] bg-[var(--paper)] px-2 py-1 text-[11px]"
                >
                  {OCR_LANGUAGES.map((lang) => (
                    <option key={lang.code} value={lang.code}>
                      {lang.label}
                    </option>
                  ))}
                </select>
              )}

              {(!item.jobStatus || item.jobStatus === "DONE") && (
                <button
                  type="button"
                  onClick={() => {
                    setPreviewText(null);
                    setPreviewOpen(false);
                    onConvert(item.localId);
                  }}
                  className="ink-btn-primary inline-flex items-center gap-1.5 rounded-xs px-3 py-1.5 text-xs font-medium tracking-tight"
                >
                  <Play className="h-3 w-3" aria-hidden="true" />
                  {item.jobStatus === "DONE" ? "Re-run" : "Convert → .md"}
                </button>
              )}
            </>
          )}

          {item.jobStatus === "FAILED" && item.jobId && (
            <button
              type="button"
              onClick={() => onRetry(item.localId)}
              className="ink-btn-secondary inline-flex items-center gap-1.5 rounded-xs px-3 py-1.5 text-xs font-medium"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Retry
            </button>
          )}

          {item.jobStatus === "DONE" && item.jobId && (
            <>
              <button
                type="button"
                onClick={() => void handleTogglePreview()}
                className="ink-btn-secondary inline-flex items-center gap-1.5 rounded-xs px-2.5 py-1.5 text-xs font-medium"
              >
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                {previewOpen ? "Hide" : "Preview"}
              </button>

              <button
                type="button"
                onClick={() => void handleCopyMarkdown()}
                className="ink-btn-secondary inline-flex items-center gap-1.5 rounded-xs px-2.5 py-1.5 text-xs font-medium"
              >
                {copied ? (
                  <Check
                    className="h-3.5 w-3.5 text-[var(--accent-forest)]"
                    aria-hidden="true"
                  />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {copied ? "Copied" : "Copy .md"}
              </button>

              <button
                type="button"
                onClick={() => onDownload(item.jobId!)}
                className="inline-flex items-center gap-1.5 rounded-xs border border-[var(--accent-forest)] bg-[var(--accent-forest)] px-3 py-1.5 text-xs font-medium text-white transition hover:opacity-90"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Download .md
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => onRemove(item.localId)}
            aria-label={`Remove ${item.file.name}`}
            className="rounded-xs p-1.5 text-[var(--ink-soft)] transition hover:bg-[var(--paper-pressed)] hover:text-[var(--accent-vermilion)]"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {lossyWarning && item.uploadState === "ready" && (
        <p className="mt-2.5 flex items-center gap-1.5 text-[11px] text-[var(--ink-soft)]">
          <AlertTriangle
            className="h-3.5 w-3.5 shrink-0 text-[var(--accent-amber)]"
            aria-hidden="true"
          />
          <span>{lossyWarning}</span>
        </p>
      )}

      {(item.uploadState === "uploading" ||
        item.jobStatus === "QUEUED" ||
        item.jobStatus === "PROCESSING") && (
        <div className="mt-3">
          <div className="font-mono-tech mb-1 flex justify-between text-[11px] text-[var(--ink-soft)]">
            <span>
              {item.uploadState === "uploading"
                ? "streaming chunks..."
                : (item.jobStage ?? "queued")}
            </span>
            <span>
              {item.uploadState === "uploading"
                ? `${item.uploadProgress}%`
                : `${item.jobProgress}%`}
            </span>
          </div>
          <div
            role="progressbar"
            aria-label={`Progress for ${item.file.name}`}
            aria-valuenow={
              item.uploadState === "uploading"
                ? item.uploadProgress
                : item.jobProgress
            }
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-1.5 overflow-hidden rounded-xs bg-[var(--paper-pressed)]"
          >
            <div
              className="h-full bg-[var(--ink)] transition-all duration-300"
              style={{
                width: `${
                  item.uploadState === "uploading"
                    ? item.uploadProgress
                    : item.jobProgress
                }%`,
              }}
            />
          </div>
        </div>
      )}

      {previewOpen && (
        <div className="mt-3 rounded-xs border border-[var(--ink-line)] bg-[var(--paper)] p-3">
          <div className="mb-2 flex items-center justify-between border-b border-[var(--ink-line)] pb-1.5">
            <span className="font-mono-tech text-[11px] text-[var(--ink-soft)]">
              markdown preview
            </span>
            {previewText !== null && (
              <button
                type="button"
                onClick={() => void handleCopyMarkdown()}
                className="ink-btn-secondary inline-flex items-center gap-1 rounded-xs px-2 py-0.5 text-[11px] font-medium"
              >
                {copied ? (
                  <Check
                    className="h-3 w-3 text-[var(--accent-forest)]"
                    aria-hidden="true"
                  />
                ) : (
                  <Copy className="h-3 w-3" aria-hidden="true" />
                )}
                {copied ? "Copied" : "Copy .md"}
              </button>
            )}
          </div>
          {previewLoading && (
            <div className="font-mono-tech flex items-center gap-2 text-xs text-[var(--ink-soft)]">
              <LoaderGooeyBlobs
                size={6}
                duration={1.4}
                color="var(--ink-soft)"
                aria-label="Loading preview"
              />
              <span>Loading Markdown preview...</span>
            </div>
          )}
          {previewError && (
            <p className="font-mono-tech text-xs text-[var(--accent-vermilion)]">
              {previewError}
            </p>
          )}
          {previewText !== null && (
            <>
              <pre className="font-mono-tech max-h-64 overflow-auto text-xs leading-relaxed whitespace-pre-wrap">
                {previewText || "(Empty Markdown output)"}
              </pre>
              {previewTruncated && (
                <p className="font-mono-tech mt-2 text-[11px] text-[var(--ink-soft)]">
                  Preview truncated at 256 KB. Download the .md file for full output.
                </p>
              )}
            </>
          )}
        </div>
      )}

      {item.errorMessage && (
        <p
          role="alert"
          className="font-mono-tech mt-2.5 border-l-2 border-[var(--accent-vermilion)] pl-2.5 text-xs text-[var(--accent-vermilion)]"
        >
          {item.errorCode ? `[${item.errorCode}] ` : ""}
          {item.errorMessage}
        </p>
      )}
    </li>
  );
}
