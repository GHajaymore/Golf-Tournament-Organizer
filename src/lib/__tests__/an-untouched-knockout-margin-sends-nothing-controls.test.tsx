import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Every press the draw sent, in order, and the answer to each, given by the test when it chooses. */
type Answer = { ok: boolean; error?: string };
const club = vi.hoisted(() => {
  const reported: unknown[] = [];
  // What React does with an error thrown on from a press. It is looked up as React loads, so it is given before anything is imported.
  (globalThis as { reportError?: (e: unknown) => void }).reportError = (e) => void reported.push(e);
  return {
    sent: [] as string[][],
    waiting: [] as { answer: (a: { ok: boolean; error?: string }) => void; fail: (e: unknown) => void }[],
    reported,
  };
});
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  useSearchParams: () => null,
}));
vi.mock("@/app/actions/tournament", () => {
  const held = (...press: string[]) => {
    club.sent.push(press);
    return new Promise<Answer>((answer, fail) => void club.waiting.push({ answer, fail }));
  };
  return {
    setBracketResult: (...asked: string[]) => held("margin", ...asked),
    setBracketWinner: (...asked: string[]) => held("winner", ...asked),
  };
});

import { BracketClient } from "@/components/BracketClient";
import { buildBracket } from "@/lib/domain/bracket";
import type { Player } from "@/lib/domain/types";
import { act, pressable, type Pressable } from "./pressable";
import { ALL_WELL, theClubAnswers } from "./the-press-check";

/**
 * CONTROLS FOR "A KNOCKOUT'S RESULT BOX NOBODY TYPED IN SENDS NOTHING" (D19-UNTOUCHED-BOX), green on main and after the cure.
 *
 * What the cure must not take away (QA 19 Dec 2026, 5a): a margin typed is sent; a box left as it was, with nobody else's change,
 * sends nothing; a box whose last answer was LOST is sent again when left untouched. The red rows are
 * `an-untouched-knockout-margin-sends-nothing.test.tsx`.
 */
const people: Player[] = ["Ann Zed", "Bob Zed", "Cal Zed", "Dee Zed"].map((name, i) => ({ id: `p${i + 1}`, name, handicap: i, seed: i + 1, groupId: null }));
const [first, second] = buildBracket("winners", people, {}).rounds[0].matches;
const nobody = buildBracket("consolation", [], {});
const draw = (winners: Record<string, string>, results: Record<string, string>) => (
  <BracketClient winners={buildBracket("winners", people, winners)} consolation={nobody} mainLabel="Main draw" secondLabel="Plate" seeded={[true, false]} results={results} />
);
const BOTH = { [first.key]: first.a.playerId!, [second.key]: second.a.playerId! };

let screen: Awaited<ReturnType<typeof pressable>>;
const box = (tie = first) =>
  screen.find(`the result box of ${tie.key}`, (n) => n.nodeName === "INPUT" && (n.getAttribute("aria-label") ?? "").startsWith(`Result of ${tie.a.name} v ${tie.b.name}`));
const aMoment = () => new Promise<void>((r) => void setTimeout(r, 0));
const settled = () => act(aMoment);
/** The keyboard goes into the box, and whatever the box does when it is entered has been done. */
const enter = async (el: Pressable) => {
  expect(el.disabled, "the box is shut, so nothing can be typed in it").toBe(false);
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
const show = async (winners: Record<string, string>, results: Record<string, string>) => {
  screen.show(draw(winners, results));
  await settled();
};
const firstSent = () => club.sent.filter(([what, key]) => what === "margin" && key === first.key).map(([, , margin]) => margin);

beforeEach(async () => {
  for (const list of [club.sent, club.waiting, club.reported]) list.length = 0;
  theClubAnswers(ALL_WELL);
  screen = await pressable(draw(BOTH, { [first.key]: "3&2", [second.key]: "4&3" }));
});
afterEach(async () => {
  while (club.waiting.length > 0) await answer({ ok: true });
  screen.close();
  vi.unstubAllGlobals();
});

describe("CONTROL: what a knockout's result box nobody typed in still does", () => {
  it("nobody else changed it: entered and left with nothing typed, nothing is sent and it still shows 3&2", async () => {
    const tie = box(first);
    await enter(tie);
    await leave(tie);
    expect(firstSent()).toEqual([]);
    expect(box(first).value).toBe("3&2");
  });

  it("they DID type: 5&4 typed after another phone's 2&1 arrived is sent", async () => {
    const tie = box(first);
    await enter(tie);
    await show(BOTH, { [first.key]: "2&1", [second.key]: "4&3" });
    await typeInto(tie, "5&4");
    await leave(tie);
    expect(firstSent(), "the margin typed was not sent").toEqual(["5&4"]);
  });

  it("the last answer was lost, and the screen since says 5&4: left again untouched, the 5&4 is sent again", async () => {
    const tie = box(first);
    await enter(tie);
    await typeInto(tie, "5&4");
    await leave(tie);
    await answerIsLost(); // the club may hold the 5&4, or not
    await show(BOTH, { [first.key]: "5&4", [second.key]: "4&3" }); // a screen drawn before that save landed can say 5&4 too
    await enter(box(first));
    await leave(box(first));
    expect(firstSent(), "a box whose answer was lost, left again, sent nothing").toEqual(["5&4", "5&4"]);
  });
});
