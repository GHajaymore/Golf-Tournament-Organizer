/**
 * The unit suite as the MUTATION run sees it (`npm run mutation`, Stryker).
 *
 * The whole of `vitest.config.ts`, less eleven files that cannot pass under (four below, seven more at the end)
 * Stryker — measured 2026-10-23: the first two by running the suite inside an
 * instrumented sandbox (570 files, these the only failures), the third by
 * Stryker's own first run:
 *
 *   allowance-is-taken-of-the-exact-figure   its CONTROL reads `domain/handicap.ts`
 *                                            for the three lines it replaced, and
 *                                            the sandbox's copy is instrumented
 *   no-secret-is-committed                   asks git which files are tracked; the
 *                                            sandbox is not a repository
 *   dates-hydrate-at-midnight                changes `process.env.TZ` mid-run, which
 *                                            Stryker's runner (one worker, kept
 *                                            alive) does not hand to Intl — its
 *                                            control then fails, as it should
 *   icon-sprite                              holds that `IconSprite.tsx` OPENS with
 *                                            "use client"; Stryker's sandbox puts
 *                                            `// @ts-nocheck` above the first line of
 *                                            every TypeScript file (its default
 *                                            `disableTypeChecks`). Added 2026-11-04,
 *                                            when the first nightly after #960 found
 *                                            it in Stryker's first run
 *
 * Every other sweep that reads source passes on the instrumented copies, and
 * can never kill a mutant falsely: Stryker turns a mutant on at run time, not
 * by rewriting the text a sweep reads. Both files still run in CI and in
 * `npx vitest run`.
 */
import { defineConfig } from "vitest/config";
import type { TestSequencer, Vitest, TestSpecification } from "vitest/node";
import base from "./vitest.config";

export const CANNOT_RUN_IN_THE_SANDBOX = [
  // Added 2026-12-23. It parses the TEXT of the modules the nightly cuts into shares (`round-allowance.ts`), for where one
  // function ends and the next begins, and the sandbox's copy is instrumented. It runs no module under mutation, so
  // leaving it out can kill no mutant falsely.
  "src/lib/__tests__/the-mutation-parts-are-cut-between-functions.test.ts",
  // Added 2026-12-14. It reads the TEXT of `domain/skins-pot.ts` for a wait or the database. A source guard: what the
  // function answers is run by the pots' own tests, so leaving it out can kill no mutant falsely.
  "src/lib/__tests__/the-pots-nine-holes-question-waits-for-nothing.test.ts",
  // Added 2026-12-23 (PR #1894, found by `a-test-that-reads-a-mutated-module-is-held-out-of-the-sandbox.test.ts`). It reads
  // the TEXT of `domain/bracket.ts`, under mutation, for a database or server-only import; split out of
  // `transactions-stay-on-their-own-connection.test.ts`. A source guard that runs no module under mutation (what the
  // words answer is run by `a-first-result-and-a-new-draw-meet.audit.test.ts`), so leaving it out can kill no mutant falsely.
  "src/lib/__tests__/the-bracket-words-a-transaction-returns-reach-no-database.test.ts",
  // Added 2026-12-14. It reads the TEXT of `round-allowance.ts` (the `roundAsFormat` export and its spread), a module under
  // mutation. The half that RUNS the allowance rules stays in `a-format-change-keeps-only-what-still-means-the-same.test.ts`.
  "src/lib/__tests__/a-format-change-is-written-through-the-door.test.ts",
  // Added 2026-12-12. It counts the sorts in the TEXT of `domain/match-tiebreak.ts` and `domain/standings.ts`, both
  // under mutation. A source guard: which holes are the toughest is run by `matrix-toughest-holes-on-the-card-played.test.ts`.
  "src/lib/__tests__/one-ranking-of-a-cards-holes-for-a-tie.test.ts",
  "src/lib/__tests__/allowance-is-taken-of-the-exact-figure.test.ts",
  "src/lib/__tests__/no-secret-is-committed.test.ts",
  "src/lib/__tests__/dates-hydrate-at-midnight.test.ts",
  "src/lib/__tests__/icon-sprite.test.ts",
  // Added 2026-11-09. In a git worktree `node_modules` is a LINK to the main checkout's, and
  // Stryker's sandbox copy does not carry it, so these six, which read `node_modules/...`
  // directly, fail inside the sandbox and abort its dry run. They test the toolchain and the
  // lockfile, not any module under mutation, so leaving them out can kill no mutant falsely.
  "src/lib/__tests__/qa-pipeline.test.ts",
  "src/lib/__tests__/font-hosts.test.ts",
  "src/lib/__tests__/browser-image-matches-the-lockfile.test.ts",
  "src/lib/__tests__/build-retries-only-the-font-fetch.test.ts",
  "src/lib/__tests__/client-manifest-check.test.ts",
  "src/lib/__tests__/react-hydration-replay-backport.test.ts",
  // Added 2026-11-15. Like no-secret-is-committed, it asks git which files are tracked, and the
  // sandbox is not a repository: `git ls-files` there answers nothing, so its own control ("the
  // sweep reads the repository") fails and aborts Stryker's dry run. The nightlies of 15 Nov
  // (both on 69d4e840) were NOT CLEAN on exactly that, holding the deploy. It tests the
  // repository's files, not any module under mutation, so leaving it out can kill no mutant falsely.
  "src/lib/__tests__/no-local-paths-in-the-repository.test.ts",
  // Added 2026-12-08 (a mutation builder's dry run aborted on both). This sweep searches source TEXT for at
  // least two files holding `case "head-to-head"`, and the instrumented `standings.ts` no longer matches. It
  // is the sweep half of the old `a-head-to-head-cycle-shares-the-place.test.ts`, split out so the half that
  // RUNS the rankings keeps killing mutants; it tests no behaviour, so excluding it can kill no mutant falsely.
  "src/lib/domain/__tests__/a-head-to-head-is-applied-through-the-resolver.test.ts",
  // Added 2026-12-08. It writes a scratch file under `node_modules` (absent in a worktree sandbox, as above) to
  // test the source reader, a test helper, not a module under mutation: excluding it can kill no mutant falsely.
  "src/lib/__tests__/source-reader.test.ts",
  // Added 2026-12-11 (weight slice S2). It scans all of `src` for a module that runs a statement as it loads, and the
  // sandbox's preamble is exactly that (`stryNS_9fa48();` at the top of every module under mutation), so the scan names
  // them all and the dry run aborts. A source guard that runs no module under mutation: it can kill no mutant falsely.
  "src/lib/__tests__/side-effects-are-listed.test.ts",
  // Added 2026-12-09 (measuring cut-ready.ts and match-tiebreak.ts for TRAIN-32). It searches the TEXT of
  // `domain/cut-ready.ts` for where `cutLineKindOf` is asked (offsets), and the instrumented copy shifts every
  // offset, so Stryker's dry run aborted whenever cut-ready.ts is mutated. It tests no behaviour of a module
  // under mutation (the cut's readiness is run by `cut-ready.test.ts`), so excluding it can kill no mutant falsely.
  "src/lib/__tests__/one-reading-of-a-cut.test.ts",
  // Added 2026-12-09 (the nightly's dry run, `stryker.log` of runs 48171064242 and 48067134121: "{…(12)} vs {…(12)}").
  // It COUNTS the default text (par and index figures) in `domain/skins.ts` and `domain/stroke.ts`, and the
  // arithmetic sandbox instruments those two files, so the count differs. It tests no behaviour of a module
  // under mutation (it is a source guard); verify keeps running it in the default config.
  "src/lib/__tests__/no-par-or-index-is-made-up.test.ts",
  // Added 2026-12-10 (the nightly's dry run, run 48481518288: "expected '\nfunction stryNS_9fa48() …' to match /if \(round\.handicapAllowance > 0\)…/").
  // It matches three exact STATEMENTS of `round-allowance.ts`, which is under mutation, so the instrumented copy no longer
  // matches. Split out of `handicap-wiring.test.ts` (whose behaviour tests stay in); a source guard, so it can kill no mutant falsely.
  "src/lib/__tests__/round-allowance-wiring.test.ts",
  // Added 2026-12-11 (TRAIN-39, found by `a-test-that-reads-a-mutated-module-is-held-out-of-the-sandbox.test.ts`). It matches
  // the text of `round-allowance.ts`, which is under mutation, and the order of statements in the side re-work's door. A
  // source guard: the re-work's behaviour is run by `matrix.test.ts` and the audit file, so it can kill no mutant falsely.
  "src/lib/__tests__/rework-side-asks-the-allowance-door.test.ts",
];

/** A test file whose every call is held to a deadline (`src/lib/__tests__/ends-within.ts`). */
export const ENDS_FILE = /\.ends\.test\.tsx?$/;

/**
 * THE FILES THAT HOLD A CALL TO A DEADLINE RUN FIRST (2026-11-09).
 *
 * Stryker runs a mutant's covering test files in the order vitest's sequencer gives
 * and stops at the first failing test (bail 1). A mutant that makes a loop endless
 * is caught only if a test FAILS before any test walks into that loop: the first
 * test to enter it hangs, and the mutant ends as a plain timeout, which the ratchet
 * counts as not caught (`scripts/qa/mutation-ratchet.mjs`). The nightly of 9 Nov
 * held production on exactly that — eight mutants of `settle`'s two lists in
 * `domain/money.ts`.
 *
 * So a `*.ends.test.ts` file, whose calls go through `endsWithin` and fail at a
 * deadline instead of hanging, is put ahead of every other file. The rest keep
 * vitest's own order (`BaseSequencer`), so no other module's mutants are run in a
 * different order than before. `mutation-ratchet.test.ts` holds it.
 *
 * `BaseSequencer` is reached by a dynamic `import()`, never a static one: vite
 * bundles a `.ts` config to CommonJS, `vitest/node` is ESM only, and a static
 * import stops the config loading at all ("ESM file cannot be loaded by
 * `require`") — which is what the first run of this on 9 Nov did.
 */
const vitestOwnSequencer = async (ctx: Vitest) => new (await import("vitest/node")).BaseSequencer(ctx);

export class EndsFirstSequencer implements TestSequencer {
  constructor(private readonly ctx: Vitest) {}

  async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    return (await vitestOwnSequencer(this.ctx)).shard(files);
  }

  async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const sorted = await (await vitestOwnSequencer(this.ctx)).sort(files);
    const ends = (spec: TestSpecification) => ENDS_FILE.test(spec.moduleId.split("\\").join("/"));
    return [...sorted.filter(ends), ...sorted.filter((spec) => !ends(spec))];
  }
}

// Spread, not `mergeConfig`: that CONCATENATES arrays, and the base's exclude
// list is the one to extend rather than a second one to sit beside it.
export default defineConfig({
  ...base,
  test: {
    ...base.test,
    exclude: [...(base.test?.exclude ?? []), ...CANNOT_RUN_IN_THE_SANDBOX],
    // Added 2026-12-09. The instrumented copy of `series.ts` (scope "all") is slower, and the seeded-season shuffle
    // property in `matrix-series-standings.test.ts` timed out at the base's 30 s in the dry run, twice. That test
    // asserts behaviour of a module under mutation, so it stays IN; only the allowance is longer. A mutant that
    // hangs is still ended by Stryker's own timeout, not by this one.
    testTimeout: 120_000,
    sequence: { ...base.test?.sequence, sequencer: EndsFirstSequencer },
  },
});
