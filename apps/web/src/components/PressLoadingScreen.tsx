"use client";

import React from "react";
import { motion } from "motion/react";
import { BlotchDefs } from "./BlotchDefs";
import { LoaderGooeyBlobs } from "./ui/loaders-gooey-blobs";

interface PressLoadingScreenProps {
  readonly label?: string;
  readonly overlay?: boolean;
}

/**
 * Full-viewport editorial loading press screen matching `,md`'s uncoated rag-paper,
 * hairline border, letterpress crop marks, and wet-ink gooey animation.
 */
export function PressLoadingScreen({
  label = "warming ocr markdown press...",
  overlay = false,
}: PressLoadingScreenProps) {
  return (
    <motion.div
      role="status"
      aria-live="polite"
      aria-busy="true"
      initial={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      className={
        overlay
          ? "fixed inset-0 z-50 flex min-h-dvh flex-col bg-[var(--paper)] text-[var(--ink)]"
          : "relative flex min-h-dvh flex-col bg-[var(--paper)] text-[var(--ink)]"
      }
    >
      {!overlay && <BlotchDefs />}

      <div
        aria-hidden="true"
        className="paper-grain-overlay pointer-events-none fixed inset-0 z-0"
      />

      <header className="relative z-10 border-b border-[var(--ink-line)] bg-[var(--paper)]/90 backdrop-blur-xs">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between px-4 py-2.5 sm:px-8 lg:px-10">
          <div className="font-mono-tech flex items-center gap-2 text-[11px] text-[var(--ink-soft)]">
            <span className="font-semibold text-[var(--ink)]">,md</span>
            <span>·</span>
            <span>no. 01</span>
          </div>

          <span className="font-mono-tech text-[11px] text-[var(--ink-soft)]">
            initializing press...
          </span>
        </div>
      </header>

      <div className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 items-center justify-center px-4 py-8 sm:px-8 lg:px-10">
        <div className="ink-card relative flex w-full max-w-md flex-col items-center overflow-hidden rounded-xs px-8 py-12 text-center">
          {/* Letterpress corner crop marks matching DropZone */}
          <span
            aria-hidden="true"
            className="font-mono-tech pointer-events-none absolute top-2.5 left-3 text-[11px] text-[var(--ink-soft)]/70"
          >
            +
          </span>
          <span
            aria-hidden="true"
            className="font-mono-tech pointer-events-none absolute top-2.5 right-3 text-[11px] text-[var(--ink-soft)]/70"
          >
            +
          </span>
          <span
            aria-hidden="true"
            className="font-mono-tech pointer-events-none absolute bottom-2.5 left-3 text-[11px] text-[var(--ink-soft)]/70"
          >
            +
          </span>
          <span
            aria-hidden="true"
            className="font-mono-tech pointer-events-none absolute right-3 bottom-2.5 text-[11px] text-[var(--ink-soft)]/70"
          >
            +
          </span>

          {/* Soft ambient corner ink blotch */}
          <svg
            aria-hidden="true"
            viewBox="0 0 200 120"
            className="pointer-events-none absolute -right-10 -bottom-8 h-32 w-48 opacity-65"
          >
            <g filter="url(#md-blotch-stain)">
              <ellipse cx="140" cy="84" rx="48" ry="26" fill="var(--ink-stain)" />
            </g>
          </svg>

          <p className="relative z-10 text-xl font-bold tracking-[-0.03em] sm:text-2xl">
            ,md
          </p>
          <p className="relative z-10 mt-0.5 text-xs tracking-tight text-[var(--ink-soft)]">
            (ocr markdown laboratory)
          </p>

          <div className="relative z-10 my-7 flex min-h-14 items-center justify-center text-[var(--ink)]">
            <LoaderGooeyBlobs size={20} color="var(--ink)" duration={1.5} />
          </div>

          <p className="font-mono-tech relative z-10 text-xs text-[var(--ink)]">
            {label}
          </p>
          <p className="font-mono-tech relative z-10 mt-2 text-[11px] text-[var(--ink-soft)]">
            0 db files · 24h ephemeral · up to 500 mb
          </p>
        </div>
      </div>
    </motion.div>
  );
}
