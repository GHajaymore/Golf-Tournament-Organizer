import type { ComponentType } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MatchKeeper } from "@/components/MatchKeeper";
import { RETRY_EVERY_MS, type HoleSync } from "@/lib/domain/pending-card";
import type { HoleResult } from "@/lib/domain/types";
import { act, pressable } from "./pressable";

/**
 * n13, THE PHONE'S SIDE, HARD CASES WRITTEN BEFORE THE BUILD (Test Engineer, 22 Dec 2026). The database rows are
 * `a-final-drawn-again-takes-no-old-score.audit.test.ts`; this is what Ann's phone does with the club's answer.
 *
 * Ann's phone holds the final as Ann v Bea. The secretary has drawn it again as Cat v Ann, and Ann taps "hole 1 won by
 * Ann". The club refuses it (the new draw stands) in the words of the Golf Product Lead's ruling (22 Dec, Q1). Then, by
 * the same ruling:
 *   - THE REFUSED PRESS LEAVES THE SEND QUEUE. It will never be accepted, and a queue that retries it every fifteen
 *     seconds drains the battery and hides the next real save. It is not lost: the club recorded it (Q3).
 *   - THE OLD CARD STAYS ON THE PHONE, the hole's mark reading "Not saved", with the words, until she opens the new match.
 *   - Never "enter it again": hole 1 was played against Bea, not against Cat.
 *
 * RED ON MAIN: a refusal sets `refused` but leaves the card queued, and `shouldRetry` does not ask `refused`, so the tap
 * goes again every `RETRY_EVERY_MS`; and the mark reads "Not sent" (`HOLE_SYNC_WORDS.refused`).
 *
 * The real card and its queue (`usePendingCard`) in the least document React draws into (`pressable`). The hole card is
 * stood in for so a test can tap it; the stand-in draws the REAL mark (`HoleSyncWords`) the real card draws for the hole
 * on screen, from the props the keeper hands it.
 */
type Drawn = { holes: HoleResult[]; onPick: (hole: number, v: HoleResult) => void; sync?: HoleSync[]; refusal?: string };
const drawn = vi.hoisted(() => ({ now: null as unknown }));
vi.mock("@/components/HoleResultCard", async () => {
  const { createElement } = await import("react");
  const { HoleSyncWords } = await import("@/components/HoleSync");
  return {
    HoleResultCard: (p: Drawn) => {
      drawn.now = p;
      return createElement(HoleSyncWords, { sync: p.sync?.[0], refusal: p.refusal });
    },
  };
});

const n = null;
/** Ruling Q1, Ann still in the final, a hole: invented names. */
const TOLD = `This final was drawn again: it is now zz-Cat v zz-Ann. Your "hole 1 won by zz-Ann" was not saved, and the club has been told.`;
/**
 * THE ONE ADAPTER: the club's answer to a tap on a final drawn again, as the cure's door gives it (`drawnAgainWords`). A
 * cure that marks that answer as well as wording it (a flag beside the words) adds the mark HERE and nowhere else.
 */
const drawnAgainAnswer = () => ({ ok: false, error: TOLD, forGood: true });

let club: { tries: number; signal: boolean };
let phone: Awaited<ReturnType<typeof pressable>>;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const tap = (hole: number, v: HoleResult) => act(() => (drawn.now as Drawn).onPick(hole - 1, v));
const save = async () => {
  club.tries += 1;
  if (!club.signal) throw new TypeError("Failed to fetch");
  return drawnAgainAnswer();
};
/** The final as Ann's phone drew it, before the secretary drew it again. */
const match = {
  id: "m1", aId: "a", bId: "b", aName: "zz-Ann", bName: "zz-Bea", aPlayers: [], bPlayers: [], aTeam: "Oaks", bTeam: "Pines",
  aHandicap: 0, bHandicap: 0, holes: [n, n, n, n, n, n],
};
/** THE ONE ADAPTER for the keeper's REQUIRED props that main does not have (design 4.1's `sides` and `drawnAgain`, and `kept`). */
const Keeper = MatchKeeper as unknown as ComponentType<Record<string, unknown>>;
const drawnFor = {
  sides: { ids: ["a", "b"], names: ["zz-Ann", "zz-Bea"] }, drawnAgain: false,
  kept: { door: "me", playerId: "a", eventId: "e1", stageId: "s1", matchWord: "final" },
};
/** Long enough for four retries of a tap the queue still holds. */
const A_MINUTE_AND_MORE = RETRY_EVERY_MS * 4 + 5_000;

beforeEach(async () => {
  vi.useFakeTimers();
  club = { tries: 0, signal: true };
  phone = await pressable(<i />);
  phone.show(<Keeper match={match} holes={6} pars={[4, 4, 4, 4, 4, 4]} stageId="s1" saveHoles={save} saveResult={vi.fn()} {...drawnFor} />);
  await wait(10);
});
afterEach(() => {
  phone.close();
  vi.useRealTimers();
});

describe("a tap on a final drawn again (ruling Q1): refused once, then left alone, and said", () => {
  it("CONTROL: with no signal the tap stays in the queue and goes again, so the wait below is long enough to see a retry", async () => {
    club.signal = false;
    tap(1, "A");
    await wait(1_000);
    expect(club.tries, "CONTROL: the tap was sent").toBe(1);
    await wait(A_MINUTE_AND_MORE);
    expect(club.tries, "a tap with no signal was never tried again: the retry check below proves nothing").toBeGreaterThan(1);
  });

  it("the refused tap is sent once and never again: it has left the send queue (RED on main)", async () => {
    tap(1, "A");
    await wait(1_000);
    expect(club.tries, "CONTROL: the tap went to the club once").toBe(1);
    await wait(A_MINUTE_AND_MORE);
    expect(club.tries, "the refused tap is still in the send queue, sent again every 15 seconds for a match that will never take it").toBe(1);
  });

  it("hole 1 reads Not saved, with the club's words, and the tap stays on the card she is reading (RED on main)", async () => {
    tap(1, "A");
    await wait(1_000);
    expect((drawn.now as Drawn).holes[0], "the old card is not kept readable on the phone").toBe("A");
    expect(phone.text(), "the ruled words are not on the screen").toContain(TOLD);
    expect(phone.text(), "never 'enter it again' (ruling Q1)").not.toMatch(/(enter|tap|record) it again|open the match again/i);
    const mark = phone.find("hole 1's mark", (x) => x.getAttribute("data-hole-sync") !== null);
    expect(mark.textContent, "hole 1 does not read Not saved").toMatch(/Not saved/);
    expect(mark.textContent, "hole 1 still reads Not sent, which says it may yet go").not.toMatch(/Not sent/);
    // Her one press is the new match (Q1); a press that sends the refused tap again is a second way back into the queue.
    expect(phone.text(), "a press offers to send a tap the club will never take").not.toMatch(/try saving again|try again|send again|save again/i);
  });
});
