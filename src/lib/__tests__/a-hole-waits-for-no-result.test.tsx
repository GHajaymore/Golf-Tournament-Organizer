import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GroupScoring, type PartnerSave } from "@/components/GroupScoring";
import { MatchKeeper } from "@/components/MatchKeeper";
import { MatchStrokeKeeper } from "@/components/MatchStrokeKeeper";
import { tapConflictWords, writeWhatChanged, type CardCell } from "@/lib/domain/card-write";
import { marginToHoles } from "@/lib/domain/match";
import { cardRevision, NO_CARD_REVISION, RECOVERED_MATCH_SUPERSEDED } from "@/lib/domain/pending-card";
import { figuresOf } from "@/lib/domain/phone-card";
import { NO_NINES, resultOnlyColumn } from "@/lib/domain/result-only";
import { refusedOver, resultOver } from "@/lib/domain/result-over-holes";
import type { HoleResult } from "@/lib/domain/types";
import { act, pressable } from "./pressable";

/**
 * A HOLE WAITS FOR NO RESULT (19 Dec 2026). While a Final result is on its way, no hole goes: the result replaces the holes. A hole
 * tapped then was kept on the phone, its 0.6 seconds ran out, and nothing sent it once the result had been refused: it sat up to
 * 20 seconds, and never went if the page was left before that. By hand: the moment the club says no to the result, the match is
 * still being kept hole by hole, so the hole goes. If the result is taken, the hole is not, and the person is told.
 *
 * `usePendingCard` is the one queue behind every card a phone keeps, so the cards that hold for a whole card are here too.
 */
const drawn = vi.hoisted(() => ({ taps: null as unknown, card: null as unknown }));
type Taps = { holes: HoleResult[]; onPick: (hole: number, v: HoleResult) => void };
type Scores = { cards: Record<string, (number | null)[]>; onSet: (id: string, hole: number, v: number | null) => void };
vi.mock("@/components/HoleResultCard", () => ({ HoleResultCard: (p: unknown) => ((drawn.taps = p), null) }));
vi.mock("@/components/HoleByHoleCard", () => ({ HoleByHoleCard: (p: unknown) => ((drawn.card = p), null) }));
vi.mock("@/app/actions/tournament", () => ({ saveScorecard: vi.fn() }));

const n = null;
const ALL_HALVED = marginToHoles("H", "", 6);
const CHOOSE = "choose which to keep";
/** The question itself, on a match kept by tapping. */
const ASKED = "Somebody else has a different result";
let phone: Awaited<ReturnType<typeof pressable>>;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
/** An answer is drawn, and what the drawing starts is done: React draws nothing in the middle of one `wait`. */
const moment = async () => {
  for (let i = 0; i < 4; i += 1) await wait(10);
};
const leave = () => phone.show(<i />);
const signalBackTwice = async () => {
  for (let i = 0; i < 2; i += 1) {
    phone.heard("online");
    await moment();
  }
};

beforeEach(async () => {
  vi.useFakeTimers();
  phone = await pressable(<i />);
});
afterEach(() => {
  phone.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("a hole tapped while a Final result is on its way", () => {
  /** `result`: what the club says to the result once `answer` is called; "landed" is taken, with the answer lost. `over`: the match is held as a result. */
  let club: { holes: HoleResult[]; over: boolean; signal: boolean; slow: number; saves: HoleResult[][]; result: "taken" | "refused" | "lost" | "landed"; answer: () => void };
  const tap = async (hole: number, v: HoleResult, settle = 1_000) => {
    act(() => (drawn.taps as Taps).onPick(hole - 1, v));
    await wait(settle);
  };
  const shown = () => (drawn.taps as Taps).holes;
  const saveHoles = async (_id: string, holes: HoleResult[], read: HoleResult[]) => {
    if (!club.signal) throw new TypeError("Failed to fetch");
    club.saves.push([...holes]);
    // Held as a result this hole had not read, as the server's one writer says it (`writeTappedHoles`).
    if (club.over && club.holes.some((h, i) => h !== read[i])) return { ok: false, error: "This match was entered as a final result. Nothing was overwritten. Reload to see it." };
    const v = writeWhatChanged<HoleResult>({ read, sent: holes, stored: club.holes });
    if (v.ok) Object.assign(club, { holes: v.card, over: false });
    const says = v.ok ? { ok: true, holes: [...club.holes] } : { ok: false, error: tapConflictWords(v.conflicts), holes: [...club.holes] };
    if (club.slow) await new Promise((r) => setTimeout(r, club.slow));
    return says;
  };
  const saveResult: Parameters<typeof MatchKeeper>[0]["saveResult"] = async (_id, winner, margin, _nines, startedFrom, _seen, _madeIn, _concession, unpressed) => {
    await new Promise<void>((r) => (club.answer = r));
    if (club.result === "lost") throw new TypeError("Failed to fetch");
    if (club.result === "refused") return { ok: false, error: "The committee has closed this round, so nothing was saved." };
    const holes = marginToHoles(winner, margin, 6);
    const mark = (card: HoleResult[]) => resultOnlyColumn(card, NO_NINES);
    const over = resultOver({ row: { holes: JSON.stringify(club.holes), resultOnly: club.over ? mark(club.holes) : "" }, total: 6, writing: { holes, resultOnly: mark(holes) }, startedFrom, pressed: unpressed !== true });
    if (over !== "already" && over !== "write") return refusedOver(over);
    Object.assign(club, { holes, over: true });
    if (club.result === "landed") throw new TypeError("Failed to fetch");
    return { ok: true };
  };
  const open = async () => {
    leave();
    phone.show(
      <MatchKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null}
        match={{ id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: "Ben Zz", aPlayers: [], bPlayers: [], aTeam: "Oaks", bTeam: "Pines", aHandicap: 0, bHandicap: 0, holes: [...club.holes], ...(club.over ? { resultOnly: NO_NINES } : {}) }}
        holes={6} pars={[4, 4, 4, 4, 4, 4]} stageId="s1" saveHoles={saveHoles} saveResult={saveResult}
      />,
    );
    await wait(10);
  };
  const choose = (name: string, nth: number) => phone.fire(phone.box.all().filter((x) => x.nodeName === "INPUT" && x.props.name === name)[nth], "onChange");
  /** "Final result", Halved, Save result, and back to the holes: the result is on its way. */
  const sendResult = async () => {
    choose("playmode", 1);
    await wait(10);
    choose("playwinner", 1);
    await wait(10);
    phone.press(phone.button("Save result"));
    await wait(10);
    choose("playmode", 0);
    await wait(10);
  };
  const answer = async (result: typeof club.result) => {
    club.result = result;
    await act(async () => club.answer());
    await moment();
  };

  beforeEach(async () => {
    club = { holes: [n, n, n, n, n, n], over: false, signal: true, slow: 0, saves: [], result: "taken", answer: () => {} };
    vi.stubGlobal("confirm", () => true);
    await open();
    await tap(1, "A");
    expect([club.holes, phone.kept.size], "CONTROL: the 1st is at the club").toEqual([["A", n, n, n, n, n], 0]);
  });

  it.each(["refused", "lost"] as const)("goes the moment the result is %s, and not again when the signal comes back twice over what the other phone has done since", async (how) => {
    await sendResult();
    await tap(2, "B");
    expect([club.saves.length, phone.kept.size > 0], "CONTROL: it waits on the phone while the result is out").toEqual([1, true]);
    await answer(how);
    expect(club.holes).toEqual(["A", "B", n, n, n, n]);
    expect(phone.kept.size, "its copy is still on the phone").toBe(0);
    club.holes = [n, "A", "H", n, n, n]; // the other phone
    await signalBackTwice();
    await wait(40_000);
    expect(club.holes).toEqual([n, "A", "H", n, n, n]);
    expect(club.saves.length).toBe(2);
  });

  it("one tried with no signal before the result was pressed goes too, where the signal came back while the result was out", async () => {
    club.signal = false;
    await tap(2, "B");
    await sendResult();
    club.signal = true;
    phone.heard("online");
    await moment();
    expect(club.saves.length, "CONTROL: nothing goes while the result is out").toBe(1);
    await answer("refused");
    expect(club.holes).toEqual(["A", "B", n, n, n, n]);
  });

  it("CONTROL: with no hole waiting, a refused result sends nothing, and the signal coming back while it was out does not either", async () => {
    await sendResult();
    phone.heard("online");
    await moment();
    club.holes = [n, n, n, n, n, n]; // the other phone has cleared it
    await answer("refused");
    await signalBackTwice();
    await wait(40_000);
    expect([club.holes, club.saves.length]).toEqual([[n, n, n, n, n, n], 1]);
  });

  it("the line under the card says why it waits, and never that this tournament takes the whole card", async () => {
    await sendResult();
    await tap(2, "B");
    expect(phone.text()).toContain("This hole is kept on this phone while your result is being saved. It is sent if the result is not saved.");
    expect(phone.text()).not.toContain("takes the whole card");
    await answer("refused");
    expect(phone.text()).not.toContain("while your result is being saved");
  });

  it("the result is taken: the hole is not sent, the person is told, and tapped again it goes in", async () => {
    await sendResult();
    await tap(2, "B");
    await answer("taken");
    await signalBackTwice();
    await wait(40_000);
    expect([club.holes, club.saves.length, phone.kept.size], "nothing goes after the result").toEqual([ALL_HALVED, 1, 0]);
    expect(shown()).toEqual([n, n, n, n, n, n]);
    expect(phone.text()).toContain("The result is saved. The hole you tapped while it was being saved is not.");
    await tap(2, "B");
    expect(club.holes).toEqual([n, "B", n, n, n, n]);
    expect(phone.text()).not.toContain("The hole you tapped while it was being saved is not.");
  });

  it("the result landed and its answer was lost: the club keeps it, the hole says it is not sent, and Save result pressed again ends it", async () => {
    await sendResult();
    await tap(2, "B");
    await answer("landed");
    expect(club.saves.length, "CONTROL: the hole went, the phone having heard nothing of the result").toBe(2);
    await signalBackTwice();
    expect([club.holes, phone.kept.size > 0]).toEqual([ALL_HALVED, true]);
    expect(phone.text()).toContain("Not sent");
    await sendResult();
    await answer("taken");
    await signalBackTwice();
    await wait(40_000);
    expect([club.holes, shown(), phone.kept.size]).toEqual([ALL_HALVED, [n, n, n, n, n, n], 0]);
    expect(phone.text()).not.toContain("Not sent");
    await tap(3, "A");
    expect(club.holes, "the next hole has read the result").toEqual([n, n, "A", n, n, n]);
  });

  it("CONTROL: a result taken with nothing tapped since says nothing of a hole", async () => {
    await sendResult();
    await answer("taken");
    expect(club.holes).toEqual(ALL_HALVED);
    expect(phone.text()).not.toContain("while it was being saved");
  });

  describe("and the page is closed before the club has answered for the result", () => {
    const waitingAndLeft = async () => {
      await sendResult();
      await tap(2, "B");
      leave();
      await wait(10);
      expect([club.saves.length, phone.kept.size > 0], "CONTROL: not sent over a result on its way, and on the phone").toEqual([1, true]);
    };

    it.each(["refused", "unanswered"] as const)("CONTROL: the result is %s, and the page opened again sends the hole", async (how) => {
      await waitingAndLeft();
      if (how === "refused") await answer("refused");
      await open();
      await wait(1_000);
      expect([club.holes, shown(), phone.kept.size]).toEqual([["A", "B", n, n, n, n], ["A", "B", n, n, n, n], 0]);
    });

    it("the result is taken: the page opened again says the hole is not saved, and sends nothing", async () => {
      await waitingAndLeft();
      await answer("taken");
      await open();
      await wait(40_000);
      expect(phone.text()).toContain(RECOVERED_MATCH_SUPERSEDED);
      expect([club.holes, club.saves.length]).toEqual([ALL_HALVED, 1]);
      await open();
      expect(phone.text(), "said once").not.toContain(RECOVERED_MATCH_SUPERSEDED);
    });
  });

  it("tapped to agree with the other phone while its save was out, the signal then gone: nobody is told to choose, and it goes by itself", async () => {
    club.holes = ["A", "B", n, n, n, n]; // the other phone has the 2nd
    club.slow = 2_000;
    await tap(2, "A"); // out, and to be refused
    await tap(2, "B", 10);
    await tap(3, "H", 10);
    await wait(700);
    expect(club.saves.length, "CONTROL: the first is still out").toBe(2);
    Object.assign(club, { signal: false, slow: 0 });
    await wait(3_000);
    expect(club.holes, "CONTROL: the 3rd has not gone").toEqual(["A", "B", n, n, n, n]);
    expect(phone.text()).not.toContain(CHOOSE);
    club.signal = true; // and no "online" is heard: a phone with one bar never went offline
    await wait(25_000);
    expect(club.holes).toEqual(["A", "B", "H", n, n, n]);
  });

  it("both phones gave the 2nd a result, and nobody presses for 40 seconds: nothing more is sent under the question, and Keep mine then goes in", async () => {
    club.holes = ["A", "B", "H", n, n, n]; // the other phone has the 2nd and the 3rd
    await tap(2, "A");
    expect(phone.text(), "CONTROL: the person is asked").toContain(ASKED);
    await wait(40_000);
    expect([club.holes, club.saves.length], "sent again with nobody pressing").toEqual([["A", "B", "H", n, n, n], 2]);
    expect(phone.text()).toContain(CHOOSE);
    expect(phone.kept.size > 0, "the tap is still on the phone").toBe(true);
    phone.press(phone.button("Keep mine"));
    await wait(1_000);
    expect([club.holes, shown(), phone.kept.size]).toEqual([["A", "A", "H", n, n, n], ["A", "A", "H", n, n, n], 0]);
    expect(phone.text()).not.toContain(CHOOSE);
  });

  /**
   * CANCEL, WITH A HOLE TAPPED WHILE THE RESULT WAS OUT (QA, 19 Dec 2026). The other phone has put a hole on since, so the club asks
   * before the result goes over it, and the person says no. By hand: the result is not saved, so the match is still kept hole by hole.
   * Two holes: both stand. The same hole, with two results: only a person can say which.
   */
  describe("while the other phone puts one on too, and Cancel is pressed at the question about the result", () => {
    const cancelled = async (theirs: HoleResult[]) => {
      await sendResult();
      await tap(2, "B");
      expect([club.saves.length, phone.kept.size > 0], "CONTROL: it waits on the phone while the result is out").toEqual([1, true]);
      club.holes = theirs;
      const asked: string[] = [];
      vi.stubGlobal("confirm", (words: string) => (asked.push(words), false));
      await answer("taken"); // which the club only does where it holds nothing this phone has not seen
      expect(asked, "CONTROL: asked once, about theirs").toEqual([expect.stringContaining("entered somewhere else")]);
      await wait(1_000);
    };

    it("on another hole: both stand, nothing is asked, and it goes once", async () => {
      await cancelled(["A", n, "H", n, n, n]);
      expect([club.holes, shown(), phone.kept.size]).toEqual([["A", "B", "H", n, n, n], ["A", "B", "H", n, n, n], 0]);
      expect(phone.text()).not.toContain(ASKED);
      await signalBackTwice();
      await wait(40_000);
      expect(club.saves.length).toBe(2);
    });

    it.each([["Keep mine", "B"], ["Use theirs", "A"]] as const)("on the same hole: the person is asked, nothing is written over, and the answer holds: %s", async (press, second) => {
      await cancelled(["A", "A", n, n, n, n]);
      await wait(40_000);
      expect(club.holes, "written over with nobody asked").toEqual(["A", "A", n, n, n, n]);
      expect(phone.text()).toContain(ASKED);
      phone.press(phone.button(press));
      await wait(1_000);
      await signalBackTwice();
      await wait(40_000);
      expect([club.holes, shown(), phone.kept.size]).toEqual([["A", second, n, n, n, n], ["A", second, n, n, n, n], 0]);
      expect(phone.text()).not.toContain(ASKED);
    });
  });
});

describe("a card of scores on a match", () => {
  let club: { card: CardCell[]; signal: boolean; slow: number; sent: CardCell[][] };
  const save = async (_id: string, sent: CardCell[], read: CardCell[]) => {
    if (!club.signal) throw new TypeError("Failed to fetch");
    club.sent.push([...sent]);
    const v = writeWhatChanged<CardCell>({ read, sent, stored: club.card });
    if (v.ok) club.card = v.card;
    const says = v.ok ? { ok: true, card: [...club.card] } : { ok: false, error: "Changed elsewhere.", theirs: [...club.card] };
    if (club.slow) await new Promise((r) => setTimeout(r, club.slow));
    return says;
  };
  const show = async (submitWhole = false) => {
    phone.show(
      <MatchStrokeKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null}
        match={{ id: "m1", aId: "ann", bId: "ben", aName: "Ann Zz", bName: "Ben Zz", aPlayers: [], bPlayers: [], aTeam: "", bTeam: "", aHandicap: 0, bHandicap: 0, holes: [n, n, n] } as never}
        card={{ strokes: [...club.card], shots: [0, 0, 0], sideBall: false, pickUps: false } as never}
        submitWhole={submitWhole} holes={3} pars={[4, 4, 4]} yards={[]} strokeIndex={[1, 2, 3]} firstHole={1} stageId="s1" holderId="ann" holderName="Ann Zz" save={save as never}
      />,
    );
    await wait(10);
  };
  const score = async (hole: number, v: number, settle = 1_000) => {
    act(() => (drawn.card as Scores).onSet("me", hole - 1, v));
    await wait(settle);
  };
  beforeEach(() => {
    club = { card: [n, n, n], signal: true, slow: 0, sent: [] };
  });

  it("a whole card is asked for, and the committee stops asking: the holes kept on the phone go at once", async () => {
    await show(true);
    await score(1, 4);
    await score(2, 5);
    expect(club.sent, "CONTROL: kept until the card is whole").toEqual([]);
    await show(false);
    await moment();
    expect(club.card).toEqual([4, 5, n]);
  });

  it("CONTROL: the last hole of a whole card sends it once, whole, and the signal back twice sends nothing over what the desk put right", async () => {
    await show(true);
    for (const hole of [1, 2, 3]) await score(hole, 4);
    expect(club.sent).toEqual([[4, 4, 4]]);
    club.card = [4, 6, 4];
    await signalBackTwice();
    await wait(40_000);
    expect([club.card, club.sent.length]).toEqual([[4, 6, 4], 1]);
  });

  it("typed to agree with the desk while its save was out, the signal then gone: nobody is told to choose, and it goes by itself", async () => {
    await show();
    club.card = [5, n, n]; // the desk
    club.slow = 2_000;
    await score(1, 4); // out, and to be refused
    await score(1, 5, 10);
    await score(2, 6, 10);
    await wait(700);
    expect(club.sent.length, "CONTROL: the first is still out").toBe(1);
    Object.assign(club, { signal: false, slow: 0 });
    await wait(3_000);
    expect(club.card, "CONTROL: the 2nd has not gone").toEqual([5, n, n]);
    expect(phone.text()).not.toContain(CHOOSE);
    club.signal = true;
    await wait(25_000);
    expect(club.card).toEqual([5, 6, n]);
  });

  it("the 1st scored here and at the desk, and nobody presses for 40 seconds: nothing more is sent under the question, and Keep mine then goes in", async () => {
    await show();
    club.card = [5, 6, n]; // the desk
    await score(1, 4);
    expect(phone.button("Keep mine"), "CONTROL: the person is asked").toBeTruthy();
    await wait(40_000);
    expect([club.card, club.sent.length], "sent again with nobody pressing").toEqual([[5, 6, n], 1]);
    expect(phone.text()).toContain(CHOOSE);
    expect(phone.kept.size > 0, "the score is still on the phone").toBe(true);
    phone.press(phone.button("Keep mine"));
    await wait(1_000);
    expect([club.card, phone.kept.size]).toEqual([[4, 6, n], 0]);
    expect(phone.text()).not.toContain(CHOOSE);
  });
});

/** A partner's card is handed to its queue AFTER the drawing that shows it whole, so what is waiting in that moment is a hole short. */
it("CONTROL: a partner's whole card, on the marker's phone: only the whole card is ever sent, once", async () => {
  const sent: (number | null)[][] = [];
  const save: PartnerSave = async (_stage, _id, card) => {
    sent.push(figuresOf(card));
    return { ok: true, revision: cardRevision(figuresOf(card)), stored: figuresOf(card) };
  };
  phone.show(
    <GroupScoring
      stageId="s1" holes={3} pars={[4, 4, 4]} yards={[]} strokeIndex={[]} me={{ id: "me", name: "Ann Zz" }} myStrokes={[4, 4, 4]} onSetMine={() => {}} mySeenOn={() => null}
      mySync={["sent", "sent", "sent"]} savePartner={save} holding={(s) => s.some((v) => v === null)}
      partners={[{ id: "ben", name: "Ben Zz", strokes: [], revision: NO_CARD_REVISION }]}
    />,
  );
  await wait(10);
  for (const hole of [1, 2, 3]) {
    act(() => (drawn.card as Scores).onSet("ben", hole - 1, 5));
    await wait(1_000);
  }
  await moment();
  expect(sent).toEqual([[5, 5, 5]]);
  expect(phone.kept.size).toBe(0);
});
