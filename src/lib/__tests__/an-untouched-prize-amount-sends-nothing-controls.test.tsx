import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Every amount the screen sent, in order, and the answer to each, given by the test when it chooses. */
type Answer = { ok: boolean; error?: string; lock?: unknown };
type Waiting = { args: unknown[]; answer: (a: Answer) => void; fail: (e: unknown) => void };
const club = vi.hoisted(() => {
  const reported: unknown[] = [];
  // What React does with an error thrown on from a press. It is looked up as React loads, so it is given before anything is imported.
  (globalThis as { reportError?: (e: unknown) => void }).reportError = (e) => void reported.push(e);
  return {
    sent: [] as [string, number][],
    /** What the club holds, line by line: the screen's figures as it is drawn, and every save it has said yes to. */
    held: new Map<string, number>(),
    waiting: [] as { args: unknown[]; answer: (a: { ok: boolean; error?: string; lock?: unknown }) => void; fail: (e: unknown) => void }[],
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
  const updatePrize = (...args: unknown[]) => {
    const [id, data] = args as [string, { amount: number }];
    club.sent.push([id, data.amount]);
    return new Promise<Answer>((answer, fail) => void club.waiting.push({ args, answer, fail }));
  };
  return { addPrize: done, updatePrize, setPrizeWinner: done, removePrize: done, applyPrizeStructure: done, setOnePrizePerPlayer: done, setPrizeCounts: done };
});

import { PrizesClient } from "@/components/PrizesClient";
import { act, pressable, type Pressable } from "./pressable";
import { ALL_WELL, theClubAnswers } from "./the-press-check";
import { seenIn } from "./a-press-says-what-it-saw";

/**
 * CONTROLS FOR "A BOX NOBODY TYPED IN SENDS NOTHING" (D19-UNTOUCHED-BOX), green on main and green after the cure.
 *
 * What the cure must NOT take away (QA 19 Dec 2026, 5a; the Golf Product Lead's ruling of 22 Dec 2026): a box that is typed in is
 * sent; a box left as it was, with nobody else's change, sends nothing; a box whose last answer was LOST still sends when it is left
 * again, untouched, because that is exactly what its words tell the person to do ("Leave the box again to send it"), and the club
 * answers that resend Saved (rule 4); a figure typed when the box ALREADY showed the other phone's is a plain edit and saves (Q2,
 * "if the newer figure was already showing"); a box the person never entered changes with the live screen and says nothing (Q4);
 * and a figure typed over the one the club holds again (another phone changed it and changed it back) saves (N5). The red rows
 * are `an-untouched-prize-amount-sends-nothing.test.tsx`; the club here answers as it does there.
 */
const WINNER = "Winner";
const SECOND = "Runner-up";
const line = (id: string, category: string, amount: number) => ({ id, category, detail: "", amount, winnerId: null, counts: false });
const page = (winner: number, second: number) => (
  <PrizesClient part="offer" locked={false} prizes={[line("p1", WINNER, winner), line("p2", SECOND, second)]} players={[]} />
);
const refusedOver = (now: number, typed: number) => `Changed to $${now} on another screen. You typed $${typed}: type it again to replace it.`;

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
/** The oldest save waiting, answered as the club must answer it (the head of the red rows' file says how). */
const answerAsTheClub = async () => {
  const { args, answer: say } = club.waiting.shift() as Waiting;
  const [id, data] = args as [string, { amount: number }];
  const now = club.held.get(id) ?? 0;
  const seen = seenIn(args, "amount");
  if (seen === undefined || String(seen) === String(now) || data.amount === now) {
    club.held.set(id, data.amount);
    say({ ok: true });
  } else say({ ok: false, error: refusedOver(now, data.amount) });
  await settled();
};
const answerIsLost = async () => {
  club.waiting.shift()!.fail(new TypeError("Failed to fetch"));
  await settled();
};
/** The club ran it, and its answer never came back. */
const storedAndTheAnswerLost = async () => {
  const { args, fail } = club.waiting.shift() as Waiting;
  const [id, data] = args as [string, { amount: number }];
  club.held.set(id, data.amount);
  fail(new TypeError("Failed to fetch"));
  await settled();
};
const show = async (winner: number, second: number) => {
  club.held.set("p1", winner);
  club.held.set("p2", second);
  screen.show(page(winner, second));
  await settled();
};
const runnerUpSent = () => club.sent.filter(([id]) => id === "p2").map(([, amount]) => amount);
const runnerUpShows = () => boxes(SECOND).map((b) => b.value);

beforeEach(async () => {
  for (const list of [club.sent, club.waiting, club.reported]) list.length = 0;
  club.held.clear();
  theClubAnswers(ALL_WELL);
  club.held.set("p1", 50);
  club.held.set("p2", 20);
  screen = await pressable(page(50, 20));
});
afterEach(async () => {
  while (club.waiting.length > 0) await answer({ ok: true });
  screen.close();
  vi.unstubAllGlobals();
});

describe("CONTROL: what a box nobody typed in still does", () => {
  it("PC1 nobody else changed it: entered and left with nothing typed, nothing is sent and it still shows 20", async () => {
    const runnerUp = box(SECOND);
    await enter(runnerUp);
    await leave(runnerUp);
    expect(runnerUpSent()).toEqual([]);
    expect(runnerUpShows()).toEqual(["20", "20"]);
  });

  it("PC2a the box already showed another phone's 40 when they typed: their 25 is sent, saved and shown, and nothing is refused", async () => {
    await show(50, 40);
    expect(runnerUpShows(), "CONTROL: the box did not show the other phone's 40 before they typed, so this is the other case").toEqual(["40", "40"]);
    const runnerUp = box(SECOND);
    await enter(runnerUp);
    await typeInto(runnerUp, "25");
    await leave(runnerUp);
    expect(runnerUpSent(), "what the secretary typed was not sent").toEqual([25]);
    while (club.waiting.length > 0) await answerAsTheClub();
    expect(club.held.get("p2"), "a figure typed over the one the box showed was refused").toBe(25);
    await show(50, 25);
    expect(runnerUpShows()).toEqual(["25", "25"]);
    expect(screen.text(), "a plain edit is spoken of as somebody else's change").not.toMatch(/on another screen/);
  });

  it("PC3 they DID type, with nobody else's change: 25 over 20 is sent", async () => {
    const runnerUp = box(SECOND);
    await enter(runnerUp);
    await typeInto(runnerUp, "25");
    await leave(runnerUp);
    expect(runnerUpSent()).toEqual([25]);
  });

  it("PC4 the last answer was lost, and the screen since says 30: left again untouched, the 30 is sent again, as its words say", async () => {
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

  it("N1 30 typed, the club stored it and the answer was lost; left again untouched, it is sent again and answered Saved, never refused", async () => {
    const runnerUp = box(SECOND);
    await enter(runnerUp);
    await typeInto(runnerUp, "30");
    await leave(runnerUp);
    await storedAndTheAnswerLost();
    await enter(box(SECOND));
    await leave(box(SECOND));
    expect(runnerUpSent(), "a box whose answer was lost, left again as its words say, sent nothing").toEqual([30, 30]);
    while (club.waiting.length > 0) await answerAsTheClub();
    expect(club.held.get("p2")).toBe(30);
    expect(screen.text(), "the person's own lost save was refused on the retry").not.toMatch(/type it again/);
    expect(screen.text(), "answered yes, the box still says it may not have saved").not.toMatch(/may not have saved/);
  });

  it("N3 a box they never entered changes with the live screen and says nothing", async () => {
    await show(50, 40);
    expect(runnerUpShows(), "a box nobody was in does not follow the live screen").toEqual(["40", "40"]);
    expect(screen.text(), "a box nobody entered speaks of another screen: every refresh would fill the page").not.toMatch(/on another screen/);
    expect(runnerUpSent()).toEqual([]);
  });

  it("N5 at 20, another phone made it 40 and then 20 again before they typed 25: the 20 they saw is the club's, so 25 is saved", async () => {
    const runnerUp = box(SECOND);
    await enter(runnerUp);
    await show(50, 40);
    await show(50, 20);
    await typeInto(runnerUp, "25");
    await leave(runnerUp);
    expect(runnerUpSent(), "what the secretary typed was not sent").toEqual([25]);
    while (club.waiting.length > 0) await answerAsTheClub();
    expect(club.held.get("p2"), "a figure typed over the very figure the club holds was refused").toBe(25);
    expect(screen.text(), "a figure typed over the club's own was refused").not.toMatch(/type it again/);
    await show(50, 25);
    expect(runnerUpShows()).toEqual(["25", "25"]);
  });
});
