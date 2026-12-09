"use client";

import * as React from "react";
import { motion, type HTMLMotionProps } from "motion/react";
import { cn } from "@/lib/utils";

export interface LoaderGooeyBlobsProps extends Omit<
  HTMLMotionProps<"div">,
  "children"
> {
  size?: number;
  color?: string;
  duration?: number;
}

/**
 * Three-dot gooey ink loader with instance-scoped SVG filter IDs so
 * multiple loaders can mount simultaneously across Safari and Chrome.
 */
export function LoaderGooeyBlobs({
  className,
  size = 20,
  color = "currentColor",
  duration = 1.5,
  ...props
}: LoaderGooeyBlobsProps) {
  const reactId = React.useId();
  const filterId = `gooey-${reactId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const stdDeviation = Math.max(0.9, Number((size * 0.15).toFixed(2)));
  const travelX = Number((size * 0.75).toFixed(2));
  const gapPx = Math.max(2, Math.round(size * 0.2));

  return (
    <motion.div
      role="status"
      aria-label="Loading"
      {...props}
      className={cn("relative inline-flex items-center justify-center", className)}
    >
      <svg
        aria-hidden="true"
        width="0"
        height="0"
        className="pointer-events-none absolute h-0 w-0 overflow-hidden"
      >
        <defs>
          <filter
            id={filterId}
            x="-45%"
            y="-45%"
            width="190%"
            height="190%"
            colorInterpolationFilters="sRGB"
          >
            <feGaussianBlur
              in="SourceGraphic"
              stdDeviation={stdDeviation}
              result="blur"
            />
            <feColorMatrix
              in="blur"
              mode="matrix"
              values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -7"
              result="gooey"
            />
            <feBlend in="SourceGraphic" in2="gooey" />
          </filter>
        </defs>
      </svg>
      <div
        style={{
          filter: `url(#${filterId})`,
          gap: `${gapPx}px`,
          paddingInline: `${travelX}px`,
          paddingBlock: `${Math.ceil(size * 0.15)}px`,
        }}
        className="flex items-center"
      >
        {[0, 1, 2].map((index) => (
          <motion.div
            key={index}
            className="rounded-full"
            style={{
              width: size,
              height: size,
              backgroundColor: color,
            }}
            animate={{
              x: [0, travelX, 0, -travelX, 0],
              scale: [1, 1.2, 1, 1.2, 1],
            }}
            transition={{
              duration,
              ease: "easeInOut",
              repeat: Infinity,
              delay: index * 0.2,
            }}
          />
        ))}
      </div>
    </motion.div>
  );
}

export default LoaderGooeyBlobs;
