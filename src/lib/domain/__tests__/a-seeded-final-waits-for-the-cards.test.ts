import { describe, it, expect } from "vitest";
import {
  resolveSingleMatch,
  standingHeldBy,
  type FeedingRound,
  type SeededPlayer,
  type SingleMatchRule,
} from "@/lib/domain/single-match";
import { readSource } from "../../__tests__/source";

/**
 * GOLF PRO RULING 1 (8 Dec 2026): A SEEDED FINAL IS DRAWN ONLY OFF A FINAL STANDING.
 *
 * A round set to "first against second" drew its match off the board as it
 * stood — and a player counts as ranked on the board from hole 1
 * (`stroke-agg.ts`, right for a leaderboard). So with two players thru 3 and
 * the rest of the field on the course, "1st v 2nd" was drawn, Create this
 * match was live, and the match it made could not be taken back once its first
 * hole was played (Rule 20.2e(2): the qualifying is closed for a player when
 * they tee off in their first match).
 *
 * The standing is final when, in every round feeding it, every card is a
 * result (the cut's own question, `cutBlockers`), or for a match round every
 * match is over — or the committee has closed the round. The cases are the
 * ruling's, numbered as it numbers them.
 */

const RULE_1V2: SingleMatchRule = { kind: "seeds", a: 1, b: 2 };

/** Invented players; opaque ids. */
const ANN = { id: "q7", name: "Ann" };
const BEA = { id: "c2", name: "Bea" };
const CAT = { id: "x9", name: "Cat" };
const at = (p: { id: string; name: string }, place: number): SeededPlayer => ({ ...p, place });

const PARS = new Array(18).fill(4);
const holes = (n: number) => JSON.stringify(PARS.map((p, i) => (i < n ? p : null)));
const card = (n: number, status: string) => ({ strokes: holes(n), status });
const BLANK = card(0, "entered");

const cards = (label: string, list: Array<{ strokes: string; status: string }>, closed = false): FeedingRound => ({
  label,
  closed,
  kind: "cards",
  cards: list,
});

/** A committee that approves cards (the default), and one where a signed card is the result. */
const STAFF = true;
const PLAYERS = false;

const resolve = (standing: SeededPlayer[], standingHeld: string, rule: SingleMatchRule = RULE_1V2) =>
  resolveSingleMatch(rule, { standing, standingHeld, winnerOfStage: () => null, fieldIds: standing.map((s) => s.id) });

describe("ruling 1: the standing a seeded final reads must be final", () => {
  it("case 1: two players thru 3 and the rest out: held, the reason counts the cards and names the round", () => {
    const held = standingHeldBy([cards("Round 1", [card(3, "entered"), card(3, "entered"), BLANK, BLANK])], STAFF);
    expect(held).toMatch(/^2 cards are still out in Round 1 \(2 need your approval\)\./);
    const r = resolve([at(ANN, 1), at(BEA, 2)], held);
    expect(r.pairing, "a final was drawn off two players thru 3").toBeNull();
    expect(r.problem.startsWith(held)).toBe(true);
  });

  it("case 2 (CONTROL): every card a result: nothing holds it, and the pairing is made", () => {
    const held = standingHeldBy([cards("Round 1", [card(18, "approved"), card(18, "approved"), card(18, "approved")])], STAFF);
    expect(held).toBe("");
    expect(resolve([at(ANN, 1), at(BEA, 2), at(CAT, 3)], held).pairing).toEqual({ playerAId: ANN.id, playerBId: BEA.id });
  });

  it("case 2, where players sign: a certified card is the result; an unsigned one still holds", () => {
    expect(standingHeldBy([cards("Round 1", [card(18, "certified"), card(18, "certified")])], PLAYERS)).toBe("");
    expect(standingHeldBy([cards("Round 1", [card(18, "certified"), card(18, "entered")])], PLAYERS)).toMatch(
      /^1 card is still out in Round 1 \(1 hasn't been signed by the player\)/,
    );
    // Where a committee approves, signed is not yet a result.
    expect(standingHeldBy([cards("Round 1", [card(18, "certified")])], STAFF)).toMatch(/^1 card is still out/);
  });

  it("case 4: one card with 12 holes and no mark holds the draw open", () => {
    const held = standingHeldBy([cards("Round 1", [card(18, "approved"), card(18, "approved"), card(12, "entered")])], STAFF);
    expect(held).toMatch(/^1 card is still out in Round 1/);
  });

  it("case 5: a blank card (never started) does not hold the draw", () => {
    expect(standingHeldBy([cards("Round 1", [card(18, "approved"), card(18, "approved"), BLANK])], STAFF)).toBe("");
  });

  it("a round nobody has a card in yet is not finished either", () => {
    expect(standingHeldBy([cards("Round 1", [BLANK, BLANK])], STAFF)).toMatch(/^No cards are in yet for Round 1\./);
  });

  it("case 6: 36-hole qualifying, round 1 complete and round 2 with one card out: held, naming Round 2", () => {
    const held = standingHeldBy(
      [
        cards("Round 1", [card(18, "approved"), card(18, "approved")]),
        cards("Round 2", [card(18, "approved"), card(9, "entered")]),
      ],
      STAFF,
    );
    expect(held).toMatch(/in Round 2/);
    expect(held).not.toMatch(/in Round 1 /);
  });

  it("a disputed card holds it, and says so", () => {
    expect(standingHeldBy([cards("Round 1", [card(18, "approved"), card(18, "disputed")])], STAFF)).toMatch(
      /^1 card is still out in Round 1 \(1 is disputed\)/,
    );
  });

  it("the committee closing the round releases it, whatever is still out", () => {
    expect(standingHeldBy([cards("Round 1", [card(3, "entered"), card(12, "entered")], true)], STAFF)).toBe("");
  });

  it("case 7: the pairing as it stands is shown, labelled provisional, and is no match", () => {
    const held = standingHeldBy([cards("Round 1", [card(3, "entered"), card(3, "entered")])], STAFF);
    const r = resolve([at(ANN, 1), at(BEA, 2), at(CAT, 3)], held);
    expect(r.pairing).toBeNull();
    expect(r.provisional).toEqual({ playerAId: ANN.id, playerBId: BEA.id });
    expect(r.problem).toContain("As it stands, provisionally: Ann v Bea.");
  });

  it("case 8: cards out AND a shared place at the line: the cards-out reason comes first, the tie after", () => {
    const held = standingHeldBy([cards("Round 1", [card(3, "entered")])], STAFF);
    const r = resolve([at(ANN, 1), at(BEA, 2), at(CAT, 2)], held);
    expect(r.pairing).toBeNull();
    expect(r.provisional ?? null).toBeNull();
    const cardsAt = r.problem.indexOf("still out");
    const tieAt = r.problem.indexOf("share 2nd place");
    expect(cardsAt).toBe(r.problem.indexOf(held) + held.indexOf("still out"));
    expect(tieAt, "the tie is not said once the cards are in").toBeGreaterThan(cardsAt);
  });

  it("case 9: a match-points standing waits until every match of the round is over; a dispute holds it", () => {
    const over = { holes: JSON.stringify(["A", "A", "A", "A", "A", "A", "A", "A", "A", "A", null, null, null, null, null, null, null, null]), disputed: false };
    const live = { holes: JSON.stringify(["A", "B", null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null]), disputed: false };
    const forfeit = { holes: "[]", forfeitedBy: "x", disputed: false };
    // A result in dispute reaches here held off the board (`onBoard`): no holes.
    const disputed = { holes: "[]", forfeitedBy: "", disputed: true };
    const rr = (matches: Extract<FeedingRound, { kind: "matches" }>["matches"], closed = false): FeedingRound => ({
      label: "Round 1",
      closed,
      kind: "matches",
      matches,
    });
    expect(standingHeldBy([rr([over, forfeit])], STAFF)).toBe("");
    expect(standingHeldBy([rr([over, live])], STAFF)).toMatch(/^1 match isn't over yet in Round 1\./);
    expect(standingHeldBy([rr([over, disputed])], STAFF)).toMatch(/^1 match isn't over yet in Round 1 \(1 is disputed\)\./);
    expect(standingHeldBy([rr([])], STAFF)).toMatch(/^No matches are drawn yet in Round 1\./);
    expect(standingHeldBy([rr([live, disputed], true)], STAFF)).toBe("");
  });

  it("cases 11 and 12: Two players I pick and the winners of earlier rounds never wait on the standing", () => {
    const held = "2 cards are still out in Round 1.";
    const standing = [at(ANN, 1), at(BEA, 2), at(CAT, 3)];
    const named = resolveSingleMatch(
      { kind: "named", a: BEA.id, b: CAT.id },
      { standing, standingHeld: held, winnerOfStage: () => null, fieldIds: standing.map((s) => s.id) },
    );
    expect(named.pairing).toEqual({ playerAId: BEA.id, playerBId: CAT.id });
    const winners: Record<string, string> = { s1: ANN.id, s2: CAT.id };
    const w = resolveSingleMatch(
      { kind: "stage-winners", a: "s1", b: "s2" },
      { standing, standingHeld: held, winnerOfStage: (id) => winners[id] ?? null, fieldIds: standing.map((s) => s.id) },
    );
    expect(w.pairing).toEqual({ playerAId: ANN.id, playerBId: CAT.id });
  });
});

describe("one rule: the cut's", () => {
  it("asks the cut's own answer (`cutBlockers`) and keeps no copy of it", () => {
    const src = readSource("src", "lib", "domain", "single-match.ts");
    expect(src).toMatch(/import \{[^}]*\bcutBlockers\b[^}]*\} from "\.\/cut-ready"/);
    expect(src).toContain("cutBlockers(round.cards, staffApproves)");
    // No second reading of which card is final.
    expect(src).not.toMatch(/"approved"|"certified"/);
  });

  it("the service hands the resolver the hold, not an empty string", () => {
    const src = readSource("src", "lib", "services", "single-match.ts");
    expect(src).toContain("standingHeldBy(rounds,");
    expect(src).toMatch(/^\s*standingHeld,\s*$/m);
  });
});
