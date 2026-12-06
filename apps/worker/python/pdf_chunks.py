#!/usr/bin/env python3
"""Split large PDFs into page-range chunks and merge OCR'd PDF chunks in order."""

import json
import os
import sys
from pathlib import Path


def split_pdf(input_path: str, out_dir: str, chunk_size: int) -> dict:
    import pikepdf  # type: ignore

    os.makedirs(out_dir, exist_ok=True)
    chunks = []
    with pikepdf.open(input_path) as src:
        total_pages = len(src.pages)
        idx = 0
        for start in range(0, total_pages, chunk_size):
            end = min(total_pages, start + chunk_size)
            chunk_pdf = pikepdf.Pdf.new()
            for page_idx in range(start, end):
                chunk_pdf.pages.append(src.pages[page_idx])
            out_path = str(Path(out_dir) / f"chunk-{idx:04d}.pdf")
            chunk_pdf.save(out_path)
            chunk_pdf.close()
            chunks.append(
                {
                    "index": idx,
                    "startPage": start + 1,
                    "endPage": end,
                    "path": out_path,
                }
            )
            idx += 1

    return {"pageCount": total_pages, "chunks": chunks}


def merge_pdfs(output_path: str, chunk_paths: list[str]) -> dict:
    import pikepdf  # type: ignore

    merged = pikepdf.Pdf.new()
    try:
        for p in chunk_paths:
            with pikepdf.open(p) as part:
                merged.pages.extend(part.pages)
        merged.save(output_path)
        total_pages = len(merged.pages)
    finally:
        merged.close()
    return {"pageCount": total_pages, "outputPath": output_path}


def main() -> int:
    if len(sys.argv) < 2:
        sys.stderr.write("Usage: pdf_chunks.py <split|merge> ...\n")
        return 2

    cmd = sys.argv[1]
    if cmd == "split":
        if len(sys.argv) != 5:
            sys.stderr.write("Usage: pdf_chunks.py split <input.pdf> <out_dir> <chunk_size>\n")
            return 2
        res = split_pdf(sys.argv[2], sys.argv[3], int(sys.argv[4]))
        print(json.dumps(res))
        return 0

    if cmd == "merge":
        if len(sys.argv) < 4:
            sys.stderr.write("Usage: pdf_chunks.py merge <output.pdf> <chunk1.pdf> ...\n")
            return 2
        res = merge_pdfs(sys.argv[2], sys.argv[3:])
        print(json.dumps(res))
        return 0

    sys.stderr.write(f"Unknown command: {cmd}\n")
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
