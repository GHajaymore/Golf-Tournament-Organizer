import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** How a press is answered: it arrives; the club stores it and the answer is lost; or it is lost before it reaches the club. */
type Loss = "stored, answer lost" | "never reached the club";
/**
 * Any of those; or answered; or held on the way, its answer lost at once, landing at the club LATER (`club.late`); or refused for a
 * lock, in these words; or it throws this, as a press does when the person is signed out or another event is open.
 */
type How = "answered" | Loss | "held on the way" | { lock: string } | { throws: unknown };
type Answer = { ok: boolean; error?: string; changed?: Record<string, unknown> };

/** Every amount the screen sent, how the next ones are answered, how the club judges one, and what was thrown on to React. */
const club = vi.hoisted(() => {
  const reported: unknown[] = [];
  // What React does with an error thrown on from a press. It is looked up as React loads, so it is given before anything is imported.
  (globalThis as { reportError?: (e: unknown) => void }).reportError = (e) => void reported.push(e);
  return {
    sent: [] as unknown[][],
    next: [] as How[],
    /** Presses still on their way to the club, in the order sent. */
    late: [] as unknown[][],
    decide: (args: unknown[]): Answer => ({ ok: args.length >= 0 }),
    reported,
  };
});
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  usePathname: () => "/prizes",
}));
vi.mock("@/components/scope-lock-focus", () => ({ focusScopeLockBanner: () => {} })); // it watches the page
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} })); // it measures the page, and this one is not laid out
vi.mock("@/app/actions/tournament", () => {
  const done = async () => ({ ok: true });
  const updatePrize = async (...args: unknown[]) => {
    club.sent.push(args);
    const how = club.next.shift() ?? "answered";
    if (how === "never reached the club") throw new TypeError("Failed to fetch");
    if (how === "held on the way") {
      club.late.push(args);
      throw new TypeError("Failed to fetch");
    }
    if (typeof how === "object") {
      if ("throws" in how) throw how.throws;
      return { ok: false, error: how.lock };
    }
    const answer = club.decide(args);
    if (how === "stored, answer lost") throw new TypeError("Failed to fetch");
    return answer;
  };
  return { addPrize: done, updatePrize, setPrizeWinner: done, removePrize: done, applyPrizeStructure: done, setOnePrizePerPlayer: done, setPrizeCounts: done };
});

import { PrizesClient } from "@/components/PrizesClient";
import { clearedOverUnseen, typedOverUnseen, type SeenFact } from "@/lib/domain/seen-figure";
import { pressAsSeen } from "@/lib/services/seen-press";
import { NO_SIGNAL_PRESS_AGAIN } from "@/lib/domain/pending-card";
import { OTHER_EVENT_DIGEST, OTHER_EVENT_WORDS } from "@/lib/domain/shown-event";
import { pressFailureWords } from "@/lib/press-in-words";
import { act, pressable, type Pressable } from "./pressable";
import { ALL_WELL, phoneHasNoSignal, theClubAnswers } from "./the-press-check";
import { sawIn, seenAll } from "./a-press-says-what-it-saw";

/**
 * A PRIZE AMOUNT TYPED AFTER A SAVE WHOSE ANSWER WAS LOST IS THE SECRETARY'S OWN FIGURE, NOT ANOTHER SCREEN'S (the Golf Product
 * Lead's ruling of 23 Dec 2026, R1 to R6, its rows RL-1 to RL-12 and the CONTROL, on a BOX that saves when it is left). Hard cases by
 * the Test Engineer, before the build of #1895, from the ruling and the Principal Engineer's design (`useTypedBoxes` hands the screen
 * a `saw` it can only map; after a lost answer it is a list of the figures the club may hold, the newest first), never from the code.
 *
 * The secretary's prize list. Runner-up holds $44. They type 48 and leave the box; its answer is lost. Whether the club holds 44 or
 * 48 nobody knows, and the box has said so. They then type 50: that is their own figure over either, so it is SAVED (R2). Only a
 * figure neither of theirs, another screen's 46, is refused, naming it, in the ruling's words.
 *
 * The club here judges a press with the door's own judge (`pressAsSeen`: rules 2 and 4, R1, R2), in the door's words
 * (`prizeRefusal`). The rows read the list a press carries, so they do not pass until that build. The same rows on a form:
 * `a-lost-save-typed-over-is-the-persons-own.test.tsx` (Entry terms places).
 *
 * The last block is the review's F3 (a box put back after a lock keeps a stale seen figure): its row is RED at f9d28e584 (by
 * reading; not run) and its CONTROL is green there and after the fix.
 */
const WINNER = "Winner";
const SECOND = "Runner-up";
const line = (id: string, category: string, amount: number) => ({ id, category, detail: "", amount, winnerId: null, counts: false });
const page = (second: number) => <PrizesClient part="offer" locked={false} prizes={[line("p1", WINNER, 100), line("p2", SECOND, second)]} players={[]} />;
/** Case 1 on a box, word for word: the Golf Product Lead's ruling (a) of 23 Dec 2026, whichever way the answer was lost. */
const CASE_1 = "That may not have saved. Leave the box again to send it.";
/**
 * Where the line of case 1 must be GONE, none of the lost-answer sentences may be there: wider is stronger (the same ruling).
 * Never used to say that the line IS there: that is `CASE_1`, exactly.
 */
const ANY_LOST_WORDS = /may not have saved|cannot tell whether this went through|may already have gone through/;
/** A lock's refusal, as a door says one: no figure named (invented words). */
const LOCKED = "Prizes are locked while the tournament is under way. Ask the organizer to unlock them first.";

/** What the club holds for Runner-up. */
let held = 44;
/** The amount decides money (rule 2). */
const AMOUNT_FACT: readonly SeenFact[] = [{ name: "amount", parts: ["amount"], decides: true }];
const dollars = (n: number) => `$${n}`;
const judge = (args: unknown[]): Answer => {
  const [id, data] = args as [string, { amount: number }];
  if (id !== "p2") return { ok: true };
  const judged = pressAsSeen(AMOUNT_FACT, { amount: held }, data);
  if (!judged.ok) {
    const error = data.amount === 0 ? clearedOverUnseen(dollars(held)) : typedOverUnseen(dollars(held), dollars(data.amount));
    return { ok: false, error, changed: { amount: held } };
  }
  if (judged.write.includes("amount")) held = data.amount;
  return { ok: true };
};

let screen: Awaited<ReturnType<typeof pressable>> | null = null;
const on = () => {
  if (!screen) throw new Error("the prizes were never drawn");
  return screen;
};
const said = () => on().text();
/** Runner-up's boxes. The list is drawn twice, for a phone and for a desk, and the style sheet shows one of the two. */
const boxes = () => on().box.all().filter((n) => n.nodeType === 1 && n.getAttribute("aria-label") === `Amount for ${SECOND}`);
const box = () => {
  expect(boxes(), "the list is not drawn once for a phone and once for a desk").toHaveLength(2);
  return boxes()[0];
};
const shows = () => box().value;
const aMoment = () => new Promise<void>((r) => void setTimeout(r, 0));
/** Every answer that can come has come, and the screen has been drawn with it. */
const settled = async () => {
  for (let i = 0; i < 3; i++) await act(aMoment);
};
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
/** A figure typed in Runner-up and the box left: it saves, and every answer that can come has come. */
const typeAndLeave = async (figure: string) => {
  const el = box();
  await enter(el);
  await typeInto(el, figure);
  await leave(el);
  await settled();
};
/** In the box and out of it, nothing typed: as the words of case 1 say, "Leave the box again to send it". */
const leaveAgain = async () => {
  const el = box();
  await enter(el);
  await leave(el);
  await settled();
};
const runnerUp = () => club.sent.filter(([id]) => id === "p2");
/** Every figure each Runner-up press says the club may hold, the newest first. */
const sawAll = () => runnerUp().map((args) => seenAll(args, "amount"));

beforeEach(() => {
  for (const list of [club.sent, club.next, club.late, club.reported]) list.length = 0;
  held = 44;
  club.decide = judge;
  // A failed press asks the club whether it can be reached (`press-in-words.ts`): it can, and the person is signed in.
  theClubAnswers(ALL_WELL);
});
afterEach(() => {
  screen?.close();
  screen = null;
  vi.unstubAllGlobals();
});

/** Runner-up open on 44; 48 typed and the box left; its answer lost as `how` says. The box says case 1 and keeps the 48. */
const aLost48 = async (how: Loss | "held on the way") => {
  held = 44;
  screen = await pressable(page(44));
  club.next = [how];
  await typeAndLeave("48");
  expect(held, "CONTROL: the club holds the wrong figure for this case, so it proves nothing").toBe(how === "stored, answer lost" ? 48 : 44);
  expect(club.reported, "the lost answer was thrown on to React, and took the list off the screen").toEqual([]);
  expect(said(), "case 1: the lost answer is not said beside the box in the box's own sentence").toContain(CASE_1);
  expect(shows(), "case 1: the box lost the figure typed").toBe("48");
};
/** Saved: stored, the box showing it, and nothing left of case 1 or of another screen (cases 2 and 3). */
const savedAs = (figure: number, why: string) => {
  expect(held, why).toBe(figure);
  expect(shows(), "the box does not show the figure stored").toBe(String(figure));
  expect(said(), "the line of case 1 is still there after the club answered").not.toMatch(ANY_LOST_WORDS);
  expect(said(), "the secretary's own figure is said to be another screen's").not.toMatch(/on another screen/);
};
/** Refused, nothing written, the box showing the figure held, in exactly these words, and no line of case 1 left (case 4). */
const refusedAs = (heldNow: number, words: string) => {
  expect(held, "a figure the secretary never saw was written over without a word").toBe(heldNow);
  expect(said(), "the refusal is not the ruling's sentence").toContain(words);
  expect(shows(), "the box does not show the figure the club named").toBe(String(heldNow));
  expect(said(), "the club answered, and the line of case 1 is still there").not.toMatch(ANY_LOST_WORDS);
};

describe("a prize amount typed after a lost answer: the ruling's rows on a box", () => {
  it("CONTROL no lost answer: seen 44, 50 typed, the club holds 46: refused naming 46, and the press saw ONE figure", async () => {
    screen = await pressable(page(44));
    held = 46; // another screen, before this press
    await typeAndLeave("50");
    refusedAs(46, "Changed to $46 on another screen. You typed $50: type it again to replace it.");
    expect(Array.isArray(sawIn(runnerUp()[0])), "with no lost answer the press says a list: what was seen widened").toBe(false);
    expect(sawAll()).toEqual([[44]]);
  });

  it("RL-1 48 never reached the club; 50 typed: Saved, stored 50, nothing on the page about another screen", async () => {
    await aLost48("never reached the club");
    await typeAndLeave("50");
    savedAs(50, "the 50, typed over the secretary's own lost 48, was refused as another screen's");
    expect(sawAll(), "the 50 did not say both figures the club might hold").toEqual([[44], [48, 44]]);
  });

  it("RL-2 48 stored and its answer lost; 50 typed: the same", async () => {
    await aLost48("stored, answer lost");
    await typeAndLeave("50");
    savedAs(50, "the 50, typed over the secretary's own stored 48, was refused as another screen's");
    expect(sawAll()).toEqual([[44], [48, 44]]);
  });

  it("RL-3 48 never reached; another screen stores 46 before the 50: refused naming 46, the box 46, the `You typed $50` half", async () => {
    await aLost48("never reached the club");
    held = 46;
    await typeAndLeave("50");
    refusedAs(46, "Changed to $46 on another screen. You typed $50: type it again to replace it.");
  });

  it("RL-4 48 stored and lost; another screen stores 46 over it: the same as RL-3", async () => {
    await aLost48("stored, answer lost");
    held = 46;
    await typeAndLeave("50");
    refusedAs(46, "Changed to $46 on another screen. You typed $50: type it again to replace it.");
  });

  it("case 6 48 never reached; another screen stores 46; the box left again with nothing typed: the 48 resent is refused naming 46", async () => {
    await aLost48("never reached the club");
    held = 46;
    await leaveAgain();
    refusedAs(46, "Changed to $46 on another screen. You typed $48: type it again to replace it.");
  });

  /** RL-3, before the box is typed in again. */
  const afterRL3 = async () => {
    await aLost48("never reached the club");
    held = 46;
    await typeAndLeave("50");
    refusedAs(46, "Changed to $46 on another screen. You typed $50: type it again to replace it.");
  };

  it("RL-5 after RL-3, 50 typed again: stored 50", async () => {
    await afterRL3();
    await typeAndLeave("50");
    savedAs(50, "typed again over the 46 the club named, the 50 was not kept");
    expect(sawAll().at(-1), "after the refusal the press did not say it saw the 46 alone").toEqual([46]);
  });

  it("RL-5 after RL-3 a THIRD screen's 47 lands first: refused naming 47 (N6: what was seen is the 46 alone)", async () => {
    await afterRL3();
    held = 47;
    await typeAndLeave("50");
    refusedAs(47, "Changed to $47 on another screen. You typed $50: type it again to replace it.");
    expect(sawAll().at(-1)).toEqual([46]);
  });

  it("RL-5 after RL-3 a third screen puts the 44 back: refused naming 44, because the refusal left the 46 as the only figure seen (R3)", async () => {
    await afterRL3();
    held = 44;
    await typeAndLeave("50");
    refusedAs(44, "Changed to $44 on another screen. You typed $50: type it again to replace it.");
  });

  for (const [variant, losses, other] of [
    ["the club holds 44: neither reached it", ["never reached the club", "never reached the club"], null],
    ["the club holds 48: the first was stored", ["stored, answer lost", "never reached the club"], null],
    ["the club holds 50: the second was stored", ["never reached the club", "stored, answer lost"], null],
    ["another screen stored 46", ["never reached the club", "never reached the club"], 46],
  ] as const) {
    it(`RL-6 48 lost, 50 lost, then 52 typed; ${variant}`, async () => {
      await aLost48(losses[0]);
      club.next = [losses[1]];
      await typeAndLeave("50");
      expect(said(), "case 8: the second lost answer is not said beside the box in the box's own sentence").toContain(CASE_1);
      if (other !== null) held = other;
      await typeAndLeave("52");
      expect(sawAll().at(-1), "after two lost answers the press forgot a figure the club may hold").toEqual([50, 48, 44]);
      if (other === null) savedAs(52, "the 52, typed over the secretary's own lost figures, was refused as another screen's");
      else refusedAs(46, "Changed to $46 on another screen. You typed $52: type it again to replace it.");
    });
  }

  it("RL-7 48 lost; 50 typed and ITS answer lost: case 1 again, never Saved, never Not saved; left again untouched: Saved, stored 50", async () => {
    await aLost48("never reached the club");
    club.next = ["never reached the club"];
    await typeAndLeave("50");
    expect(said(), "the second lost answer is not said beside the box in the box's own sentence").toContain(CASE_1);
    expect(said(), "a lost answer is called Saved").not.toMatch(/\bSaved\b/);
    expect(said(), "a lost answer is called Not saved").not.toMatch(/\bnot saved\b/i);
    expect(shows()).toBe("50");

    await leaveAgain();
    savedAs(50, "sent again as the words ask, the 50 was not kept");
    expect(sawAll().at(-1), "the 50 sent again forgot a figure the club may hold").toEqual([50, 48, 44]);
  });

  it("RL-8 48 never reached; another screen stores 46 and then 44 again; 50 typed: Saved (N5, the figure seen is the figure stored)", async () => {
    await aLost48("never reached the club");
    held = 46;
    held = 44;
    await typeAndLeave("50");
    savedAs(50, "the 50 was refused, though the club holds the very 44 the secretary saw");
  });

  it("RL-9 48 never reached; a lock refuses the 50; the lock lifted, the box left again: the lock's words alone, then Saved", async () => {
    await aLost48("never reached the club");
    club.next = [{ lock: LOCKED }];
    await typeAndLeave("50");
    expect(held).toBe(44);
    expect(said(), "the lock's own words are not said").toContain(LOCKED);
    expect(said(), "beside a lock, the screen speaks of another screen").not.toMatch(/on another screen|type it again|You typed/);
    expect(shows(), "the lock threw away the 50 the secretary typed").toBe("50");

    await leaveAgain();
    savedAs(50, "the lock moved what the press had seen, so the same 50 was refused once the lock lifted");
    expect(sawAll().slice(1), "a lock moved what was seen").toEqual([[48, 44], [48, 44]]);
  });

  it("RL-9 the same, and another screen's 46 landed while it was locked: left again, refused naming 46", async () => {
    await aLost48("never reached the club");
    club.next = [{ lock: LOCKED }];
    await typeAndLeave("50");
    expect(said()).toContain(LOCKED);
    held = 46;
    await leaveAgain();
    refusedAs(46, "Changed to $46 on another screen. You typed $50: type it again to replace it.");
  });

  it("RL-10 the slow one: the 48 is held on the way, the 50 is stored, then the 48 lands: the door refuses it, the club keeps 50", async () => {
    await aLost48("held on the way");
    await typeAndLeave("50");
    savedAs(50, "the 50 typed after a 48 still on its way was refused");
    expect(club.late, "CONTROL: the 48 is not still on its way").toHaveLength(1);
    const landed = club.decide(club.late[0]);
    expect(landed.ok, "the late 48, which saw only the 44, went over the 50 stored after it").toBe(false);
    expect(landed.changed).toEqual({ amount: 50 });
    expect(held, "the late 48 was written over the 50").toBe(50);
  });

  for (const [variant, how, other] of [
    ["the club holds 44", "never reached the club", null],
    ["the club holds 48", "stored, answer lost", null],
    ["another screen stored 46", "never reached the club", 46],
  ] as const) {
    it(`RL-12 after a lost 48, the box cleared and left; ${variant}`, async () => {
      await aLost48(how);
      if (other !== null) held = other;
      await typeAndLeave("");
      if (other === null) {
        expect(held, "the box cleared over the secretary's own lost 48 was refused as another screen's").toBe(0);
        expect(said()).not.toMatch(ANY_LOST_WORDS);
        expect(said()).not.toMatch(/on another screen/);
      } else refusedAs(46, "Changed to $46 on another screen. You cleared it: clear it again to replace it.");
    });
  }
});

/**
 * A FAILURE AFTER WHICH THE CLUB CANNOT HOLD WHAT WAS SENT ADDS NOTHING TO WHAT WAS SEEN (R1: "every figure this person sent ...
 * whose answer never came"; the design's section 2, `no`). No signal when the box was left: nothing left the phone. Signed out, or
 * another event open: the club answered, and refused it unrun. So the next press has seen the 44 alone, as a first press does, and
 * the box keeps those words, not case 1's. The builder's deviation 1 (`build-1895-retype`): the design's section 5 had every throw
 * of a box put its figure beside the one seen; section 2 and R1 say only an answer that may have gone through does.
 */
describe("a box's press that cannot have been stored moves nothing of what was seen", () => {
  const blanked = (digest?: string) => Object.assign(new Error("blanked"), digest ? { digest } : {});
  const NOT_STORED: [string, () => void, How, () => void, string][] = [
    ["no signal when the box was left", phoneHasNoSignal, "never reached the club", () => void Object.assign(globalThis.navigator, { onLine: true }), NO_SIGNAL_PRESS_AGAIN],
    ["signed out in another tab", () => void theClubAnswers({ signedIn: false, reaches: true }), { throws: blanked() }, () => void theClubAnswers(ALL_WELL), pressFailureWords("signed-out")],
    ["another event open in this browser", () => {}, { throws: blanked(OTHER_EVENT_DIGEST) }, () => {}, OTHER_EVENT_WORDS],
  ];
  it.each(NOT_STORED)("%s: 48 not stored, said in its own words; 50 typed then has seen the 44 alone, and is Saved", async (_, given, how, after, words) => {
    held = 44;
    screen = await pressable(page(44));
    given();
    club.next = [how];
    await typeAndLeave("48");
    after();
    expect(held, "CONTROL: the club took the 48, so this is another case").toBe(44);
    expect(club.reported, "the failure was thrown on to React, and took the list off the screen").toEqual([]);
    expect(said(), "the failure is not said in its own words").toContain(words);
    expect(said(), "a press that cannot have been stored is said to be one that may have been").not.toContain(CASE_1);
    expect(shows(), "the box lost the figure typed").toBe("48");

    await typeAndLeave("50");
    expect(sawAll(), "a press nothing can have stored put its 48 beside the 44 seen, as if the club might hold it").toEqual([[44], [44]]);
    expect(Array.isArray(sawIn(runnerUp()[1])), "the press after it says a list: what was seen widened").toBe(false);
    savedAs(50, "typed over the 44 the club holds and the secretary saw, the 50 was not kept");
  });
});

/**
 * F3 (the review of #1895, F3; the merge design, section 7). A box refused for a lock keeps what its press saw, for the press that
 * will send it again. But once the secretary types the club's own figure back, the row owes nothing: nothing is sent and the lock's
 * words go. What it saw then is over. When another screen later stores 30 and the box shows 30, a figure typed over it saw 30, and
 * is the secretary's own; it must not say it saw the 44 of a press that was settled by putting the figure back.
 */
describe("a box put back after a lock, then typed over another screen's figure", () => {
  /** Runner-up open on 44; 48 typed and refused for a lock; the box says the lock's words and keeps the 48. */
  const a48Locked = async () => {
    held = 44;
    screen = await pressable(page(44));
    club.next = [{ lock: LOCKED }];
    await typeAndLeave("48");
    expect(held, "CONTROL: the lock let the 48 through").toBe(44);
    expect(said(), "CONTROL: the lock's own words are not said").toContain(LOCKED);
    expect(shows()).toBe("48");
  };
  /** Another screen stores 30, and the prize list is drawn again with it. */
  const anotherScreenStores30 = async () => {
    held = 30;
    on().show(page(30));
    await settled();
  };

  it("F3 the lock's 48 put back to 44, another screen stores 30, the box shows 30, 35 typed: Saved, and it saw 30", async () => {
    await a48Locked();
    await typeAndLeave("44");
    expect(runnerUp(), "the club's own figure, put back, was sent").toHaveLength(1);
    expect(said(), "the box shows what the club holds, and the lock's words are still there").not.toContain(LOCKED);

    await anotherScreenStores30();
    expect(shows(), "CONTROL: the box did not follow the 30 another screen stored, so the secretary never saw it").toBe("30");

    await typeAndLeave("35");
    savedAs(35, "35, typed over the 30 the box showed, was refused as another screen's: the press said it saw the 44 of a press already settled");
    expect(sawAll().at(-1), "the press said it saw the figure of the locked press, not the 30 the box showed").toEqual([30]);
  });

  it("F3 CONTROL the lock's 48 NOT put back: another screen stores 30, the box still shows the 48, 35 typed: refused naming 30, and it saw 44", async () => {
    await a48Locked();
    await anotherScreenStores30();
    expect(shows(), "CONTROL: the box let go of the 48 the club never stored").toBe("48");

    await typeAndLeave("35");
    refusedAs(30, "Changed to $30 on another screen. You typed $35: type it again to replace it.");
    expect(sawAll().at(-1), "a row that still owes its press forgot what that press saw").toEqual([44]);
  });
});
