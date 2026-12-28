import { describe, expect, it, vi } from "vitest";

/**
 * THE SAME AGAIN MOVES NOTHING, AND A CHANGE IS A CHANGE (the whole read of K3, M5, 28 Dec 2026).
 *
 * `sameResultsUnderAwards` is the one compare of what the prizes stood on before a save and after it. It is asked by every
 * door that writes a result, so each of its ways out has a row here, worked by hand from what `resultsUnderAwards` answers:
 * six parts, the last of them the round's stored handicaps, one row a player:
 *
 *     [player, frozen, the committee's figure, strokes for par, allowance]
 *
 * By hand, for one player, Ann, on a card that does not change:
 *   the round had not frozen her, and a card saved freezes her at 10        no change: the freeze writes down what she played off
 *   she had no row at all, and a card saved gives her one frozen at 10      no change, for the same reason
 *   the committee's figure goes from none to 18, frozen or not              a change: it is another net score
 *   frozen at 10 and now frozen at 12, or at another allowance              a change
 *   frozen at 10 and now released, or her row gone                          a change: what the prize stood on is not there
 *   an answer kept from before the handicaps were part of it (five parts)   another answer, unless it is the same text
 */
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const { sameResultsUnderAwards } = await import("@/lib/services/confirm-again");

type Stored = [player: string, frozen: number | null, committee: number | null, parStrokes: number | null, allowance: number | null];
const CARDS = [["Ann", [4, 4, 5]], ["Bea", [5, 4, 4]]];
/** What `resultsUnderAwards` answers: own cards, side cards, matches, match cards, the card scored on, the stored handicaps. */
const answer = (handicaps: Stored[], cards: unknown = CARDS) => JSON.stringify([cards, [], [], [], "4,4,4|1,2,3", handicaps]);
/** The same, as it was kept before the handicaps were part of it. */
const older = (cards: unknown = CARDS) => JSON.stringify([cards, [], [], [], "4,4,4|1,2,3"]);

const NOT_FROZEN: Stored = ["Ann", null, null, null, null];
const AT_10: Stored = ["Ann", 10, null, 0, 100];
const BEA: Stored = ["Bea", 6, null, 0, 100];

describe("what a save left as it was", () => {
  it("the same text is the same", () => {
    expect(sameResultsUnderAwards(answer([AT_10, BEA]), answer([AT_10, BEA]))).toBe(true);
    expect(sameResultsUnderAwards(older(), older())).toBe(true);
  });

  it("a player frozen for the first time is no change", () => {
    expect(sameResultsUnderAwards(answer([NOT_FROZEN, BEA]), answer([AT_10, BEA]))).toBe(true);
  });

  it("a row that appears, frozen, is no change", () => {
    expect(sameResultsUnderAwards(answer([BEA]), answer([AT_10, BEA]))).toBe(true);
    expect(sameResultsUnderAwards(answer([]), answer([AT_10, BEA]))).toBe(true);
  });
});

describe("what a save changed", () => {
  it("the committee's figure, on a player the round had not frozen", () => {
    expect(sameResultsUnderAwards(answer([NOT_FROZEN, BEA]), answer([["Ann", null, 18, null, null], BEA]))).toBe(false);
    expect(sameResultsUnderAwards(answer([["Ann", null, 18, null, null], BEA]), answer([["Ann", null, 16, null, null], BEA]))).toBe(false);
  });

  it("the committee's figure, on a row that appears with it", () => {
    expect(sameResultsUnderAwards(answer([BEA]), answer([["Ann", 18, 18, 0, 100], BEA]))).toBe(false);
  });

  it("the committee's figure taken away with the row", () => {
    expect(sameResultsUnderAwards(answer([["Ann", null, 18, null, null], BEA]), answer([BEA]))).toBe(false);
  });

  it("a frozen figure, or anything frozen with it", () => {
    expect(sameResultsUnderAwards(answer([AT_10, BEA]), answer([["Ann", 12, null, 0, 100], BEA]))).toBe(false);
    expect(sameResultsUnderAwards(answer([AT_10, BEA]), answer([["Ann", 10, null, 1, 100], BEA]))).toBe(false);
    expect(sameResultsUnderAwards(answer([AT_10, BEA]), answer([["Ann", 10, null, 0, 95], BEA]))).toBe(false);
  });

  it("a row frozen before and released", () => {
    expect(sameResultsUnderAwards(answer([AT_10, BEA]), answer([NOT_FROZEN, BEA]))).toBe(false);
  });

  it("a row frozen before and gone", () => {
    expect(sameResultsUnderAwards(answer([AT_10, BEA]), answer([BEA]))).toBe(false);
  });

  it("a score, with every handicap as it was", () => {
    expect(sameResultsUnderAwards(answer([AT_10, BEA]), answer([AT_10, BEA], [["Ann", [4, 4, 4]], ["Bea", [5, 4, 4]]]))).toBe(false);
    // And a first freeze beside it does not hide it.
    expect(sameResultsUnderAwards(answer([NOT_FROZEN, BEA]), answer([AT_10, BEA], [["Ann", [4, 4, 4]], ["Bea", [5, 4, 4]]]))).toBe(false);
  });
});

describe("an answer of another shape", () => {
  it("one kept before the handicaps were part of it is another answer than one with them, either way round", () => {
    expect(sameResultsUnderAwards(older(), answer([AT_10, BEA]))).toBe(false);
    expect(sameResultsUnderAwards(answer([AT_10, BEA]), older())).toBe(false);
    expect(sameResultsUnderAwards(older(), answer([]))).toBe(false);
  });

  it("two of the older shape that differ are different", () => {
    expect(sameResultsUnderAwards(older(), older([["Ann", [4, 4, 4]]]))).toBe(false);
  });

  it("text that is no list is the same only as itself", () => {
    expect(sameResultsUnderAwards("x", "x")).toBe(true);
    expect(sameResultsUnderAwards("x", "y")).toBe(false);
    expect(sameResultsUnderAwards("x", answer([AT_10]))).toBe(false);
  });
});
