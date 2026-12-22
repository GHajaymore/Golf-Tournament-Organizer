import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Every handicap the panel sent, in order, and the answer to each, given by the test when it chooses. */
type Answer = { ok: boolean; error?: string };
const club = vi.hoisted(() => {
  const reported: unknown[] = [];
  // What React does with an error thrown on from a press. It is looked up as React loads, so it is given before anything is imported.
  (globalThis as { reportError?: (e: unknown) => void }).reportError = (e) => void reported.push(e);
  return {
    sent: [] as [string, number][],
    waiting: [] as { answer: (a: { ok: boolean; error?: string }) => void; fail: (e: unknown) => void }[],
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
  const updateSignup = (id: string, patch: { handicap: number }) => {
    club.sent.push([id, patch.handicap]);
    return new Promise<Answer>((answer, fail) => void club.waiting.push({ answer, fail }));
  };
  return { setStageHoles: done, setStageScoringBasis: done, removeSignup: done, updateSignup };
});

import { CasualRoundPanel } from "@/components/CasualRoundPanel";
import { act, pressable, type Pressable } from "./pressable";
import { ALL_WELL, theClubAnswers } from "./the-press-check";

/**
 * CONTROLS FOR "A HANDICAP BOX NOBODY TYPED IN SENDS NOTHING" (D19-UNTOUCHED-BOX), green on main and green after the cure.
 *
 * What the cure must not take away (QA 19 Dec 2026, 5a): a figure typed is sent; a box left as it was, with nobody else's change,
 * sends nothing; a box whose last answer was LOST is sent again when left untouched ("Leave the box again to send it"). The red rows
 * are `an-untouched-casual-handicap-sends-nothing.test.tsx`.
 */
const ANN = { id: "p1", name: "Ann Zed" };
const BEA = { id: "p2", name: "Bea Zed" };
const panel = (ann: string, bea: string) => (
  <CasualRoundPanel bare stageId="s1" holes={18} scoringBasis="net" players={[{ ...ANN, handicap: ann }, { ...BEA, handicap: bea }]} />
);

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
const answerIsLost = async () => {
  club.waiting.shift()!.fail(new TypeError("Failed to fetch"));
  await settled();
};
const show = async (ann: string, bea: string) => {
  screen.show(panel(ann, bea));
  await settled();
};
const beaWasSent = () => club.sent.filter(([id]) => id === BEA.id).map(([, figure]) => figure);

beforeEach(async () => {
  for (const list of [club.sent, club.waiting, club.reported]) list.length = 0;
  theClubAnswers(ALL_WELL);
  screen = await pressable(panel("10", "20"));
});
afterEach(async () => {
  while (club.waiting.length > 0) await answer({ ok: true });
  screen.close();
  vi.unstubAllGlobals();
});

describe("CONTROL: what a handicap box nobody typed in still does", () => {
  it("nobody else changed it: entered and left with nothing typed, nothing is sent and it still shows 20", async () => {
    const bea = box(BEA);
    await enter(bea);
    await leave(bea);
    expect(beaWasSent()).toEqual([]);
    expect(box(BEA).value).toBe("20");
  });

  it("they DID type: 16 typed after another phone's 18 arrived is sent", async () => {
    const bea = box(BEA);
    await enter(bea);
    await show("10", "18");
    await typeInto(bea, "16");
    await leave(bea);
    expect(beaWasSent(), "the index typed was not sent").toEqual([16]);
  });

  it("the last answer was lost, and the screen since says 16: left again untouched, the 16 is sent again, as its words say", async () => {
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
});
