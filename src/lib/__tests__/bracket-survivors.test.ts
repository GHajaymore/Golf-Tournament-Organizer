import { describe, it, expect } from "vitest";
import {
  BRACKET_MODES,
  bracketFinishOrder,
  bracketFinishOrderAll,
  buildBracket,
  drawBrackets,
  plateField,
  isBracketMode,
  knockoutProgress,
  pickQualifiers,
  seedOrder,
  splitBrackets,
  stillInTheDraw,
  winnerOfWords,
  type BracketMatch,
  type BracketSlot,
  type BracketView,
} from "@/lib/domain/bracket";
import type { RankedPlayer } from "@/lib/domain/standings";
import type { Player } from "@/lib/domain/types";

/**
 * J49 — MUTANTS THE BRACKET TESTS LET LIVE (7 Dec 2026).
 *
 * Each case below breaks a behaviour of `bracket.ts` that the suite did not notice, worked from the draw
 * itself (who plays whom, who is out, who is placed where) with hand-built players and hand-built views,
 * never from the code's own expressions. Mutants that no input can tell from the real function are named at
 * the foot of this file.
 */

const player = (id: string, handicap = 0): Player => ({ id, name: `Zz ${id}`, handicap, seed: 0 });
const players = (...ids: string[]): Player[] => ids.map((id, i) => ({ ...player(id), seed: i + 1 }));

const slot = (id: string | null, name = id ?? "TBD"): BracketSlot => ({ playerId: id, seed: null, name });
const tie = (round: number, i: number, a: string | null, b: string | null, winnerId: string | null = null): BracketMatch => ({
  key: `winners-${round}-${i}`,
  roundIndex: round,
  matchIndex: i,
  a: slot(a),
  b: slot(b),
  winnerId,
});
const view = (rounds: BracketMatch[][], champion: string | null = null): BracketView => ({
  kind: "winners",
  rounds: rounds.map((matches, r) => ({ label: `Round ${r + 1}`, roundIndex: r, matches })),
  champion: champion ? slot(champion) : null,
});

describe("the modes an organizer may pick (J49)", () => {
  it("accepts exactly the four modes and nothing else", () => {
    for (const m of ["single", "split", "plate", "flights"]) expect(isBracketMode(m), m).toBe(true);
    for (const m of ["", "Single", "flight", "consolation", "winners", " single"]) expect(isBracketMode(m), `"${m}"`).toBe(false);
  });

  it("lists them with the words the picker shows", () => {
    expect(BRACKET_MODES.map((m) => [m.key, m.label])).toEqual([
      ["single", "One bracket"],
      ["split", "Two flights"],
      ["plate", "Main + plate"],
      ["flights", "Several flights"],
    ]);
    for (const m of BRACKET_MODES) expect(m.blurb.length, `${m.key} has a sentence`).toBeGreaterThan(40);
  });
});

describe("who is in which bracket (J49)", () => {
  const six = players("zz-1", "zz-2", "zz-3", "zz-4", "zz-5", "zz-6");

  it("one bracket and several flights both draw everybody into the one main draw, with no second", () => {
    for (const mode of ["single", "flights"] as const) {
      const d = drawBrackets(six, mode);
      expect(d.main, mode).toEqual(six);
      expect(d.second, mode).toEqual([]);
      expect(d.mainLabel, mode).toBe("Main draw");
      expect(d.secondLabel, mode).toBe("");
    }
  });

  it("a plate keeps everybody in the main draw and fills the second from the first round's losers only", () => {
    const losers = [six[4], six[5]];
    const d = drawBrackets(six, "plate", losers);
    expect(d).toEqual({ main: six, second: losers, mainLabel: "Main draw", secondLabel: "Plate" });
    expect(drawBrackets(six, "plate").second).toEqual([]);
  });

  it("two flights split the qualifiers in half by rank, the odd one into Flight A", () => {
    const d = drawBrackets(six, "split");
    expect(d.main.map((p) => p.id)).toEqual(["zz-1", "zz-2", "zz-3"]);
    expect(d.second.map((p) => p.id)).toEqual(["zz-4", "zz-5", "zz-6"]);
    expect([d.mainLabel, d.secondLabel]).toEqual(["Flight A", "Flight B"]);
    const odd = drawBrackets(six.slice(0, 5));
    expect(odd.main.map((p) => p.id)).toEqual(["zz-1", "zz-2", "zz-3"]);
    expect(odd.second.map((p) => p.id)).toEqual(["zz-4", "zz-5"]);
  });

  it("splitBrackets is the two-flight split under its older names", () => {
    const s = splitBrackets(six.slice(0, 5));
    expect(s.winners.map((p) => p.id)).toEqual(["zz-1", "zz-2", "zz-3"]);
    expect(s.consolation.map((p) => p.id)).toEqual(["zz-4", "zz-5"]);
  });

  const ranked = (id: string, rank: number): RankedPlayer => ({ player: player(id), stats: {} as RankedPlayer["stats"], rank });

  it("picks the top N of each group, then lists them in overall order", () => {
    const groups = [
      [ranked("zz-a1", 1), ranked("zz-a2", 2), ranked("zz-a3", 3)],
      [ranked("zz-b1", 1), ranked("zz-b2", 2), ranked("zz-b3", 3)],
    ];
    const overall = ["zz-b1", "zz-a1", "zz-b3", "zz-a2", "zz-a3", "zz-b2"].map((id, i) => ranked(id, i + 1));
    // two from each group: b1, a1, a2, b2 — in overall order, with the third of each group left out
    expect(pickQualifiers(groups, 2, overall).map((p) => p.id)).toEqual(["zz-b1", "zz-a1", "zz-a2", "zz-b2"]);
    expect(pickQualifiers(groups, 1, overall).map((p) => p.id)).toEqual(["zz-b1", "zz-a1"]);
  });
});

describe("how far a knockout has got (J49)", () => {
  it("a draw with no rounds has no ties and does not fall over", () => {
    expect(knockoutProgress(view([]))).toEqual({ decided: 0, total: 0 });
    expect(stillInTheDraw(view([]))).toEqual({ stillIn: 0, drawn: 0 });
  });

  it("a draw is drawn once ANY first-round tie has somebody in it, and an empty tie beside it is not played", () => {
    // one real tie decided, and one place nobody can stand in
    const v = view([[tie(0, 0, "zz-a", "zz-b", "zz-a"), tie(0, 1, null, null)], [tie(1, 0, "zz-a", null)]]);
    expect(knockoutProgress(v)).toEqual({ decided: 1, total: 2 });
  });

  it("a first round of byes only still counts the later ties: a bye is not a tie, the final is", () => {
    const v = view([[tie(0, 0, "zz-a", null, "zz-a")], [tie(1, 0, "zz-a", null)]]);
    expect(knockoutProgress(v)).toEqual({ decided: 0, total: 1 });
  });

  it("counts who is still in as the players drawn less the ties decided, over every draw", () => {
    // eight in the draw: 1 v 8, 4 v 5, 3 v 6, 2 v 7; two ties decided
    const eight = buildBracket("winners", players("zz-1", "zz-2", "zz-3", "zz-4", "zz-5", "zz-6", "zz-7", "zz-8"), {
      "winners-0-0": "zz-1",
      "winners-0-1": "zz-4",
    });
    expect(stillInTheDraw(eight)).toEqual({ stillIn: 6, drawn: 8 });
    // a second draw of four with nothing played adds four drawn and four still in
    const four = buildBracket("consolation", players("zz-9", "zz-10", "zz-11", "zz-12"), {});
    expect(stillInTheDraw(eight, four)).toEqual({ stillIn: 10, drawn: 12 });
  });
});

describe("who lost in the opening round (J49)", () => {
  it("is nobody where there is no opening round", () => {
    expect(plateField(view([]), new Map())).toEqual([]);
  });

  it("keeps a place for a loser the player list does not know and for an undecided tie, and none for a bye", () => {
    const byId = new Map([["zz-b", player("zz-b")]]);
    const v = view([
      [
        tie(0, 0, "zz-a", "zz-b", "zz-a"), // zz-b lost, and is known
        tie(0, 1, "zz-c", "zz-d", "zz-c"), // zz-d lost, and is not in the list
        tie(0, 2, "zz-e", null, "zz-e"), // a bye
        tie(0, 3, "zz-f", "zz-g"), // not played
      ],
    ]);
    expect(plateField(v, byId).map((s) => ("waitingOn" in s ? "waiting" : s.id))).toEqual(["zz-b", "waiting", "waiting"]);
  });
});

describe("the places a finished knockout gives (J49)", () => {
  it("places a player once, where they first went out, when the same name was drawn twice", () => {
    // A is drawn at seeds 1 and 3 (a stored draw may list somebody twice and is never tidied).
    // Seed order for four: 1 v 4, 2 v 3. So A v C, and B v A.
    const field = [player("zz-a"), player("zz-b"), player("zz-a"), player("zz-c")];
    const v = buildBracket("winners", field, { "winners-0-0": "zz-a", "winners-0-1": "zz-b", "winners-1-0": "zz-b" });
    expect(v.champion?.playerId).toBe("zz-b");
    // zz-a is beaten in the first round (by zz-b) and again in the final, and counts once, third: not also second.
    expect(bracketFinishOrder(v).map((p) => [p.playerId, p.rank])).toEqual([
      ["zz-b", 1],
      ["zz-c", 3],
      ["zz-a", 3],
    ]);
  });

  it("reads only the ties that were played: an undecided tie places nobody", () => {
    const v = view([[tie(0, 0, "zz-x", "zz-y")], [tie(1, 0, "zz-c", "zz-d", "zz-c")]], "zz-c");
    expect(bracketFinishOrder(v).map((p) => [p.playerId, p.rank])).toEqual([
      ["zz-c", 1],
      ["zz-d", 2],
    ]);
  });

  it("places somebody who plays in two later draws once, below the first draw's players", () => {
    // three finished one-tie draws: A over B, X over Y, X over Z
    const one = (a: string, b: string) => buildBracket("winners", players(a, b), { "winners-0-0": a });
    const placed = bracketFinishOrderAll([one("zz-a", "zz-b"), one("zz-x", "zz-y"), one("zz-x", "zz-z")]);
    // the second draw sits below the two of the first (3rd, 4th); zz-z lost in the third draw, below four already drawn (2 + 2 + 2)
    expect(placed.map((p) => [p.playerId, p.rank])).toEqual([
      ["zz-a", 1],
      ["zz-b", 2],
      ["zz-x", 3],
      ["zz-y", 4],
      ["zz-z", 6],
    ]);
  });

  it("gives the play-off for third to the player who won it, and only when that player was one of the two", () => {
    const four = buildBracket("winners", players("zz-1", "zz-2", "zz-3", "zz-4"), {
      "winners-0-0": "zz-1",
      "winners-0-1": "zz-2",
      "winners-1-0": "zz-1",
    });
    // semi-final losers are zz-4 and zz-3, both third
    expect(bracketFinishOrder(four).map((p) => [p.playerId, p.rank])).toEqual([
      ["zz-1", 1],
      ["zz-2", 2],
      ["zz-4", 3],
      ["zz-3", 3],
    ]);
    expect(bracketFinishOrder(four, "zz-3").map((p) => [p.playerId, p.rank])).toEqual([
      ["zz-1", 1],
      ["zz-2", 2],
      ["zz-3", 3],
      ["zz-4", 4],
    ]);
    // a winner who was not in the pair changes nothing
    expect(bracketFinishOrder(four, "zz-1").map((p) => p.rank)).toEqual([1, 2, 3, 3]);
    expect(bracketFinishOrder(four, null).map((p) => p.rank)).toEqual([1, 2, 3, 3]);
  });
});

describe("how a draw reads before a ball is struck (J49)", () => {
  it("names the place a first-round tie feeds, tie by tie, from the first to the last", () => {
    const v = buildBracket("winners", players("zz-1", "zz-2", "zz-3", "zz-4", "zz-5", "zz-6", "zz-7", "zz-8"), {});
    // first round by seed order: 1 v 8, 4 v 5, 3 v 6, 2 v 7
    const [semi0, semi1] = v.rounds[1].matches;
    expect([semi0.a.name, semi0.b.name]).toEqual(["Winner of Zz zz-1 v Zz zz-8", "Winner of Zz zz-4 v Zz zz-5"]);
    expect([semi1.a.name, semi1.b.name]).toEqual(["Winner of Zz zz-3 v Zz zz-6", "Winner of Zz zz-2 v Zz zz-7"]);
    // the final is waiting on two semi-finals, neither of which has two known players' names to give
    expect([v.rounds[2].matches[0].a.name, v.rounds[2].matches[0].b.name]).toEqual(["TBD", "TBD"]);
  });

  it("says nothing for a tie that is not between two known players", () => {
    expect(winnerOfWords(undefined)).toBe("");
    expect(winnerOfWords({ a: slot(null), b: slot("zz-b") })).toBe("");
    expect(winnerOfWords({ a: slot("zz-a"), b: slot(null) })).toBe("");
    expect(winnerOfWords({ a: slot("zz-a", "Zz Ann"), b: slot("zz-b", "Zz Bea") })).toBe("Winner of Zz Ann v Zz Bea");
  });

  it("gives a seed order exactly as long as the size asked for", () => {
    expect(seedOrder(6)).toHaveLength(6);
    expect(seedOrder(2)).toEqual([1, 2]);
    expect(seedOrder(4)).toEqual([1, 4, 2, 3]);
  });
});

/**
 * MUTANTS NAMED EQUIVALENT (J49) — survivors no input can tell from the real function.
 *
 *  - L188 `mode = "split"` -> `""` and L225 `"split"` -> `""`: any value that is not single, flights or
 *    plate falls through to the split, so the default and the named mode give the same answer.
 *  - L243 `!m.a.playerId || !m.b.playerId` (mutated to `&&` or to false): a bye has no loser, but the line
 *    after it, `byId.get(loserId)`, is then asked for a loser of `null`, which no map holds, and `if (p)`
 *    drops it. Two guards in a row for one fact. (The second, `if (p)`, matters for a loser the list does not
 *    know, and is killed above.)
 *  - L376 `third.length === 2 &&` -> true: a third place of one (a draw of three) changed to 3 -> 3, or
 *    a play-off winner who is not in the third at all, change nothing.
 *  - L374 `if (thirdPlaceWinnerId)` -> true: with no winner `third.some(...)` is false, nothing moves.
 *  - L269 `let order = [1, 2]` -> `[]`: the doubling loop never ends (a Stryker timeout), which no assertion fails.
 *  - L606 `entrants < size` -> true / `<=`, `playing < sittingOut` -> `<=`: past a full sheet the number
 *    sitting out is negative, and at a full sheet it is zero, so `playing < sittingOut` is already false;
 *    equality (3N = 2S) never falls on a power of two, as `hasPreliminaryRound`'s own note says.
 *  - L649 `if (!stored) return null` -> false: an unset winner is `undefined` and a slot's id is a string or
 *    `null`; `undefined === null` is false, so the next line answers null all the same.
 *  - L696 `bye = false` -> true: every caller that passes a null place passes `bye` itself; the only call
 *    with the default has a real player id.
 *  - L702 `p ? p.name : "—"`: a slot's id always comes from the seeded list the map was made from.
 *  - L741 `else if (bId && !aId)`: the seed order pairs each seed with a lower-numbered one first, so the
 *    place that is missing is always the second of its pair; the first is never missing alone.
 *  - L506 `!json` -> false and L509 `!Array.isArray(arr)` -> false in `parseBracketDraw`: an empty string, an
 *    object, a number, a string or `null` each make the next statement (`JSON.parse`, `arr.filter`) throw,
 *    and the `catch` answers null, as the guard did.
 *  - L798 and L799 `?.` removed: a bracket always has at least one round, and its last round one match.
 */
