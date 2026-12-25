import { describe, expect, it } from "vitest";
import { judgeSave, orderOfTheWhole, ownLaterScore, readSends, sendsColumn, sendsOfAMovedCard, sendsOfANewCard, withTheCardsPresses, type Page } from "@/lib/domain/save-order";

/**
 * A MATCH KEPT ON STROKE CARDS, AND A TAP THAT ARRIVES LATE (cases 19c and 22, the late tap, 25 Dec 2026).
 *
 * Two parts, and the fault the first design of the second had. A tap is judged beside the match's stroke cards, so that page's
 * later score on one of them makes the tap the older press (`withTheCardsPresses`). A card that moves a hole says so on its
 * match (`sendsOfAMovedCard`). The match holds nothing on a hole until both sides have a card, so a moved hole was stamped
 * with nothing, and a whole card in read as a Clear: the other side's first score was then refused as changed elsewhere. A
 * moved hole therefore says which Clear it was under, and is never one itself.
 *
 * Worked here on the rule alone, with three holes. The same on real rows: `a-late-save-on-real-rows.audit.test.ts`.
 */
const HOLES = 3;
const ZZ = "zzdesk.zzpage0001";
const OTHER = "zzdesk.zzpage0002";
const kept = (h: unknown[], p: unknown[] = []) => readSends(JSON.stringify({ h, p }), HOLES);
const page = (n: (number | null)[], seen = 0, key = ZZ): Page => ({ key, seen, n });
const NOTHING = readSends("", HOLES);

describe("a hole a stroke card moved is not a Clear", () => {
  it("the whole of one side's card in, the match holding nothing yet: the other side's card starts from nothing known", () => {
    const after = sendsOfAMovedCard({ match: NOTHING, no: 1, holds: [null, null, null], moved: [0, 1, 2] });
    expect(sendsOfANewCard(after).holes, "eighteen holes moved read as a Clear, and the other side's first score is refused").toEqual([null, null, null]);
  });

  it("CONTROL: a Clear of the match, and a card begun after it starts from the Clear's number on every hole", () => {
    const cleared = kept([[4, null], [4, null], [4, null]]);
    expect(sendsOfANewCard(cleared).holes).toEqual([{ no: 4, value: null }, { no: 4, value: null }, { no: 4, value: null }]);
  });

  it("after a Clear, one side's first score: the other side's card still starts from the Clear, at the Clear's number", () => {
    const cleared = kept([[4, null], [4, null], [4, null]]);
    const after = sendsOfAMovedCard({ match: cleared, no: 5, holds: [null, null, null], moved: [0] });
    expect(sendsOfANewCard(after).holes).toEqual([{ no: 4, value: null }, { no: 4, value: null }, { no: 4, value: null }]);
  });

  it("a hole written since the Clear ends it: a card begun then starts from nothing known", () => {
    const written = kept([[5, "A"], [4, null], [4, null]]);
    expect(sendsOfANewCard(written).holes).toEqual([null, null, null]);
  });

  it("what a moved hole was under is kept in the column, and read back", () => {
    const after = sendsOfAMovedCard({ match: kept([[4, null], [2, "A"], 0]), no: 5, holds: [null, "A", null], moved: [0, 1] });
    const column = sendsColumn(after);
    expect(JSON.parse(column).h).toEqual([[5, null, 4], [5, "A", 0], 0]);
    expect(sendsColumn(readSends(column, HOLES))).toBe(column);
  });

  it("CONTROL: a stamp as it was always kept has two parts, and is stored as it was read", () => {
    const column = JSON.stringify({ h: [[4, null], [2, "A"], 0], p: [[ZZ, [1, 0, 0]]] });
    expect(sendsColumn(readSends(column, HOLES))).toBe(column);
  });

  it("a moved hole is no page's own any more, and a hole the card left alone is", () => {
    const after = sendsOfAMovedCard({ match: kept([[2, "A"], [2, "B"], 0], [[ZZ, [1, 2, 0]]]), no: 3, holds: ["A", "B", null], moved: [0] });
    expect(after.pages).toEqual([{ key: ZZ, last: [-1, 2, 0] }]);
    expect(after.holes[1]).toEqual({ no: 2, value: "B" });
  });
});

/**
 * A score typed on a stroke card, and Clear pressed before the club had answered: the match's hole had moved since the number the
 * page knew, and the person was told that the match had been changed elsewhere (25 Dec 2026). The page read the match at 7; its
 * own 6 on hole 1 moved the match to 8.
 */
describe("a Clear or a Final result after this page's own stroke score, not heard yet", () => {
  const moved = sendsOfAMovedCard({ match: kept([[7, null], [7, null], [7, null]]), no: 8, holds: [null, null, null], moved: [0] });
  const mine = kept([[8, 6], [7, null], [7, null]], [[ZZ, [3, 0, 0]]]);
  const theirs = (value: number | null) => kept([[8, value], [7, null], [7, null]], [[OTHER, [1, 0, 0]]]);
  const press = (cards: readonly ReturnType<typeof kept>[], match = moved, stored: (string | null)[] = [null, null, null]) =>
    orderOfTheWhole({ page: page([4, 4, 4], 7), press: 4, writeNo: 8, sends: match, stored, cards });

  it("goes: the only score on the hole is its own", () => {
    expect(press([mine])).toBe("next");
    expect(press([mine, theirs(null)]), "the other side's card holds nothing there").toBe("next");
  });

  it("CONTROL: the match alone cannot say whose it was, nor can another page's card", () => {
    expect(press([])).toBe("since");
    expect(press([theirs(5)])).toBe("since");
  });

  it("somebody else's score on the hole, on either card, is asked about", () => {
    expect(press([mine, theirs(5)]), "the other side's card").toBe("since");
    expect(press([kept([[9, 5], [7, null], [7, null]], [[ZZ, [-3, 0, 0]], [OTHER, [1, 0, 0]]])]), "written over its own on the same card").toBe("since");
  });

  it("a hole somebody TAPPED since is asked about, whatever its own card holds", () => {
    expect(press([mine], kept([[8, "A"], [7, null], [7, null]]), ["A", null, null])).toBe("since");
  });

  it("a hole that no longer holds what the card left there is asked about", () => {
    expect(press([mine], moved, ["B", null, null])).toBe("since");
  });
});

describe("a tap is judged beside the stroke cards of its match", () => {
  const card = kept([[2, 5], 0, 0], [[ZZ, [2, 0, 0]]]);

  it("case 19c: that page's later score on a card makes its held-up tap the older press: not written, and named", () => {
    const tap = page([1, null, null]);
    const judged = judgeSave({ page: tap, writeNo: 1, sends: withTheCardsPresses(NOTHING, [card], tap), sent: ["A", null, null], stored: [null, null, null], read: [null, null, null] });
    expect(judged).toEqual({ ok: true, write: [], took: [], notIn: [0] });
  });

  it("CONTROL: judged on the match's own record, the same tap is written over the later score", () => {
    const tap = page([1, null, null]);
    expect(judgeSave({ page: tap, writeNo: 1, sends: NOTHING, sent: ["A", null, null], stored: [null, null, null], read: [null, null, null] })).toMatchObject({ ok: true, write: [0] });
  });

  it("CONTROL: the same page's later tap, press 3 after its score at press 2, is not the older one", () => {
    const tap = page([3, null, null], 1);
    const judged = judgeSave({ page: tap, writeNo: 1, sends: withTheCardsPresses(NOTHING, [card], tap), sent: ["A", null, null], stored: [null, null, null], read: [null, null, null] });
    expect(judged).toEqual({ ok: true, write: [0], took: [0], notIn: [] });
  });

  it("another page's presses on the cards say nothing of this one: the match's record is handed back as it is", () => {
    expect(withTheCardsPresses(NOTHING, [card], page([1, null, null], 0, OTHER))).toBe(NOTHING);
  });

  it("a press taken over from a card is never the page's own on the match, and what the match keeps is not changed", () => {
    const match = kept([[1, "A"], 0, 0], [[ZZ, [1, 0, 0]]]);
    const merged = withTheCardsPresses(match, [card], page([1, null, null]));
    expect(merged.pages).toEqual([{ key: ZZ, last: [-2, 0, 0] }]);
    expect(match.pages).toEqual([{ key: ZZ, last: [1, 0, 0] }]);
  });

  it("CONTROL: where the match holds the later press, the cards add nothing", () => {
    const match = kept([[3, "A"], 0, 0], [[ZZ, [3, 0, 0]]]);
    expect(withTheCardsPresses(match, [card], page([3, null, null]))).toBe(match);
  });
});

/** Golf ruling 1, 25 Dec 2026: where what stands is the same page's own later score, the card is drawn again and nothing is said. */
describe("is what stands that same page's own later score", () => {
  const card = kept([[2, 5], 0, 0], [[ZZ, [2, 0, 0]]]);
  const tap = page([1, null, null]);

  it("its later score on a card of the match, still what that card holds: yes, so its screen says nothing", () => {
    expect(ownLaterScore(NOTHING, [card], tap, 0)).toBe(true);
  });

  it("CONTROL: another page asks, and the sentence is said as ever", () => {
    expect(ownLaterScore(NOTHING, [card], page([1, null, null], 0, OTHER), 0)).toBe(false);
  });

  it("CONTROL: somebody else has changed that hole of the card since: no", () => {
    const changed = kept([[3, 6], 0, 0], [[ZZ, [-2, 0, 0]]]);
    expect(ownLaterScore(NOTHING, [changed], tap, 0)).toBe(false);
  });

  it("CONTROL: the later press is on the match itself, and no card holds a later one: no", () => {
    const match = kept([[3, "B"], 0, 0], [[ZZ, [3, 0, 0]]]);
    expect(ownLaterScore(match, [card], tap, 0)).toBe(false);
  });

  it("CONTROL: another hole of the same card: no", () => {
    expect(ownLaterScore(NOTHING, [card], tap, 1)).toBe(false);
  });
});
