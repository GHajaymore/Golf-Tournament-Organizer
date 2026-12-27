import { cloneElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { cleanSaveFrom, type SaveFrom } from "@/lib/domain/save-order";
import { aFreshPhoneForEachRow, asking, backTo, club, doing, drawn, enter, end, n, nextOut, open, out, phone, press, put, reload, says, screen, secondOut, settle, shut, wait, type Cell, type Door } from "./lost-score-doors";
import {
  aClubThatReadsTheOrder, FROM_BEFORE, HER_OWN_IN_A_GROUP, holeOnTheCard, IN_ORDER, MATCH_CARD_IN_ORDER, MY_CARD_IN_ORDER, nines, onTheScreen, PARTNERS_IN_ORDER, PICKED_UP_ON_A_PHONE, place, posted, pressPickedUp, pressWho, ROUND_CODE_IN_ORDER, row,
  SIDE_CARD_IN_ORDER, strokes, TAPPED_IN_ORDER, theClubKeepsMarks, theClubPuts, theFilePuts, theirsIsDrawn, theirsIsDrawnOver, theRealCards, turnTo, twoFigures,
} from "./ordered-doors";
import { clubHeldKey } from "@/lib/domain/pending-card";
import { figuresOf, type KeptHole } from "@/lib/domain/phone-card";
import { act } from "./pressable";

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

/**
 * SOMEBODY ELSE'S FIGURE COMES IN WHILE THE FINGER IS ON ITS WAY DOWN (26 Dec 2026; written before the cure). "Two people gave one hole
 * different scores and one has not seen the other: ask, and the club's stands until then." An answer draws their figure, and this person
 * presses the same hole in the same instant. Nobody reads a new figure in no time at all, so the press was made without seeing it, and is
 * put to them like one made the instant before. Half a second later it is theirs to change, and they are asked nothing.
 */
const CHOOSES = [MY_CARD_IN_ORDER, ROUND_CODE_IN_ORDER, MATCH_CARD_IN_ORDER, SIDE_CARD_IN_ORDER];
describe.each([...CHOOSES, ...PARTNERS_IN_ORDER])("a press just after somebody else's figure is drawn: $name", (d: Door) => {
  const asks = CHOOSES.includes(d);
  const theirs = [d.third, d.other, d.three, n];
  const mine = [d.third, d.mine, d.three, n];
  const stillTheirs = () => expect({ club: club.held, asked: asking() }).toEqual({ club: theirs, asked: true });

  it("at once: the club's stands, both figures are put to the person, and theirs goes in when they say it again", async () => {
    await theirsIsDrawn(d);
    await enter(2, d.mine);
    await settle();
    stillTheirs();
    if (asks) {
      expect(twoFigures()).toEqual([`Mine${d.mine}`, `Theirs${d.other}`]);
      await press("Keep mine");
    } else {
      expect(says()).toContain(`Hole 2 is now ${d.other}, you had ${d.mine}`);
      await enter(2, d.mine);
    }
    await settle();
    quietly(mine);
  });

  it("CONTROL: half a second after it was drawn: it goes in, and nothing is asked or said", async () => {
    await theirsIsDrawn(d);
    await wait(500);
    await enter(2, d.mine);
    await settle();
    quietly(mine);
  });

  it("at once, and it is the box emptied: the club's stands, and the person is asked", async () => {
    await theirsIsDrawn(d);
    await enter(2, n);
    await settle();
    stillTheirs();
  });

  it("CONTROL: at once, and it is the figure they gave: the two agree, and nothing is asked", async () => {
    await theirsIsDrawn(d);
    await enter(2, d.other);
    await settle();
    expect(end()).toEqual({ club: theirs, screen: theirs, asked: false });
  });

  it("at once, and changed again before the club has answered: this person's own figure covered theirs, so they are still asked", async () => {
    await theirsIsDrawn(d);
    await put(2, d.mine);
    await wait(700);
    await enter(2, d.third);
    await settle();
    stillTheirs();
  });

  it("at once, and that save is lost, and changed again two seconds later: still asked", async () => {
    await theirsIsDrawn(d);
    await enter(2, d.mine);
    await doing((await nextOut()).lose);
    await wait(2_000);
    await enter(2, d.third);
    await settle();
    stillTheirs();
  });
});

describe.each(CHOOSES)("the answer to a question brings one more of somebody else's figures: $name", (d: Door) => {
  /** Asked about hole 3 alone; meanwhile somebody has scored hole 4 as well, and the answer draws it. */
  const answered = async (answer: string) => {
    await open(d, [d.third, n, n, n]);
    await enter(3, d.mine);
    const save = await nextOut();
    theClubPuts(3, d.other);
    theClubPuts(4, d.other);
    await doing(save.answer);
    await wait(0);
    expect({ asked: asking(), rows: twoFigures() }, "CONTROL: asked about hole 3, and hole 4 is not in the question").toEqual({ asked: true, rows: [`Mine${d.mine}`, `Theirs${d.other}`] });
    await wait(2_000);
    await press(answer);
    expect(screen()[3], "CONTROL: the answer drew hole 4").toBe(d.other);
  };

  it.each(["Use theirs", "Keep mine"])("%s, and hole 4 is pressed at once: the club's 4th stands, and the person is asked about it", async (answer) => {
    await answered(answer);
    await enter(4, d.mine);
    await settle();
    expect({ fourth: club.held[3], asked: asking() }).toEqual({ fourth: d.other, asked: true });
  });

  it("CONTROL: Use theirs, and hole 4 is pressed half a second later: it goes in, and nothing is asked", async () => {
    await answered("Use theirs");
    await wait(500);
    await enter(4, d.mine);
    await settle();
    const card = [d.third, n, d.other, d.mine];
    expect(end()).toEqual({ club: card, screen: card, asked: false });
  });
});

describe.each([MY_CARD_IN_ORDER, ROUND_CODE_IN_ORDER, ...PARTNERS_IN_ORDER])("the line that says the club's figure has come in: $name", (d: Door) => {
  const SAID = `Hole 2 is now ${d.other}`;
  const drawnAndSaid = async () => {
    await theirsIsDrawn(d);
    expect(says(), "CONTROL: it is said").toContain(SAID);
  };

  it.each([2, 4])("hole %i is pressed at once: it stays, for nobody has read it", async (hole) => {
    await drawnAndSaid();
    await put(hole, d.mine);
    expect(says()).toContain(SAID);
  });

  it("hole 2 is pressed at once and the club has not answered: hole 4, two seconds later, does not take it away", async () => {
    await drawnAndSaid();
    await put(2, d.mine);
    await wait(2_000);
    await put(4, d.mine);
    expect(says()).toContain(SAID);
  });

  it.each([2, 4])("CONTROL: hole %i is pressed half a second later: it goes", async (hole) => {
    await drawnAndSaid();
    await wait(500);
    await put(hole, d.mine);
    expect(says()).not.toContain(SAID);
  });
});

/** The two agree and no save need go: what they gave has been read by the time another score is given there. Who won a hole is a switch, so no answer is given twice there. */
describe.each([MATCH_CARD_IN_ORDER, SIDE_CARD_IN_ORDER, ROUND_CODE_IN_ORDER, MY_CARD_IN_ORDER])("the figure they gave, given here at once: $name", (d: Door) => {
  const mine = [d.third, d.mine, d.three, n];
  const agreed = async () => {
    await theirsIsDrawn(d);
    await enter(2, d.other);
    await wait(60_000);
  };

  it("another score a minute later goes in, and nothing is asked", async () => {
    await agreed();
    await enter(2, d.mine);
    await settle();
    expect(end()).toEqual({ club: mine, screen: mine, asked: false });
  });

  it("CONTROL: somebody has changed it at the club since: theirs stands, and the person is asked", async () => {
    await agreed();
    theClubPuts(2, d.third);
    await enter(2, d.mine);
    await settle();
    expect({ club: club.held, asked: asking() }).toEqual({ club: [d.third, d.third, d.three, n], asked: true });
  });
});

/** The card at the club and on the screen, a hole picked up as a "P" at both, and whether the person is asked. */
const allStand = (d: Door, card: Cell[], asked: boolean) => expect({ club: club.held, screen: onTheScreen(d), asked: asking() }).toEqual({ club: card, screen: card, asked });
/** Asked, or told: the club's card stands until the person has answered. What the screen shows meanwhile is the question's own. */
const theClubsStands = (card: Cell[]) => expect({ club: club.held, asked: asking() }).toEqual({ club: card, asked: true });

/**
 * "PICKED UP" IS ONE BUTTON THAT SETS AND TAKES OFF (27 Dec 2026). What it does is read off what the person had seen: she picks up on a hole
 * that shows no score, and the pick-up her partner sent has come in as her finger went down. Both said the same, and it stands. It took his off.
 * The real card is drawn here, and its own button pressed. The clock is held: "at once" is the same millisecond.
 */
describe("Picked up, just after somebody else's answer is drawn", () => {
  theClubKeepsMarks();
  theRealCards();
  const { own, code, partner, side } = PICKED_UP_ON_A_PHONE;
  const EACH = [own, code, partner, side];
  /** Hole 2 as each of them had it, the card turned to it, and the button pressed so long after theirs was drawn. */
  const pressed = async (d: Door, had: Cell, theirs: Cell, after = 0): Promise<{ from: string }> => {
    await theirsIsDrawnOver(d, had, theirs);
    await turnTo(2, d === partner ? "Ben Zz" : undefined);
    await wait(after);
    const from = place();
    await pressPickedUp(2);
    await wait(200);
    return { from };
  };

  it.each(EACH)("both picked up, $name: it stays picked up, nothing is asked, and the card moves on", async (d: Door) => {
    const { from } = await pressed(d, n, "P");
    expect(place(), "a pick-up is a hole finished").not.toBe(from);
    await settle();
    allStand(d, [d.third, "P", d.three, n], false);
  });

  it.each([own, code, side])("hers is taken off as their 5 is drawn, $name: the 5 stands, the card stays on the hole, and she is asked", async (d: Door) => {
    const { from } = await pressed(d, "P", d.one);
    expect(place()).toBe(from);
    await settle();
    theClubsStands([d.third, d.one, d.three, n]);
  });

  it("hers is taken off as their 5 is drawn, a partner's card: the 5 stands, and it is said", async () => {
    await pressed(partner, "P", partner.one);
    await settle();
    allStand(partner, [partner.third, partner.one, partner.three, n], true);
    expect(says()).toContain(`Hole 2 is now ${partner.one}`);
  });

  it("hers is taken off as they take it off too: the two agree, the hole is blank, and nothing is asked", async () => {
    await pressed(own, "P", n);
    await settle();
    allStand(own, [own.third, n, own.three, n], false);
  });

  it("she picks up over the 5 she sees, and somebody has just taken that 5 off: the blank stands, and she is asked", async () => {
    await pressed(own, own.one, n);
    await settle();
    theClubsStands([own.third, n, own.three, n]);
  });

  /** Net double bogey on this par 4 is 6, and that is the figure a pick-up is stored with. The two are not one answer: a ball picked up was never holed (Rule 21.1b). */
  it("she holed out in 6, and their pick-up, recorded as the same 6, has just come in: it stands, and she is asked", async () => {
    await theirsIsDrawnOver(own, n, "P");
    await enter(2, 6);
    await settle();
    theClubsStands([own.third, "P", own.three, n]);
  });

  it.each(EACH)("their pick-up is drawn, the phone's clock is put back an hour, and ten seconds go by, $name: she has seen it, and the button takes it off", async (d: Door) => {
    await theirsIsDrawnOver(d, n, "P");
    await turnTo(2, d === partner ? "Ben Zz" : undefined);
    vi.setSystemTime(Date.now() - 3_600_000);
    await wait(10_000);
    await pressPickedUp(2);
    await settle();
    allStand(d, [d.third, n, d.three, n], false);
  });

  /**
   * HER OWN BALL ON A GROUP'S CARD. It is kept by the page around that card, and what she had seen on it is that page's to say (`mySeenOn`):
   * signed in, `PlayerCard`; by round code, `PlayCardStep`. Both picked up, and hers is pressed as theirs is drawn.
   */
  describe.each(HER_OWN_IN_A_GROUP)("her own ball on the group's card, $name", (d: Door) => {
    const drawnInTheGroup = async (): Promise<void> => {
      await open(d, [d.third, n, n, n]);
      const [me, group] = phone.box.all().filter((x) => x.nodeName === "INPUT" && x.props.name === "card-who");
      if (me) act(() => (group.props.onChange as () => void)());
      await wait(0);
      expect(Object.keys(Object.values(drawn.pages)[0].cards ?? {}).sort(), "CONTROL: the group's card is drawn, hers beside Ben's").toEqual(["ann", "ben"]);
      await enter(3, d.three);
      const save = await nextOut();
      theClubPuts(2, "P");
      await doing(save.answer);
      await wait(0);
      expect(onTheScreen(d), "CONTROL: their pick-up is on it").toEqual([d.third, "P", d.three, n]);
      await turnTo(2, "Ann Zz");
    };

    it("Picked up at once: it stays picked up, and nothing is asked", async () => {
      await drawnInTheGroup();
      await pressPickedUp(2);
      await settle();
      allStand(d, [d.third, "P", d.three, n], false);
    });

    it("CONTROL: half a second later she has seen it, and the button takes it off", async () => {
      await drawnInTheGroup();
      await wait(500);
      await pressPickedUp(2);
      await settle();
      allStand(d, [d.third, n, d.three, n], false);
    });
  });

  it.each(EACH)("CONTROL: half a second after their pick-up was drawn, $name: she has seen it, and the button takes it off", async (d: Door) => {
    const { from } = await pressed(d, n, "P", 500);
    expect(place(), "nothing moves on from a hole left blank").toBe(from);
    await settle();
    allStand(d, [d.third, n, d.three, n], false);
  });

  it.each(EACH)("CONTROL: half a second after their 5 was drawn over her pick-up, $name: the button picks up", async (d: Door) => {
    await pressed(d, "P", d.one, 500);
    await settle();
    allStand(d, [d.third, "P", d.three, n], false);
  });
});

/**
 * WHO WON THE HOLE IS A SWITCH TOO: the answer already pressed is taken off by its own button. Ann presses "Ann" on a hole that shows nothing,
 * and Ben's phone has just said "Ann": the hole is Ann's, twice over, and it was taken off. Pressed on the real card.
 */
describe("who won the hole, just after somebody else's answer is drawn", () => {
  theRealCards();
  const d = TAPPED_IN_ORDER;
  const card = (second: Cell): Cell[] => [d.third, second, d.three, n];
  const pressed = async (had: Cell, theirs: Cell, she: "A" | "H" | "B", after = 0): Promise<number> => {
    await theirsIsDrawnOver(d, had, theirs);
    await turnTo(2);
    await wait(after);
    await pressWho(she);
    await wait(200);
    return holeOnTheCard();
  };

  it("theirs is A and so is hers: A stands, nothing is asked, and the card moves on", async () => {
    expect(await pressed(n, "A", "A"), "an answer moves the card on").toBe(3);
    await settle();
    allStand(d, card("A"), false);
  });

  it("theirs is A and hers is B: A stands, and she is asked", async () => {
    await pressed(n, "A", "B");
    await settle();
    theClubsStands(card("A"));
  });

  it("she takes her A off as their B is drawn: B stands, she is asked, and the card stays on the hole", async () => {
    expect(await pressed("A", "B", "A"), "taking an answer off leaves the card where it is").toBe(2);
    await settle();
    theClubsStands(card("B"));
  });

  it("she takes the A off as they take it off: the two agree, the hole is blank, and nothing is asked", async () => {
    expect(await pressed("A", n, "A")).toBe(2);
    await settle();
    allStand(d, card(n), false);
  });

  it("she changes the A to B as they take the A off: the blank stands, and she is asked", async () => {
    await pressed("A", n, "B");
    await settle();
    theClubsStands(card(n));
  });

  it("CONTROL: half a second after their A was drawn she has seen it, and her A takes it off", async () => {
    expect(await pressed(n, "A", "A", 500)).toBe(2);
    await settle();
    allStand(d, card(n), false);
  });

  it("CONTROL: a double tap on an answer keeps it", async () => {
    await theirsIsDrawnOver(d, n, "B");
    await turnTo(2);
    await wait(500);
    await pressWho("A");
    await wait(100);
    await pressWho("A");
    await settle();
    allStand(d, card("A"), false);
  });

  /** Clear at the club takes every hole off. To this phone that is a blank drawn on each hole it had (golf's change 4). */
  describe("the match has just been cleared by somebody else", () => {
    const cleared = async (she: "A" | "B") => {
      await open(d, [d.third, "A", n, n]);
      await enter(3, d.three);
      const save = await nextOut();
      theClubPuts(1, n);
      theClubPuts(2, n);
      await doing(save.answer);
      await wait(0);
      expect(screen(), "CONTROL: her new hole is in, and the two they cleared are blank").toEqual([n, n, d.three, n]);
      await turnTo(2);
      await pressWho(she);
      await settle();
    };

    it("a cleared hole is given another answer at once: it stays blank, and she is asked", async () => {
      await cleared("B");
      theClubsStands([n, n, d.three, n]);
    });

    it("a cleared hole had her own answer taken off at once: the two agree, and nothing is asked", async () => {
      await cleared("A");
      allStand(d, [n, n, d.three, n], false);
    });
  });
});

/**
 * A FIGURE THAT REACHED THE CLUB AND SAYS NO NUMBER OF ITS OWN (a file, 27 Dec 2026). The number of the card shows nobody was there, so the
 * figure itself has to: what the save names as read is the blank she had seen. It was written over, unread.
 */
describe.each([MY_CARD_IN_ORDER, MATCH_CARD_IN_ORDER, TAPPED_IN_ORDER, SIDE_CARD_IN_ORDER])("a figure that came with no number of its own: $name", (d: Door) => {
  const theirs = [d.third, d.other, d.three, n];
  const mine = [d.third, d.mine, d.three, n];

  it("pressed at once: the club's stands, she is asked, and Keep mine puts hers in", async () => {
    await theirsIsDrawnOver(d, n, d.other, theFilePuts);
    await enter(2, d.mine);
    await settle();
    theClubsStands(theirs);
    await press("Keep mine");
    await settle();
    expect(end()).toEqual({ club: mine, screen: mine, asked: false });
  });

  it("CONTROL: half a second after it was drawn: it goes in, and nothing is asked", async () => {
    await theirsIsDrawnOver(d, n, d.other, theFilePuts);
    await wait(500);
    await enter(2, d.mine);
    await settle();
    quietly(mine);
  });
});

it("a figure that came with no number, and she presses the one she had there before: asked once, and it is not sent again and again", async () => {
  const d = MY_CARD_IN_ORDER;
  await theirsIsDrawnOver(d, d.mine, d.other, theFilePuts);
  const before = posted.length;
  await enter(2, d.mine);
  await settle();
  theClubsStands([d.third, d.other, d.three, n]);
  await settle();
  expect(posted.length - before, "one press, one save, one question").toBe(1);
});

describe.each([MY_CARD_IN_ORDER, MATCH_CARD_IN_ORDER])("one save has a hole scored over at once and one scored over once it was read: $name", (d: Door) => {
  /** Their 2nd and 3rd come with one answer. She scores over the 3rd at once, the 2nd over a second later, and somebody scores the 1st meanwhile. */
  it.each([
    { what: "their 2nd still stands", again: false },
    { what: "somebody has given the 2nd that same score once more", again: true },
  ])("the 3rd is scored over at once and the 2nd once it was read, and $what: she is asked about the 3rd first, and the 2nd is judged by its own press", async ({ again }) => {
    await open(d, [d.third, n, n, n]);
    await enter(4, d.oneAgain);
    const save = await nextOut();
    theClubPuts(2, d.other);
    theClubPuts(3, d.three);
    await doing(save.answer);
    await wait(0);
    expect(screen(), "CONTROL: both are drawn").toEqual([d.third, d.other, d.three, d.oneAgain]);
    await put(3, d.mine);
    await wait(1_200);
    for (const early of out()) await doing(early.lose);
    await enter(2, d.mine);
    theClubPuts(1, d.one);
    if (again) for (const v of [d.third, d.other]) theClubPuts(2, v);
    let both = await nextOut(20_000);
    for (let i = 0; i < 3 && (posted.at(-1)!.order!.n[1] === null || posted.at(-1)!.order!.n[2] === null); i += 1) {
      await doing(both.lose);
      both = await nextOut(20_000);
    }
    await doing(both.answer);
    await wait(10);
    expect({ held: club.held, rows: twoFigures() }).toEqual({ held: [d.one, d.other, d.three, d.oneAgain], rows: [`Mine${d.mine}`, `Theirs${d.three}`] });
    await press("Keep mine");
    await settle();
    expect({ held: club.held, asked: asking() }).toEqual({ held: [d.one, again ? d.other : d.mine, again ? d.three : d.mine, d.oneAgain], asked: again });
  });
});

/**
 * KEEP MINE IS ANSWERED ONCE (ruling 4). Asked about hole 2 she keeps hers, and that answer draws their 3rd, which she scores over in the same
 * instant. One save has both. The club names both, for the save says the older number; her answer on the 2nd was given knowing theirs, so she is
 * asked about the 3rd alone. The figures are all different, so the question's rows say which hole they are.
 */
describe.each([MY_CARD_IN_ORDER, MATCH_CARD_IN_ORDER])("Keep mine draws one more of theirs, and it is scored over at once: $name", (d: Door) => {
  it("she is asked about that hole and not about the one she has answered, and both of hers are at the club in the end", async () => {
    await open(d, [d.third, n, n, n]);
    await enter(2, d.mine);
    const save = await nextOut();
    theClubPuts(2, d.other);
    theClubPuts(3, d.three);
    await doing(save.answer);
    await wait(0);
    expect(twoFigures(), "CONTROL: asked about hole 2 alone").toEqual([`Mine${d.mine}`, `Theirs${d.other}`]);
    await wait(2_000);
    await press("Keep mine");
    expect(screen()[2], "CONTROL: the answer drew their 3rd").toBe(d.three);
    await put(3, d.mine);
    // Both presses in one save. One that left with the 2nd alone is lost, and the next has them both.
    let both = await nextOut(20_000);
    for (let i = 0; i < 3 && (posted.at(-1)!.order!.n[1] === null || posted.at(-1)!.order!.n[2] === null); i += 1) {
      await doing(both.lose);
      both = await nextOut(20_000);
    }
    expect(posted.at(-1)!.card, "CONTROL: one save has her 2nd and her 3rd").toEqual([d.third, d.mine, d.mine, n]);
    await doing(both.answer);
    await wait(10);
    expect({ third: club.held[2], asked: asking(), rows: twoFigures() }).toEqual({ third: d.three, asked: true, rows: [`Mine${d.mine}`, `Theirs${d.three}`] });
    await press("Keep mine");
    await settle();
    const hers = [d.third, d.mine, d.mine, n];
    expect(end()).toEqual({ club: hers, screen: hers, asked: false });
  });
});

/** THE OWN MATCH CARD SAYS WHAT CAME IN, in the words My card has, for nothing else shows that a hole she is not on has changed (UI/UX, 27 Dec). */
describe("the own match card's line for what somebody else has just given a hole", () => {
  theClubKeepsMarks();
  const ann: Door = { ...MATCH_CARD_IN_ORDER, screen: () => strokes(false, true, true) };

  it.each([
    { what: "a score", had: n, theirs: ann.other, now: "6" },
    { what: "a pick-up", had: n, theirs: "P" as const, now: "picked up" },
    { what: "a blank", had: ann.one, theirs: n, now: "blank" },
  ])("$what: it is said, by the hole's number and what is there now", async ({ had, theirs, now }) => {
    await theirsIsDrawnOver(ann, had, theirs);
    expect(says()).toContain(`Your card was ${CHANGED}. Hole 2 is now ${now}. Check it.`);
  });

  it("a side's one ball is the side's card, and nobody's own", async () => {
    await theirsIsDrawn(SIDE_CARD_IN_ORDER);
    expect(says()).toContain(`Your side’s card was ${CHANGED}. Hole 2 is now ${SIDE_CARD_IN_ORDER.other}. Check it.`);
  });

  /** `ballOf` is the cure's name for it, handed on loosely so that this row is typed before there is one. */
  it("where one person keeps the cards of a group, each ball's line has its own name, and none is \"yours\"", async () => {
    const theirBall = { ballOf: "Bea Zz" } as Record<string, string>;
    await theirsIsDrawn({ ...ann, screen: () => cloneElement(strokes(false, true, true), theirBall) });
    expect(says()).toContain(`Bea Zz’s card was ${CHANGED}. Hole 2 is now ${ann.other}. Check it.`);
    expect(says()).not.toContain(`Your card was ${CHANGED}`);
  });

  it("CONTROL: her own scores say nothing", async () => {
    await open(ann, [ann.third, n, n, n]);
    await enter(2, ann.mine);
    await settle();
    await enter(3, ann.three);
    await settle();
    quietly([ann.third, ann.mine, ann.three, n]);
  });

  it("a press at once does not take it away, and one half a second later does", async () => {
    const SAID = `Hole 2 is now ${ann.other}`;
    await theirsIsDrawn(ann);
    await put(4, ann.mine);
    expect(says(), "nobody has read it").toContain(SAID);
    await wait(500);
    await put(4, ann.third);
    expect(says()).not.toContain(SAID);
  });
});

/**
 * WHAT SUCH A SAVE SAYS, AND WHAT STAYS ON THE PHONE (27 Dec 2026). It names as read what she had seen on that one hole, and says the club's
 * number from before theirs was drawn. The copy kept on the phone names the club's card as it is, and so does a save that says no order.
 */
describe.each([MY_CARD_IN_ORDER, TAPPED_IN_ORDER])("what is posted and what is kept after a press at once: $name", (d: Door) => {
  const truly = [d.third, d.other, d.three, n];
  const pressedAtOnce = async () => {
    await theirsIsDrawn(d);
    await put(2, d.mine);
    await nextOut();
  };

  it("the save says the older number and the blank she had seen, on that hole and no other, in the fields there were", async () => {
    await pressedAtOnce();
    const { order, card } = posted.at(-1)!;
    expect({ fields: Object.keys(order!).sort(), seen: order!.seen, read: club.carried.at(-1)!.read, card }).toEqual({
      fields: ["n", "p", "seen"],
      seen: 7,
      read: [d.third, n, d.three, n],
      card: [d.third, d.mine, d.three, n],
    });
  });

  it("CONTROL: half a second later it says the club's number now, and their figure as read", async () => {
    await theirsIsDrawn(d);
    await wait(500);
    await put(2, d.mine);
    await nextOut();
    expect({ seen: posted.at(-1)!.order!.seen, read: club.carried.at(-1)!.read }).toEqual({ seen: row.writeNo, read: truly });
  });

  it("the copy on the phone names their figure as read: it is the club's card, and the older one is in the save alone", async () => {
    await pressedAtOnce();
    const kept = [...phone.kept.values()].filter((said) => said.startsWith("{")).map((said) => JSON.parse(said) as unknown);
    const read =
      d === TAPPED_IN_ORDER
        ? kept.flatMap((copy) => (copy && typeof copy === "object" && "strokes" in copy && "read" in copy ? [(copy as { read: unknown }).read] : []))
        : [figuresOf(JSON.parse(phone.kept.get(clubHeldKey("s1", d.id)) ?? "[]") as KeptHole[])];
    expect(read).toEqual([truly]);
  });
});

it.each(FROM_BEFORE.filter((d) => [TAPPED_IN_ORDER.key, MATCH_CARD_IN_ORDER.key, ROUND_CODE_IN_ORDER.key].includes(d.key)))("CONTROL: a save that says no order names their figure as read, however soon the press: $name", async (d: Door) => {
  await theirsIsDrawn(d);
  await put(2, d.mine);
  await nextOut();
  expect({ order: posted.at(-1)!.order, read: club.carried.at(-1)!.read }).toEqual({ order: undefined, read: [d.third, d.other, d.three, n] });
});
