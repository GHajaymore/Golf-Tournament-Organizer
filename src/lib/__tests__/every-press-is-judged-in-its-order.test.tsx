import { describe, expect, it } from "vitest";
import { cleanSaveFrom, type SaveFrom } from "@/lib/domain/save-order";
import { aFreshPhoneForEachRow, asking, backTo, club, doing, drawn, enter, end, n, nextOut, open, press, reload, says, screen, secondOut, settle, shut, wait, type Door } from "./lost-score-doors";
import { aClubThatReadsTheOrder, FROM_BEFORE, IN_ORDER, nines, PARTNERS_IN_ORDER, posted, row, TAPPED_IN_ORDER, theClubPuts } from "./ordered-doors";

/**
 * AN OLDER PRESS NEVER LANDS OVER A NEWER ONE, AT EVERY PAGE THAT SENDS A SCORE (24 Dec 2026). Written before the pages said an
 * order; each answer is the last thing a person said of the hole, knowing what the screen showed them, and is read off the ruling,
 * never off the code. Hole 1 starts at the third score; Ann's page is the one drawn here, and `theClubPuts` is anybody else.
 *
 * The real screens, their queues, timers and the phone's own store. The club is the club's own rule over a row that keeps its
 * presses (`ordered-doors.tsx`), so what is proved is that the page's order is one the club can read, and that it is the right one.
 */
aFreshPhoneForEachRow();
aClubThatReadsTheOrder();

/** What each page's mark says of a hole. */
const mark = (hole: number) => Object.values(drawn.pages)[0].sync?.[hole - 1];
const CHANGED = "changed at the club or on another phone";
/** The words for a press that is not on the card. A stroke card also names a hole somebody else scored, with `CHANGED` and not this. */
const NOT_ON_IT = "not on the card";
/** Ended, with nothing asked and nothing said. */
const quietly = (card: (string | number | null)[]) => {
  expect(end()).toEqual({ club: card, screen: card, asked: false });
  expect(says()).not.toContain(CHANGED);
};
const lost = async () => {
  const save = await nextOut();
  await doing(save.arrive);
  await doing(save.lose);
};

describe.each(IN_ORDER)("the last press stands: $name", (d: Door) => {
  const start = [d.third, n, n, n];

  it("row 1: a second score is held on its way, the first is put back and lands with another hole, and then the held one arrives: the first stands, and nothing is said", async () => {
    await open(d, start);
    await enter(1, d.mine);
    const held = await nextOut();
    // A phone sends a second save beside the first only for a score entered over twenty seconds after the first went.
    await wait(21_000);
    await enter(1, d.third);
    await enter(3, d.three);
    const next = await secondOut(held);
    expect(next, "CONTROL: a second save goes past the held one").toBeDefined();
    await doing(next!.answer);
    await doing(held.arrive);
    expect(club.held, "the older press went over nothing").toEqual([d.third, n, d.three, n]);
    await settle();
    quietly([d.third, n, d.three, n]);
  });

  it("row 2: a score lands and its answer is lost, and the first is put back: the first stands, and nobody is asked", async () => {
    await open(d, start);
    await enter(1, d.mine);
    await lost();
    expect(club.held[0], "CONTROL: it landed").toBe(d.mine);
    await enter(1, d.third);
    await settle();
    quietly(start);
  });

  it("row 3: a score with no signal, and somebody else has given the hole one and taken it off since: it stays blank, and the person is asked", async () => {
    await open(d, start);
    await enter(3, d.mine);
    await doing((await nextOut()).lose);
    theClubPuts(3, d.other);
    theClubPuts(3, n);
    await settle();
    expect({ club: club.held, asked: asking() }).toEqual({ club: start, asked: true });
    await press("Keep mine");
    await settle();
    quietly([d.third, n, d.mine, n]);
  });

  it("row 5: a score lands, its answer is lost, and the club changes it: what the club put stands, nobody is asked, and the person is told", async () => {
    await open(d, start);
    await enter(1, d.mine);
    await lost();
    theClubPuts(1, d.other);
    await settle();
    const stands = [d.other, n, n, n];
    expect(end()).toEqual({ club: stands, screen: stands, asked: false });
    expect(mark(1)).toBe("changed");
    expect(says()).toContain(CHANGED);
    // Said until that hole is pressed again, and that press goes over it: the person has now seen the club's.
    await enter(3, d.three);
    await settle();
    expect(says(), "another hole takes nothing back").toContain(CHANGED);
    await enter(1, d.mine);
    await settle();
    quietly([d.mine, n, d.three, n]);
    expect(mark(1)).toBe("sent");
  });

  it("row 6: the two saves arrive in their order: the later stands", async () => {
    await open(d, start);
    await enter(1, d.mine);
    await doing((await nextOut()).answer);
    await enter(1, d.third);
    await settle();
    quietly(start);
  });

  it("row 7: a score is held, a third one lands, and then the held one arrives: the third stands", async () => {
    await open(d, start);
    await enter(1, d.mine);
    const held = await nextOut();
    await wait(21_000);
    await enter(1, d.other);
    const next = await secondOut(held);
    await doing(next!.answer);
    await doing(held.arrive);
    await settle();
    quietly([d.other, n, n, n]);
  });

  it("row 8: the same save arrives twice: it is written once, and nobody is asked", async () => {
    await open(d, start);
    await enter(1, d.mine);
    await lost();
    const no = row.writeNo;
    await settle();
    quietly([d.mine, n, n, n]);
    expect(row.writeNo).toBe(no);
    expect(posted.length, "CONTROL: it went again").toBeGreaterThan(1);
  });

  it("row 9: a score with no signal, and somebody else has changed another hole only: it is written, and theirs is drawn", async () => {
    await open(d, start);
    await enter(3, d.mine);
    await doing((await nextOut()).lose);
    theClubPuts(2, d.other);
    await settle();
    const card = [d.third, d.other, d.mine, n];
    expect(end()).toEqual({ club: card, screen: card, asked: false });
    expect(says()).not.toContain(NOT_ON_IT);
  });

  it("row 10: asked, and the other score is changed once more before Use theirs is pressed: their last one stands", async () => {
    await open(d, start);
    await enter(3, d.mine);
    await doing((await nextOut()).lose);
    theClubPuts(3, d.other);
    await settle();
    expect(asking(), "CONTROL: asked").toBe(true);
    theClubPuts(3, d.third);
    await press("Use theirs");
    await enter(2, d.mine);
    await settle();
    const card = [d.third, d.mine, d.third, n];
    expect(end()).toEqual({ club: card, screen: card, asked: false });
    expect(says()).not.toContain(NOT_ON_IT);
  });

  it("row 12: a file is read in between the page and the press, and leaves the score the page had read: the person is asked", async () => {
    await open(d, start);
    theClubPuts(1, d.other);
    theClubPuts(1, d.third);
    await enter(1, d.mine);
    await settle();
    expect({ club: club.held, asked: asking() }).toEqual({ club: start, asked: true });
  });

  it("the page's order can be read by the club, on every save, with a number for each hole pressed and none for the others", async () => {
    await open(d, start);
    await enter(1, d.mine);
    await doing((await nextOut()).answer);
    await enter(3, d.three);
    await settle();
    expect(posted.map(({ order }) => typeof cleanSaveFrom(order, 4))).toEqual(posted.map(() => "object"));
    const orders = posted.map(({ order }) => order as SaveFrom);
    expect(orders[0]).toMatchObject({ seen: 7, n: [expect.any(Number), null, null, null] });
    expect(orders.at(-1)).toMatchObject({ seen: 8, n: [orders[0].n[0], null, orders[0].n[0]! + 1, null] });
  });

  it("the number is the tap's, and never the send's: two holes pressed before one save have two", async () => {
    await open(d, start);
    await enter(3, d.three);
    await enter(2, d.mine);
    await settle();
    const { n: numbers } = posted.at(-1)!.order!;
    expect(numbers[1]).toBe(numbers[2]! + 1);
  });

  it("the copy on the phone keeps the order, and a page opened again sends it exactly as it was made", async () => {
    await open(d, start);
    // A hole the club has no score for: a stroke card asks about any other it finds on the phone, whoever scored it.
    await enter(3, d.three);
    await doing((await nextOut()).lose);
    const made = posted[0].order;
    await reload();
    await settle();
    expect(made).toBeDefined();
    expect(posted.length).toBeGreaterThan(1);
    expect(posted.slice(1).map(({ order }) => order)).toEqual(posted.slice(1).map(() => made));
    quietly([d.third, n, d.three, n]);
  });

  it("a press after that goes over it, and is counted on from it", async () => {
    await open(d, start);
    await enter(1, d.mine);
    await lost();
    await reload();
    await enter(1, d.other);
    await settle();
    quietly([d.other, n, n, n]);
  });
});

describe.each(PARTNERS_IN_ORDER)("the last press stands: $name", (d: Door) => {
  const start = [d.third, n, n, n];

  it("rows 1 and 7: a score is held on its way, another one lands, and then the held one arrives: the later stands", async () => {
    await open(d, start);
    await enter(1, d.mine);
    const held = await nextOut();
    await wait(21_000);
    await enter(1, d.third);
    await enter(3, d.three);
    const next = await secondOut(held);
    await doing(next!.answer);
    await doing(held.arrive);
    await settle();
    quietly([d.third, n, d.three, n]);
  });

  it("row 2: a score lands and its answer is lost, and the first is put back: the first stands", async () => {
    await open(d, start);
    await enter(1, d.mine);
    await lost();
    await enter(1, d.third);
    await settle();
    quietly(start);
  });

  it("row 3: a score with no signal, and somebody else has given the hole one and taken it off since: it stays blank, it is said, and a second press goes in", async () => {
    await open(d, start);
    await enter(3, d.mine);
    await doing((await nextOut()).lose);
    theClubPuts(3, d.other);
    theClubPuts(3, n);
    await settle();
    expect(end(), "the marker is told whose score it was").toEqual({ club: start, screen: start, asked: true });
    await enter(3, d.mine);
    await settle();
    quietly([d.third, n, d.mine, n]);
  });

  it("row 5: a score lands, its answer is lost, and the club changes it: what the club put stands, and it is said", async () => {
    await open(d, start);
    await enter(1, d.mine);
    await lost();
    theClubPuts(1, d.other);
    await settle();
    const stands = [d.other, n, n, n];
    expect([club.held, screen()]).toEqual([stands, stands]);
    expect(mark(1)).toBe("changed");
    expect(says()).toContain(CHANGED);
  });

  it("row 9: a score with no signal, and somebody else has changed another hole only: it is written, and theirs is drawn", async () => {
    await open(d, start);
    await enter(3, d.mine);
    await doing((await nextOut()).lose);
    theClubPuts(2, d.other);
    await settle();
    const card = [d.third, d.other, d.mine, n];
    expect(end()).toEqual({ club: card, screen: card, asked: false });
  });

  it("the copy on the phone keeps the order, and a page opened again sends it exactly as it was made", async () => {
    await open(d, start);
    await enter(3, d.three);
    await doing((await nextOut()).lose);
    const made = posted[0].order;
    await reload();
    await settle();
    expect(typeof cleanSaveFrom(made, 4)).toBe("object");
    expect(posted.length).toBeGreaterThan(1);
    expect(posted.slice(1).map(({ order }) => order)).toEqual(posted.slice(1).map(() => made));
    quietly([d.third, n, d.three, n]);
  });
});

/**
 * THE CLUB NAMES A HOLE BY ITS ROUND'S NINE, AND THE CARD MAY BE DRAWN BY ANOTHER (24 Dec 2026, review finding F1). A match may be
 * arranged on the other nine than its round, and a course of nine holes numbers its card from 1 whichever nine the round is on. The
 * hole is the same place on the card whatever it is called: read any other way it was dropped, so a press the club had not kept was
 * never said, and one in dispute was never asked about and went again for as long as the page was open.
 */
describe.each([
  { what: "the card starts at 10 and the club says 1 to 9", page: 10, club: 1 },
  { what: "the card starts at 1 and the club says 10 to 18", page: 1, club: 10 },
])("a hole named by another nine: $what", (at) => {
  it.each([...IN_ORDER, ...PARTNERS_IN_ORDER])("row 5, $name: what the club put stands, is marked on its own hole, and is said", async (d: Door) => {
    Object.assign(nines, at);
    const start = [d.third, n, n, n];
    await open(d, start);
    await enter(2, d.mine);
    await lost();
    theClubPuts(2, d.other);
    await settle();
    const stands = [d.third, d.other, n, n];
    expect([club.held, screen()]).toEqual([stands, stands]);
    expect([1, 2, 3, 4].map((hole) => mark(hole) === "changed")).toEqual([false, true, false, false]);
    expect(says()).toContain(CHANGED);
  });

  it.each(IN_ORDER)("row 3, $name: the hole in dispute is asked about, and Keep mine puts it on the card", async (d: Door) => {
    Object.assign(nines, at);
    const start = [d.third, n, n, n];
    await open(d, start);
    await enter(3, d.mine);
    await doing((await nextOut()).lose);
    theClubPuts(3, d.other);
    theClubPuts(3, n);
    await settle();
    expect({ club: club.held, asked: asking() }, "never asked, and it can never be sent").toEqual({ club: start, asked: true });
    await press("Keep mine");
    await settle();
    quietly([d.third, n, d.mine, n]);
  });
});

/** Another card of the same page, opened in its turn. */
it("the count is one for the page: it is never begun again on another match, nor when a match is opened again", async () => {
  const counted: { p: string; no: number }[] = [];
  for (const d of [...IN_ORDER, ...PARTNERS_IN_ORDER, TAPPED_IN_ORDER]) {
    await open(d, [d.third, n, n, n]);
    await enter(2, d.mine);
    await settle();
    const { p, n: numbers } = posted.at(-1)!.order!;
    counted.push({ p, no: numbers[1]! });
    await shut();
  }
  expect(new Set(counted.map(({ p }) => p)).size, "one page, one name").toBe(1);
  expect(counted.map(({ no }) => no)).toEqual([...counted.map(({ no }) => no)].sort((a, b) => a - b));
  expect(new Set(counted.map(({ no }) => no)).size).toBe(counted.length);
});

describe.each(FROM_BEFORE)("row 11: a page drawn before the club said its number: $name", (d: Door) => {
  it("says no order, and is judged as it was: nothing of it is refused", async () => {
    await open(d, [d.third, n, n, n]);
    await enter(1, d.mine);
    await settle();
    await enter(3, d.three);
    await settle();
    expect(posted.map(({ order }) => order)).toEqual(posted.map(() => undefined));
    quietly([d.mine, n, d.three, n]);
  });

  it("a copy it kept on the phone still goes, from the page that is drawn now", async () => {
    await open(d, [d.third, n, n, n]);
    await enter(3, d.three);
    await doing((await nextOut()).lose);
    const now = [...IN_ORDER, ...PARTNERS_IN_ORDER].find((one) => one.key === d.key)!;
    await backTo(now.screen());
    await settle();
    expect(club.held).toEqual([d.third, n, d.three, n]);
    // Once it is in, this page says its order like any other.
    await enter(1, d.mine);
    await settle();
    expect(screen()).toEqual([d.mine, n, d.three, n]);
    expect(typeof cleanSaveFrom(posted.at(-1)!.order, 4)).toBe("object");
  });
});
