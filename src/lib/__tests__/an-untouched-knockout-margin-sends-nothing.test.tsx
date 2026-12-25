import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Every press the draw sent, in order, and the answer to each, given by the test when it chooses. */
type Answer = { ok: boolean; error?: string; changed?: { result: string } };
type Waiting = { what: string; args: unknown[]; answer: (a: Answer) => void; fail: (e: unknown) => void };
const club = vi.hoisted(() => {
  const reported: unknown[] = [];
  // What React does with an error thrown on from a press. It is looked up as React loads, so it is given before anything is imported.
  (globalThis as { reportError?: (e: unknown) => void }).reportError = (e) => void reported.push(e);
  return {
    sent: [] as string[][],
    /** What the club holds, tie by tie: the screen's results as it is drawn, and every margin it has said yes to. */
    held: new Map<string, string>(),
    waiting: [] as { what: string; args: unknown[]; answer: (a: { ok: boolean; error?: string; changed?: { result: string } }) => void; fail: (e: unknown) => void }[],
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
import { seenAll, seenIn } from "./a-press-says-what-it-saw";

/**
 * A KNOCKOUT'S RESULT BOX NOBODY TYPED IN SENDS NOTHING, AND ONE TYPED OVER A RESULT NOBODY SAW IS REFUSED ONCE (D19-UNTOUCHED-BOX;
 * hard cases written before the build; QA 19 Dec 2026, 5a; the Golf Product Lead's ruling of 22 Dec 2026).
 *
 * The first tie's result is stored as 3&2. The committee's box for it has the keyboard in it, and the screen since says the result
 * was put right to 2&1 on another phone (the match's own card said 2&1).
 *
 *   Left with nothing typed (Q1, Q4): nothing is sent, the box shows 2&1, and the line beside it says
 *   "Changed to 2&1 on another screen."
 *   5&4 typed over the 3&2 the box still showed (Q2): refused once; the box shows 2&1 and the line says
 *   "Changed to 2&1 on another screen. You typed 5&4: type it again to replace it." Typed again, it is saved.
 *   Cleared and 3&2 typed back (Q3): refused the same way.
 *
 * Today the 3&2 nobody typed is sent, and a result typed over one nobody saw is stored without a word: the result sheet, the report
 * and the draw go back to a margin nobody now holds. Every row here is RED on main and its first failing line is that. Controls,
 * green on main: `an-untouched-knockout-margin-sends-nothing-controls.test.tsx`. The club here answers `setBracketResult` as the
 * ruling says it must (see the head of `an-untouched-prize-amount-sends-nothing.test.tsx`).
 */
const people: Player[] = ["Ann Zed", "Bob Zed", "Cal Zed", "Dee Zed"].map((name, i) => ({ id: `p${i + 1}`, name, handicap: i, seed: i + 1, groupId: null }));
const [first, second] = buildBracket("winners", people, {}).rounds[0].matches;
const nobody = buildBracket("consolation", [], {});
const draw = (winners: Record<string, string>, results: Record<string, string>) => (
  <BracketClient winners={buildBracket("winners", people, winners)} consolation={nobody} mainLabel="Main draw" secondLabel="Plate" seeded={[true, false]} results={results} />
);
/** Both ties decided: the first tie by its first player, the second by its first player. */
const BOTH = { [first.key]: first.a.playerId!, [second.key]: second.a.playerId! };
const changedOnAnotherScreen = (now: string) => new RegExp(`Changed to ${now} on another screen\\.`);
const typeItAgain = (now: string, typed: string) => new RegExp(`Changed to ${now} on another screen\\. You typed ${typed}: type it again to replace it\\.`);
/** What the club says of a margin typed, or cleared, over one its person never saw: none is "no margin", for the winner stands (Golf, 24 Dec 2026, seventeenth sheet, 3a to 3c). */
const refusedOver = (now: string, typed: string) =>
  `Changed to ${now || "no margin"} on another screen. ${typed ? `You typed ${typed}: type` : "You cleared it: clear"} it again to replace it.`;
/** And of one that does not say what it saw (the same sheet, 1): no page of ours may ever meet it, so a row that did would fail. */
const OUT_OF_DATE = "This page is out of date, so nothing was recorded. Reload it to see the draw as it is.";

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
  // Every result the press says the club may hold (R1); judged as seen if the club holds any of them (R2, Golf, 23 Dec 2026).
  const seen = seenAll(args, "result").filter((s) => s !== undefined);
  if (seen.length === 0) say({ ok: false, error: OUT_OF_DATE });
  else if (seen.some((s) => String(s) === now) || result === now) {
    club.held.set(key, result);
    say({ ok: true });
  } else say({ ok: false, error: refusedOver(now, result), changed: { result: now } });
  await settled();
};
const answerEveryOne = async () => {
  while (club.waiting.length > 0) await answerAsTheClub();
};
const show = async (winners: Record<string, string>, results: Record<string, string>) => {
  for (const [key, result] of Object.entries(results)) club.held.set(key, result);
  screen.show(draw(winners, results));
  await settled();
};
const margins = () => club.sent.filter(([what]) => what === "margin").map(([, key, margin]) => [key, margin]);

beforeEach(async () => {
  for (const list of [club.sent, club.waiting, club.reported]) list.length = 0;
  club.held.clear();
  theClubAnswers(ALL_WELL);
  club.held.set(first.key, "3&2");
  club.held.set(second.key, "4&3");
  screen = await pressable(draw(BOTH, { [first.key]: "3&2", [second.key]: "4&3" }));
});
/** React ends no press until every save begun beside it is answered: one left waiting would keep the names shut. */
afterEach(async () => {
  while (club.waiting.length > 0) await answer({ ok: true });
  screen.close();
  vi.unstubAllGlobals();
});

describe("a knockout margin nobody typed is not sent over another phone's, and says so", () => {
  it("K1 in the first tie's box, another phone's 2&1 arrives, and the box is left with nothing typed: nothing is sent, it shows 2&1, and says so", async () => {
    const tie = box(first);
    await enter(tie);
    await show(BOTH, { [first.key]: "2&1", [second.key]: "4&3" });
    await leave(tie);
    expect(margins(), "the 3&2 nobody typed was sent over the 2&1 another phone saved").toEqual([]);
    expect(box(first).value, "the box left untouched does not show the result the club holds").toBe("2&1");
    expect(screen.text(), "nothing beside the box says the 2&1 came from another screen").toMatch(changedOnAnotherScreen("2&1"));
  });

  it("K2 5&4 typed in the second tie and the keyboard moved on to the first; that save's answer brings back another phone's 2&1; the first left untouched", async () => {
    const other = box(second);
    await enter(other);
    await typeInto(other, "5&4");
    await leave(other);
    const tie = box(first);
    await enter(tie);
    expect(margins(), "the second tie's 5&4 was never sent, so this proves nothing").toEqual([[second.key, "5&4"]]);
    await answerAsTheClub();
    await show(BOTH, { [first.key]: "2&1", [second.key]: "5&4" });
    await leave(tie);
    expect(margins(), "the first tie's 3&2, which nobody typed, went after the 5&4 and undid another phone's 2&1").toEqual([[second.key, "5&4"]]);
    expect(box(first).value).toBe("2&1");
    expect(screen.text(), "nothing beside the first tie says the 2&1 came from another screen").toMatch(changedOnAnotherScreen("2&1"));
  });
});

describe("a margin typed over a result that changed while they were in the box is refused once (Q2, Q3)", () => {
  it("KC2b at 3&2, another phone's 2&1 arrives, 5&4 typed over the 3&2 still showing: refused once, the box shows 2&1, and says so; typed again, 5&4 is saved", async () => {
    const tie = box(first);
    await enter(tie);
    await show(BOTH, { [first.key]: "2&1", [second.key]: "4&3" });
    await typeInto(tie, "5&4");
    await leave(tie);
    await answerEveryOne();
    expect(club.held.get(first.key), "5&4, typed over the 3&2 they saw, was stored over the 2&1 they never saw, without a word").toBe("2&1");
    expect(box(first).value, "once left, the box shows a result the club does not hold").toBe("2&1");
    expect(screen.text(), "the refusal is not said beside the box in the ruling's words").toMatch(typeItAgain("2&1", "5&4"));

    const again = box(first);
    await enter(again);
    await typeInto(again, "5&4");
    await leave(again);
    await answerEveryOne();
    expect(club.held.get(first.key), "typed again over the result they could see, it was still not saved").toBe("5&4");
    await show(BOTH, { [first.key]: "5&4", [second.key]: "4&3" });
    expect(box(first).value).toBe("5&4");
    expect(screen.text(), "the refusal is still said after the result was saved").not.toMatch(/type it again/);
  });

  it("N2 at 3&2, another phone's 2&1 arrives, the box cleared and 3&2 typed back: typing is typing, so it is refused once the same way", async () => {
    const tie = box(first);
    await enter(tie);
    await show(BOTH, { [first.key]: "2&1", [second.key]: "4&3" });
    await typeInto(tie, "");
    await typeInto(tie, "3&2");
    await leave(tie);
    await answerEveryOne();
    expect(club.held.get(first.key), "the 3&2 typed back over a 2&1 nobody saw was stored without a word").toBe("2&1");
    expect(box(first).value).toBe("2&1");
    expect(screen.text(), "the refusal is not said in the ruling's words").toMatch(typeItAgain("2&1", "3&2"));
  });

  it("N2b the box cleared and 3&2 typed back FIRST, and another phone's 2&1 arrives after, before it is left: still typed, so it is refused once the same way", async () => {
    const tie = box(first);
    await enter(tie);
    await typeInto(tie, "");
    await typeInto(tie, "3&2");
    await show(BOTH, { [first.key]: "2&1", [second.key]: "4&3" });
    await leave(tie);
    expect(margins(), "the typing was forgotten when the draw was drawn again round the box").toEqual([[first.key, "3&2"]]);
    await answerEveryOne();
    expect(club.held.get(first.key)).toBe("2&1");
    expect(box(first).value).toBe("2&1");
    expect(screen.text(), "the refusal is not said in the ruling's words").toMatch(typeItAgain("2&1", "3&2"));
  });
});

/*
 * A COLLEAGUE EMPTIED IT (Golf Product Lead, 24 Dec 2026, seventeenth sheet, 3b). The word is "no margin", never "no result": on a draw
 * that says her win is gone. The line once read "Changed to  on another screen."
 */
describe("a margin taken off on another screen while they were in its box is called no margin", () => {
  it.each([
    { row: "emptied", now: "", says: "Changed to no margin on another screen." },
    { row: "CONTROL changed to 2&1", now: "2&1", says: "Changed to 2&1 on another screen." },
  ])("3b the 3&2 is $row, and the box is left with nothing typed: nothing is sent, the box shows what is held, and it is said", async ({ now, says }) => {
    const tie = box(first);
    await enter(tie);
    await show(BOTH, { [first.key]: now, [second.key]: "4&3" });
    await leave(tie);
    expect(margins()).toEqual([]);
    expect(box(first).value).toBe(now);
    expect(screen.text()).toContain(says);
    expect(screen.text(), "her win stands").not.toMatch(/no result/i);
  });

  it("3b the 3&2 is emptied, and 2&1 typed over the 3&2 still showing: refused once, the box is empty, and it is said; typed again, 2&1 is saved", async () => {
    const tie = box(first);
    await enter(tie);
    await show(BOTH, { [first.key]: "", [second.key]: "4&3" });
    await typeInto(tie, "2&1");
    await leave(tie);
    await answerEveryOne();
    expect(club.held.get(first.key), "2&1 was stored over an emptied box nobody showed them").toBe("");
    expect(box(first).value, "once refused, the box shows a margin the club does not hold").toBe("");
    expect(screen.text()).toContain("Changed to no margin on another screen. You typed 2&1: type it again to replace it.");

    const again = box(first);
    await enter(again);
    await typeInto(again, "2&1");
    await leave(again);
    await answerEveryOne();
    expect(club.held.get(first.key), "typed again over the empty box they could see, it was still not saved").toBe("2&1");
  });
});

/** The margin the oldest margin press waiting says its person saw, read through the one place that knows how (`seenIn`). */
const seenByTheNextMargin = () => {
  const next = club.waiting.find((w) => w.what === "margin");
  expect(next, "no margin was sent, so what it saw cannot be read").toBeDefined();
  const seen = seenIn((next as Waiting).args, "result");
  return seen === undefined ? undefined : String(seen);
};
/** Every result the oldest margin press waiting says the club may hold, the newest first (R1): one, unless an answer was lost. */
const allSeenByTheNextMargin = () => {
  const next = club.waiting.find((w) => w.what === "margin");
  expect(next, "no margin was sent, so what it saw cannot be read").toBeDefined();
  return seenAll((next as Waiting).args, "result").map(String);
};
/** The oldest margin press's answer never came back. `reached`: the club had run it first; otherwise it never got there. */
const theMarginsAnswerLost = async (reached: boolean) => {
  const at = club.waiting.findIndex((w) => w.what === "margin");
  expect(at, "no margin was sent, so no answer can be lost").toBeGreaterThanOrEqual(0);
  const [{ args, fail }] = club.waiting.splice(at, 1) as Waiting[];
  const [key, result] = args.map(String);
  if (reached) club.held.set(key, result);
  fail(new TypeError("Failed to fetch"));
  await settled();
};
const firstTieSent = () => margins().filter(([key]) => key === first.key).map(([, margin]) => margin);

/*
 * A REFUSAL IS NEVER A FORCE (N6), AND A LOST ANSWER MEETS ANOTHER PHONE'S NEWER RESULT (N1c). Fable's second read of the ruling,
 * 22 Dec 2026, section 4; the design, sections 0 (6) and 4.1. RED on main, at the first refusal it never makes. As for the prizes:
 * the press after a refusal travels with the result the refusal named, and a resend after a lost answer with the result first seen.
 * Since the Golf Product Lead's ruling of 23 Dec 2026 (R1), the resend says the club may hold its own lost 5&4 OR the 3&2 last
 * known, newest first; the 2&1 is neither, so the refusal stands (R2; its case 6).
 * 4&2 is a margin a match can end on (three up with three to play, the 16th won).
 */
describe("a refused margin is judged again against the result the refusal named, and a lost answer is not sent over a newer one (N6, N1c)", () => {
  it("N6 refused naming 2&1; a third screen stores 4&2 while they are in the box; 5&4 typed again is refused naming 4&2; typed over the 4&2 then showing, it is saved", async () => {
    const tie = box(first);
    await enter(tie);
    await show(BOTH, { [first.key]: "2&1", [second.key]: "4&3" });
    await typeInto(tie, "5&4");
    await leave(tie);
    await answerEveryOne();
    expect(club.held.get(first.key), "5&4, typed over the 3&2 they saw, was stored over the 2&1 they never saw, without a word").toBe("2&1");
    expect(screen.text(), "the first refusal is not said in the ruling's words").toMatch(typeItAgain("2&1", "5&4"));

    const again = box(first);
    await enter(again);
    await show(BOTH, { [first.key]: "4&2", [second.key]: "4&3" }); // a third screen, while the keyboard is in the box
    await typeInto(again, "5&4");
    await leave(again);
    expect(seenByTheNextMargin(), "the press after a refusal does not travel with the 2&1 the refusal named").toBe("2&1");
    await answerEveryOne();
    expect(club.held.get(first.key), "the press after a refusal went through as a force, over a 4&2 nobody showed them").toBe("4&2");
    expect(box(first).value, "once refused again, the box shows a result the club does not hold").toBe("4&2");
    expect(screen.text(), "the second refusal does not name the 4&2 now held").toMatch(typeItAgain("4&2", "5&4"));

    const third = box(first);
    await enter(third);
    await typeInto(third, "5&4");
    await leave(third);
    expect(seenByTheNextMargin(), "typed over the 4&2 showing, the press does not say it saw 4&2").toBe("4&2");
    await answerEveryOne();
    expect(club.held.get(first.key), "typed over the 4&2 they could now see, it was still not saved").toBe("5&4");
  });

  for (const [variant, reached] of [
    ["the 5&4 had reached the club before the other phone's 2&1", true],
    ["the 5&4 never reached the club", false],
  ] as const) {
    it(`N1c 5&4 typed having seen 3&2 and its answer lost (${variant}); another phone stores 2&1; left untouched: sent again with the 3&2 seen, refused naming 2&1`, async () => {
      const tie = box(first);
      await enter(tie);
      await typeInto(tie, "5&4");
      await leave(tie);
      expect(firstTieSent(), "the 5&4 was never sent, so this proves nothing").toEqual(["5&4"]);
      await theMarginsAnswerLost(reached);
      await show(BOTH, { [first.key]: "2&1", [second.key]: "4&3" }); // the other phone's 2&1, on the screen that is up
      const once = firstTieSent().length;
      await enter(box(first));
      await leave(box(first)); // nothing typed
      expect(firstTieSent().slice(once), "a save whose answer was lost was dropped without a word").toEqual(["5&4"]);
      expect(allSeenByTheNextMargin(), "the resend says it saw the 2&1 on the screen, which nobody typed over: the club cannot refuse it").not.toContain("2&1");
      expect(allSeenByTheNextMargin(), "the resend does not say the club may hold its own lost 5&4 or the 3&2 last known (R1)").toEqual(["5&4", "3&2"]);
      await answerEveryOne();
      expect(club.held.get(first.key), "the lost 5&4, sent again, was stored over the 2&1 another phone saved after it").toBe("2&1");
      expect(box(first).value, "once refused, the box shows a result the club does not hold").toBe("2&1");
      expect(screen.text(), "the refusal is not said in the ruling's words").toMatch(typeItAgain("2&1", "5&4"));
    });
  }
});

/*
 * A REFUSAL THAT IS NOT ABOUT ANOTHER SCREEN KEEPS WHAT WAS TYPED, AND SAYS ITS OWN WORDS ALONE (the Principal Engineer's review of
 * the fix, 23 Dec 2026, item 6; the Golf Product Lead's "Three sentences, 23 Dec", section 3). The twin of the prizes' U6. LOCKED is
 * this test's own stand-in for a lock's words, never the door's.
 */
describe("a refusal that is not about another screen keeps the margin typed (review item 6; Golf, 23 Dec, section 3)", () => {
  const LOCKED = "Results are locked while the draw is being checked. Ask the organizer to unlock them first.";

  it("U6d at 3&2, another phone's 2&1 arrives, 5&4 typed over the 3&2 still showing, and the club refuses it for a lock: the box keeps 5&4 and says the lock alone", async () => {
    const tie = box(first);
    await enter(tie);
    await show(BOTH, { [first.key]: "2&1", [second.key]: "4&3" });
    await typeInto(tie, "5&4");
    await leave(tie);
    expect(firstTieSent(), "the 5&4 was never sent, so this proves nothing").toEqual(["5&4"]);
    expect(seenByTheNextMargin(), "STAGING: the press does not say it saw the 3&2, so the screen's 2&1 is no other result").toBe("3&2");
    // No result named: refused for its lock, and the club holds 2&1 all the same. Only the margin's press is answered so.
    const at = club.waiting.findIndex((w) => w.what === "margin");
    const [margin] = club.waiting.splice(at, 1) as Waiting[];
    margin.answer({ ok: false, error: LOCKED });
    await settled();
    expect(box(first).value, "a lock refusal threw away the 5&4 typed and put the club's result in its place").toBe("5&4");
    expect(screen.text(), "the lock's own words are not said").toContain(LOCKED);
    expect(screen.text(), "beside a lock, the screen speaks of another screen or tells them to type it again").not.toMatch(/Changed to|type it again|You typed/);
  });
});

/* 3&2 is in; 2&1 typed and left, 1 up typed and left before it is answered (Golf, 24 Dec 2026, seventeenth sheet, 3d). */
describe("a second margin left before the first is answered", () => {
  const twoQuickly = async () => {
    for (const margin of ["2&1", "1 up"]) {
      await enter(box(first));
      await typeInto(box(first), margin);
      await leave(box(first));
    }
    expect(firstTieSent(), "STAGING").toEqual(["2&1"]);
  };

  it.each([
    { row: "never reached the club", first: () => theMarginsAnswerLost(false) },
    { row: "was refused as busy", first: () => answer({ ok: false, error: "The tournament is busy." }) },
  ])("the first $row: the second is kept, and another screen is never said", async ({ first: firstEnds }) => {
    await twoQuickly();
    await firstEnds();
    await answerEveryOne();
    expect([club.held.get(first.key), box(first).value], "1 up, typed over the 3&2 that is in, was refused").toEqual(["1 up", "1 up"]);
    expect(screen.text()).not.toMatch(/another screen/);
  });

  it("CONTROL a colleague's 4&3 went in between: the second is refused, naming the 4&3", async () => {
    await twoQuickly();
    club.held.set(first.key, "4&3");
    await answerEveryOne();
    expect([club.held.get(first.key), box(first).value], "a margin nobody showed them was replaced").toEqual(["4&3", "4&3"]);
    expect(screen.text()).toMatch(typeItAgain("4&3", "1 up"));
  });
});

/* Another winner takes the box off the page. Back again it is a new box, and leaving it with nothing typed sends nothing (Q1). */
describe("a margin typed and never left, in a box that went", () => {
  it("Ann's box goes with her win and comes back empty; a colleague puts the 3&2 in while they are in it; left with nothing typed: nothing is sent", async () => {
    await enter(box(first));
    await typeInto(box(first), "2&1");
    box(first).ownerDocument.activeElement = null; // a browser lets go of a box that is taken away
    await show({ ...BOTH, [first.key]: first.b.playerId! }, { [first.key]: "", [second.key]: "4&3" });
    await show(BOTH, { [first.key]: "", [second.key]: "4&3" });
    await enter(box(first));
    await show(BOTH, { [first.key]: "3&2", [second.key]: "4&3" });
    await leave(box(first));
    expect(margins(), "a box nobody typed in was sent").toEqual([]);
    expect(box(first).value).toBe("3&2");
  });

  it("CONTROL the row stays, and the draw is drawn again round it: left, the 2&1 is sent, over the 3&2 they saw", async () => {
    await enter(box(first));
    await typeInto(box(first), "2&1");
    await show(BOTH, { [first.key]: "3&2", [second.key]: "1 up" });
    await leave(box(first));
    expect(margins()).toEqual([[first.key, "2&1"]]);
    expect(allSeenByTheNextMargin()).toEqual(["3&2"]);
  });
});
