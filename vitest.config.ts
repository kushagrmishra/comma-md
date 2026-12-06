import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: {
    globals: false,
    environment: "node",
    testTimeout: 120_000,
    hookTimeout: 120_000,
    include: ["tests/**/*.test.ts"],
  },
  resolve: {
    alias: {
      "@comma-md/shared": path.resolve(__dirname, "packages/shared/src/index.ts"),
      "@comma-md/db": path.resolve(__dirname, "packages/db/src/index.ts"),
    },
  },
});
