import { describe, expect, it, vi } from "vitest";
import { SAVE_THEM_NOW } from "@/lib/domain/score-refusal";
import { RESULT_ONLY_NO_CARD, type ResultOnly } from "@/lib/domain/result-only";
import { cleanSaveFrom, type SaveFrom } from "@/lib/domain/save-order";
import { aFreshPhoneForEachRow, club, doing, drawn, n, nextOut, open, out, phone, post, press, says, screen, secondOut, settle, wait, type Card, type Cell, type Door } from "./lost-score-doors";
import {
  aClubThatReadsTheOrder, aDeskOnTheMatch, aDeskWithAResult, aMatchAtTheClub, DESK_FROM_BEFORE, DESK_IN_ORDER, DESK_STROKES_IN_ORDER, DESK_TAPPED_IN_ORDER, holeOnTheCard, posted, pressWho, resultWritten, row, theClubPuts, theFilePuts,
  theirsIsDrawn, theirsIsDrawnOver, theRealCards, turnTo, type MatchHeld,
} from "./ordered-doors";
import { act } from "./pressable";
import type { HeldMatch } from "@/lib/domain/entry-under";
import { MATCH_CHANGED_ELSEWHERE } from "@/lib/domain/pending-card";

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
const asked = () => /changed elsewhere|has been changed since/i.test(says());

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

/**
 * A FINAL RESULT SENT AGAIN BY "SAVE THEM NOW", AND THE MATCH SAYS SOMETHING ELSE BY THEN (25 Dec 2026). Where the first send had landed
 * and only its answer was lost, the club rightly writes nothing the second time. The desk took that for saved: it said "Saved" over a
 * match somebody else had cleared, and forgot the result, on the screen and on the device. The club is `aMatchAtTheClub`.
 */
describe("a Final result sent again at the desk", () => {
  /** Over four holes: 2&1 is two up with one to play, so the 4th is not played. */
  const TWO_AND_ONE: MatchHeld = { holes: ["H", "A", "A", n], resultOnly: resultWritten("A", "2&1", 4).resultOnly, forfeitedBy: "" };
  const BLANK: MatchHeld = { holes: [n, n, n, n], resultOnly: "", forfeitedBy: "" };
  const SAYS_SAVED = /\bSaved(?![a-z])/;
  /** The result, by name, in words that say it is not on the match and what to do. */
  const TOLD = "the final result that was on this screen (Ann Zz won 2&1) has been taken off it. The match has been changed since, so the club’s card is shown. Enter the result again if it still stands.";
  let atTheClub: ReturnType<typeof aMatchAtTheClub>;
  let questions: string[];
  const openDesk = async () => {
    atTheClub = aMatchAtTheClub(4, BLANK);
    questions = [];
    vi.stubGlobal("confirm", (words: string) => (questions.push(words), true));
    await open(aDeskWithAResult(atTheClub), BLANK.holes);
  };
  const applies = async (margin?: string) => {
    if (margin !== undefined) phone.fire(phone.box.all().filter((x) => x.nodeName === "INPUT" && x.props.placeholder === "3&2")[0], "onChange", { target: { value: margin } });
    await press(/Apply result/);
  };
  const waiting = () => button(SAVE_THEM_NOW) !== undefined;
  const now = () => ({ club: atTheClub.held(), saved: SAYS_SAVED.test(says()), waiting: waiting(), asked: questions });

  const ELSEWHERE: { what: string; put: MatchHeld }[] = [
    { what: "cleared it", put: BLANK },
    { what: "entered another result", put: resultWritten("B", "1 UP", 4) },
    { what: "entered holes", put: { ...BLANK, holes: ["B", n, n, n] } },
  ];
  const sentAgainOver = async (arrives: boolean, put: MatchHeld) => {
    await openDesk();
    await applies("2&1");
    if (arrives) await lands();
    else await noSignal();
    expect({ club: atTheClub.held(), waiting: waiting() }, "CONTROL: whether it landed, and that it waits").toEqual({ club: arrives ? TWO_AND_ONE : BLANK, waiting: true });
    atTheClub.somebodyElsePuts(put);
    await savesThem();
  };
  /** Theirs stands, the result is said by name and never as saved; entered again it goes in, for the person has seen what stood there. */
  const toldAndEnteredAgain = async (put: MatchHeld) => {
    expect(now()).toEqual({ club: put, saved: false, waiting: false, asked: [] });
    expect(says()).toContain("This match was changed elsewhere");
    expect(says()).toContain(TOLD);
    await applies();
    await settle();
    expect(now()).toEqual({ club: TWO_AND_ONE, saved: true, waiting: false, asked: [] });
    expect(says()).not.toMatch(/changed elsewhere|changed since/);
  };

  it.each(ELSEWHERE)("it landed, its answer was lost, and somebody else has $what since: never said to be saved, named, and entered again it goes in", async ({ put }) => {
    await sentAgainOver(true, put);
    await toldAndEnteredAgain(put);
  });

  it.each(ELSEWHERE)("CONTROL: it never landed, and somebody else has $what since: the same", async ({ put }) => {
    await sentAgainOver(false, put);
    await toldAndEnteredAgain(put);
  });

  it("CONTROL: it landed, its answer was lost, and nothing has changed: saved, and nothing else is said", async () => {
    await openDesk();
    await applies("2&1");
    await lands();
    await savesThem();
    expect(now()).toEqual({ club: TWO_AND_ONE, saved: true, waiting: false, asked: [] });
    expect(says()).not.toMatch(/changed elsewhere|taken off/);
  });

  it("CONTROL: it landed, its answer was lost, and another is applied here: the later stands, and nobody is said to have changed the match", async () => {
    await openDesk();
    await applies("2&1");
    await lands();
    await applies("1 UP");
    await settle();
    expect(now()).toEqual({ club: resultWritten("A", "1 UP", 4), saved: true, waiting: false, asked: [] });
    expect(says()).not.toMatch(/changed elsewhere|taken off/);
  });

  it("CONTROL: it is held on its way, another is applied and lands, and then the first arrives: the later stands, and nothing is said", async () => {
    await openDesk();
    await applies("2&1");
    const held = await nextOut();
    await doing(held.lose);
    await applies("1 UP");
    await settle();
    await doing(held.arrive);
    await settle();
    expect(now()).toEqual({ club: resultWritten("A", "1 UP", 4), saved: true, waiting: false, asked: [] });
    expect(says()).not.toMatch(/changed elsewhere|taken off/);
  });
});

/**
 * THE LINE UNDER A RESULT TAKEN AGAIN NAMES THE NINES THE CLUB HOLDS (Golf's ruling d3, 25 Dec 2026). A Nassau pays on them. The desk
 * said "all three recorded" of the ones it had sent, over a match that held others. Ann won 2&1, and the nines typed here are a halved
 * front and Ann's back; the desk upstairs has Ann's front and a halved back. Either way Ann has won the match.
 */
describe("the nines of a result sent again at the desk", () => {
  const MINE: ResultOnly = { front: "H", back: "A" };
  const THEIRS: ResultOnly = { front: "A", back: "H" };
  const NOT_SAVED = (holds: string) => `Ann Zz v Ben Zz: the result was already saved. The nines typed here were not: the club holds ${holds}, entered since. Add the nines again if yours are right.`;
  const ALL_THREE = "Result saved. Nassau: all three recorded.";
  const holding = (nines: ResultOnly) => resultWritten("A", "2&1", 4, nines);
  let atTheClub: ReturnType<typeof aMatchAtTheClub>;
  const nine = (which: "front" | "back", v: "A" | "H" | "B") =>
    phone.fire(phone.box.all().filter((x) => x.nodeName === "INPUT" && String(x.props.name).endsWith(`-${which}`))[["A", "H", "B"].indexOf(v)], "onChange");
  const marginIs = (value: string) => phone.fire(phone.box.all().filter((x) => x.nodeName === "INPUT" && x.props.placeholder === "3&2")[0], "onChange", { target: { value } });
  /** This margin to Ann, with these nines, typed and not yet sent. */
  const typed = async (margin: string, nines: ResultOnly) => {
    atTheClub = aMatchAtTheClub(4, { holes: [n, n, n, n], resultOnly: "", forfeitedBy: "" });
    vi.stubGlobal("confirm", () => true);
    await open(aDeskWithAResult(atTheClub, true), [n, n, n, n]);
    marginIs(margin);
    if (nines.front) nine("front", nines.front);
    if (nines.back) nine("back", nines.back);
  };
  /** 2&1 to Ann with these nines, and Apply result: the save is on its way. */
  const applied = async (nines: ResultOnly = MINE) => {
    await typed("2&1", nines);
    await press(/Apply result/);
  };

  it("1 up with both nines Ann's is refused on the form, before it is sent; 2&1 with both is not (the Golf Pro's row 9, 25 Dec 2026)", async () => {
    const REFUSED = "Ann Zz can't win both nines and the match by only 1 up. Check the three results. If the match was conceded, the organizer records it under Not played out on Score entry.";
    await typed("1 UP", { front: "A", back: "A" });
    expect(phone.text()).toContain(REFUSED);
    marginIs("2&1");
    expect(phone.text()).not.toContain(REFUSED);
  });

  it.each<[string, ResultOnly, string]>([
    ["other nines", THEIRS, "front nine Ann Zz, back nine halved"],
    ["the front nine alone", { front: "A", back: n }, "front nine Ann Zz, back nine waiting"],
    // Ann won the match, so a nine that is not hers makes the other hers.
    ["the loser's front nine alone", { front: "B", back: n }, "front nine Ben Zz, back nine Ann Zz"],
    ["none", { front: n, back: n }, "front nine waiting, back nine waiting"],
    // One nine alone is not mine, either of them.
    ["another front nine", { front: "A", back: "A" }, "front nine Ann Zz, back nine Ann Zz"],
    ["no back nine", { front: "H", back: n }, "front nine halved, back nine Ann Zz"],
  ])("mine landed, its answer was lost, and the match has %s since: the club's are named, never mine, and added again mine go in", async (_, theirs, holds) => {
    await applied();
    await lands();
    expect(atTheClub.held(), "CONTROL: mine landed").toEqual(holding(MINE));
    atTheClub.somebodyElsePuts(holding(theirs));
    await savesThem();
    expect(atTheClub.held(), "theirs stand").toEqual(holding(theirs));
    expect(says()).toContain(NOT_SAVED(holds));
    expect(says()).not.toContain("recorded");
    expect(button(SAVE_THEM_NOW), "nothing waits to be sent").toBeUndefined();
    await press(/Apply result/);
    await settle();
    expect(atTheClub.held()).toEqual(holding(MINE));
    expect(says()).toContain(ALL_THREE);
  });

  it("the other order: theirs is in and mine never arrived: theirs stand, and mine are not said to be recorded", async () => {
    await applied();
    await noSignal();
    atTheClub.somebodyElsePuts(holding(THEIRS));
    await savesThem();
    expect(atTheClub.held()).toEqual(holding(THEIRS));
    expect(says()).toContain("This match was changed elsewhere");
    expect(says()).not.toMatch(/recorded|already saved/);
  });

  it("CONTROL: mine landed, its answer was lost, and nothing has changed: all three recorded", async () => {
    await applied();
    await lands();
    await savesThem();
    expect(atTheClub.held()).toEqual(holding(MINE));
    expect(says()).toContain(ALL_THREE);
    expect(says()).not.toContain("already saved");
  });

  // Nothing typed here is missing at the club, so the line is the plain one; and it counts the back nine somebody else gave.
  it("mine gave the front nine alone, and the back nine was added since: all three are recorded, as the club has them", async () => {
    await applied({ front: "H", back: n });
    await lands();
    atTheClub.somebodyElsePuts(holding(MINE));
    await savesThem();
    expect(atTheClub.held()).toEqual(holding(MINE));
    expect(says()).toContain(ALL_THREE);
    expect(says()).not.toContain("already saved");
  });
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

/**
 * SOMEBODY ELSE'S FIGURE COMES IN WHILE THE FINGER IS ON ITS WAY DOWN (26 Dec 2026; written before the cure). An answer draws the strokes
 * another person gave a hole, and the desk types into that hole in the same instant. Nobody has read it yet: the club's stands and is on
 * the screen, the desk is told, and a second press goes in. This card asks nothing: it says so, in the club's words, which are the
 * harness's own here, so the two figures in them are not read. The phones' rows are in `every-press-is-judged-in-its-order`.
 */
describe("a stroke just after somebody else's is drawn, in a match at the desk", () => {
  const { d, is, shows } = STROKES;
  const theirs: Card = [d.third, d.other, d.three, n];
  const now = () => ({ club: club.held, screen: shows(), asked: asked() });
  const stillTheirs = () => expect(now()).toEqual({ club: theirs, screen: theirs, asked: true });

  it.each([
    { what: "another score", v: d.mine },
    { what: "the box emptied", v: n },
  ])("at once, $what: the club's stands and is on the screen, the desk is told, and the press after that goes in", async ({ v }) => {
    await theirsIsDrawn(d);
    await is(2, v);
    await settle();
    stillTheirs();
    await is(2, v);
    await settle();
    const card = [d.third, v, d.three, n];
    expect(now()).toEqual({ club: card, screen: card, asked: false });
  });

  it("CONTROL: half a second after it was drawn: it goes in, and the desk is told nothing", async () => {
    await theirsIsDrawn(d);
    await wait(500);
    await is(2, d.mine);
    await settle();
    const card = [d.third, d.mine, d.three, n];
    expect(now()).toEqual({ club: card, screen: card, asked: false });
  });

  it("CONTROL: at once, and it is the figure they gave: the two agree, and the desk is told nothing", async () => {
    await theirsIsDrawn(d);
    await is(2, d.other);
    await settle();
    expect(now()).toEqual({ club: theirs, screen: theirs, asked: false });
  });

  it("at once, and that save is lost, and changed again two seconds later: theirs still stands, and the desk is told", async () => {
    await theirsIsDrawn(d);
    await is(2, d.mine);
    await noSignal();
    await wait(2_000);
    await is(2, d.third);
    await settle();
    stillTheirs();
  });

  it("a refusal of hole 3 draws their 4th as well, and the 4th is typed over at once: theirs stands, and the desk is told", async () => {
    await open(d, [d.third, n, n, n]);
    await is(3, d.mine);
    const save = await nextOut();
    theClubPuts(3, d.other);
    theClubPuts(4, d.other);
    await doing(save.answer);
    await wait(0);
    const card = [d.third, n, d.other, d.other];
    expect(now(), "CONTROL: refused, and both are drawn").toEqual({ club: card, screen: card, asked: true });
    await is(4, d.mine);
    await settle();
    expect(now()).toEqual({ club: card, screen: card, asked: true });
  });
});

/**
 * A SIDE'S CARD IS DRAWN AND THE MATCH IS NOT (27 Dec 2026). A stroke of Ann's is on its way, the desk enters the Final result, which waits behind
 * it, and goes back to her strokes. The answer to the stroke brings a hole somebody has tapped on the match: the desk's own result is on the screen
 * until its answer comes, so that hole is not. Her card came with the same answer and is drawn, and a stroke somebody else gave her on it is not yet seen.
 */
describe("a stroke just after somebody else's is drawn, with this desk's own Final result still to go", () => {
  const { d, is, shows } = STROKES;
  const theirs: Card = [d.third, d.other, d.three, n];
  const THEIR_HOLE: HeldMatch = { holes: JSON.stringify([n, n, n, "B"]), resultOnly: "", forfeitedBy: "", absentSide: "", scoreStatus: "pending", kept: null };
  const toldOfHerCard = () => says().includes("Ann Zz: This card was changed elsewhere");
  const drawnBesideIt = async () => {
    vi.stubGlobal("confirm", () => true);
    const itsMatch = () => ({ ...THEIR_HOLE, writeNo: row.writeNo });
    const takes = club.send!;
    club.send = async (sent) => ({ ...(await takes(sent)), match: itsMatch() });
    club.result = () => post<unknown>(() => ({ ok: false, error: MATCH_CHANGED_ELSEWHERE, writeNo: row.writeNo, match: itsMatch() }), (error) => ({ ok: false, error }));
    await open(d, [d.third, n, n, n]);
    await is(3, d.three);
    const save = await nextOut();
    await press(/Enter it a different way/);
    await press(/^\s*Final result/);
    phone.fire(phone.box.all().filter((x) => x.nodeName === "INPUT" && x.props.placeholder === "3&2")[0], "onChange", { target: { value: "2&1" } });
    await press(/Apply result/);
    await press(/^\s*Full scorecard/);
    theClubPuts(2, d.other);
    await doing(save.answer);
    await wait(0);
    const match = { mine: says().includes("Final Ann 2&1"), theirs: says().includes("Ben 1 up") };
    expect({ screen: shows(), match }, "CONTROL: their stroke is drawn, and their hole of the match is not").toEqual({ screen: theirs, match: { mine: true, theirs: false } });
  };

  const mine = theirs.map((v, i) => (i === 1 ? d.mine : v));

  it("at once: theirs stands and is on the screen, the desk is told, and the press after that goes in", async () => {
    await drawnBesideIt();
    await is(2, d.mine);
    await settle();
    expect({ club: club.held, screen: shows(), told: toldOfHerCard() }).toEqual({ club: theirs, screen: theirs, told: true });
    await is(2, d.mine);
    await settle();
    expect({ club: club.held, screen: shows() }).toEqual({ club: mine, screen: mine });
  });

  it("CONTROL: half a second later: it goes in, and the desk is told nothing of her card", async () => {
    await drawnBesideIt();
    await wait(500);
    await is(2, d.mine);
    await settle();
    expect({ club: club.held, screen: shows(), told: toldOfHerCard() }).toEqual({ club: mine, screen: mine, told: false });
  });
});

/** The same match on a casual round's one screen, one hole at a time: the card of the phones, with its three buttons. */
const ONE_HOLE: Desk = {
  d: DESK_TAPPED_IN_ORDER,
  is: async (hole, v) => {
    const pressed = v ?? screen()[hole - 1];
    act(() => drawn.pages[0].onPick!(hole - 1, pressed));
    await wait(0);
  },
  shows: () => screen(),
};
/**
 * Hole 3 is tapped here, and by the time that save reaches the club somebody has given hole 2 theirs. Score entry names the whole cards it may have
 * started from and none of them is there now, so that save is refused, hole 3 is not in, and the answer draws the match as it is.
 */
const theirsIsOnTheMatch = async ({ d, is, shows }: Desk, had: Cell, theirs: Cell, comes: (hole: number, v: Cell) => void = theClubPuts): Promise<void> => {
  await open(d, [d.third, had, n, n]);
  await is(3, d.three);
  const save = await nextOut();
  comes(2, theirs);
  await doing(save.answer);
  await wait(0);
  const card = [d.third, theirs, n, n];
  expect({ club: club.held, screen: shows() }, "CONTROL: theirs has come in, at the club and on the screen").toEqual({ club: card, screen: card });
};

/**
 * WHO WON THE HOLE, TAPPED JUST AS SOMEBODY ELSE'S ANSWER IS DRAWN (27 Dec 2026). The button of the answer that shows takes it off, so what a tap
 * does is read off what the desk had seen. This screen asks nothing: it says the match was changed, and shows what the club holds. The clock is held.
 */
describe.each([
  { desk: TAPS, name: "the grid", moves: false },
  { desk: ONE_HOLE, name: "a casual round's one hole", moves: true },
])("who won the hole, at the desk, on $name", ({ desk, moves }) => {
  theRealCards();
  const card = (second: Cell): Card => [desk.d.third, second, n, n];
  /** The button of that answer on hole 2, pressed so long after theirs was drawn. Where the card is then. */
  const pressed = async (had: Cell, theirs: Cell, she: "A" | "H" | "B", after = 0): Promise<number> => {
    await theirsIsOnTheMatch(desk, had, theirs);
    if (moves) await turnTo(2);
    await wait(after);
    if (moves) await pressWho(she);
    else await press(`Hole 2 ${NAMES[she]}`);
    await wait(200);
    return moves ? holeOnTheCard() : 0;
  };
  const now = () => ({ club: club.held, screen: desk.shows(), told: asked() });

  it.each([
    { what: "theirs is A and so is the desk's: A stands, and the desk is told nothing", had: n, theirs: "A", she: "A", stands: "A", told: false, on: 3 },
    { what: "theirs is A and the desk's is B: A stands, and the desk is told", had: n, theirs: "A", she: "B", stands: "A", told: true, on: 3 },
    { what: "the desk takes the A off as their B is drawn: B stands, and the desk is told", had: "A", theirs: "B", she: "A", stands: "B", told: true, on: 2 },
    { what: "the desk takes the A off as they take it off: the hole is blank, and the desk is told nothing", had: "A", theirs: n, she: "A", stands: n, told: false, on: 2 },
    { what: "the desk changes the A to B as they take the A off: the blank stands, and the desk is told", had: "A", theirs: n, she: "B", stands: n, told: true, on: 3 },
  ] as { what: string; had: Cell; theirs: Cell; she: "A" | "B"; stands: Cell; told: boolean; on: number }[])("at once: $what", async ({ had, theirs, she, stands, told, on }) => {
    const at = await pressed(had, theirs, she);
    expect(at, "an answer moves the card on, and one taken off does not").toBe(moves ? on : 0);
    await settle();
    expect(now()).toEqual({ club: card(stands), screen: card(stands), told });
  });

  it("CONTROL: half a second after their A was drawn the desk has seen it, and A takes it off", async () => {
    expect(await pressed(n, "A", "A", 500)).toBe(moves ? 2 : 0);
    await settle();
    expect(now()).toEqual({ club: card(n), screen: card(n), told: false });
  });

  it("CONTROL: half a second after their A was drawn, B goes in", async () => {
    await pressed(n, "A", "B", 500);
    await settle();
    expect(now()).toEqual({ club: card("B"), screen: card("B"), told: false });
  });

  // The grid has no guard against a second tap, and never moves under the finger.
  if (moves) it("CONTROL: a double tap on an answer keeps it", async () => {
    await pressed(n, "A", "B", 500);
    await settle();
    await turnTo(2);
    await pressWho("A");
    await wait(100);
    await pressWho("A");
    await settle();
    expect(now()).toEqual({ club: card("A"), screen: card("A"), told: false });
  });
});

/** A figure a file put there says no number of its own, so only the figure can show that somebody has been there (`every-press-is-judged-in-its-order`). */
describe("a figure that came with no number of its own, at the desk", () => {
  it.each([
    { name: "who won the hole", desk: TAPS, drawnThere: () => theirsIsOnTheMatch(TAPS, n, TAPS.d.other, theFilePuts), third: n },
    { name: "a side's strokes", desk: STROKES, drawnThere: () => theirsIsDrawnOver(STROKES.d, n, STROKES.d.other, theFilePuts), third: STROKES.d.three },
  ])("$name, pressed at once: the club's stands and is on the screen, the desk is told, and the press after that goes in", async ({ desk: { d, is, shows }, drawnThere, third }) => {
    await drawnThere();
    await is(2, d.mine);
    await settle();
    const theirs = [d.third, d.other, third, n];
    expect({ club: club.held, screen: shows(), asked: asked() }).toEqual({ club: theirs, screen: theirs, asked: true });
    await is(2, d.mine);
    await settle();
    const card = [d.third, d.mine, third, n];
    expect({ club: club.held, screen: shows(), asked: asked() }).toEqual({ club: card, screen: card, asked: false });
  });

  it.each([
    { name: "who won the hole", desk: TAPS, drawnThere: () => theirsIsOnTheMatch(TAPS, n, TAPS.d.other, theFilePuts), third: n },
    { name: "a side's strokes", desk: STROKES, drawnThere: () => theirsIsDrawnOver(STROKES.d, n, STROKES.d.other, theFilePuts), third: STROKES.d.three },
  ])("CONTROL: $name, half a second after it was drawn: it goes in, and the desk is told nothing", async ({ desk: { d, is, shows }, drawnThere, third }) => {
    await drawnThere();
    await wait(500);
    await is(2, d.mine);
    await settle();
    const card = [d.third, d.mine, third, n];
    expect({ club: club.held, screen: shows(), asked: asked() }).toEqual({ club: card, screen: card, asked: false });
  });
});

/**
 * SOMEBODY ELSE'S FINAL RESULT, OR THEIR CLEAR, IS DRAWN, AND A HOLE IS TAPPED IN THE SAME INSTANT (golf's change 4, 27 Dec 2026). Each is one press on
 * the whole match, so no hole of it has been seen: not one it was written out on, and not one that was blank before and is blank still. It
 * was gone over by a tap whose person had never seen it. The next tap starts a card of its own, from blank.
 */
describe("a hole tapped just after the whole match is somebody else's", () => {
  const BLANK: MatchHeld = { holes: [n, n, n, n], resultOnly: "", forfeitedBy: "" };
  /** Two up with one to play over four holes: the 4th is not played, and is blank in it. */
  const RESULT = resultWritten("A", "2&1", 4);
  const A_CARD: MatchHeld = { ...BLANK, holes: ["H", "A", n, n] };
  const holeAlone = (hole: number, v: "A" | "B" | "H"): MatchHeld => ({ ...BLANK, holes: BLANK.holes.map((was, i) => (i === hole - 1 ? v : was)) });
  /** The other ways to write a match down are behind one button. */
  const tapsHoles = async () => {
    await press(/Enter it a different way/);
    await press(/^\s*Hole-by-hole result/);
  };

  it.each([
    { what: "their Final result, and a hole it is written out on", first: BLANK, theirs: RESULT, hole: 1 },
    { what: "their Final result, and the hole it left blank", first: BLANK, theirs: RESULT, hole: 4 },
    { what: "their Clear, and a hole it took off", first: A_CARD, theirs: BLANK, hole: 2 },
    { what: "their Clear, and a hole that was blank before it", first: A_CARD, theirs: BLANK, hole: 4 },
  ])("$what: theirs stands, the desk is told, and the next tap goes in from a blank card", async ({ first, theirs, hole }) => {
    const at = aMatchAtTheClub(4, first);
    const now = () => ({ club: at.held(), screen: TAPS.shows(), told: asked() });
    await open(aDeskOnTheMatch(at, "hole-results"), first.holes);
    await TAPS.is(3, "H");
    const save = await nextOut();
    at.somebodyElsePuts(theirs);
    await doing(save.answer);
    await wait(0);
    expect({ club: at.held(), screen: TAPS.shows(), aResult: says().includes(RESULT_ONLY_NO_CARD) }, "CONTROL: theirs is drawn").toEqual({ club: theirs, screen: BLANK.holes, aResult: theirs === RESULT });
    await TAPS.is(hole, "B");
    await settle();
    expect(now()).toEqual({ club: theirs, screen: BLANK.holes, told: true });
    await TAPS.is(hole, "B");
    await settle();
    expect(now()).toEqual({ club: holeAlone(hole, "B"), screen: holeAlone(hole, "B").holes, told: false });
  });

  /**
   * A FINAL RESULT IS KEPT BENEATH THE HOLES TAPPED OVER IT, and comes back when they are all taken off: the club knows it by its card, which each save
   * names (`rulingOnTappedHoles`). What a save says of a hole nobody had time to read is said of the card on the screen and never of that one.
   * What the club does with either, on real rows: `a-number-from-a-page-is-never-a-permission.audit.test.ts`, row 6.
   */
  it.each([
    { after: 0, seen: n },
    { after: 500, seen: "B" as const },
  ])("holes are tapped over a Final result, and $after ms after somebody else's is drawn that hole is tapped: the save names the result as it is", async ({ after, seen }) => {
    const at = aMatchAtTheClub(4, RESULT);
    const started: Card[][] = [];
    const d = aDeskOnTheMatch(at, "hole-results", RESULT);
    const takes = club.send!;
    club.send = (sent) => (started.push(sent.from ?? []), takes(sent));
    await open(d, RESULT.holes);
    await TAPS.is(3, "H");
    await settle();
    expect(at.held(), "CONTROL: the tap went over the result").toEqual(holeAlone(3, "H"));
    await TAPS.is(1, "A");
    const save = await nextOut();
    expect(at.takesHoles([n, "B", "H", n], [n, n, "H", n], undefined).ok, "CONTROL: somebody else gives the 2nd to Ben").toBe(true);
    await doing(save.answer);
    await wait(0);
    expect(TAPS.shows(), "CONTROL: theirs is drawn").toEqual(["A", "B", "H", n]);
    await wait(after);
    await TAPS.is(2, after === 0 ? "B" : "H");
    await settle();
    const last = started[started.length - 1];
    expect(last, "the result kept beneath, hole by hole").toContainEqual(RESULT.holes);
    expect(last, "and the card on the screen, with what the desk had seen on the 2nd").toContainEqual(["A", seen, "H", n]);
    expect(at.held().holes).toEqual(["A", after === 0 ? "B" : "H", "H", n]);
  });

  it("CONTROL: the desk's own Clear is answered, and a hole is tapped at once: it goes in", async () => {
    const { d, is, shows } = TAPS;
    await open(d, [d.third, d.other, n, n]);
    await press("Clear");
    const save = await nextOut();
    await doing(save.answer);
    await wait(0);
    await is(2, d.mine);
    await settle();
    const card = [n, d.mine, n, n];
    expect({ club: club.held, screen: shows(), asked: asked() }).toEqual({ club: card, screen: card, asked: false });
  });

  it("CONTROL: the desk's own Final result is answered, and a hole is tapped at once: it goes over it, from a blank card", async () => {
    const at = aMatchAtTheClub(4, BLANK);
    await open(aDeskWithAResult(at), BLANK.holes);
    phone.fire(phone.box.all().filter((x) => x.nodeName === "INPUT" && x.props.placeholder === "3&2")[0], "onChange", { target: { value: "2&1" } });
    await press(/Apply result/);
    const save = await nextOut();
    await doing(save.answer);
    await wait(0);
    expect(at.held(), "CONTROL: the result is in").toEqual(RESULT);
    await tapsHoles();
    await TAPS.is(4, "B");
    await settle();
    expect({ club: at.held(), screen: TAPS.shows(), told: asked() }).toEqual({ club: holeAlone(4, "B"), screen: holeAlone(4, "B").holes, told: false });
  });

  it("CONTROL: the desk's own strokes give Ann the 1st, and the 1st is tapped to Ben at once: it goes in", async () => {
    const at = aMatchAtTheClub(4, BLANK);
    await open(aDeskOnTheMatch(at, "gross-cards"), BLANK.holes);
    for (const [slot, strokes] of [["A", 4], ["B", 5]] as const) {
      act(() => drawn.pages[0].onSet!(slot, 0, strokes));
      await wait(0);
      await doing((await nextOut()).answer);
      await wait(0);
    }
    await tapsHoles();
    expect(TAPS.shows(), "CONTROL: 4 beats 5").toEqual(["A", n, n, n]);
    await TAPS.is(1, "B");
    await settle();
    expect({ club: at.held(), screen: TAPS.shows(), told: asked() }).toEqual({ club: holeAlone(1, "B"), screen: holeAlone(1, "B").holes, told: false });
  });
});
