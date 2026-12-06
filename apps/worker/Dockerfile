FROM node:22-bookworm-slim AS base

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    libreoffice-writer \
    libreoffice-calc \
    libreoffice-impress \
    libreoffice-common \
    fonts-dejavu-core \
    fonts-liberation \
    pandoc \
    ocrmypdf \
    tesseract-ocr \
    tesseract-ocr-eng \
    tesseract-ocr-spa \
    tesseract-ocr-fra \
    tesseract-ocr-deu \
    tesseract-ocr-ita \
    tesseract-ocr-por \
    tesseract-ocr-nld \
    tesseract-ocr-pol \
    tesseract-ocr-rus \
    tesseract-ocr-jpn \
    tesseract-ocr-kor \
    tesseract-ocr-chi-sim \
    tesseract-ocr-chi-tra \
    tesseract-ocr-ara \
    tesseract-ocr-hin \
    poppler-utils \
    imagemagick \
    libheif1 \
    libheif-examples \
    libtiff-tools \
    qpdf \
    ghostscript \
    python3 \
    python3-venv \
    python3-pip \
  && rm -rf /var/lib/apt/lists/*

RUN python3 -m venv /opt/convertkit-venv \
  && /opt/convertkit-venv/bin/pip install --no-cache-dir \
    openpyxl==3.1.5 \
    pikepdf==9.5.2 \
    python-docx==1.1.2 \
    python-pptx==1.0.2 \
    img2pdf==0.6.0 \
    pillow==11.1.0

RUN corepack enable && corepack prepare pnpm@11.20.0 --activate

WORKDIR /app
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml .npmrc tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY packages/db/package.json packages/db/tsconfig.json ./packages/db/
COPY apps/worker/package.json apps/worker/tsconfig.json ./apps/worker/

RUN CI=true pnpm install --frozen-lockfile --filter @convertkit/worker...

COPY packages/shared ./packages/shared
COPY packages/db ./packages/db
COPY apps/worker ./apps/worker

RUN pnpm --filter @convertkit/shared build \
  && pnpm --filter @convertkit/db build \
  && pnpm --filter @convertkit/worker build

# Drop root privileges for runtime execution
RUN groupadd -g 10001 worker \
  && useradd -u 10001 -g worker -m -s /usr/sbin/nologin worker \
  && mkdir -p /app/.data/worker-tmp \
  && chown -R worker:worker /app

ENV PYTHON_BIN=/opt/convertkit-venv/bin/python3
ENV NODE_ENV=production

USER worker
CMD ["node", "apps/worker/dist/index.js"]
