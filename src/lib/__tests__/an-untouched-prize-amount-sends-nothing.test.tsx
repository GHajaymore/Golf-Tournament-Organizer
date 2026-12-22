import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Every amount the screen sent, in order, and the answer to each, given by the test when it chooses. */
type Answer = { ok: boolean; error?: string; lock?: unknown };
const club = vi.hoisted(() => {
  const reported: unknown[] = [];
  // What React does with an error thrown on from a press. It is looked up as React loads, so it is given before anything is imported.
  (globalThis as { reportError?: (e: unknown) => void }).reportError = (e) => void reported.push(e);
  return {
    sent: [] as [string, number][],
    waiting: [] as { answer: (a: { ok: boolean; error?: string; lock?: unknown }) => void; fail: (e: unknown) => void }[],
    reported,
  };
});
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  usePathname: () => "/prizes",
}));
vi.mock("@/components/scope-lock-focus", () => ({ focusScopeLockBanner: () => {} })); // it watches the page
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} })); // it measures the page, and this one is not laid out
vi.mock("@/app/actions/tournament", () => {
  const done = async () => ({ ok: true });
  const updatePrize = (id: string, data: { amount: number }) => {
    club.sent.push([id, data.amount]);
    return new Promise<Answer>((answer, fail) => void club.waiting.push({ answer, fail }));
  };
  return { addPrize: done, updatePrize, setPrizeWinner: done, removePrize: done, applyPrizeStructure: done, setOnePrizePerPlayer: done, setPrizeCounts: done };
});

import { PrizesClient } from "@/components/PrizesClient";
import { act, pressable, type Pressable } from "./pressable";
import { ALL_WELL, theClubAnswers } from "./the-press-check";

/**
 * A BOX NOBODY TYPED IN SENDS NOTHING (D19-UNTOUCHED-BOX, hard cases written before the build; QA 19 Dec 2026, item 5a).
 *
 * "Tap into a box and type nothing, another phone changes that figure, leave the box: the old figure is sent over the new one."
 * The ruling (`qa-places-open-faults-2026-12-19`, 5a): a box left without typing sends nothing when the screen has moved on, and
 * shows the new figure.
 *
 * The secretary's prize list. Runner-up holds 20. The secretary is in the Runner-up box (Tab from Winner puts them there), and the
 * screen the last save brought back says another phone made it 40. They leave the box having typed nothing. Today the 20 the box
 * still shows is sent, and the club's 40 is gone: money a member is owed, changed by nobody's hand.
 *
 * Every row here is RED on main and its first failing line is that send. The controls (nobody else changed it; they DID type; the
 * last answer was lost) are `an-untouched-prize-amount-sends-nothing-controls.test.tsx`, green on main.
 */
const WINNER = "Winner";
const SECOND = "Runner-up";
const line = (id: string, category: string, amount: number) => ({ id, category, detail: "", amount, winnerId: null, counts: false });
const page = (winner: number, second: number) => (
  <PrizesClient part="offer" locked={false} prizes={[line("p1", WINNER, winner), line("p2", SECOND, second)]} players={[]} />
);

let screen: Awaited<ReturnType<typeof pressable>>;
/** A prize's boxes. The list is drawn twice, for a phone and for a desk, and the style sheet shows one of the two. */
const boxes = (prize: string) => screen.box.all().filter((n) => n.nodeType === 1 && n.getAttribute("aria-label") === `Amount for ${prize}`);
const box = (prize: string, layout = 0) => {
  expect(boxes(prize), "the list is not drawn once for a phone and once for a desk").toHaveLength(2);
  return boxes(prize)[layout];
};
const aMoment = () => new Promise<void>((r) => void setTimeout(r, 0));
const settled = () => act(aMoment);
/** The keyboard goes into the box, and whatever the box does when it is entered has been done. */
const enter = async (el: Pressable) => {
  el.ownerDocument.activeElement = el;
  await act(async () => (el.props.onFocus as ((e: unknown) => void) | undefined)?.({ target: el, currentTarget: el }));
};
/** Typed, as a keyboard types: the figure is in the box, and the box has been told (input, then change). */
const typeInto = async (el: Pressable, value: string) => {
  el.value = value;
  await act(async () => {
    (el.props.onInput as ((e: unknown) => void) | undefined)?.({ target: el, currentTarget: el });
    (el.props.onChange as ((e: unknown) => void) | undefined)?.({ target: el, currentTarget: el });
  });
};
/** The keyboard leaves the box (as in a browser, it has gone before the box hears of it), with whatever is in it. */
const leave = async (el: Pressable) => {
  el.ownerDocument.activeElement = null;
  await act(async () => {
    (el.props.onBlur as (e: unknown) => void)({ target: el, currentTarget: el });
    await aMoment();
  });
};
const answer = async (a: Answer) => {
  club.waiting.shift()!.answer(a);
  await settled();
};
/** The screen as the club now has it: somebody else's change, or the one the last save brought back. */
const show = async (winner: number, second: number) => {
  screen.show(page(winner, second));
  await settled();
};
const runnerUpSent = () => club.sent.filter(([id]) => id === "p2").map(([, amount]) => amount);

beforeEach(async () => {
  for (const list of [club.sent, club.waiting, club.reported]) list.length = 0;
  theClubAnswers(ALL_WELL);
  screen = await pressable(page(50, 20));
});
/** React ends no press until every save begun beside it is answered, so none is left waiting for the next test. */
afterEach(async () => {
  while (club.waiting.length > 0) await answer({ ok: true });
  screen.close();
  vi.unstubAllGlobals();
});

describe("a prize amount nobody typed in is not sent over another phone's", () => {
  it("in the box, another phone's 40 arrives, and the box is left with nothing typed: nothing is sent, and it shows 40", async () => {
    const runnerUp = box(SECOND);
    await enter(runnerUp);
    await show(50, 40);
    await leave(runnerUp);
    expect(runnerUpSent(), "the 20 nobody typed was sent over the 40 another phone saved").toEqual([]);
    expect(
      boxes(SECOND).map((b) => b.value),
      "the box left untouched does not show what the club holds",
    ).toEqual(["40", "40"]);
  });

  it("the same on the desk's list", async () => {
    const runnerUp = box(SECOND, 1);
    await enter(runnerUp);
    await show(50, 40);
    await leave(runnerUp);
    expect(runnerUpSent(), "the 20 nobody typed was sent over the 40 another phone saved").toEqual([]);
    expect(boxes(SECOND).map((b) => b.value)).toEqual(["40", "40"]);
  });

  it("60 typed in Winner and the keyboard moved on to Runner-up; that save's answer brings back another phone's 40; Runner-up left untouched", async () => {
    const winner = box(WINNER);
    await enter(winner);
    await typeInto(winner, "60");
    await leave(winner); // the finger goes to the next box: Winner's save starts
    const runnerUp = box(SECOND);
    await enter(runnerUp);
    expect(club.sent, "Winner's 60 was never sent, so this proves nothing").toEqual([["p1", 60]]);
    await answer({ ok: true });
    await show(60, 40); // the screen that answer brought back: the club's own figures, another phone's 40 among them
    await leave(runnerUp);
    expect(club.sent, "the Runner-up's 20, which nobody typed, went after Winner's 60 and undid another phone's 40").toEqual([["p1", 60]]);
    expect(boxes(SECOND).map((b) => b.value)).toEqual(["40", "40"]);
  });
});
