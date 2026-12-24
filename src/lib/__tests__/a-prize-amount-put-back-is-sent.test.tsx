import { startTransition, use } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Every amount the screen sent, in order, and the answer to each, given by the test when it chooses. */
type Answer = { ok: boolean; error?: string; lock?: unknown };
const club = vi.hoisted(() => {
  const reported: unknown[] = [];
  // What React does with an error thrown on from a press. It is looked up as React loads, so it is given before anything is imported.
  (globalThis as { reportError?: (e: unknown) => void }).reportError = (e) => void reported.push(e);
  return {
    sent: [] as number[],
    to: [] as string[],
    waiting: [] as { answer: (a: { ok: boolean; error?: string; lock?: unknown }) => void; fail: (e: unknown) => void }[],
    reported,
    /** The screen asked for again, and the press taken to the lock's banner. */
    caughtUp: [] as string[],
    /** A press is under way, and what is to be said once it has been delivered. */
    pressing: false,
    later: [] as (() => void)[],
  };
});
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, refresh: () => void club.caughtUp.push("drawn again") }),
  usePathname: () => "/prizes",
}));
vi.mock("@/components/scope-lock-focus", () => ({ focusScopeLockBanner: () => void club.caughtUp.push("to the banner") })); // it watches the page
vi.mock("@/lib/after-the-press", () => ({ saidAfterPress: (say: () => void) => void (club.pressing ? club.later.push(say) : say()) }));
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} })); // it measures the page, and this one is not laid out
vi.mock("@/app/actions/tournament", () => {
  const done = async () => ({ ok: true });
  const updatePrize = (id: string, data: { amount: number }) => {
    club.sent.push(data.amount);
    club.to.push(id);
    return new Promise<Answer>((answer, fail) => void club.waiting.push({ answer, fail }));
  };
  return { addPrize: done, updatePrize, setPrizeWinner: done, removePrize: done, applyPrizeStructure: done, setOnePrizePerPlayer: done, setPrizeCounts: done };
});

import { PrizesClient } from "@/components/PrizesClient";
import { NO_SIGNAL_PRESS_AGAIN } from "@/lib/domain/pending-card";
import { prizeAmountRefusal } from "@/lib/domain/prize-amount";
import { OTHER_EVENT_DIGEST, OTHER_EVENT_WORDS } from "@/lib/domain/shown-event";
import { MAY_NOT_HAVE_SAVED } from "@/lib/domain/typed-box";
import { pressFailureWords, type PressFailure } from "@/lib/press-in-words";
import { act, pressable, type Pressable } from "./pressable";
import { ALL_WELL, phoneHasNoSignal, theClubAnswers } from "./the-press-check";

/**
 * THE AMOUNT IN THE BOX IS THE AMOUNT THE CLUB HOLDS, OR ITS LINE SAYS IT IS NOT SAVED (19 Dec 2026).
 *
 * A nightly on the iPhone engine: an amount was saved, the box was put back to 50 and left as the answer came in, and nothing was
 * sent. The screen showed 50 and the club held the other amount. React draws a new screen first and puts it up after, and the rest
 * of the page can keep it waiting in between; the list forgot what it had sent while it was only DRAWN, so the box still on the
 * page compared 50 with the old 50.
 *
 * That moment is held open here, with real React and the real list: `Rest` is the rest of the page, and while it waits the new
 * screen is drawn and not put up. So it is the same on every run, and no race. The rule itself is walked through every order of
 * events in `domain/__tests__/typed-box.test.ts`; here the list is seen to keep it.
 */
function Rest({ until, drawn }: { until: Promise<void> | null; drawn: () => void }) {
  if (until) {
    drawn(); // the list is before this on the page, so it has been drawn by now
    use(until);
  }
  return null;
}
const WINNER = "Winner";
const SECOND = "Runner-up";
const line = (id: string, category: string, amount: number) => ({ id, category, detail: "", amount, winnerId: null, counts: false });
/** `second` null: the runner-up's prize has been taken off the list. */
const page = (winner: number, second: number | null = 20, until: Promise<void> | null = null, drawn: () => void = () => {}, locked = false) => (
  <>
    <PrizesClient
      part="offer"
      locked={locked}
      prizes={[line("p1", WINNER, winner), ...(second === null ? [] : [line("p2", SECOND, second)])]}
      players={[]}
    />
    <Rest until={until} drawn={drawn} />
  </>
);

let screen: Awaited<ReturnType<typeof pressable>>;
const watchConsole = () => vi.spyOn(console, "error");
let written: ReturnType<typeof watchConsole>;
let asked: ReturnType<typeof theClubAnswers>;
/** A prize's boxes. The list is drawn twice, for a phone and for a desk, and the style sheet shows one of the two. */
const boxes = (prize = WINNER) => screen.box.all().filter((n) => n.nodeType === 1 && n.getAttribute("aria-label") === `Amount for ${prize}`);
const box = (prize = WINNER, layout = 0) => {
  expect(boxes(prize), "the list is not drawn once for a phone and once for a desk").toHaveLength(2);
  return boxes(prize)[layout];
};
/** What the line says beside a box: the box's own cell, or its row on a phone. */
const said = (prize = WINNER, layout = 0) => box(prize, layout).parentNode!.textContent;
/** The badge, never a word on a button. */
const saysSaved = () => screen.box.all().some((n) => n.nodeType === 1 && n.getAttribute("aria-live") === "polite" && n.textContent.trim() === "Saved");
const aMoment = () => new Promise<void>((r) => void setTimeout(r, 0));
const settled = () => act(aMoment);
/** Types an amount into the box on the page and leaves it. Hands back that box. */
const leaveWith = async (value: string, prize = WINNER, layout = 0): Promise<Pressable> => {
  const el = box(prize, layout);
  el.value = value;
  // The handler React holds for the box that is ON THE PAGE, not for the one being drawn.
  const leave = el.props.onBlur as (e: unknown) => void;
  await act(async () => {
    leave({ target: el });
    await aMoment();
  });
  return el;
};
/** Leaves it with what is in it, as Tab does. */
const tabThrough = (prize = WINNER, layout = 0) => leaveWith(box(prize, layout).value, prize, layout);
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
 * Product Lead's ruling (a), 23 Dec 2026). `inWords`' sentences ask for a check in another tab before a second press; a box has
 * nothing to press, and a figure sent again over the same figure writes nothing.
 */
const LOST = "That may not have saved. Leave the box again to send it.";
/** How often a fault was written down, for us to find: `inWords` does it, and once is enough. */
const timesWritten = (error: unknown) => written.mock.calls.filter(([what]) => what === error).length;
const show = async (winner: number, second: number | null = 20) => {
  screen.show(page(winner, second));
  await settled();
};

beforeEach(async () => {
  for (const list of [club.sent, club.to, club.waiting, club.reported, club.caughtUp, club.later]) list.length = 0;
  club.pressing = false;
  written = watchConsole();
  asked = theClubAnswers(ALL_WELL);
  screen = await pressable(page(50));
});
afterEach(() => {
  screen.close();
  vi.unstubAllGlobals();
  written.mockRestore();
});

describe("a prize amount put back is sent", () => {
  it("while the screen with the last amount is drawn and not put up yet", async () => {
    await leaveWith("60");
    await answer({ ok: true });
    expect(club.sent).toEqual([60]);

    let putUp = () => {};
    const rest = new Promise<void>((done) => (putUp = done));
    let drawn = false;
    await act(async () => {
      startTransition(() => void screen.show(page(60, 20, rest, () => void (drawn = true))));
    });
    expect(drawn, "the new screen was never drawn, so this proves nothing").toBe(true);
    expect(box().props.defaultValue, "the new screen is up already, so this proves nothing").toBe("50");

    await leaveWith("50");
    expect(club.sent, "the box shows 50 and the club was left holding 60").toEqual([60, 50]);

    // The rest of the page arrives, and then the 50: what was sent is forgotten, and 50 left alone is not sent again.
    await act(async () => void putUp());
    await answer({ ok: true });
    await show(50);
    await leaveWith("50");
    expect(club.sent).toEqual([60, 50]);
  });

  it("after the last one is stored, though the screen has not been told", async () => {
    await leaveWith("60");
    await answer({ ok: true });
    expect(saysSaved(), "CONTROL: a stored amount says Saved").toBe(true);
    await leaveWith("50");
    expect(club.sent).toEqual([60, 50]);
  });

  it("while the last one is still saving: it waits its turn, and goes", async () => {
    await leaveWith("60");
    await leaveWith("50");
    expect(club.sent, "two saves of one line were on their way at once").toEqual([60]);
    await answer({ ok: true });
    expect(club.sent).toEqual([60, 50]);
    // The first answer's screen says 60 while the 50 is still on its way: 60 typed now is a change, and is sent.
    await show(60);
    expect(box().value, "the screen of the first save put 60 over the 50 still on its way").toBe("50");
    await leaveWith("60");
    await answer({ ok: true });
    expect(club.sent).toEqual([60, 50, 60]);
  });

  it("after the club said no to another one: 60 stored, 70 refused, and the screen still says 50", async () => {
    await leaveWith("60");
    await answer({ ok: true });
    await leaveWith("70");
    await answer({ ok: false, error: "Not now." });
    await leaveWith("50");
    expect(club.sent, "the box shows 50 and the club holds 60").toEqual([60, 70, 50]);
  });

  it("60 stored and its screen up, then 70 refused: the 70 stays in the box with the club's words, and nothing says Saved", async () => {
    await leaveWith("60");
    await leaveWith("70");
    await answer({ ok: true });
    await show(60);
    expect(club.sent).toEqual([60, 70]);
    await answer({ ok: false, error: "Not now." });
    expect(box().value, "the refused 70 was taken out of the box").toBe("70");
    expect(said(), "the 70 is not stored and nothing says so").toContain("Not now.");
    expect(saysSaved()).toBe(false);
    // The same screen again, for another line's sake, takes nothing away either.
    await show(60, 30);
    expect(box().value).toBe("70");
    expect(said()).toContain("Not now.");
    await leaveWith("60");
    expect(club.sent, "60 is what the club holds").toEqual([60, 70]);
    expect(said()).not.toContain("Not now.");
  });

  it("after the club said no to one of two with the same figure", async () => {
    for (const typed of ["60", "50", "60"]) await leaveWith(typed);
    await answer({ ok: false, error: "Not now." });
    await leaveWith("50");
    for (let i = 0; i < 3; i++) await answer({ ok: true });
    expect(club.sent).toEqual([60, 50, 60, 50]);
  });
});

describe("an amount that was not stored can be sent again from its box", () => {
  it("refused by the club: the stored amount is left alone, and the refused one is sent again", async () => {
    await leaveWith("60");
    await answer({ ok: false, error: "Not now." });
    expect(said()).toContain("Not now.");
    await leaveWith("50");
    expect(club.sent, "50 is what the club holds").toEqual([60]);
    expect(said(), "the box shows what is stored and still says it is not saved").not.toContain("Not now.");
    await leaveWith("60");
    expect(club.sent).toEqual([60, 60]);
  });

  it("the phone had no signal when the box was left: it says so, the club is not asked, and it never says Saved", async () => {
    phoneHasNoSignal();
    await leaveWith("60");
    await fail(new TypeError("Failed to fetch"));
    expect(said()).toContain(NO_SIGNAL_PRESS_AGAIN);
    expect(asked).not.toHaveBeenCalled();
    expect(saysSaved()).toBe(false);
    expect(box().value).toBe("60");
    await leaveWith("60");
    expect(club.sent).toEqual([60, 60]);
  });

  it("another event is open in this browser: nothing was changed, so it says that and the stored amount is left alone", async () => {
    await leaveWith("60");
    await fail(Object.assign(new Error("blanked"), { digest: OTHER_EVENT_DIGEST }));
    expect(said()).toContain(OTHER_EVENT_WORDS);
    expect(saysSaved()).toBe(false);
    await leaveWith("50");
    expect(club.sent).toEqual([60]);
  });
});

describe("an answer that was lost: the club may hold the amount or not", () => {
  it("the old amount put back is sent", async () => {
    await leaveWith("60");
    await answerIsLost(); // and the club stored the 60 before the signal went
    expect(said()).toContain(LOST);
    expect(said(), "the club may hold the 60, and the line says it does not").not.toContain("Not saved");
    expect(saysSaved()).toBe(false);
    await leaveWith("50");
    expect(club.sent, "the box shows 50, the club holds 60, and nothing was sent").toEqual([60, 50]);
    await answer({ ok: true });
    expect(said()).not.toContain(LOST);
    expect(saysSaved()).toBe(true);
    await show(50);
    await tabThrough();
    expect(club.sent, "a stored amount left alone was sent again").toEqual([60, 50]);
  });

  it("the signal went while it was on its way, and is still gone: it says nobody can tell, and the next leave sends", async () => {
    asked = theClubAnswers("nothing");
    await leaveWith("60");
    await answerIsLost();
    expect(asked, "the club was not asked, so this proves nothing").toHaveBeenCalledTimes(1);
    expect(said()).toContain(LOST);
    expect(said(), "the club may hold the 60, and the line says it does not").not.toContain("Not saved");
    expect(saysSaved()).toBe(false);
    expect(box().value).toBe("60");
    await leaveWith("50");
    expect(club.sent).toEqual([60, 50]);
  });

  it("a figure nobody can pay puts back the amount that was sent, and the line still says its answer was lost", async () => {
    await leaveWith("60");
    await answerIsLost();
    const left = await leaveWith("-1");
    expect(left.value).toBe("60");
    expect(said()).toContain(LOST);
    expect(said()).toContain(prizeAmountRefusal(-1));
    expect(club.sent).toEqual([60]);
  });

  it("a server error: said, never Saved, reported once, and the next leave sends", async () => {
    const error = new Error("An unexpected response was received from the server.");
    await leaveWith("60");
    await fail(error);
    expect(said()).toContain(LOST);
    expect(saysSaved()).toBe(false);
    expect(box().value).toBe("60");
    expect(timesWritten(error), "the error was swallowed, so nobody is told of it, or it was told twice").toBe(1);
    expect(club.reported, "what `inWords` has written down already was reported again").toEqual([]);
    await leaveWith("50");
    expect(club.sent).toEqual([60, 50]);
  });

  it("an answer with nothing in it, which is how a redirect can arrive, is a lost answer and not a yes", async () => {
    await leaveWith("60");
    await answer(undefined as unknown as Answer);
    expect(said(), "the line is on its way for ever").toContain(MAY_NOT_HAVE_SAVED);
    expect(saysSaved()).toBe(false);
    expect(club.reported, "it was read as an answer, and threw").toEqual([]);
    await leaveWith("50");
    expect(club.sent).toEqual([60, 50]);
  });

  /**
   * The Golf Product Lead's ruling (a), 23 Dec 2026, each way: the treasurer on one bar cannot tell a dropped connection from no
   * answer from a fault nobody can read, and what to do is the same, so the box says one sentence for all three, exactly.
   */
  const MAY_HAVE_GONE: [string, PressFailure, () => void, () => Error][] = [
    ["the connection dropped and the club can be reached", "lost", () => {}, () => new TypeError("Failed to fetch")],
    ["the signal went and the club cannot be reached", "no-answer", () => void (asked = theClubAnswers("nothing")), () => new TypeError("Failed to fetch")],
    ["a fault nobody can read", "unknown", () => {}, () => new Error("An unexpected response was received from the server.")],
  ];
  it.each(MAY_HAVE_GONE)("%s (%s): the box says exactly its own sentence, never inWords' one, and never Saved", async (_, why, given, error) => {
    given();
    await leaveWith("60");
    await fail(error());
    expect(asked, "the club was not asked why, so this is not the failure it names").toHaveBeenCalledTimes(1);
    expect(said(), "an answer that may have gone through is not said in the box's own words").toContain(LOST);
    expect(said(), "a box says 'check in another tab before you press it again', and it has nothing to press").not.toContain(pressFailureWords(why));
    expect(said(), "the club may hold the 60, and the line says it does not").not.toContain("Not saved");
    expect(saysSaved()).toBe(false);
    expect(box().value).toBe("60");
  });

  /** CONTROL: a failure after which nothing can have been stored keeps `inWords`' sentence (the same ruling's table). */
  const NOT_GONE: [string, () => void, () => Error, string][] = [
    ["no signal when the box was left", phoneHasNoSignal, () => new TypeError("Failed to fetch"), NO_SIGNAL_PRESS_AGAIN],
    ["signed out in another tab", () => void (asked = theClubAnswers({ signedIn: false, reaches: true })), () => new Error("blanked"), pressFailureWords("signed-out")],
  ];
  it.each(NOT_GONE)("CONTROL %s: its own words stay, and the box's sentence for a lost answer is not said", async (_, given, error, words) => {
    given();
    await leaveWith("60");
    await fail(error());
    expect(said()).toContain(words);
    expect(said(), "a press that cannot have been stored is said to be one that may have been").not.toContain(LOST);
    expect(saysSaved()).toBe(false);
  });

  it("a sign-in redirect is thrown on, as it came, so the router gets it", async () => {
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/login;307;" });
    await leaveWith("60");
    await fail(redirect);
    expect(club.reported).toHaveLength(1);
    expect(club.reported[0]).toBe(redirect);
    expect(timesWritten(redirect), "a redirect is no fault, and was written down as one").toBe(0);
    expect(saysSaved()).toBe(false);
  });
});

describe("each line says its own", () => {
  it("both lost, and the second sent again and stored: the first still says it is not saved, and nothing says Saved", async () => {
    await leaveWith("60", WINNER);
    await answerIsLost();
    await leaveWith("30", SECOND);
    await answerIsLost();
    expect(said(WINNER)).toContain(LOST);
    expect(said(SECOND)).toContain(LOST);
    await tabThrough(SECOND);
    await answer({ ok: true });
    await show(50, 30);
    expect(club.to).toEqual(["p1", "p2", "p2"]);
    expect(said(SECOND)).not.toContain(LOST);
    expect(said(WINNER), "the winner's box shows 60, the club holds 50, and nothing says so").toContain(LOST);
    expect(box(WINNER).value).toBe("60");
    expect(saysSaved()).toBe(false);
  });

  it("another line's box left as it is, or with a figure nobody can pay, takes no words away", async () => {
    await leaveWith("60", WINNER);
    await answer({ ok: false, error: "Not now." });
    await tabThrough(SECOND);
    expect(said(WINNER)).toContain("Not now.");
    await leaveWith("-1", SECOND);
    expect(said(WINNER)).toContain("Not now.");
    expect(said(SECOND)).toContain(prizeAmountRefusal(-1));
    expect(club.sent).toEqual([60]);
  });

  it("another press on the screen takes no words away, and does not say Saved over them", async () => {
    await leaveWith("60", WINNER);
    await answer({ ok: false, error: "Not now." });
    screen.press(screen.button(/Top 3 overall/));
    await settled();
    expect(said(WINNER)).toContain("Not now.");
    expect(saysSaved()).toBe(false);
    // CONTROL: the same press, once the line has nothing to say, does say Saved.
    await leaveWith("50", WINNER);
    screen.press(screen.button(/Top 3 overall/));
    await settled();
    expect(saysSaved()).toBe(true);
  });

  it("one lost and the next one, already waiting, stored: nothing is left to say", async () => {
    await leaveWith("60");
    await leaveWith("50");
    await answerIsLost();
    expect(asked, "the first answer was not lost, so this proves nothing").toHaveBeenCalledTimes(1);
    expect(club.sent).toEqual([60, 50]);
    await answer({ ok: true });
    expect(said()).not.toContain(LOST);
    expect(saysSaved()).toBe(true);
  });

  it("a line taken off the list takes its words with it", async () => {
    await leaveWith("30", SECOND);
    await answerIsLost();
    expect(said(SECOND), "the lost one said nothing, so this proves nothing").toContain(LOST);
    await show(50, null);
    expect(boxes(SECOND)).toHaveLength(0);
    await leaveWith("60", WINNER);
    await answer({ ok: true });
    expect(saysSaved(), "a line nobody can see keeps the list from saying Saved").toBe(true);
  });
});

describe("the money lock", () => {
  const lock = (winner: number) => {
    screen.show(page(winner, 20, null, () => {}, true));
    return settled();
  };

  it("refuses an amount: it is said, the screen is drawn again and the press ends at the banner; then the box is shut, with its words", async () => {
    await leaveWith("60");
    await answer({ ok: false, error: "Locked: the money is settled.", lock: { scope: "money-offer" } });
    expect(said()).toContain("Locked: the money is settled.");
    expect(club.caughtUp).toEqual(["drawn again", "to the banner"]);
    await lock(50);
    expect(box().props.disabled).toBe(true);
    expect(box().value, "the refused amount is gone from the box, and its words are still there").toBe("60");
    expect(said()).toContain("Locked: the money is settled.");
  });

  it("comes while an amount is being typed: the shut box shows what is stored, since nothing would ever send what was typed", async () => {
    const typing = box();
    typing.focus();
    typing.value = "6";
    await lock(50);
    expect(box(), "CONTROL: it is the same box, shut").toBe(typing);
    expect(typing.props.disabled).toBe(true);
    expect(typing.value, "a shut box shows an amount the club does not hold, without a word").toBe("50");
    expect(club.sent).toEqual([]);
  });
});

describe("a box left by pressing something else", () => {
  it("its words stay until that press has been delivered, so the page does not move under the finger; the amount goes at once", async () => {
    await leaveWith("60");
    await answer({ ok: false, error: "Not now." });
    club.pressing = true;
    await leaveWith("50");
    expect(said(), "the line went as the finger came down").toContain("Not now.");
    club.pressing = false;
    await act(async () => club.later.splice(0).forEach((say) => say()));
    expect(said()).not.toContain("Not now.");

    club.pressing = true;
    await leaveWith("70");
    expect(club.sent, "the save waited for the press").toEqual([60, 70]);
  });
});

describe("the phone's box and the desk's box of one prize are the same", () => {
  const both = () => boxes().map((b) => b.value);

  it("turned sideways and back: each follows what is stored, though both were typed in", async () => {
    await leaveWith("60", WINNER, 0);
    await answer({ ok: true });
    await show(60);
    expect(both()).toEqual(["60", "60"]);
    await leaveWith("50", WINNER, 1);
    await answer({ ok: true });
    await show(50);
    expect(both(), "the phone's box shows 60 and the club holds 50").toEqual(["50", "50"]);
    await tabThrough(WINNER, 0);
    expect(club.sent, "tapping through the phone's box put the 60 back").toEqual([60, 50]);
  });

  it("an amount that is not saved is in both, with its words beside both", async () => {
    await leaveWith("60", WINNER, 0);
    await answerIsLost();
    expect(both()).toEqual(["60", "60"]);
    for (const layout of [0, 1]) expect(said(WINNER, layout)).toContain(LOST);
  });

  it("somebody else's change is shown, and never put over what is being typed", async () => {
    await leaveWith("60", WINNER, 0);
    await answer({ ok: true });
    await show(60);
    const typing = box(WINNER, 0);
    typing.focus();
    typing.value = "6";
    await show(70);
    expect(both(), "the box being typed in was written over, or the other one was not brought up to date").toEqual(["6", "70"]);
  });
});

it("a figure nobody can pay puts the box back to what the club holds now, not to what was sent before", async () => {
  await leaveWith("60");
  await answer({ ok: true });
  await show(60);
  await show(70); // somebody else's change
  const left = await leaveWith("-1");
  expect(left.value).toBe("70");
  expect(club.sent).toEqual([60]);
});

it("the same, when somebody else's change is the first screen after the save", async () => {
  await leaveWith("60");
  await answer({ ok: true });
  await show(70);
  expect(box().value).toBe("70");
  expect((await leaveWith("-1")).value).toBe("70");
});
