import { describe, expect, it } from "vitest";
import {
  cleanSaveFrom,
  judgeSave,
  laterPressIsIn,
  onEveryHole,
  orderOfTheWhole,
  PAGES_KEPT,
  PAGES_OF_ONE_WRITER,
  pressOnTheWhole,
  readSends,
  sendsAfter,
  sendsColumn,
  sendsOfAMovedCard,
  sendsOfANewCard,
  wholeIsOwn,
  withTheCardsPresses,
  type Page,
  type SavedCell,
  type Sends,
} from "@/lib/domain/save-order";

/**
 * ONE SCORE RULE, LINE BY LINE (24 Dec 2026; the lines are `domain/save-order.ts`'s own). A card of three holes, and a club that
 * only does what the rule says: `Club` below writes, stamps and counts as the writers do. Every answer is worked by hand from
 * the lines, never from the code. What each door does with it, on real rows: `lost-scores-part-2.audit.test.ts`.
 */
type Card = SavedCell[];
const NOTHING = readSends("", 3);
const page = (key: string, n: (number | null)[], seen = 0): Page => ({ key: `ann.${key}`, seen, n });

class Club {
  writeNo = 0;
  sends = "";
  constructor(public card: Card) {}
  judge(p: Page, sent: Card, read: Card | null) {
    return judgeSave({ page: p, writeNo: this.writeNo, sends: readSends(this.sends, 3), sent, stored: this.card, read });
  }
  /** One save, taken or not. The holes written, or the holes in dispute. */
  save(p: Page, sent: Card, read: Card | null): { wrote: number[]; notIn: number[] } | { disputed: number[] } {
    const judged = this.judge(p, sent, read);
    if (!judged.ok) return { disputed: judged.disputed };
    this.put(this.card.map((s, i) => (judged.write.includes(i) ? sent[i] : s)), p, judged.took);
    return { wrote: judged.write, notIn: judged.notIn };
  }
  /** A writer that says no order, and one that says it. Both stamp. */
  put(after: Card, p: Page | null = null, took: number[] = []) {
    const moved = after.some((v, i) => v !== this.card[i]);
    const no = this.writeNo + (moved ? 1 : 0);
    this.sends = sendsColumn(sendsAfter({ sends: readSends(this.sends, 3), no, before: this.card, after, page: p, took, whole: false }));
    this.card = after;
    this.writeNo = no;
  }
  /** A writer that knows nothing of the rule: the card alone. */
  file(after: Card) {
    this.card = after;
  }
}

describe("the rule, a line at a time", () => {
  it("line 1: a hole nobody pressed is never written, whatever the card says", () => {
    const club = new Club([4, 4, 4]);
    expect(club.save(page("one", [null, 1, null]), [9, 5, 9], [4, 4, 4])).toEqual({ wrote: [1], notIn: [] });
    expect(club.card).toEqual([4, 5, 4]);
  });

  it("line 2: an older press after a newer one writes nothing, and is named where the card says something else", () => {
    const club = new Club([4, null, null]);
    expect(club.save(page("one", [2, null, null]), [6, null, null], [4, null, null])).toEqual({ wrote: [0], notIn: [] });
    expect(club.save(page("one", [1, null, null]), [5, null, null], [4, null, null])).toEqual({ wrote: [], notIn: [0] });
    expect(club.card[0]).toBe(6);
    // The same press again is an old one as well: it says what the card says, so nothing is named.
    expect(club.save(page("one", [2, null, null]), [6, null, null], [4, null, null])).toEqual({ wrote: [], notIn: [] });
  });

  it("line 2: a press that was taken and corrected since by the committee is not put back, and is named", () => {
    const club = new Club([4, null, null]);
    club.save(page("one", [1, null, null]), [5, null, null], [4, null, null]);
    club.put([4, null, null]);
    expect(club.save(page("one", [1, null, null]), [5, null, null], [4, null, null])).toEqual({ wrote: [], notIn: [0] });
    expect(club.card[0]).toBe(4);
  });

  it("line 2 counts each page by itself: another page's first press is not an old one", () => {
    const club = new Club([4, null, null]);
    club.save(page("one", [7, null, null]), [5, null, null], [4, null, null]);
    expect(club.save(page("two", [1, null, null], 1), [6, null, null], [5, null, null])).toEqual({ wrote: [0], notIn: [] });
  });

  it("line 3: a hole put back to what the club holds writes nothing, and the 5 still on its way is then an older press", () => {
    const club = new Club([4, null, null]);
    expect(club.save(page("one", [2, null, null]), [4, null, null], [4, null, null])).toEqual({ wrote: [], notIn: [] });
    expect(club.writeNo, "nothing was written, so the card's number stands").toBe(0);
    expect(club.save(page("one", [1, null, null]), [5, null, null], [4, null, null])).toEqual({ wrote: [], notIn: [0] });
    expect(club.card[0]).toBe(4);
  });

  it("line 4: this page's own last press is replaced by its next one, though it never heard that the first was in", () => {
    const club = new Club([4, null, null]);
    club.save(page("one", [1, null, null]), [5, null, null], [4, null, null]);
    expect(club.save(page("one", [2, null, null]), [4, null, null], [4, null, null])).toEqual({ wrote: [0], notIn: [] });
    expect(club.card[0]).toBe(4);
  });

  it("line 4 is not another page's: the press it would replace was somebody else's", () => {
    const club = new Club([4, null, null]);
    club.save(page("one", [1, null, null]), [5, null, null], [4, null, null]);
    expect(club.save(page("two", [1, null, null]), [6, null, null], [4, null, null])).toEqual({ disputed: [0] });
    expect(club.card[0]).toBe(5);
  });

  it("line 4: somebody else wrote the same figure since: it is their hole now, and is asked about", () => {
    const club = new Club([4, null, null]);
    club.save(page("one", [1, null, null]), [5, null, null], [4, null, null]);
    club.put([6, null, null]);
    club.put([5, null, null]);
    expect(club.save(page("one", [2, null, null]), [4, null, null], [4, null, null])).toEqual({ disputed: [0] });
  });

  it("line 5: the hole is as the page read it, and nobody has written it since", () => {
    const club = new Club([4, null, null]);
    club.put([4, 4, null]);
    // Hole 2 has moved since the page last heard (0). Hole 3 has not.
    expect(club.save(page("one", [null, null, 1]), [4, null, 5], [4, null, null])).toEqual({ wrote: [2], notIn: [] });
    expect(club.card).toEqual([4, 4, 5]);
  });

  it("line 5: a blank somebody made is not the blank this page read (6, then cleared): asked about", () => {
    const club = new Club([null, null, null]);
    club.put([6, null, null]);
    club.put([null, null, null]);
    expect(club.save(page("one", [1, null, null]), [5, null, null], [null, null, null])).toEqual({ disputed: [0] });
    // A page that had heard both writes read this very blank.
    expect(club.save(page("two", [1, null, null], 2), [5, null, null], [null, null, null])).toEqual({ wrote: [0], notIn: [] });
  });

  it("line 5: a page that has heard of more writes than the card has had read another card, begun again since", () => {
    const club = new Club([null, null, null]);
    expect(club.save(page("one", [1, null, null], 3), [5, null, null], [null, null, null])).toEqual({ disputed: [0] });
  });

  it("line 5: a page that cannot say which hole of the card it read has nothing to go by", () => {
    expect(new Club([4, null, null]).save(page("one", [1, null, null]), [5, null, null], null)).toEqual({ disputed: [0] });
  });

  it("line 6: one hole in dispute refuses the whole save, the holes nobody disputes with it", () => {
    const club = new Club([4, null, null]);
    club.put([6, null, null]);
    expect(club.save(page("one", [1, 2, null]), [5, 5, null], [4, null, null])).toEqual({ disputed: [0] });
    expect(club.card).toEqual([6, null, null]);
    expect(club.sends, "and no press of it is kept: it is sent again once somebody has chosen").not.toContain("ann.one");
  });
});

describe("what is kept beside the card", () => {
  it("a stamp is believed only while the hole holds what was stamped: a file's score is not this page's own", () => {
    const club = new Club([4, null, null]);
    club.save(page("one", [1, null, null]), [5, null, null], [4, null, null]);
    club.file([7, null, null]);
    expect(club.save(page("one", [2, null, null]), [4, null, null], [4, null, null])).toEqual({ disputed: [0] });
  });

  it("a writer that says no order stamps the holes it changed, and no other", () => {
    const sends = sendsAfter({ sends: NOTHING, no: 3, before: [4, 4, null], after: [4, 5, null], page: null, took: [], whole: false });
    expect(sends).toEqual({ holes: [null, { no: 3, value: 5 }, null], pages: [] });
  });

  it("a press that says what is there already leaves the hole's own number, and takes the press", () => {
    const had: Sends = { holes: [{ no: 2, value: 4 }, null, null], pages: [] };
    const sends = sendsAfter({ sends: had, no: 5, before: [4, null, null], after: [4, null, null], page: page("one", [3, null, null]), took: [0], whole: false });
    expect(sends).toEqual({ holes: [{ no: 2, value: 4 }, null, null], pages: [{ key: "ann.one", last: [3, 0, 0] }] });
  });

  it("reads back what it stored, a pick-up as well as a figure", () => {
    const sends: Sends = { holes: [{ no: 1, value: "P" }, null, { no: 2, value: null }], pages: [{ key: "ann.one", last: [1, 0, -2] }] };
    expect(readSends(sendsColumn(sends), 3)).toEqual(sends);
    expect(sendsColumn(NOTHING), "a card nobody has said anything of keeps an empty column").toBe("");
  });

  it.each(["", "{", "null", "7", '"x"', "[]", '{"h":7,"p":{}}', '{"h":[[1]],"p":[["a"],7,[1,[]]]}'])("a column that cannot be read is nothing known, never an error: %s", (column) => {
    expect(readSends(column, 3)).toEqual(NOTHING);
  });

  it("is fitted to the round it is read for", () => {
    expect(readSends('{"h":[[1,4]],"p":[["ann.one",[1]]]}', 3)).toEqual({ holes: [{ no: 1, value: 4 }, null, null], pages: [{ key: "ann.one", last: [1, 0, 0] }] });
  });

  it("remembers eight pages of one writer and thirty-two in all, and lets go of the one heard longest ago", () => {
    let sends = NOTHING;
    const heard = (key: string) => {
      sends = sendsAfter({ sends, no: 1, before: [4, 4, 4], after: [4, 4, 4], page: { key, seen: 0, n: [1, null, null] }, took: [0], whole: false });
    };
    for (let i = 0; i < 9; i += 1) heard(`ann.${i}`);
    expect([PAGES_OF_ONE_WRITER, PAGES_KEPT]).toEqual([8, 32]);
    expect(sends.pages.map((t) => t.key)).toEqual(["ann.1", "ann.2", "ann.3", "ann.4", "ann.5", "ann.6", "ann.7", "ann.8"]);
    heard("ann.1");
    heard("ann.9");
    expect(sends.pages.map((t) => t.key), "heard again, it is the newest but one").toEqual(["ann.3", "ann.4", "ann.5", "ann.6", "ann.7", "ann.8", "ann.1", "ann.9"]);
    for (let i = 0; i < 32; i += 1) heard(`writer${i}.x`);
    expect(sends.pages).toHaveLength(32);
    expect(sends.pages[0].key).toBe("writer0.x");
  });
});

describe("a Final result and a Clear are one press on the whole match", () => {
  const cleared = (club: Club, p: Page) => {
    const press = pressOnTheWhole(p);
    if (press === null) throw new Error("the page counted no press");
    const is = orderOfTheWhole({ page: p, press, writeNo: club.writeNo, sends: readSends(club.sends, 3), stored: club.card, cards: [] });
    if (is !== "next") return is;
    club.writeNo += 1;
    club.sends = sendsColumn(
      sendsAfter({ sends: readSends(club.sends, 3), no: club.writeNo, before: club.card, after: [null, null, null], page: onEveryHole(p, press, 3), took: [0, 1, 2], whole: true }),
    );
    club.card = [null, null, null];
    return is;
  };

  it("is the last press the page counted on any hole, or none", () => {
    expect([pressOnTheWhole(page("one", [2, null, 5])), pressOnTheWhole(page("one", [null, null, null]))]).toEqual([5, null]);
  });

  it("the tap after a Clear nobody answered writes its own hole, and the old card's holes were not pressed", () => {
    const club = new Club(["A", "B", null]);
    expect(cleared(club, page("one", [1, 1, 1]))).toBe("next");
    expect(club.save(page("one", [null, null, 2]), ["A", "B", "A"], ["A", "B", null])).toEqual({ wrote: [2], notIn: [] });
    expect(club.card).toEqual([null, null, "A"]);
  });

  it("a tap from before the Clear, arriving after it, is an older press", () => {
    const club = new Club(["A", null, null]);
    cleared(club, page("one", [2, 2, 2]));
    expect(club.save(page("one", [null, 1, null]), ["A", "B", null], ["A", null, null])).toEqual({ wrote: [], notIn: [1] });
    expect(club.card).toEqual([null, null, null]);
  });

  it("a Clear arriving after a later tap of its own page is older, and one over somebody else's hole is asked about", () => {
    const club = new Club(["A", null, null]);
    club.save(page("one", [null, 2, null]), ["A", "B", null], ["A", null, null]);
    expect(cleared(club, page("one", [1, 1, 1]))).toBe("older");
    expect(cleared(club, page("two", [1, 1, 1])), "written since it last heard").toBe("since");
    expect(cleared(club, page("two", [1, 1, 1], 1)), "and heard").toBe("next");
  });

  it("a Clear sent again, after somebody else has scored a hole of the match it cleared, is older: it does not take that hole", () => {
    const club = new Club(["A", null, null]);
    expect(cleared(club, page("one", [1, 1, 1]))).toBe("next");
    club.put(["B", "B", "B"]);
    expect(cleared(club, page("one", [1, 1, 1]))).toBe("older");
    expect(club.card).toEqual(["B", "B", "B"]);
  });

  it("a Clear over this page's own hole, whose answer was lost, goes", () => {
    const club = new Club(["A", null, null]);
    club.save(page("one", [null, 1, null]), ["A", "B", null], ["A", null, null]);
    expect(cleared(club, page("one", [2, 2, 2]))).toBe("next");
  });

  it("knows a whole match that is this page's own last press on it", () => {
    const p = page("one", [1, 1, 1]);
    const sends = sendsAfter({ sends: NOTHING, no: 1, before: [null, null, null], after: ["A", "A", null], page: p, took: [0, 1, 2], whole: true });
    expect(wholeIsOwn({ page: p, sends, stored: ["A", "A", null] })).toBe(true);
    expect(wholeIsOwn({ page: p, sends, stored: ["A", "B", null] })).toBe(false);
    expect(wholeIsOwn({ page: page("two", [1, 1, 1]), sends, stored: ["A", "A", null] })).toBe(false);
  });

  it("a later press on one of the cards a Clear would take away is later than the Clear", () => {
    const card = sendsAfter({ sends: NOTHING, no: 1, before: [null, null, null], after: [4, null, null], page: page("one", [3, null, null]), took: [0], whole: false });
    expect([2, 3, 4].map((press) => laterPressIsIn([NOTHING, card], page("one", [press, press, press]), press))).toEqual([true, true, false]);
    expect(laterPressIsIn([card], page("two", [2, 2, 2]), 2)).toBe(false);
  });
});

describe("a hole pressed over a Final result takes the whole of it off, and that is its own page's doing (26 Dec 2026)", () => {
  const R: Card = ["A", "A", "H"];
  /** Page "one" presses its hole 2 over the result as press 2, and nothing is heard of it. It has seen number 1. */
  const over = () => {
    const club = new Club([null, null, null]);
    club.put(R);
    club.put([null, "B", null], page("one", [null, 2, null], 1), [1]);
    return club;
  };
  /** That page, or another, puts a result on the match as one press. */
  const putBack = (club: Club, key: string, press = 3, seen = 1) =>
    orderOfTheWhole({ page: page(key, [press, press, press], seen), press, writeNo: club.writeNo, sends: readSends(club.sends, 3), stored: club.card, cards: [] });

  it("the same page may put the result back, and no other page that has not heard", () => {
    expect([putBack(over(), "one"), putBack(over(), "two")]).toEqual(["next", "since"]);
  });

  it("its next hole goes in, for the blank there is its own", () => {
    const club = over();
    expect(club.save(page("one", [null, 2, 3], 1), [null, "B", "A"], [null, null, null])).toEqual({ wrote: [2], notIn: [] });
    expect(putBack(club, "one", 4), "and the result may still go back over both").toBe("next");
  });

  it("a hole somebody else has written since is theirs, on a hole it blanked and on the one it pressed", () => {
    for (const theirs of [["H", "B", null], [null, "A", null]] as Card[]) {
      const club = over();
      club.put(theirs);
      expect(putBack(club, "one")).toBe("since");
    }
  });

  it("a page that only agrees about the hole did not take the result off", () => {
    const club = over();
    expect(club.save(page("two", [null, 1, null], 1), [null, "B", null], null)).toEqual({ wrote: [], notIn: [] });
    expect(putBack(club, "two")).toBe("since");
    expect(putBack(club, "one"), "and the page that did still has").toBe("next");
  });

  it("the holes it blanked were not pressed: a score that page entered before, still on its way, is no older press", () => {
    const club = over();
    expect(club.save(page("one", [1, 2, null], 1), ["A", "B", null], [null, null, null])).toEqual({ wrote: [0], notIn: [] });
    const begun = sendsOfANewCard(readSends(club.sends, 3));
    expect(judgeSave({ page: page("one", [null, null, 1], 1), writeNo: 9, sends: begun, sent: [null, null, 5], stored: [null, null, null], read: [null, null, null] })).toMatchObject({ ok: true, write: [2] });
  });

  it("the result put back by a tap taken off at Score entry is that page's as a whole, and its next hole starts from it", () => {
    const club = over();
    const p = page("one", [null, 3, null], 1);
    club.put(R, p, [1]);
    expect(wholeIsOwn({ page: p, sends: readSends(club.sends, 3), stored: R })).toBe(true);
    expect(wholeIsOwn({ page: page("two", [1, 1, 1], 1), sends: readSends(club.sends, 3), stored: R })).toBe(false);
    const played = [...R.slice(0, 2), null];
    const short = new Club([null, null, null]);
    short.put(played);
    short.put([null, "B", null], page("one", [null, 2, null], 1), [1]);
    short.put(played, p, [1]);
    expect(wholeIsOwn({ page: p, sends: readSends(short.sends, 3), stored: played }), "a hole nobody played goes with the result").toBe(true);
    short.put(R);
    expect(wholeIsOwn({ page: p, sends: readSends(short.sends, 3), stored: R }), "and is somebody else's once they have written it").toBe(false);
  });

  it("a blank somebody else has made since is theirs, and the result put back is no longer the page's as a whole", () => {
    const played: Card = ["A", "A", null];
    const p = page("one", [null, 3, null], 1);
    const club = new Club([null, null, null]);
    club.put(played);
    club.put([null, "B", null], page("one", [null, 2, null], 1), [1]);
    club.put(played, p, [1]);
    expect(wholeIsOwn({ page: p, sends: readSends(club.sends, 3), stored: played }), "CONTROL: it is the page's until then").toBe(true);
    club.put(["A", "A", "H"]);
    club.put(played);
    expect(wholeIsOwn({ page: p, sends: readSends(club.sends, 3), stored: played })).toBe(false);
  });

  it("with a later score of its own on a stroke card, its next hole still goes in over the blank it made", () => {
    const club = over();
    const card = sendsAfter({ sends: NOTHING, no: 1, before: [null, null, null], after: [4, null, null], page: page("one", [3, null, null], 1), took: [0], whole: false });
    const beside = (p: Page) =>
      judgeSave({ page: p, writeNo: club.writeNo, sends: withTheCardsPresses(readSends(club.sends, 3), [card], p), sent: ["A", "B", "A"], stored: club.card, read: [null, null, null] });
    expect(beside(page("one", [1, null, null], 1)), "CONTROL: the card's later score makes a tap from before it the older").toEqual({ ok: true, write: [], took: [], notIn: [0] });
    expect(beside(page("one", [null, null, 4], 1))).toEqual({ ok: true, write: [2], took: [2], notIn: [] });
  });

  it("a stroke card has moved another hole of the match since: that hole is not the page's, and the blanks it made still are", () => {
    const moved = sendsOfAMovedCard({ match: readSends(over().sends, 3), no: 3, holds: ["H", "B", null], moved: [0] });
    const tap = (n: (number | null)[]) => judgeSave({ page: page("one", n, 1), writeNo: 3, sends: moved, sent: ["A", "B", "A"], stored: ["H", "B", null], read: [null, null, null] });
    expect([tap([null, null, 3]), tap([3, null, null])]).toEqual([{ ok: true, write: [2], took: [2], notIn: [] }, { ok: false, disputed: [0] }]);
  });

  it("a card begun after it is not told of it: the number is the match's, and a card has numbers of its own", () => {
    const match = readSends(over().sends, 3);
    expect(match.pages.map((t) => t.over), "CONTROL: the match keeps it").toEqual([2]);
    expect(sendsOfANewCard(match).pages.map((t) => [t.key, t.over])).toEqual([["ann.one", undefined]]);
  });

  it("is read back as it was stored", () => {
    const sends = readSends(over().sends, 3);
    expect(sends.pages).toEqual([{ key: "ann.one", last: [0, 2, 0], over: 2 }]);
    expect(readSends(sendsColumn(sends), 3)).toEqual(sends);
  });
});

describe("a match's first stroke card starts from its match", () => {
  const p = page("one", [2, 2, 2]);
  const after = (holes: Card) => sendsAfter({ sends: NOTHING, no: 6, before: ["A", "B", null], after: holes, page: p, took: [0, 1, 2], whole: true });
  const judge = (press: number, sends: Sends) =>
    judgeSave({ page: page("one", [press, null, null], 5), writeNo: 6, sends, sent: [4, null, null], stored: [null, null, null], read: [5, null, null] });

  it("after a Clear: a stroke from before it is an old press, and the next one is written on the blank card", () => {
    const sends = sendsOfANewCard(after([null, null, null]));
    expect(judge(1, sends)).toEqual({ ok: true, write: [], took: [], notIn: [0] });
    expect(judge(3, sends)).toEqual({ ok: true, write: [0], took: [0], notIn: [] });
  });

  it("over a Final result: the presses are taken over, and who won each hole is no stroke of that page's", () => {
    const sends = sendsOfANewCard(after(["A", "A", null]));
    expect(sends.holes).toEqual([null, null, null]);
    expect(judge(1, sends)).toEqual({ ok: true, write: [], took: [], notIn: [0] });
    expect(judge(3, sends), "the club's blank is not the 5 it read").toEqual({ ok: false, disputed: [0] });
  });
});

/**
 * A LOWER NUMBER IS NEVER A PERMISSION (27 Dec 2026). A page may say the number of the card from before a figure it has just drawn, for its person had
 * not seen that figure. Said of a card, the lower of two numbers it has had can only ask about more: over everything a hole can hold, be stamped
 * with and have been told, it writes nothing the higher one would not. Beside each stands a hole nobody disputes, one that is disputed, or none.
 */
describe("two numbers a card has had, and one save", () => {
  const NO = 3;
  const CELLS: SavedCell[] = [null, 4, 5, "P"];
  const STAMPS: Sends["holes"] = [null, ...[1, 2, 3].flatMap((no) => ([null, 4, 5] as SavedCell[]).map((value) => ({ no, value })))];
  const NUMBERS = [0, 1, 2, 3].flatMap((low) => [1, 2, 3].filter((high) => high > low).map((high) => ({ low, high })));
  /** The second hole: not pressed; pressed as it was read, by nobody since; and one somebody has written at the last number. */
  const BESIDE: { stamp: Sends["holes"][number]; press: number | null }[] = [
    { stamp: null, press: null },
    { stamp: null, press: 2 },
    { stamp: { no: NO, value: 6 }, press: 2 },
  ];

  it("the lower never writes a hole the higher would not", () => {
    const wrong: string[] = [];
    const count = { both: 0, higherAlone: 0, neither: 0 };
    for (const beside of BESIDE)
      for (const stored of CELLS)
        for (const stamp of STAMPS)
          for (const last of [null, 0, 1, -1, 2, -2])
            for (const over of last === null ? [undefined] : [undefined, stamp?.no])
              for (const press of [null, 1, 2])
                for (const sent of [null, 4, 5])
                  for (const read of [undefined, null, 4, 5]) {
                    const sends: Sends = { holes: [stamp, beside.stamp], pages: last === null ? [] : [{ key: "ann.one", last: [last, 0], ...(over !== undefined ? { over } : {}) }] };
                    const writes = (seen: number): number[] => {
                      const judged = judgeSave({ page: page("one", [press, beside.press], seen), writeNo: NO, sends, sent: [sent, 7], stored: [stored, 6], read: read === undefined ? null : [read, 6] });
                      return judged.ok ? judged.write : [];
                    };
                    for (const { low, high } of NUMBERS) {
                      const [lower, higher] = [writes(low), writes(high)];
                      if (lower.some((hole) => !higher.includes(hole))) wrong.push(JSON.stringify({ stored, stamp, last, over, press, sent, read, beside, low, high, lower, higher }));
                      count[lower.length > 0 ? "both" : higher.length > 0 ? "higherAlone" : "neither"] += 1;
                    }
                  }
    expect(wrong.slice(0, 5)).toEqual([]);
    // CONTROL: the sweep has holes that both write, that only the higher does, and that neither may.
    expect(Object.entries(count).filter(([, times]) => times === 0)).toEqual([]);
  });

  it("CONTROL: a number the card has never had writes nothing at all where the read is all it has to go by", () => {
    const at = (seen: number) => judgeSave({ page: page("one", [1, null, null], seen), writeNo: NO, sends: NOTHING, sent: [5, 4, 4], stored: [4, 4, 4], read: [4, 4, 4] });
    expect([at(NO), at(NO + 1)]).toEqual([{ ok: true, write: [0], took: [0], notIn: [] }, { ok: false, disputed: [0] }]);
  });
});

describe("the order a save was posted with", () => {
  const good = { p: "zzpage0001", seen: 3, n: [1, null, 2] };
  it("is taken as it is, a short list filled with holes nobody pressed", () => {
    expect(cleanSaveFrom(good, 3)).toEqual(good);
    expect(cleanSaveFrom({ ...good, n: [1] }, 3)).toEqual({ ...good, n: [1, null, null] });
    expect(cleanSaveFrom({ ...good, more: "x" }, 3), "and nothing else of it").toEqual(good);
  });
  it("is none where none was said", () => {
    expect([cleanSaveFrom(undefined, 3), cleanSaveFrom(null, 3)]).toEqual(["none", "none"]);
  });
  it.each([
    ["a word", "page"],
    ["a list", [1, 2]],
    ["no page", { ...good, p: undefined }],
    ["a short name", { ...good, p: "zzpage1" }],
    ["a long name", { ...good, p: "z".repeat(25) }],
    ["capitals", { ...good, p: "ZZPAGE0001" }],
    ["a name with a full stop", { ...good, p: "zzpage.0001" }],
    ["a number below nothing", { ...good, seen: -1 }],
    ["half a write", { ...good, seen: 1.5 }],
    ["a number in words", { ...good, seen: "3" }],
    ["more writes than there can be", { ...good, seen: 1_000_000_001 }],
    ["more holes than the round", { ...good, n: [1, 1, 1, 1] }],
    ["press nought", { ...good, n: [0] }],
    ["a press in words", { ...good, n: ["1"] }],
    ["more presses than there can be", { ...good, n: [1_000_001] }],
    ["no list", { ...good, n: "1,2" }],
  ])("is no order: %s", (_, raw) => {
    expect(cleanSaveFrom(raw, 3)).toBe("bad");
  });
});
