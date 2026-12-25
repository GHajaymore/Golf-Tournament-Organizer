import { describe, expect, it } from "vitest";
import * as cardWrite from "@/lib/domain/card-write";
import * as saveOrder from "@/lib/domain/save-order";
import type { Sends } from "@/lib/domain/save-order";

/**
 * WHAT A CLEAR LEAVES BEHIND, BY HAND: THE FOUR SMALL FUNCTIONS AND THE RULED WORDS (serious row 49, 24 Dec 2026). Worked from sections
 * 1 and 8 of the design "a cleared round stays clear", and from Golf's ruling of the same day, before any of it was built.
 *
 * The number a Clear leaves is kept on the round, per card: `p:<player>` for a stroke card, `t:<side>:<player>` for a side's card in no
 * match, the player "" where the side keeps one card. A card begun after it starts at that number with every hole cleared at it.
 *
 * Each row says RED (what it asks for did not exist when it was written, and its first failing check says so in words) or CONTROL.
 *
 *   npx vitest run src/lib/__tests__/a-cleared-card-leaves-its-number.test.ts
 */
type Built = {
  clearedAt: (no: number, holes: number) => Sends;
  readCleared: (column: unknown) => Map<string, number>;
  clearedColumn: (marks: Map<string, number>) => string;
  numberOfANewCard: (column: unknown, key: string) => number;
};
/** The function, or a sentence that says it is not there. */
function built<K extends keyof Built>(name: K): Built[K] {
  const found = (saveOrder as unknown as Record<string, unknown>)[name];
  expect(typeof found, `src/lib/domain/save-order.ts has no ${name} (design section 1: what a Clear leaves behind)`).toBe("function");
  return found as Built[K];
}
const listed = (marks: Map<string, number>) => [...marks].sort(([a], [b]) => a.localeCompare(b));

const ANN = "p:zz-ann";
const REDS = "t:zz-reds:";
const REDS_ANN = "t:zz-reds:zz-ann";

describe("clearedAt: a card with every hole cleared at one number", () => {
  // RED.
  it("RED one stamp a hole, blank, at that number, and no page known", () => {
    const stamp = { no: 7, value: null };
    expect(built("clearedAt")(7, 3)).toEqual({ holes: [stamp, stamp, stamp], pages: [] });
    expect(built("clearedAt")(7, 18).holes).toHaveLength(18);
  });

  // RED.
  it("RED it is stored and read back as it was, and it is what a new card already knows for a Clear", () => {
    const cleared = built("clearedAt")(7, 9);
    expect(saveOrder.sendsColumn(cleared)).toBe('{"h":[[7,null],[7,null],[7,null],[7,null],[7,null],[7,null],[7,null],[7,null],[7,null]],"p":[]}');
    expect(saveOrder.readSends(saveOrder.sendsColumn(cleared), 9)).toEqual(cleared);
    expect(saveOrder.sendsOfANewCard(cleared), "a card begun from it would forget the Clear").toEqual(cleared);
  });
});

/**
 * A SEND FROM A PAGE OLDER THAN THE CLEAR (golf ruling, 25 Dec 2026, L2): the last number that page had seen for the card is below the one
 * the Clear left for it. The club knows no more than that, and says no more ("may be from before"). One number either way, by hand.
 */
describe("fromBeforeAClear: which page is older than the Clear", () => {
  const COLUMN = '{"p:zz-bea":4,"p:zz-ann":9}';
  const BEA = "p:zz-bea";
  const from = (seen: unknown) => ({ p: "zzpage0001", seen, n: [1, 2, null] });
  const asks = (sent: unknown, column: unknown = COLUMN, key = BEA) => {
    const ask = (saveOrder as unknown as { fromBeforeAClear?: (from: unknown, holes: number, column: unknown, key: string) => boolean }).fromBeforeAClear;
    if (!ask) throw new Error("not built yet: fromBeforeAClear in domain/save-order.ts");
    return ask(sent, 3, column, key);
  };

  it("a page that had seen less than the Clear's number is; one told that number, or a later one, is not", () => {
    expect(asks(from(0))).toBe(true);
    expect(asks(from(3))).toBe(true);
    expect(asks(from(4)), "a page opened after the Clear is told its number").toBe(false);
    expect(asks(from(5))).toBe(false);
  });

  it("another card's Clear is not this card's, and a round nobody cleared has none", () => {
    expect(asks(from(5), COLUMN, "p:zz-ann"), "CONTROL: below hers").toBe(true);
    expect(asks(from(0), COLUMN, "p:zz-cat")).toBe(false);
    for (const column of ["", null, undefined, "not json", "{}"]) expect(asks(from(0), column), String(column)).toBe(false);
  });

  it("a send that says no order, or one that cannot be read, says nothing about its page", () => {
    for (const sent of [undefined, null, "zz", {}, from(-1), from("0"), { p: "zzpage0001", seen: 0, n: [1, 2, 3, 4] }]) expect(asks(sent), JSON.stringify(sent)).toBe(false);
  });
});

describe("clearedAt under the rule: which press is from before the Clear", () => {
  /** A 4 pressed on the first of three holes, on a card that starts at number 2 with every hole cleared at 2. */
  const pressSeen = (seen: number) =>
    saveOrder.judgeSave({
      page: { key: "zz-writer.zz-page", seen, n: [1, null, null] },
      writeNo: 2, sends: built("clearedAt")(2, 3), sent: [4, null, null], stored: [null, null, null], read: [null, null, null],
    });

  // RED, all three.
  it.each([0, 1])("RED a page that had taken in %i: refused, and it is about that hole", (seen) => {
    expect(pressSeen(seen)).toEqual({ ok: false, disputed: [0] });
  });
  it("RED a page that was told 2: written", () => {
    expect(pressSeen(2)).toEqual({ ok: true, write: [0], took: [0], notIn: [] });
  });

  // CONTROL: the false alarm. A card nobody cleared starts from nothing, and a page told 0 is as new as it is.
  it("CONTROL a card nobody cleared, and a page told 0: written", () => {
    const judged = saveOrder.judgeSave({
      page: { key: "zz-writer.zz-page", seen: 0, n: [1, null, null] },
      writeNo: 0, sends: { holes: [null, null, null], pages: [] }, sent: [4, null, null], stored: [null, null, null], read: [null, null, null],
    });
    expect(judged).toEqual({ ok: true, write: [0], took: [0], notIn: [] });
  });
});

describe("readCleared: the round's column, whatever is in it", () => {
  // RED.
  it("RED a stroke card's mark, a side's one card's and a partner's own ball's", () => {
    const column = JSON.stringify({ [ANN]: 4, [REDS]: 2, [REDS_ANN]: 9 });
    expect(listed(built("readCleared")(column))).toEqual([[ANN, 4], [REDS, 2], [REDS_ANN, 9]]);
  });

  // RED, all.
  it.each<{ what: string; column: unknown }>([
    { what: "nothing cleared yet", column: "" },
    { what: "half a word", column: '{"p:zz-ann":' },
    { what: "a list", column: "[4]" },
    { what: "a number", column: "4" },
    { what: "the word null", column: "null" },
    { what: "null", column: null },
    { what: "a read that did not name the column", column: undefined },
  ])("RED $what: no marks, and it never throws", ({ column }) => {
    expect(listed(built("readCleared")(column))).toEqual([]);
  });

  // RED. A number that is no write number would refuse, or let in, saves for ever.
  it("RED a mark that is not a whole number above nothing is left out, and the good one beside it kept", () => {
    const column = JSON.stringify({ [ANN]: 4, "p:zz-text": "2", "p:zz-below": -1, "p:zz-half": 1.5, "p:zz-none": null, "p:zz-list": [3] });
    expect(listed(built("readCleared")(column))).toEqual([[ANN, 4]]);
  });
});

describe("clearedColumn: the marks as they are stored", () => {
  // RED.
  it("RED none is the column as every round begins with it", () => {
    expect(built("clearedColumn")(new Map())).toBe("");
  });
  // RED.
  it("RED the marks by their keys, and read back as they were", () => {
    const marks = new Map([[ANN, 4], [REDS, 2]]);
    const column = built("clearedColumn")(marks);
    expect(JSON.parse(column)).toEqual({ [ANN]: 4, [REDS]: 2 });
    expect(listed(built("readCleared")(column))).toEqual(listed(marks));
  });
});

describe("numberOfANewCard: what a card nobody has begun starts from", () => {
  const COLUMN = JSON.stringify({ [ANN]: 4, [REDS]: 2 });
  // RED, all.
  it.each([
    { what: "a card that was cleared", key: ANN, no: 4 },
    { what: "a side's one card that was cleared", key: REDS, no: 2 },
    { what: "a player whose card never was", key: "p:zz-ben", no: 0 },
    { what: "a partner's own ball, where the side's one card was", key: REDS_ANN, no: 0 },
    { what: "another side's one card", key: "t:zz-blues:", no: 0 },
    // An object answers to these with something of its own.
    { what: "a name every object has", key: "toString", no: 0 },
    { what: "another", key: "constructor", no: 0 },
    { what: "and another", key: "__proto__", no: 0 },
  ])("RED $what: $no", ({ key, no }) => {
    expect(built("numberOfANewCard")(COLUMN, key)).toBe(no);
  });

  // RED.
  it("RED a partner's own ball that was cleared says nothing of the side's one card", () => {
    const column = JSON.stringify({ [REDS_ANN]: 9 });
    expect([built("numberOfANewCard")(column, REDS_ANN), built("numberOfANewCard")(column, REDS)]).toEqual([9, 0]);
  });

  // RED.
  it("RED a round nothing was cleared in, and a column that cannot be read: 0", () => {
    expect(["", "{", null, undefined].map((column) => built("numberOfANewCard")(column, ANN))).toEqual([0, 0, 0, 0]);
  });
});

/**
 * THE RULED WORDS (Golf, 24 Dec 2026), whole. THE ONE ADAPTER: neither the design nor the ruling names the function. Assumed:
 * `clearedByTheClubWords(over, firstHole)` beside `changedElsewhereWords`, told the same holes. A builder whose function has another
 * name or shape changes these lines and nothing else; the sentences stand.
 */
type Over = { index: number; mine: number | null; now: number | null };
function clearedWords(over: Over[], firstHole = 1): string {
  const found = (cardWrite as unknown as Record<string, unknown>).clearedByTheClubWords;
  expect(typeof found, "src/lib/domain/card-write.ts has no words for a hole the club cleared with the round (Golf's ruling, 24 Dec 2026)").toBe("function");
  return (found as (o: Over[], first: number) => string)(over, firstHole);
}
const mine = (index: number, strokes: number): Over => ({ index, mine: strokes, now: null });

describe("a hole the club cleared with the round, said on the phone", () => {
  // RED.
  it("RED one hole", () => {
    expect(clearedWords([mine(4, 4)])).toBe(
      "The club cleared your card for this round. Your 4 on hole 5 is not on it. Enter it again only if it belongs to the round you are playing now. Not sure? Ask the organizer.",
    );
  });

  // RED. A list of holes is said by the app's one function (`holesListed`): three in a row are "5 to 7", as on every other screen (ruled 24 Dec 2026).
  it.each([
    { holes: [4, 6, 8], said: "5, 7 and 9" },
    { holes: [4, 5, 6], said: "5 to 7" },
    { holes: [4, 5], said: "5 and 6" },
  ])("RED several: holes $said", ({ holes, said }) => {
    expect(clearedWords(holes.map((index) => mine(index, 4)))).toBe(
      `The club cleared your card for this round. Your scores on holes ${said} are not on it. Enter them again only if they belong to the round you are playing now. Not sure? Ask the organizer.`,
    );
  });

  // RED. The fifth hole of a back nine is the 14th.
  it("RED on a back nine the hole is the number on the card", () => {
    expect(clearedWords([mine(4, 6)], 10)).toContain("Your 6 on hole 14 is not on it.");
  });

  // CONTROL: another phone took it off, and nobody cleared the round. Today's sentence stands.
  it("CONTROL a hole blanked on another phone keeps its own sentence", () => {
    expect(cardWrite.changedElsewhereWords([mine(4, 4)])).toBe("Hole 5 has no score, changed at the club or on another phone. Your 4 is not on the card. If 4 is right, enter it again.");
  });
});
