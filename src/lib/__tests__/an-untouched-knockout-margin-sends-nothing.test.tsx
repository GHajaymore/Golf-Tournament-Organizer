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
 * A KNOCKOUT'S RESULT BOX NOBODY TYPED IN SENDS NOTHING (D19-UNTOUCHED-BOX, hard cases written before the build; QA 19 Dec 2026, 5a).
 *
 * The first tie's result is stored as 3&2. The committee's box for it has the keyboard in it, and the screen since says the
 * result was put right to 2&1 on another phone (the match's own card said 2&1). The box is left with nothing typed. Today the 3&2
 * it still shows is sent, and the result sheet, the report and the draw all go back to a margin nobody now holds.
 *
 * The ruling (`qa-places-open-faults-2026-12-19`, 5a): a box left without typing sends nothing when the screen has moved on, and
 * shows the new figure. Every row here is RED on main and its first failing line is that send. Controls, green on main:
 * `an-untouched-knockout-margin-sends-nothing-controls.test.tsx`.
 */
const people: Player[] = ["Ann Zed", "Bob Zed", "Cal Zed", "Dee Zed"].map((name, i) => ({ id: `p${i + 1}`, name, handicap: i, seed: i + 1, groupId: null }));
const [first, second] = buildBracket("winners", people, {}).rounds[0].matches;
const nobody = buildBracket("consolation", [], {});
const draw = (winners: Record<string, string>, results: Record<string, string>) => (
  <BracketClient winners={buildBracket("winners", people, winners)} consolation={nobody} mainLabel="Main draw" secondLabel="Plate" seeded={[true, false]} results={results} />
);
/** Both ties decided: the first tie by its first player, the second by its first player. */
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
const show = async (winners: Record<string, string>, results: Record<string, string>) => {
  screen.show(draw(winners, results));
  await settled();
};
const margins = () => club.sent.filter(([what]) => what === "margin").map(([, key, margin]) => [key, margin]);

beforeEach(async () => {
  for (const list of [club.sent, club.waiting, club.reported]) list.length = 0;
  theClubAnswers(ALL_WELL);
  screen = await pressable(draw(BOTH, { [first.key]: "3&2", [second.key]: "4&3" }));
});
/** React ends no press until every save begun beside it is answered: one left waiting would keep the names shut. */
afterEach(async () => {
  while (club.waiting.length > 0) await answer({ ok: true });
  screen.close();
  vi.unstubAllGlobals();
});

describe("a knockout margin nobody typed is not sent over another phone's", () => {
  it("in the first tie's box, another phone's 2&1 arrives, and the box is left with nothing typed: nothing is sent, and it shows 2&1", async () => {
    const tie = box(first);
    await enter(tie);
    await show(BOTH, { [first.key]: "2&1", [second.key]: "4&3" });
    await leave(tie);
    expect(margins(), "the 3&2 nobody typed was sent over the 2&1 another phone saved").toEqual([]);
    expect(box(first).value, "the box left untouched does not show the result the club holds").toBe("2&1");
  });

  it("5&4 typed in the second tie and the keyboard moved on to the first; that save's answer brings back another phone's 2&1; the first left untouched", async () => {
    const other = box(second);
    await enter(other);
    await typeInto(other, "5&4");
    await leave(other);
    const tie = box(first);
    await enter(tie);
    expect(margins(), "the second tie's 5&4 was never sent, so this proves nothing").toEqual([[second.key, "5&4"]]);
    await answer({ ok: true });
    await show(BOTH, { [first.key]: "2&1", [second.key]: "5&4" });
    await leave(tie);
    expect(margins(), "the first tie's 3&2, which nobody typed, went after the 5&4 and undid another phone's 2&1").toEqual([[second.key, "5&4"]]);
    expect(box(first).value).toBe("2&1");
  });
});
