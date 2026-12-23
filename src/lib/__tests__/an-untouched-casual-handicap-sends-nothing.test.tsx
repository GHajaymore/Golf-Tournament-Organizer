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
import { seenIn } from "./a-press-says-what-it-saw";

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
  const seen = seenIn(args, "handicap");
  if (seen === undefined || Number(seen) === now || patch.handicap === now) {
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
