import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Every press the draw sent, in order, and the answer to each, given by the test when it chooses. */
type Answer = { ok: boolean; error?: string; changed?: { result: string } };
const club = vi.hoisted(() => {
  const reported: unknown[] = [];
  // What React does with an error thrown on from a press. It is looked up as React loads, so it is given before anything is imported.
  (globalThis as { reportError?: (e: unknown) => void }).reportError = (e) => void reported.push(e);
  return {
    sent: [] as unknown[][],
    waiting: [] as { answer: (a: { ok: boolean; error?: string; changed?: { result: string } }) => void; fail: (e: unknown) => void }[],
    reported,
  };
});
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  useSearchParams: () => null,
}));
vi.mock("@/app/actions/tournament", () => {
  const held = (...press: unknown[]) => {
    club.sent.push(press);
    return new Promise<Answer>((answer, fail) => void club.waiting.push({ answer, fail }));
  };
  return {
    setBracketResult: (...asked: unknown[]) => held("margin", ...asked),
    // The pair the page drew is sent with every press (n14), written here as "a v b".
    setBracketWinner: (key: string, winnerId: string, seen?: string[]) => held("winner", key, winnerId, (seen ?? []).join(" v ")),
  };
});

import { BracketClient } from "@/components/BracketClient";
import { buildBracket } from "@/lib/domain/bracket";
import { NO_SIGNAL_PRESS_AGAIN } from "@/lib/domain/pending-card";
import type { Player } from "@/lib/domain/types";
import { pressFailureWords } from "@/lib/press-in-words";
import { act, pressable, type Pressable } from "./pressable";
import { ALL_WELL, phoneHasNoSignal, theClubAnswers } from "./the-press-check";
import { seenAll } from "./a-press-says-what-it-saw";

/**
 * THE MARGIN IN A KNOCKOUT'S RESULT BOX IS THE ONE THE CLUB HOLDS, OR ITS TIE SAYS IT IS NOT SAVED (19 Dec 2026).
 *
 * The box decided "nothing changed, so send nothing" by the margin the screen was drawn with. 2&1 typed over 3&2, stored, the screen
 * not told; 3&2 put back; nothing sent: the box says 3&2 and the result sheet says 2&1. A lost answer was worse: it was thrown, and
 * the app's error page took the draw off the screen with everything on it.
 *
 * These are the real draw and real React, with each answer held until the test gives it.
 */
const people: Player[] = ["Ann Zed", "Bob Zed", "Cal Zed", "Dee Zed"].map((name, i) => ({ id: `p${i + 1}`, name, handicap: i, seed: i + 1, groupId: null }));
const [first, second] = buildBracket("winners", people, {}).rounds[0].matches;
const nobody = buildBracket("consolation", [], {});
const draw = (winners: Record<string, string>, results: Record<string, string>) => (
  <BracketClient winners={buildBracket("winners", people, winners)} consolation={nobody} mainLabel="Main draw" secondLabel="Plate" seeded={[true, false]} results={results} />
);
const A = { [first.key]: first.a.playerId! };
const B = { [first.key]: first.b.playerId! };
const BOTH = { ...A, [second.key]: second.a.playerId! };
const FIRST = `${first.a.name} v ${first.b.name}`;

let screen: Awaited<ReturnType<typeof pressable>>;
const watchConsole = () => vi.spyOn(console, "error");
let written: ReturnType<typeof watchConsole>;
let clubAsked: ReturnType<typeof theClubAnswers>;
const box = (tie = first) =>
  screen.find(`the result box of ${tie.key}`, (n) => n.nodeName === "INPUT" && (n.getAttribute("aria-label") ?? "").startsWith(`Result of ${tie.a.name} v ${tie.b.name}`));
const beside = (tie = first) => box(tie).parentNode!.textContent.trim();
const alerts = () => screen.box.all().filter((n) => n.nodeType === 1 && n.getAttribute("role") === "alert").map((n) => n.textContent.trim());
const aMoment = () => new Promise<void>((r) => void setTimeout(r, 0));
const settled = () => act(aMoment);
const leaveWith = async (value: string, tie = first): Promise<Pressable> => {
  const el = box(tie);
  el.value = value;
  await act(async () => {
    (el.props.onBlur as (e: unknown) => void)({ target: el });
    await aMoment();
  });
  return el;
};
const within = (n: Pressable, key: string): boolean => n.getAttribute("data-tie") === key || (n.parentNode !== null && within(n.parentNode, key));
const seat = (tie: typeof first, slot: "a" | "b") =>
  screen.find(`the seat of ${tie[slot].name}`, (n) => n.nodeName === "BUTTON" && n.getAttribute("class") === "bracket-seat" && n.textContent.startsWith(tie[slot].name) && within(n, tie.key));
/** At the box, with this in it, and not left yet. */
const typing = (value: string, tie = first): Pressable => {
  const el = box(tie);
  expect(el.disabled, "the box is shut, so nothing can be typed in it").toBe(false);
  el.focus();
  el.value = value;
  return el;
};
/** Which draw is looked at, by its place in the list. */
const choose = async (at: number) => {
  const radios = screen.box.all().filter((n) => n.props.type === "radio");
  await act(async () => (radios[at].props.onChange as () => void)());
  await settled();
};
/** What a screen reader is told about a box, beside its name. */
const toldOf = (el: Pressable) => {
  const id = el.getAttribute("aria-describedby");
  return id === null ? null : screen.find(`what ${id} says`, (n) => n.getAttribute("id") === id).textContent.trim();
};
const pressSeat = async (tie: typeof first, slot: "a" | "b") => {
  screen.press(seat(tie, slot));
  await settled();
};
const answer = async (a: Answer) => {
  club.waiting.shift()!.answer(a);
  await settled();
};
const fail = async (e: unknown) => {
  club.waiting.shift()!.fail(e);
  await settled();
};
/** The phone had signal and no answer came back, so the club may hold what was sent. `theClubAnswers` says whether it can be reached. */
const answerIsLost = () => fail(new TypeError("Failed to fetch"));
/**
 * What a box says when its answer may have gone through (`lost`, `no-answer`, `unknown`), word for word: its own sentence (the Golf
 * Product Lead's ruling (a), 23 Dec 2026). It does not open with "Not saved", so the label beside the box still says "Not sure".
 */
const LOST = "That may not have saved. Leave the box again to send it.";
/** How often a fault was written down, for us to find: `inWords` does it, and once is enough. */
const timesWritten = (error: unknown) => written.mock.calls.filter(([what]) => what === error).length;
const show = async (winners: Record<string, string>, results: Record<string, string>) => {
  screen.show(draw(winners, results));
  await settled();
};
const margins = () => club.sent.filter(([what]) => what === "margin").map(([, key, margin]) => [key, margin]);

beforeEach(async () => {
  for (const list of [club.sent, club.waiting, club.reported]) list.length = 0;
  written = watchConsole();
  clubAsked = theClubAnswers(ALL_WELL);
  screen = await pressable(draw(A, { [first.key]: "3&2" }));
});
/** React ends no press until every save begun beside it is answered, an earlier test's too: one left waiting would keep the names shut. */
afterEach(async () => {
  while (club.waiting.length > 0) await answer({ ok: true });
  screen.close();
  vi.unstubAllGlobals();
  written.mockRestore();
});

describe("the margin in the box is the one the club holds, or its tie says it is not saved", () => {
  it("stored, and the screen not told yet: the old margin put back is sent", async () => {
    await leaveWith("2&1");
    await answer({ ok: true });
    expect(beside(), "CONTROL: a stored margin says Saved").toContain("Saved");
    await leaveWith("3&2");
    expect(margins(), "the box says 3&2, the result sheet says 2&1, and nothing was sent").toEqual([[first.key, "2&1"], [first.key, "3&2"]]);
  });

  /** How it was not kept: what the phone and the club say, the short label beside the box, and the words under the draw. */
  const NOT_KEPT: [string, () => void, string, string, number][] = [
    ["the phone had no signal when the box was left", phoneHasNoSignal, "Not saved", NO_SIGNAL_PRESS_AGAIN, 0],
    ["the answer was lost", () => {}, "Not sure", LOST, 1],
    ["the answer was lost, and the club cannot be reached", () => void (clubAsked = theClubAnswers("nothing")), "Not sure", LOST, 1],
  ];
  it.each(NOT_KEPT)("%s: the margin stays, its tie says so, and whatever is left in the box next is sent", async (_, given, label, words, asks) => {
    given();
    await leaveWith("2&1");
    await answerIsLost();
    expect(clubAsked).toHaveBeenCalledTimes(asks);
    expect(box().value).toBe("2&1");
    expect(beside(), "only a margin that never left the phone is called Not saved").toBe(label);
    expect([box().getAttribute("aria-invalid"), toldOf(box())], "a screen reader in the box is not told").toEqual(["true", `Result of ${FIRST}: ${words}`]);
    expect(alerts()).toEqual([`Result of ${FIRST}: ${words}`]);
    await leaveWith("3&2");
    expect(margins()).toEqual([[first.key, "2&1"], [first.key, "3&2"]]);
    await answer({ ok: true });
    expect(alerts()).toEqual([]);
    expect(beside()).toBe("Saved");
  });

  it("refused: the club's words name the tie, it never says Saved, and the stored one put back takes them away unsent", async () => {
    await leaveWith("2&1");
    await answer({ ok: false, error: "This tournament is completed." });
    expect(alerts()).toEqual([`Result of ${FIRST}: This tournament is completed.`]);
    expect(beside()).toBe("Not saved");
    await leaveWith("3&2");
    expect(margins()).toHaveLength(1);
    expect(alerts()).toEqual([]);
  });

  it("stored and on the screen, or the same in another spelling: not sent again", async () => {
    await leaveWith(" 3&2 ");
    expect(club.sent).toEqual([]);
    await leaveWith("2&1");
    await answer({ ok: true });
    await show(A, { [first.key]: "2&1" });
    await leaveWith("2&1");
    expect(margins()).toEqual([[first.key, "2&1"]]);
  });

  it("a server error is said beside its tie and reported once, and the draw stays up", async () => {
    const error = new Error("An unexpected response was received from the server.");
    await leaveWith("2&1");
    await fail(error);
    expect(alerts()).toEqual([`Result of ${FIRST}: ${LOST}`]);
    expect([box().value, beside()]).toEqual(["2&1", "Not sure"]);
    expect(timesWritten(error), "the error was swallowed, so nobody is told of it, or it was told twice").toBe(1);
    expect(club.reported, "what `inWords` has written down already was reported again").toEqual([]);
  });

  it("another draw is looked at and the first one opened again: the margin is still there and still not saved", async () => {
    await leaveWith("2&1");
    await answerIsLost();
    await choose(1);
    expect(screen.box.all().filter((n) => n.getAttribute("data-tie") === first.key), "CONTROL: the first draw is off the screen").toEqual([]);
    expect(alerts()).toEqual([`Result of ${FIRST}: ${LOST}`]);
    await choose(0);
    expect(box().value).toBe("2&1");
    expect(beside()).toBe("Not sure");
  });

  it("two ties left one after the other: each is sent in its turn, and one's words are not the other's", async () => {
    await show(BOTH, { [first.key]: "3&2" });
    await leaveWith("2&1", first);
    await leaveWith("1 up", second);
    expect(margins()).toEqual([[first.key, "2&1"]]);
    await answerIsLost();
    await answer({ ok: true });
    expect(margins()).toEqual([[first.key, "2&1"], [second.key, "1 up"]]);
    expect(alerts()).toEqual([`Result of ${FIRST}: ${LOST}`]);
    expect(beside(first)).toBe("Not sure");
    expect(beside(second)).toBe("Saved");
  });
});

/** Worked by hand, word for word: the margin, whose win it was typed for, and what to do. */
const notKeptFor = (margin: string) =>
  `Result of ${FIRST}: “${margin}” was typed for ${first.a.name}'s win, and the winner has changed, so it was not kept. Check the winner, then type it again if it is still right.`;
const neverSent = (margin: string) => `Result of ${FIRST}: “${margin}” was not sent, because its box closed first. Type it again.`;

/** EVERY WAY A TIE'S WINNER CHANGES while somebody is at its box, other than a press of their own. */
const CHANGES: [string, () => Promise<void>][] = [
  ["another phone changed it, and the draw was drawn again", () => show(B, {})],
  [
    "a save of another tie on this screen brought it",
    async () => {
      await leaveWith("1 up", second);
      box().focus(); // and back at the box, with what was typed still in it
      await answer({ ok: true });
      await show({ ...BOTH, ...B }, { [second.key]: "1 up" });
    },
  ],
  [
    "the screen was drawn twice with the old winner first",
    async () => {
      await show(BOTH, { [first.key]: "3&2" });
      await show({ ...BOTH, ...B }, {});
    },
  ],
];

describe("the winner changes while somebody is at the tie's box", () => {
  it.each(CHANGES)("%s: what was typed is never the new winner's, and the person is told", async (_, change) => {
    await show(BOTH, { [first.key]: "3&2" });
    typing("2 up");
    const before = club.sent.filter(([, key]) => key === first.key).length;
    await change();
    expect(box().value, "the old winner's margin stands in the new winner's box").toBe("");
    expect(alerts()).toEqual([notKeptFor("2 up")]);
    expect([beside(), toldOf(box())]).toEqual(["Not kept", notKeptFor("2 up")]);
    await leaveWith(box().value);
    expect(club.sent.filter(([, key]) => key === first.key), "a margin typed for one player was sent as the other's win").toHaveLength(before);
    expect(alerts(), "the box was left, so it has been read").toEqual([]);
  });

  it("the stored margin was in the box and nothing was typed: it is not sent for the new winner, and nothing is said", async () => {
    box().focus();
    await show(B, {});
    expect([box().value, alerts()]).toEqual(["", []]);
    await leaveWith(box().value);
    expect(club.sent).toEqual([]);
  });

  it("the winner was taken back on another phone: the tie has no box, and the person is told", async () => {
    typing("2 up");
    await show({}, {});
    expect(screen.box.all().filter((n) => n.nodeName === "INPUT" && (n.getAttribute("aria-label") ?? "").startsWith("Result of")), "CONTROL: no result box is left").toEqual([]);
    expect(alerts()).toEqual([notKeptFor("2 up")]);
    await pressSeat(first, "a");
    expect(alerts(), "the tie's name was pressed, so it has been read").toEqual([]);
  });

  it("somebody in ANOTHER tie's box keeps the keyboard and every letter, and it is sent for that tie's own winner", async () => {
    await show(BOTH, { [first.key]: "3&2" });
    const el = typing("1 u", second);
    await show({ ...BOTH, ...B }, {});
    expect(box(second) === el && el.ownerDocument.activeElement === el, "the box was taken from under the person").toBe(true);
    expect([el.value, alerts()]).toEqual(["1 u", []]);
    await leaveWith("1 up", second);
    expect(club.sent).toEqual([["margin", second.key, "1 up", second.a.playerId, { saw: { result: "" } }]]);
  });

  it("the winner changed while another draw was looked at: the box starts from what is stored for the new one", async () => {
    await choose(1);
    await show(B, {});
    await choose(0);
    expect([box().value, alerts()]).toEqual(["", []]);
    await leaveWith("2 up");
    expect(club.sent).toEqual([["margin", first.key, "2 up", first.b.playerId, { saw: { result: "" } }]]);
  });

  it("the margin was on its way when the winner changed: refused, it is said though its box is gone; stored, there is nothing to say", async () => {
    await leaveWith("2&1");
    await show(B, {});
    expect(alerts(), "CONTROL: not answered yet").toEqual([]);
    await answer({ ok: false, error: "That tie's winner was changed." });
    expect(alerts()).toEqual([notKeptFor("2&1")]);
    await leaveWith("2 up");
    await answer({ ok: true });
    expect(alerts()).toEqual([]);
    await show(A, {});
    expect([box().value, beside()]).toEqual(["", ""]);
  });
});

describe("a tie whose winner was just pressed", () => {
  it("its own box is shut until the new winner's draw is up, and says why; no other box is", async () => {
    await show(BOTH, { [first.key]: "3&2" });
    await pressSeat(first, "b");
    expect(box().disabled, "a margin typed here would be for the winner being replaced").toBe(true);
    expect(beside()).toContain("Recording…");
    expect(toldOf(box())).toBe("Recording… This result box opens again once the winner just pressed is recorded.");
    expect([box(second).disabled, toldOf(box(second))]).toEqual([false, null]);
    const other = typing("1 up", second);
    await answer({ ok: true });
    await show({ ...BOTH, ...B }, {});
    expect([box().disabled, box().value, beside(), alerts()]).toEqual([false, "", "", []]);
    expect([box(second) === other, other.value]).toEqual([true, "1 up"]);
    await leaveWith("2 up");
    expect(club.sent).toEqual([["winner", first.key, first.b.playerId, `${first.a.playerId} v ${first.b.playerId}`], ["margin", first.key, "2 up", first.b.playerId, { saw: { result: "" } }]]);
  });

  it("taken back by the same press: shut the same way, and then there is no box", async () => {
    await pressSeat(first, "a");
    expect(box().disabled).toBe(true);
    await answer({ ok: true });
    await show({}, {});
    expect([alerts(), club.sent]).toEqual([[], [["winner", first.key, first.a.playerId, `${first.a.playerId} v ${first.b.playerId}`]]]);
  });

  it("refused: the box opens again with what is stored", async () => {
    await pressSeat(first, "b");
    await answer({ ok: false, error: "That tie has changed." });
    expect([box().disabled, box().value]).toEqual([false, "3&2"]);
  });

  it("another draw looked at and the first one opened again: still shut, its names too", async () => {
    await pressSeat(first, "b");
    await choose(1);
    await choose(0);
    expect([box().disabled, seat(first, "b").disabled]).toEqual([true, true]);
  });

  it("a phone that leaves the keyboard in the box when a name is pressed: what was typed and never sent is said, first and last", async () => {
    typing("2 up");
    await pressSeat(first, "b");
    expect([box().disabled, box().value]).toEqual([true, "3&2"]);
    expect(alerts()).toEqual([neverSent("2 up")]);
    await answer({ ok: true });
    await show(B, {});
    expect(box().value).toBe("");
    expect(alerts()).toEqual([notKeptFor("2 up")]);
  });

  it("the first winner's margin was saved, then the other, then the first again: an empty box does not say Saved", async () => {
    await leaveWith("2&1");
    await answer({ ok: true });
    await show(A, { [first.key]: "2&1" });
    expect(beside(), "CONTROL").toBe("Saved");
    await show(B, {});
    await show(A, {});
    expect([box().value, beside()]).toEqual(["", ""]);
  });

  it("a margin stored and never shown, then the other winner, then the first again: the box is empty, as the club's is", async () => {
    await show(A, {});
    await leaveWith("2&1");
    await answer({ ok: true });
    expect(box().value, "CONTROL: stored, and the screen has not been told").toBe("2&1");
    await show(B, {});
    await show(A, {});
    expect(box().value, "the box says 2&1 and the club holds nothing").toBe("");
  });
});

describe("a margin belongs to the winner it was typed for", () => {
  it("is sent with that winner, so the club can refuse it for another one", async () => {
    await leaveWith("2&1");
    expect(club.sent).toEqual([["margin", first.key, "2&1", first.a.playerId, { saw: { result: "3&2" } }]]);
  });

  it("another winner starts from the margin stored for them, never the one typed for the first", async () => {
    await leaveWith("2&1");
    await answerIsLost();
    await show(B, {});
    expect(box().value).toBe("");
    expect(alerts(), "the margin that was not saved went with its winner, and nothing said so").toEqual([notKeptFor("2&1")]);
    await leaveWith("");
    expect(margins()).toHaveLength(1);
    expect(alerts()).toEqual([]);
  });

  it("a name pressed while a margin is on its way is not lost, and is sent after it", async () => {
    await leaveWith("2&1");
    await pressSeat(first, "b");
    expect(club.sent.map(([what]) => what)).toEqual(["margin"]);
    await answer({ ok: true });
    expect(club.sent.map(([what]) => what)).toEqual(["margin", "winner"]);
  });
});

/**
 * A MARGIN GOES WITH THE MARGIN ITS BOX SHOWED (Golf Product Lead, 24 Dec 2026, fourteenth sheet, section 2, and the seventeenth), so the
 * club can refuse one typed over a colleague's. What a box showed follows the desk's OWN saves: once the club has said yes to 2&1, that is
 * what the next one was typed over, though the draw on the screen has not been told; and after an answer that never came it is 2&1 or the
 * margin before it, the newest first (`seenAfter`). What the club does with it is `two-desks-on-one-tie.audit.test.ts`'s.
 */
describe("a margin says which margin its box showed", () => {
  /** What each press typed, and every margin it said the club may hold, the newest first. */
  const over = () => club.sent.filter(([what]) => what === "margin").map((press): [unknown, unknown[]] => [press[2], seenAll(press, "result")]);

  it("M1. it is sent after the winner: the stored margin, or none", async () => {
    await leaveWith("2&1");
    expect(club.sent).toEqual([["margin", first.key, "2&1", first.a.playerId, { saw: { result: "3&2" } }]]);
    await answer({ ok: true });
    await show(BOTH, { [first.key]: "2&1" });
    await leaveWith("1 up", second);
    expect(club.sent.at(-1)).toEqual(["margin", second.key, "1 up", second.a.playerId, { saw: { result: "" } }]);
  });

  it("M5. a box emptied says what it showed too", async () => {
    await leaveWith("");
    expect(over()).toEqual([["", ["3&2"]]]);
  });

  it("M6. its own 2&1 was kept and the screen is not told yet: the next one was typed over 2&1", async () => {
    await leaveWith("2&1");
    await answer({ ok: true });
    await leaveWith("1 up");
    expect(over(), "the desk's own correction would be refused as a colleague's").toEqual([["2&1", ["3&2"]], ["1 up", ["2&1"]]]);
  });

  // Until the first is answered the club may hold it or the 3&2 before it, so the second says both, the newest first.
  it("M6. two left one after the other, the first not answered yet: the second waits its turn, and says it was typed over 2&1", async () => {
    await leaveWith("2&1");
    await leaveWith("1 up");
    expect(over(), "CONTROL: one at a time").toEqual([["2&1", ["3&2"]]]);
    await answer({ ok: true });
    expect(over()).toEqual([["2&1", ["3&2"]], ["1 up", ["2&1", "3&2"]]]);
  });

  it("the first of the two is refused: the second still goes, and says what it was typed over", async () => {
    await leaveWith("2&1");
    await leaveWith("1 up");
    await answer({ ok: false, error: "This tournament is completed." });
    expect(over(), "it does not say the 3&2 that is still in, so it would be refused as another screen's").toEqual([["2&1", ["3&2"]], ["1 up", ["2&1", "3&2"]]]);
  });

  it("M7. the draw drawn again with a colleague's margin: that is what the box shows, and what it says", async () => {
    await leaveWith("2&1");
    await answer({ ok: true });
    await show(A, { [first.key]: "4&3" });
    expect(box().value, "CONTROL: the colleague's margin is in the box").toBe("4&3");
    await leaveWith("1 up");
    expect(over().at(-1)).toEqual(["1 up", ["4&3"]]);
  });

  it("the winner changes while a second one waits its turn: it still says what it was typed over, and the club asks the winner first", async () => {
    await leaveWith("2&1");
    await leaveWith("1 up");
    await show(B, {});
    await answer({ ok: true });
    const last = club.sent.at(-1)!;
    expect(last.slice(0, 4)).toEqual(["margin", first.key, "1 up", first.a.playerId]);
    expect(seenAll(last, "result")[0], "not said, it would be refused as a page out of date, which this is not").toBe("2&1");
  });

  it("M11. the answer was lost, so nobody knows whether 2&1 is in: the next one says either may be, and a colleague's 4&3 is refused, shown and named", async () => {
    await leaveWith("2&1");
    await answerIsLost();
    expect(beside(), "CONTROL: it is not called saved").toBe("Not sure");
    await leaveWith("1 up");
    expect(over()).toEqual([["2&1", ["3&2"]], ["1 up", ["2&1", "3&2"]]]);
    const refused = "Changed to 4&3 on another screen. You typed 1 up: type it again to replace it.";
    await answer({ ok: false, error: refused, changed: { result: "4&3" } });
    expect(box().value, "the box goes on showing a margin the club does not hold").toBe("4&3");
    expect(screen.text(), "the refusal is not read above the draw, with its tie").toContain(`Result of ${FIRST}: ${refused}`);
    expect([alerts(), beside()], "it is news of another screen, never an error, and never Saved").toEqual([[], ""]);
  });

  it("another winner's box starts from what is stored for that winner, never from the first one's", async () => {
    await leaveWith("2&1");
    await answer({ ok: true });
    await show(B, {});
    await leaveWith("1 up");
    expect(club.sent.at(-1)).toEqual(["margin", first.key, "1 up", first.b.playerId, { saw: { result: "" } }]);
  });
});

describe("a winner pressed", () => {
  const DROPPED = () => new TypeError("Failed to fetch");
  const FAULT = () => new Error("An unexpected response was received from the server.");
  const NOBODY_KNOWS = "No answer came back that we can read, so that result may or may not have been recorded.";
  const UNRECORDED: [string, () => void, () => Error, string][] = [
    ["the phone had no signal when it was pressed", phoneHasNoSignal, DROPPED, "There is no signal, so that result may not have been recorded."],
    ["the answer was lost", () => {}, DROPPED, NOBODY_KNOWS],
    ["the answer was lost, and the club cannot be reached", () => void theClubAnswers("nothing"), DROPPED, NOBODY_KNOWS],
    ["a server error", () => {}, FAULT, NOBODY_KNOWS],
  ];
  it.each(UNRECORDED)("%s: never told to press it again, because a second press takes a recorded result back", async (_, given, error, why) => {
    await show({}, {});
    given();
    await pressSeat(first, "a");
    await fail(error());
    expect(alerts()).toEqual([`${why} Reload the draw before you press the name again: pressing a recorded winner takes the result back.`]);
  });

  it("signed out: told to sign in, in the one sentence, and nothing is said of what was typed", async () => {
    await show({}, {});
    theClubAnswers({ signedIn: false, reaches: false });
    await pressSeat(first, "a");
    await fail(FAULT());
    expect(alerts()).toEqual([pressFailureWords("signed-out", { not: "Not recorded", nothingTyped: true })]);
    expect(alerts()[0]).not.toContain("Reload the draw");
  });

  it("every name is shut until it is answered, and a refusal says what to do", async () => {
    await show({}, {});
    await pressSeat(first, "a");
    expect(seat(first, "a").disabled).toBe(true);
    expect(seat(second, "b").disabled).toBe(true);
    await answer({ ok: false, error: "That tie has changed." });
    expect(seat(first, "a").disabled).toBe(false);
    // One thing to do: a winner already recorded, pressed again, is taken back (golf ruling, 24 Dec 2026, batch b, row 4).
    expect(alerts()).toEqual(["That tie has changed. Reload the draw to see what is recorded."]);
  });
});
