import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Every handicap the panel sent, in order, and the answer to each, given by the test when it chooses. */
type Answer = { ok: boolean; error?: string };
type Waiting = { args: unknown[]; answer: (a: Answer) => void; fail: (e: unknown) => void };
const club = vi.hoisted(() => {
  const reported: unknown[] = [];
  // What React does with an error thrown on from a press. It is looked up as React loads, so it is given before anything is imported.
  (globalThis as { reportError?: (e: unknown) => void }).reportError = (e) => void reported.push(e);
  return {
    sent: [] as [string, number][],
    /** What the club holds, player by player: the screen's figures as it is drawn, and every save it has said yes to. */
    held: new Map<string, number>(),
    waiting: [] as { args: unknown[]; answer: (a: { ok: boolean; error?: string }) => void; fail: (e: unknown) => void }[],
    reported,
  };
});
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  usePathname: () => "/entry",
}));
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} })); // it measures the page, and this one is not laid out
vi.mock("@/app/actions/tournament", () => {
  const done = async () => ({ ok: true });
  const updateSignup = (...args: unknown[]) => {
    const [id, patch] = args as [string, { handicap: number }];
    club.sent.push([id, patch.handicap]);
    return new Promise<Answer>((answer, fail) => void club.waiting.push({ args, answer, fail }));
  };
  return { setStageHoles: done, setStageScoringBasis: done, removeSignup: done, updateSignup };
});

import { CasualRoundPanel } from "@/components/CasualRoundPanel";
import { act, pressable, type Pressable } from "./pressable";
import { ALL_WELL, theClubAnswers } from "./the-press-check";
import { seenAll, seenIn } from "./a-press-says-what-it-saw";

/**
 * A HANDICAP BOX NOBODY TYPED IN SENDS NOTHING, AND ONE TYPED OVER A FIGURE NOBODY SAW IS REFUSED ONCE (D19-UNTOUCHED-BOX; hard
 * cases written before the build; QA 19 Dec 2026, item 5a; the Golf Product Lead's ruling of 22 Dec 2026).
 *
 * A casual net round is played off the index in each player's box. Bea holds 20. Her box has the keyboard in it, and the screen
 * since says another phone made her 18 (her partner put it right on his own phone).
 *
 *   Left with nothing typed (Q1, Q4): nothing is sent, the box shows 18, and one line beside it says
 *   "Changed to 18.0 on another screen."
 *   16 typed over the 20 the box still showed (Q2): refused once; the box shows 18 and the line says
 *   "Changed to 18.0 on another screen. You typed 16.0: type it again to replace it." Typed again, it is saved.
 *   Cleared and 20 typed back (Q3): refused the same way.
 *
 * Today the 20 nobody typed is sent, and a figure typed over one nobody saw is stored without a word: every hole of the round is
 * given strokes off an index nobody chose. Every row here is RED on main and its first failing line is that. Controls, green on main:
 * `an-untouched-casual-handicap-sends-nothing-controls.test.tsx`. The club here answers `updateSignup` as the ruling says it must
 * (see the head of `an-untouched-prize-amount-sends-nothing.test.tsx`). The figure is written with or without its ".0", as the
 * screen writes an index.
 */
const ANN = { id: "p1", name: "Ann Zed" };
const BEA = { id: "p2", name: "Bea Zed" };
const panel = (ann: string, bea: string) => (
  <CasualRoundPanel bare stageId="s1" holes={18} scoringBasis="net" players={[{ ...ANN, handicap: ann }, { ...BEA, handicap: bea }]} />
);
const index = (n: number) => `${n}(\\.0)?`;
const changedOnAnotherScreen = (now: number) => new RegExp(`Changed to ${index(now)} on another screen\\.`);
const typeItAgain = (now: number, typed: number) =>
  new RegExp(`Changed to ${index(now)} on another screen\\. You typed ${index(typed)}: type it again to replace it\\.`);
const refusedOver = (now: number, typed: number) =>
  `Changed to ${now.toFixed(1)} on another screen. You typed ${typed.toFixed(1)}: type it again to replace it.`;

let screen: Awaited<ReturnType<typeof pressable>>;
const box = (who = ANN) => screen.find(`${who.name}'s handicap`, (n) => n.getAttribute("aria-label") === `${who.name}'s handicap`);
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
/** The oldest save waiting, answered as the club must answer it. */
const answerAsTheClub = async () => {
  const { args, answer: say } = club.waiting.shift() as Waiting;
  const [id, patch] = args as [string, { handicap: number }];
  const now = club.held.get(id) ?? 0;
  // Every figure the press says the club may hold (R1); judged as seen if the club holds any of them (R2, Golf, 23 Dec 2026).
  const seen = seenAll(args, "handicap").filter((s) => s !== undefined);
  if (seen.length === 0 || seen.some((s) => Number(s) === now) || patch.handicap === now) {
    club.held.set(id, patch.handicap);
    say({ ok: true });
  } else say({ ok: false, error: refusedOver(now, patch.handicap) });
  await settled();
};
const answerEveryOne = async () => {
  while (club.waiting.length > 0) await answerAsTheClub();
};
const show = async (ann: string, bea: string) => {
  club.held.set(ANN.id, Number(ann));
  club.held.set(BEA.id, Number(bea));
  screen.show(panel(ann, bea));
  await settled();
};
const beaWasSent = () => club.sent.filter(([id]) => id === BEA.id).map(([, figure]) => figure);

beforeEach(async () => {
  for (const list of [club.sent, club.waiting, club.reported]) list.length = 0;
  club.held.clear();
  theClubAnswers(ALL_WELL);
  club.held.set(ANN.id, 10);
  club.held.set(BEA.id, 20);
  screen = await pressable(panel("10", "20"));
});
/** React ends no press until every save begun beside it is answered, so none is left waiting for the next test. */
afterEach(async () => {
  while (club.waiting.length > 0) await answer({ ok: true });
  screen.close();
  vi.unstubAllGlobals();
});

describe("a handicap nobody typed is not sent over another phone's, and says so", () => {
  it("C1 in Bea's box, another phone's 18 arrives, and the box is left with nothing typed: nothing is sent, it shows 18, and says so", async () => {
    const bea = box(BEA);
    await enter(bea);
    await show("10", "18");
    await leave(bea);
    expect(beaWasSent(), "the 20 nobody typed was sent over the 18 another phone saved: the round is played off it").toEqual([]);
    expect(box(BEA).value, "the box left untouched does not show the index the round is played off").toBe("18");
    expect(screen.text(), "nothing beside Bea's box says the 18 came from another screen").toMatch(changedOnAnotherScreen(18));
  });

  it("C2 12 typed for Ann and the keyboard moved on to Bea; that save's answer brings back another phone's 18 for Bea; Bea left untouched", async () => {
    const ann = box(ANN);
    await enter(ann);
    await typeInto(ann, "12");
    await leave(ann);
    const bea = box(BEA);
    await enter(bea);
    expect(club.sent, "Ann's 12 was never sent, so this proves nothing").toEqual([[ANN.id, 12]]);
    await answerAsTheClub();
    await show("12", "18");
    await leave(bea);
    expect(club.sent, "Bea's 20, which nobody typed, went after Ann's 12 and undid another phone's 18").toEqual([[ANN.id, 12]]);
    expect(box(BEA).value).toBe("18");
    expect(screen.text(), "nothing beside Bea's box says the 18 came from another screen").toMatch(changedOnAnotherScreen(18));
  });
});

describe("a handicap typed over a figure that changed while they were in the box is refused once (Q2, Q3)", () => {
  it("CC2b at 20, another phone's 18 arrives, 16 typed over the 20 still showing: refused once, the box shows 18, and says so; typed again, 16 is saved", async () => {
    const bea = box(BEA);
    await enter(bea);
    await show("10", "18");
    await typeInto(bea, "16");
    await leave(bea);
    await answerEveryOne();
    expect(club.held.get(BEA.id), "16, typed over the 20 they saw, was stored over the 18 they never saw, without a word").toBe(18);
    expect(box(BEA).value, "once left, the box shows an index the club does not hold").toBe("18");
    expect(screen.text(), "the refusal is not said beside the box in the ruling's words").toMatch(typeItAgain(18, 16));

    const again = box(BEA);
    await enter(again);
    await typeInto(again, "16");
    await leave(again);
    await answerEveryOne();
    expect(club.held.get(BEA.id), "typed again over the figure they could see, it was still not saved").toBe(16);
    await show("10", "16");
    expect(box(BEA).value).toBe("16");
    expect(screen.text(), "the refusal is still said after the index was saved").not.toMatch(/type it again/);
  });

  it("N2 at 20, another phone's 18 arrives, the box cleared and 20 typed back: typing is typing, so it is refused once the same way", async () => {
    const bea = box(BEA);
    await enter(bea);
    await show("10", "18");
    await typeInto(bea, "");
    await typeInto(bea, "20");
    await leave(bea);
    await answerEveryOne();
    expect(club.held.get(BEA.id), "the 20 typed back over an 18 nobody saw was stored without a word").toBe(18);
    expect(box(BEA).value).toBe("18");
    expect(screen.text(), "the refusal is not said in the ruling's words").toMatch(typeItAgain(18, 20));
  });
});

/** The figure the oldest save waiting says its person saw, read through the one place that knows how (`seenIn`). */
const seenByTheNext = () => {
  expect(club.waiting.length, "nothing was sent, so what it saw cannot be read").toBeGreaterThan(0);
  return Number(seenIn((club.waiting[0] as Waiting).args, "handicap"));
};
/** Every figure the oldest save waiting says the club may hold, the newest first (R1): one, unless an answer was lost before it. */
const allSeenByTheNext = () => {
  expect(club.waiting.length, "nothing was sent, so what it saw cannot be read").toBeGreaterThan(0);
  return seenAll((club.waiting[0] as Waiting).args, "handicap").map(Number);
};
/** The answer never came back. `reached`: the club had run it first (it holds the figure); otherwise it never got there. */
const theAnswerLost = async (reached: boolean) => {
  const { args, fail } = club.waiting.shift() as Waiting;
  const [id, patch] = args as [string, { handicap: number }];
  if (reached) club.held.set(id, patch.handicap);
  fail(new TypeError("Failed to fetch"));
  await settled();
};

/*
 * A REFUSAL IS NEVER A FORCE (N6), AND A LOST ANSWER MEETS ANOTHER PHONE'S NEWER FIGURE (N1c). Fable's second read of the ruling,
 * 22 Dec 2026, section 4; the design, sections 0 (6) and 4.1. RED on main, at the first refusal it never makes. As for the prizes:
 * the press after a refusal travels with the figure the refusal named, and a resend after a lost answer with the figure first seen.
 * Since the Golf Product Lead's ruling of 23 Dec 2026 (R1), the resend says the club may hold its own lost 16 OR the 20 last known,
 * newest first; the 18 is neither, so the refusal stands (R2; its case 6).
 */
describe("a refused handicap is judged again against the figure the refusal named, and a lost answer is not sent over a newer one (N6, N1c)", () => {
  it("N6 refused naming 18; a third screen stores 19 while they are in the box; 16 typed again is refused naming 19; typed over the 19 then showing, it is saved", async () => {
    const bea = box(BEA);
    await enter(bea);
    await show("10", "18");
    await typeInto(bea, "16");
    await leave(bea);
    await answerEveryOne();
    expect(club.held.get(BEA.id), "16, typed over the 20 they saw, was stored over the 18 they never saw, without a word").toBe(18);
    expect(screen.text(), "the first refusal is not said in the ruling's words").toMatch(typeItAgain(18, 16));

    const again = box(BEA);
    await enter(again);
    await show("10", "19"); // a third screen, while the keyboard is in the box: it still shows the 18 the refusal named
    await typeInto(again, "16");
    await leave(again);
    expect(seenByTheNext(), "the press after a refusal does not travel with the 18 the refusal named").toBe(18);
    await answerEveryOne();
    expect(club.held.get(BEA.id), "the press after a refusal went through as a force, over a 19 nobody showed them").toBe(19);
    expect(box(BEA).value, "once refused again, the box shows an index the club does not hold").toBe("19");
    expect(screen.text(), "the second refusal does not name the 19 now held").toMatch(typeItAgain(19, 16));

    const third = box(BEA);
    await enter(third);
    await typeInto(third, "16");
    await leave(third);
    expect(seenByTheNext(), "typed over the 19 showing, the press does not say it saw 19").toBe(19);
    await answerEveryOne();
    expect(club.held.get(BEA.id), "typed over the 19 they could now see, it was still not saved").toBe(16);
  });

  for (const [variant, reached] of [
    ["the 16 had reached the club before the other phone's 18", true],
    ["the 16 never reached the club", false],
  ] as const) {
    it(`N1c 16 typed having seen 20 and its answer lost (${variant}); another phone stores 18; left untouched: sent again with the 20 seen, refused naming 18`, async () => {
      const bea = box(BEA);
      await enter(bea);
      await typeInto(bea, "16");
      await leave(bea);
      expect(beaWasSent(), "the 16 was never sent, so this proves nothing").toEqual([16]);
      await theAnswerLost(reached);
      await show("10", "18"); // the other phone's 18, on the screen that is up
      const once = beaWasSent().length;
      await enter(box(BEA));
      await leave(box(BEA)); // nothing typed
      expect(beaWasSent().slice(once), "a save whose answer was lost was dropped without a word").toEqual([16]);
      expect(allSeenByTheNext(), "the resend says it saw the 18 on the screen, which nobody typed over: the club cannot refuse it").not.toContain(18);
      expect(allSeenByTheNext(), "the resend does not say the club may hold its own lost 16 or the 20 last known (R1)").toEqual([16, 20]);
      await answerEveryOne();
      expect(club.held.get(BEA.id), "the lost 16, sent again, was stored over the 18 another phone saved after it").toBe(18);
      expect(box(BEA).value, "once refused, the box shows an index the club does not hold").toBe("18");
      expect(screen.text(), "the refusal is not said in the ruling's words").toMatch(typeItAgain(18, 16));
    });
  }
});

/*
 * A REFUSAL THAT IS NOT ABOUT ANOTHER SCREEN KEEPS WHAT WAS TYPED, AND SAYS ITS OWN WORDS ALONE (the Principal Engineer's review of
 * the fix, 23 Dec 2026, item 6; the Golf Product Lead's "Three sentences, 23 Dec", section 3). The twin of the prizes' U6. LOCKED is
 * this test's own stand-in for a lock's words, never the door's.
 */
describe("a refusal that is not about another screen keeps the handicap typed (review item 6; Golf, 23 Dec, section 3)", () => {
  const LOCKED = "Handicaps are locked while the round is under way. Ask the host to unlock them first.";

  it("U6c at 20, another phone's 18 arrives, 16 typed over the 20 still showing, and the club refuses it for a lock: the box keeps 16 and says the lock alone", async () => {
    const bea = box(BEA);
    await enter(bea);
    await show("10", "18");
    await typeInto(bea, "16");
    await leave(bea);
    expect(beaWasSent(), "the 16 was never sent, so this proves nothing").toEqual([16]);
    expect(seenByTheNext(), "STAGING: the press does not say it saw the 20, so the screen's 18 is no other figure").toBe(20);
    await answer({ ok: false, error: LOCKED }); // no figure named: refused for its lock, and the club holds 18 all the same
    expect(box(BEA).value, "a lock refusal threw away the 16 typed and put the club's figure in its place").toBe("16");
    expect(screen.text(), "the lock's own words are not said").toContain(LOCKED);
    expect(screen.text(), "beside a lock, the screen speaks of another screen or tells them to type it again").not.toMatch(/Changed to|type it again|You typed/);
  });
});
