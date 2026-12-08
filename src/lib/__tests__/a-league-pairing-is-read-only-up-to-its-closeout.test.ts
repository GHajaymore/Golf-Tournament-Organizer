import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * A LEAGUE PAIRING'S HOLES ARE READ UP TO ITS CLOSEOUT, IN ONE PLACE
 * (foundation audit S3, 6 Dec 2026).
 *
 * Rule 3.2a(3): what is played after a match is won is not part of it. The points
 * (`pairingPoints`) cut a card at its closeout, and until this change the league table's
 * holes-won / holes-lost countback walked the raw card, so the two disagreed about
 * the same four-ball (36 holes won against 20 points' worth).
 *
 * A pairing's `.holes` may only be handed to the functions that know the rule:
 * `countedHoles`, `matchIsOver`, `resolveMatch`, `pairingPoints`, and the two a
 * TABLE goes through (8 Dec 2026), `pairingFinished` (`matchIsOver`, or every
 * Nassau match decided) and `finishedPairingPoints` (`pairingPoints`, or a
 * forfeit's points, both cut at the closeout), and `forfeitThatCounts` (which asks
 * only `matchIsOver` / `nassauIsDecided`, Golf Pro 8 Dec 2026). Anything else
 * (a loop, a filter, an index) reads the whole card, and is refused. The files
 * swept are those that handle league pairings, found by what they mention.
 */

const ALLOWED =
  /\b(?:countedHoles|matchIsOver|resolveMatch|pairingPoints|pairingFinished|finishedPairingPoints|forfeitThatCounts)\(\s*(?:p|pairing|pr)\.holes\b/g;
const RAW = /\b(?:p|pairing|pr)\.holes\b/g;

/** The raw reads in some source: every `p.holes` that is not an argument of a rule function. */
export function rawPairingHoleReads(src: string): string[] {
  return (src.replace(ALLOWED, "") .match(RAW) ?? []);
}

function sources(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (e.name === "__tests__" || e.name === "node_modules") continue;
      sources(rel, out);
    } else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(rel);
  }
  return out;
}

describe("a league pairing's holes are read only through the closeout rule", () => {
  it("CONTROL: the sweep sees a raw read, and lets an argument of the rule through", () => {
    expect(rawPairingHoleReads("for (const h of p.holes) {}")).toEqual(["p.holes"]);
    expect(rawPairingHoleReads("pairing.holes.filter((h) => h === 'A')")).toEqual(["pairing.holes"]);
    expect(rawPairingHoleReads("countedHoles(p.holes)")).toEqual([]);
    expect(rawPairingHoleReads("const [a, b] = pairingPoints(p.holes, system, bonus);")).toEqual([]);
    expect(rawPairingHoleReads("matchIsOver(p.holes) && resolveMatch(p.holes)")).toEqual([]);
    expect(rawPairingHoleReads("pairingFinished(p.holes, system, by, closed) && finishedPairingPoints(p.holes, system, by, closed)")).toEqual([]);
    expect(rawPairingHoleReads("forfeitThatCounts(p.holes, system, by)")).toEqual([]);
    expect(rawPairingHoleReads("unrelatedHelper(p.holes)")).toEqual(["p.holes"]);
  });

  it("no file that handles league pairings walks a raw card", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const handlers = sources("src").filter((f) => /\bpairingPoints\b|\bPairingResult\b|\bleagueMeetings\b|\bTeamMatchPairing\b/.test(readSource(f)));
    // The sweep must have found the places it exists for.
    for (const must of ["src/lib/services/league.ts", "src/lib/domain/team-match-standings.ts", "src/components/LeagueMeetings.tsx"]) {
      expect(handlers, `${must} is not in the swept set`).toContain(must);
    }
    const found: string[] = [];
    for (const f of handlers) {
      for (const read of rawPairingHoleReads(readSource(f))) found.push(`${f}: ${read}`);
    }
    expect(found, "a pairing's raw holes are read where the closeout is not applied").toEqual([]);
  });
});
