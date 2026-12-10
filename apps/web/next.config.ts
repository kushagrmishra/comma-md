import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

// Automatically load monorepo root `.env` (written by `neon init` / `neon env pull`)
try {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const rootEnv = path.resolve(here, "../../.env");
  if (fs.existsSync(rootEnv)) {
    process.loadEnvFile?.(rootEnv);
  }
} catch {
  // ignore missing or unreadable root .env in serverless runtime
}

const nextConfig: NextConfig = {
  output:
    process.env.VERCEL === "1" || process.env.NETLIFY === "true"
      ? undefined
      : "standalone",
  transpilePackages: ["@comma-md/shared", "@comma-md/db"],
  serverExternalPackages: ["bullmq", "ioredis", "archiver", "@prisma/client", "unpdf"],
  outputFileTracingIncludes: {
    "/**": [
      "../../node_modules/.pnpm/@prisma+client*/node_modules/.prisma/client/**",
      "../../node_modules/.pnpm/@prisma+client*/node_modules/@prisma/client/**",
    ],
  },
  experimental: {
    serverActions: {
      bodySizeLimit: "2mb",
    },
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "no-referrer" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
    ];
  },
  webpack: (config) => {
    config.resolve.extensionAlias = {
      ...(config.resolve.extensionAlias ?? {}),
      ".js": [".ts", ".tsx", ".js"],
      ".mjs": [".mts", ".mjs"],
    };
    return config;
  },
};

export default nextConfig;
