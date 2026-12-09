"use client";

import React, { useCallback, useId, useRef, useState } from "react";
import { FolderOpen, UploadCloud } from "lucide-react";
import { LoaderGooeyBlobs } from "./ui/loaders-gooey-blobs";
import {
  FORMAT_METADATA,
  MAX_BATCH_FILES,
  MAX_FILE_SIZE_BYTES,
  isDisallowedMediaExtension,
  mapExtensionToFormat,
} from "@comma-md/shared";
import { formatBytes } from "@/lib/format-bytes";

interface DropZoneProps {
  readonly currentFileCount: number;
  readonly disabled?: boolean;
  readonly onFilesAccepted: (files: File[]) => void;
  readonly onValidationErrors: (errors: string[]) => void;
}

interface FileSystemEntryLike {
  readonly isFile: boolean;
  readonly isDirectory: boolean;
  readonly name: string;
  file?: (cb: (f: File) => void, err?: (e: unknown) => void) => void;
  createReader?: () => {
    readEntries: (
      cb: (entries: FileSystemEntryLike[]) => void,
      err?: (e: unknown) => void,
    ) => void;
  };
}

async function readEntryRecursively(
  entry: FileSystemEntryLike,
  out: File[],
): Promise<void> {
  if (entry.isFile && entry.file) {
    const f = await new Promise<File | null>((resolve) => {
      entry.file?.(
        (file) => resolve(file),
        () => resolve(null),
      );
    });
    if (f) out.push(f);
    return;
  }

  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    while (true) {
      const batch = await new Promise<FileSystemEntryLike[]>((resolve) => {
        reader.readEntries(
          (entries) => resolve(entries),
          () => resolve([]),
        );
      });
      if (batch.length === 0) break;
      for (const child of batch) {
        await readEntryRecursively(child, out);
      }
    }
  }
}

async function extractDroppedFiles(dataTransfer: DataTransfer): Promise<File[]> {
  const items = Array.from(dataTransfer.items ?? []);
  const entries = items
    .map((item) => {
      const maybeGetEntry = (
        item as DataTransferItem & {
          webkitGetAsEntry?: () => FileSystemEntryLike | null;
        }
      ).webkitGetAsEntry;
      return maybeGetEntry ? maybeGetEntry.call(item) : null;
    })
    .filter((e): e is FileSystemEntryLike => e !== null);

  if (entries.length > 0) {
    const files: File[] = [];
    for (const entry of entries) {
      await readEntryRecursively(entry, files);
    }
    return files;
  }

  return Array.from(dataTransfer.files ?? []);
}

const ACCEPTED_EXTENSIONS = Object.values(FORMAT_METADATA)
  .flatMap((m) => m.aliases.map((a) => `.${a}`))
  .join(",");

export function DropZone({
  currentFileCount,
  disabled,
  onFilesAccepted,
  onValidationErrors,
}: DropZoneProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [isScanningFolder, setIsScanningFolder] = useState(false);
  const personalInfoNoticeId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const validateAndEmit = useCallback(
    (incoming: File[]) => {
      const errors: string[] = [];
      const accepted: File[] = [];
      const remainingSlots = Math.max(0, MAX_BATCH_FILES - currentFileCount);

      if (remainingSlots === 0 && incoming.length > 0) {
        onValidationErrors([
          `Batch limit reached (${MAX_BATCH_FILES} files max). Remove a file before adding more.`,
        ]);
        return;
      }

      for (const file of incoming) {
        if (file.name === ".DS_Store" || file.name.startsWith("._")) {
          continue;
        }
        if (file.size === 0) {
          errors.push(`"${file.name}" skipped: file is empty (0 B).`);
          continue;
        }
        if (
          file.type.startsWith("image/") ||
          file.type.startsWith("video/") ||
          isDisallowedMediaExtension(file.name)
        ) {
          errors.push(
            `"${file.name}" rejected: photo and video files are not accepted. Upload working document files only.`,
          );
          continue;
        }
        if (file.size > MAX_FILE_SIZE_BYTES) {
          errors.push(
            `"${file.name}" (${formatBytes(file.size)}) exceeds the 500 MB per-file limit.`,
          );
          continue;
        }
        if (file.name.includes(".") && !mapExtensionToFormat(file.name)) {
          errors.push(
            `"${file.name}" skipped: unsupported file extension (convert working documents to .md only).`,
          );
          continue;
        }
        if (accepted.length >= remainingSlots) {
          errors.push(
            `Batch limit of ${MAX_BATCH_FILES} files reached; remaining files were not added.`,
          );
          break;
        }
        accepted.push(file);
      }

      if (errors.length > 0) {
        onValidationErrors(errors);
      }
      if (accepted.length > 0) {
        onFilesAccepted(accepted);
      }
    },
    [currentFileCount, onFilesAccepted, onValidationErrors],
  );

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (disabled) return;

    setIsScanningFolder(true);
    try {
      const files = await extractDroppedFiles(e.dataTransfer);
      validateAndEmit(files);
    } finally {
      setIsScanningFolder(false);
    }
  };

  return (
    <section aria-label="File Upload Dropzone" className="animate-ink-settle">
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-label="Drop working files or folders here, or press Enter to browse files"
        aria-describedby={personalInfoNoticeId}
        onDragEnter={(e) => {
          e.preventDefault();
          if (!disabled) setIsDragging(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setIsDragging(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          if (e.currentTarget === e.target) setIsDragging(false);
        }}
        onDrop={handleDrop}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === " ") && !disabled) {
            e.preventDefault();
            fileInputRef.current?.click();
          }
        }}
        onClick={() => {
          if (!disabled) fileInputRef.current?.click();
        }}
        className={`relative flex flex-col items-center justify-center overflow-hidden rounded-xs border px-6 py-9 text-center transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--paper)] sm:py-10 lg:px-12 lg:py-11 ${
          isDragging
            ? "border-[var(--ink)] bg-[var(--paper-pressed)]"
            : "border-dashed border-[var(--ink-line)] bg-[var(--paper-card)] hover:border-[var(--ink)]/50 hover:bg-[var(--paper-pressed)]/45"
        } ${disabled ? "cursor-not-allowed opacity-55" : "cursor-pointer"}`}
      >
        {/* Minimal letterpress corner crop marks */}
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

        {/* Soft background ink stain soaking right corner */}
        <svg
          aria-hidden="true"
          viewBox="0 0 200 120"
          className="pointer-events-none absolute -right-8 -bottom-6 h-32 w-48 opacity-75"
        >
          <g filter="url(#md-blotch-stain)">
            <ellipse cx="140" cy="84" rx="48" ry="26" fill="var(--ink-stain)" />
          </g>
        </svg>

        {/* Wet-ink puddle upload glyph */}
        <div className="relative mb-4 flex h-14 w-14 items-center justify-center">
          <svg
            aria-hidden="true"
            viewBox="0 0 80 80"
            className={`absolute inset-0 h-full w-full overflow-visible transition-transform duration-300 ${
              isDragging ? "scale-115" : "scale-100"
            }`}
          >
            <g filter="url(#md-ink-bleed)">
              <path
                d="M41 9 C59 8, 72 24, 70 43 C68 62, 53 72, 36 70 C19 69, 9 54, 11 35 C13 18, 25 10, 41 9 Z"
                fill="url(#md-ink-halftone)"
              />
            </g>
          </svg>
          {isScanningFolder ? (
            <LoaderGooeyBlobs
              size={7}
              duration={1.2}
              color="var(--paper)"
              aria-label="Reading folder"
              className="relative z-10"
            />
          ) : (
            <UploadCloud
              className="relative z-10 h-5 w-5 text-[var(--paper)]"
              aria-hidden="true"
            />
          )}
        </div>

        <h2 className="text-lg font-semibold tracking-[-0.02em] sm:text-xl">
          {isScanningFolder
            ? "reading folder..."
            : isDragging
              ? "release to convert → .md"
              : "drop working files or folders → .md"}
        </h2>

        <p className="mt-1.5 max-w-xl text-xs leading-relaxed text-[var(--ink-soft)] sm:text-[13px]">
          pdf (with ocr) · docx · doc · xlsx · xls · pptx · ppt · odt · rtf ·
          html · txt · csv · epub · rst
        </p>

        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            disabled={disabled}
            aria-describedby={personalInfoNoticeId}
            onClick={(e) => {
              e.stopPropagation();
              fileInputRef.current?.click();
            }}
            className="ink-btn-primary inline-flex items-center gap-2 rounded-xs px-4 py-2 text-xs font-medium tracking-tight disabled:opacity-50"
          >
            <UploadCloud className="h-3.5 w-3.5" aria-hidden="true" />
            Select Files
          </button>

          <button
            type="button"
            disabled={disabled}
            aria-describedby={personalInfoNoticeId}
            onClick={(e) => {
              e.stopPropagation();
              folderInputRef.current?.click();
            }}
            className="ink-btn-secondary inline-flex items-center gap-2 rounded-xs px-4 py-2 text-xs font-medium tracking-tight disabled:opacity-50"
          >
            <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
            Select Folder
          </button>
        </div>

        <p className="font-mono-tech mt-4 text-[11px] text-[var(--ink-soft)]">
          max {MAX_BATCH_FILES} files · 500 mb each · no photos or videos ·
          source deleted right after conversion
        </p>
        <p
          id={personalInfoNoticeId}
          className="font-mono-tech mt-1.5 text-[11px] text-[var(--ink-soft)]"
        >
          do not add any file with personal information
        </p>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ACCEPTED_EXTENSIONS}
          className="hidden"
          onChange={(e) => {
            const list = Array.from(e.target.files ?? []);
            if (list.length > 0) validateAndEmit(list);
            e.target.value = "";
          }}
        />

        <input
          ref={folderInputRef}
          type="file"
          multiple
          webkitdirectory=""
          className="hidden"
          onChange={(e) => {
            const list = Array.from(e.target.files ?? []);
            if (list.length > 0) validateAndEmit(list);
            e.target.value = "";
          }}
        />
      </div>
    </section>
  );
}
