"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Archive,
  CheckCircle2,
  Moon,
  Play,
  RotateCcw,
  ShieldCheck,
  Sun,
  WifiOff,
  X,
} from "lucide-react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import {
  MAX_BATCH_FILES,
  type JobStatus,
  type OcrLanguageCode,
  type RealtimeEvent,
} from "@comma-md/shared";
import { abortRemoteUpload, uploadFileMultipart } from "@/lib/uploader";
import { BlotchDefs } from "./BlotchDefs";
import { BlotchWordmark } from "./BlotchWordmark";
import { DropZone } from "./DropZone";
import { FileCard, type WorkspaceFileItem } from "./FileCard";
import { PressLoadingScreen } from "./PressLoadingScreen";
import { LoaderGooeyBlobs } from "./ui/loaders-gooey-blobs";

async function readApiError(res: Response): Promise<string> {
  try {
    const json = (await res.json()) as { error?: { message?: string } };
    return json.error?.message ?? `Request failed (${res.status})`;
  } catch {
    return `Request failed (${res.status})`;
  }
}

type BackendHealth = "loading" | "healthy" | "degraded" | "unhealthy";

interface ServiceCheckMap {
  readonly postgres?: { readonly ok: boolean; readonly error?: string };
  readonly storage?: { readonly ok: boolean; readonly error?: string };
}

export function CommaMdWorkspace() {
  const [darkMode, setDarkMode] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [health, setHealth] = useState<BackendHealth>("loading");
  const [healthChecks, setHealthChecks] = useState<ServiceCheckMap | null>(null);
  const [batchId, setBatchId] = useState<string | undefined>(undefined);
  const [items, setItems] = useState<WorkspaceFileItem[]>([]);
  const [banners, setBanners] = useState<string[]>([]);
  const [isSubmittingBatch, setIsSubmittingBatch] = useState(false);
  const [showBootScreen, setShowBootScreen] = useState(true);
  const [introKey, setIntroKey] = useState(0);

  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const batchIdRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    batchIdRef.current = batchId;
  }, [batchId]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
  }, [darkMode]);

  useEffect(() => {
    if (!showBootScreen) return;
    const safetyTimer = window.setTimeout(() => setShowBootScreen(false), 2600);
    return () => window.clearTimeout(safetyTimer);
  }, [showBootScreen, introKey]);

  useEffect(() => {
    setIsOnline(navigator.onLine);
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const pollHealth = async () => {
      try {
        const res = await fetch("/api/health", { cache: "no-store" });
        const json = (await res.json()) as {
          status?: BackendHealth;
          checks?: ServiceCheckMap;
        };
        if (active) {
          setHealth(json.status ?? (res.ok ? "healthy" : "unhealthy"));
          setHealthChecks(json.checks ?? null);
        }
      } catch {
        if (active) {
          setHealth("unhealthy");
          setHealthChecks(null);
        }
      }
    };
    void pollHealth();
    const interval = setInterval(() => void pollHealth(), 30_000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, []);

  // Live SSE updates with resilient reconnection
  useEffect(() => {
    if (!batchId) return;
    const es = new EventSource(`/api/events?batchId=${encodeURIComponent(batchId)}`);

    const handleUpdate = (ev: MessageEvent) => {
      try {
        const parsed = JSON.parse(String(ev.data)) as RealtimeEvent;
        if (parsed.type === "file.preflight") {
          setItems((prev) =>
            prev.map((it) => {
              if (it.fileId !== parsed.fileId) return it;
              if (parsed.status === "REJECTED") {
                return {
                  ...it,
                  uploadState: "error",
                  errorCode: parsed.errorCode,
                  errorMessage:
                    parsed.errorMessage ?? "File rejected by preflight check.",
                };
              }
              return {
                ...it,
                isLikelyScanned: parsed.isLikelyScanned,
                pageCount: parsed.pageCount,
                ocrEnabled: parsed.isLikelyScanned ? true : it.ocrEnabled,
                selectedTarget: "MD",
              };
            }),
          );
        } else if (parsed.type === "job.update") {
          setItems((prev) =>
            prev.map((it) =>
              it.jobId === parsed.jobId || it.fileId === parsed.sourceFileId
                ? {
                    ...it,
                    jobId: parsed.jobId,
                    jobStatus: parsed.status,
                    jobProgress: parsed.progress,
                    jobStage: parsed.stage,
                    outputName: parsed.outputName,
                    outputSizeBytes: parsed.outputSizeBytes,
                    isZipOutput: parsed.isZipOutput,
                    durationMs: parsed.durationMs,
                    errorCode: parsed.errorCode,
                    errorMessage: parsed.errorMessage,
                  }
                : it,
            ),
          );
        }
      } catch {
        // ignore malformed SSE packet
      }
    };

    es.addEventListener("update", handleUpdate as EventListener);
    return () => {
      es.removeEventListener("update", handleUpdate as EventListener);
      es.close();
    };
  }, [batchId]);

  const hasPendingWork = useMemo(
    () =>
      items.some(
        (it) =>
          it.uploadState === "ready" &&
          (it.jobStatus === "QUEUED" ||
            it.jobStatus === "PROCESSING" ||
            (it.detectedFormat === "PDF" && it.pageCount === null)),
      ),
    [items],
  );

  // Serverless-safe polling fallback (keeps Vercel Hobby/Pro live even after SSE timeouts)
  useEffect(() => {
    if (!batchId || !hasPendingWork) return;
    let active = true;

    const syncBatch = async () => {
      try {
        const res = await fetch(
          `/api/jobs?batchId=${encodeURIComponent(batchId)}`,
          { cache: "no-store" },
        );
        if (!res.ok || !active) return;
        const data = (await res.json()) as {
          files: Array<{
            fileId: string;
            status: string;
            isLikelyScanned: boolean;
            pageCount: number | null;
            errorCode?: string | null;
            errorMessage?: string | null;
          }>;
          jobs: Array<{
            jobId: string;
            sourceFileId: string;
            status: JobStatus;
            progress: number;
            stage: string;
            outputName?: string | null;
            outputSizeBytes?: number | null;
            isZipOutput?: boolean;
            durationMs?: number | null;
            errorCode?: string | null;
            errorMessage?: string | null;
          }>;
        };
        if (!active) return;
        const fileMap = new Map(data.files.map((f) => [f.fileId, f]));
        const jobMap = new Map(data.jobs.map((j) => [j.sourceFileId, j]));

        setItems((prev) =>
          prev.map((it) => {
            const rf = it.fileId ? fileMap.get(it.fileId) : undefined;
            const rj = it.fileId ? jobMap.get(it.fileId) : undefined;
            return {
              ...it,
              ...(rf
                ? {
                    isLikelyScanned: rf.isLikelyScanned,
                    pageCount: rf.pageCount,
                    ocrEnabled: rf.isLikelyScanned ? true : it.ocrEnabled,
                    ...(rf.status === "REJECTED"
                      ? {
                          uploadState: "error" as const,
                          errorCode: rf.errorCode ?? undefined,
                          errorMessage: rf.errorMessage ?? undefined,
                        }
                      : {}),
                  }
                : {}),
              ...(rj
                ? {
                    jobId: rj.jobId,
                    jobStatus: rj.status,
                    jobProgress: rj.progress,
                    jobStage: rj.stage,
                    outputName: rj.outputName ?? undefined,
                    outputSizeBytes: rj.outputSizeBytes ?? undefined,
                    isZipOutput: rj.isZipOutput,
                    durationMs: rj.durationMs ?? undefined,
                    errorCode: rj.errorCode ?? undefined,
                    errorMessage: rj.errorMessage ?? undefined,
                  }
                : {}),
            };
          }),
        );
      } catch {
        // ignore transient network errors during poll
      }
    };

    const timer = setInterval(() => void syncBatch(), 2500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [batchId, hasPendingWork]);

  const startUpload = useCallback(async (localId: string, file: File) => {
    const controller = new AbortController();
    abortControllersRef.current.set(localId, controller);

    try {
      const completed = await uploadFileMultipart(file, {
        batchId: batchIdRef.current,
        signal: controller.signal,
        onSessionReady: ({ batchId: bId, fileId }) => {
          if (!batchIdRef.current) {
            batchIdRef.current = bId;
            setBatchId(bId);
          }
          setItems((prev) =>
            prev.map((it) => (it.localId === localId ? { ...it, fileId } : it)),
          );
        },
        onProgress: (pct) => {
          setItems((prev) =>
            prev.map((it) =>
              it.localId === localId ? { ...it, uploadProgress: pct } : it,
            ),
          );
        },
      });

      if (!batchIdRef.current) {
        batchIdRef.current = completed.batchId;
        setBatchId(completed.batchId);
      }

      setItems((prev) =>
        prev.map((it) =>
          it.localId === localId
            ? {
                ...it,
                fileId: completed.fileId,
                uploadState: "ready",
                uploadProgress: 100,
                detectedFormat: completed.detectedFormat,
                selectedTarget: "MD",
              }
            : it,
        ),
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      const message = err instanceof Error ? err.message : "Upload failed.";
      setItems((prev) =>
        prev.map((it) =>
          it.localId === localId
            ? { ...it, uploadState: "error", errorMessage: message }
            : it,
        ),
      );
    } finally {
      abortControllersRef.current.delete(localId);
    }
  }, []);

  const handleFilesAccepted = useCallback(
    (files: File[]) => {
      const newCards: WorkspaceFileItem[] = files.map((file) => ({
        localId: crypto.randomUUID(),
        file,
        uploadState: "uploading",
        uploadProgress: 0,
        isLikelyScanned: false,
        pageCount: null,
        selectedTarget: "MD",
        ocrEnabled: false,
        ocrLanguage: "eng",
        jobProgress: 0,
      }));
      setItems((prev) => [...prev, ...newCards]);
      for (const card of newCards) {
        void startUpload(card.localId, card.file);
      }
    },
    [startUpload],
  );

  const enqueueItems = useCallback(async (targets: WorkspaceFileItem[]) => {
    const activeBatchId = batchIdRef.current;
    if (!activeBatchId || targets.length === 0) return;

    const payloadItems = targets
      .filter((t) => t.fileId && t.detectedFormat)
      .map((t) => ({
        fileId: t.fileId!,
        targetFormat: "MD" as const,
        ocrEnabled: t.ocrEnabled,
        ocrLanguage: t.ocrLanguage,
      }));

    if (payloadItems.length === 0) return;
    setIsSubmittingBatch(true);
    try {
      const res = await fetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          batchId: activeBatchId,
          items: payloadItems,
        }),
      });
      if (!res.ok) {
        throw new Error(await readApiError(res));
      }
      const data = (await res.json()) as {
        jobs: Array<{
          jobId: string;
          sourceFileId: string;
          status: JobStatus;
          progress: number;
          stage: string;
          outputName?: string | null;
          outputSizeBytes?: number | null;
          isZipOutput?: boolean;
          durationMs?: number | null;
          errorCode?: string | null;
          errorMessage?: string | null;
        }>;
      };
      const byFileId = new Map(data.jobs.map((j) => [j.sourceFileId, j]));
      setItems((prev) =>
        prev.map((it) => {
          const created = it.fileId ? byFileId.get(it.fileId) : undefined;
          if (!created) return it;
          return {
            ...it,
            jobId: created.jobId,
            jobStatus: created.status,
            jobProgress: created.progress,
            jobStage: created.stage,
            outputName: created.outputName ?? undefined,
            outputSizeBytes: created.outputSizeBytes ?? undefined,
            isZipOutput: created.isZipOutput ?? false,
            durationMs: created.durationMs ?? undefined,
            errorCode: created.errorCode ?? undefined,
            errorMessage: created.errorMessage ?? undefined,
          };
        }),
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to queue conversions.";
      setBanners((prev) => [msg, ...prev].slice(0, 6));
    } finally {
      setIsSubmittingBatch(false);
    }
  }, []);

  const handleConvertSingle = useCallback(
    (localId: string) => {
      const target = items.find((i) => i.localId === localId);
      if (target) {
        void enqueueItems([target]);
      }
    },
    [items, enqueueItems],
  );

  const handleRetrySingle = useCallback(
    async (localId: string) => {
      const target = items.find((i) => i.localId === localId);
      if (!target?.jobId) return;
      try {
        const res = await fetch(`/api/jobs/${target.jobId}/retry`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            targetFormat: "MD",
            ocrEnabled: target.ocrEnabled,
            ocrLanguage: target.ocrLanguage,
          }),
        });
        if (!res.ok) {
          throw new Error(await readApiError(res));
        }
        const retryData = (await res.json()) as {
          status?: JobStatus;
          progress?: number;
          stage?: string;
        };
        setItems((prev) =>
          prev.map((it) =>
            it.localId === localId
              ? {
                  ...it,
                  jobStatus: retryData.status ?? "QUEUED",
                  jobProgress: retryData.progress ?? 0,
                  jobStage: retryData.stage ?? "queued",
                  errorCode: undefined,
                  errorMessage: undefined,
                }
              : it,
          ),
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Retry failed.";
        setBanners((prev) => [msg, ...prev].slice(0, 6));
      }
    },
    [items],
  );

  const handleRemove = useCallback(
    async (localId: string) => {
      const card = items.find((it) => it.localId === localId);
      if (!card) return;
      abortControllersRef.current.get(localId)?.abort();
      setItems((prev) => prev.filter((it) => it.localId !== localId));
      if (card.fileId) {
        await abortRemoteUpload(card.fileId);
      }
    },
    [items],
  );

  const handleDownload = useCallback((jobId: string) => {
    window.location.assign(
      `/api/jobs/${encodeURIComponent(jobId)}/download?redirect=1`,
    );
  }, []);

  const readyToConvert = useMemo(
    () =>
      items.filter(
        (it) => it.uploadState === "ready" && it.detectedFormat && !it.jobStatus,
      ),
    [items],
  );

  const failedItems = useMemo(
    () => items.filter((it) => it.jobStatus === "FAILED" && it.jobId),
    [items],
  );

  const doneCount = useMemo(
    () => items.filter((it) => it.jobStatus === "DONE").length,
    [items],
  );

  return (
    <LayoutGroup>
      <div className="relative flex min-h-dvh flex-col bg-[var(--paper)] text-[var(--ink)] transition-colors">
        <BlotchDefs />

        {/* Fading rag-paper veil (z-20) sits below the gliding z-30 `,md` wordmark */}
        <AnimatePresence>
          {showBootScreen && (
            <motion.div
              key="press-paper-veil"
              aria-hidden="true"
              initial={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
              className="pointer-events-none fixed inset-0 z-20 bg-[var(--paper)]"
            />
          )}
        </AnimatePresence>

        {showBootScreen && (
          <PressLoadingScreen
            key={`press-boot-${introKey}`}
            mode="intro"
            overlay
            onComplete={() => setShowBootScreen(false)}
          />
        )}

        <div
          aria-hidden="true"
          className="paper-grain-overlay pointer-events-none fixed inset-0 z-40"
        />

        <header className="relative z-30 border-b border-[var(--ink-line)] bg-[var(--paper)]/90 backdrop-blur-xs">
          <div className="mx-auto flex w-full max-w-6xl items-center justify-between px-4 py-2.5 sm:px-8 lg:px-10">
            <button
              type="button"
              title="Replay liquid ink transformation"
              onClick={() => {
                setIntroKey((k) => k + 1);
                setShowBootScreen(true);
              }}
              className="font-mono-tech flex cursor-pointer items-center gap-2 rounded-xs text-[11px] text-[var(--ink-soft)] transition-opacity hover:opacity-75"
            >
              <span className="font-semibold text-[var(--ink)]">,md</span>
              <span>·</span>
              <span>no. 01</span>
            </button>

          <div className="flex items-center gap-3">
            <span
              title="Backend health status"
              className={`font-mono-tech inline-flex items-center gap-1.5 text-[11px] ${
                health === "healthy"
                  ? "text-[var(--accent-forest)]"
                  : health === "loading"
                    ? "text-[var(--ink-soft)]"
                    : "text-[var(--accent-amber)]"
              }`}
            >
              {health === "loading" ? (
                <LoaderGooeyBlobs
                  size={5}
                  duration={1.4}
                  color="var(--ink-soft)"
                  aria-label="Checking backend health"
                />
              ) : (
                <Activity className="h-3 w-3" aria-hidden="true" />
              )}
              <span>
                {health === "healthy"
                  ? "engine ready"
                  : health === "loading"
                    ? "checking..."
                    : "services offline"}
              </span>
            </span>

            <span className="font-mono-tech hidden items-center gap-1 text-[11px] text-[var(--ink-soft)] sm:inline-flex">
              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
              0 db files
            </span>

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              aria-label={
                darkMode
                  ? "Switch to rag paper light mode"
                  : "Switch to carbon press dark mode"
              }
              className="ink-btn-secondary rounded-xs p-1.5"
            >
              {darkMode ? (
                <Sun className="h-3.5 w-3.5" />
              ) : (
                <Moon className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>
      </header>

        <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 py-5 sm:px-8 sm:py-6 lg:px-10 lg:py-8">
          <div
            className={
              items.length === 0
                ? "my-auto w-full space-y-5 lg:space-y-6"
                : "w-full space-y-5 lg:space-y-6"
            }
          >
            <BlotchWordmark isIntroActive={showBootScreen} />

            <motion.div
              initial={false}
              animate={
                showBootScreen ? { opacity: 0, y: 14 } : { opacity: 1, y: 0 }
              }
              transition={{
                duration: 0.52,
                delay: showBootScreen ? 0 : 0.14,
                ease: [0.22, 1, 0.36, 1],
              }}
              className="relative z-10 space-y-5 lg:space-y-6"
            >

        {!isOnline && (
          <div
            role="alert"
            className="flex items-center gap-3 rounded-xs border border-[var(--accent-amber)]/50 bg-[var(--accent-amber)]/10 px-4 py-3 text-xs sm:text-sm"
          >
            <WifiOff
              className="h-4 w-4 shrink-0 text-[var(--accent-amber)]"
              aria-hidden="true"
            />
            <span>
              You are offline. Uploads and live updates will pause until connectivity returns.
            </span>
          </div>
        )}

        {health === "unhealthy" && isOnline && (
          <div
            role="alert"
            className="space-y-2.5 rounded-xs border border-[var(--accent-amber)]/50 bg-[var(--accent-amber)]/10 px-4 py-3 text-xs sm:text-sm"
          >
            <div className="flex items-center gap-2.5">
              <AlertTriangle
                className="h-4 w-4 shrink-0 text-[var(--accent-amber)]"
                aria-hidden="true"
              />
              <span>
                {(() => {
                  if (!healthChecks) {
                    return "Health endpoint (/api/health) did not return service status. Ensure DATABASE_URL and Neon Object Storage (AWS_*) variables are configured.";
                  }
                  const failedServices = [
                    healthChecks.postgres?.ok === false ? "Neon Postgres" : null,
                    healthChecks.storage?.ok === false
                      ? "Neon Object Storage"
                      : null,
                  ].filter((s): s is string => s !== null);

                  if (failedServices.length === 0) {
                    return "One or more backing services are unreachable. Check the service status below.";
                  }
                  return `${failedServices.join(" and ")} ${failedServices.length === 1 ? "is" : "are"} unreachable. Check the service indicators below.`;
                })()}
              </span>
            </div>

            {healthChecks && (
              <div className="space-y-1.5 pt-0.5">
                <div className="font-mono-tech flex flex-wrap items-center gap-2 text-[11px]">
                  {[
                    { key: "neon postgres", ok: Boolean(healthChecks.postgres?.ok) },
                    {
                      key: "neon object storage",
                      ok: Boolean(healthChecks.storage?.ok),
                    },
                  ].map((svc) => (
                    <span
                      key={svc.key}
                      className={`inline-flex items-center gap-1 rounded-xs border px-2 py-0.5 ${
                        svc.ok
                          ? "border-[var(--accent-forest)]/40 bg-[var(--accent-forest)]/10 text-[var(--accent-forest)]"
                          : "border-[var(--accent-amber)]/40 bg-[var(--paper-card)] text-[var(--ink-soft)]"
                      }`}
                    >
                      {svc.ok ? (
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <AlertTriangle
                          className="h-3 w-3 text-[var(--accent-amber)]"
                          aria-hidden="true"
                        />
                      )}
                      {svc.key}: {svc.ok ? "connected" : "offline"}
                    </span>
                  ))}
                </div>
                {(healthChecks.postgres?.error || healthChecks.storage?.error) && (
                  <p className="font-mono-tech text-[11px] text-[var(--ink-soft)]">
                    {[
                      healthChecks.postgres?.error
                        ? `postgres: ${healthChecks.postgres.error}`
                        : null,
                      healthChecks.storage?.error
                        ? `storage: ${healthChecks.storage.error}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {banners.length > 0 && (
          <div
            role="alert"
            className="rounded-xs border border-[var(--accent-vermilion)]/50 bg-[var(--accent-vermilion)]/8 p-3.5 text-xs text-[var(--accent-vermilion)] sm:text-sm"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1">
                {banners.map((msg, i) => (
                  <p key={i} className="flex items-center gap-2 font-medium">
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{msg}</span>
                  </p>
                ))}
              </div>
              <button
                type="button"
                aria-label="Dismiss notifications"
                onClick={() => setBanners([])}
                className="rounded-xs p-1 hover:bg-[var(--accent-vermilion)]/15"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        <DropZone
          currentFileCount={items.length}
          disabled={!isOnline}
          onFilesAccepted={handleFilesAccepted}
          onValidationErrors={(errs) =>
            setBanners((prev) => [...errs, ...prev].slice(0, 6))
          }
        />

        {items.length > 0 && (
          <div className="ink-card flex flex-wrap items-center justify-between gap-3 rounded-xs px-4 py-3">
            <div className="font-mono-tech text-xs text-[var(--ink-soft)]">
              batch:{" "}
              <strong className="text-[var(--ink)]">
                {items.length} / {MAX_BATCH_FILES}
              </strong>{" "}
              files → .md
              {doneCount > 0 ? ` · ${doneCount} done` : ""}
              {failedItems.length > 0 ? ` · ${failedItems.length} failed` : ""}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {readyToConvert.length > 0 && (
                  <button
                  type="button"
                  disabled={isSubmittingBatch || !isOnline}
                  onClick={() => void enqueueItems(readyToConvert)}
                  className="ink-btn-primary inline-flex items-center gap-1.5 rounded-xs px-3.5 py-1.5 text-xs font-medium tracking-tight disabled:opacity-50"
                >
                  {isSubmittingBatch ? (
                    <LoaderGooeyBlobs
                      size={5}
                      duration={1.2}
                      color="var(--paper)"
                      aria-label="Queuing batch"
                    />
                  ) : (
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {isSubmittingBatch
                    ? `Queuing (${readyToConvert.length})...`
                    : `Convert All to .md (${readyToConvert.length})`}
                </button>
              )}

              {failedItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    for (const fi of failedItems) {
                      void handleRetrySingle(fi.localId);
                    }
                  }}
                  className="ink-btn-secondary inline-flex items-center gap-1.5 rounded-xs px-3.5 py-1.5 text-xs font-medium"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Retry Failed ({failedItems.length})
                </button>
              )}

              {doneCount > 0 && batchId && (
                <a
                  href={`/api/batches/${encodeURIComponent(batchId)}/zip`}
                  className="inline-flex items-center gap-1.5 rounded-xs border border-[var(--accent-forest)] bg-[var(--accent-forest)] px-3.5 py-1.5 text-xs font-medium text-white transition hover:opacity-90"
                >
                  <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                  Download All as ZIP ({doneCount})
                </a>
              )}
            </div>
          </div>
        )}

        <section aria-live="polite" aria-atomic="false" className="space-y-3">
          {items.length > 0 && (
            <ul className="space-y-2.5">
              {items.map((item) => (
                <FileCard
                  key={item.localId}
                  item={item}
                  onToggleOcr={(id, enabled) =>
                    setItems((prev) =>
                      prev.map((it) =>
                        it.localId === id ? { ...it, ocrEnabled: enabled } : it,
                      ),
                    )
                  }
                  onChangeOcrLanguage={(id, lang) =>
                    setItems((prev) =>
                      prev.map((it) =>
                        it.localId === id ? { ...it, ocrLanguage: lang } : it,
                      ),
                    )
                  }
                  onConvert={handleConvertSingle}
                  onRetry={(id) => void handleRetrySingle(id)}
                  onRemove={(id) => void handleRemove(id)}
                  onDownload={handleDownload}
                />
              ))}
            </ul>
          )}
        </section>
            </motion.div>
          </div>

          <motion.footer
            initial={false}
            animate={showBootScreen ? { opacity: 0 } : { opacity: 1 }}
            transition={{ duration: 0.45, delay: showBootScreen ? 0 : 0.22 }}
            className="relative z-10 mt-auto pt-6 pb-2 text-center"
          >
            <p className="mx-auto max-w-xl text-[11px] leading-relaxed text-[var(--ink-soft)]">
              Reading, extracting, simplifying — turning documents, spreadsheets,
              slide decks, e-books, and scanned pages into clean Markdown while
              leaving zero file contents behind in the database.
            </p>
          </motion.footer>
        </main>
      </div>
    </LayoutGroup>
  );
}
