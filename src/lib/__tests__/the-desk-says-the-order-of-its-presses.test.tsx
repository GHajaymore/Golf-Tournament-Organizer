import { describe, expect, it } from "vitest";
import { SAVE_THEM_NOW } from "@/lib/domain/score-refusal";
import { cleanSaveFrom, type SaveFrom } from "@/lib/domain/save-order";
import { aFreshPhoneForEachRow, club, doing, drawn, n, nextOut, open, out, phone, press, says, secondOut, settle, wait, type Card, type Cell, type Door } from "./lost-score-doors";
import { aClubThatReadsTheOrder, DESK_FROM_BEFORE, DESK_IN_ORDER, DESK_STROKES_IN_ORDER, posted, row, theClubPuts } from "./ordered-doors";
import { act } from "./pressable";

/**
 * AN OLDER PRESS NEVER LANDS OVER A NEWER ONE ON SCORE ENTRY'S MATCH EITHER (24 Dec 2026), and the press after a Clear whose answer
 * was lost does not send the old card back. Written before the desk said an order. Each answer is the last thing a person said of
 * the hole, knowing what the screen showed them. The desk sends nothing by itself: what did not go waits for Save them now.
 */
aFreshPhoneForEachRow();
aClubThatReadsTheOrder();

const CHANGED = "changed at the club or on another phone";
const button = (name: string) => phone.box.all().find((x) => x.nodeName === "BUTTON" && (x.getAttribute("aria-label") ?? x.textContent) === name);
const NAMES = { A: "to Ann Zz", B: "to Ben Zz", H: "halved" } as const;

/** One of the desk's two cards: who won each hole, on the grid, or Ann's strokes. */
type Desk = { d: Door; is: (hole: number, v: Cell) => Promise<void>; shows: () => Card };
const TAPS: Desk = {
  d: DESK_IN_ORDER,
  is: async (hole, v) => {
    const now = TAPS.shows()[hole - 1];
    const pressed = (v ?? now) as "A" | "B" | "H";
    await press(`Hole ${hole} ${NAMES[pressed]}`);
  },
  shows: () => [1, 2, 3, 4].map((hole) => (["A", "B", "H"] as const).find((v) => button(`Hole ${hole} ${NAMES[v]}`)?.getAttribute("aria-pressed") === "true") ?? n),
};
const STROKES: Desk = {
  d: DESK_STROKES_IN_ORDER,
  is: async (hole, v) => {
    act(() => Object.values(drawn.pages)[0].onSet!("A", hole - 1, v));
    await wait(0);
  },
  shows: () => [...Object.values(drawn.pages)[0].cards!.A],
};
const DESKS = [TAPS, STROKES].map((desk) => ({ ...desk, name: desk.d.name }));

const lands = async () => {
  const save = await nextOut();
  await doing(save.arrive);
  await doing(save.lose);
};
const noSignal = async () => doing((await nextOut()).lose);
const savesThem = async () => {
  await press(SAVE_THEM_NOW);
  await settle();
};
const asked = () => /changed elsewhere/i.test(says());

describe.each(DESKS)("the last press stands: $name", ({ d, is, shows }) => {
  const start: Card = [d.third, n, n, n];
  /** Both hold this, and nobody is asked or told of another score. */
  const quietly = (card: Card) => {
    expect({ club: club.held, screen: shows(), asked: asked() }).toEqual({ club: card, screen: card, asked: false });
    expect(says()).not.toContain(CHANGED);
  };

  it("row 2: a score lands and its answer is lost, and the first is put back: the first stands, and nobody is asked", async () => {
    await open(d, start);
    await is(1, d.mine);
    await lands();
    expect(club.held[0], "CONTROL: it landed").toBe(d.mine);
    await is(1, d.third);
    await settle();
    quietly(start);
  });

  it("row 3: a score with no signal, and somebody else has given the hole one and taken it off since: it stays blank, the person is told, and a second press goes in", async () => {
    await open(d, start);
    await is(3, d.mine);
    await noSignal();
    theClubPuts(3, d.other);
    theClubPuts(3, n);
    await savesThem();
    expect({ club: club.held, screen: shows(), asked: asked() }).toEqual({ club: start, screen: start, asked: true });
    await is(3, d.mine);
    await settle();
    quietly([d.third, n, d.mine, n]);
  });

  it("row 4: Clear lands and its answer is lost, and hole 4 is given a score: only hole 4 is on the card, and nothing is said of the rest", async () => {
    await open(d, [d.mine, d.other, d.third, n]);
    await press("Clear");
    await lands();
    expect(club.held, "CONTROL: it landed").toEqual([n, n, n, n]);
    await is(4, d.mine);
    await settle();
    quietly([n, n, n, d.mine]);
  });

  it("row 4: the same, where holes on it were given their scores on this screen", async () => {
    await open(d, [d.mine, n, n, n]);
    await is(2, d.other);
    await settle();
    await is(3, d.third);
    await settle();
    await press("Clear");
    await lands();
    await is(4, d.mine);
    await settle();
    quietly([n, n, n, d.mine]);
  });

  it("a Clear held on its way, and hole 4 given a score meanwhile: the Clear arrives last, and takes nothing off", async () => {
    const card = [d.mine, d.other, d.third, n];
    await open(d, card);
    await press("Clear");
    const held = await nextOut();
    await doing(held.lose);
    await is(4, d.mine);
    await settle();
    await doing(held.arrive);
    quietly([d.mine, d.other, d.third, d.mine]);
  });

  it("a Clear lands and its answer is lost, and Save them now is pressed: what is on the screen is asked for again, and goes back", async () => {
    const card = [d.mine, d.other, d.third, n];
    await open(d, card);
    await press("Clear");
    await lands();
    await savesThem();
    quietly(card);
  });

  it("the same, and somebody else has scored the first hole since: theirs stands, and the person is told", async () => {
    await open(d, [d.mine, d.other, d.third, n]);
    await press("Clear");
    await lands();
    theClubPuts(1, d.third);
    await savesThem();
    expect({ club: club.held, asked: asked() }).toEqual({ club: [d.third, n, n, n], asked: true });
  });

  it("a Clear is answered, and a hole is given a score after it: it goes in", async () => {
    await open(d, [d.mine, d.other, n, n]);
    await press("Clear");
    await settle();
    await is(1, d.other);
    await settle();
    quietly([d.other, n, n, n]);
  });

  it("row 5: a score lands, its answer is lost, and the club changes it: what the club put stands, and the person is told", async () => {
    await open(d, start);
    await is(1, d.mine);
    await lands();
    theClubPuts(1, d.other);
    await savesThem();
    const stands = [d.other, n, n, n];
    expect({ club: club.held, screen: shows(), asked: asked() }).toEqual({ club: stands, screen: stands, asked: false });
    expect(says()).toContain(`Hole 1 is ${typeof d.other === "number" ? d.other : "won by Ann Zz"}, ${CHANGED}.`);
    // They have now seen the club's, so the next press goes over it.
    await is(1, d.mine);
    await settle();
    quietly([d.mine, n, n, n]);
  });

  it("row 6: the two saves are answered in their order: the later stands", async () => {
    await open(d, start);
    await is(1, d.mine);
    await settle();
    await is(1, d.third);
    await settle();
    quietly(start);
  });

  it("row 8: the same save arrives twice: it is written once, and nobody is asked", async () => {
    await open(d, start);
    await is(1, d.mine);
    await lands();
    const no = row.writeNo;
    await savesThem();
    quietly([d.mine, n, n, n]);
    expect(row.writeNo).toBe(no);
    expect(posted.at(-1)?.order, "sent again exactly as it was made").toEqual(posted[0].order);
  });

  it("row 12: a file is read in between the page and the press, and leaves the score the page had read: the person is told, and the press after that goes in", async () => {
    await open(d, start);
    theClubPuts(1, d.other);
    theClubPuts(1, d.third);
    await is(1, d.mine);
    await settle();
    expect({ club: club.held, screen: shows(), asked: asked() }).toEqual({ club: start, screen: start, asked: true });
    await is(1, d.mine);
    await settle();
    quietly([d.mine, n, n, n]);
  });

  it("the club can read the order of every save, with a number for each hole pressed and none for the others, and the count only goes up", async () => {
    await open(d, start);
    await is(3, d.mine);
    await settle();
    await is(2, d.other);
    await settle();
    await press("Clear");
    await settle();
    await is(1, d.mine);
    await settle();
    const orders = posted.map(({ order }) => cleanSaveFrom(order, 4));
    expect(orders.map((order) => typeof order)).toEqual(["object", "object", "object", "object"]);
    const said = orders as SaveFrom[];
    expect(new Set(said.map((order) => order.p)).size, "one page").toBe(1);
    expect(said.map((order) => order.n.map((no) => no !== null))).toEqual([[false, false, true, false], [false, true, true, false], [true, false, false, false], [true, false, false, false]]);
    const last = said.map((order) => Math.max(...order.n.map((no) => no ?? 0)));
    expect(last).toEqual([...new Set(last)].sort((a, b) => a - b));
  });
});

/** The desk's strokes go one after another, so only two taps are ever out at once. */
describe("two taps on their way at once", () => {
  const { d, is, shows } = TAPS;
  it.each([
    { row: "row 1", then: "the first is put back", next: d.third },
    { row: "row 7", then: "a third result is given", next: d.other },
  ])("$row: a tap is held on its way, $then and lands, and then the held one arrives: the later stands", async ({ next }) => {
    await open(d, [d.third, n, n, n]);
    await is(1, d.mine);
    const held = await nextOut();
    await is(1, next);
    const second = await secondOut(held);
    expect(second, "CONTROL: both are out").toBeDefined();
    await doing(second!.answer);
    await doing(held.arrive);
    await settle();
    expect(out()).toEqual([]);
    expect({ club: club.held, screen: shows(), asked: asked() }).toEqual({ club: [next, n, n, n], screen: [next, n, n, n], asked: false });
  });
});

it("row 9: a stroke with no signal, and somebody else has scored another hole only: it is written, and theirs is drawn and said", async () => {
  const { d, is, shows } = STROKES;
  await open(d, [d.third, n, n, n]);
  await is(3, d.mine);
  await noSignal();
  theClubPuts(2, d.other);
  await savesThem();
  const card = [d.third, d.other, d.mine, n];
  expect({ club: club.held, screen: shows(), asked: asked() }).toEqual({ club: card, screen: card, asked: false });
  expect(says()).toContain(`Hole 2 is now ${d.other}`);
});

describe.each(DESK_FROM_BEFORE)("row 11: a page drawn before the club said its number: $name", (d: Door) => {
  const { is } = d.id === "A" ? STROKES : TAPS;
  it("says no order, and is judged as it was: nothing of it is refused", async () => {
    await open(d, [d.third, n, n, n]);
    await is(1, d.mine);
    await settle();
    await is(3, d.three);
    await settle();
    expect(club.held).toEqual([d.mine, n, d.three, n]);
    expect(posted.map(({ order }) => order)).toEqual([undefined, undefined]);
  });
});
