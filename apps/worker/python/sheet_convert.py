#!/usr/bin/env python3
"""Streaming XLSX <-> CSV / HTML / TXT / MD conversions using openpyxl and stdlib csv."""

import csv
import html
import sys
from pathlib import Path


def _escape_md_cell(val: object) -> str:
    if val is None:
        return ""
    s = str(val).replace("\r\n", "\n").replace("\r", "\n").replace("\n", "<br>")
    return s.replace("|", "\\|").strip()


def _write_markdown_table(rows_iter, dst: str) -> None:
    rows = list(rows_iter)
    with open(dst, "w", encoding="utf-8") as fout:
        if not rows:
            return
        max_cols = max((len(r) for r in rows), default=0)
        if max_cols == 0:
            return

        def pad_row(r: list[object] | tuple[object, ...]) -> list[str]:
            cells = [_escape_md_cell(c) for c in r]
            while len(cells) < max_cols:
                cells.append("")
            return cells

        header = pad_row(rows[0])
        fout.write("| " + " | ".join(header) + " |\n")
        fout.write("| " + " | ".join("---" for _ in range(max_cols)) + " |\n")
        for row in rows[1:]:
            fout.write("| " + " | ".join(pad_row(row)) + " |\n")


def xlsx_to_csv(src: str, dst: str) -> None:
    import openpyxl  # type: ignore

    wb = openpyxl.load_workbook(src, read_only=True, data_only=True)
    try:
        ws = wb.active
        with open(dst, "w", encoding="utf-8", newline="") as f:
            writer = csv.writer(f)
            for row in ws.iter_rows(values_only=True):
                writer.writerow(["" if v is None else str(v) for v in row])
    finally:
        wb.close()


def xlsx_to_txt(src: str, dst: str) -> None:
    import openpyxl  # type: ignore

    wb = openpyxl.load_workbook(src, read_only=True, data_only=True)
    try:
        ws = wb.active
        with open(dst, "w", encoding="utf-8") as f:
            for row in ws.iter_rows(values_only=True):
                f.write("\t".join("" if v is None else str(v) for v in row) + "\n")
    finally:
        wb.close()


def xlsx_to_md(src: str, dst: str) -> None:
    import openpyxl  # type: ignore

    wb = openpyxl.load_workbook(src, read_only=True, data_only=True)
    try:
        ws = wb.active
        _write_markdown_table(ws.iter_rows(values_only=True), dst)
    finally:
        wb.close()


def xlsx_to_html(src: str, dst: str) -> None:
    import openpyxl  # type: ignore

    wb = openpyxl.load_workbook(src, read_only=True, data_only=True)
    try:
        ws = wb.active
        with open(dst, "w", encoding="utf-8") as f:
            f.write(
                "<!doctype html><html><head><meta charset='utf-8'>"
                "<style>body{font-family:system-ui,sans-serif;padding:24px}"
                "table{border-collapse:collapse;width:100%}"
                "td,th{border:1px solid #d4d4d8;padding:6px 10px;text-align:left;font-size:13px}"
                "tr:first-child td{font-weight:600;background:#f4f4f5}</style>"
                "</head><body><table>\n"
            )
            for row in ws.iter_rows(values_only=True):
                cells = "".join(
                    f"<td>{html.escape('' if v is None else str(v))}</td>"
                    for v in row
                )
                f.write(f"<tr>{cells}</tr>\n")
            f.write("</table></body></html>\n")
    finally:
        wb.close()


def csv_to_xlsx(src: str, dst: str) -> None:
    import openpyxl  # type: ignore

    wb = openpyxl.Workbook(write_only=True)
    ws = wb.create_sheet(title="Sheet1")
    with open(src, "r", encoding="utf-8-sig", errors="replace", newline="") as f:
        reader = csv.reader(f)
        for row in reader:
            ws.append(row)
    wb.save(dst)


def csv_to_html(src: str, dst: str) -> None:
    with open(src, "r", encoding="utf-8-sig", errors="replace", newline="") as fin, open(
        dst, "w", encoding="utf-8"
    ) as fout:
        fout.write(
            "<!doctype html><html><head><meta charset='utf-8'>"
            "<style>body{font-family:system-ui,sans-serif;padding:24px}"
            "table{border-collapse:collapse;width:100%}"
            "td,th{border:1px solid #d4d4d8;padding:6px 10px;text-align:left;font-size:13px}"
            "tr:first-child td{font-weight:600;background:#f4f4f5}</style>"
            "</head><body><table>\n"
        )
        reader = csv.reader(fin)
        for row in reader:
            cells = "".join(f"<td>{html.escape(cell)}</td>" for cell in row)
            fout.write(f"<tr>{cells}</tr>\n")
        fout.write("</table></body></html>\n")


def csv_to_txt(src: str, dst: str) -> None:
    with open(src, "r", encoding="utf-8-sig", errors="replace", newline="") as fin, open(
        dst, "w", encoding="utf-8"
    ) as fout:
        reader = csv.reader(fin)
        for row in reader:
            fout.write("\t".join(row) + "\n")


def csv_to_md(src: str, dst: str) -> None:
    with open(src, "r", encoding="utf-8-sig", errors="replace", newline="") as fin:
        reader = csv.reader(fin)
        _write_markdown_table(reader, dst)


def main() -> int:
    if len(sys.argv) != 5:
        sys.stderr.write("Usage: sheet_convert.py <src_fmt> <dst_fmt> <src> <dst>\n")
        return 2

    src_fmt = sys.argv[1].upper()
    dst_fmt = sys.argv[2].upper()
    src = sys.argv[3]
    dst = sys.argv[4]

    if not Path(src).exists():
        sys.stderr.write("Source spreadsheet missing\n")
        return 1

    dispatch = {
        ("XLSX", "CSV"): xlsx_to_csv,
        ("XLSX", "TXT"): xlsx_to_txt,
        ("XLSX", "HTML"): xlsx_to_html,
        ("XLSX", "MD"): xlsx_to_md,
        ("CSV", "XLSX"): csv_to_xlsx,
        ("CSV", "HTML"): csv_to_html,
        ("CSV", "TXT"): csv_to_txt,
        ("CSV", "MD"): csv_to_md,
    }
    fn = dispatch.get((src_fmt, dst_fmt))
    if fn is None:
        sys.stderr.write(f"Unsupported sheet route {src_fmt} -> {dst_fmt}\n")
        return 2

    fn(src, dst)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
