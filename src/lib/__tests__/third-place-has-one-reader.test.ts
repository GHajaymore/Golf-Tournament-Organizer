import { describe, it, expect, vi } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { readSource } from "./source";

vi.mock("server-only", () => ({}));

import { finishingPositions } from "../services/finish-order";
import { thirdPlaceCard, thirdPlaceFrom } from "../domain/knockout-ties";
import { playsOffForThird } from "../domain/third-place";
import type { BracketView } from "../domain/bracket";

/**
 * THE PLAY-OFF FOR THIRD HAS ONE READER.
 *
 * `finish-order.ts` used to parse the play-off's card itself and trust
 * `resolveMatch(holes).complete`, which is the "arranged is not happened" read:
 * it was right only because `createThirdPlaceMatch` pads the card, and an empty
 * "[]" resolved to a halved match that happened to count as no winner. It now
 * asks `thirdPlaceCard`, the reader the console uses, so the honours board and
 * the season table cannot place 3rd and 4th differently from the screen.
 *
 * Each cell below is worked from the Rules by hand. Four semi-finalists: P1
 * beat S1 in one semi, P2 beat S2 in the other, P1 won the final. S1 and S2
 * share third (3, 3) until the play-off between them (S1 is side A, S2 side B)
 * is settled; only a SETTLED play-off with a winner moves anybody, to 3rd and 4th.
 */

const slot = (playerId: string | null, name: string) => ({ playerId, seed: null, name });

function view(): BracketView {
  const m = (key: string, roundIndex: number, matchIndex: number, a: string, b: string, winner: string) => ({
    key,
    roundIndex,
    matchIndex,
    a: slot(a, a.toUpperCase()),
    b: slot(b, b.toUpperCase()),
    winnerId: winner,
  });
  return {
    kind: "winners",
    rounds: [
      { label: "Semi-finals", roundIndex: 0, matches: [m("w-0-0", 0, 0, "p1", "s1", "p1"), m("w-0-1", 0, 1, "p2", "s2", "p2")] },
      { label: "Final", roundIndex: 1, matches: [m("w-1-0", 1, 0, "p1", "p2", "p1")] },
    ],
    champion: slot("p1", "P1"),
  };
}

type Hole = "A" | "B" | "H" | null;
const pad = (played: Hole[], n = 18): Hole[] => Array.from({ length: n }, (_, i) => played[i] ?? null);
const run = (from: number, to: number, v: Hole): Hole[] => Array.from({ length: to - from + 1 }, () => v);

interface PlayOff {
  holes: string;
  forfeitedBy?: string | null;
}

function stateWith(p: PlayOff | null) {
  const matches = p
    ? [{ id: "tp", round: 0, playerAId: "s1", playerBId: "s2", holes: p.holes, forfeitedBy: p.forfeitedBy ?? null, scoreStatus: "pending" }]
    : [];
  return {
    brackets: { draws: null, winners: view(), consolation: { kind: "consolation", rounds: [], champion: null } as BracketView },
    matches,
    stages: [{ type: "Bracket Stage" }],
    event: { status: "live", completedAt: null },
    players: [],
    isStroke: false,
    strokeStandings: [],
    overall: [],
  } as unknown as Parameters<typeof finishingPositions>[0];
}

const rankOf = (state: ReturnType<typeof stateWith>, id: string) => finishingPositions(state).find((p) => p.playerId === id)?.rank;

/** [name, play-off, who won it ("" = nobody), cell says it is DECIDED]. */
const cells: Array<[string, PlayOff | null, "s1" | "s2" | "", boolean]> = [
  // Hole 1 and 2 to A, 15 halved, 18th unplayed: A is 2 up with 1 to play, 2&1.
  ["won 2&1", { holes: JSON.stringify(pad([...run(1, 2, "A"), ...run(3, 17, "H")])) }, "s1", true],
  // Seventeen halved and B takes the 18th: B wins 1 up on the last green.
  ["won on the 18th", { holes: JSON.stringify(pad([...run(1, 17, "H"), "B"])) }, "s2", true],
  // Every hole halved: nobody is separated, the two stay sharing third.
  ["halved after 18", { holes: JSON.stringify(pad(run(1, 18, "H"))) }, "", true],
  // A concession before a ball is hit still settles it: S1 concedes, S2 is third.
  ["conceded before a ball is hit", { holes: JSON.stringify(pad([])), forfeitedBy: "s1" }, "s2", true],
  // S2 concedes on the 12th with 11 holes played and A behind: A is third.
  ["conceded on the 12th", { holes: JSON.stringify(pad([...run(1, 6, "B"), ...run(7, 11, "H")])), forfeitedBy: "s2" }, "s1", true],
  // One hole won of eighteen is a match under way, not a result.
  ["one hole played", { holes: JSON.stringify(pad(["A"])) }, "", false],
  // An empty card was ARRANGED, not played: it must not read as a halved result.
  ["an empty card []", { holes: "[]" }, "", false],
  // Nine holes of A on an 18-hole match: 9 up, 9 to play, not over.
  ["nine holes of A on 18", { holes: JSON.stringify(pad(run(1, 9, "A"))) }, "", false],
  // A card nobody can read is not a finished match.
  ["unreadable JSON", { holes: "{not json" }, "", false],
  // A forfeit by somebody who is not in the match names no winner.
  ["a stale winner id", { holes: JSON.stringify(pad([])), forfeitedBy: "gone-player" }, "", true],
  // No play-off at all: the semi-finalists share third (flights and short fields).
  ["no play-off", null, "", false],
];

describe("the play-off for third: one table, both readers", () => {
  for (const [name, playOff, winner, decided] of cells) {
    it(name, () => {
      const state = stateWith(playOff);
      const s1 = rankOf(state, "s1");
      const s2 = rankOf(state, "s2");
      if (winner === "") {
        expect([s1, s2]).toEqual([3, 3]);
      } else {
        expect(rankOf(state, winner)).toBe(3);
        expect(rankOf(state, winner === "s1" ? "s2" : "s1")).toBe(4);
      }
      // The honours board and the console agree: the same card, the same answer.
      const card = thirdPlaceCard(state.matches, (id) => id, false, []);
      if (!playOff) {
        expect(card).toBeNull();
      } else {
        expect(card?.winnerId).toBe(winner);
        expect(card?.state === "decided").toBe(decided);
      }
      // Nobody else is moved by the play-off.
      expect(rankOf(state, "p1")).toBe(1);
      expect(rankOf(state, "p2")).toBe(2);
    });
  }
});

/**
 * THREE FLIGHTS OF FOUR (T6, 11 Dec 2026), by hand. Each flight is its own knockout, so in each the two beaten
 * semi-finalists share third: the Championship flight 1 2 3 3, the first flight 5 6 7 7, the second 9 10 11 11. A
 * play-off row left from before the field was divided (made out of the first flight's semi-finals alone, and WON)
 * moves nobody, and is no card on Score entry.
 */
describe("a knockout in three flights has no play-off for third, whatever row is left over", () => {
  const flight = (i: number) => {
    const v = JSON.parse(JSON.stringify(view()).replaceAll('"p1"', `"f${i}p1"`).replaceAll('"p2"', `"f${i}p2"`).replaceAll('"s1"', `"f${i}s1"`).replaceAll('"s2"', `"f${i}s2"`)) as BracketView;
    return { label: `Flight ${i}`, view: v };
  };
  const leftOver = [{ id: "tp", round: 0, playerAId: "f1s1", playerBId: "f1s2", holes: JSON.stringify(pad(run(1, 10, "A"))), forfeitedBy: null, scoreStatus: "pending" }];
  const state = () => {
    const draws = [flight(1), flight(2), flight(3)];
    return { ...stateWith(null), matches: leftOver, brackets: { draws, winners: draws[0].view, consolation: draws[1].view } } as unknown as Parameters<typeof finishingPositions>[0];
  };

  it("every flight's beaten semi-finalists share third in their own flight", () => {
    const rank = new Map(finishingPositions(state()).map((p) => [p.playerId, p.rank]));
    const order = [1, 2, 3].map((i) => ["p1", "p2", "s1", "s2"].map((p) => rank.get(`f${i}${p}`)));
    expect(order).toEqual([[1, 2, 3, 3], [5, 6, 7, 7], [9, 10, 11, 11]]);
  });

  it("the row is no card in flights, and is one in a single draw (CONTROL)", () => {
    expect(thirdPlaceCard(leftOver, (id) => id, true, [])).toBeNull();
    expect(thirdPlaceCard(leftOver, (id) => id, false, [])?.winnerId).toBe("f1s1");
    expect(thirdPlaceFrom(leftOver, true, [])).toBeNull();
    expect(thirdPlaceFrom(leftOver, false, [])?.decided).toBe(true);
  });

  it("the switch plays off for third in one draw and never in flights", () => {
    expect([playsOffForThird(true, false), playsOffForThird(true, true), playsOffForThird(false, false)]).toEqual([true, false, false]);
  });
});

describe("no second reader of a match result in the finishing order", () => {
  /** The sweep: a `resolveMatch(` call, or a `.complete` read, in source. */
  const second = (src: string) => /\bresolveMatch\s*\(/.test(src) || /\.complete\b/.test(src);

  it("finish-order.ts neither calls resolveMatch nor reads .complete", () => {
    expect(second(readSource("src/lib/services/finish-order.ts"))).toBe(false);
  });

  it("CONTROL: the sweep does find both reads in a fixture", () => {
    expect(second("const r = resolveMatch(holes); if (!r.complete) return null;")).toBe(true);
    expect(second("if (!resolveMatch(JSON.parse(m.holes)).complete) return null;")).toBe(true);
    expect(second("const ok = storedMatchIsOver(m);")).toBe(false);
  });

  it("CONTROL: readSource sees the file (it is not an empty read passing a not-found)", () => {
    expect(readdirSync(join(__dirname, "..", "services"))).toContain("finish-order.ts");
    expect(readSource("src/lib/services/finish-order.ts")).toMatch(/thirdPlaceCard\(/);
  });
});
