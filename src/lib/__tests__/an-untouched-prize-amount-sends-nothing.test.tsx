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
import { seenAll, seenIn } from "./a-press-says-what-it-saw";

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
  // Every figure the press says the club may hold (R1: one, or after a lost answer more); it is judged as seen if the club holds
  // any of them (R2, the Golf Product Lead's ruling of 23 Dec 2026).
  const seen = seenAll(args, "amount").filter((s) => s !== undefined);
  if (seen.length === 0 || seen.some((s) => String(s) === String(now)) || data.amount === now) {
    club.held.set(id, data.amount);
    say({ ok: true });
  } else say({ ok: false, error: refusedOver(now, data.amount), ...{ changed: { amount: now } } }); // the figure held, as the door sends it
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

/** The figure the oldest save waiting says its person saw, read through the one place that knows how (`seenIn`). */
const seenByTheNext = () => {
  expect(club.waiting.length, "nothing was sent, so what it saw cannot be read").toBeGreaterThan(0);
  return Number(seenIn((club.waiting[0] as Waiting).args, "amount"));
};
/** Every figure the oldest save waiting says the club may hold, the newest first (R1): one, unless an answer was lost before it. */
const allSeenByTheNext = () => {
  expect(club.waiting.length, "nothing was sent, so what it saw cannot be read").toBeGreaterThan(0);
  return seenAll((club.waiting[0] as Waiting).args, "amount").map(Number);
};
/** The answer never came back. `reached`: the club had run it first (it holds the figure); otherwise it never got there. */
const theAnswerLost = async (reached: boolean) => {
  const { args, fail } = club.waiting.shift() as Waiting;
  const [id, data] = args as [string, { amount: number }];
  if (reached) club.held.set(id, data.amount);
  fail(new TypeError("Failed to fetch"));
  await settled();
};

/*
 * A REFUSAL IS NEVER A FORCE (N6), AND A LOST ANSWER MEETS ANOTHER PHONE'S NEWER FIGURE (N1c). Fable's second read of the ruling,
 * 22 Dec 2026, section 4; the Principal Engineer's design, sections 0 (6) and 4.1. RED on main, at the first refusal it never makes.
 *
 * N6: the refusal hands the screen the figure it named, and the next press travels with THAT figure as the one seen. A third screen
 * that moves the figure again while the person is in the box (the box still shows the figure the refusal named) is refused again,
 * naming the new one. There is no second kind of press that goes through whatever is stored.
 * N1c: 30 typed having seen 20, the answer lost; another phone then stores 40; the box left untouched. The resend goes with the 20
 * the person saw, not the 40 now on the screen (which they never typed over), so it is refused naming 40. Never 30 over 40, and
 * never dropped without a word. The same whether the 30 had reached the club before the 40 or not.
 * Since the Golf Product Lead's ruling of 23 Dec 2026 (R1: "plus every figure this person sent since then whose answer never
 * came"), the resend says the club may hold the 30 it sent OR the 20 last known, newest first; the 40 is neither, so the refusal
 * stands (R2: "The club holds anything else: refused, naming the figure held"; its case 6).
 */
describe("a refused amount is judged again against the figure the refusal named, and a lost answer is not sent over a newer one (N6, N1c)", () => {
  it("N6 refused naming 40; a third screen stores 45 while they are in the box; 25 typed again is refused naming 45; typed over the 45 then showing, it is saved", async () => {
    const runnerUp = box(SECOND);
    await enter(runnerUp);
    await show(50, 40);
    await typeInto(runnerUp, "25");
    await leave(runnerUp);
    await answerEveryOne();
    expect(club.held.get("p2"), "25, typed over the 20 the secretary saw, was stored over the 40 they never saw, without a word").toBe(40);
    expect(screen.text(), "the first refusal is not said in the ruling's words").toMatch(typeItAgain(40, 25));

    const again = box(SECOND);
    await enter(again);
    await show(50, 45); // a third screen, while the keyboard is in the box: it still shows the 40 the refusal named
    await typeInto(again, "25");
    await leave(again);
    expect(seenByTheNext(), "the press after a refusal does not travel with the 40 the refusal named").toBe(40);
    await answerEveryOne();
    expect(club.held.get("p2"), "the press after a refusal went through as a force, over a 45 nobody showed the secretary").toBe(45);
    expect(runnerUpShows(), "once refused again, the box shows a figure the club does not hold").toEqual(["45", "45"]);
    expect(screen.text(), "the second refusal does not name the 45 now held").toMatch(typeItAgain(45, 25));

    const third = box(SECOND);
    await enter(third);
    await typeInto(third, "25");
    await leave(third);
    expect(seenByTheNext(), "typed over the 45 showing, the press does not say it saw 45").toBe(45);
    await answerEveryOne();
    expect(club.held.get("p2"), "typed over the 45 the secretary could now see, it was still not saved").toBe(25);
  });

  for (const [variant, reached] of [
    ["the 30 had reached the club before the other phone's 40", true],
    ["the 30 never reached the club", false],
  ] as const) {
    it(`N1c 30 typed having seen 20 and its answer lost (${variant}); another phone stores 40; left untouched: sent again with the 20 seen, refused naming 40`, async () => {
      const runnerUp = box(SECOND);
      await enter(runnerUp);
      await typeInto(runnerUp, "30");
      await leave(runnerUp);
      expect(runnerUpSent(), "the 30 was never sent, so this proves nothing").toEqual([30]);
      await theAnswerLost(reached);
      await show(50, 40); // the other phone's 40, on the screen that is up
      const once = runnerUpSent().length;
      await enter(box(SECOND));
      await leave(box(SECOND)); // nothing typed
      expect(runnerUpSent().slice(once), "a save whose answer was lost was dropped without a word").toEqual([30]);
      expect(allSeenByTheNext(), "the resend says it saw the 40 on the screen, which the secretary never typed over: the club cannot refuse it").not.toContain(40);
      expect(allSeenByTheNext(), "the resend does not say the club may hold its own lost 30 or the 20 last known (R1)").toEqual([30, 20]);
      await answerEveryOne();
      expect(club.held.get("p2"), "the lost 30, sent again, was stored over the 40 another phone saved after it").toBe(40);
      expect(runnerUpShows(), "once refused, the box shows a figure the club does not hold").toEqual(["40", "40"]);
      expect(screen.text(), "the refusal is not said in the ruling's words").toMatch(typeItAgain(40, 30));
    });
  }
});

/*
 * A REFUSAL FOR ANOTHER REASON IS NOT "CHANGED ON ANOTHER SCREEN" (the Principal Engineer's review of the fix, 23 Dec 2026, item 6).
 * `useTypedBoxes` takes ANY refusal whose answer names no figure as the club's newer figure whenever the press saw another than the
 * screen now shows: a lock or a validation refusal then throws away what the secretary typed, puts the club's figure in the box and
 * says the lock's words as if they were the line about another screen. The one test for "is this that refusal" is
 * `saysChangedElsewhere` (`domain/seen-figure.ts`). RED on c4ad069bb: the 25 typed is replaced by the 40.
 */
describe("a refusal that is not about another screen keeps what was typed (review item 6)", () => {
  const LOCKED = "Prizes are locked while the tournament is under way. Ask the organizer to unlock them first.";

  it("U6 at 20, another phone's 40 arrives, 25 typed over the 20 still showing, and the club refuses it for a lock: the box keeps 25 and says the lock", async () => {
    const runnerUp = box(SECOND);
    await enter(runnerUp);
    await show(50, 40);
    await typeInto(runnerUp, "25");
    await leave(runnerUp);
    expect(runnerUpSent(), "the 25 was never sent, so this proves nothing").toEqual([25]);
    expect(seenByTheNext(), "STAGING: the press does not say it saw the 20, so the screen's 40 is no other figure").toBe(20);
    await answer({ ok: false, error: LOCKED }); // no figure named: the club refused it for its lock, and holds 40 all the same
    expect(boxes(SECOND)[0].value, "a lock refusal threw away the 25 the secretary typed and put the club's figure in its place").toBe("25");
    expect(screen.text(), "the lock's own words are not said").toContain(LOCKED);
    expect(screen.text(), "a lock refusal is spoken of as a figure changed on another screen").not.toMatch(/Changed to \$40(\.00)? on another screen/);
    // The lock sentence alone (Golf, "Three sentences, 23 Dec", section 3): nothing after it tells them to do what the lock forbids.
    expect(screen.text(), "beside a lock, the screen tells them to type it again").not.toMatch(/type it again|You typed|Changed to/);
  });

  it("U6b the same lock refusal; the tournament reopened, the box left again with its 25: the press still says it saw 20, and is refused naming 40", async () => {
    const runnerUp = box(SECOND);
    await enter(runnerUp);
    await show(50, 40);
    await typeInto(runnerUp, "25");
    await leave(runnerUp);
    expect(seenByTheNext(), "STAGING: the press does not say it saw the 20, so the screen's 40 is no other figure").toBe(20);
    await answer({ ok: false, error: LOCKED });
    expect(boxes(SECOND)[0].value, "a lock refusal threw away the 25 the secretary typed").toBe("25");

    await show(50, 40); // Reopen: the screen is drawn again, the club still holding the 40 nobody showed the secretary
    expect(boxes(SECOND)[0].value, "the screen drawn after the Reopen threw away the 25 that was never saved").toBe("25");
    const again = box(SECOND);
    await enter(again);
    await leave(again); // as its words say: left again, the 25 not saved is sent again
    expect(runnerUpSent(), "the 25 the lock refused was not sent again").toEqual([25, 25]);
    // The refused press did NOT move what it saw: a lock is no figure seen.
    expect(seenByTheNext(), "the lock refusal moved what the press saw, so the 25 goes over a 40 the secretary never saw").toBe(20);
    await answerAsTheClub();
    expect(club.held.get("p2"), "25 was stored over the 40 nobody showed the secretary, because a lock refusal came between").toBe(40);
    expect(runnerUpShows(), "once refused, the box shows a figure the club does not hold").toEqual(["40", "40"]);
    expect(screen.text(), "the refusal is not the ruling's sentence").toContain("Changed to $40 on another screen. You typed $25: type it again to replace it.");
    expect(screen.text(), "the lock's words outlived the reopen and the answer after it").not.toContain(LOCKED);
  });
});

/* 20 is in; 25 typed and left, 30 typed and left before it is answered. The knockout's margin has the same rows. */
describe("a second amount left before the first is answered", () => {
  const twoQuickly = async () => {
    for (const amount of ["25", "30"]) {
      await enter(box(SECOND));
      await typeInto(box(SECOND), amount);
      await leave(box(SECOND));
    }
    expect(runnerUpSent(), "STAGING").toEqual([25]);
  };

  it.each([
    { row: "never reached the club", first: () => theAnswerLost(false) },
    { row: "was refused as busy", first: () => answer({ ok: false, error: "The tournament is busy." }) },
  ])("the first $row: the second is kept, and another screen is never said", async ({ first: firstEnds }) => {
    await twoQuickly();
    await firstEnds();
    await answerEveryOne();
    expect([club.held.get("p2"), ...runnerUpShows()], "the 30, typed over the 20 that is in, was refused").toEqual([30, "30", "30"]);
    expect(screen.text()).not.toMatch(/another screen/);
  });

  it("CONTROL another screen's 40 went in between: the second is refused, naming the 40", async () => {
    await twoQuickly();
    club.held.set("p2", 40);
    await answerEveryOne();
    expect([club.held.get("p2"), ...runnerUpShows()], "an amount nobody showed them was replaced").toEqual([40, "40", "40"]);
    expect(screen.text()).toMatch(typeItAgain(40, 30));
  });
});
