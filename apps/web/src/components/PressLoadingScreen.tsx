"use client";

import React, { useEffect, useId, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { BlotchDefs } from "./BlotchDefs";

type MorphPhase = "dance" | "morph" | "settle";

interface PressLoadingScreenProps {
  readonly label?: string;
  /**
   * "intro" runs the choreographed liquid-blobs -> `,md` glyph transformation
   * and fires `onComplete` so the formed wordmark can glide into the workspace.
   * "indeterminate" loops the liquid ink dance continuously (e.g. route suspense).
   */
  readonly mode?: "intro" | "indeterminate";
  readonly overlay?: boolean;
  readonly onComplete?: () => void;
}

interface InkDropletSpec {
  readonly id: string;
  readonly r: number;
  readonly danceX: number[];
  readonly danceY: number[];
  readonly danceScale: number[];
  readonly morphX: number;
  readonly morphY: number;
  readonly morphScale: number;
}

/**
 * Six anatomical wet-ink droplets mapped in `viewBox="0 0 420 190"` so they
 * braid like ferrofluid in Phase 1 and snap directly into `,`, `m`, and `d`
 * (including the comma tail and top `d` ascender drip) in Phase 2.
 */
const INK_DROPLETS: readonly InkDropletSpec[] = [
  {
    // Comma bowl
    id: "comma-bowl",
    r: 20,
    danceX: [168, 246, 152, 224, 168],
    danceY: [112, 86, 102, 124, 112],
    danceScale: [0.95, 1.15, 0.9, 1.1, 0.95],
    morphX: 96,
    morphY: 134,
    morphScale: 0.48,
  },
  {
    // Comma tail micro-droplet
    id: "comma-tail",
    r: 13,
    danceX: [252, 162, 266, 184, 252],
    danceY: [80, 126, 110, 78, 80],
    danceScale: [0.85, 1.25, 0.9, 1.15, 0.85],
    morphX: 88,
    morphY: 158,
    morphScale: 0.44,
  },
  {
    // `m` left arch
    id: "m-left",
    r: 25,
    danceX: [154, 226, 268, 194, 154],
    danceY: [98, 118, 96, 84, 98],
    danceScale: [1.05, 1.22, 0.94, 1.14, 1.05],
    morphX: 148,
    morphY: 108,
    morphScale: 0.5,
  },
  {
    // `m` right arch
    id: "m-right",
    r: 25,
    danceX: [212, 158, 214, 266, 212],
    danceY: [88, 108, 124, 104, 88],
    danceScale: [1.12, 0.92, 1.24, 0.96, 1.12],
    morphX: 214,
    morphY: 108,
    morphScale: 0.5,
  },
  {
    // `d` bowl
    id: "d-bowl",
    r: 26,
    danceX: [268, 198, 154, 232, 268],
    danceY: [104, 86, 114, 120, 104],
    danceScale: [1, 1.2, 1.04, 0.92, 1],
    morphX: 284,
    morphY: 108,
    morphScale: 0.52,
  },
  {
    // `d` ascender ink drip
    id: "d-drip",
    r: 15,
    danceX: [188, 262, 178, 244, 188],
    danceY: [76, 122, 126, 78, 76],
    danceScale: [1.1, 0.85, 1.22, 0.95, 1.1],
    morphX: 322,
    morphY: 42,
    morphScale: 0.56,
  },
];

const PHASE_CAPTIONS: Record<MorphPhase, string> = {
  dance: "pooling carbon ink...",
  morph: "forming ,md specimen...",
  settle: "ocr markdown press ready",
};

export function PressLoadingScreen({
  label,
  mode = "indeterminate",
  overlay = false,
  onComplete,
}: PressLoadingScreenProps) {
  const rawId = useId();
  const gooFilterId = `md-intro-goo-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [phase, setPhase] = useState<MorphPhase>("dance");

  useEffect(() => {
    if (mode !== "intro") return;

    const reducedMotion = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    if (reducedMotion) {
      setPhase("settle");
      const quickTimer = window.setTimeout(() => {
        onComplete?.();
      }, 220);
      return () => window.clearTimeout(quickTimer);
    }

    const morphTimer = window.setTimeout(() => setPhase("morph"), 800);
    const settleTimer = window.setTimeout(() => setPhase("settle"), 1260);
    const doneTimer = window.setTimeout(() => {
      onComplete?.();
    }, 1540);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onComplete?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.clearTimeout(morphTimer);
      window.clearTimeout(settleTimer);
      window.clearTimeout(doneTimer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [mode, onComplete]);

  const isMorphed = phase === "morph" || phase === "settle";
  const isSettled = phase === "settle";
  const activeCaption =
    mode === "indeterminate" ? (label ?? PHASE_CAPTIONS.dance) : PHASE_CAPTIONS[phase];

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className={
        overlay
          ? "pointer-events-none fixed inset-0 z-30 flex min-h-dvh flex-col items-center justify-center px-6"
          : "relative flex min-h-dvh flex-col items-center justify-center bg-[var(--paper)] px-6 text-[var(--ink)]"
      }
    >
      {!overlay && (
        <>
          <BlotchDefs />
          <div
            aria-hidden="true"
            className="paper-grain-overlay pointer-events-none fixed inset-0 z-0"
          />
        </>
      )}

      {/* Subtle full-sheet letterpress corner registration marks */}
      <motion.div
        aria-hidden="true"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.25 }}
        className="font-mono-tech pointer-events-none fixed inset-x-6 top-16 bottom-6 mx-auto max-w-6xl text-[11px] text-[var(--ink-soft)]/55 sm:inset-x-10"
      >
        <span className="absolute top-0 left-0">+</span>
        <span className="absolute top-0 right-0">+</span>
        <span className="absolute bottom-0 left-0">+</span>
        <span className="absolute right-0 bottom-0">+</span>
      </motion.div>

      {/* Shared-element hero stage that morphs liquid droplets -> `,md` and glides into BlotchWordmark */}
      <div className="relative flex w-full max-w-xl flex-col items-center">
        <motion.div
          layoutId={overlay ? "comma-md-hero-mark" : undefined}
          transition={{
            type: "spring",
            stiffness: 135,
            damping: 21,
            mass: 0.9,
          }}
          className="relative flex w-full max-w-[290px] items-center justify-center sm:max-w-[330px] lg:max-w-[370px]"
        >
          <svg
            viewBox="0 0 420 190"
            role="img"
            aria-label=",md liquid ink transformation"
            className="h-auto w-full overflow-visible select-none"
          >
            <defs>
              <filter
                id={gooFilterId}
                x="-28%"
                y="-28%"
                width="156%"
                height="156%"
                colorInterpolationFilters="sRGB"
              >
                <feGaussianBlur
                  in="SourceGraphic"
                  stdDeviation="5.4"
                  result="blur"
                />
                <feColorMatrix
                  in="blur"
                  mode="matrix"
                  values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -10"
                  result="gooCore"
                />
                <feGaussianBlur
                  in="gooCore"
                  stdDeviation="5.5"
                  result="haloBlur"
                />
                <feComponentTransfer in="haloBlur" result="softHalo">
                  <feFuncA type="linear" slope="0.18" />
                </feComponentTransfer>
                <feMerge>
                  <feMergeNode in="softHalo" />
                  <feMergeNode in="gooCore" />
                </feMerge>
              </filter>
            </defs>

            {/* Layer 1: Liquid metaball field where the 6 blobs fuse directly into `,md` */}
            <motion.g
              filter={`url(#${gooFilterId})`}
              animate={{ opacity: isSettled ? 0 : 1 }}
              transition={{
                duration: 0.16,
                delay: isSettled ? 0.11 : 0,
                ease: "easeOut",
              }}
            >
              {INK_DROPLETS.map((drop, index) => (
                <motion.g
                  key={drop.id}
                  initial={{
                    x: drop.danceX[0],
                    y: drop.danceY[0],
                    scale: drop.danceScale[0],
                  }}
                  animate={
                    isMorphed
                      ? {
                          x: drop.morphX,
                          y: drop.morphY,
                          scale: drop.morphScale,
                        }
                      : {
                          x: drop.danceX,
                          y: drop.danceY,
                          scale: drop.danceScale,
                        }
                  }
                  transition={
                    isMorphed
                      ? {
                          type: "spring",
                          stiffness: 175,
                          damping: 18,
                          mass: 0.82,
                          delay: index * 0.018,
                        }
                      : {
                          duration: 1.55,
                          ease: "easeInOut",
                          repeat: Infinity,
                        }
                  }
                >
                  <circle cx="0" cy="0" r={drop.r} fill="var(--ink)" />
                </motion.g>
              ))}

              {/* Emerging `,md` glyph inside the SAME gooey threshold filter so blobs bridge into strokes */}
              <motion.g
                initial={{ opacity: 0, scale: 0.86 }}
                animate={
                  isMorphed
                    ? { opacity: 1, scale: 1 }
                    : { opacity: 0, scale: 0.86 }
                }
                transition={{
                  duration: 0.42,
                  delay: isMorphed ? 0.09 : 0,
                  ease: [0.22, 1, 0.36, 1],
                }}
              >
                <text
                  x="212"
                  y="142"
                  textAnchor="middle"
                  fill="var(--ink)"
                  stroke="var(--ink)"
                  strokeWidth="5"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  style={{
                    fontFamily: "var(--font-sans)",
                    fontSize: "152px",
                    letterSpacing: "-0.08em",
                    fontWeight: 700,
                  }}
                >
                  ,md
                </text>
                <ellipse cx="322" cy="42" rx="13" ry="11" fill="var(--ink)" />
                <ellipse cx="248" cy="146" rx="24" ry="7" fill="var(--ink)" />
                <circle cx="324" cy="145" r="10" fill="var(--ink)" />
              </motion.g>
            </motion.g>

            {/* Layer 2: Exact rag-paper halftone wet-ink mark locking in right before glide */}
            <motion.g
              filter="url(#md-wet-ink-pool)"
              initial={{ opacity: 0 }}
              animate={{ opacity: isSettled ? 1 : 0 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
            >
              <text
                x="212"
                y="142"
                textAnchor="middle"
                fill="url(#md-ink-halftone)"
                stroke="var(--ink)"
                strokeOpacity="0.84"
                strokeWidth="5"
                strokeLinejoin="round"
                strokeLinecap="round"
                style={{
                  fontFamily: "var(--font-sans)",
                  fontSize: "152px",
                  letterSpacing: "-0.08em",
                  fontWeight: 700,
                }}
              >
                ,md
              </text>
              <ellipse
                cx="322"
                cy="42"
                rx="13"
                ry="11"
                fill="url(#md-ink-halftone)"
              />
              <ellipse
                cx="248"
                cy="146"
                rx="24"
                ry="7"
                fill="url(#md-ink-halftone)"
              />
              <circle cx="324" cy="145" r="10" fill="url(#md-ink-halftone)" />
            </motion.g>
          </svg>
        </motion.div>

        {/* Kinetic editorial press status ticker + hairline ink filament */}
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.22 }}
          className="mt-5 flex flex-col items-center gap-2.5"
        >
          <div className="h-[1px] w-36 overflow-hidden bg-[var(--ink-line)]">
            <motion.div
              className="h-full bg-[var(--ink)]"
              initial={{ width: "12%" }}
              animate={{
                width:
                  mode === "indeterminate"
                    ? ["15%", "85%", "15%"]
                    : phase === "dance"
                      ? "46%"
                      : phase === "morph"
                        ? "86%"
                        : "100%",
              }}
              transition={
                mode === "indeterminate"
                  ? { duration: 1.6, ease: "easeInOut", repeat: Infinity }
                  : { duration: 0.42, ease: [0.22, 1, 0.36, 1] }
              }
            />
          </div>

          <div className="relative flex h-5 items-center justify-center overflow-hidden">
            <AnimatePresence mode="wait">
              <motion.p
                key={activeCaption}
                initial={{ opacity: 0, y: 7 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -7 }}
                transition={{ duration: 0.18, ease: "easeOut" }}
                className="font-mono-tech text-[11px] tracking-tight text-[var(--ink-soft)]"
              >
                {activeCaption}
              </motion.p>
            </AnimatePresence>
          </div>
        </motion.div>
      </div>
    </div>
  );
}
