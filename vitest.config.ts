import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

export default defineConfig({
  // The automatic runtime, matching tsconfig's "jsx": "preserve" + Next's own
  // transform. Without it esbuild emits React.createElement and every render
  // test fails on an undefined React.
  esbuild: { jsx: "automatic" },
  resolve: {
    alias: {
      "@": resolve(__dirname, "src"),
      // `server-only` throws by design outside a Next.js server bundle. Stub it
      // so server-side modules can still be unit-tested in isolation.
      "server-only": resolve(__dirname, "src/lib/__tests__/stubs/server-only.ts"),
    },
  },
  test: {
    // Audit tests hit a real database and live in their own config.
    // .tsx picks up the component render tests, which use react-dom/server and
    // so need no DOM — the node environment is enough.
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    exclude: ["src/**/*.audit.test.ts", "**/node_modules/**"],
    environment: "node",
    // Vitest 2 let a test that never gave up the thread run past its 5 s; vitest 3+ fails it at the
    // deadline. Whole-source sweeps (they read every file under src, e2e, scripts and prisma, with
    // synchronous fs calls) take 3-10 s alone, and MEASURED 5 Dec 2026 they take 29-50 s when five full
    // `vitest run`s share the machine (no-local-paths 40 s, no-owner-name 46 s, old-messaging 50 s,
    // country-words 29 s), which a 30 s deadline failed with "Test timed out in 30000ms" while each passed alone;
    // a second, heavier load measured up to 89 s. 240 s is 2.7x that worst loaded figure and 24x the worst
    // unloaded one. The deadline is a harness figure, not a claim: it stops a hung test, no assertion moved.
    testTimeout: 240_000,
    // Empties GOLFCOURSE_API_KEY: no test may spend the real allowance.
    setupFiles: ["./vitest.setup.ts"],
  },
});
