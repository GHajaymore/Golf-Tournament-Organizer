import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// First, before any screen: its stand-ins are what the screen below is built on.
import { aFreshPhoneForEachRow, club, doing, drawn, MATCH_CARD, n, nextOut, open, out, phone, post, press, reload, says, shut, wait, type Card, type Cell, type Door, type Said, type Save, type SideSent } from "./lost-score-doors";
import { ScoreEntryClient, type EntryMatch } from "@/components/ScoreEntryClient";
import { cardConflictWords, writeWhatChanged, type HoleConflict } from "@/lib/domain/card-write";
import { typedKey } from "@/lib/domain/kept-typing";
import { cleanSaveFrom, judgeSave, readSends, sendsAfter, type Page, type Sends } from "@/lib/domain/save-order";
import { SAVE_THEM_NOW } from "@/lib/domain/score-refusal";
import type { HoleResult } from "@/lib/domain/types";
import { act } from "./pressable";

/**
 * A CARD TYPED FAST ON SCORE ENTRY HAS ONE SAVE WAITING FOR EACH SIDE, NOT ONE FOR EACH PRESS (QA's ruling, 26 Dec 2026).
 *
 * Score entry sends one side's card after another, and each press put a save of its own in that line: a casual match typed in at once
 * was 36 presses and 36 saves, and "Saving…" stood for half a minute after the last. A save already sends the card as it is when it
 * leaves, so one that waits speaks for every press made before it goes.
 *
 * THE RULE: at most one save waits for each side of each match. It sends the card as it is when it leaves. One that has LEFT waits no
 * longer: a press made after that needs another.
 *
 * Written before the cure. Every row is red before it, on the number of saves and on nothing else, but those named CONTROL: they
 * were right before it and have to stay so.
 *
 * The club keeps a card for each side, and judges every save by the app's own rule for the order of presses (`judgeSave`). Each save
 * is held until the row says what becomes of it.
 */
aFreshPhoneForEachRow();

/** Only the browser's recogniser is stood in for: `say` is what it hands over, when the row says so. */
const heard = vi.hoisted(() => ({ say: null as null | ((words: string) => void) }));
vi.mock("@/lib/dictation", () => ({
  startDictation: (on: { onTranscript: (words: string) => void; onEnd: () => void }) => {
    heard.say = (words) => {
      on.onTranscript(words);
      on.onEnd();
    };
    return { stop: () => {} };
  },
}));

const HOLES = 18;
type Slot = "A" | "B";
/** One match at the club: a card for each side, and one count of its writes for both. */
type AtTheClub = { no: number } & Record<Slot, { held: Card; sends: Sends }>;
const blank = (): Card => Array.from({ length: HOLES }, () => n);
const newMatch = (): AtTheClub => ({ no: 7, A: { held: blank(), sends: readSends("", HOLES) }, B: { held: blank(), sends: readSends("", HOLES) } });

let atTheClub: Record<string, AtTheClub> = {};
/** Every save that left the phone, in the order they left. */
let gone: SideSent[] = [];
/** What the page is drawn with: which matches, and the side the club has as conceding the first. */
let page = { ids: ["m1"], casual: true, conceded: "" };

/** One write to a side's card, by whoever. */
function write(at: AtTheClub, slot: Slot, after: Card, by: Page | null, took: readonly number[]) {
  const { held: before, sends } = at[slot];
  at[slot] = { held: after, sends: sendsAfter({ sends, no: at.no + 1, before, after, page: by, took, whole: false }) };
  if (after.some((v, i) => v !== before[i])) at.no += 1;
}
/** Another phone gives a hole of Ann's its score. */
const anotherPhonePuts = (hole: number, v: Cell) => {
  const at = atTheClub.m1;
  write(at, "A", at.A.held.map((was, i) => (i === hole - 1 ? v : was)), null, []);
};

/** What the club makes of one save, when it arrives. */
function taken(sent: SideSent): Said {
  const [id, slot] = sent.id.split(":");
  const at = atTheClub[id];
  if (sent.clear) {
    at.no += 1;
    for (const side of ["A", "B"] as const) {
      const { held: before, sends } = at[side];
      at[side] = { held: blank(), sends: sendsAfter({ sends, no: at.no, before, after: blank(), page: null, took: [], whole: true }) };
    }
    return { ok: true, stored: blank(), words: "", writeNo: at.no };
  }
  const side: Slot = slot === "B" ? "B" : "A";
  const { held: stored, sends } = at[side];
  const read: Card = sent.read ?? [];
  const from = cleanSaveFrom(sent.order, HOLES);
  if (typeof from === "string") {
    // A card kept on the phone and put back says no order: it is judged by what it had read.
    const verdict = writeWhatChanged<Cell>({ read, sent: sent.card, stored });
    if (!verdict.ok) return { ok: false, stored: [...stored], words: cardConflictWords(verdict.conflicts as HoleConflict[]), writeNo: at.no };
    write(at, side, verdict.card, null, []);
    return { ok: true, stored: [...at[side].held], words: "", writeNo: at.no };
  }
  const by: Page = { key: `ann.${from.p}`, seen: from.seen, n: from.n };
  const verdict = judgeSave({ page: by, writeNo: at.no, sends, sent: sent.card, stored, read });
  if (!verdict.ok) {
    const conflicts = verdict.disputed.map((index) => ({ index, read: read[index] ?? null, theirs: stored[index] ?? null, mine: sent.card[index] ?? null }));
    return { ok: false, stored: [...stored], words: cardConflictWords(conflicts as HoleConflict[]), writeNo: at.no, disputed: verdict.disputed.map((i) => i + 1) };
  }
  write(at, side, stored.map((v, i) => (verdict.write.includes(i) ? (sent.card[i] ?? null) : v)), by, verdict.took);
  return { ok: true, stored: [...at[side].held], words: "", writeNo: at.no, ...(verdict.notIn.length > 0 ? { notIn: verdict.notIn.map((i) => i + 1) } : {}) };
}

/** Every save still held is answered, one after another. */
const everyAnswer = async () => {
  for (let i = 0; i < 80 && out().length > 0; i += 1) {
    await doing(out()[0].answer);
    await wait(10);
  }
};

beforeEach(() => {
  atTheClub = { m1: newMatch(), m2: newMatch() };
  gone = [];
  page = { ids: ["m1"], casual: true, conceded: "" };
  club.send = (sent: SideSent) => {
    gone.push(sent);
    return post<Said>(() => taken(sent), (words) => ({ ok: false, stored: null, words }));
  };
});
// Before the phone is put away: a save nobody answered leaves React waiting, and every later row then finds its screen still saving.
afterEach(everyAnswer);

const NAMES: Record<string, [string, string]> = { m1: ["Ann Zz", "Ben Zz"], m2: ["Cat Zz", "Dee Zz"] };
const entry = (id: string, i: number): EntryMatch => {
  const { no, A, B } = atTheClub[id];
  const [aName, bName] = NAMES[id];
  return {
    id, aId: `${id}a`, bId: `${id}b`, aName, bName, aHandicap: 0, bHandicap: 0, groupName: "", round: 1, label: `Match ${i + 1}`, status: "pending",
    holes: blank() as HoleResult[], aStrokes: A.held as (number | null)[], bStrokes: B.held as (number | null)[], writeNo: no, aWriteNo: no, bWriteNo: no,
    ...(id === "m1" && page.conceded ? { forfeitedBy: page.conceded } : {}),
  };
};
const PARS = Array.from({ length: HOLES }, () => 4);
const INDEX = Array.from({ length: HOLES }, (_, i) => i + 1);
/** Score entry on strokes: a casual round's one match, or a club's desk with its list and its Clear button. */
const DESK: Door = {
  ...MATCH_CARD, key: "a card typed fast", name: "Score entry's stroke card in a match", id: "A",
  screen: () => <ScoreEntryClient pars={PARS} strokeIndex={INDEX} matches={page.ids.map(entry)} format="Match Play" isStaff scoreInput="gross-cards" casual={page.casual} />,
};
const opened = (over: Partial<typeof page> = {}) => {
  page = { ...page, ...over };
  return open(DESK, []);
};
/** The page drawn again where it stands, as another person's press makes it: nothing is loaded again, and what was typed is on it. */
const drawnAgain = opened;

/** A score typed on the match that is open. The save before it is left as it is. */
const type = async (slot: Slot, hole: number, v: Cell) => {
  act(() => drawn.pages[0].onSet!(slot, hole - 1, v));
  await wait(0);
};
const five = (card: Card) => card.slice(0, 5);
const shows = (slot: Slot = "A") => five(drawn.pages[0].cards![slot]);
const holds = (slot: Slot = "A", id = "m1") => five(atTheClub[id][slot].held);
/** Every save that left: whose card, and its first five holes. */
const saves = () => gone.map(({ id, card }) => ({ id, card: five(card) }));
const line = () => ({ saving: says().includes("Saving…"), saved: /\bSaved(?![a-z])/.test(says()) });
const SAVED = { saving: false, saved: true };
const waits = () => says().includes("Not saved yet: ");
const ended = async (save: Save, how: (s: Save) => void) => {
  await doing(() => how(save));
  await wait(10);
};

/** What becomes of the first save, where no hole of it is another phone's. */
const ENDS: { how: string; end: (s: Save) => void }[] = [
  { how: "answered", end: (s) => s.answer() },
  { how: "in at the club, and its answer lost", end: (s) => (s.arrive(), s.lose()) },
  { how: "lost, with no signal", end: (s) => s.lose() },
  { how: "turned away in words", end: (s) => s.refuse("Another event is open in this browser.") },
];

const ALL_FIVE: Card = [4, 5, 3, 6, 4];
/** Hole 1 typed, its save on the way, and holes 2 to 5 typed behind it. */
const fiveTyped = async (): Promise<Save> => {
  await type("A", 1, 4);
  const first = await nextOut();
  for (const hole of [2, 3, 4, 5]) await type("A", hole, ALL_FIVE[hole - 1]);
  expect({ out: out().length, first: saves()[0] }, "CONTROL: one save is on its way, and nothing goes past it").toEqual({ out: 1, first: { id: "m1:A", card: [4, n, n, n, n] } });
  return first;
};

describe("five scores typed on one side while the first save is out", () => {
  it.each(ENDS)("the first is $how: two saves in all, and the second has all five", async ({ end }) => {
    await opened();
    const first = await fiveTyped();
    await ended(first, end);
    await everyAnswer();
    expect({ club: holds(), screen: shows(), line: line(), waits: waits() }, "CONTROL: all five are in, and it says so").toEqual({ club: ALL_FIVE, screen: ALL_FIVE, line: SAVED, waits: false });
    expect(saves()).toEqual([{ id: "m1:A", card: [4, n, n, n, n] }, { id: "m1:A", card: ALL_FIVE }]);
  });

  it("no signal for either save: all five are on the screen and said to be waiting, and one press sends them in one save", async () => {
    await opened();
    const first = await fiveTyped();
    await ended(first, (s) => s.lose());
    for (let i = 0; i < 10 && out().length > 0; i += 1) await ended(out()[0], (s) => s.lose());
    expect({ club: holds(), screen: shows(), saved: line().saved }, "CONTROL: none is in, and none is said to be").toEqual({ club: [n, n, n, n, n], screen: ALL_FIVE, saved: false });
    expect(says(), "CONTROL: whose, and how many").toContain("Not saved yet: Ann Zz (5 holes)");
    expect(gone.length, "the one that was out, and the one that waited").toBe(2);
    await press(SAVE_THEM_NOW);
    await everyAnswer();
    expect({ club: holds(), line: line(), saves: gone.length }).toEqual({ club: ALL_FIVE, line: SAVED, saves: 3 });
  });

  it("another phone has given hole 1 a score by the time the first arrives: theirs stands and is said, and the one save behind it takes the other four", async () => {
    await opened();
    const first = await fiveTyped();
    anotherPhonePuts(1, 7);
    await ended(first, (s) => s.answer());
    await everyAnswer();
    const stands = [7, 5, 3, 6, 4];
    expect({ club: holds(), screen: shows(), saved: line().saved }, "CONTROL: never sent over, and never called saved").toEqual({ club: stands, screen: stands, saved: false });
    expect(says(), "CONTROL: the person is told").toContain("hole 1 is now 7, you have 4");
    expect(saves()).toEqual([{ id: "m1:A", card: [4, n, n, n, n] }, { id: "m1:A", card: stands }]);
  });

  /**
   * THE SAVE THAT WAITED IS THE ONE REFUSED. It carries every press behind the first, and one hole in dispute refuses all of it. The
   * holes beside that one were pressed for and nobody disputes them, so they go to the club without another press, as they did when
   * each had a save of its own ("a hole refused for one score never takes the next hole with it", `typed-scores-survive`).
   */
  it.each<{ what: string; hole: number; end: (s: Save) => void }>([
    { what: "hole 3, typed while the first save was out", hole: 3, end: (s) => s.answer() },
    { what: "hole 1, whose own save never arrived", hole: 1, end: (s) => s.lose() },
  ])("CONTROL: another phone has scored $what: theirs stands and is said, and the other four go in with nothing more pressed", async ({ hole, end }) => {
    await opened();
    const first = await fiveTyped();
    anotherPhonePuts(hole, 7);
    await ended(first, end);
    await everyAnswer();
    const stands = ALL_FIVE.map((v, i) => (i === hole - 1 ? 7 : v));
    expect({ club: holds(), screen: shows(), line: line() }).toEqual({ club: stands, screen: stands, line: { saving: false, saved: false } });
    expect(says(), "the person is told").toContain(`hole ${hole} is now 7, you have ${ALL_FIVE[hole - 1]}`);
    // They have seen the club's now, half a second on, so the next press goes over it.
    await wait(500);
    await type("A", hole, ALL_FIVE[hole - 1]);
    await everyAnswer();
    expect({ club: holds(), screen: shows(), line: line() }).toEqual({ club: ALL_FIVE, screen: ALL_FIVE, line: SAVED });
  });

  it("two holes taken off among the presses, one of them in the save that is out: the one save behind it has the third hole alone, and the first comes off", async () => {
    await opened();
    await type("A", 1, 4);
    const first = await nextOut();
    await type("A", 2, 5);
    await type("A", 3, 3);
    await type("A", 2, n);
    await type("A", 1, n);
    await ended(first, (s) => s.answer());
    await everyAnswer();
    const left = [n, n, 3, n, n];
    expect({ club: holds(), screen: shows(), line: line() }, "CONTROL: only the 3rd is left").toEqual({ club: left, screen: left, line: SAVED });
    expect(saves()).toEqual([{ id: "m1:A", card: [4, n, n, n, n] }, { id: "m1:A", card: left }]);
  });
});

/** Speech puts its scores on the card through the same line as a thumb does. Two things put right together, and this is where they meet. */
it("two scores SPOKEN while one save is out and one waits: they go in the save that waits, and nothing is sent for them alone", async () => {
  await opened({ casual: false });
  await type("A", 1, 4);
  const first = await nextOut();
  await type("A", 2, 5);
  await press(/^\s*Full card$/);
  heard.say = null;
  phone.press(phone.find("the microphone for Ann", (x) => x.nodeName === "BUTTON" && /^Dictate Ann/.test(x.getAttribute("title") ?? "")));
  await wait(0);
  expect(heard.say, "CONTROL: the microphone is on").not.toBeNull();
  act(() => heard.say!("three six"));
  await wait(10);
  expect(says(), "CONTROL: both were heard and are on the card").toContain("filled 2 holes");
  expect({ out: out().length, left: gone.length }, "CONTROL: the first save is still on its way").toEqual({ out: 1, left: 1 });
  await ended(first, (s) => s.answer());
  await everyAnswer();
  const card = [4, 5, 3, 6, n];
  expect(saves()).toEqual([{ id: "m1:A", card: [4, n, n, n, n] }, { id: "m1:A", card }]);
  expect({ club: holds(), line: line() }).toEqual({ club: card, line: SAVED });
  await press(/^\s*Hole by hole$/);
  expect(shows()).toEqual(card);
});

describe("a save that has left waits no longer", () => {
  it("two scores typed behind the first save, and two more while the second is out: three saves, and the last has all five", async () => {
    await opened();
    await type("A", 1, 4);
    const first = await nextOut();
    await type("A", 2, 5);
    await type("A", 3, 3);
    await ended(first, (s) => s.answer());
    const second = await nextOut();
    await type("A", 4, 6);
    await type("A", 5, 4);
    await ended(second, (s) => s.answer());
    await everyAnswer();
    expect({ club: holds(), line: line() }, "CONTROL: all five are in").toEqual({ club: ALL_FIVE, line: SAVED });
    expect(saves().map((s) => s.card)).toEqual([[4, n, n, n, n], [4, 5, 3, n, n], ALL_FIVE]);
  });

  it.each(ENDS)("CONTROL: one score typed while each save is out, and the second is $how: the third press has a save of its own", async ({ end }) => {
    await opened();
    await type("A", 1, 4);
    await type("A", 2, 5);
    await ended(await nextOut(), (s) => s.answer());
    const second = await nextOut();
    await type("A", 3, 3);
    await ended(second, end);
    await ended(await nextOut(), (s) => s.answer());
    await everyAnswer();
    expect(saves().map((s) => s.card)).toEqual([[4, n, n, n, n], [4, 5, n, n, n], [4, 5, 3, n, n]]);
    expect({ club: holds(), line: line() }).toEqual({ club: [4, 5, 3, n, n], line: SAVED });
  });

  it("CONTROL: one press on a slow line: one save, \"Saving…\" until it is answered, then \"Saved\", and nothing goes after it", async () => {
    await opened();
    await type("A", 1, 4);
    const only = await nextOut();
    await wait(8_000);
    expect({ line: line(), saves: gone.length }).toEqual({ line: { saving: true, saved: false }, saves: 1 });
    await ended(only, (s) => s.answer());
    await wait(60_000);
    expect({ club: holds(), line: line(), saves: gone.length }).toEqual({ club: [4, n, n, n, n], line: SAVED, saves: 1 });
  });
});

describe("each side of each match has its own", () => {
  it.each(ENDS)("both sides typed by turns, and the first save is $how: three saves, one waiting for each side", async ({ end }) => {
    await opened();
    await type("A", 1, 4);
    const first = await nextOut();
    await type("B", 1, 5);
    await type("A", 2, 5);
    await type("B", 2, 4);
    await type("A", 3, 3);
    await type("B", 3, 6);
    await ended(first, end);
    await everyAnswer();
    const [ann, ben] = [[4, 5, 3, n, n], [5, 4, 6, n, n]];
    expect({ clubA: holds("A"), clubB: holds("B"), screenA: shows("A"), screenB: shows("B"), line: line() }, "CONTROL: both cards are in").toEqual({ clubA: ann, clubB: ben, screenA: ann, screenB: ben, line: SAVED });
    // Which of the two that waited goes first is nobody's business.
    expect(saves()[0]).toEqual({ id: "m1:A", card: [4, n, n, n, n] });
    expect(saves().slice(1).sort((a, b) => a.id.localeCompare(b.id))).toEqual([{ id: "m1:A", card: ann }, { id: "m1:B", card: ben }]);
  });

  it("another match opened and typed on while one waits on the first: neither takes the other's place, and both are in", async () => {
    await opened({ ids: ["m1", "m2"], casual: false });
    await type("A", 1, 4);
    const first = await nextOut();
    await type("A", 2, 5);
    await type("A", 3, 3);
    await press(/Cat Zz v Dee Zz/);
    expect(shows(), "CONTROL: the second match is open, on its own card").toEqual([n, n, n, n, n]);
    await type("A", 1, 7);
    await type("A", 2, 6);
    expect(line(), "CONTROL: nothing is saved yet").toEqual({ saving: true, saved: false });
    await ended(first, (s) => s.answer());
    await everyAnswer();
    expect({ first: holds("A", "m1"), second: holds("A", "m2"), line: line() }, "CONTROL: both are in").toEqual({ first: [4, 5, 3, n, n], second: [7, 6, n, n, n], line: SAVED });
    expect(saves().sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      { id: "m1:A", card: [4, n, n, n, n] },
      { id: "m1:A", card: [4, 5, 3, n, n] },
      { id: "m2:A", card: [7, 6, n, n, n] },
    ]);
  });
});

/** Only a press says whose concession its page drew, and only then may the card it makes be set over it (`concession-stands.ts`). */
describe("whose concession the screen drew is the newest press's word", () => {
  it.each([
    { what: "is recorded", before: "", after: "m1b" },
    { what: "is taken back", before: "m1b", after: "" },
  ])("a concession $what between two presses that wait: one save, and it says what the last of them was typed under", async ({ before, after }) => {
    await opened({ conceded: before });
    await type("A", 1, 4);
    const first = await nextOut();
    await type("A", 2, 5);
    await drawnAgain({ conceded: after });
    await type("A", 3, 3);
    await ended(first, (s) => s.answer());
    await everyAnswer();
    expect({ club: holds(), last: gone.at(-1)?.concession ?? "" }, "CONTROL: the last save has all three and the newest word").toEqual({ club: [4, 5, 3, n, n], last: after });
    expect(gone.map((s) => s.concession ?? "")).toEqual([before, after]);
  });

  it("Save them now says none was drawn, and a score typed while that one waits does say it: one save, with the press's word", async () => {
    await opened({ conceded: "m1b" });
    for (const slot of ["A", "B"] as const) {
      await type(slot, 1, 4);
      await ended(await nextOut(), (s) => s.lose());
    }
    expect(waits(), "CONTROL: both cards wait for the press").toBe(true);
    gone = [];
    await press(SAVE_THEM_NOW);
    const first = await nextOut();
    await type("B", 2, 5);
    await ended(first, (s) => s.answer());
    await everyAnswer();
    expect({ A: holds("A"), B: holds("B") }, "CONTROL: both are in").toEqual({ A: [4, n, n, n, n], B: [4, 5, n, n, n] });
    expect(gone.map((s) => ({ id: s.id, card: five(s.card), drew: s.concession ?? "" }))).toEqual([
      { id: "m1:A", card: [4, n, n, n, n], drew: "" },
      { id: "m1:B", card: [4, 5, n, n, n], drew: "m1b" },
    ]);
  });

  it("the holes sent once more after a refusal say it too", async () => {
    await opened({ conceded: "m1b" });
    const first = await fiveTyped();
    anotherPhonePuts(3, 7);
    await ended(first, (s) => s.answer());
    await everyAnswer();
    expect(holds(), "CONTROL: theirs stands and the others are in").toEqual([4, 5, 7, 6, 4]);
    expect(gone.map((s) => s.concession ?? "")).toEqual(["m1b", "m1b", "m1b"]);
  });
});

it("Clear pressed while one save is out and one waits: it goes after both, the match is blank, and the score typed after it is in", async () => {
  await opened({ casual: false });
  await type("A", 1, 4);
  const first = await nextOut();
  await type("A", 2, 5);
  await type("A", 3, 3);
  await press("Clear");
  await ended(first, (s) => s.answer());
  await everyAnswer();
  expect({ club: holds(), screen: shows(), last: gone.at(-1)?.clear }, "CONTROL: the Clear was last, and took all of it off").toEqual({ club: [n, n, n, n, n], screen: [n, n, n, n, n], last: true });
  expect(gone.map(({ id }) => id)).toEqual(["m1:A", "m1:A", "m1"]);
  await type("A", 1, 6);
  await everyAnswer();
  expect({ club: holds(), line: line(), saves: gone.length }).toEqual({ club: [6, n, n, n, n], line: SAVED, saves: 4 });
});

it.each(ENDS)("CONTROL: \"Saving…\" stands while anything waits, and \"Saved\" is never early: the first save is $how", async ({ end }) => {
  await opened();
  const first = await fiveTyped();
  await type("B", 1, 5);
  expect(line(), "the first is out").toEqual({ saving: true, saved: false });
  await ended(first, end);
  let more = 0;
  for (; more < 10 && out().length > 0; more += 1) {
    expect(line(), `${more} answered since, and one is on its way`).toEqual({ saving: true, saved: false });
    await ended(out()[0], (s) => s.answer());
  }
  expect(more, "CONTROL: something waited").toBeGreaterThan(1);
  expect({ line: line(), A: holds("A"), B: holds("B") }).toEqual({ line: SAVED, A: ALL_FIVE, B: [5, n, n, n, n] });
});

describe("the screen is left with one waiting", () => {
  it("the first save is answered after that: the one that waited still goes, with all of the card, and the page opened again shows it", async () => {
    await opened();
    await type("A", 1, 4);
    const first = await nextOut();
    await type("A", 2, 5);
    await type("A", 3, 3);
    await shut();
    await ended(first, (s) => s.answer());
    await everyAnswer();
    const card = [4, 5, 3, n, n];
    expect(holds(), "CONTROL: nothing is lost").toEqual(card);
    expect(saves()).toEqual([{ id: "m1:A", card: [4, n, n, n, n] }, { id: "m1:A", card }]);
    await reload();
    expect(shows()).toEqual(card);
  });

  it("CONTROL: nothing ever reaches the club: the phone keeps every hole, the page opened again shows them and says they wait, and a press sends them", async () => {
    await opened();
    await type("A", 1, 4);
    await nextOut();
    await type("A", 2, 5);
    await type("A", 3, 3);
    await shut();
    for (let i = 0; i < 10 && out().length > 0; i += 1) await ended(out()[0], (s) => s.lose());
    expect({ kept: phone.kept.has(typedKey("match", "m1:A")), club: holds() }).toEqual({ kept: true, club: [n, n, n, n, n] });
    await reload();
    const card = [4, 5, 3, n, n];
    expect({ screen: shows(), saved: line().saved }).toEqual({ screen: card, saved: false });
    expect(says()).toContain("Not saved yet: Ann Zz (3 holes)");
    await press(SAVE_THEM_NOW);
    await everyAnswer();
    expect({ club: holds(), screen: shows(), waits: waits() }).toEqual({ club: card, screen: card, waits: false });
  });
});

/**
 * WHAT ONE SAVE FOR MANY PRESSES BRINGS WITH IT, added with the cure. The holes nobody disputes go once more by themselves, once: after
 * that they are on the screen and said to wait. (The match drawn again as another pair, and a change of course, with a save waiting: `score-entry-says-what-is-waiting`.)
 */
describe("the save that waited is refused", () => {
  /** The save that waited, with holes 2 to 5, and another phone's 7 on the 3rd: refused, and the holes beside it are on their way. */
  const theRestOut = async (): Promise<Save> => {
    await opened();
    const first = await fiveTyped();
    anotherPhonePuts(3, 7);
    await ended(first, (s) => s.answer());
    await ended(await nextOut(), (s) => s.answer());
    const rest = await nextOut();
    expect(saves().at(-1)!.card, "CONTROL: theirs on the 3rd, and the others as typed").toEqual([4, 5, 7, 6, 4]);
    expect(line(), "CONTROL: nothing is said to be saved yet").toEqual({ saving: true, saved: false });
    return rest;
  };

  it("and another phone scores one more of its holes before the others arrive: both of theirs stand and are said, and what is left waits for a press", async () => {
    const rest = await theRestOut();
    anotherPhonePuts(5, 8);
    await ended(rest, (s) => s.answer());
    expect(out(), "it is not sent a third time by itself").toEqual([]);
    expect({ club: holds(), screen: shows(), line: line() }).toEqual({ club: [4, n, 7, n, 8], screen: [4, 5, 7, 6, 8], line: { saving: false, saved: false } });
    expect(says()).toContain("hole 3 is now 7, you have 3");
    expect(says()).toContain("hole 5 is now 8, you have 4");
    expect(says()).toContain("Not saved yet: Ann Zz (2 holes)");
    await press(SAVE_THEM_NOW);
    await everyAnswer();
    expect({ club: holds(), waits: waits() }).toEqual({ club: [4, 5, 7, 6, 8], waits: false });
  });

  it("and there is no signal for the others: theirs is said, and the others are said to wait", async () => {
    const rest = await theRestOut();
    await ended(rest, (s) => s.lose());
    expect({ out: out().length, club: holds(), screen: shows(), saved: line().saved }).toEqual({ out: 0, club: [4, n, 7, n, n], screen: [4, 5, 7, 6, 4], saved: false });
    expect(says()).toContain("hole 3 is now 7, you have 3");
    expect(says()).toContain("Not saved yet: Ann Zz (3 holes)");
    await press(SAVE_THEM_NOW);
    await everyAnswer();
    expect({ club: holds(), waits: waits() }).toEqual({ club: [4, 5, 7, 6, 4], waits: false });
  });

  it("CONTROL: a score typed while the others are on their way has a save of its own", async () => {
    const rest = await theRestOut();
    await type("A", 1, 6);
    await ended(rest, (s) => s.answer());
    await everyAnswer();
    expect({ club: holds(), screen: shows(), last: saves().at(-1)!.card, saves: gone.length }).toEqual({ club: [6, 5, 7, 6, 4], screen: [6, 5, 7, 6, 4], last: [6, 5, 7, 6, 4], saves: 4 });
  });

  it("the same hole typed again while the first save is out, and another phone has scored it: theirs stands over both, and the hole typed beside it goes in", async () => {
    await opened();
    await type("A", 1, 4);
    const first = await nextOut();
    await type("A", 1, 6);
    await type("A", 2, 5);
    anotherPhonePuts(1, 7);
    await ended(first, (s) => s.answer());
    await everyAnswer();
    expect({ club: holds(), screen: shows(), line: line() }).toEqual({ club: [7, 5, n, n, n], screen: [7, 5, n, n, n], line: { saving: false, saved: false } });
    expect(says()).toContain("hole 1 is now 7, you have 6");
    expect(saves().map((s) => s.card)).toEqual([[4, n, n, n, n], [6, 5, n, n, n], [7, 5, n, n, n]]);
  });

  /** A round with no course refuses every score and brings the card as well, and names no hole: nothing on it is anybody else's. */
  it("for the round and not for a hole: the scores stay on the screen and wait, and it is not sent over and over", async () => {
    await opened();
    const NO_COURSE = "This match has no course to its name yet.";
    club.send = (sent: SideSent) => {
      gone.push(sent);
      return post<Said>(() => ({ ok: false, stored: blank(), words: NO_COURSE }), (words) => ({ ok: false, stored: null, words }));
    };
    const first = await fiveTyped();
    await ended(first, (s) => s.answer());
    await everyAnswer();
    expect({ screen: shows(), saved: line().saved }).toEqual({ screen: ALL_FIVE, saved: false });
    expect(says()).toContain(NO_COURSE);
    expect(says()).toContain("Not saved yet: Ann Zz (5 holes)");
    // Two saves, and each is asked once more: what the club has there was on this screen (`goesOnceMore`).
    expect(gone.length).toBeLessThanOrEqual(4);
  });

  /** The card moved as it was being written: the club brings the card it has now, says so in words, and names no hole (`CHANGED_WHILE_SAVING`). */
  it("and no hole is named, with another phone's 7 on the 3rd: it is shown, nothing more goes by itself, and the other four wait for a press", async () => {
    await opened();
    const MOVED = "This card was changed elsewhere while you were saving. Nothing was overwritten.";
    const takes = club.send;
    const first = await fiveTyped();
    anotherPhonePuts(3, 7);
    club.send = (sent: SideSent) => {
      gone.push(sent);
      return post<Said>(() => ({ ok: false, stored: [...atTheClub.m1.A.held], words: MOVED, writeNo: atTheClub.m1.no }), (words) => ({ ok: false, stored: null, words }));
    };
    await ended(first, (s) => s.lose());
    await ended(await nextOut(), (s) => s.answer());
    expect({ out: out().length, saves: gone.length }, "the one that was lost, the one refused, and no third").toEqual({ out: 0, saves: 2 });
    expect({ club: holds(), screen: shows(), line: line() }).toEqual({ club: [n, n, 7, n, n], screen: [4, 5, 7, 6, 4], line: { saving: false, saved: false } });
    expect(says()).toContain(MOVED);
    expect(says()).toContain("Not saved yet: Ann Zz (4 holes)");
    club.send = takes;
    await press(SAVE_THEM_NOW);
    await everyAnswer();
    expect({ club: holds(), waits: waits() }).toEqual({ club: [4, 5, 7, 6, 4], waits: false });
  });
});

/** A press clears what the last answer left to be said, whether it has a save of its own or goes with one that waits. */
it.each([
  { what: "nothing more is typed: it is said to the end", more: false },
  { what: "CONTROL: a score is typed that goes with the save still waiting: it is read, and the line says Saved", more: true },
])("another phone's 5th hole comes with the first answer, and $what", async ({ more }) => {
  await opened();
  await type("A", 1, 4);
  const first = await nextOut();
  await type("B", 1, 5);
  await type("A", 2, 5);
  anotherPhonePuts(5, 7);
  await ended(first, (s) => s.answer());
  expect({ gone: gone.map(({ id }) => id), screen: shows() }, "CONTROL: Ben's is on its way, Ann's waits, and the 7 is on the screen").toEqual({ gone: ["m1:A", "m1:B"], screen: [4, 5, n, n, 7] });
  if (more) await type("A", 3, 3);
  await everyAnswer();
  expect(holds()).toEqual([4, 5, more ? 3 : n, n, 7]);
  expect(says().includes("Hole 5 is now 7"), "said").toBe(!more);
  expect(line().saving).toBe(false);
});

/**
 * THE CARD OF THE NIGHTLY THAT FOUND IT: 36 presses in 22 seconds, and the 36th save leaving at 51.7, so a press each 0.6 s and 1.4 s
 * there and back. By hand, with one save out at a time: the last press is made at 21 s, by when 21 / 1.4 = 15 have been answered and
 * a 16th is out; one may wait behind it for each side. That is 18 at the most, and the last is answered 3 x 1.4 = 4.2 s after that press.
 */
it("a whole casual match typed in at once: 18 saves at the most for 36 presses, and \"Saved\" within three saves of the last", async () => {
  const [EVERY, THERE_AND_BACK] = [600, 1_400];
  const held = club.send!;
  club.send = (sent) => {
    const answer = held(sent);
    const [save] = club.sends.slice(-1);
    setTimeout(() => save.answer(), THERE_AND_BACK);
    return answer;
  };
  const ann: Card = Array.from({ length: HOLES }, (_, i) => 4 + (i % 3));
  const ben: Card = Array.from({ length: HOLES }, (_, i) => 6 - (i % 2));
  await opened();
  for (let hole = 1; hole <= HOLES; hole += 1) {
    await type("A", hole, ann[hole - 1]);
    await wait(EVERY);
    await type("B", hole, ben[hole - 1]);
    await wait(EVERY);
  }
  expect({ A: drawn.pages[0].cards!.A, B: drawn.pages[0].cards!.B }, "CONTROL: all 36 are on the screen").toEqual({ A: ann, B: ben });
  await wait(3 * THERE_AND_BACK);
  expect({ out: out().length, line: line(), A: atTheClub.m1.A.held, B: atTheClub.m1.B.held }).toEqual({ out: 0, line: SAVED, A: ann, B: ben });
  expect(gone.length).toBeLessThanOrEqual(18);
});

/**
 * A HOLE TYPED OVER JUST AS SOMEBODY ELSE'S SCORE IS DRAWN IN IT, AND THE SAVE THAT WAITS (27 Dec 2026). Nobody has read the new score, so it stands
 * and is said; what was typed beside it goes in, whether in the save that waits or in the one that goes once more. The clock is held: "at once" is
 * the same millisecond. Another phone's scores are 7 and 8, and none here is, so the words say whose is whose.
 */
describe("a hole typed over as another phone's score is drawn in it, among saves that wait", () => {
  /** Every save is answered, and then nothing more goes for a minute: a refused score is never sent over and over. */
  const allAnsweredAndQuiet = async () => {
    await everyAnswer();
    const left = gone.length;
    await wait(60_000);
    expect({ out: out().length, left: gone.length }, "nothing goes by itself").toEqual({ out: 0, left });
  };
  const times = (words: string) => says().split(words).length - 1;

  it("one save has a hole nobody has read and a hole nobody disputes, and one more waits behind it: theirs stands, said once, and the others go in", async () => {
    await opened();
    await type("A", 1, 4);
    const first = await nextOut();
    await type("A", 2, 5);
    anotherPhonePuts(4, 7);
    await doing(first.answer);
    await wait(0);
    expect({ screen: shows(), out: out().length }, "CONTROL: their 7 is drawn, and the save with the 2nd is on its way").toEqual({ screen: [4, 5, n, 7, n], out: 1 });
    await type("A", 4, 6);
    await type("A", 3, 3);
    await doing((await nextOut()).answer);
    await wait(0);
    const both = await nextOut();
    expect(saves().at(-1), "CONTROL: one save has the 3rd and the 4th").toEqual({ id: "m1:A", card: [4, 5, 3, 6, n] });
    await type("A", 5, 4);
    await doing(both.answer);
    await allAnsweredAndQuiet();
    const stands = [4, 5, 3, 7, 4];
    expect({ club: holds(), screen: shows(), saved: line().saved }).toEqual({ club: stands, screen: stands, saved: false });
    expect(times("hole 4 is now 7, you have 6"), "said, and said once").toBe(1);
    expect(gone.length, "the first, the 2nd, the one refused, and the one that takes the rest").toBe(4);
  });

  /**
   * THE CLUB NAMES TWO HOLES, OR ONE, AND ONE OF THEM HAS BEEN ANSWERED FOR (design, section 8). Told that the 2nd is a 7 and the 3rd an 8, the desk types
   * the 3rd at once and the 2nd half a second later, having read it. The two go in one save, whose number is the older of the two, so the club names
   * the 2nd as well. That one is nobody's question any more. `third`: what is typed on the 3rd: another score, or the very 8 the club holds.
   */
  const typedOverBoth = async (third: number, behind: boolean) => {
    await opened();
    await type("A", 2, 5);
    const refused = await nextOut();
    anotherPhonePuts(2, 7);
    anotherPhonePuts(3, 8);
    await doing(refused.answer);
    await wait(0);
    expect({ screen: shows(), told: says().includes("hole 2 is now 7, you have 5") }, "CONTROL: refused, and both of theirs are drawn").toEqual({ screen: [n, 7, 8, n, n], told: true });
    await type("A", 3, third);
    const noSignal = await nextOut();
    await wait(500);
    await type("A", 2, 5);
    await doing(noSignal.lose);
    await wait(0);
    const both = await nextOut();
    expect(saves().at(-1), "CONTROL: one save has the 2nd and the 3rd").toEqual({ id: "m1:A", card: [n, 5, third, n, n] });
    if (behind) await type("A", 1, 4);
    await doing(both.answer);
    await allAnsweredAndQuiet();
    expect(gone.length, "the refused one, the lost one, the one with both, and at most two after it").toBeLessThanOrEqual(5);
  };
  const BEHIND = [{ behind: false, and: "nothing waits behind it", first: n }, { behind: true, and: "one more save waits behind it", first: 4 }];

  it.each(BEHIND)("the club names the 2nd and the 3rd, and $and: the 3rd shows theirs, the words name it alone, and the 2nd goes in", async ({ behind, first }) => {
    await typedOverBoth(6, behind);
    const stands = [first, 5, 8, n, n];
    expect({ club: holds(), screen: shows() }).toEqual({ club: stands, screen: stands });
    expect({ third: says().includes("hole 3 is now 8, you have 6"), second: /hole 2 is now/i.test(says()) }).toEqual({ third: true, second: false });
  });

  it.each(BEHIND)("CONTROL: the 3rd was typed as the 8 the club holds, so the club names the 2nd alone, and $and: nothing is said, and the 2nd goes in", async ({ behind, first }) => {
    await typedOverBoth(8, behind);
    const stands = [first, 5, 8, n, n];
    expect({ club: holds(), screen: shows(), line: line() }).toEqual({ club: stands, screen: stands, line: SAVED });
    expect(says()).not.toMatch(/is now \d+, you have/);
  });
});
