# ,md

Production-grade **Working Files → OCR Markdown (`.md`)** conversion platform built with Next.js (App Router, TypeScript), BullMQ + Redis, PostgreSQL (Neon / local Postgres) + Prisma, S3-compatible ephemeral storage (MinIO locally, Cloudflare R2 / AWS S3 in production), OCRmyPDF + Tesseract, Pandoc, Poppler, LibreOffice headless, and Python sidecars (`openpyxl`, `pikepdf`, `python-docx`, `python-pptx`).

- **Output format**: Pure GitHub-Flavored Markdown (`.md`) for documents, spreadsheets, presentations, e-books, markup, and scanned PDFs.
- **No photos or videos**: Image and video uploads (`.png`, `.jpg`, `.webp`, `.heic`, `.mp4`, `.mov`, etc.) are blocked both client-side and server-side by magic bytes (`MEDIA_NOT_ALLOWED`).
- **Zero file bytes in database**: PostgreSQL / Neon stores **metadata, batch tracking, and job status updates only**. Source uploads and converted `.md` outputs transit ephemerally via S3-compatible object storage with 24-hour auto-purge (and optional immediate source deletion after conversion via `EPHEMERAL_DELETE_SOURCE=true`).
- **Local storage isolation**: All persisted local Docker data (MinIO objects, PostgreSQL database, Redis AOF, and worker scratch directories) stays strictly inside `./.data/`.

---

## Architecture

```text
+-------------------------------------------------------------------------+
| Browser (Next.js App Router UI — BLOTCH Tactile Ink UI)                 |
| - Drag & drop (files + folders), client validation (500 MB, 30 files)   |
| - Blocks photos/videos immediately; auto-detects scanned PDFs for OCR   |
| - Resumable 10 MB S3 multipart chunks (Blob.slice + localStorage)       |
| - Live SSE progress + polling fallback, .md preview/copy, ZIP download  |
+-----------------------+------------------------------+------------------+
                        |                              |
          API / SSE / ZIP Stream              Direct Presigned PUT/GET
                        |                              |
                        v                              v
+-----------------------+---------------+   +----------+------------------+
| apps/web (Vercel or Node container)   |   | Ephemeral Object Storage    |
| - Zod validation at every boundary    |   | (MinIO / R2 / AWS S3)       |
| - Range magic-byte check (<= 192 KB)  |   | - Private bucket (no list)  |
| - Redis rate-limit + concurrency cap  |   | - 24h auto-expire lifecycle |
| - Streaming ZIP archiver + MD preview |   +----------+------------------+
+-----------+-------------------+-------+              ^
            |                   |                      | Streaming I/O
      Status & Metadata     BullMQ + Redis             |
      (NO file bytes)    (Upstash TLS / local)         |
            |                   |                      |
            v                   v                      |
+-----------+-------+   +-------+----------------------+------------------+
| Neon / Postgres   |   | apps/worker (External Container / VPS / Fly.io) |
| (Batches, Files,  |   | - Non-root UID 10001, stripped child env vars   |
|  Jobs, Timestamps)|   | - Preflight: zip bomb, encryption, page cap     |
+-------------------+   | - Convert -> MD: Pandoc, Poppler, LibreOffice,  |
                        |   python-pptx, openpyxl                         |
                        | - Large PDF OCR: FlowProducer -> chunks -> merge|
                        | - Cleanup: 15-min retention sweep + temp purge  |
                        +-------------------------------------------------+
```

---

## Supported Conversion Matrix (Working Files → `.md`)

Defined in a single typed module ([`packages/shared/src/conversion-matrix.ts`](packages/shared/src/conversion-matrix.ts)) shared by both UI validation and API/worker routing:

| Source Format | Target | Engine | OCR Support | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **PDF** (`.pdf`) | `.md` | `poppler` (`pdftohtml` + `pandoc`, `pdftotext` fallback) | `ocrmypdf` + Tesseract (`--deskew`, `--rotate-pages`, parallel chunks above 15 pages) | Auto-prompts OCR when scanned PDF detected |
| **DOCX** (`.docx`) | `.md` | `pandoc` (`gfm-raw_html`) | — | Headings, lists, tables, links preserved |
| **DOC** (`.doc`) | `.md` | `libreoffice-to-md` (`soffice` → `.docx` → `pandoc`) | — | Legacy binary Word |
| **ODT** (`.odt`) | `.md` | `pandoc` | — | OpenDocument text |
| **RTF** (`.rtf`) | `.md` | `pandoc` | — | Rich Text Format |
| **EPUB** (`.epub`) | `.md` | `pandoc` | — | Chapter-by-chapter Markdown extraction |
| **XLSX** (`.xlsx`) | `.md` | `python-sheet` (`openpyxl`) | — | Active worksheet exported as GFM pipe table |
| **XLS** (`.xls`) | `.md` | `libreoffice-to-md` (`soffice` → `.xlsx` → `openpyxl`) | — | Legacy Excel workbook |
| **CSV** (`.csv`) | `.md` | `python-sheet` | — | RFC 4180 CSV → GFM pipe table |
| **PPTX** (`.pptx`) | `.md` | `pptx-to-md` (`python-pptx`) | — | Slide headings, bullets, tables, speaker notes |
| **PPT** (`.ppt`) | `.md` | `libreoffice-to-md` (`soffice` → `.pptx` → `pptx-to-md`) | — | Legacy PowerPoint deck |
| **HTML** (`.html`) | `.md` | `pandoc` (pre-sanitized via `html-sanitize.ts`) | — | Scripts and event handlers stripped before Pandoc |
| **TXT** (`.txt`) | `.md` | `pandoc` | — | Clean UTF-8 Markdown normalization |
| **RST** (`.rst`) | `.md` | `pandoc` | — | reStructuredText → GFM Markdown |

Disallowed inputs (rejected with HTTP `415 MEDIA_NOT_ALLOWED` or validation error): Photos (`PNG`, `JPG`, `GIF`, `WEBP`, `HEIC`, `AVIF`, `TIFF`, `BMP`, `SVG`, RAW), videos (`MP4`, `MOV`, `MKV`, `WEBM`, `AVI`, `FLV`, `3GP`, `MPEG`), and `.md` source files.

---

## Local Development Setup

### 1. Prerequisites
- Node.js `>= 22`, `pnpm` `11.x`
- Docker Desktop (with Docker Compose v2) running

### 2. Start the local stack
```bash
cp .env.example .env
pnpm install
DOCKER_BUILDKIT=0 docker compose up -d --build
pnpm db:push
```

> Note: `DOCKER_BUILDKIT=0` uses the classic Docker builder if local BuildKit TLS checks conflict with system clock settings. PostgreSQL listens on host port `5433` to avoid colliding with default `5432` instances.

All local data stays inside `./.data/` (`./.data/minio`, `./.data/postgres`, `./.data/redis`, `./.data/worker-tmp`).

- Web UI & API: `http://localhost:3000`
- MinIO S3 API: `http://localhost:9000` (Console at `http://localhost:9001`)
- Health endpoint: `GET /api/health`
- Metrics endpoint: `GET /api/metrics` (add `?format=prometheus` for Prometheus text format)

### 3. Running Tests
```bash
# Build, lint, and strict TypeScript check across all workspace packages
pnpm build && pnpm lint && pnpm typecheck

# Unit & security tests (matrix, magic bytes, sanitizer, OCR CLI args, streaming ZIP)
pnpm test:unit

# Full-stack E2E integration tests (requires running Docker Compose stack)
env -u http_proxy -u https_proxy -u HTTP_PROXY -u HTTPS_PROXY \
  COMMA_MD_E2E_URL=http://127.0.0.1:3000 pnpm test:integration

# Load test (streams 30 x 10 MB through ZIP archiver + live 30-file stack stress)
env -u http_proxy -u https_proxy -u HTTP_PROXY -u HTTPS_PROXY \
  COMMA_MD_E2E_URL=http://127.0.0.1:3000 pnpm test:load
```

---

## Deploying as a Public Website (Vercel + Neon + Upstash + R2/S3)

Because Vercel Serverless Functions enforce strict bundle size limits, read-only filesystems, 4.5 MB request body limits, and 10–60s execution timeouts, heavy native conversion engines (`LibreOffice`, `OCRmyPDF`, `Tesseract`, `Pandoc`, `Poppler`, `qpdf`, `BullMQ` workers) **cannot execute inside Vercel Functions**.

Instead, `,md` splits cleanly across serverless web + stateless container worker:

1. **Database (`Neon` Serverless PostgreSQL)**
   - Create a Neon project and set `DATABASE_URL` (`postgresql://...?sslmode=require`).
   - Run `DATABASE_URL="..." pnpm db:push` once from local CLI or CI.
   - Neon stores **status, progress percentages, error codes, and timestamps only**—never file payloads.

2. **Queue (`Upstash` Redis)**
   - Create an Upstash Redis database and set `REDIS_URL="rediss://default:<token>@<endpoint>:6379"`.
   - Both `apps/web` and `apps/worker` automatically enable TLS when `REDIS_URL` starts with `rediss://`.

3. **Ephemeral Object Storage (`Cloudflare R2` or `AWS S3`)**
   - Create a private bucket with **no public listing**, **CORS allowing `PUT`/`GET` with `ExposeHeaders: ["ETag"]`**, and a **1-day (24h) object expiration rule**.
   - Set `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, and `S3_FORCE_PATH_STYLE`.

4. **Frontend, API & Worker (`Vercel` via root [`vercel.json`](vercel.json))**
   - Import the repo into Vercel with **Root Directory** left at the repository root (`.`), configured by [`vercel.json`](vercel.json) (`services.web` for Next.js + `services.worker` with `runtime: "container"`).
   - Configure `DATABASE_URL` (Neon), `REDIS_URL` (Upstash), `S3_*`, `CLIENT_SESSION_SECRET`, `NEXT_PUBLIC_APP_URL`, `PORT=8080` (for the non-root worker container health endpoint), and `VERCEL=1` (automatically set by Vercel).
   - `services.web` binds `services.worker` to `WORKER_URL` for private internal health checks (`/api/health`).
   - Note: `apps/web` automatically pairs SSE (`GET /api/batches/[batchId]/events`) with a 2.5s polling fallback so live progress stays resilient across Vercel serverless execution timeouts.

5. **Worker (`apps/worker/Dockerfile` on Vercel Container Runtime or Railway / Fly.io / Render / VPS)**
   - [`vercel.json`](vercel.json) configures `services.worker` as a private container service (`runtime: "container"`). Note that Vercel `services` containers are HTTP-driven and scale down when idle; for continuous always-on BullMQ background polling without HTTP traffic, run [`apps/worker/Dockerfile`](apps/worker/Dockerfile) on Railway / Fly.io / Render / VPS (or Vercel Daemons) pointing to the **exact same** `DATABASE_URL` (Neon), `REDIS_URL` (Upstash), and `S3_*` bucket.
   - Set `EPHEMERAL_DELETE_SOURCE="true"` to delete uploaded source files from object storage immediately after conversion completes (leaving only the `.md` result until the 24h auto-purge).

---

## Security & Fair-Use Guarantees

- **Magic-byte validation**: Every uploaded file is verified via S3 range reads (`<= 192 KB`) against binary signatures, ZIP/OOXML/ODT/EPUB structure, OLE2 headers, or UTF-8/UTF-16 text rules—file extensions and `Content-Type` headers are never trusted.
- **Bomb & encryption rejection**: `inspect_file.py` rejects encrypted PDFs, encrypted OOXML/OLE2 documents, encrypted ODT manifests, zip bombs (`> 2 GiB` expanded or `> 150:1` ratio), XML `<!ENTITY` declarations, and `> 1000`-page PDFs with structured error codes.
- **Sandboxed worker execution**: Workers run as non-root (`UID 10001`), strip database/S3 secrets from child process environments, isolate each job inside its own temp directory, sanitize HTML inputs before Pandoc, and enforce hard per-command timeouts.
- **No public listing & auto-purge**: Bucket access is private, downloads use short-lived (`15m` TTL) signed URLs, and a 24h lifecycle rule + 15-minute cleanup sweep delete expired artifacts and database metadata rows.
- **Abuse protection**: Redis fixed-window rate limiting and dual `clientIdHash` / `ipHash` concurrent job caps prevent overload without paywalls or per-user quotas.

---

## Known Limitations

- **Lossy layout conversions**: Multi-column PDFs, Word floating tables, and PowerPoint positioning simplify into linear GitHub-Flavored Markdown headings, lists, and pipe tables.
- **Spreadsheets (`XLSX` / `XLS`)**: Exports cell values from the active worksheet as a Markdown pipe table; formulas and charts are omitted.
- **OCR Accuracy**: Depends on scan DPI, skew, contrast, and the 15 installed Tesseract language packs (`eng`, `spa`, `fra`, `deu`, `ita`, `por`, `nld`, `pol`, `rus`, `jpn`, `kor`, `chi_sim`, `chi_tra`, `ara`, `hin`).
- **Vercel Preview/Download limits**: Direct browser downloads use S3/R2 presigned URLs (up to 500 MB); in-app `.md` preview reads up to 256 KB, and `GET /api/batches/[batchId]/zip` streams through the web runtime within Vercel's configured function timeout (`maxDuration: 60`).
