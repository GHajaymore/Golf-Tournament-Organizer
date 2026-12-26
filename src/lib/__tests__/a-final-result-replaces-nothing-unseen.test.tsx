import { Component, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MatchKeeper } from "@/components/MatchKeeper";
import { tapConflictWords, writeWhatChanged } from "@/lib/domain/card-write";
import { marginToHoles } from "@/lib/domain/match";
import { NO_SIGNAL_PRESS_AGAIN } from "@/lib/domain/pending-card";
import { NO_NINES, resultOnlyColumn, workedFromCardsColumn } from "@/lib/domain/result-only";
import { refusedOver, resultOver, resultOverWords, seenAtThePress } from "@/lib/domain/result-over-holes";
import type { HoleResult } from "@/lib/domain/types";
import { act, pressable } from "./pressable";

/**
 * A FINAL RESULT, AND THE HOLES ANOTHER PHONE HAS TAPPED (H9 F6 and F7, 13 Dec 2026).
 *
 * Two phones hold one match. "Save result" replaces the match whole, and it wiped four holes tapped on the other phone
 * with nobody asked; with no signal it put the app's error page over the winner and the margin. The club here keeps one
 * match by the functions the server asks (`writeWhatChanged`, `resultOver`), and the phone is the card a person presses.
 */
const drawn = vi.hoisted(() => ({ now: null as unknown }));
type Drawn = { holes: HoleResult[]; onPick: (hole: number, v: HoleResult) => void };
vi.mock("@/components/HoleResultCard", () => ({ HoleResultCard: (p: unknown) => ((drawn.now = p), null) }));

const n = null;
const BLANK: HoleResult[] = [n, n, n, n, n, n];
let club: { holes: HoleResult[]; resultOnly: string; signal: boolean; slow: number; saves: HoleResult[][]; results: number };
let phone: Awaited<ReturnType<typeof pressable>>;
let failed: unknown = null;
let asked: string[] = [];
let answer = true;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const later = (ms: number) => new Promise((r) => setTimeout(r, ms));
const save = async (_id: string, holes: HoleResult[], read: HoleResult[]) => {
  if (!club.signal) throw new TypeError("Failed to fetch");
  if (club.slow) await later(club.slow);
  club.saves.push([...holes]);
  const v = writeWhatChanged<HoleResult>({ read, sent: holes, stored: club.holes });
  if (v.ok) club.holes = v.card;
  return v.ok ? { ok: true, holes: club.holes } : { ok: false, error: tapConflictWords(v.conflicts), holes: club.holes };
};
const result = async (_id: string, winner: "A" | "B" | "H", margin: string, _nines: unknown, startedFrom: HoleResult[][], _seen?: unknown, _madeIn?: unknown, _concession?: unknown, unpressed?: unknown) => {
  if (!club.signal) throw new TypeError("Failed to fetch");
  const holes = marginToHoles(winner, margin, 6);
  const writing = { holes, resultOnly: resultOnlyColumn(holes, NO_NINES) };
  const over = resultOver({ row: { holes: JSON.stringify(club.holes), resultOnly: club.resultOnly }, total: 6, writing, startedFrom, pressed: unpressed !== true });
  if (over === "already") return { ok: true };
  if (over !== "write") return refusedOver(over);
  club.holes = [...holes];
  club.resultOnly = writing.resultOnly;
  club.results += 1;
  return { ok: true };
};
class Boundary extends Component<{ children: ReactNode }, { bad: boolean }> {
  state = { bad: false };
  static getDerivedStateFromError() {
    return { bad: true };
  }
  componentDidCatch(e: unknown) {
    failed = e;
  }
  render() {
    return this.state.bad ? <p>THE ERROR PAGE</p> : this.props.children;
  }
}
const screen = (holes: HoleResult[] = BLANK): ReactElement => (
  <Boundary>
    <MatchKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null}
      match={{ id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: "Ben Zz", aPlayers: [], bPlayers: [], aTeam: "Oaks", bTeam: "Pines", aHandicap: 0, bHandicap: 0, holes }}
      holes={6} pars={[4, 4, 4, 4, 4, 4]} stageId="s1" saveHoles={save} saveResult={result}
    />
  </Boundary>
);
const choose = (name: string, nth: number) => phone.fire(phone.box.all().filter((x) => x.nodeName === "INPUT" && x.props.name === name)[nth], "onChange");
const tap = (hole: number, v: HoleResult) => act(() => (drawn.now as Drawn).onPick(hole - 1, v));
/** Final result, Halved: the one result that needs no margin typed. */
const halved = async () => {
  choose("playmode", 1);
  await wait(10);
  choose("playwinner", 1);
  await wait(10);
};
const pressSave = async () => {
  phone.press(phone.button("Save result"));
  await wait(50);
};

beforeEach(async () => {
  vi.useFakeTimers();
  failed = null;
  asked = [];
  answer = true;
  club = { holes: [...BLANK], resultOnly: "", signal: true, slow: 0, saves: [], results: 0 };
  phone = await pressable(<i />);
  (window as unknown as { confirm: unknown }).confirm = (words: string) => (asked.push(words), answer);
  phone.show(screen());
  await wait(10);
});
afterEach(() => {
  phone.close();
  vi.useRealTimers();
});

describe("Save result, over holes another phone tapped", () => {
  const OTHERS: HoleResult[] = ["A", "B", "A", "H", n, n];

  it("the person is asked, told how many and how the match stood; No leaves them, and they come onto this card", async () => {
    club.holes = [...OTHERS];
    answer = false;
    await halved();
    await pressSave();
    expect(asked).toEqual(["4 holes of this match have been entered somewhere else since you opened it: Oaks 1 up with 2 to play. Replace them with Halved?"]);
    expect(club.holes).toEqual(OTHERS);
    expect(phone.text()).toContain("Not saved. The 4 holes entered somewhere else are on the card.");
    choose("playmode", 0);
    await wait(10);
    expect((drawn.now as Drawn).holes).toEqual(OTHERS);
  });
  it("Yes replaces them", async () => {
    club.holes = [...OTHERS];
    await halved();
    await pressSave();
    expect(asked.length).toBe(1);
    expect(club.holes).toEqual(marginToHoles("H", "", 6));
    expect(phone.text()).toContain("Result saved");
  });
  it("a result entered somewhere else is asked about as a result, never as holes", async () => {
    club.holes = marginToHoles("B", "2&1", 6);
    club.resultOnly = resultOnlyColumn(club.holes, NO_NINES);
    answer = false;
    await halved();
    await pressSave();
    expect(asked).toEqual(["This match has been entered somewhere else since you opened it: Pines 2&1. Replace that with Halved?"]);
    expect(club.holes).toEqual(marginToHoles("B", "2&1", 6));
    expect(phone.text()).toContain("The club has Pines 2&1, entered somewhere else.");
  });
  it("a hole this phone tapped a moment before, still on its way, is its own: asked once, as before, and nothing follows the result", async () => {
    club.slow = 1_500;
    tap(1, "A");
    await wait(700); // out, not answered
    tap(2, "B"); // and one more not sent at all
    await wait(10);
    await halved();
    phone.press(phone.button("Save result"));
    await wait(30_000);
    expect(asked).toEqual(["This replaces the 2 holes already entered with the result. Save it?"]);
    expect(club.holes).toEqual(marginToHoles("H", "", 6));
    expect(phone.kept.size).toBe(0);
  });
  it("CONTROL: over a match nobody has begun there is no question", async () => {
    await halved();
    await pressSave();
    expect([asked, club.results]).toEqual([[], 1]);
  });
});

describe("Save result with no signal", () => {
  it("says it was not saved beside the press, keeps what was typed, and the next press saves it", async () => {
    await halved();
    club.signal = false;
    await pressSave();
    expect(String(failed)).toBe("null");
    expect(phone.text()).toContain(NO_SIGNAL_PRESS_AGAIN);
    expect(phone.text()).not.toContain("Result saved");
    club.signal = true;
    await pressSave();
    expect(phone.text()).toContain("Result saved");
    expect(club.holes).toEqual(marginToHoles("H", "", 6));
  });
  it("leaves the holes tapped before it to go as they would have", async () => {
    club.signal = false;
    tap(1, "A");
    await wait(1_000);
    await halved();
    await pressSave();
    club.signal = true;
    await wait(60_000);
    expect(club.holes).toEqual(["A", n, n, n, n, n]);
  });
});

describe("what a result may write over", () => {
  const written = (w: "A" | "B" | "H", m: string) => {
    const holes = marginToHoles(w, m, 6);
    return { holes, resultOnly: resultOnlyColumn(holes, NO_NINES) };
  };
  const over = (stored: HoleResult[], startedFrom: unknown, resultOnly = "", writing = written("A", "2&1")) =>
    resultOver({ row: { holes: JSON.stringify(stored), resultOnly }, total: 6, writing, startedFrom, pressed: true });

  it("a match it had seen, or an empty one", () => {
    expect(over(["A", n, n, n, n, n], [["A", n, n, n, n, n]])).toBe("write");
    expect(over(BLANK, [["A", n, n, n, n, n]])).toBe("write");
    expect(over(["A", n, n, n, n, n], [BLANK, ["A"]])).toBe("write");
  });
  it("never one it had not, nor one it says it read as anything but a match", () => {
    for (const from of [[BLANK], [], null, "A", [["A", "B", n, n, n, n]], [{}]]) {
      expect(over(["A", n, n, n, n, n], from)).toEqual({ holes: ["A", n, n, n, n, n], result: false });
    }
  });
  it("the same result again is already there, so the other side's signature stands", () => {
    const same = written("A", "2&1");
    expect(over(same.holes, [BLANK], same.resultOnly)).toBe("already");
  });
  it("the same result over a concession this save takes off is written; where another has been put there since, it is asked", () => {
    const same = written("A", "2&1");
    const row = { holes: JSON.stringify(same.holes), resultOnly: same.resultOnly };
    const again = (startedFrom: unknown) => resultOver({ row, total: 6, writing: same, startedFrom, undoesConcession: true, pressed: true });
    expect(again([same.holes])).toBe("write");
    expect(again([BLANK])).toEqual({ holes: same.holes, result: true });
  });
  // Three up after three of six, and the 4th halved: three up with two to play, 3&2 (Rule 3.2a(3)). Nobody typed it: the two
  // stroke cards made it, so what the person has not seen is four holes, and not "a result entered somewhere else".
  it("over a match its stroke cards finished, the person is asked about its holes, never about a Final result", () => {
    const threeAndTwo: HoleResult[] = ["A", "A", "A", "H", n, n];
    expect(over(threeAndTwo, [BLANK], workedFromCardsColumn(threeAndTwo))).toEqual({ holes: threeAndTwo, result: false });
    // CONTROL: the same holes under a Final result's mark are a result.
    expect(over(threeAndTwo, [BLANK], resultOnlyColumn(threeAndTwo, NO_NINES))).toEqual({ holes: threeAndTwo, result: true });
  });
  it("a page from before this, which says nothing, is taken as it was", () => {
    expect(over(["A", n, n, n, n, n], undefined)).toBe("write");
  });
  it("the match the person saw: their own tap that landed since is theirs, another's is not", () => {
    const pressed = { cells: ["A", "B", n] as HoleResult[], base: ["A", n, n] as HoleResult[] };
    expect(seenAtThePress(pressed, ["A", "B", n])).toEqual(["A", "B", n]);
    expect(seenAtThePress(pressed, ["A", "B", "H"])).toEqual(["A", "B", n]);
  });
  // The club holds nothing: there is nothing to replace, and nothing on the card to look at (Golf's ruling d3, 25 Dec 2026).
  it("no hole at all is said as no score, never as 0 holes", () => {
    expect(resultOverWords({ holes: [n, n, n], result: false }, "Not started", "zz-Ann won 2&1")).toEqual({
      ask: "The club has no score for this match now. Save zz-Ann won 2&1?",
      kept: "Not saved. The club has no score for this match. Press Save result to enter it.",
    });
  });
  it("CONTROL: a match conceded before a hole was played is a result, and is asked about as one", () => {
    expect(resultOverWords({ holes: [n, n, n], result: true, conceded: true }, "zz-Bea conceded", "zz-Ann won 2&1").ask).toBe(
      "This match has been entered somewhere else since you opened it: zz-Bea conceded. Replace that with zz-Ann won 2&1?",
    );
  });
  it("one hole is said as one", () => {
    const words = resultOverWords({ holes: ["A", n, n], result: false }, "Oaks 1 up with 2 to play", "Halved");
    expect(words.ask).toBe("1 hole of this match has been entered somewhere else since you opened it: Oaks 1 up with 2 to play. Replace it with Halved?");
  });
});
