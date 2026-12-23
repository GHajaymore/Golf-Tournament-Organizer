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
 * A BOX NOBODY TYPED IN SENDS NOTHING, AND A FIGURE TYPED OVER ONE NOBODY SAW IS REFUSED ONCE (D19-UNTOUCHED-BOX; hard cases
 * written before the build; QA 19 Dec 2026, item 5a; the Golf Product Lead's ruling of 22 Dec 2026).
 *
 * The secretary's prize list. Runner-up holds 20. The secretary is in the Runner-up box, and the screen the last save brought back
 * says another phone made it 40.
 *
 *   Left with nothing typed (Q1, Q4): nothing is sent, the box shows 40, and one line beside it says
 *   "Changed to $40 on another screen." until they next type in that box.
 *   25 typed over the 20 the box still showed (Q2): refused once. The box shows the 40 the club holds, and the line says
 *   "Changed to $40 on another screen. You typed $25: type it again to replace it." Typed again, over the 40 they can now see, it
 *   is saved.
 *   Cleared, and 20 typed back (Q3): typing is typing, so it is refused the same way.
 *
 * Every row here is RED on main and its first failing line is the fault: today the 20 nobody typed is sent, and a figure typed over
 * one nobody saw is stored without a word. The controls (nobody else changed it; the box already showed 40 when they typed; the other
 * phone changed it back before they typed; the last answer was lost) are `an-untouched-prize-amount-sends-nothing-controls.test.tsx`.
 *
 * The club here stands in for `updatePrize` as the ruling says it must answer: a press that says what its person saw (`seenIn`) is
 * refused when the club holds something else, unless it holds the very figure sent (rule 4); a press that says nothing of it is
 * stored, as every press is today. The words of the refusal are the ruling's; where the builder has the screen write them from a
 * figure the club sends back instead, `refusedOver` changes and no row does.
 */
const WINNER = "Winner";
const SECOND = "Runner-up";
const line = (id: string, category: string, amount: number) => ({ id, category, detail: "", amount, winnerId: null, counts: false });
const page = (winner: number, second: number) => (
  <PrizesClient part="offer" locked={false} prizes={[line("p1", WINNER, winner), line("p2", SECOND, second)]} players={[]} />
);
/** The ruling's words, in the club's own currency (US dollars here, as a club that has set none). */
const dollars = (n: number) => `\\$${n}(\\.00)?`;
const changedOnAnotherScreen = (now: number) => new RegExp(`Changed to ${dollars(now)} on another screen\\.`);
const typeItAgain = (now: number, typed: number) =>
  new RegExp(`Changed to ${dollars(now)} on another screen\\. You typed ${dollars(typed)}: type it again to replace it\\.`);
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
/** The oldest save waiting, answered as the club must answer it (see the head of this file). */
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
const answerEveryOne = async () => {
  while (club.waiting.length > 0) await answerAsTheClub();
};
/** The club ran it, and its answer never came back. */
const storedAndTheAnswerLost = async () => {
  const { args, fail } = club.waiting.shift() as Waiting;
  const [id, data] = args as [string, { amount: number }];
  club.held.set(id, data.amount);
  fail(new TypeError("Failed to fetch"));
  await settled();
};
/** The screen as the club now has it: somebody else's change, or the one the last save brought back. */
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
/** React ends no press until every save begun beside it is answered, so none is left waiting for the next test. */
afterEach(async () => {
  while (club.waiting.length > 0) await answer({ ok: true });
  screen.close();
  vi.unstubAllGlobals();
});

describe("a prize amount nobody typed in is not sent over another phone's, and says so", () => {
  it("P1 in the box, another phone's 40 arrives, and the box is left with nothing typed: nothing is sent, it shows 40, and says so", async () => {
    const runnerUp = box(SECOND);
    await enter(runnerUp);
    await show(50, 40);
    await leave(runnerUp);
    expect(runnerUpSent(), "the 20 nobody typed was sent over the 40 another phone saved").toEqual([]);
    expect(runnerUpShows(), "the box left untouched does not show what the club holds").toEqual(["40", "40"]);
    expect(screen.text(), "nothing beside the box says the 40 came from another screen").toMatch(changedOnAnotherScreen(40));
    expect(screen.text(), "a box nobody typed in is spoken of as refused").not.toMatch(/type it again/);
  });

  it("P2 the same on the desk's list", async () => {
    const runnerUp = box(SECOND, 1);
    await enter(runnerUp);
    await show(50, 40);
    await leave(runnerUp);
    expect(runnerUpSent(), "the 20 nobody typed was sent over the 40 another phone saved").toEqual([]);
    expect(runnerUpShows()).toEqual(["40", "40"]);
    expect(screen.text(), "nothing beside the box says the 40 came from another screen").toMatch(changedOnAnotherScreen(40));
  });

  it("P3 60 typed in Winner and the keyboard moved on to Runner-up; that save's answer brings back another phone's 40; Runner-up left untouched", async () => {
    const winner = box(WINNER);
    await enter(winner);
    await typeInto(winner, "60");
    await leave(winner); // the finger goes to the next box: Winner's save starts
    const runnerUp = box(SECOND);
    await enter(runnerUp);
    expect(club.sent, "Winner's 60 was never sent, so this proves nothing").toEqual([["p1", 60]]);
    await answerAsTheClub();
    await show(60, 40); // the screen that answer brought back: the club's own figures, another phone's 40 among them
    await leave(runnerUp);
    expect(club.sent, "the Runner-up's 20, which nobody typed, went after Winner's 60 and undid another phone's 40").toEqual([["p1", 60]]);
    expect(runnerUpShows()).toEqual(["40", "40"]);
    expect(screen.text(), "nothing beside Runner-up says the 40 came from another screen").toMatch(changedOnAnotherScreen(40));
  });

  it("N3 the line goes when they next type in that box", async () => {
    const runnerUp = box(SECOND);
    await enter(runnerUp);
    await show(50, 40);
    await leave(runnerUp);
    expect(screen.text(), "nothing beside the box says the 40 came from another screen, so its going proves nothing").toMatch(changedOnAnotherScreen(40));
    const again = box(SECOND);
    await enter(again);
    await typeInto(again, "45");
    expect(screen.text(), "the line about another screen stays after they typed in that box").not.toMatch(/on another screen/);
  });
});

describe("a prize amount typed over a figure that changed while they were in the box is refused once (Q2, Q3)", () => {
  it("PC2b at 20, another phone's 40 arrives, 25 typed over the 20 still showing: refused once, the box shows 40, and says so; typed again, 25 is saved", async () => {
    const runnerUp = box(SECOND);
    await enter(runnerUp);
    await show(50, 40);
    await typeInto(runnerUp, "25");
    await leave(runnerUp);
    await answerEveryOne();
    expect(club.held.get("p2"), "25, typed over the 20 the secretary saw, was stored over the 40 they never saw, without a word").toBe(40);
    expect(runnerUpShows(), "once left, the box shows a figure the club does not hold").toEqual(["40", "40"]);
    expect(screen.text(), "the refusal is not said beside the box in the ruling's words").toMatch(typeItAgain(40, 25));

    // Typed again, now over the 40 they can see: a plain edit.
    const again = box(SECOND);
    await enter(again);
    await typeInto(again, "25");
    await leave(again);
    await answerEveryOne();
    expect(club.held.get("p2"), "typed again over the figure they could see, it was still not saved").toBe(25);
    await show(50, 25);
    expect(runnerUpShows()).toEqual(["25", "25"]);
    expect(screen.text(), "the refusal is still said after the figure was saved").not.toMatch(/type it again/);
  });

  it("N2 at 20, another phone's 40 arrives, the box cleared and 20 typed back: typing is typing, so it is refused once the same way", async () => {
    const runnerUp = box(SECOND);
    await enter(runnerUp);
    await show(50, 40);
    await typeInto(runnerUp, "");
    await typeInto(runnerUp, "20");
    await leave(runnerUp);
    await answerEveryOne();
    expect(club.held.get("p2"), "the 20 typed back over a 40 the secretary never saw was stored without a word").toBe(40);
    expect(runnerUpShows()).toEqual(["40", "40"]);
    expect(screen.text(), "the refusal is not said in the ruling's words").toMatch(typeItAgain(40, 20));
  });

  it("N1 refused, typed again, and that answer lost though the club stored it: left untouched again, it is sent again and answered Saved", async () => {
    const runnerUp = box(SECOND);
    await enter(runnerUp);
    await show(50, 40);
    await typeInto(runnerUp, "25");
    await leave(runnerUp);
    await answerEveryOne();
    expect(club.held.get("p2"), "25, typed over the 20 the secretary saw, was stored over the 40 they never saw, without a word").toBe(40);

    const again = box(SECOND);
    await enter(again);
    await typeInto(again, "25");
    await leave(again);
    await storedAndTheAnswerLost(); // the club holds 25; the screen cannot know it
    const once = runnerUpSent().length;
    await enter(box(SECOND));
    await leave(box(SECOND)); // as its words say: leave the box again to send it
    expect(runnerUpSent().slice(once), "a box whose answer was lost, left again, was not sent again").toEqual([25]);
    await answerEveryOne();
    expect(club.held.get("p2")).toBe(25);
    expect(screen.text(), "the same figure sent again was refused: the person's own lost save, turned away on the retry").not.toMatch(/type it again/);
    expect(screen.text(), "answered yes, the box still says it may not have saved").not.toMatch(/may not have saved/);
  });
});
