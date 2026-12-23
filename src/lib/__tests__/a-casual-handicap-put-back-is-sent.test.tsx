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
    drawnAgain: 0,
  };
});
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, refresh: () => void club.drawnAgain++ }),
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
import { NO_SIGNAL_PRESS_AGAIN } from "@/lib/domain/pending-card";
import { pressFailureWords } from "@/lib/press-in-words";
import { act, pressable, type Pressable } from "./pressable";
import { ALL_WELL, phoneHasNoSignal, theClubAnswers } from "./the-press-check";

/**
 * A CASUAL ROUND IS PLAYED ON THE HANDICAP IN THE BOX (QA, 19 Dec 2026; "wrong strokes").
 *
 * A net round gives its strokes off the index the club holds. The box decided "nothing changed, so send nothing" by the figure the
 * screen was drawn with, which is the club's only while nothing has been sent since. 12 typed over 10, stored, its answer lost on the
 * way back; 10 put back; nothing sent. The box said 10, the round was played on 12, and leaving the box again did nothing.
 *
 * These are the real panel and real React, with each answer held until the test gives it.
 */
const ANN = { id: "p1", name: "Ann Zed" };
const BEA = { id: "p2", name: "Bea Zed" };
const panel = (ann: string, bea = "20") => (
  <CasualRoundPanel bare stageId="s1" holes={18} scoringBasis="net" players={[{ ...ANN, handicap: ann }, { ...BEA, handicap: bea }]} />
);

let screen: Awaited<ReturnType<typeof pressable>>;
const watchConsole = () => vi.spyOn(console, "error");
let written: ReturnType<typeof watchConsole>;
let asked: ReturnType<typeof theClubAnswers>;
const box = (who = ANN) => screen.find(`${who.name}'s handicap`, (n) => n.getAttribute("aria-label") === `${who.name}'s handicap`);
/** What a player's own row says. */
const said = (who = ANN) => box(who).parentNode!.textContent;
/** The badge, never a word on a button. */
const saysSaved = () => screen.box.all().some((n) => n.nodeType === 1 && n.getAttribute("aria-live") === "polite" && n.textContent.trim() === "Saved");
const aMoment = () => new Promise<void>((r) => void setTimeout(r, 0));
const settled = () => act(aMoment);
/** Types a figure and leaves the box, as a person does: whatever the box does at each letter, then whatever it does when it is left. */
const leaveWith = async (value: string, who = ANN): Promise<Pressable> => {
  const el = box(who);
  expect(el.props.disabled ?? false, `${who.name}'s box is shut, so nothing can be typed in it`).toBe(false);
  el.value = value;
  await act(async () => (el.props.onChange as ((e: unknown) => void) | undefined)?.({ target: el }));
  el.value = value;
  await act(async () => {
    (el.props.onBlur as (e: unknown) => void)({ target: el });
    await aMoment();
  });
  return el;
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
 * Product Lead's ruling (a), 23 Dec 2026), not `inWords`' "check in another tab before you press it again".
 */
const LOST = "That may not have saved. Leave the box again to send it.";
/** How often a fault was written down, for us to find: `inWords` does it, and once is enough. */
const timesWritten = (error: unknown) => written.mock.calls.filter(([what]) => what === error).length;
const show = async (ann: string, bea?: string) => {
  screen.show(panel(ann, bea));
  await settled();
};
const annWasSent = () => club.sent.filter(([id]) => id === ANN.id).map(([, figure]) => figure);

beforeEach(async () => {
  for (const list of [club.sent, club.waiting, club.reported]) list.length = 0;
  club.drawnAgain = 0;
  written = watchConsole();
  asked = theClubAnswers(ALL_WELL);
  screen = await pressable(panel("10"));
});
/** React ends no press until every save begun beside it is answered, an earlier test's too, so none is left waiting. */
afterEach(async () => {
  while (club.waiting.length > 0) await answer({ ok: true });
  screen.close();
  vi.unstubAllGlobals();
  written.mockRestore();
});

describe("the handicap in the box is the one the round is played on, or the player's row says it is not saved", () => {
  it("the answer was lost: the old handicap put back is sent", async () => {
    await leaveWith("12");
    await answerIsLost(); // and the club stored the 12 before the signal went
    expect(said()).toContain(LOST);
    expect(said(), "the club may hold the 12, and the row says it does not").not.toContain("Not saved");
    expect(saysSaved()).toBe(false);
    await leaveWith("10");
    expect(annWasSent(), "the box says 10, the round is played on 12, and nothing was sent").toEqual([12, 10]);
    await answer({ ok: true });
    expect(saysSaved()).toBe(true);
    expect(said()).not.toContain(LOST);
  });

  it("the signal went while it was on its way, and is still gone: it says nobody can tell, the figure stays, and the next leave sends", async () => {
    asked = theClubAnswers("nothing");
    await leaveWith("12");
    await answerIsLost();
    expect(asked, "the club was not asked, so this proves nothing").toHaveBeenCalledTimes(1);
    expect(said()).toContain(LOST);
    expect(said(), "a box says what to do after a press it does not have").not.toContain(pressFailureWords("no-answer"));
    expect(said(), "the club may hold the 12, and the row says it does not").not.toContain("Not saved");
    expect([saysSaved(), box().value]).toEqual([false, "12"]);
    await leaveWith("10");
    expect(annWasSent()).toEqual([12, 10]);
  });

  it("stored, and the screen not told yet: the old handicap put back is sent", async () => {
    await leaveWith("12");
    await answer({ ok: true });
    expect(saysSaved(), "CONTROL: a stored handicap says Saved").toBe(true);
    await leaveWith("10");
    expect(annWasSent(), "the box says 10 and the round is played on 12").toEqual([12, 10]);
  });

  it("stored and on the screen: left alone it is not sent again, and the next one is", async () => {
    await leaveWith("12");
    await answer({ ok: true });
    expect(club.drawnAgain, "the round was not worked out again on the new handicap").toBe(1);
    await show("12");
    await leaveWith("12");
    expect(annWasSent()).toEqual([12]);
    await leaveWith("10");
    expect(annWasSent()).toEqual([12, 10]);
  });

  it("the phone had no signal when the box was left: the figure stays, its player's row says so, and leaving the box again sends it", async () => {
    phoneHasNoSignal();
    await leaveWith("12");
    await fail(new TypeError("Failed to fetch"));
    expect(asked, "a club that cannot be reached was asked").not.toHaveBeenCalled();
    expect([saysSaved(), box().value]).toEqual([false, "12"]);
    expect(said()).toContain(NO_SIGNAL_PRESS_AGAIN);
    expect(said(BEA)).not.toContain(NO_SIGNAL_PRESS_AGAIN);
    const words = screen.find("the words of Ann's row", (n) => n.getAttribute("id") === box().getAttribute("aria-describedby"));
    expect([box().getAttribute("aria-invalid"), words.textContent.trim()], "a screen reader in the box is not told").toEqual(["true", NO_SIGNAL_PRESS_AGAIN]);
    expect([box(BEA).getAttribute("aria-invalid"), box(BEA).getAttribute("aria-describedby")]).toEqual([null, null]);
    expect(club.drawnAgain, "a screen asked for with no signal leaves the page").toBe(0);
    await leaveWith("12");
    expect(annWasSent()).toEqual([12, 12]);
  });

  it("refused by the club: the club's words are beside the box, and the stored one put back takes them away unsent", async () => {
    await leaveWith("12");
    await answer({ ok: false, error: "This round is over." });
    expect(said()).toContain("This round is over.");
    expect(saysSaved()).toBe(false);
    await leaveWith("10");
    expect(annWasSent()).toEqual([12]);
    expect(said()).not.toContain("This round is over.");
  });

  it("somebody else's correction is shown", async () => {
    await show("14");
    expect(box().value).toBe("14");
  });
});

describe("several boxes left one after another", () => {
  it("no box is shut while another one saves, and each is sent in its turn", async () => {
    await leaveWith("12", ANN);
    await leaveWith("22", BEA);
    expect(club.sent).toEqual([["p1", 12]]);
    await answer({ ok: true });
    await answer({ ok: true });
    expect(club.sent).toEqual([["p1", 12], ["p2", 22]]);
    expect(saysSaved()).toBe(true);
  });

  it("one player's lost answer is still said when another's is stored, and nothing says Saved", async () => {
    await leaveWith("12", ANN);
    await answerIsLost();
    await leaveWith("22", BEA);
    await answer({ ok: true });
    expect(said(ANN)).toContain(LOST);
    expect(saysSaved()).toBe(false);
  });
});

describe("what cannot be read as an answer", () => {
  it("a server error is said, reported once, and the next leave sends", async () => {
    const error = new Error("An unexpected response was received from the server.");
    await leaveWith("12");
    await fail(error);
    expect(said()).toContain(LOST);
    expect([saysSaved(), box().value]).toEqual([false, "12"]);
    expect(timesWritten(error), "the error was swallowed, so nobody is told of it, or it was told twice").toBe(1);
    expect(club.reported, "what `inWords` has written down already was reported again").toEqual([]);
    await leaveWith("10");
    expect(annWasSent()).toEqual([12, 10]);
  });

  it("a sign-in redirect is thrown on, as it came, so the router gets it", async () => {
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/login;307;" });
    await leaveWith("12");
    await fail(redirect);
    expect(club.reported).toHaveLength(1);
    expect(club.reported[0]).toBe(redirect);
    expect(timesWritten(redirect), "a redirect is no fault, and was written down as one").toBe(0);
  });
});

describe("a box left with something it does not take", () => {
  it("nothing sent yet: the handicap was left as it was, and that is said", async () => {
    for (const [typed, why] of [["", "an empty box is not scratch"], ["124", "an index runs from +10 to 54"], ["12.4x", "type it as a number"]]) {
      const left = await leaveWith(typed);
      expect(left.value, typed).toBe("10");
      expect(screen.text(), typed).toContain(`${ANN.name}'s handicap was left as it was: ${why}`);
    }
    expect(club.sent).toEqual([]);
    expect(saysSaved()).toBe(false);
  });

  it("after a lost answer it goes back to the one that was sent, never says it was left as it was, and still says it is not saved", async () => {
    await leaveWith("12");
    await answerIsLost();
    const left = await leaveWith("");
    expect(left.value).toBe("12");
    expect(screen.text()).toContain(`${ANN.name}'s handicap was put back to 12: an empty box is not scratch`);
    expect(screen.text()).not.toContain("was left as it was");
    expect(said()).toContain(LOST);
    expect(annWasSent()).toEqual([12]);
  });
});

it("the figure is compared as the club keeps it: a comma, a plus, and a nought at the end", async () => {
  await leaveWith("10,0");
  expect(club.sent, "10,0 is the 10 the club holds").toEqual([]);
  expect(box().value).toBe("10");
  await leaveWith("+2,40");
  await answer({ ok: true });
  expect(annWasSent()).toEqual([-2.4]);
  expect(box().value, "the box is not written as the club holds it").toBe("+2.4");
  await show("+2.4");
  expect(box().value).toBe("+2.4");
  await leaveWith("+2.4");
  expect(annWasSent()).toEqual([-2.4]);
});
