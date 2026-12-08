/**
 * THE SET-UP DEMO VIDEO RUNS ONLY ON CI'S OWN THROWAWAY DATABASE (Ajay, 8 Dec 2026; hard rule 1 and the
 * fixture rules in CLAUDE.md). The recorder signs a club up and makes a tournament under the invented demo
 * club's names, which look real on screen; those rows must never reach the shared development database.
 *
 * `demoVideoRefusal` answers in a sentence when the environment is anything but GitHub's CI service database,
 * and null when the run may go on. It is asked twice, so neither the config nor the spec can be the one place
 * that forgot: by `playwright.config.ts` when `E2E_DEMO_VIDEO=1` (before the global setup seeds anything), and
 * by the spec itself before it does anything. FAIL CLOSED: an unset or different variable is a refusal.
 *
 * Pure, so `src/lib/__tests__/demo-setup-video-guard.test.ts` can hand it each wrong environment.
 */

/** The one database a recording may use: the Postgres service every CI job starts, destroyed with the runner. */
export const CI_DATABASE_URL = "postgresql://postgres:postgres@localhost:5432/tourneyhq_ci";

export function demoVideoRefusal(env: Record<string, string | undefined>): string | null {
  if (env.CI !== "true") {
    return "the demo video is recorded on CI only (CI is not “true”); it signs a club up and creates a tournament, which must never happen in the development database";
  }
  for (const name of ["DATABASE_URL", "PRISMA_DATABASE_URL"] as const) {
    const url = env[name];
    if (url !== CI_DATABASE_URL) {
      return `the demo video runs only against CI's throwaway database: ${name} is ${url === undefined ? "not set" : "not the CI database"}`;
    }
  }
  return null;
}
