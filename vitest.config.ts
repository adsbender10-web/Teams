import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./tests/empty.ts", import.meta.url)),
    },
  },
  test: {
    env: { DATA_DIR: "memory", FILES_DIR: ".data/test-files", DATABASE_URL: process.env.TEST_DATABASE_URL ?? "" }, // Set TEST_DATABASE_URL to an empty Postgres to test over a real connection, one file at a time.
    testTimeout: 20_000,
    hookTimeout: 40_000,
  },
});
