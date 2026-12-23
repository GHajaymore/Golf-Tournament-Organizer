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
 * CONTROLS FOR "A HANDICAP BOX NOBODY TYPED IN SENDS NOTHING" (D19-UNTOUCHED-BOX), green on main and green after the cure.
 *
 * What the cure must not take away (QA 19 Dec 2026, 5a; the Golf Product Lead's ruling of 22 Dec 2026): a figure typed is sent; a
 * box left as it was, with nobody else's change, sends nothing; a box whose last answer was LOST is sent again when left untouched
 * ("Leave the box again to send it"), and the club answers that resend Saved (rule 4); a figure typed when the box ALREADY showed the
 * other phone's is a plain edit and saves. The red rows are `an-untouched-casual-handicap-sends-nothing.test.tsx`; the club here
 * answers as it does there.
 */
const ANN = { id: "p1", name: "Ann Zed" };
const BEA = { id: "p2", name: "Bea Zed" };
const panel = (ann: string, bea: string) => (
  <CasualRoundPanel bare stageId="s1" holes={18} scoringBasis="net" players={[{ ...ANN, handicap: ann }, { ...BEA, handicap: bea }]} />
);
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
const answerIsLost = async () => {
  club.waiting.shift()!.fail(new TypeError("Failed to fetch"));
  await settled();
};
/** The club ran it, and its answer never came back. */
const storedAndTheAnswerLost = async () => {
  const { args, fail } = club.waiting.shift() as Waiting;
  const [id, patch] = args as [string, { handicap: number }];
  club.held.set(id, patch.handicap);
  fail(new TypeError("Failed to fetch"));
  await settled();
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
afterEach(async () => {
  while (club.waiting.length > 0) await answer({ ok: true });
  screen.close();
  vi.unstubAllGlobals();
});

describe("CONTROL: what a handicap box nobody typed in still does", () => {
  it("CC1 nobody else changed it: entered and left with nothing typed, nothing is sent and it still shows 20", async () => {
    const bea = box(BEA);
    await enter(bea);
    await leave(bea);
    expect(beaWasSent()).toEqual([]);
    expect(box(BEA).value).toBe("20");
  });

  it("CC2a the box already showed another phone's 18 when they typed: their 16 is sent and saved, and nothing is refused", async () => {
    await show("10", "18");
    expect(box(BEA).value, "CONTROL: the box did not show the other phone's 18 before they typed, so this is the other case").toBe("18");
    const bea = box(BEA);
    await enter(bea);
    await typeInto(bea, "16");
    await leave(bea);
    expect(beaWasSent(), "the index typed was not sent").toEqual([16]);
    while (club.waiting.length > 0) await answerAsTheClub();
    expect(club.held.get(BEA.id), "an index typed over the one the box showed was refused").toBe(16);
    expect(screen.text(), "a plain edit is spoken of as somebody else's change").not.toMatch(/on another screen/);
  });

  it("CC3 the last answer was lost, and the screen since says 16: left again untouched, the 16 is sent again, as its words say", async () => {
    const bea = box(BEA);
    await enter(bea);
    await typeInto(bea, "16");
    await leave(bea);
    await answerIsLost(); // the club may hold the 16, or not
    await show("10", "16"); // a screen drawn before that save landed can say 16 too: it settles nothing
    await enter(bea);
    await leave(bea);
    expect(beaWasSent(), "a box whose answer was lost, left again as its words say, sent nothing").toEqual([16, 16]);
  });

  it("N1 16 typed, the club stored it and the answer was lost; left again untouched, it is sent again and answered Saved, never refused", async () => {
    const bea = box(BEA);
    await enter(bea);
    await typeInto(bea, "16");
    await leave(bea);
    await storedAndTheAnswerLost();
    await enter(box(BEA));
    await leave(box(BEA));
    expect(beaWasSent(), "a box whose answer was lost, left again as its words say, sent nothing").toEqual([16, 16]);
    while (club.waiting.length > 0) await answerAsTheClub();
    expect(club.held.get(BEA.id)).toBe(16);
    expect(screen.text(), "the person's own lost save was refused on the retry").not.toMatch(/type it again/);
  });
});
