import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MatchKeeper } from "@/components/MatchKeeper";
import { tapConflictWords, writeWhatChanged } from "@/lib/domain/card-write";
import { resultOver, refusedOver } from "@/lib/domain/result-over-holes";
import { MATCH_CHANGED_ELSEWHERE, pendingKey, RECOVERED_MATCH_SUPERSEDED } from "@/lib/domain/pending-card";
import { marginToHoles } from "@/lib/domain/match";
import { NO_NINES, readResultOnly, resultOnlyColumn, type ResultOnly } from "@/lib/domain/result-only";
import type { HoleResult } from "@/lib/domain/types";
import { act, pressable } from "./pressable";

/**
 * THE CARD A MATCH IS TAPPED ON, WITH ANOTHER PHONE TAPPING THE SAME MATCH (C2, 12 Dec 2026).
 *
 * The real card, its queue and the phone's own store, against a club that writes as the server does (`writeWhatChanged`;
 * `two-phones-one-match.audit.test.ts` proves the server's own doors). By hand: holes each phone gave a result both stand,
 * and the other phone's appear here; a hole given two results is asked about (Rule 3.2d: the two sides agree it).
 */
const drawn = vi.hoisted(() => ({ now: null as unknown }));
type Drawn = { holes: HoleResult[]; onPick: (hole: number, v: HoleResult) => void; sync: string[] };
vi.mock("@/components/HoleResultCard", () => ({ HoleResultCard: (p: unknown) => ((drawn.now = p), null) }));

const n = null;
/** `mark`: what the club keeps beside a match entered as a result (`Match.resultOnly`). */
let club: { holes: HoleResult[]; mark: string; signal: boolean; answers: boolean; saves: number };
let phone: Awaited<ReturnType<typeof pressable>>;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const shown = () => (drawn.now as Drawn).holes;
const tap = async (hole: number, v: HoleResult, settle = 1_000) => {
  act(() => (drawn.now as Drawn).onPick(hole - 1, v));
  await wait(settle);
};

const save = async (_id: string, holes: HoleResult[], read: HoleResult[]) => {
  if (!club.signal) throw new TypeError("Failed to fetch");
  club.saves += 1;
  const verdict = writeWhatChanged<HoleResult>({ read, sent: holes, stored: club.holes });
  if (verdict.ok) club.holes = verdict.card;
  if (!club.answers) throw new TypeError("Failed to fetch");
  return verdict.ok ? { ok: true, holes: club.holes } : { ok: false, error: tapConflictWords(verdict.conflicts), holes: club.holes };
};
type SaveHoles = (id: string, holes: HoleResult[], read: HoleResult[]) => Promise<{ ok: boolean; error?: string; holes?: HoleResult[]; replaced?: HoleResult[] }>;
const screen = (saveHoles: SaveHoles = save): ReactElement => (
  <MatchKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null}
    match={{ id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: "Ben Zz", aPlayers: [], bPlayers: [], aTeam: "Oaks", bTeam: "Pines", aHandicap: 0, bHandicap: 0, holes: club.holes }}
    holes={6} pars={[4, 4, 4, 4, 4, 4]} stageId="s1" saveHoles={saveHoles} saveResult={async () => ({ ok: true })}
  />
);
/** The page drawn afresh, with whatever the club holds now and whatever this phone kept. */
const open = async () => {
  phone.show(<i />);
  phone.show(screen());
  await wait(10);
};

beforeEach(async () => {
  vi.useFakeTimers();
  club = { holes: [n, n, n, n, n, n], mark: "", signal: true, answers: true, saves: 0 };
  phone = await pressable(<i />);
  await open();
});
afterEach(() => {
  phone.close();
  vi.useRealTimers();
});

describe("two phones on one tapped match", () => {
  it("the other phone's holes stand under this one's tap, and come onto this screen", async () => {
    await tap(1, "A");
    club.holes = ["A", "B", "H", n, n, n]; // the other phone, since
    await tap(4, "A");
    expect(club.holes).toEqual(["A", "B", "H", "A", n, n]);
    expect(shown()).toEqual(["A", "B", "H", "A", n, n]);
    club.holes = ["A", "A", "H", "A", n, n]; // and the other phone puts its own 2nd right
    await tap(5, "H");
    expect(club.holes).toEqual(["A", "A", "H", "A", "H", n]);
    expect(phone.text(), "a hole only the other phone changed was asked about").not.toContain("different result");
    expect(phone.kept.size, "a landed save left its copy on the phone").toBe(0);
  });

  it("one hole, two results: nothing is written, both are named, and either answer goes on to the next hole", async () => {
    for (const [answer, second] of [["Keep mine", "A"], ["Use theirs", "B"]] as const) {
      club.holes = [n, n, n, n, n, n];
      await open();
      club.holes = [n, "B", "H", n, n, n];
      await tap(2, "A");
      expect(club.holes).toEqual([n, "B", "H", n, n, n]);
      expect(phone.text()).toContain("Somebody else has a different result");
      expect(phone.text()).toContain("Oaks won");
      expect(phone.text()).toContain("Pines won");
      phone.press(phone.button(answer));
      await wait(1_000);
      expect(phone.text()).not.toContain("Somebody else has a different result");
      await tap(4, "H");
      expect(club.holes).toEqual([n, second, "H", "H", n, n]);
      expect(shown()).toEqual([n, second, "H", "H", n, n]);
    }
  });

  /*
   * THE OTHER PHONE CHANGES THIS PHONE'S HOLE, THEN PUTS IT BACK (19 Dec 2026). By hand: the 1st is A again because the other phone
   * said so, after this one had shown its B. Nobody here has tapped it since, so nothing sent from here may change it.
   */
  it.each([["Keep mine", "H"], ["Use theirs", "B"]] as const)("a hole the other phone changed and put back is not touched when another hole is asked about: %s", async (answer, third) => {
    await tap(1, "A");
    club.holes = ["B", n, n, n, n, n]; // the other phone
    await tap(2, "A");
    expect([club.holes, shown()], "CONTROL: its B is on this screen").toEqual([["B", "A", n, n, n, n], ["B", "A", n, n, n, n]]);
    club.holes = ["A", "A", "B", n, n, n]; // put back, and the 3rd
    await tap(3, "H");
    expect(phone.text(), "CONTROL: asked about the 3rd").toContain("Somebody else has a different result");
    phone.press(phone.button(answer));
    await wait(1_000);
    expect(club.holes).toEqual(["A", "A", third, n, n, n]);
    expect(shown()).toEqual(["A", "A", third, n, n, n]);
  });

  it("and tapped here over the B just as the other phone puts it back: the person is asked, and it is not written over", async () => {
    await tap(1, "A");
    club.holes = ["B", n, n, n, n, n]; // the other phone
    await tap(2, "A");
    club.holes = ["A", "A", n, n, n, n]; // put back, and not on this screen yet
    await tap(1, "H");
    expect(club.holes, "their hole was written over with nobody asked").toEqual(["A", "A", n, n, n, n]);
    expect(phone.text()).toContain("Somebody else has a different result");
    phone.press(phone.button("Keep mine"));
    await wait(1_000);
    expect(club.holes).toEqual(["H", "A", n, n, n, n]);
  });

  it("this phone's own correction, tapped while its last save was out, is not a conflict with itself", async () => {
    await tap(1, "A", 0);
    await wait(600);
    await tap(1, "B", 0);
    await wait(2_000);
    expect(club.holes[0]).toBe("B");
    expect(phone.text()).not.toContain("different result");
  });

  it("two taps before the screen is drawn again: both are kept", async () => {
    act(() => {
      (drawn.now as Drawn).onPick(0, "A");
      (drawn.now as Drawn).onPick(1, "B");
    });
    await wait(1_000);
    expect(club.holes).toEqual(["A", "B", n, n, n, n]);
  });
});

describe("holes tapped with no signal, the page opened again", () => {
  it("they go in beside what the other phone has tapped since, on other holes", async () => {
    club.signal = false;
    await tap(1, "A");
    await tap(2, "H");
    club.holes = [n, n, "B", n, n, n];
    club.signal = true;
    await open();
    await wait(1_000);
    expect(club.holes).toEqual(["A", "H", "B", n, n, n]);
    expect(shown()).toEqual(["A", "H", "B", n, n, n]);
  });

  it("and the same hole tapped elsewhere with another result is asked about, the rest kept", async () => {
    club.signal = false;
    await tap(1, "A");
    await tap(2, "H");
    club.holes = ["B", n, n, n, n, n];
    club.signal = true;
    await open();
    await wait(1_000);
    expect(club.holes).toEqual(["B", n, n, n, n, n]);
    phone.press(phone.button("Use theirs"));
    await wait(1_000);
    expect(club.holes).toEqual(["B", "H", n, n, n, n]);
  });

  it("a save that landed and whose answer was lost is forgotten, never sent over what the committee has put right since", async () => {
    club.answers = false;
    await tap(1, "A");
    expect(club.holes[0], "CONTROL: it landed").toBe("A");
    expect(phone.kept.size, "CONTROL: its copy is on the phone").toBe(1);
    club = { ...club, holes: ["A", "A", "A", "A", "A", n], answers: true, saves: 0 };
    await open();
    await wait(40_000);
    expect([club.saves, phone.kept.size]).toEqual([0, 0]);
    expect(shown()).toEqual(["A", "A", "A", "A", "A", n]);
  });

  it("a copy kept by an older version of the page is taken up as it was: sent where it only adds, else the club's stands and it is said", async () => {
    const key = pendingKey("s1", "match-a:m1");
    phone.kept.set(key, '["A","B"]');
    club.holes = ["A", n, n, n, n, n];
    await open();
    await wait(1_000);
    expect(club.holes).toEqual(["A", "B", n, n, n, n]);
    phone.kept.set(key, '["B","B","H"]');
    await open();
    await wait(1_000);
    expect(club.holes).toEqual(["A", "B", n, n, n, n]);
    expect(phone.text()).toContain(RECOVERED_MATCH_SUPERSEDED);
  });
});

/**
 * THE SIGNAL COMES BACK, AGAIN AND AGAIN (19 Dec 2026). A phone on a course hears "online" many times in a round. Each time,
 * the card last sent went again, answered or not, and on the second it went over what the other phone had done since.
 */
describe("each time the signal comes back", () => {
  const signalBack = async () => {
    phone.heard("online");
    await wait(10);
  };
  const openWith = async (saveHoles: SaveHoles) => {
    phone.show(<i />);
    phone.show(screen(saveHoles));
    await wait(10);
  };

  it("CONTROL: a hole that never reached the club goes at once", async () => {
    club.signal = false;
    await tap(1, "A");
    expect(club.holes, "CONTROL: it did not reach the club").toEqual([n, n, n, n, n, n]);
    club.signal = true;
    await signalBack();
    expect(club.holes).toEqual(["A", n, n, n, n, n]);
    expect(phone.kept.size, "its copy is still on the phone").toBe(0);
  });

  it("a hole the club refused in words, and would take now, goes at the next one: nothing is tapped", async () => {
    let closed = true;
    let asked = 0;
    await openWith(async (id, holes, read) => {
      asked += 1;
      return closed ? { ok: false, error: "The committee has closed this round, so nothing was saved." } : save(id, holes, read);
    });
    await tap(1, "A");
    expect([asked, club.saves, phone.kept.size], "CONTROL: asked once, refused, and the hole is on the phone").toEqual([1, 0, 1]);
    closed = false; // the committee opens the round again
    await signalBack();
    expect(club.holes).toEqual(["A", n, n, n, n, n]);
    expect([asked, phone.kept.size], "its copy is still on the phone").toEqual([2, 0]);
  });

  it("a hole the club has had, and the other phone has cleared since, stays cleared", async () => {
    await tap(1, "A");
    expect(club.holes, "CONTROL: it reached the club").toEqual(["A", n, n, n, n, n]);
    club.holes = [n, n, n, n, n, n]; // the other phone
    await signalBack();
    await signalBack();
    await wait(1_000);
    expect(club.holes).toEqual([n, n, n, n, n, n]);
    expect(club.saves, "a card the club had answered was sent again").toBe(1);
  });

  it("CONTROL: a hole tapped while a save is out goes once that is answered", async () => {
    let first = true;
    await openWith(async (id, holes, read) => {
      const answer = await save(id, holes, read);
      if (first) {
        first = false;
        await new Promise((r) => setTimeout(r, 3_000));
      }
      return answer;
    });
    await tap(1, "A");
    await tap(2, "B");
    await signalBack();
    expect(club.saves, "CONTROL: the first is still out, and nothing went beside it").toBe(1);
    await wait(3_000);
    expect(club.holes).toEqual(["A", "B", n, n, n, n]);
    expect(shown()).toEqual(["A", "B", n, n, n, n]);
    expect([club.saves, phone.kept.size]).toEqual([2, 0]);
  });

  it("CONTROL: a hole on this card, sent when it comes back, and the other phone changes the match before it comes back twice more: theirs stands", async () => {
    club.signal = false;
    await tap(1, "A");
    club.holes = [n, "B", n, n, n, n]; // the other phone
    club.signal = true;
    await signalBack();
    expect([club.holes, shown()], "CONTROL: both are in").toEqual([["A", "B", n, n, n, n], ["A", "B", n, n, n, n]]);
    const since = [n, "H", "B", n, n, n] as HoleResult[]; // it clears the 1st, puts the 2nd right and taps the 3rd
    club.holes = since;
    await signalBack();
    await signalBack();
    await wait(1_000);
    expect([club.holes, club.saves]).toEqual([since, 1]);
  });

  it("CONTROL: a tap so slow it was given up on reaches the club after it was taken off here: it is taken off there too", async () => {
    let arrives = () => {};
    const onItsWay = new Promise<void>((r) => (arrives = r));
    let first = true;
    await openWith(async (id, holes, read) => {
      if (first) {
        first = false;
        await onItsWay;
      }
      return save(id, holes, read);
    });
    await tap(1, "A");
    await wait(21_000);
    await tap(1, "A");
    expect([club.saves, shown()[0]], "CONTROL: tapped off, and that is answered; the tap has not arrived").toEqual([1, n]);
    arrives();
    await wait(1_000);
    expect(club.saves, "CONTROL: the tap arrived, and the card went again").toBe(3);
    expect(club.holes).toEqual([n, n, n, n, n, n]);
    expect(shown()).toEqual([n, n, n, n, n, n]);
  });
});

/**
 * A FINAL RESULT IS NOT HOLES (QS2). "2&1" over six is stored as it would be written out, halves then two wins, with a mark
 * that says nobody played them so. The card opens blank over it, and the first hole tapped replaces ALL of it.
 */
describe("a match entered as a final result", () => {
  const TWO_AND_ONE = marginToHoles("A", "2&1", 6);
  const hole = () => {
    const radio = phone.box.all().filter((x) => x.nodeName === "INPUT" && x.props.type === "radio" && x.props.name === "playmode")[0];
    act(() => (radio.props.onChange as () => void)());
  };
  type SaveResult = Parameters<typeof MatchKeeper>[0]["saveResult"];
  /** The club takes a result as every door of the server does: over a match the phone says it knew, and no other (`resultOver`). */
  const typedHere: SaveResult = async (_id, winner, margin, given, startedFrom, _seen, _madeIn, _concession, unpressed) => {
    const card = marginToHoles(winner, margin, 6);
    const writing = { holes: card, resultOnly: resultOnlyColumn(card, given ?? NO_NINES) };
    const over = resultOver({ row: { holes: JSON.stringify(club.holes), resultOnly: club.mark }, total: 6, writing, startedFrom, pressed: unpressed !== true });
    if (over !== "already" && over !== "write") return refusedOver(over);
    Object.assign(club, { holes: card, mark: writing.resultOnly });
    return { ok: true };
  };
  const result = (resultOnly: ResultOnly | null, saveHoles: SaveHoles = save, saveResult = typedHere): ReactElement => (
    <MatchKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null}
      match={{ id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: "Ben Zz", aPlayers: [], bPlayers: [], aTeam: "Oaks", bTeam: "Pines", aHandicap: 0, bHandicap: 0, holes: club.holes, resultOnly }}
      holes={6} pars={[4, 4, 4, 4, 4, 4]} stageId="s1" saveHoles={saveHoles}
      saveResult={saveResult}
    />
  );
  const openOn = async (resultOnly: ResultOnly | null, saveHoles: SaveHoles = save, saveResult = typedHere) => {
    phone.show(<i />);
    phone.show(result(resultOnly, saveHoles, saveResult));
    await wait(10);
  };

  it("opened on it, the first tap is the whole card", async () => {
    club.holes = TWO_AND_ONE;
    await openOn(NO_NINES);
    hole();
    expect(shown()).toEqual([n, n, n, n, n, n]);
    await tap(2, "B");
    expect(club.holes).toEqual([n, "B", n, n, n, n]);
    expect(shown()).toEqual([n, "B", n, n, n, n]);
    expect(phone.text()).not.toContain("different result");
  });

  it("a tap over it lost, and the hole then tapped as the result has it: it has read the result, and the club takes it", async () => {
    club.holes = TWO_AND_ONE;
    expect(TWO_AND_ONE[1], "CONTROL: the result is written out with the 2nd halved").toBe("H");
    let isResult = true;
    // The club takes holes over a result from a card that has read that result, and no other (`writeTappedHoles`).
    const overIt: typeof save = async (id, holes, read) => {
      if (club.signal && isResult && club.holes.some((h, i) => h !== read[i])) return { ok: false, error: "A final result is in for this match.", holes: club.holes };
      const answer = await save(id, holes, read);
      isResult = false;
      return answer;
    };
    phone.show(<i />);
    phone.show(result(NO_NINES, overIt));
    await wait(10);
    hole();
    club.signal = false;
    await tap(2, "B");
    expect(club.holes, "CONTROL: it did not reach the club").toEqual(TWO_AND_ONE);
    club.signal = true;
    await tap(2, "H");
    expect(club.holes).toEqual([n, "H", n, n, n, n]);
    expect(phone.text()).not.toContain("different result");
  });

  it("a tap over it lost and taken off, and the club has holes by then: once they are on this card, the lost tap is not named over them", async () => {
    club.holes = TWO_AND_ONE;
    phone.show(<i />);
    phone.show(
      <MatchKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null}
        match={{ id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: "Ben Zz", aPlayers: [], bPlayers: [], aTeam: "Oaks", bTeam: "Pines", aHandicap: 0, bHandicap: 0, holes: TWO_AND_ONE, resultOnly: NO_NINES }}
        holes={6} pars={[4, 4, 4, 4, 4, 4]} stageId="s1" saveHoles={save}
        saveResult={async () => ({ ok: false, error: "Changed.", changed: { holes: club.holes, result: false } })}
      />,
    );
    await wait(10);
    hole();
    club.signal = false;
    await tap(2, "B");
    await tap(2, "B", 0);
    expect(shown(), "CONTROL: tapped off").toEqual([n, n, n, n, n, n]);
    club.holes = [n, n, "B", n, n, n]; // the other phone, over the result
    club.signal = true;
    await wait(40_000);
    expect(shown(), "CONTROL: the other phone's 3rd is on this card").toEqual([n, n, "B", n, n, n]);
    club.holes = [n, "B", "B", n, n, n]; // and it taps the 2nd
    await tap(4, "A");
    expect(club.holes).toEqual([n, "B", "B", "A", n, n]);
  });

  it("a tap over it lost and taken off, the club has holes by then, and the signal comes back twice: every one of them stands", async () => {
    club.holes = TWO_AND_ONE;
    phone.show(<i />);
    phone.show(
      <MatchKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null}
        match={{ id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: "Ben Zz", aPlayers: [], bPlayers: [], aTeam: "Oaks", bTeam: "Pines", aHandicap: 0, bHandicap: 0, holes: TWO_AND_ONE, resultOnly: NO_NINES }}
        holes={6} pars={[4, 4, 4, 4, 4, 4]} stageId="s1" saveHoles={save}
        saveResult={async () => ({ ok: false, error: "Changed.", changed: { holes: club.holes, result: false } })}
      />,
    );
    await wait(10);
    hole();
    club.signal = false;
    await tap(2, "B");
    await tap(2, "B", 0);
    expect(shown(), "CONTROL: tapped off").toEqual([n, n, n, n, n, n]);
    // The other phone, over the result: the 3rd halved, which is what the result had there.
    const theirs = [n, n, "H", n, n, n] as HoleResult[];
    club.holes = theirs;
    club.signal = true;
    phone.heard("online");
    await wait(10);
    expect(shown(), "CONTROL: the club has answered, and the other phone's 3rd is on this card").toEqual(theirs);
    phone.heard("online");
    await wait(1_000);
    expect(club.holes).toEqual(theirs);
    expect(club.saves, "a card the club had answered was sent again").toBe(0);
  });

  it("a hole tapped over it and taken off while the result is going again, and the club has holes by then: every one of them stands", async () => {
    club.holes = TWO_AND_ONE;
    let asked = 0;
    phone.show(<i />);
    phone.show(
      <MatchKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null}
        match={{ id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: "Ben Zz", aPlayers: [], bPlayers: [], aTeam: "Oaks", bTeam: "Pines", aHandicap: 0, bHandicap: 0, holes: TWO_AND_ONE, resultOnly: NO_NINES }}
        holes={6} pars={[4, 4, 4, 4, 4, 4]} stageId="s1" saveHoles={save}
        saveResult={async () => {
          asked += 1;
          await new Promise((r) => setTimeout(r, 3_000)); // a slow signal
          return { ok: false, error: "Changed.", changed: { holes: club.holes, result: false } };
        }}
      />,
    );
    await wait(10);
    hole();
    club.signal = false;
    await tap(2, "B");
    await tap(2, "B", 0);
    // The other phone, over the result: the 3rd halved, which is what the result had there.
    const theirs = [n, n, "H", n, n, n] as HoleResult[];
    expect(TWO_AND_ONE[2], "CONTROL: the result is written out with the 3rd halved").toBe("H");
    club.holes = theirs;
    club.signal = true;
    phone.heard("online");
    await wait(10);
    expect([asked, shown()], "CONTROL: the result is on its way, and nothing is on the card").toEqual([1, [n, n, n, n, n, n]]);
    await tap(5, "B", 100);
    await tap(5, "B", 100);
    expect([asked, shown()], "CONTROL: tapped, taken off, and the answer is not here yet").toEqual([1, [n, n, n, n, n, n]]);
    await wait(5_000);
    expect(shown(), "the other phone's 3rd is on this card").toEqual(theirs);
    expect(club.holes, "a blank card was sent over the other phone's hole").toEqual(theirs);
    expect([club.saves, phone.kept.size], "nothing of this phone's is left to send").toEqual([0, 0]);
  });

  it("typed here over holes already tapped, the next tap starts a card of its own", async () => {
    vi.stubGlobal("confirm", () => true);
    try {
      await openOn(null);
      await tap(1, "B");
      const [, asResult] = phone.box.all().filter((x) => x.nodeName === "INPUT" && x.props.name === "playmode");
      act(() => (asResult.props.onChange as () => void)());
      const margin = phone.box.all().filter((x) => x.nodeName === "INPUT" && x.props.inputMode === "text")[0];
      act(() => (margin.props.onChange as (e: unknown) => void)({ target: { value: "2&1" } }));
      phone.press(phone.button("Save result"));
      await wait(10);
      expect(club.holes).toEqual(TWO_AND_ONE);
      hole();
      await tap(3, "A");
      expect(club.holes).toEqual([n, n, "A", n, n, n]);
      expect(phone.text()).not.toContain("different result");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("holes tapped with no signal before it came in are not added to it, and the phone says so", async () => {
    club.signal = false;
    await openOn(null);
    await tap(6, "B");
    club.holes = TWO_AND_ONE;
    club.signal = true;
    await openOn(NO_NINES);
    await wait(1_000);
    expect(club.holes).toEqual(TWO_AND_ONE);
    expect(phone.text()).toContain(RECOVERED_MATCH_SUPERSEDED);
  });

  /**
   * A HOLE TAPPED OVER IT AND TAKEN OFF AGAIN (19 Dec 2026). The card is blank over a result, so the phone was left with a blank
   * card and sent it as one: the club's 2&1 became a match nobody had played. The club here keeps the mark, by the server's rule.
   */
  it.each([
    ["never reached the club", () => void (club.signal = false)],
    ["reached it, its answer lost", () => void (club.answers = false)],
  ])("a hole tapped over it that %s, and tapped off: the result goes again as the result", async (_how, breaks) => {
    const nines: ResultOnly = { front: null, back: null };
    const mark = resultOnlyColumn(TWO_AND_ONE, nines);
    const held = { mark, sent: [] as unknown[][] };
    club.holes = TWO_AND_ONE;
    phone.show(<i />);
    phone.show(
      <MatchKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null}
        match={{ id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: "Ben Zz", aPlayers: [], bPlayers: [], aTeam: "Oaks", bTeam: "Pines", aHandicap: 0, bHandicap: 0, holes: TWO_AND_ONE, resultOnly: nines }}
        holes={6} pars={[4, 4, 4, 4, 4, 4]} stageId="s1" saveHoles={save}
        saveResult={async (_id, winner, margin, given, startedFrom, _seen, _madeIn, _concession, unpressed) => {
          if (!club.signal) throw new TypeError("Failed to fetch");
          held.sent.push([winner, margin, given]);
          const card = marginToHoles(winner, margin, 6);
          const writing = { holes: card, resultOnly: resultOnlyColumn(card, given ?? NO_NINES) };
          const over = resultOver({ row: { holes: JSON.stringify(club.holes), resultOnly: held.mark }, total: 6, writing, startedFrom, pressed: unpressed !== true });
          if (over !== "already" && over !== "write") return refusedOver(over);
          Object.assign(held, { mark: writing.resultOnly });
          club.holes = card;
          return { ok: true };
        }}
      />,
    );
    await wait(10);
    hole();
    breaks();
    await tap(2, "B");
    expect(club.holes, "CONTROL: what reached the club").toEqual(club.signal ? [n, "B", n, n, n, n] : TWO_AND_ONE);
    await tap(2, "B", 0);
    expect(shown(), "CONTROL: tapped off").toEqual([n, n, n, n, n, n]);
    Object.assign(club, { signal: true, answers: true });
    const taps = club.saves;
    await wait(40_000);
    expect(club.saves, "the blank card was sent as holes").toBe(taps);
    expect(held.sent.at(-1)).toEqual(["A", "2&1", null]);
    expect([club.holes, held.mark]).toEqual([TWO_AND_ONE, mark]);
    expect(phone.kept.size, "nothing is left waiting on the phone").toBe(0);
    expect(shown()).toEqual([n, n, n, n, n, n]);
  });

  /**
   * ANOTHER PHONE HAS PUT HOLES WHERE THE RESULT WAS, AND THIS ONE STILL SHOWS THE RESULT (19 Dec 2026). Its card is blank, and the
   * result it read is written out with every hole given to somebody. So its own blanks read as holes taken off, and wherever the
   * other phone had given a hole what the result had there, the club's was wiped. Nobody taps a blank over a result: by hand, the
   * other phone's holes stand, this one's go in beside them, and only a hole both tapped is asked about.
   */
  describe("that another phone has put holes over since", () => {
    /** The 3rd halved, which is what 2&1 is written out with there. */
    const THEIRS: HoleResult[] = [n, n, "H", n, n, n];
    /** The club as it answers now: the result a phone says it read is gone, so nothing is written and the match as it stands comes back. */
    const now: SaveHoles = async (id, holes, read) => {
      const differs = (card: HoleResult[]) => card.some((h, i) => h !== club.holes[i]);
      if (!club.signal || read.some((h, i) => h !== TWO_AND_ONE[i]) || !differs(read) || !differs(holes)) return save(id, holes, read);
      club.saves += 1;
      return { ok: false, error: MATCH_CHANGED_ELSEWHERE, replaced: [...club.holes] };
    };
    const CLUBS: Array<[string, SaveHoles]> = [["a club that answers as it did before", save], ["the club as it answers now", now]];
    const openOver = async (saveHoles: SaveHoles, saveResult = typedHere) => {
      Object.assign(club, { holes: TWO_AND_ONE, mark: resultOnlyColumn(TWO_AND_ONE, NO_NINES) });
      await openOn(NO_NINES, saveHoles, saveResult);
      hole();
    };

    it.each(CLUBS)("one tap, %s: theirs comes onto this card and both stand, with nothing asked", async (_club, saveHoles) => {
      await openOver(saveHoles);
      club.holes = THEIRS;
      await tap(1, "B");
      await wait(1_000);
      expect(club.holes).toEqual(["B", n, "H", n, n, n]);
      expect(shown()).toEqual(["B", n, "H", n, n, n]);
      expect(phone.text()).not.toContain("different result");
      expect(phone.kept.size, "a landed save left its copy on the phone").toBe(0);
    });

    it("one tap that gives a hole what the result had there: it goes in, and theirs stands", async () => {
      await openOver(now);
      club.holes = THEIRS;
      await tap(4, "A");
      await wait(1_000);
      expect(club.holes).toEqual([n, n, "H", "A", n, n]);
      expect(shown()).toEqual([n, n, "H", "A", n, n]);
    });

    const FINISHED: HoleResult[] = ["H", "H", "A", "A", "A", n]; // 3&1, every hole of it tapped
    const ANSWERS: Array<[string, HoleResult[]]> = [["Keep mine", ["B", "H", "A", "A", "A", n]], ["Use theirs", FINISHED]];
    it.each(CLUBS.flatMap(([name, saveHoles]) => ANSWERS.map(([answer, after]) => [answer, name, saveHoles, after] as const)))(
      "a hole both tapped in a match they finished, %s, %s: only that hole is in question, and the match stays finished",
      async (answer, _club, saveHoles, after) => {
        await openOver(saveHoles);
        club.holes = FINISHED;
        await tap(1, "B");
        expect(club.holes, "CONTROL: nothing is written while it is asked").toEqual(FINISHED);
        expect(phone.text()).toContain("Somebody else has a different result");
        phone.press(phone.button(answer));
        await wait(1_000);
        expect(club.holes).toEqual(after);
        expect(shown()).toEqual(after);
        expect(phone.text()).not.toContain("Somebody else has a different result");
      },
    );

    it.each([
      ["nothing tapped here", false, THEIRS],
      ["a hole tapped here and not sent", true, ["B", n, "H", n, n, n] as HoleResult[]],
    ])("Save result, then Cancel, %s: theirs stands", async (_what, tappedHere, after) => {
      const asked: string[] = [];
      const was = window.confirm;
      // The first question is whether the result replaces the hole tapped here; the last is whether it replaces theirs.
      window.confirm = (words?: string) => (asked.push(String(words)), tappedHere && asked.length === 1);
      try {
        await openOver(save, async () => refusedOver({ holes: club.holes, result: false }));
        club.holes = THEIRS;
        if (tappedHere) {
          club.signal = false;
          await tap(1, "B");
          club.signal = true;
        }
        const [, asResult] = phone.box.all().filter((x) => x.nodeName === "INPUT" && x.props.name === "playmode");
        act(() => (asResult.props.onChange as () => void)());
        phone.press(phone.button("Save result"));
        // Cancel, and the card is drawn again at once, as a browser draws it. React draws nothing until a wait is over, so in one
        // wait the hole's 0.6 seconds ran out on a card still drawn as sending the result, which lets no hole go.
        await wait(10);
        expect(asked.at(-1), "CONTROL: asked about theirs").toContain("entered somewhere else");
        const waiting = phone.kept.get(pendingKey("s1", "match-a:m1"));
        expect(waiting ? JSON.parse(waiting) : null, "what waits on the phone, and the match it says it read").toEqual(tappedHere ? { strokes: after, read: THEIRS, over: false } : null);
        await wait(2_000);
        expect(club.holes).toEqual(after);
        hole();
        expect(shown()).toEqual(after);
      } finally {
        window.confirm = was;
      }
    });

    it.each(CLUBS)("tapped with no signal, and the page opened again, %s: theirs stands beside the tap", async (_club, saveHoles) => {
      for (const [at, v, after] of [[1, "B", ["B", n, "H", n, n, n]], [4, "A", [n, n, "H", "A", n, n]]] as Array<[number, HoleResult, HoleResult[]]>) {
        await openOver(saveHoles);
        club.signal = false;
        await tap(at, v);
        expect(phone.kept.size, "CONTROL: its copy is on the phone").toBe(1);
        club.holes = THEIRS;
        club.signal = true;
        await openOn(null, saveHoles);
        await wait(1_000);
        expect([club.holes, shown()], `hole ${at}`).toEqual([after, after]);
        expect(phone.text()).not.toContain("different result");
      }
    });

    it("a copy an older page kept over the result, which does not say so: the same, and one with every hole taken off again writes nothing", async () => {
      for (const [strokes, after, said] of [
        [["B", n, n, n, n, n], ["B", n, "H", n, n, n], false],
        [[n, n, n, "A", n, n], [n, n, "H", "A", n, n], false],
        [[n, n, n, n, n, n], THEIRS, true],
      ] as Array<[HoleResult[], HoleResult[], boolean]>) {
        club.holes = THEIRS;
        phone.kept.set(pendingKey("s1", "match-a:m1"), JSON.stringify({ strokes, read: TWO_AND_ONE }));
        await openOn(null);
        await wait(1_000);
        expect([club.holes, shown()], JSON.stringify(strokes)).toEqual([after, after]);
        expect(phone.text().includes(RECOVERED_MATCH_SUPERSEDED), JSON.stringify(strokes)).toBe(said);
      }
    });

    it("CONTROL: a match played out to the very holes a result is written with is a card: a hole put right on it is kept, and nothing is asked", async () => {
      club.holes = TWO_AND_ONE;
      await openOn(null);
      club.signal = false;
      await tap(5, "H");
      club.holes = ["H", "H", "H", "A", "A", "B"]; // the other phone taps the 6th
      club.signal = true;
      await openOn(null);
      await wait(1_000);
      expect(club.holes).toEqual(["H", "H", "H", "A", "H", "B"]);
      expect(phone.text()).not.toContain("different result");
    });

    it.each(CLUBS)("the signal comes back, and back again after they change a hole, %s: every hole of theirs stands", async (_club, saveHoles) => {
      await openOver(saveHoles);
      club.signal = false;
      await tap(1, "B");
      club.holes = THEIRS;
      club.signal = true;
      phone.heard("online");
      await wait(1_000);
      expect(club.holes).toEqual(["B", n, "H", n, n, n]);
      const since: HoleResult[] = ["B", n, "A", "H", n, n];
      club.holes = since;
      const saves = club.saves;
      for (let i = 0; i < 2; i += 1) {
        phone.heard("online");
        await wait(1_000);
      }
      expect([club.holes, club.saves], "something nobody tapped was sent").toEqual([since, saves]);
    });

    /** The server's whole rule: while a result stands, holes go over it from a card that has read it, and no other (`writeTappedHoles`). */
    const server: SaveHoles = async (id, holes, read) => {
      const stands = readResultOnly({ holes: club.holes, resultOnly: club.mark }) !== null;
      if (club.signal && stands && club.holes.some((h, i) => h !== read[i])) return { ok: false, error: "This match was entered as a final result." };
      return now(id, holes, read);
    };
    /** The first save lands, and its answer takes three seconds. */
    const slowToAnswer = (asks: SaveHoles = save): SaveHoles => {
      let first = true;
      return async (id, holes, read) => {
        const answer = await asks(id, holes, read);
        if (first) {
          first = false;
          await new Promise((r) => setTimeout(r, 3_000));
        }
        return answer;
      };
    };

    it("a hole tapped, and taken off while it is on its way: the result goes again as the result, nothing is asked, and the holes tapped after it go in", async () => {
      await openOver(slowToAnswer(server));
      await tap(1, "B");
      expect(club.holes, "CONTROL: it has landed").toEqual(["B", n, n, n, n, n]);
      await tap(1, "B");
      expect(shown(), "CONTROL: tapped off").toEqual([n, n, n, n, n, n]);
      await wait(5_000);
      expect(phone.text()).not.toContain("different result");
      expect([club.holes, shown()]).toEqual([TWO_AND_ONE, [n, n, n, n, n, n]]);
      // The next hole has read the result, so it replaces it whole; and one tapped with no signal follows it.
      await tap(2, "A");
      expect(phone.text()).not.toContain("entered as a final result");
      expect([club.holes, shown()]).toEqual([[n, "A", n, n, n, n], [n, "A", n, n, n, n]]);
      club.signal = false;
      await tap(4, "B");
      expect(club.holes, "CONTROL: it did not reach the club").toEqual([n, "A", n, n, n, n]);
      club.signal = true;
      phone.heard("online");
      await wait(1_000);
      expect([club.holes, shown()]).toEqual([[n, "A", n, "B", n, n], [n, "A", n, "B", n, n]]);
      expect(phone.kept.size, "nothing is left waiting on the phone").toBe(0);
    });

    it("the result back, and the other phone gives that hole what was taken off here: it is theirs, and stands until the person answers", async () => {
      await openOver(slowToAnswer(server));
      await tap(1, "B");
      await tap(1, "B");
      await wait(5_000);
      expect(club.holes, "CONTROL: the result is back").toEqual(TWO_AND_ONE);
      club.holes = ["B", n, n, n, n, n]; // the other phone
      await tap(1, "A");
      expect(phone.text(), "CONTROL: asked").toContain("Somebody else has a different result");
      await tap(4, "A"); // and not answered yet
      expect(club.holes, "their hole was written over with nobody asked").toEqual(["B", n, n, n, n, n]);
      phone.press(phone.button("Keep mine"));
      await wait(1_000);
      expect(club.holes).toEqual(["A", n, n, "A", n, n]);
    });

    /**
     * THE RESULT GOES BACK AND ITS ANSWER IS LOST, AND A HOLE IS TAPPED BEFORE IT GOES AGAIN (19 Dec 2026). By hand: the 1st was taken
     * off and the 2nd tapped, over the result. So the club holds the 2nd and no other hole, whichever of the two it held by then.
     */
    const lostOnce = (lands: boolean): SaveResult => {
      let first = true;
      return async (...args) => {
        if (!first) return typedHere(...args);
        first = false;
        if (lands) await typedHere(...args);
        throw new TypeError("Failed to fetch");
      };
    };
    it.each([["landed", true], ["never reached the club", false]])("a hole taken off while it is on its way, and the result going back %s, its answer lost: the next hole goes in", async (_how, lands) => {
      await openOver(slowToAnswer(server), lostOnce(lands));
      await tap(1, "B");
      await tap(1, "B");
      await wait(2_000);
      expect([club.holes, shown()], "CONTROL: what the club holds, and nothing on the card").toEqual([lands ? TWO_AND_ONE : ["B", n, n, n, n, n], [n, n, n, n, n, n]]);
      await tap(2, "A");
      await wait(1_000);
      expect(phone.text()).not.toContain("entered as a final result");
      expect([club.holes, shown()]).toEqual([[n, "A", n, n, n, n], [n, "A", n, n, n, n]]);
      await tap(4, "B");
      expect([club.holes, shown()]).toEqual([[n, "A", n, "B", n, n], [n, "A", n, "B", n, n]]);
      expect(phone.text()).not.toContain("different result");
      expect(phone.kept.size, "nothing is left waiting on the phone").toBe(0);
    });

    it("the other phone puts holes on while the result is going back, and one is tapped here as the result had it: it goes in, and theirs stand", async () => {
      await openOver(slowToAnswer(server), async (...args) => {
        await new Promise((r) => setTimeout(r, 3_000));
        return typedHere(...args);
      });
      await tap(1, "B");
      await tap(1, "B");
      club.holes = ["B", "H", "H", n, n, n]; // the other phone, the 2nd and 3rd as the result had them
      await wait(2_000);
      await tap(5, "A");
      expect(club.holes, "CONTROL: the result is still on its way").toEqual(["B", "H", "H", n, n, n]);
      await wait(5_000);
      // The 1st was this phone's own, and was taken off here.
      expect([club.holes, shown()]).toEqual([[n, "H", "H", n, "A", n], [n, "H", "H", n, "A", n]]);
      expect(phone.text()).not.toContain("different result");
    });

    /** Two holes tapped, the first one's answer lost, and both taken off before the club answers for the second. */
    const bothTakenOff = async (saveResult = typedHere) => {
      let asked = 0;
      await openOver(async (id, holes, read) => {
        asked += 1;
        const answer = await server(id, holes, read);
        if (asked === 1) throw new TypeError("Failed to fetch");
        if (asked === 2) await new Promise((r) => setTimeout(r, 3_000));
        return answer;
      }, saveResult);
      await tap(1, "B");
      await tap(2, "A");
      expect([asked, club.holes], "CONTROL: the first is at the club, and the second is not answered").toEqual([2, ["B", n, n, n, n, n]]);
      await tap(2, "A");
      await tap(1, "B");
      expect([asked, shown()], "CONTROL: both taken off, and still not answered").toEqual([2, [n, n, n, n, n, n]]);
      await wait(5_000);
    };

    it("two holes tapped, both taken off before the club answers for the second, and the first one's answer lost: the result stands", async () => {
      await bothTakenOff();
      expect([club.holes, shown()]).toEqual([TWO_AND_ONE, [n, n, n, n, n, n]]);
      expect(phone.kept.size, "nothing is left waiting on the phone").toBe(0);
    });

    it("the same, and the result finds no signal on its way back: nobody is told to choose, and it goes again by itself", async () => {
      await bothTakenOff(lostOnce(false));
      expect([club.holes, phone.kept.size > 0], "CONTROL: the result has not reached the club, and waits on the phone").toEqual([["B", n, n, n, n, n], true]);
      expect(phone.text()).not.toContain("choose which to keep");
      await wait(25_000);
      expect([club.holes, shown(), phone.kept.size]).toEqual([TWO_AND_ONE, [n, n, n, n, n, n], 0]);
    });

    it("a second hole tapped while the first is on its way, as the result had it: both go in, and theirs stands", async () => {
      await openOver(slowToAnswer());
      await tap(1, "B");
      expect(club.holes, "CONTROL: the first has landed").toEqual(["B", n, n, n, n, n]);
      club.holes = ["B", n, "H", n, n, n]; // the other phone
      await tap(5, "A");
      await wait(5_000);
      expect(club.holes).toEqual(["B", n, "H", n, "A", n]);
      expect(shown()).toEqual(["B", n, "H", n, "A", n]);
    });
  });
});
