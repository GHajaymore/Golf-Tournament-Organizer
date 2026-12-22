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
 * CONTROLS FOR "A BOX NOBODY TYPED IN SENDS NOTHING" (D19-UNTOUCHED-BOX), green on main and green after the cure.
 *
 * What the cure must NOT take away, from the same ruling (QA 19 Dec 2026, 5a): a box that is typed in is sent; a box left as it was,
 * with nobody else's change, sends nothing; and a box whose last answer was LOST still sends when it is left again, untouched,
 * because that is exactly what its words tell the person to do ("Leave the box again to send it"). The red rows are
 * `an-untouched-prize-amount-sends-nothing.test.tsx`.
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
const answerIsLost = async () => {
  club.waiting.shift()!.fail(new TypeError("Failed to fetch"));
  await settled();
};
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
afterEach(async () => {
  while (club.waiting.length > 0) await answer({ ok: true });
  screen.close();
  vi.unstubAllGlobals();
});

describe("CONTROL: what a box nobody typed in still does", () => {
  it("nobody else changed it: entered and left with nothing typed, nothing is sent and it still shows 20", async () => {
    const runnerUp = box(SECOND);
    await enter(runnerUp);
    await leave(runnerUp);
    expect(runnerUpSent()).toEqual([]);
    expect(boxes(SECOND).map((b) => b.value)).toEqual(["20", "20"]);
  });

  it("they DID type: 25 typed after another phone's 40 arrived is sent, and is the one the box shows", async () => {
    const runnerUp = box(SECOND);
    await enter(runnerUp);
    await show(50, 40);
    await typeInto(runnerUp, "25");
    await leave(runnerUp);
    expect(runnerUpSent(), "what the secretary typed was not sent").toEqual([25]);
    await answer({ ok: true });
    await show(50, 25);
    expect(boxes(SECOND).map((b) => b.value)).toEqual(["25", "25"]);
  });

  it("they DID type, with nobody else's change: 25 over 20 is sent", async () => {
    const runnerUp = box(SECOND);
    await enter(runnerUp);
    await typeInto(runnerUp, "25");
    await leave(runnerUp);
    expect(runnerUpSent()).toEqual([25]);
  });

  it("the last answer was lost, and the screen since says 30: left again untouched, the 30 is sent again, as its words say", async () => {
    const runnerUp = box(SECOND);
    await enter(runnerUp);
    await typeInto(runnerUp, "30");
    await leave(runnerUp);
    await answerIsLost(); // the club may hold the 30, or not
    await show(50, 30); // a screen drawn before that save landed can say 30 too: it settles nothing
    await enter(runnerUp);
    await leave(runnerUp);
    expect(runnerUpSent(), "a box whose answer was lost, left again as its words say, sent nothing").toEqual([30, 30]);
  });
});
