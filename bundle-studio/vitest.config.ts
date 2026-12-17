import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // The default forks/threads pools fail on Windows + Node 24 with
    // "Cannot read properties of undefined (reading 'config')" from the
    // worker loader (vitest 5.1.2); the vm pool bypasses that loader.
    pool: "vmThreads",
  },
});
