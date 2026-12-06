"use client";

import React from "react";

/**
 * Shared SVG filter definitions for heavy wet-ink paper bleeds, pooling
 * letterforms, soft-edged stains, and mottled charcoal fiber texture.
 */
export function BlotchDefs() {
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none fixed h-0 w-0 overflow-hidden"
    >
      <defs>
        {/* Heavy wet-ink bleed + pooling ligatures + soft capillary edge halo */}
        <filter
          id="ck-wet-ink-pool"
          x="-22%"
          y="-22%"
          width="144%"
          height="144%"
          colorInterpolationFilters="sRGB"
        >
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.022 0.03"
            numOctaves={4}
            seed={11}
            result="paperNoise"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="paperNoise"
            scale="10"
            xChannelSelector="R"
            yChannelSelector="G"
            result="warpedInk"
          />
          <feGaussianBlur
            in="warpedInk"
            stdDeviation="3"
            result="softened"
          />
          <feColorMatrix
            in="softened"
            type="matrix"
            values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -9"
            result="pooledCore"
          />
          <feGaussianBlur
            in="pooledCore"
            stdDeviation="6.5"
            result="haloBlur"
          />
          <feComponentTransfer in="haloBlur" result="softHalo">
            <feFuncA type="linear" slope="0.22" />
          </feComponentTransfer>
          <feMerge>
            <feMergeNode in="softHalo" />
            <feMergeNode in="pooledCore" />
          </feMerge>
        </filter>

        {/* Lighter ink bleed for smaller UI ink puddles & badges */}
        <filter
          id="ck-ink-bleed"
          x="-18%"
          y="-18%"
          width="136%"
          height="136%"
        >
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.04 0.05"
            numOctaves={3}
            seed={14}
            result="grain"
          />
          <feGaussianBlur in="SourceGraphic" stdDeviation="1.3" result="blur" />
          <feColorMatrix
            in="blur"
            type="matrix"
            values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -7"
            result="pooled"
          />
          <feDisplacementMap
            in="pooled"
            in2="grain"
            scale="2.8"
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>

        {/* Soft-edged ambient stains soaking deeply into paper */}
        <filter
          id="ck-blotch-stain"
          x="-30%"
          y="-30%"
          width="160%"
          height="160%"
        >
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.02"
            numOctaves={4}
            seed={7}
            result="noise"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="noise"
            scale="24"
            xChannelSelector="R"
            yChannelSelector="G"
            result="warped"
          />
          <feGaussianBlur in="warped" stdDeviation="6.5" />
        </filter>

        {/* Mottled carbon-paper grain fill (works reliably across Safari & Chrome) */}
        <pattern
          id="ck-ink-halftone"
          width="14"
          height="14"
          patternUnits="userSpaceOnUse"
        >
          <rect width="14" height="14" fill="var(--ink)" opacity="0.88" />
          <circle cx="3" cy="4" r="1.1" fill="var(--paper)" opacity="0.16" />
          <circle cx="9" cy="2" r="0.7" fill="var(--paper)" opacity="0.12" />
          <circle cx="11" cy="9" r="1.25" fill="var(--paper)" opacity="0.18" />
          <circle cx="5" cy="11" r="0.85" fill="var(--paper)" opacity="0.13" />
          <circle cx="13" cy="13" r="0.6" fill="var(--ink)" opacity="0.95" />
        </pattern>
      </defs>
    </svg>
  );
}
