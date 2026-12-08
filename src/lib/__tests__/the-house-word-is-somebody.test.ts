import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * The house word is "somebody" (187 files) not "someone" (55): QA ruling d2, 5 Dec 2026.
 *
 * Code is read through `readSource`, so comments never count; what is left is code and the strings a
 * person reads. Tests, and the files below, are not read.
 *
 * ALLOWLIST: exactly the files that could not be swept because another open PR holds them (or, for
 * the landing page and its siblings, because they are Ajay's). Each entry names why. When the PR
 * merges, sweep the file and delete its line; the test also fails when a listed file no longer
 * needs its place, so the list can only shrink.
 */
const ALLOWED: Record<string, string> = {
  "src/app/actions/tournament.ts": "PR 1370",
  "src/lib/guide-steps.ts": "PR 1355",
  "src/lib/player-help.ts": "PR 1370",
  "src/lib/day-problems.ts": "names the PlayGroupKeeping button verbatim (day-problems.test.ts checks it against that file)",
  "src/lib/guide/redesign/players.ts": "quotes guide-steps.ts (PR 1355)",
  "src/components/AccessClient.tsx": "PR 1361",
  "src/components/DescribeTournament.tsx": "PR 1380",
  "src/components/RegistrationClient.tsx": "PR 1358 and PR 1365",
  "src/components/PlayGroupKeeping.tsx": "its button is named in player-help.ts (PR 1370)",
  "src/components/EntryTermsCard.tsx": "its caption is named in guide-steps.ts (PR 1355)",
  "src/lib/domain/membership-rule.ts": "e2e/club-staff.spec.ts pins it (PR 1355)",
  "src/lib/domain/tee-sheet.ts": "guide-steps.ts quotes it (PR 1355)",
  "src/app/privacy/page.tsx": "Ajay's (privacy)",
  "src/app/terms/page.tsx": "Ajay's (terms)",
};
const AJAYS = [/^src\/app\/page\.tsx$/, /^src\/lib\/landing\//, /^src\/app\/faq\//];

function walk(dir: string, out: string[]): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === "__tests__" || e.name === "node_modules") continue;
      walk(p, out);
    } else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

const root = join(__dirname, "..", "..", "..");
const files = walk(join(root, "src"), [])
  .map((p) => relative(root, p).replace(/\\/g, "/"))
  .filter((f) => !AJAYS.some((re) => re.test(f)));
const holding = (f: string) => /someone/i.test(readSource(f));

describe("the house word is somebody", () => {
  it("no screen, message or email says someone", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const found = files.filter((f) => !(f in ALLOWED) && holding(f));
    expect(found, "say 'somebody' (words only), or list the file with the PR that holds it").toEqual([]);
  });

  it("the allowlist holds only files that still need it", () => {
    const stale = Object.keys(ALLOWED).filter((f) => !holding(f));
    expect(stale, "swept already: delete its line").toEqual([]);
  });
});
