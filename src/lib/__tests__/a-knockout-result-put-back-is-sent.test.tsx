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
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), useSearchParams: () => null }));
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
import { NO_SIGNAL_PRESS_AGAIN } from "@/lib/domain/pending-card";
import { MAY_NOT_HAVE_SAVED } from "@/lib/domain/typed-box";
import type { Player } from "@/lib/domain/types";
import { act, pressable, type Pressable } from "./pressable";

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
const noSignal = () => fail(new TypeError("Failed to fetch"));
const show = async (winners: Record<string, string>, results: Record<string, string>) => {
  screen.show(draw(winners, results));
  await settled();
};
const margins = () => club.sent.filter(([what]) => what === "margin").map(([, key, margin]) => [key, margin]);

beforeEach(async () => {
  for (const list of [club.sent, club.waiting, club.reported]) list.length = 0;
  screen = await pressable(draw(A, { [first.key]: "3&2" }));
});
/** React ends no press until every save begun beside it is answered, an earlier test's too: one left waiting would keep the names shut. */
afterEach(async () => {
  while (club.waiting.length > 0) await answer({ ok: true });
  screen.close();
});

describe("the margin in the box is the one the club holds, or its tie says it is not saved", () => {
  it("stored, and the screen not told yet: the old margin put back is sent", async () => {
    await leaveWith("2&1");
    await answer({ ok: true });
    expect(beside(), "CONTROL: a stored margin says Saved").toContain("Saved");
    await leaveWith("3&2");
    expect(margins(), "the box says 3&2, the result sheet says 2&1, and nothing was sent").toEqual([[first.key, "2&1"], [first.key, "3&2"]]);
  });

  it("no signal: the margin stays, its tie says so, and whatever is left in the box next is sent", async () => {
    await leaveWith("2&1");
    await noSignal();
    expect(box().value).toBe("2&1");
    expect(beside()).toContain("Not saved");
    expect(alerts()).toEqual([`Result of ${FIRST}: ${NO_SIGNAL_PRESS_AGAIN}`]);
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

  it("a server error is said beside its tie and reported, and the draw stays up", async () => {
    const error = new Error("An unexpected response was received from the server.");
    await leaveWith("2&1");
    await fail(error);
    expect(alerts()).toEqual([`Result of ${FIRST}: ${MAY_NOT_HAVE_SAVED}`]);
    expect(club.reported).toEqual([error]);
  });

  it("another draw is looked at and the first one opened again: the margin is still there and still not saved", async () => {
    await leaveWith("2&1");
    await noSignal();
    const choose = async (at: number) => {
      const radios = screen.box.all().filter((n) => n.props.type === "radio");
      await act(async () => (radios[at].props.onChange as () => void)());
      await settled();
    };
    await choose(1);
    expect(screen.box.all().filter((n) => n.getAttribute("data-tie") === first.key), "CONTROL: the first draw is off the screen").toEqual([]);
    expect(alerts()).toEqual([`Result of ${FIRST}: ${NO_SIGNAL_PRESS_AGAIN}`]);
    await choose(0);
    expect(box().value).toBe("2&1");
    expect(beside()).toBe("Not saved");
  });

  it("two ties left one after the other: each is sent in its turn, and one's words are not the other's", async () => {
    await show(BOTH, { [first.key]: "3&2" });
    await leaveWith("2&1", first);
    await leaveWith("1 up", second);
    expect(margins()).toEqual([[first.key, "2&1"]]);
    await noSignal();
    await answer({ ok: true });
    expect(margins()).toEqual([[first.key, "2&1"], [second.key, "1 up"]]);
    expect(beside(first)).toBe("Not saved");
    expect(beside(second)).toBe("Saved");
  });
});

describe("a margin belongs to the winner it was typed for", () => {
  it("is sent with that winner, so the club can refuse it for another one", async () => {
    await leaveWith("2&1");
    expect(club.sent).toEqual([["margin", first.key, "2&1", first.a.playerId]]);
  });

  it("another winner starts from the margin stored for them, never the one typed for the first", async () => {
    await leaveWith("2&1");
    await noSignal();
    await show(B, {});
    expect(box().value).toBe("");
    expect(alerts()).toEqual([]);
    await leaveWith("");
    expect(margins()).toHaveLength(1);
  });

  it("a name pressed while a margin is on its way is not lost, and is sent after it", async () => {
    await leaveWith("2&1");
    await pressSeat(first, "b");
    expect(club.sent.map(([what]) => what)).toEqual(["margin"]);
    await answer({ ok: true });
    expect(club.sent.map(([what]) => what)).toEqual(["margin", "winner"]);
  });
});

describe("a winner pressed", () => {
  it("no signal: never told to press it again, because a second press takes a recorded result back", async () => {
    await show({}, {});
    await pressSeat(first, "a");
    await noSignal();
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]).toContain("may not have been recorded");
    expect(alerts()[0]).toContain("takes the result back");
    expect(alerts()[0]).not.toContain(NO_SIGNAL_PRESS_AGAIN);
  });

  it("every name is shut until it is answered, and a refusal says what to do", async () => {
    await show({}, {});
    await pressSeat(first, "a");
    expect(seat(first, "a").disabled).toBe(true);
    expect(seat(second, "b").disabled).toBe(true);
    await answer({ ok: false, error: "That tie has changed." });
    expect(seat(first, "a").disabled).toBe(false);
    expect(alerts()).toEqual(["That tie has changed. Reload the draw and record it again."]);
  });
});
