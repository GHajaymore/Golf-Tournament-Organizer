import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * A LEAGUE PAIRING'S HOLES ARE READ UP TO ITS CLOSEOUT, IN ONE PLACE
 * (foundation audit S3, 6 Dec 2026; fixed as N-S3, 11 Dec).
 *
 * Rule 3.2a(3): what is played after a match is won is not part of it. The points
 * (`pairingPoints`) cut a card at its closeout, and until this change the league table's
 * holes-won / holes-lost countback walked the raw card, so the two disagreed about
 * the same four-ball (36 holes won against 20 points' worth).
 *
 * The rules take the whole pairing (`pairingHolesWon(p)`, `finishedPairingPoints(p, system)`), so where it went off,
 * the closed round and a forfeit travel with the holes. A pairing's `.holes` on its own may only be handed to the
 * functions that draw the match line: `matchIsOver`, `resolveMatch`, `countedHoles`. Anything else (a loop, a
 * filter, an index) reads the whole card, and is refused. The files swept are those that handle league pairings,
 * found by what they mention.
 *
 * And a SCREEN never works a pairing's points: the service hands each one its `points` and `finished`, so a row
 * cannot disagree with the meeting's total above it (8 Dec 2026: a row read 2.00 under a header of 2.50).
 */

const ALLOWED = /\b(?:matchIsOver|resolveMatch|countedHoles)\(\s*(?:p|pairing|pr)\.holes\b/g;
const RAW = /\b(?:p|pairing|pr)\.holes\b/g;
/** A screen working a pairing's points for itself. */
const POINTS_ON_A_SCREEN = /\b(?:pairingPoints|finishedPairingPoints|meetingPoints)\s*\(/g;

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
    expect(rawPairingHoleReads("pairingHolesWon(p).a")).toEqual([]);
    // Taken apart, the holes lose where the match went off: hand the pairing over whole.
    expect(rawPairingHoleReads("pairingHolesWon({ holes: p.holes, startHole: 1, rule })")).toEqual(["p.holes"]);
    expect("const [a, b] = finishedPairingPoints(p, system);".match(POINTS_ON_A_SCREEN)).toHaveLength(1);
    expect("const [a, b] = p.points;".match(POINTS_ON_A_SCREEN)).toBeNull();
    expect(rawPairingHoleReads("matchIsOver(p.holes) && resolveMatch(p.holes)")).toEqual([]);
  });

  it("no file that handles league pairings walks a raw card", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const handlers = sources("src").filter((f) => /\bpairingPoints\b|\bPairingResult\b|\bleagueMeetings\b|\bLeagueMeeting\b|\bTeamMatchPairing\b/.test(readSource(f)))
      // The rule's own home, where the holes are cut.
      .filter((f) => f !== "src/lib/domain/league-meeting.ts");
    // The sweep must have found the places it exists for.
    for (const must of ["src/lib/services/league.ts", "src/lib/domain/team-match-standings.ts", "src/components/LeagueMeetings.tsx"]) {
      expect(handlers, `${must} is not in the swept set`).toContain(must);
    }
    const found: string[] = [];
    for (const f of handlers) {
      const src = readSource(f);
      for (const read of rawPairingHoleReads(src)) found.push(`${f}: ${read}`);
      if (!/^src\/(?:components|app)\//.test(f)) continue;
      for (const call of src.match(POINTS_ON_A_SCREEN) ?? []) found.push(`${f}: ${call}`);
    }
    expect(found, "a pairing's raw holes are read where the closeout is not applied").toEqual([]);
  });
});
