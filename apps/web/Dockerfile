FROM node:22-bookworm-slim AS builder

RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl \
  && rm -rf /var/lib/apt/lists/*

RUN corepack enable && corepack prepare pnpm@11.20.0 --activate

WORKDIR /app
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml .npmrc tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY packages/db/package.json packages/db/tsconfig.json ./packages/db/
COPY apps/web/package.json apps/web/tsconfig.json apps/web/next.config.ts apps/web/postcss.config.mjs ./apps/web/

RUN CI=true pnpm install --frozen-lockfile --filter @convertkit/web...

COPY packages/shared ./packages/shared
COPY packages/db ./packages/db
COPY apps/web ./apps/web

RUN pnpm --filter @convertkit/shared build \
  && pnpm --filter @convertkit/db build \
  && pnpm --filter @convertkit/web build \
  && mkdir -p /app/prisma-client-bin \
  && cp -r node_modules/.pnpm/@prisma+client*/node_modules/.prisma/client/* /app/prisma-client-bin/

FROM node:22-bookworm-slim AS runner
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

RUN groupadd -g 10001 webuser \
  && useradd -u 10001 -g webuser -m -s /usr/sbin/nologin webuser

COPY --from=builder --chown=webuser:webuser /app/apps/web/.next/standalone ./
COPY --from=builder --chown=webuser:webuser /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder --chown=webuser:webuser /app/prisma-client-bin ./apps/web/.prisma/client

USER webuser
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
