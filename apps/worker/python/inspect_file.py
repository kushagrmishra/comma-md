#!/usr/bin/env python3
"""Deep file inspection for ZIP/OOXML bomb detection, encryption checks, and PDF scan analysis."""

import json
import sys
import zipfile


def inspect_zip_container(path: str, max_expanded_bytes: int) -> dict:
    try:
        with zipfile.ZipFile(path, "r") as zf:
            total_uncompressed = 0
            total_compressed = 0
            entry_count = 0
            for info in zf.infolist():
                entry_count += 1
                if entry_count > 50_000:
                    return {
                        "ok": False,
                        "errorCode": "BOMB_DETECTED",
                        "errorMessage": "Archive contains an excessive number of internal entries.",
                    }
                if info.flag_bits & 0x1:
                    return {
                        "ok": False,
                        "errorCode": "ENCRYPTED_FILE",
                        "errorMessage": "Password-protected Office/OpenDocument files are not supported.",
                    }
                if info.file_size > max_expanded_bytes:
                    return {
                        "ok": False,
                        "errorCode": "BOMB_DETECTED",
                        "errorMessage": "Archive entry exceeds maximum expanded size limit.",
                    }

                total_uncompressed += max(0, info.file_size)
                total_compressed += max(1, info.compress_size)
                if total_uncompressed > max_expanded_bytes:
                    return {
                        "ok": False,
                        "errorCode": "BOMB_DETECTED",
                        "errorMessage": f"Expanded archive exceeds maximum allowed size ({max_expanded_bytes} bytes).",
                    }

                # Inspect ODT manifest for encrypted entries & guard XML headers against entity expansion
                lower_name = info.filename.lower()
                if lower_name == "meta-inf/manifest.xml" and info.file_size <= 2 * 1024 * 1024:
                    with zf.open(info, "r") as mf:
                        manifest_bytes = mf.read(512 * 1024)
                    if b"encryption-data" in manifest_bytes:
                        return {
                            "ok": False,
                            "errorCode": "ENCRYPTED_FILE",
                            "errorMessage": "Password-protected OpenDocument (.odt) files are not supported.",
                        }

                if lower_name.endswith(".xml") and info.file_size > 0:
                    with zf.open(info, "r") as xf:
                        head = xf.read(16 * 1024)
                    if b"<!ENTITY" in head.upper():
                        return {
                            "ok": False,
                            "errorCode": "BOMB_DETECTED",
                            "errorMessage": "XML entity expansion declarations (<!ENTITY) are blocked for safety.",
                        }

            ratio = total_uncompressed / max(1, total_compressed)
            if total_uncompressed > 100 * 1024 * 1024 and ratio > 150:
                return {
                    "ok": False,
                    "errorCode": "BOMB_DETECTED",
                    "errorMessage": f"Suspicious compression ratio ({ratio:.1f}:1) detected.",
                }
            return {
                "ok": True,
                "pageCount": None,
                "isLikelyScanned": False,
            }
    except zipfile.BadZipFile:
        return {
            "ok": False,
            "errorCode": "CORRUPT_FILE",
            "errorMessage": "Office/OpenDocument archive appears corrupt or truncated.",
        }


def inspect_pdf(path: str, max_pages: int) -> dict:
    try:
        import pikepdf  # type: ignore

        try:
            with pikepdf.open(path) as pdf:
                if pdf.is_encrypted:
                    return {
                        "ok": False,
                        "errorCode": "ENCRYPTED_FILE",
                        "errorMessage": "Password-protected PDFs are not supported.",
                    }
                page_count = len(pdf.pages)
                if page_count == 0:
                    return {
                        "ok": False,
                        "errorCode": "CORRUPT_FILE",
                        "errorMessage": "PDF has 0 pages.",
                    }
                if page_count > max_pages:
                    return {
                        "ok": False,
                        "errorCode": "PAGE_LIMIT_EXCEEDED",
                        "errorMessage": f"PDF has {page_count} pages, exceeding the {max_pages}-page safety cap.",
                    }
                return {
                    "ok": True,
                    "pageCount": page_count,
                    "isLikelyScanned": None,
                }
        except pikepdf.PasswordError:
            return {
                "ok": False,
                "errorCode": "ENCRYPTED_FILE",
                "errorMessage": "Password-protected PDFs require unlocking before conversion.",
            }
        except pikepdf.PdfError as exc:
            return {
                "ok": False,
                "errorCode": "CORRUPT_FILE",
                "errorMessage": f"PDF appears corrupt: {str(exc)[:180]}",
            }
    except ImportError:
        return {
            "ok": True,
            "pageCount": None,
            "isLikelyScanned": None,
            "fallbackPdfInfo": True,
        }


def inspect_ole2_container(path: str) -> dict:
    try:
        marker = "EncryptedPackage".encode("utf-16-le")
        with open(path, "rb") as f:
            head = f.read(8)
            if head != b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1":
                return {
                    "ok": False,
                    "errorCode": "CORRUPT_FILE",
                    "errorMessage": "Legacy Office file header is invalid or corrupt.",
                }
            f.seek(0)
            tail = b""
            while True:
                chunk = f.read(1024 * 1024)
                if not chunk:
                    break
                buf = tail + chunk
                if marker in buf:
                    return {
                        "ok": False,
                        "errorCode": "ENCRYPTED_FILE",
                        "errorMessage": "Password-protected Office files are not supported.",
                    }
                tail = buf[-len(marker) :]
        return {"ok": True, "pageCount": None, "isLikelyScanned": False}
    except OSError as exc:
        return {
            "ok": False,
            "errorCode": "CORRUPT_FILE",
            "errorMessage": f"Unable to inspect Office file: {str(exc)[:180]}",
        }


def main() -> int:
    if len(sys.argv) < 5:
        print(json.dumps({"ok": False, "errorCode": "INTERNAL_ERROR", "errorMessage": "Invalid args"}))
        return 1

    fmt = sys.argv[1].upper()
    path = sys.argv[2]
    max_pages = int(sys.argv[3])
    max_expanded_bytes = int(sys.argv[4])

    if fmt in ("DOCX", "XLSX", "PPTX", "ODT", "EPUB"):
        result = inspect_zip_container(path, max_expanded_bytes)
    elif fmt in ("DOC", "XLS", "PPT"):
        result = inspect_ole2_container(path)
    elif fmt == "PDF":
        result = inspect_pdf(path, max_pages)
    else:
        result = {"ok": True, "pageCount": None, "isLikelyScanned": False}

    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
