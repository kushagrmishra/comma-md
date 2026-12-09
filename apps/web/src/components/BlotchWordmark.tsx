"use client";

import React from "react";
import { motion } from "motion/react";

interface BlotchWordmarkProps {
  readonly isIntroActive?: boolean;
}

/**
 * Restrained specimen header anchored by an overscaled wet-ink `,md` blotch:
 * heavy ink bleeds, pooling lowercase terminals, mottled carbon grain, and
 * soft-edged corner stains soaking into uncoated paper stock.
 *
 * NOTE: Outer containers intentionally avoid `transform` / `z-index` so the
 * center `,md` mark (`z-30`, `layoutId="comma-md-hero-mark"`) glides cleanly
 * above the `z-20` intro rag-paper veil while flanking copy reveals beneath it.
 */
export function BlotchWordmark({ isIntroActive = false }: BlotchWordmarkProps) {
  return (
    <section
      aria-label=",md OCR Markdown Specimen"
      className="relative pt-2 pb-1 lg:pt-3 lg:pb-2"
    >
      {/* Ambient soft-edged ink stains soaking softly into paper stock */}
      <motion.svg
        aria-hidden="true"
        viewBox="0 0 960 320"
        initial={false}
        animate={{ opacity: isIntroActive ? 0 : 0.55 }}
        transition={{ duration: 0.6, delay: isIntroActive ? 0 : 0.14 }}
        className="pointer-events-none absolute -inset-x-6 -top-4 z-10 h-[calc(100%+2rem)] w-[calc(100%+3rem)]"
        preserveAspectRatio="xMidYMid slice"
      >
        <g filter="url(#md-blotch-stain)">
          <circle cx="56" cy="52" r="44" fill="var(--ink-stain)" />
          <ellipse cx="860" cy="252" rx="76" ry="38" fill="var(--ink-stain)" />
          <circle cx="495" cy="46" r="20" fill="var(--ink-stain)" />
        </g>
      </motion.svg>

      {/* Quiet centered masthead matching physical type specimen sheets */}
      <motion.header
        initial={false}
        animate={
          isIntroActive ? { opacity: 0, y: 8 } : { opacity: 1, y: 0 }
        }
        transition={{
          duration: 0.44,
          delay: isIntroActive ? 0 : 0.08,
          ease: [0.22, 1, 0.36, 1],
        }}
        className="relative z-10 text-center"
      >
        <h1 className="text-xl font-bold tracking-[-0.03em] sm:text-2xl">
          ,md
        </h1>
        <p className="mt-0.5 text-xs tracking-tight text-[var(--ink-soft)] sm:text-[13px]">
          (ocr markdown laboratory)
        </p>
      </motion.header>

      {/* Asymmetric two-column specimen band flanking heavy pooling ,md ink mark */}
      <div className="mt-5 grid grid-cols-1 items-center gap-6 md:grid-cols-[minmax(200px,1fr)_minmax(260px,360px)_minmax(200px,1fr)] md:gap-8 lg:mt-6 lg:grid-cols-[minmax(230px,1fr)_minmax(320px,420px)_minmax(230px,1fr)] lg:gap-12">
        {/* Left specimen column */}
        <motion.div
          initial={false}
          animate={
            isIntroActive ? { opacity: 0, x: -14 } : { opacity: 1, x: 0 }
          }
          transition={{
            duration: 0.5,
            delay: isIntroActive ? 0 : 0.12,
            ease: [0.22, 1, 0.36, 1],
          }}
          className="relative z-10 max-w-[270px] space-y-4 text-left md:justify-self-start"
        >
          <div>
            <p className="text-lg leading-tight font-medium tracking-[-0.02em]">
              searchable
            </p>
            <p className="font-mono-tech text-[11px] text-[var(--ink-soft)]">
              [ˌoʊ.siː.ˈɑːr]
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[var(--ink-soft)]">
              Auto-deskewed Tesseract OCR across 15 scripts for scanned PDFs.
            </p>
          </div>

          <div>
            <p className="text-lg leading-tight font-medium tracking-[-0.02em]">
              structured
            </p>
            <p className="font-mono-tech text-[11px] text-[var(--ink-soft)]">
              [ˈmɑːrkdaʊn]
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[var(--ink-soft)]">
              Converts working docs, sheets, decks, and e-books into pure GFM .md.
            </p>
          </div>
        </motion.div>

        {/* Signature pooling wet-ink ,md mark — receives shared layoutId from PressLoadingScreen */}
        <div className="relative z-30 flex items-center justify-center py-1">
          {!isIntroActive ? (
            <motion.div
              layoutId="comma-md-hero-mark"
              transition={{
                type: "spring",
                stiffness: 135,
                damping: 21,
                mass: 0.9,
              }}
              className="w-full max-w-[290px] sm:max-w-[330px] lg:max-w-[370px]"
            >
              <svg
                viewBox="0 0 420 190"
                role="img"
                aria-label=",md wet ink mark"
                className="h-auto w-full overflow-visible select-none"
              >
                <g filter="url(#md-wet-ink-pool)">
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

                  {/* Soft pooling ink drips integrated along the d ascender cap and feet */}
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
                  <circle
                    cx="324"
                    cy="145"
                    r="10"
                    fill="url(#md-ink-halftone)"
                  />
                </g>
              </svg>
            </motion.div>
          ) : (
            <div
              aria-hidden="true"
              className="aspect-[420/190] w-full max-w-[290px] sm:max-w-[330px] lg:max-w-[370px]"
            />
          )}
        </div>

        {/* Right specimen column */}
        <motion.div
          initial={false}
          animate={
            isIntroActive ? { opacity: 0, x: 14 } : { opacity: 1, x: 0 }
          }
          transition={{
            duration: 0.5,
            delay: isIntroActive ? 0 : 0.12,
            ease: [0.22, 1, 0.36, 1],
          }}
          className="relative z-10 max-w-[270px] space-y-4 text-left md:justify-self-end md:text-right"
        >
          <div>
            <p className="text-lg leading-tight font-medium tracking-[-0.02em]">
              ephemeral
            </p>
            <p className="font-mono-tech text-[11px] text-[var(--ink-soft)]">
              [24h · 0 db files]
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[var(--ink-soft)]">
              Chunked up to 500 MB via S3/R2; Neon tracks status metadata only.
            </p>
          </div>

          <div>
            <p className="text-lg leading-tight font-medium tracking-[-0.02em]">
              filtered
            </p>
            <p className="font-mono-tech text-[11px] text-[var(--ink-soft)]">
              [no photos/video]
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[var(--ink-soft)]">
              Magic-byte verified for 14 working formats; media files blocked.
            </p>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
