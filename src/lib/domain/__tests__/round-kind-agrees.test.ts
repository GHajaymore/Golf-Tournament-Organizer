import { describe, it, expect } from "vitest";
import { tournamentStatus, type RoundFacts } from "../tournament-status";
import { closingKind } from "../closing-words";
import { FAMILIES, FAMILY_FIXTURES, facts, launched, round } from "./tournament-facts-fixtures";

/**
 * "A ROUND OF MATCHES" IS ONE ANSWER, ASKED OF THE STAGE (B142, B148).
 *
 * The status track's `StatusRound.kind` and the scoring window's `closingKind(stage)` both call `playedAsMatches`,
 * so they cannot disagree, and a round's kind is how it is PLAYED, never whether fixtures are drawn yet. Worked here
 * from the Rules' own split: a round decided hole by hole between sides (match play, a knockout tie, a cup session)
 * is matches; a medal or Stableford round is cards.
 *
 * Asserted: every fixture family, in the shape it is held and again with its fixtures drawn, agrees with
 * `closingKind`; and the cases that matter singly: the four match kinds with nothing drawn (cup session, round robin,
 * single match, knockout), a drawn match round, a stroke round, and a stroke round that has match rows (still stroke).
 */
function stageOf(r: RoundFacts) {
  return { type: r.type, format: r.format, scoringBasis: r.stableford ? "stableford" : "gross", scoreInput: null, matchKeptBy: null };
}

describe("the status track and the scoring window agree on which rounds are rounds of matches (B142)", () => {
  for (const family of FAMILIES) {
    for (const drawn of [false, true]) {
      it(`${family}${drawn ? ", fixtures drawn" : ""}: StatusRound.kind is match exactly when closingKind says match`, () => {
        const f = launched(FAMILY_FIXTURES[family]());
        const rounds = f.rounds.map((r) =>
          drawn && (r.drawsPairings || r.type === "Single Match Stage" || r.type === "Team Session") ? { ...r, matches: Math.max(r.matches, 4) } : r,
        );
        const st = tournamentStatus({ ...f, rounds });
        expect(st.rounds.length).toBe(rounds.length);
        for (const sr of st.rounds) {
          const r = rounds.find((x) => x.id === sr.id)!;
          expect(sr.kind === "match", `${family} ${r.label} (${r.type}, ${r.format}, matches ${r.matches})`).toBe(closingKind(stageOf(r)) === "match");
        }
      });
    }
  }
});

describe("a round's kind is how it is PLAYED, not whether matches are drawn yet (B148)", () => {
  const CASES: Array<{ name: string; type: string; format: string; matches: number; kind: "match" | "stroke" }> = [
    { name: "cup session, none drawn", type: "Team Session", format: "Four-Ball", matches: 0, kind: "match" },
    { name: "round robin, none drawn", type: "Round Robin", format: "Match Play", matches: 0, kind: "match" },
    { name: "single match, none drawn", type: "Single Match Stage", format: "Match Play", matches: 0, kind: "match" },
    { name: "knockout before the draw", type: "Bracket Stage", format: "Match Play", matches: 0, kind: "match" },
    { name: "drawn match round", type: "Round Robin", format: "Match Play", matches: 6, kind: "match" },
    { name: "stroke round", type: "Stroke Play Round", format: "Stroke Play", matches: 0, kind: "stroke" },
    { name: "stroke round that has match rows", type: "Stroke Play Round", format: "Stroke Play", matches: 4, kind: "stroke" },
  ];
  for (const c of CASES) {
    it(`${c.name}: StatusRound.kind is ${c.kind}, and closingKind agrees`, () => {
      const f = launched(facts({ rounds: [round({ id: "r1", position: 0, type: c.type, format: c.format, matches: c.matches, teeSheetSaved: null })] }));
      expect(tournamentStatus(f).rounds[0].kind).toBe(c.kind);
      expect(closingKind(stageOf(f.rounds[0])) === "match").toBe(c.kind === "match");
    });
  }
});
