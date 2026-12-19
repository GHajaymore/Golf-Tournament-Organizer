import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MatchKeeper } from "@/components/MatchKeeper";
import { tapConflictWords, writeWhatChanged } from "@/lib/domain/card-write";
import { resultOver, refusedOver } from "@/lib/domain/result-over-holes";
import { pendingKey, RECOVERED_MATCH_SUPERSEDED } from "@/lib/domain/pending-card";
import { marginToHoles } from "@/lib/domain/match";
import { NO_NINES, resultOnlyColumn, type ResultOnly } from "@/lib/domain/result-only";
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
let club: { holes: HoleResult[]; signal: boolean; answers: boolean; saves: number };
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
type SaveHoles = (id: string, holes: HoleResult[], read: HoleResult[]) => Promise<{ ok: boolean; error?: string; holes?: HoleResult[] }>;
const screen = (saveHoles: SaveHoles = save): ReactElement => (
  <MatchKeeper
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
  club = { holes: [n, n, n, n, n, n], signal: true, answers: true, saves: 0 };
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
  const result = (resultOnly: ResultOnly | null, saveHoles = save): ReactElement => (
    <MatchKeeper
      match={{ id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: "Ben Zz", aPlayers: [], bPlayers: [], aTeam: "Oaks", bTeam: "Pines", aHandicap: 0, bHandicap: 0, holes: club.holes, resultOnly }}
      holes={6} pars={[4, 4, 4, 4, 4, 4]} stageId="s1" saveHoles={saveHoles}
      saveResult={async (_id, winner, margin) => ((club.holes = marginToHoles(winner, margin, 6)), { ok: true })}
    />
  );
  const openOn = async (resultOnly: ResultOnly | null) => {
    phone.show(<i />);
    phone.show(result(resultOnly));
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
      <MatchKeeper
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
      <MatchKeeper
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
      <MatchKeeper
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
      <MatchKeeper
        match={{ id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: "Ben Zz", aPlayers: [], bPlayers: [], aTeam: "Oaks", bTeam: "Pines", aHandicap: 0, bHandicap: 0, holes: TWO_AND_ONE, resultOnly: nines }}
        holes={6} pars={[4, 4, 4, 4, 4, 4]} stageId="s1" saveHoles={save}
        saveResult={async (_id, winner, margin, given, startedFrom) => {
          if (!club.signal) throw new TypeError("Failed to fetch");
          held.sent.push([winner, margin, given]);
          const card = marginToHoles(winner, margin, 6);
          const writing = { holes: card, resultOnly: resultOnlyColumn(card, given ?? NO_NINES) };
          const over = resultOver({ row: { holes: JSON.stringify(club.holes), resultOnly: held.mark }, total: 6, writing, startedFrom });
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
});
