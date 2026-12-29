import { cpus, totalmem } from "node:os";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Every file runs its own database in memory. With one per processor they run out of it, slow to a crawl and time out.
const workers = Math.max(1, Math.min(Math.floor(cpus().length / 2), Math.floor(totalmem() / 2 ** 31)));

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./tests/empty.ts", import.meta.url)),
    },
  },
  test: {
    env: { DATA_DIR: "memory", FILES_DIR: ".data/test-files", DATABASE_URL: process.env.TEST_DATABASE_URL ?? "" }, // Set TEST_DATABASE_URL to an empty Postgres to test over a real connection, one file at a time.
    maxWorkers: workers,
    testTimeout: 20_000,
    hookTimeout: 90_000,
  },
});
