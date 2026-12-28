import { cloneElement, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
// First, before any screen: the stand-ins are there.
import { aFreshPhoneForEachRow, club, doing, drawn, enter, n, nextOut, open, phone, press, pressSave, put, screen, settle, wait, type Card, type Door, type Save } from "./lost-score-doors";
import { aClubThatReadsTheOrder, DESK_CARDS_IN_ORDER, DESK_STROKES_IN_ORDER, MY_CARD_IN_ORDER, nines, row, theClubPuts } from "./ordered-doors";
import { act } from "./pressable";

/**
 * A SPOKEN SCORE GOES TO THE HOLE IT WAS SAID FOR, OR NOWHERE, AND IT IS SAID (26 Dec 2026).
 *
 * A player presses the microphone with hole 1 in and says "five six": 5 on the 2nd, 6 on the 3rd. A sentence takes seconds, and in
 * those seconds the answer to the save of hole 1 may bring in what somebody else put on the 2nd. The holes she is speaking about do
 * not move because of it. What she said for the 2nd is not put in over a score somebody entered, and the card tells her so.
 *
 * The three cards that take a whole card by voice: a player's own, and Score entry's two. The real screens, saves and queues, on a
 * card of four holes. Only the browser's recogniser is stood in for: `heard.say` is what it hands over, when the row says so.
 * The one-hole microphone and the match card are `said-for-one-hole-while-the-card-moves`; the reader of the words is `a-spoken-card-stops-at-what-is-no-score`.
 */
const heard = vi.hoisted(() => ({ say: null as null | ((words: string) => void), end: () => {} }));
vi.mock("@/lib/dictation", () => ({
  startDictation: (on: { onTranscript: (words: string) => void; onEnd: () => void }) => {
    heard.say = (words) => {
      on.onTranscript(words);
      on.onEnd();
    };
    heard.end = on.onEnd;
    // As a browser does: what it had heard by then may still be handed over after it is stopped.
    return { stop: () => {} };
  },
}));

aFreshPhoneForEachRow();
aClubThatReadsTheOrder();
/**
 * Every save a row left on its way is answered before the page is closed. React counts the waiting saves of every page in this file as
 * one: with one never answered, the next page's Save stays disabled after its first save, and a second one can never be sent.
 */
afterEach(settle);

/** One card with a microphone for the whole of it. `atDesk`: the line names the player, for somebody else is reading it. */
type Mic = { name: string; door: Door; atDesk: boolean; full: () => Promise<void>; byHole: () => Promise<void>; press: () => Promise<void> };
const deskSaved = DESK_CARDS_IN_ORDER.find((d) => d.key === "desk saved");
if (deskSaved === undefined) throw new Error("Score entry's stroke card with its Save button is not among the doors.");

/** "By hole" and "Full card" on a player's own card. */
const ownView = async (name: string) => {
  const choice = phone.find(name, (x) => x.nodeName === "INPUT" && x.parentNode?.textContent.trim() === name);
  if (choice.props.checked !== true) phone.fire(choice, "onChange");
  await wait(0);
};
const stays = async () => {};
const OWN: Mic = {
  name: "a player's own card",
  door: MY_CARD_IN_ORDER,
  atDesk: false,
  full: () => ownView("Full card"),
  byHole: () => ownView("By hole"),
  press: () => press(/Say the card/),
};
const MATCH_DESK: Mic = {
  name: "Score entry's strokes in a match",
  door: DESK_STROKES_IN_ORDER,
  atDesk: true,
  full: () => press(/^\s*Full card$/),
  byHole: () => press(/^\s*Hole by hole$/),
  press: async () => {
    phone.press(phone.find("the microphone for Ann", (x) => x.nodeName === "BUTTON" && /^Dictate Ann/.test(x.getAttribute("title") ?? "")));
    await wait(0);
  },
};
/** Its microphone is on both of its views, so it is walked on the one it opens on. */
const STROKE_DESK: Mic = { name: "Score entry's stroke card", door: deskSaved, atDesk: true, full: stays, byHole: stays, press: () => press(/Voice entry/) };
const MICS = [OWN, MATCH_DESK, STROKE_DESK];
const each = MICS.map((m) => ({ on: m.name, m }));

/** The microphone is pressed. Everything after this is while she speaks, until `say`. */
const listen = async (m: Mic) => {
  heard.say = null;
  await m.press();
  expect(heard.say, "CONTROL: the microphone is on").not.toBeNull();
};
const say = async (sentence: string, from = heard.say) => {
  act(() => from!(sentence));
  await wait(10);
};
/** Hole 1 (or the one given) is scored and its save is on its way; then she opens the full card and presses the microphone. */
const speaksWithASaveOut = async (m: Mic, held: Card, hole = 1, v = 5): Promise<Save> => {
  await open(m.door, held);
  await enter(hole, v);
  const save = await nextOut();
  await m.full();
  await listen(m);
  return save;
};
/** Somebody else puts these on the card at the club, and the answer to the save on its way brings them to this screen. */
const meanwhile = async (save: Save, ...puts: [hole: number, v: number | null][]) => {
  await doing(() => puts.forEach(([hole, v]) => theClubPuts(hole, v)));
  await doing(save.answer);
  await wait(10);
};
/** A score given by hand on the one-hole view, and back to the full card. */
const byHand = async (m: Mic, hole: number, v: number) => {
  await m.byHole();
  await put(hole, v);
  await m.full();
};
/** What the screen shows, and what the club has once everything that leaves has been answered. */
const after = async (m: Mic) => {
  await m.byHole();
  const shown = screen();
  if (m.door.save) {
    // Every save before this one is answered, so the desk's Save is there to be pressed.
    await wait(1_000);
    expect(phone.button(m.door.save).props.disabled, "CONTROL: Save can be pressed").toBeFalsy();
  }
  await pressSave();
  await settle();
  return { shown, then: screen(), club: [...club.held] };
};
const all = (card: Card) => ({ shown: card, then: card, club: card });
const words = () => phone.text().replace(/\s+/g, " ");
/** Golf's line for one hole, as this card says it. */
const line = (m: Mic, hole: number, now: number, said: number) =>
  `${m.atDesk ? `is now ${now} on hole ${hole}.` : `Hole ${hole} is now ${now}.`} The ${said} you said was not put in. If ${said} is right, put it in by hand.`;
/** The same, with the name a desk puts in front in its short form. */
const told = () => words().replaceAll("Ann Zz: ", "Ann: ");
/** A line about the whole sentence: a desk says whose card first. */
const forCard = (m: Mic, sentence: string) => `${m.atDesk ? "Ann: " : ""}${sentence}`;
const LEFT_OUT = /you said was not put in|were not put in|Nothing you said/;

describe("somebody else scores a hole while she is speaking", () => {
  it.each(each)("$on: their 4 on the 2nd stays, the 6 said for the 3rd is on the 3rd, and the 4th is empty", async ({ m }) => {
    const save = await speaksWithASaveOut(m, [n, n, n, n]);
    await meanwhile(save, [2, 4]);
    await say("five six");
    expect(await after(m), "each figure on the hole it was said for, or nowhere").toEqual(all([5, 4, 6, n]));
  });

  it.each(each)("$on: she is told what is on the 2nd, what she said, and that it is hers to put in", async ({ m }) => {
    const save = await speaksWithASaveOut(m, [n, n, n, n]);
    await meanwhile(save, [2, 4]);
    await say("five six");
    expect(words()).toContain(line(m, 2, 4, 5));
    if (m.atDesk) expect(words(), "whose card it is").toMatch(/Ann( Zz)? is now 4 on hole 2/);
    expect(words(), "the 6, and nothing else, was put in").toMatch(/filled 1 hole\b/);
  });

  it.each(each)("CONTROL $on: nobody touches the card, and the two go on the 2nd and the 3rd with nothing more said", async ({ m }) => {
    const save = await speaksWithASaveOut(m, [n, n, n, n]);
    await meanwhile(save);
    await say("five six");
    expect(words()).toMatch(/filled 2 holes/);
    expect(words()).not.toMatch(LEFT_OUT);
    expect(await after(m)).toEqual(all([5, 5, 6, n]));
  });

  it.each(each)("CONTROL $on: a score that was there when she pressed, and still is, is gone over", async ({ m }) => {
    await open(m.door, [5, n, 4, n]);
    await m.full();
    await listen(m);
    await say("five six");
    expect(words()).not.toMatch(LEFT_OUT);
    expect(await after(m)).toEqual(all([5, 5, 6, n]));
  });

  it.each(each)("$on: both the holes she spoke for were scored meanwhile, so nothing goes in, nothing is sent, and both are said", async ({ m }) => {
    const save = await speaksWithASaveOut(m, [n, n, n, n]);
    await meanwhile(save, [2, 4], [3, 3]);
    const sent = club.carried.length;
    await say("five six");
    const said = words();
    await wait(3_000);
    await m.byHole();
    expect(screen(), "the first empty hole is the 4th, and nobody said a score for it").toEqual([5, 4, 3, n]);
    expect(club.carried.length - sent, "saves that left").toBe(0);
    expect(said).toContain("Holes 2 and 3 changed while you spoke, so these were not put in: 5 on hole 2 (now 4), 6 on hole 3 (now 3). If yours are right, put them in by hand.");
    if (m.atDesk) expect(said.replaceAll("Ann Zz: ", "Ann: "), "whose card it is").toContain("Ann: Holes 2 and 3 changed");
    expect(said, "nothing went in, so nothing is claimed").not.toMatch(/filled \d|Check them\.|no scores in|didn’t catch/);
  });

  it.each(each)("$on: the middle one of three is scored: hers go on either side of it, and not over it", async ({ m }) => {
    const save = await speaksWithASaveOut(m, [n, n, n, n]);
    await meanwhile(save, [3, 4]);
    await say("five six seven");
    expect(words()).toContain(line(m, 3, 4, 6));
    expect(words()).toMatch(/filled 2 holes/);
    expect(await after(m)).toEqual(all([5, 5, 4, 7]));
  });

  it.each(each)("$on: the one hole still empty is scored meanwhile, and what she said for it does not go back to the 1st", async ({ m }) => {
    const save = await speaksWithASaveOut(m, [5, 4, 4, n], 1, 3);
    await meanwhile(save, [4, 4]);
    await say("six");
    expect(words()).toContain(line(m, 4, 4, 6));
    expect(await after(m), "her own 3 on the 1st is not the 6 she said for the 4th").toEqual(all([3, 4, 4, 4]));
  });

  it.each(each)("$on: a hole BEFORE the ones she speaks for is cleared, and her scores do not move back to it", async ({ m }) => {
    const save = await speaksWithASaveOut(m, [5, n, n, n], 2, 4);
    await meanwhile(save, [1, n]);
    await say("five six");
    expect(words(), "nothing she spoke for changed").not.toMatch(LEFT_OUT);
    expect(await after(m), "her 4 on the 2nd is not spoken over").toEqual(all([n, 4, 5, 6]));
  });

  it.each(each)("$on: their score is the one she says: it is on the 2nd once, nothing is said of it, and she is not told to say it again", async ({ m }) => {
    const save = await speaksWithASaveOut(m, [n, n, n, n]);
    await meanwhile(save, [2, 4]);
    await say("four");
    expect(words()).not.toMatch(LEFT_OUT);
    expect(words(), "she was heard, and there were scores in it").not.toMatch(/no scores in|didn’t catch/);
    expect(await after(m)).toEqual(all([5, 4, n, n]));
  });
});

describe("par and birdie are read off the holes they were said for", () => {
  /** Pars 4, 5, 3, 4. A birdie on the 3rd, a par 3, is 2. */
  const overMixedPars = (m: Mic): Mic => ({ ...m, door: { ...m.door, screen: () => cloneElement(m.door.screen() as ReactElement<Record<string, unknown>>, { pars: [4, 5, 3, 4] }) } });

  it.each(each)("$on: par for the 2nd is the 5 not put in, and birdie for the 3rd is a 2", async ({ m }) => {
    const mixed = overMixedPars(m);
    const save = await speaksWithASaveOut(mixed, [n, n, n, n]);
    await meanwhile(save, [2, 4]);
    await say("par birdie");
    expect(words()).toContain(line(m, 2, 4, 5));
    expect(await after(mixed)).toEqual(all([5, 4, 2, n]));
  });

  it.each(each)("CONTROL $on: nobody touches the card, and they are 5 and 2", async ({ m }) => {
    const mixed = overMixedPars(m);
    const save = await speaksWithASaveOut(mixed, [n, n, n, n]);
    await meanwhile(save);
    await say("par birdie");
    expect(await after(mixed)).toEqual(all([5, 5, 2, n]));
  });
});

describe("a score put in by hand stops the microphone on a full card", () => {
  const STOPPED = "You put a score in by hand, so the microphone stopped. Nothing you said was put in.";

  it.each(each)("$on: she types 4 on the 2nd, then says \"five six\": nobody can know for which holes, so neither goes in", async ({ m }) => {
    await open(m.door, [5, n, n, n]);
    await m.full();
    await listen(m);
    await byHand(m, 2, 4);
    await say("five six");
    const said = words();
    expect(await after(m), "only what she typed").toEqual(all([5, 4, n, n]));
    expect(club.carried.map((s) => s.card), "only the typed 4 is sent").toEqual(club.carried.map(() => [5, 4, n, n]));
    expect(said).toContain(STOPPED);
    expect(said).not.toMatch(/filled \d/);
  });

  it.each(each)("$on: the browser hands over the old words after she has pressed it again: they are dropped, and the new ones go in", async ({ m }) => {
    await open(m.door, [5, n, n, n]);
    await m.full();
    await listen(m);
    const late = heard.say;
    await byHand(m, 2, 4);
    act(() => heard.end());
    await listen(m);
    const now = heard.say;
    await say("nine nine", late);
    await say("five six", now);
    expect(await after(m)).toEqual(all([5, 4, 5, 6]));
  });

  it("CONTROL Score entry's strokes in a match: a score typed on the OTHER player's card does not stop hers", async () => {
    await open(MATCH_DESK.door, [5, n, n, n]);
    await MATCH_DESK.full();
    await listen(MATCH_DESK);
    await MATCH_DESK.byHole();
    act(() => drawn.pages[0].onSet!("B", 0, 4));
    await wait(0);
    expect(drawn.pages[0].cards?.B, "CONTROL: Ben's 4 is on his card").toEqual([4, n, n, n]);
    await MATCH_DESK.full();
    await say("five six");
    await MATCH_DESK.byHole();
    expect(screen(), "Ann's card").toEqual([5, 5, 6, n]);
  });
});

describe("the full card's microphone is pressed, and she goes to the holes while it listens", () => {
  const LEFT = [OWN, MATCH_DESK].map((m) => ({ on: m.name, m }));
  const goesToTheHoles = async (m: Mic, held: Card = [5, n, n, n]) => {
    await open(m.door, held);
    await m.full();
    await listen(m);
    await m.byHole();
  };

  it.each(LEFT)("$on: what it filled is said on the holes, where she is", async ({ m }) => {
    await goesToTheHoles(m);
    await say("five six");
    expect(words()).toMatch(/filled 2 holes/);
    expect(screen()).toEqual([5, 5, 6, n]);
  });

  it.each(LEFT)("$on: and so is where it stopped", async ({ m }) => {
    await goesToTheHoles(m);
    await say("five to six");
    expect(told()).toContain(forCard(m, "Stopped at “to”. Say it again from hole 3, or put hole 3 in by hand."));
  });

  it.each(LEFT)("$on: she taps a score there: that it stopped is said there, and goes with the next score", async ({ m }) => {
    await goesToTheHoles(m);
    await put(2, 4);
    expect(words()).toContain("You put a score in by hand, so the microphone stopped. Nothing you said was put in.");
    await put(3, 4);
    expect(words(), "read by now").not.toContain("the microphone stopped");
  });

  it.each(LEFT)("CONTROL $on: what was heard and read on the full card does not follow her to the holes", async ({ m }) => {
    await open(m.door, [5, n, n, n]);
    await m.full();
    await listen(m);
    await say("five six");
    expect(words(), "CONTROL: it was said").toMatch(/filled 2 holes/);
    await m.byHole();
    expect(words()).not.toMatch(/filled 2 holes/);
  });
});

describe("Clear is pressed while Score entry's match card listens", () => {
  it("nothing said goes on the cleared card, and she is told which press stopped the microphone", async () => {
    await open(MATCH_DESK.door, [5, 4, n, n]);
    await MATCH_DESK.full();
    await listen(MATCH_DESK);
    await press("Clear");
    expect(words()).toContain("You pressed Clear, so the microphone stopped. Nothing you said was put in.");
    await say("five six");
    await settle();
    await MATCH_DESK.byHole();
    expect(screen()).toEqual([n, n, n, n]);
    expect(club.held).toEqual([n, n, n, n]);
  });
});

describe("the line stays until the hole is answered", () => {
  it.each(each)("$on: a score on another hole and another press of the microphone leave it, and a score on the 2nd takes it away", async ({ m }) => {
    const save = await speaksWithASaveOut(m, [n, n, n, n]);
    await meanwhile(save, [2, 4]);
    await say("five six");
    expect(words(), "CONTROL: it was said").toContain(line(m, 2, 4, 5));
    await byHand(m, 4, 3);
    expect(words(), "after a score on the 4th").toContain(line(m, 2, 4, 5));
    await listen(m);
    expect(words(), "after the microphone").toContain(line(m, 2, 4, 5));
    await byHand(m, 2, 5);
    expect(words(), "answered").not.toContain(line(m, 2, 4, 5));
  });

  it.each(each)("$on: it is there on the other view too, and the 2nd is put right on the one-hole view", async ({ m }) => {
    const save = await speaksWithASaveOut(m, [n, n, n, n]);
    await meanwhile(save, [2, 4]);
    await say("five six");
    if (m === STROKE_DESK) await press(/^\s*Full card$/);
    else await m.byHole();
    expect(words()).toContain(line(m, 2, 4, 5));
  });

  it("a player's own card: that somebody changed the 2nd is still said after her own words went in", async () => {
    const theirs = "Your card was changed at the club or on another phone. Hole 2 is now 4.";
    const save = await speaksWithASaveOut(OWN, [n, n, n, n]);
    await meanwhile(save, [2, 4]);
    expect(words(), "CONTROL: said as it came in").toContain(theirs);
    await say("five six");
    expect(words(), "she was speaking, and had not read it").toContain(theirs);
  });

  it("CONTROL a player's own card: said before she pressed the microphone, it goes with the next scores, as with any press", async () => {
    const theirs = "Your card was changed at the club or on another phone. Hole 2 is now 4.";
    await open(OWN.door, [n, n, n, n]);
    await enter(1, 5);
    await meanwhile(await nextOut(), [2, 4]);
    await OWN.full();
    expect(words(), "CONTROL: it is there to be read").toContain(theirs);
    // Nobody can have read it sooner (NOT_YET_SEEN_MS, `domain/page-presses.ts`): a press at once leaves the line up.
    await wait(500);
    await listen(OWN);
    await say("six seven");
    expect(words()).not.toContain(theirs);
    expect(await after(OWN)).toEqual(all([5, 4, 6, 7]));
  });
});

describe("Score entry's stroke card, certified or approved while the desk is speaking", () => {
  const readAgain = (status: string): Door => ({
    ...STROKE_DESK.door,
    screen: () => cloneElement(STROKE_DESK.door.screen() as ReactElement<Record<string, unknown>>, { isStaff: true, cardStatus: { ann: status } }),
  });

  it.each(["certified", "approved"])("%s: nothing goes on it, nothing is sent, no question is opened, and it is said", async (status) => {
    row.staff = true;
    await open(readAgain("entered"), [5, n, n, n]);
    await listen(STROKE_DESK);
    Object.assign(row, { status, signed: true });
    // The page is drawn again from the club, as it is after anybody's save.
    await open(readAgain(status), [5, n, n, n]);
    await say("five");
    const said = words();
    await wait(3_000);
    expect(screen()).toEqual([5, n, n, n]);
    expect(club.carried).toEqual([]);
    expect(said).toMatch(new RegExp(`Ann( Zz)?’s card was ${status} while you spoke\\. The 5 you said was not put in\\.`));
    expect(said).not.toMatch(/filled \d/);
  });

  it.each(["certified", "approved"])("%s, and she said two scores: none goes in, and the line is of all she said", async (status) => {
    row.staff = true;
    await open(readAgain("entered"), [5, n, n, n]);
    await listen(STROKE_DESK);
    Object.assign(row, { status, signed: true });
    await open(readAgain(status), [5, n, n, n]);
    await say("five six");
    const said = words();
    await wait(3_000);
    expect(screen()).toEqual([5, n, n, n]);
    expect(said).toMatch(new RegExp(`Ann( Zz)?’s card was ${status} while you spoke\\. Nothing you said was put in\\.`));
  });

  it("CONTROL the page is drawn again with nothing certified, and the 5 goes in", async () => {
    row.staff = true;
    await open(readAgain("entered"), [5, n, n, n]);
    await listen(STROKE_DESK);
    await open(readAgain("entered"), [5, n, n, n]);
    await say("five");
    expect(screen()).toEqual([5, 5, n, n]);
  });
});

describe("a back nine is said by its own numbers", () => {
  const backNine = (m: Mic): Mic => ({ ...m, door: { ...m.door, screen: () => cloneElement(m.door.screen() as ReactElement<Record<string, unknown>>, { firstHole: 10 }) } });
  const fromTheTenth = () => Object.assign(nines, { page: 10, club: 10 });

  it.each(each)("$on: the 11th is the hole that changed", async ({ m }) => {
    fromTheTenth();
    const save = await speaksWithASaveOut(backNine(m), [n, n, n, n]);
    await meanwhile(save, [2, 4]);
    await say("five six");
    expect(words()).toContain(line(m, 11, 4, 5));
  });

  it("a player's own card: two scores went in from the 11th", async () => {
    fromTheTenth();
    const save = await speaksWithASaveOut(backNine(OWN), [n, n, n, n]);
    await meanwhile(save);
    await say("five six");
    expect(words()).toMatch(/filled 2 holes from 11\b/);
  });

  const fromTheEleventh = async (m: Mic, sentence: string) => {
    fromTheTenth();
    await open(backNine(m).door, [5, n, n, n]);
    await m.full();
    await listen(m);
    await say(sentence);
  };

  it.each(each)("$on: stopped at the 12th, it is the 12th she is told to say", async ({ m }) => {
    await fromTheEleventh(m, "five to six");
    expect(told()).toContain(forCard(m, "Stopped at “to”. Say it again from hole 12, or put hole 12 in by hand."));
  });

  it.each(each)("CONTROL $on: \"five on the 11th six\" is two scores, for the 5 did go on the 11th", async ({ m }) => {
    await fromTheEleventh(m, "five on the 11th six");
    await m.byHole();
    expect(screen()).toEqual([5, 5, 6, n]);
  });

  it("a player's own card: \"five on the 2nd six\" is another hole than the 11th, so nothing goes in", async () => {
    await fromTheEleventh(OWN, "five on the 2nd six");
    expect(words()).toContain("You named a hole, so nothing you said was put in. The microphone starts at hole 11: say only the scores, in order.");
    await OWN.byHole();
    expect(screen()).toEqual([5, n, n, n]);
  });
});

describe("a word that is no score stops the reading, for the holes after it cannot be known", () => {
  // From the 2nd: 5 is the 2nd's. What came next was for the 3rd and was not a score, so the 6 is nobody's to place.
  it.each(each.flatMap(({ on, m }) => ["five picked up six", "five to six", "five 405 six"].map((sentence) => ({ on, m, sentence }))))(
    "$on: \"$sentence\" puts the 5 in, and no 6 on the 3rd",
    async ({ m, sentence }) => {
      await open(m.door, [5, n, n, n]);
      await m.full();
      await listen(m);
      await say(sentence);
      expect(await after(m)).toEqual(all([5, 5, n, n]));
    },
  );

  it("a player's own card: she is told where it stopped, which hole to put in, and to say the rest", async () => {
    await open(OWN.door, [5, n, n, n]);
    await OWN.full();
    await listen(OWN);
    await say("five picked up six");
    expect(words()).toContain("Stopped at “picked up”. Put hole 3 in by hand, then say the rest.");
  });

  it.each(each)("$on: said again from the hole it names, the rest go where they belong, and the line goes with that press", async ({ m }) => {
    await open(m.door, [5, n, n, n]);
    await m.full();
    await listen(m);
    await say("five to six");
    expect(told()).toContain(forCard(m, "Stopped at “to”. Say it again from hole 3, or put hole 3 in by hand."));
    await listen(m);
    expect(words(), "after the microphone").not.toMatch(/Stopped at/);
    await say("two six");
    expect(await after(m)).toEqual(all([5, 5, 2, 6]));
  });

  // The next press on a full card goes back to the 1st, so to say the rest would write over the top of it.
  it.each(each)("$on: on a full card she is told to put the rest in by hand, and never to say it", async ({ m }) => {
    await open(m.door, [5, 4, 4, 3]);
    await m.full();
    await listen(m);
    await say("six to five");
    expect(told()).toContain(forCard(m, "Stopped at “to”. Put hole 2 and the holes after it in by hand."));
    expect(words()).not.toMatch(/say the rest|say it again/i);
    expect(await after(m)).toEqual(all([6, 4, 4, 3]));
  });

  it.each<[string, Card, string, Card]>([
    ["six to", [5, n, 4, n], "Stopped at “to”. Put hole 3 and the holes after it in by hand.", [5, 6, 4, n]],
    ["six picked up", [5, n, 4, n], "Stopped at “picked up”. Put hole 3 in by hand, then say the rest.", [5, 6, 4, n]],
    ["six picked up", [5, n, n, 4], "Stopped at “picked up”. Put hole 3 and the holes after it in by hand.", [5, 6, n, 4]],
    ["six five four to", [5, 4, 4, 3], "Stopped at “to”. Put hole 4 in by hand.", [6, 5, 4, 3]],
    ["picked up", [5, 4, 4, n], "Stopped at “picked up”. Put hole 4 in by hand.", [5, 4, 4, n]],
    ["picked up", [5, n, n, n], "Stopped at “picked up”. Put hole 2 in by hand, then say the rest.", [5, n, n, n]],
    ["five one over six", [5, n, n, n], "Stopped at “one over”. Say it again from hole 3, or put hole 3 in by hand.", [5, 5, n, n]],
    ["five two putts six", [5, n, n, n], "Stopped at “two putts”. Say it again from hole 3, or put hole 3 in by hand.", [5, 5, n, n]],
    ["five Tom six", [5, n, n, n], "Stopped at “Tom”. Say it again from hole 3, or put hole 3 in by hand.", [5, 5, n, n]],
  ])("a player's own card: \"%s\" on %j is \"%s\"", async (sentence, held, stop, card) => {
    await open(OWN.door, held);
    await OWN.full();
    await listen(OWN);
    await say(sentence);
    expect(words()).toContain(stop);
    expect(words()).not.toMatch(/no scores in/);
    await OWN.byHole();
    expect(screen()).toEqual(card);
  });

  it.each(each.flatMap(({ on, m }) => ["hole two five six", "five six on the 8th", "five hole three six"].map((sentence) => ({ on, m, sentence }))))(
    "$on: \"$sentence\" names a hole, so nothing goes in, nothing is sent, and it is said",
    async ({ m, sentence }) => {
      await open(m.door, [5, n, n, n]);
      await m.full();
      await listen(m);
      await say(sentence);
      const said = told();
      await wait(3_000);
      await m.byHole();
      expect(screen()).toEqual([5, n, n, n]);
      expect(club.carried).toEqual([]);
      expect(said).toContain(forCard(m, "You named a hole, so nothing you said was put in. The microphone starts at hole 2: say only the scores, in order."));
      expect(said).not.toMatch(/filled \d/);
    },
  );

  it.each(each)("CONTROL $on: \"four hole in one five\" is three scores, and names no hole", async ({ m }) => {
    await open(m.door, [5, n, n, n]);
    await m.full();
    await listen(m);
    await say("four hole in one five");
    expect(words()).not.toMatch(/You named a hole|Stopped at/);
    expect(await after(m)).toEqual(all([5, 4, 1, 5]));
  });

  it.each(each)("CONTROL $on: \"five and then six\" is two scores", async ({ m }) => {
    await open(m.door, [5, n, n, n]);
    await m.full();
    await listen(m);
    await say("five and then six");
    expect(words()).not.toMatch(/Stopped at/);
    expect(await after(m)).toEqual(all([5, 5, 6, n]));
  });
});
