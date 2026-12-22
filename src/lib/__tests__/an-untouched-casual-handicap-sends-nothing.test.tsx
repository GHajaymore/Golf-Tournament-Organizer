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
 * A HANDICAP BOX NOBODY TYPED IN SENDS NOTHING (D19-UNTOUCHED-BOX, hard cases written before the build; QA 19 Dec 2026, item 5a).
 *
 * A casual net round is played off the index in each player's box. Bea holds 20. Her box has the keyboard in it, and the screen
 * since says another phone made her 18 (her partner put it right on his own phone). She is left with nothing typed. Today the 20 the
 * box still shows is sent, and every hole of the round is given strokes off an index nobody chose: a wrong result.
 *
 * The ruling (`qa-places-open-faults-2026-12-19`, 5a): a box left without typing sends nothing when the screen has moved on, and
 * shows the new figure. Every row here is RED on main and its first failing line is that send. Controls, green on main:
 * `an-untouched-casual-handicap-sends-nothing-controls.test.tsx`.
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
/** React ends no press until every save begun beside it is answered, so none is left waiting for the next test. */
afterEach(async () => {
  while (club.waiting.length > 0) await answer({ ok: true });
  screen.close();
  vi.unstubAllGlobals();
});

describe("a handicap nobody typed is not sent over another phone's", () => {
  it("in Bea's box, another phone's 18 arrives, and the box is left with nothing typed: nothing is sent, and it shows 18", async () => {
    const bea = box(BEA);
    await enter(bea);
    await show("10", "18");
    await leave(bea);
    expect(beaWasSent(), "the 20 nobody typed was sent over the 18 another phone saved: the round is played off it").toEqual([]);
    expect(box(BEA).value, "the box left untouched does not show the index the round is played off").toBe("18");
  });

  it("12 typed for Ann and the keyboard moved on to Bea; that save's answer brings back another phone's 18 for Bea; Bea left untouched", async () => {
    const ann = box(ANN);
    await enter(ann);
    await typeInto(ann, "12");
    await leave(ann);
    const bea = box(BEA);
    await enter(bea);
    expect(club.sent, "Ann's 12 was never sent, so this proves nothing").toEqual([[ANN.id, 12]]);
    await answer({ ok: true });
    await show("12", "18");
    await leave(bea);
    expect(club.sent, "Bea's 20, which nobody typed, went after Ann's 12 and undid another phone's 18").toEqual([[ANN.id, 12]]);
    expect(box(BEA).value).toBe("18");
  });
});
