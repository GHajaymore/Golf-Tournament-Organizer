import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

/**
 * The audit suite: end-to-end checks against a real database.
 *
 * Separate from the default config because these write real rows and need a
 * live DATABASE_URL. Keeping them out of `npm test` means the fast suite stays
 * hermetic and nobody's CI quietly starts depending on a database.
 */
export default defineConfig({
  // The automatic JSX runtime, as `vitest.config.ts` has it, so an audit test
  // can render a screen from real rows (the final report's public copy is
  // checked on the page it draws, not only on its data).
  esbuild: { jsx: "automatic" },
  resolve: {
    alias: {
      "@": resolve(__dirname, "src"),
      "server-only": resolve(__dirname, "src/lib/__tests__/stubs/server-only.ts"),
    },
  },
  test: {
    include: ["src/**/*.audit.test.ts"],
    environment: "node",
    testTimeout: 120_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    // Loads .env before any test module is imported, so no audit file has to
    // remember to do it. See the doc block in that file.
    setupFiles: ["./vitest.audit.setup.ts"],
    // One audit run per database at a time (B151): a session advisory lock held until teardown.
    globalSetup: ["./vitest.audit.global-setup.ts"],
  },
});
