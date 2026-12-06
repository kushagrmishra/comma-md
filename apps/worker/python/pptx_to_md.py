#!/usr/bin/env python3
"""Extracts slides, bullet text, tables, and notes from a PPTX deck into Markdown."""

import sys


def _esc_cell(text: str) -> str:
    return text.replace("\r\n", "\n").replace("\n", "<br>").replace("|", "\\|").strip()


def main() -> int:
    if len(sys.argv) != 3:
        sys.stderr.write("Usage: pptx_to_md.py <input.pptx> <output.md>\n")
        return 2

    src = sys.argv[1]
    dst = sys.argv[2]

    from pptx import Presentation  # type: ignore

    prs = Presentation(src)
    sections: list[str] = []

    for idx, slide in enumerate(prs.slides, start=1):
        lines: list[str] = []
        title_shape = slide.shapes.title
        title_text = title_shape.text.strip() if title_shape and title_shape.text else ""
        if title_text:
            lines.append(f"## Slide {idx}: {title_text}")
        else:
            lines.append(f"## Slide {idx}")

        for shape in slide.shapes:
            if title_shape is not None and shape == title_shape:
                continue
            if shape.has_text_frame:
                for para in shape.text_frame.paragraphs:
                    txt = para.text.strip()
                    if not txt:
                        continue
                    indent = "  " * max(0, getattr(para, "level", 0))
                    lines.append(f"{indent}- {txt}")
            if shape.has_table:
                tbl = shape.table
                rows = [
                    [_esc_cell(cell.text) for cell in row.cells]
                    for row in tbl.rows
                ]
                if rows and rows[0]:
                    cols = len(rows[0])
                    lines.append("")
                    lines.append("| " + " | ".join(rows[0]) + " |")
                    lines.append("| " + " | ".join("---" for _ in range(cols)) + " |")
                    for r in rows[1:]:
                        lines.append("| " + " | ".join(r) + " |")
                    lines.append("")

        if slide.has_notes_slide and slide.notes_slide.notes_text_frame:
            notes = slide.notes_slide.notes_text_frame.text.strip()
            if notes:
                lines.append("")
                lines.append(f"> **Notes:** {notes}")

        sections.append("\n".join(lines).strip())

    with open(dst, "w", encoding="utf-8") as f:
        f.write("\n\n---\n\n".join(sections) + ("\n" if sections else ""))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
