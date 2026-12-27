import { describe, expect, it } from "vitest";
import { cleanSaveFrom, type SaveFrom } from "@/lib/domain/save-order";
import { aFreshPhoneForEachRow, asking, backTo, club, DESK_CASUAL, DESK_SAVED, DESK_SIDE, doing, end, enter, n, nextOut, open, out, press, put, reload, says, screen, settle, shut, TEAM, tryAgain, wait, type Card, type Cell, type Door } from "./lost-score-doors";
import {
  aClubThatReadsTheOrder, DESK_CARDS_IN_ORDER, holeOnTheCard, onTheScreen, PICKED_UP_AT_THE_DESK, posted, pressPickedUp, row, theClubKeepsMarks, theClubPuts, theFilePuts, theirsIsDrawn, theirsIsDrawnOver, theRealCards, turnTo, twoFigures,
} from "./ordered-doors";

/**
 * AN OLDER PRESS NEVER LANDS OVER A NEWER ONE ON SCORE ENTRY'S OTHER CARDS EITHER (24 Dec 2026): a player's strokes, and a side's
 * card, saving by themselves on a casual round and by the Save button at a desk. Written before these cards said an order. Each
 * answer is the last thing a person said of the hole, knowing what the screen showed them. These cards send one save at a time, so
 * a save held on its way is one the screen has given up on.
 */
aFreshPhoneForEachRow();
aClubThatReadsTheOrder();

const CHANGED = "changed at the club or on another phone";
const quietly = (card: Card) => {
  expect(end()).toEqual({ club: card, screen: card, asked: false });
  expect(says()).not.toContain(CHANGED);
};
/** It lands, and its answer never comes. */
const lost = async () => {
  const save = await nextOut();
  await doing(save.arrive);
  await doing(save.lose);
};
/** It does not land. */
const noSignal = async () => doing((await nextOut()).lose);
const goesAgain = async () => {
  await tryAgain();
  await settle();
};

describe.each(DESK_CARDS_IN_ORDER)("the last press stands: $name", (d: Door) => {
  const start: Card = [d.third, n, n, n];

  it.each([
    { row: "row 1", then: "the first is put back with another hole", next: d.third },
    { row: "row 7", then: "a third score is given with another hole", next: d.other },
  ])("$row: a score is held on its way, $then and lands, and then the held one arrives: the later stands", async ({ next }) => {
    await open(d, start);
    await enter(1, d.mine);
    const held = await nextOut();
    await doing(held.lose);
    await enter(1, next);
    await enter(3, d.three);
    await settle();
    const card = [next, n, d.three, n];
    expect(club.held, "CONTROL: the later is in").toEqual(card);
    await doing(held.arrive);
    quietly(card);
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

  it("row 3: a score with no signal, and somebody else has given the hole one and taken it off since: it stays blank, the person is asked, and Keep mine goes in", async () => {
    await open(d, start);
    await enter(3, d.mine);
    await noSignal();
    theClubPuts(3, d.other);
    theClubPuts(3, n);
    await goesAgain();
    expect({ club: club.held, asked: asking() }).toEqual({ club: start, asked: true });
    await press("Keep mine");
    await settle();
    quietly([d.third, n, d.mine, n]);
  });

  it("row 3: the same, and Use theirs: the hole is blank, and nothing waits", async () => {
    await open(d, start);
    await enter(3, d.mine);
    await noSignal();
    theClubPuts(3, d.other);
    theClubPuts(3, n);
    await goesAgain();
    await press("Use theirs");
    await settle();
    quietly(start);
    expect(says()).not.toContain("Not saved");
  });

  it("asked about one hole, the others typed here are not asked about, and go in with the answer", async () => {
    await open(d, start);
    await enter(1, d.mine);
    await lost();
    await put(1, d.other);
    await put(3, d.mine);
    theClubPuts(3, d.other);
    await goesAgain();
    expect({ club: club.held, asked: asking() }).toEqual({ club: [d.mine, n, d.other, n], asked: true });
    await press("Use theirs");
    await settle();
    quietly([d.other, n, d.other, n]);
  });

  it("row 5: a score lands, its answer is lost, and the club changes it: what the club put stands, nobody is asked, and the person is told", async () => {
    await open(d, start);
    await enter(1, d.mine);
    await lost();
    theClubPuts(1, d.other);
    await goesAgain();
    const stands = [d.other, n, n, n];
    expect(end()).toEqual({ club: stands, screen: stands, asked: false });
    const TOLD = `Hole 1 is ${d.other}, ${CHANGED}. Your ${d.mine} is not on the card. If ${d.mine} is right, enter it again.`;
    expect(says()).toContain(TOLD);
    await enter(3, d.three);
    await settle();
    expect(says(), "another hole takes nothing back").toContain(TOLD);
    // They have now seen the club's, so the next press goes over it.
    await enter(1, d.mine);
    await settle();
    quietly([d.mine, n, d.three, n]);
  });

  it("row 6: the two saves arrive in their order: the later stands", async () => {
    await open(d, start);
    await enter(1, d.mine);
    await doing((await nextOut()).answer);
    await enter(1, d.third);
    await settle();
    quietly(start);
  });

  it("row 8: the same save arrives twice: it is written once, sent as it was made, and nobody is asked", async () => {
    await open(d, start);
    await enter(1, d.mine);
    await lost();
    const no = row.writeNo;
    await goesAgain();
    quietly([d.mine, n, n, n]);
    expect(row.writeNo).toBe(no);
    expect(posted.length, "CONTROL: it went again").toBeGreaterThan(1);
    expect(posted[0].order).toBeDefined();
    expect(posted.at(-1)!.order).toEqual(posted[0].order);
  });

  it("row 9: a score with no signal, and somebody else has changed another hole only: it is written, and theirs is drawn", async () => {
    await open(d, start);
    await enter(3, d.mine);
    await noSignal();
    theClubPuts(2, d.other);
    await goesAgain();
    quietly([d.third, d.other, d.mine, n]);
  });

  it("row 10: asked, and the other score is changed once more before Use theirs is pressed: their last one stands", async () => {
    await open(d, start);
    await enter(3, d.mine);
    await noSignal();
    theClubPuts(3, d.other);
    await goesAgain();
    expect(asking(), "CONTROL: asked").toBe(true);
    theClubPuts(3, d.third);
    await press("Use theirs");
    await enter(2, d.mine);
    await settle();
    quietly([d.third, d.mine, d.third, n]);
  });

  it("row 12: a file is read in between the page and the press, and leaves the score the page had read: the person is asked", async () => {
    await open(d, start);
    theClubPuts(1, d.other);
    theClubPuts(1, d.third);
    await enter(1, d.mine);
    await settle();
    expect({ club: club.held, asked: asking() }).toEqual({ club: start, asked: true });
  });

  it("the club can read the order of every save, with the number of each tap, and none for the holes nobody pressed", async () => {
    await open(d, start);
    await enter(3, d.three);
    await doing((await nextOut()).answer);
    await enter(1, d.mine);
    await settle();
    expect(posted.map(({ order }) => typeof cleanSaveFrom(order, 4))).toEqual(posted.map(() => "object"));
    const orders = posted.map(({ order }) => order as SaveFrom);
    expect(orders[0]).toMatchObject({ seen: 7, n: [null, null, expect.any(Number), null] });
    expect(orders.at(-1)).toMatchObject({ seen: 8, n: [orders[0].n[2]! + 1, null, orders[0].n[2], null] });
  });

  it("the copy on the device keeps the order, and a page opened again sends it exactly as it was made", async () => {
    await open(d, start);
    await enter(3, d.three);
    await noSignal();
    const made = posted[0].order;
    await reload();
    await goesAgain();
    expect(made).toBeDefined();
    expect(posted.length).toBeGreaterThan(1);
    expect(posted.slice(1).map(({ order }) => order)).toEqual(posted.slice(1).map(() => made));
    quietly([d.third, n, d.three, n]);
  });

  it("a score kept on the device, and somebody else has given the hole one and taken it off before the page is opened again: the person is asked", async () => {
    await open(d, start);
    await enter(3, d.mine);
    await noSignal();
    await shut();
    theClubPuts(3, d.other);
    theClubPuts(3, n);
    await reload();
    await goesAgain();
    expect({ club: club.held, asked: asking() }).toEqual({ club: start, asked: true });
  });
});

it("the count is one for the page: it is never begun again on another card, nor when a card is opened again", async () => {
  const counted: { p: string; no: number }[] = [];
  for (const d of [...DESK_CARDS_IN_ORDER, DESK_CARDS_IN_ORDER[0]]) {
    await open(d, [d.third, n, n, n]);
    await enter(2, d.mine);
    await settle();
    const { p, n: numbers } = posted.at(-1)!.order!;
    counted.push({ p, no: numbers[1]! });
    await shut();
  }
  expect(new Set(counted.map(({ p }) => p)).size, "one page, one name").toBe(1);
  const numbers = counted.map(({ no }) => no);
  expect(numbers).toEqual([...new Set(numbers)].sort((a, b) => a - b));
});

describe.each([DESK_CASUAL, DESK_SAVED, DESK_SIDE, TEAM])("row 11: a page drawn before the club said its number: $name", (d: Door) => {
  it("says no order, and is judged as it was: nothing of it is refused", async () => {
    await open(d, [d.third, n, n, n]);
    await enter(1, d.mine);
    await settle();
    await enter(3, d.three);
    await settle();
    expect(posted.map(({ order }) => order)).toEqual(posted.map(() => undefined));
    quietly([d.mine, n, d.three, n]);
  });

  it("a copy it kept on the device still goes, from the page that is drawn now", async () => {
    await open(d, [d.third, n, n, n]);
    await enter(3, d.three);
    await noSignal();
    await backTo(DESK_CARDS_IN_ORDER.find((one) => one.key === d.key)!.screen());
    await goesAgain();
    expect(club.held).toEqual([d.third, n, d.three, n]);
    // Once it is in, this page says its order like any other.
    await enter(1, d.mine);
    await settle();
    expect(screen()).toEqual([d.mine, n, d.three, n]);
    expect(typeof cleanSaveFrom(posted.at(-1)!.order, 4)).toBe("object");
  });
});

/**
 * SOMEBODY ELSE'S FIGURE COMES IN WHILE THE FINGER IS ON ITS WAY DOWN (26 Dec 2026; written before the cure). An answer draws the score
 * another person gave a hole, and the desk types into that hole in the same instant. Nobody has read it yet, so the club's stands and the
 * desk is asked; half a second later it is the desk's to change. The phones' rows are in `every-press-is-judged-in-its-order`.
 */
describe.each(DESK_CARDS_IN_ORDER)("a press just after somebody else's figure is drawn: $name", (d: Door) => {
  const theirs: Card = [d.third, d.other, d.three, n];
  const mine: Card = [d.third, d.mine, d.three, n];
  const stillTheirs = () => expect({ club: club.held, asked: asking() }).toEqual({ club: theirs, asked: true });

  it("at once: the club's stands, both figures are put to the desk, and its own goes in when it says so", async () => {
    await theirsIsDrawn(d);
    await enter(2, d.mine);
    await settle();
    stillTheirs();
    expect(twoFigures()).toEqual([`Mine${d.mine}`, `Theirs${d.other}`]);
    await press("Keep mine");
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

  it("at once, and it is the box emptied: the club's stands, and the desk is asked", async () => {
    await theirsIsDrawn(d);
    await enter(2, n);
    await settle();
    stillTheirs();
  });

  it("CONTROL: at once, and it is the figure they gave: the two agree, and nothing is asked", async () => {
    await theirsIsDrawn(d);
    await enter(2, d.other);
    await settle();
    quietly(theirs);
  });

  it("at once, and it is the figure they gave, and another a minute later: it goes in, and nothing is asked", async () => {
    await theirsIsDrawn(d);
    await put(2, d.other);
    await wait(60_000);
    await enter(2, d.mine);
    await settle();
    quietly(mine);
  });

  it("CONTROL: the same, and somebody has changed it at the club in that minute: theirs stands, and the desk is asked", async () => {
    await theirsIsDrawn(d);
    await put(2, d.other);
    await wait(60_000);
    theClubPuts(2, d.third);
    await enter(2, d.mine);
    await settle();
    expect({ club: club.held, asked: asking() }).toEqual({ club: [d.third, d.third, d.three, n], asked: true });
  });

  it("at once, and changed again before the club has answered: the desk's own figure covered theirs, so it is still asked", async () => {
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
    await noSignal();
    await wait(2_000);
    await enter(2, d.third);
    await settle();
    stillTheirs();
  });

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

  // The question came with the club's newer card, and hole 4 was not on the screen until it was answered: what the desk has seen of it begins there.
  it.each(["Use theirs", "Keep mine"])("the question is answered with %s, which draws their 4th as well, and the 4th is typed over at once: theirs stands, and the desk is asked about it", async (answer) => {
    await answered(answer);
    await enter(4, d.mine);
    await settle();
    expect({ fourth: club.held[3], asked: asking() }).toEqual({ fourth: d.other, asked: true });
  });

  it("CONTROL: the same with Use theirs, and the 4th is typed over half a second later: it goes in, and nothing is asked", async () => {
    await answered("Use theirs");
    await wait(500);
    await enter(4, d.mine);
    await settle();
    quietly([d.third, n, d.other, d.mine]);
  });
});

/**
 * "PICKED UP" AT THE DESK (27 Dec 2026): the phones' own button, on a player's strokes and on a ball of a side's card. It is read off what the desk
 * had seen, as on the phones (`every-press-is-judged-in-its-order`), and pressed here on the real card. The clock is held.
 */
describe("Picked up, just after somebody else's answer is drawn, at the desk", () => {
  theClubKeepsMarks();
  theRealCards();
  const { strokes, team } = PICKED_UP_AT_THE_DESK;
  const pressed = async (d: Door, had: Cell, theirs: Cell, after = 0): Promise<void> => {
    await theirsIsDrawnOver(d, had, theirs);
    await turnTo(2);
    await wait(after);
    await pressPickedUp(2);
    await wait(200);
  };
  const stands = (d: Door, second: Cell) => {
    const card = [d.third, second, d.three, n];
    expect({ club: club.held, screen: onTheScreen(d), asked: asking() }).toEqual({ club: card, screen: card, asked: false });
  };

  it.each([strokes, team])("both picked up, $name: it stays picked up, nothing is asked, and the card moves on", async (d: Door) => {
    await pressed(d, n, "P");
    expect(holeOnTheCard(), "a pick-up is a hole finished").not.toBe(2);
    await settle();
    stands(d, "P");
  });

  it.each([strokes, team])("the desk takes the pick-up off as their 5 is drawn, $name: the 5 stands, the card stays on the hole, and the desk is asked", async (d: Door) => {
    await pressed(d, "P", d.one);
    expect(holeOnTheCard()).toBe(2);
    await settle();
    expect({ club: club.held, asked: asking() }).toEqual({ club: [d.third, d.one, d.three, n], asked: true });
  });

  /** On a side's card a box with a pick-up in it is empty already. Emptied by somebody who has not seen the pick-up, it says no score, and never his. */
  it("the box is emptied as their pick-up is drawn, a side's card: the pick-up stands, and the desk is asked", async () => {
    await theirsIsDrawnOver(team, team.one, "P");
    await enter(2, n);
    await settle();
    expect({ club: club.held, asked: asking() }).toEqual({ club: [team.third, "P", team.three, n], asked: true });
  });

  it.each([strokes, team])("CONTROL: half a second after their pick-up was drawn, $name: the button takes it off", async (d: Door) => {
    await pressed(d, n, "P", 500);
    expect(holeOnTheCard()).toBe(2);
    await settle();
    stands(d, n);
  });

  it.each([strokes, team])("CONTROL: half a second after their 5 was drawn over a pick-up, $name: the button picks up", async (d: Door) => {
    await pressed(d, "P", d.one, 500);
    await settle();
    stands(d, "P");
  });
});

/** A figure a file put there says no number of its own, so only the figure can show that somebody has been there. */
describe.each(DESK_CARDS_IN_ORDER)("a figure that came with no number of its own: $name", (d: Door) => {
  const mine: Card = [d.third, d.mine, d.three, n];

  it("typed over at once: the club's stands, the desk is asked, and Keep mine puts its own in", async () => {
    await theirsIsDrawnOver(d, n, d.other, theFilePuts);
    await enter(2, d.mine);
    await settle();
    expect({ club: club.held, asked: asking() }).toEqual({ club: [d.third, d.other, d.three, n], asked: true });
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

describe.each(DESK_CARDS_IN_ORDER)("one save has a hole typed over at once and one typed over once it was read: $name", (d: Door) => {
  /** Their 2nd and 3rd come with one answer. The desk types over the 3rd at once, the 2nd over a second later, and somebody scores the 1st meanwhile. */
  it.each([
    { what: "their 2nd still stands", again: false },
    { what: "somebody has given the 2nd that same score once more", again: true },
  ])("the 3rd is typed over at once and the 2nd once it was read, and $what: the desk is asked about the 3rd first, and the 2nd is judged by its own press", async ({ again }) => {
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
      await tryAgain();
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

/** KEEP MINE IS ANSWERED ONCE (ruling 4), as on the phones: asked about hole 2, the answer draws their 3rd, and that is typed over in the same instant. */
describe.each(DESK_CARDS_IN_ORDER)("Keep mine draws one more of theirs, and it is typed over at once: $name", (d: Door) => {
  it("the desk is asked about that hole and not about the one it has answered, and both of its own are at the club in the end", async () => {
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
    await enter(3, d.mine);
    // Both presses in one save. One that left with the 2nd alone is lost, and the next has them both.
    let both = await nextOut();
    for (let i = 0; i < 3 && (posted.at(-1)!.order!.n[1] === null || posted.at(-1)!.order!.n[2] === null); i += 1) {
      await doing(both.lose);
      await tryAgain();
      both = await nextOut();
    }
    expect(posted.at(-1)!.card, "CONTROL: one save has the 2nd and the 3rd").toEqual([d.third, d.mine, d.mine, n]);
    await doing(both.answer);
    await wait(10);
    expect({ third: club.held[2], asked: asking(), rows: twoFigures() }).toEqual({ third: d.three, asked: true, rows: [`Mine${d.mine}`, `Theirs${d.three}`] });
    await press("Keep mine");
    await settle();
    const its: Card = [d.third, d.mine, d.mine, n];
    expect(end()).toEqual({ club: its, screen: its, asked: false });
  });
});
