"use client";

import React from "react";

/**
 * Restrained specimen header anchored by an overscaled wet-ink `,md` blotch:
 * heavy ink bleeds, pooling lowercase terminals, mottled carbon grain, and
 * soft-edged corner stains soaking into uncoated paper stock.
 */
export function BlotchWordmark() {
  return (
    <section
      aria-label=",md OCR Markdown Specimen"
      className="animate-ink-settle relative pt-4 pb-2"
    >
      {/* Ambient soft-edged ink stains soaking softly into paper stock */}
      <svg
        aria-hidden="true"
        viewBox="0 0 960 320"
        className="pointer-events-none absolute -inset-x-6 -top-4 h-[calc(100%+2rem)] w-[calc(100%+3rem)]"
        preserveAspectRatio="xMidYMid slice"
      >
        <g filter="url(#md-blotch-stain)">
          <circle cx="110" cy="70" r="52" fill="var(--ink-stain)" />
          <ellipse cx="835" cy="245" rx="78" ry="42" fill="var(--ink-stain)" />
          <circle cx="495" cy="48" r="24" fill="var(--ink-stain)" />
        </g>
      </svg>

      {/* Quiet centered masthead matching physical type specimen sheets */}
      <header className="relative z-10 text-center">
        <h1 className="text-xl font-bold tracking-[-0.03em] sm:text-2xl">
          ,md
        </h1>
        <p className="mt-0.5 text-xs tracking-tight text-[var(--ink-soft)] sm:text-[13px]">
          (ocr markdown laboratory)
        </p>
      </header>

      {/* Asymmetric two-column specimen band flanking heavy pooling ,md ink mark */}
      <div className="relative z-10 mt-6 grid grid-cols-1 items-center gap-6 md:grid-cols-[1fr_minmax(240px,360px)_1fr] md:gap-8">
        {/* Left specimen column */}
        <div className="space-y-4 text-left">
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
        </div>

        {/* Signature pooling wet-ink ,md printing-mishap mark */}
        <div className="relative flex items-center justify-center py-1">
          <svg
            viewBox="0 0 420 190"
            role="img"
            aria-label=",md wet ink mark"
            className="h-auto w-full max-w-[330px] overflow-visible select-none"
          >
            <g filter="url(#md-wet-ink-pool)">
              {/* Heavy wet-ink ",md" glyph with rounded pooling terminals */}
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
              <circle cx="324" cy="145" r="10" fill="url(#md-ink-halftone)" />
            </g>
          </svg>
        </div>

        {/* Right specimen column */}
        <div className="space-y-4 text-left md:text-right">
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
        </div>
      </div>
    </section>
  );
}
