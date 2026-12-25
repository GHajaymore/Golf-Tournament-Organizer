import { useState, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScoreCell } from "@/components/ScorecardTable";
import { ScoreEntryClient, type EntryMatch } from "@/components/ScoreEntryClient";
import { StrokePad } from "@/components/StrokePad";
import { act, pressable, type Pressable } from "./pressable";

/**
 * A FIGURE TYPED AS THE CARD WAS REDRAWN IS KEPT (24 Dec 2026, the 5 lost at the 16th in the nightly on the iPhone's engine).
 *
 * The browser wrote the 5 into an empty box. Before the page was told, the answer to an earlier save redrew the card, and the
 * box was put back to what the card held: nothing. The page was then told that something had been typed (`onInput`), but the
 * box looked exactly as it had, so React called that no change and never said so (`onChange`). The 5 was nowhere.
 *
 * What a person means, by hand: a figure typed into a box just opened IS the score, whatever the box held. A 1 may be the
 * start of a 10, 11 or 12, so it waits, and a figure typed after it goes beside it. Any other score is finished and the card
 * moves on. A letter, a space or a 0 is no score and changes nothing. None of that depends on whether the card was redrawn.
 *
 * "Put back" below is that event: the box shows what it showed, the browser says what was typed, and only `onInput` is called.
 * An ordinary keystroke calls `onInput` and then `onChange`, as React does. The real components, and only what goes in and
 * comes out of them.
 */
type Held = { ok: true };
const club = vi.hoisted(() => ({ asked: [] as { side: string; sent: (number | null)[]; answer: () => void }[] }));
vi.mock("@/app/actions/tournament", () => ({
  // Every save waits here until the test answers it: nothing depends on how long anything takes.
  saveMatchScorecard: (_id: string, side: string, sent: (number | null)[]) =>
    new Promise<Held>((resolve) => {
      club.asked.push({ side, sent: [...sent], answer: () => resolve({ ok: true }) });
    }),
  saveMatchHoles: vi.fn(), applyMatchResult: vi.fn(), clearMatch: vi.fn(), confirmMatch: vi.fn(), confirmMatches: vi.fn(), disputeMatch: vi.fn(),
  forfeitMatch: vi.fn(), reopenMatch: vi.fn(), readScorecardPhoto: vi.fn(), approveScorecard: vi.fn(),
}));
vi.mock("@/components/RoomLink", () => ({ default: (p: { children: ReactElement }) => <a>{p.children}</a> }));
vi.mock("@/app/actions/courses", () => ({ setMatchCourse: vi.fn() }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/entry",
  useSearchParams: () => new URLSearchParams(),
}));

let phone: Awaited<ReturnType<typeof pressable>>;
beforeEach(async () => {
  vi.useFakeTimers();
  phone = await pressable(<i />);
  // A laptop: the match's whole card is drawn, not one hole at a time.
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  club.asked = [];
});
afterEach(() => {
  phone.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** One key. `putBack`: the card is redrawn as it is typed. `composing`: a keyboard that sends the whole word each time. */
type Key = { key: string; putBack: boolean; composing: boolean };
const typed = (key: string, composing = false): Key => ({ key, putBack: false, composing });
const putBack = (key: string, composing = false): Key => ({ key, putBack: true, composing });
type Hears = (e: unknown) => void;

/** The key, told to the box as React would tell it. `fresh`: the box has just been opened, so what it holds is selected. */
function tell(box: Pressable, { key, putBack: back, composing }: Key, fresh: boolean, next: { focus: () => void; select: () => void }) {
  const was = String(box.props.value ?? "");
  const removes = key === "Backspace";
  const word = fresh ? key : was + key;
  const typedText = removes ? (fresh ? "" : was.slice(0, -1)) : word;
  const text = back ? was : typedText;
  const target: Record<string, unknown> = { value: text, select: () => {} };
  target.closest = () => ({ querySelectorAll: () => [target, next] });
  const nativeEvent = removes
    ? { inputType: "deleteContentBackward", data: null, isComposing: false }
    : composing
      ? { inputType: "insertCompositionText", data: word, isComposing: true }
      : { inputType: "insertText", data: key, isComposing: false };
  const e = { target, currentTarget: target, nativeEvent };
  const onInput = box.props.onInput as Hears | undefined;
  const onChange = box.props.onChange as Hears;
  act(() => {
    onInput?.(e);
    if (text !== was) onChange(e); // the box looks as it did: React sends no change
  });
}
const openBox = (box: Pressable) => {
  const thumb = { currentTarget: { select: () => {} } };
  phone.fire(box, "onFocus", thumb);
  phone.fire(box, "onClick", thumb);
};
const onlyBox = () => phone.find("the score box", (n) => n.nodeName === "INPUT");

/** Opens the box, types the keys, and answers what a person sees and what was sent. The card is redrawn before each key that is put back. */
function enter(card: () => ReactElement, keys: Key[], next: { focus: () => void; select: () => void }): string {
  phone.show(card());
  openBox(onlyBox());
  keys.forEach((k, i) => {
    if (k.putBack) phone.show(card());
    tell(onlyBox(), k, i === 0, next);
  });
  return String(onlyBox().props.value ?? "");
}

type CellSays = { shows: string; sent: (number | null)[]; moves: number; picks: boolean[] };
/** The full card's box. An X is a pick-up with a 7 under it, as a net double bogey is kept. */
function inTheGrid(start: number | "X" | null, ...keys: Key[]): CellSays {
  const sent: (number | null)[] = [];
  const picks: boolean[] = [];
  let moves = 0;
  function Card() {
    const [held, setHeld] = useState(start === "X" ? 7 : start);
    const [up, setUp] = useState(start === "X");
    return (
      <table>
        <tbody>
          <tr>
            <ScoreCell
              hole={6}
              value={held}
              par={4}
              pickedUp={up}
              onSet={(v) => {
                sent.push(v);
                setHeld(v);
              }}
              onPickUp={(on) => {
                picks.push(on);
                setUp(on);
              }}
            />
          </tr>
        </tbody>
      </table>
    );
  }
  const shows = enter(() => <Card />, keys, { focus: () => void (moves += 1), select: () => {} });
  return { shows, sent, moves, picks };
}

type PadSays = { shows: string; sent: [number | null, boolean | undefined][]; done: number };
/** The score pad's typed box. */
function onThePad(start: number | null, ...keys: Key[]): PadSays {
  const sent: [number | null, boolean | undefined][] = [];
  let done = 0;
  function Card() {
    const [held, setHeld] = useState(start);
    return (
      <StrokePad
        label="Score for hole 7"
        boxLabel="Strokes on hole 7"
        par={4}
        strokes={held}
        onPick={(v, moveOn) => {
          sent.push([v, moveOn]);
          setHeld(v);
        }}
        onDone={() => {
          done += 1;
        }}
        onType={() => {}}
        live
        holding={false}
      />
    );
  }
  const shows = enter(() => <Card />, keys, { focus: () => {}, select: () => {} });
  return { shows, sent, done };
}

type CellRow = { says: string; held: number | "X" | null; keys: Key[]; want: CellSays };
const cellRows: CellRow[] = [
  { says: "a 5 in a blank box is the 5, and the card moves on (the nightly's 16th)", held: null, keys: [putBack("5")], want: { shows: "5", sent: [5], moves: 1, picks: [] } },
  { says: "a 5 over a 4 replaces it, never a 45", held: 4, keys: [putBack("5")], want: { shows: "5", sent: [5], moves: 1, picks: [] } },
  { says: "a 5 over a 5 sends nothing and moves on: that hole is done", held: 5, keys: [putBack("5")], want: { shows: "5", sent: [], moves: 1, picks: [] } },
  { says: "a 1 in a blank box is the 1, and waits for a second figure", held: null, keys: [putBack("1")], want: { shows: "1", sent: [1], moves: 0, picks: [] } },
  { says: "1 then 0, the 0 put back: a 10", held: null, keys: [typed("1"), putBack("0")], want: { shows: "10", sent: [1, 10], moves: 1, picks: [] } },
  { says: "1 then 2, the 2 put back: a 12", held: null, keys: [typed("1"), putBack("2")], want: { shows: "12", sent: [1, 12], moves: 1, picks: [] } },
  { says: "1 then 0, the 1 put back: still a 10", held: null, keys: [putBack("1"), typed("0")], want: { shows: "10", sent: [1, 10], moves: 1, picks: [] } },
  { says: "1 then 0 over a 6, both put back: a 10", held: 6, keys: [putBack("1"), putBack("0")], want: { shows: "10", sent: [1, 10], moves: 1, picks: [] } },
  { says: "a 1 typed again over a held 1, then a 0 put back: a 10", held: 1, keys: [typed("1"), putBack("0")], want: { shows: "10", sent: [10], moves: 1, picks: [] } },
  { says: "a 5 over a held 1 nobody has typed since is a 5, never a 15", held: 1, keys: [putBack("5")], want: { shows: "5", sent: [5], moves: 1, picks: [] } },
  { says: "1 then 1, the second put back: the 1 stays, and never an 11 by guess", held: null, keys: [typed("1"), putBack("1")], want: { shows: "1", sent: [1], moves: 0, picks: [] } },
  { says: "a letter over a 6 changes nothing and moves nowhere", held: 6, keys: [putBack("a")], want: { shows: "6", sent: [], moves: 0, picks: [] } },
  { says: "a space over a 6 changes nothing and moves nowhere", held: 6, keys: [putBack(" ")], want: { shows: "6", sent: [], moves: 0, picks: [] } },
  { says: "a 0 over a 6 changes nothing and moves nowhere", held: 6, keys: [putBack("0")], want: { shows: "6", sent: [], moves: 0, picks: [] } },
  { says: "a 5 over an X takes the pick-up back", held: "X", keys: [putBack("5")], want: { shows: "5", sent: [5], moves: 1, picks: [false] } },
  { says: "a 7 over an X with a 7 under it takes the pick-up back too: 7 was said, not picked up", held: "X", keys: [putBack("7")], want: { shows: "7", sent: [7], moves: 1, picks: [false] } },
  { says: "an X over a 6 is the pick-up", held: 6, keys: [putBack("x")], want: { shows: "X", sent: [], moves: 0, picks: [true] } },
  { says: "a deletion over a 6 is left to onChange: nothing from onInput", held: 6, keys: [putBack("Backspace")], want: { shows: "6", sent: [], moves: 0, picks: [] } },
  { says: "a deletion after a typed 1 is left to onChange", held: null, keys: [typed("1"), putBack("Backspace")], want: { shows: "1", sent: [1], moves: 0, picks: [] } },
  { says: "a deletion over an X is left to onChange", held: "X", keys: [putBack("Backspace")], want: { shows: "X", sent: [], moves: 0, picks: [] } },
  { says: "a keyboard that composes: a 5 in a blank box is the 5", held: null, keys: [putBack("5", true)], want: { shows: "5", sent: [5], moves: 1, picks: [] } },
  { says: "a keyboard that composes: 1 then 0, the whole word sent and put back, is a 10", held: null, keys: [typed("1", true), putBack("0", true)], want: { shows: "10", sent: [1, 10], moves: 1, picks: [] } },
];

describe("the full card's box, put back as the figure was typed", () => {
  it.each(cellRows)("$says", ({ held, keys, want }) => {
    expect(inTheGrid(held, ...keys)).toEqual(want);
  });

  it("every figure from 1 to 9 over every score held is sent once", () => {
    for (const held of [null, 1, 2, 6, 10, "X"] as const) {
      for (let figure = 1; figure <= 9; figure += 1) {
        if (figure === held) continue;
        const { shows, sent, moves } = inTheGrid(held, putBack(String(figure)));
        expect({ shows, sent, moves }, `${figure} over ${held ?? "nothing"}`).toEqual({ shows: String(figure), sent: [figure], moves: figure === 1 ? 0 : 1 });
      }
    }
  });

  it("CONTROL: an ordinary keystroke is sent exactly once, over every score held", () => {
    for (const held of [null, 1, 2, 6, 10, "X"] as const) {
      for (let figure = 1; figure <= 9; figure += 1) {
        if (figure === held) continue;
        const { shows, sent, moves } = inTheGrid(held, typed(String(figure)));
        expect({ shows, sent, moves }, `${figure} over ${held ?? "nothing"}`).toEqual({ shows: String(figure), sent: [figure], moves: figure === 1 ? 0 : 1 });
      }
    }
    for (const second of ["0", "1", "2"]) {
      expect(inTheGrid(null, typed("1"), typed(second)), `1${second}`).toEqual({ shows: `1${second}`, sent: [1, Number(`1${second}`)], moves: 1, picks: [] });
    }
    expect(inTheGrid(5, typed("5")), "the 5 it holds, typed again").toEqual({ shows: "5", sent: [], moves: 1, picks: [] });
    expect(inTheGrid(6, typed("Backspace")), "a deletion still clears, once").toEqual({ shows: "", sent: [null], moves: 0, picks: [] });
  });
});

type PadRow = { says: string; held: number | null; keys: Key[]; want: PadSays };
const padRows: PadRow[] = [
  { says: "a 5 in a blank box is the 5", held: null, keys: [putBack("5")], want: { shows: "5", sent: [[5, false]], done: 0 } },
  { says: "a 5 over a 4 replaces it, never a 45", held: 4, keys: [putBack("5")], want: { shows: "5", sent: [[5, false]], done: 0 } },
  { says: "a 5 over a 5 sends nothing", held: 5, keys: [putBack("5")], want: { shows: "5", sent: [], done: 0 } },
  { says: "a 1 in a blank box is the 1", held: null, keys: [putBack("1")], want: { shows: "1", sent: [[1, false]], done: 0 } },
  { says: "1 then 0, the 0 put back: a 10", held: null, keys: [typed("1"), putBack("0")], want: { shows: "10", sent: [[1, false], [10, false]], done: 0 } },
  { says: "1 then 2, the 2 put back: a 12", held: null, keys: [typed("1"), putBack("2")], want: { shows: "12", sent: [[1, false], [12, false]], done: 0 } },
  { says: "1 then 0, the 1 put back: still a 10", held: null, keys: [putBack("1"), typed("0")], want: { shows: "10", sent: [[1, false], [10, false]], done: 0 } },
  { says: "a 5 over a held 1 nobody has typed since is a 5, never a 15", held: 1, keys: [putBack("5")], want: { shows: "5", sent: [[5, false]], done: 0 } },
  { says: "1 then 1, the second put back: the 1 stays, and never an 11 by guess", held: null, keys: [typed("1"), putBack("1")], want: { shows: "1", sent: [[1, false]], done: 0 } },
  { says: "6 then 5, the 5 put back: 65 is no score, so the 6 stays, as it does typed the ordinary way", held: null, keys: [typed("6"), putBack("5")], want: { shows: "6", sent: [[6, false]], done: 0 } },
  { says: "11 then a 1 too many, put back: the 11 stays", held: null, keys: [typed("1"), typed("1"), putBack("1")], want: { shows: "11", sent: [[1, false], [11, false]], done: 0 } },
  { says: "a letter over a 6 changes nothing", held: 6, keys: [putBack("a")], want: { shows: "6", sent: [], done: 0 } },
  { says: "a space over a 6 changes nothing", held: 6, keys: [putBack(" ")], want: { shows: "6", sent: [], done: 0 } },
  { says: "a 0 over a 6 changes nothing", held: 6, keys: [putBack("0")], want: { shows: "6", sent: [], done: 0 } },
  { says: "a deletion over a 6 is left to onChange: nothing from onInput", held: 6, keys: [putBack("Backspace")], want: { shows: "6", sent: [], done: 0 } },
  { says: "a keyboard that composes: a 5 in a blank box is the 5", held: null, keys: [putBack("5", true)], want: { shows: "5", sent: [[5, false]], done: 0 } },
];

describe("the score pad's box, put back as the figure was typed", () => {
  it.each(padRows)("$says", ({ held, keys, want }) => {
    expect(onThePad(held, ...keys)).toEqual(want);
  });

  it("CONTROL: an ordinary keystroke is sent exactly once, and never moves the card on", () => {
    for (const held of [null, 1, 2, 6, 10]) {
      for (let figure = 1; figure <= 9; figure += 1) {
        if (figure === held) continue;
        expect(onThePad(held, typed(String(figure))), `${figure} over ${held ?? "nothing"}`).toEqual({ shows: String(figure), sent: [[figure, false]], done: 0 });
      }
    }
    expect(onThePad(null, typed("1"), typed("0")), "10").toEqual({ shows: "10", sent: [[1, false], [10, false]], done: 0 });
    expect(onThePad(6, typed("Backspace")), "a deletion still clears, once").toEqual({ shows: "", sent: [[null, false]], done: 0 });
  });
});

describe("Score entry's match card, a save still out as the next hole is typed", () => {
  const n = null;
  const match: EntryMatch = {
    id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: "Ben Zz", aHandicap: 0, bHandicap: 0, groupName: "", round: 1, label: "Match 1",
    holes: [n, n, n, n], status: "pending", aStrokes: [n, n, n, n], bStrokes: [n, n, n, n],
  };
  const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(10)));
  const openCard = async () => {
    phone.show(<ScoreEntryClient pars={[4, 4, 4, 4]} strokeIndex={[1, 2, 3, 4]} matches={[match]} format="Match Play" netMode isStaff scoreInput="gross-cards" />);
    await settle();
  };
  const boxOf = (name: string, hole: number) => phone.find(`${name}'s box on hole ${hole}`, (b) => b.nodeName === "INPUT" && b.getAttribute("aria-label") === `${name}, hole ${hole}, par 4`);
  const nowhere = { focus: () => {}, select: () => {} };
  const type = async (name: string, hole: number, key: Key) => {
    openBox(boxOf(name, hole));
    tell(boxOf(name, hole), key, true, nowhere);
    await settle();
  };
  const shows = (name: string, hole: number) => boxOf(name, hole).props.value;
  const sent = () => club.asked.map((a) => [a.side, a.sent]);
  const answer = async (which: number) => {
    club.asked[which].answer();
    await settle();
  };

  it("the figure put back on hole 2 is on the card and goes to the club with the next save", async () => {
    await openCard();
    await type("Ann Zz", 1, typed("5"));
    expect(sent(), "CONTROL: hole 1 went, and its answer is still out").toEqual([["A", [5, n, n, n]]]);
    await type("Ann Zz", 2, putBack("5"));
    expect(shows("Ann Zz", 2), "the box went back to blank and the 5 is nowhere").toBe("5");
    await answer(0);
    expect(sent()).toEqual([["A", [5, n, n, n]], ["A", [5, 5, n, n]]]);
    await answer(1);
    expect([shows("Ann Zz", 1), shows("Ann Zz", 2)]).toEqual(["5", "5"]);
    expect(club.asked, "nothing is sent a second time").toHaveLength(2);
  });

  it("the same where the answer is taken in first and the page hears of the figure after it, on the other side's card too", async () => {
    await openCard();
    for (const [name, side, at] of [["Ann Zz", "A", 0], ["Ben Zz", "B", 2]] as const) {
      await type(name, 1, typed("4"));
      await answer(at);
      await type(name, 2, putBack("5"));
      expect(shows(name, 2), `${name}: the 5 is nowhere`).toBe("5");
      expect(sent().slice(at), `${name}'s saves`).toEqual([[side, [4, n, n, n]], [side, [4, 5, n, n]]]);
      await answer(at + 1);
    }
    expect(club.asked).toHaveLength(4);
  });

  it("CONTROL: typed the ordinary way, each score is sent once and no more", async () => {
    await openCard();
    await type("Ann Zz", 1, typed("5"));
    await type("Ann Zz", 2, typed("5"));
    await answer(0);
    await answer(1);
    expect(sent()).toEqual([["A", [5, n, n, n]], ["A", [5, 5, n, n]]]);
    expect([shows("Ann Zz", 1), shows("Ann Zz", 2), shows("Ann Zz", 3)]).toEqual(["5", "5", ""]);
  });
});
