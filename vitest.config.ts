import { defineConfig } from "vitest/config";

// Hardening: cap worker concurrency. Unbounded workers on CPU-starved
// runners (sandbox/CI) starve the vitest RPC channel and surface as
// "Timeout calling onTaskUpdate" unhandled errors with a non-zero exit
// even when every test passes — a false red. A single fork worker
// eliminates it (verified: 162/162, exit 0, similar wall time — the suite
// is subprocess/locate-timeout bound, not CPU-parallel); assertions unchanged.
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    pool: "forks",
    maxWorkers: 1,
    minWorkers: 1,
  },
});
