import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Every press the draw sent, in order, and the answer to each, given by the test when it chooses. */
type Answer = { ok: boolean; error?: string };
type Waiting = { what: string; args: unknown[]; answer: (a: Answer) => void; fail: (e: unknown) => void };
const club = vi.hoisted(() => {
  const reported: unknown[] = [];
  // What React does with an error thrown on from a press. It is looked up as React loads, so it is given before anything is imported.
  (globalThis as { reportError?: (e: unknown) => void }).reportError = (e) => void reported.push(e);
  return {
    sent: [] as string[][],
    /** What the club holds, tie by tie: the screen's results as it is drawn, and every margin it has said yes to. */
    held: new Map<string, string>(),
    waiting: [] as { what: string; args: unknown[]; answer: (a: { ok: boolean; error?: string }) => void; fail: (e: unknown) => void }[],
    reported,
  };
});
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  useSearchParams: () => null,
}));
vi.mock("@/app/actions/tournament", () => {
  const held = (what: string, args: unknown[]) => {
    club.sent.push([what, ...args.slice(0, 3).map(String)]);
    return new Promise<Answer>((answer, fail) => void club.waiting.push({ what, args, answer, fail }));
  };
  return {
    setBracketResult: (...args: unknown[]) => held("margin", args),
    setBracketWinner: (...args: unknown[]) => held("winner", args),
  };
});

import { BracketClient } from "@/components/BracketClient";
import { buildBracket } from "@/lib/domain/bracket";
import type { Player } from "@/lib/domain/types";
import { act, pressable, type Pressable } from "./pressable";
import { ALL_WELL, theClubAnswers } from "./the-press-check";
import { seenIn } from "./a-press-says-what-it-saw";

/**
 * CONTROLS FOR "A KNOCKOUT'S RESULT BOX NOBODY TYPED IN SENDS NOTHING" (D19-UNTOUCHED-BOX), green on main and after the cure.
 *
 * What the cure must not take away (QA 19 Dec 2026, 5a; the Golf Product Lead's ruling of 22 Dec 2026): a margin typed is sent; a
 * box left as it was, with nobody else's change, sends nothing; a box whose last answer was LOST is sent again when left untouched,
 * and the club answers that resend Saved (rule 4); a margin typed when the box ALREADY showed the other phone's is a plain edit and
 * saves. The red rows are `an-untouched-knockout-margin-sends-nothing.test.tsx`; the club here answers as it does there.
 */
const people: Player[] = ["Ann Zed", "Bob Zed", "Cal Zed", "Dee Zed"].map((name, i) => ({ id: `p${i + 1}`, name, handicap: i, seed: i + 1, groupId: null }));
const [first, second] = buildBracket("winners", people, {}).rounds[0].matches;
const nobody = buildBracket("consolation", [], {});
const draw = (winners: Record<string, string>, results: Record<string, string>) => (
  <BracketClient winners={buildBracket("winners", people, winners)} consolation={nobody} mainLabel="Main draw" secondLabel="Plate" seeded={[true, false]} results={results} />
);
const BOTH = { [first.key]: first.a.playerId!, [second.key]: second.a.playerId! };
const refusedOver = (now: string, typed: string) => `Changed to ${now} on another screen. You typed ${typed}: type it again to replace it.`;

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
/** The oldest press waiting, answered as the club must answer it. A winner pressed is answered yes. */
const answerAsTheClub = async () => {
  const { what, args, answer: say } = club.waiting.shift() as Waiting;
  if (what !== "margin") {
    say({ ok: true });
    await settled();
    return;
  }
  const [key, result] = args.map(String);
  const now = club.held.get(key) ?? "";
  const seen = seenIn(args, "result");
  if (seen === undefined || String(seen) === now || result === now) {
    club.held.set(key, result);
    say({ ok: true });
  } else say({ ok: false, error: refusedOver(now, result) });
  await settled();
};
const answerIsLost = async () => {
  club.waiting.shift()!.fail(new TypeError("Failed to fetch"));
  await settled();
};
/** The club ran it, and its answer never came back. */
const storedAndTheAnswerLost = async () => {
  const { args, fail } = club.waiting.shift() as Waiting;
  const [key, result] = args.map(String);
  club.held.set(key, result);
  fail(new TypeError("Failed to fetch"));
  await settled();
};
const show = async (winners: Record<string, string>, results: Record<string, string>) => {
  for (const [key, result] of Object.entries(results)) club.held.set(key, result);
  screen.show(draw(winners, results));
  await settled();
};
const firstSent = () => club.sent.filter(([what, key]) => what === "margin" && key === first.key).map(([, , margin]) => margin);

beforeEach(async () => {
  for (const list of [club.sent, club.waiting, club.reported]) list.length = 0;
  club.held.clear();
  theClubAnswers(ALL_WELL);
  club.held.set(first.key, "3&2");
  club.held.set(second.key, "4&3");
  screen = await pressable(draw(BOTH, { [first.key]: "3&2", [second.key]: "4&3" }));
});
afterEach(async () => {
  while (club.waiting.length > 0) await answer({ ok: true });
  screen.close();
  vi.unstubAllGlobals();
});

describe("CONTROL: what a knockout's result box nobody typed in still does", () => {
  it("KC1 nobody else changed it: entered and left with nothing typed, nothing is sent and it still shows 3&2", async () => {
    const tie = box(first);
    await enter(tie);
    await leave(tie);
    expect(firstSent()).toEqual([]);
    expect(box(first).value).toBe("3&2");
  });

  it("KC2a the box already showed another phone's 2&1 when they typed: their 5&4 is sent and saved, and nothing is refused", async () => {
    await show(BOTH, { [first.key]: "2&1", [second.key]: "4&3" });
    expect(box(first).value, "CONTROL: the box did not show the other phone's 2&1 before they typed, so this is the other case").toBe("2&1");
    const tie = box(first);
    await enter(tie);
    await typeInto(tie, "5&4");
    await leave(tie);
    expect(firstSent(), "the margin typed was not sent").toEqual(["5&4"]);
    while (club.waiting.length > 0) await answerAsTheClub();
    expect(club.held.get(first.key), "a margin typed over the one the box showed was refused").toBe("5&4");
    expect(screen.text(), "a plain edit is spoken of as somebody else's change").not.toMatch(/on another screen/);
  });

  it("KC3 the last answer was lost, and the screen since says 5&4: left again untouched, the 5&4 is sent again", async () => {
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

  it("N1 5&4 typed, the club stored it and the answer was lost; left again untouched, it is sent again and answered Saved, never refused", async () => {
    const tie = box(first);
    await enter(tie);
    await typeInto(tie, "5&4");
    await leave(tie);
    await storedAndTheAnswerLost();
    await enter(box(first));
    await leave(box(first));
    expect(firstSent(), "a box whose answer was lost, left again, sent nothing").toEqual(["5&4", "5&4"]);
    while (club.waiting.length > 0) await answerAsTheClub();
    expect(club.held.get(first.key)).toBe("5&4");
    expect(screen.text(), "the committee's own lost save was refused on the retry").not.toMatch(/type it again/);
  });
});
