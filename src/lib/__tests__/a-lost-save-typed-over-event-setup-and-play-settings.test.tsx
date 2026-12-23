import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** How a press is answered: it arrives; the club stores it and the answer is lost; or it is lost before it reaches the club. */
type Loss = "stored, answer lost" | "never reached the club";
type Answer = { ok: boolean; error?: string; changed?: Record<string, unknown>; kept?: { startOn: string; endOn: string } };

/**
 * The club behind both forms: every press of an action it judges, how the next ones are answered, how it judges each, and what was
 * thrown on to React (an error a press did not catch: with no boundary round the card, React takes the whole card off the screen).
 */
const club = vi.hoisted(() => {
  const state = {
    sent: [] as [string, ...unknown[]][],
    next: [] as Loss[],
    decide: {} as Record<string, (args: unknown[]) => Answer>,
    thrown: [] as unknown[],
  };
  // React looks this up as it loads, so it is given before anything is imported.
  (globalThis as { reportError?: (e: unknown) => void }).reportError = (e) => void state.thrown.push(e);
  return state;
});
function actionModule() {
  return new Proxy(
    {},
    {
      // Every action is there to be called: without this the mock has "no such export" the moment one is.
      has: () => true,
      get: (_t, key) =>
        typeof key === "string" && key !== "then"
          ? async (...args: unknown[]) => {
              const decide = club.decide[key];
              if (!decide) return { ok: true };
              club.sent.push([key, ...args]);
              const how = club.next.shift();
              if (how === "never reached the club") throw new TypeError("Failed to fetch");
              const answer = decide(args);
              if (how === "stored, answer lost") throw new TypeError("Failed to fetch");
              return answer;
            }
          : undefined,
    },
  ) as Record<string, unknown>;
}
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/event",
}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} })); // it measures the page, and this one is not laid out
vi.mock("@/app/actions/courses", actionModule);
vi.mock("@/app/actions/settings", actionModule);
vi.mock("@/app/actions/standard-tees", actionModule);
vi.mock("@/app/actions/tournament", actionModule);
// A plain link: `next/link` watches the window, and there is none here.
vi.mock("@/components/RoomLink", () => ({ default: ({ children, ...rest }: React.ComponentProps<"a">) => <a {...rest}>{children}</a> }));
vi.mock("@/components/CoursePicker", () => ({ CoursePicker: () => null }));

import { EventSetupClient } from "@/components/EventSetupClient";
import { PlaySettings } from "@/components/PlaySettings";
import { lookAgain } from "@/lib/domain/seen-figure";
import { DEFAULT_SETTINGS, TEE_POLICY_LABEL, type TeePolicy, type TournamentSettings } from "@/lib/tournament-settings";
import { act, pressable } from "./pressable";
import { seenIn } from "./a-press-says-what-it-saw";

/**
 * A SAVE WHOSE ANSWER WAS LOST, TYPED OVER, IS THE ORGANIZER'S OWN FIGURE, NOT ANOTHER SCREEN'S: EVENT SETUP AND PLAYERS & SCORING
 * (the CI red of #1895, 23 Dec 2026; the builder's finding 1). Hard cases by the Test Engineer, not the builder, worked from the
 * ruling (`domain/seen-figure.ts` rules 2 and 4) and the walk of `e2e/a-lost-answer-is-never-called-saved.spec.ts`.
 *
 * The same walk as the Entry terms card (`a-lost-save-typed-over-is-the-persons-own.test.tsx`), on the two other forms that say what
 * their person saw (`useSeenFigures`): the club stores a change and its answer is lost; the organizer puts the first figure back, or
 * types another. The club holds their own lost change, so the next press is over THAT, and must not be refused as another screen's.
 *
 *   EVENT-1  Event setup, the format: Stroke play, Match play stored and its answer lost, Stroke play put back.
 *   EVENT-2  Event setup, the days: the days moved, stored and the answer lost, then moved again.
 *   EVENT-3  Event setup, the days, never reached the club: Save dates again, nothing typed, repeats what it saw (kept as it is).
 *   PLAY-1   Players & scoring, the tee policy: own tees, a flight's tees stored and its answer lost, own tees put back.
 *   PLAY-2   the same, then the tournament's tees for everyone.
 *   PLAY-3   the same, never reached the club: Save settings again, nothing chosen, repeats what it saw.
 *
 * RED on bd0e27384 (by reading; not run): EVENT-1, EVENT-2, PLAY-1..3. EVENT-3 is green there and must stay green. Left out, awaiting
 * a ruling: a DIFFERENT figure typed after a save that never reached the club.
 */

const MAY_NOT_HAVE = /may not have saved|cannot tell whether this went through|may already have gone through/;
const ANOTHER_SCREEN = / (on another screen|meanwhile)\. /;
const NBSP = String.fromCharCode(160);
const plain = (words: string) => words.split(NBSP).join(" ");

let screen: Awaited<ReturnType<typeof pressable>> | null = null;
const on = () => {
  if (!screen) throw new Error("nothing was drawn");
  return screen;
};
const said = () => plain(on().text());
/** Every answer that can come has come, and the screen has been drawn with it. What React threw on is kept, not thrown here. */
const settled = async () => {
  for (let i = 0; i < 2; i++) {
    try {
      await act(async () => {
        await new Promise((done) => setTimeout(done, 0));
      });
    } catch (e) {
      club.thrown.push(e);
    }
  }
};
const buttonSaying = (words: RegExp) => on().find(String(words), (n) => n.nodeName === "BUTTON" && words.test(plain(n.textContent).trim()));
const sentTo = (action: string) => club.sent.filter(([name]) => name === action).map(([, ...args]) => args);

beforeEach(() => {
  club.sent = [];
  club.next = [];
  club.thrown = [];
  club.decide = {};
  // The club cannot be asked after a failed press (`press-in-words.ts`): nobody can tell whether it went through.
  vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));
});
afterEach(() => {
  screen?.close();
  screen = null;
  vi.unstubAllGlobals();
});

describe("Event setup: a lost save, then the form changed again", () => {
  const DAYS_A = { startOn: "2099-06-12", endOn: "2099-06-13" };
  const DAYS_B = { startOn: "2099-07-10", endOn: "2099-07-11" };
  const DAYS_C = { startOn: "2099-08-14", endOn: "2099-08-15" };
  /** What the club holds of the event's decisions. */
  let held = { format: "stroke", ...DAYS_A };
  const formatWords = (f: string) => (f === "stroke" ? "stroke play" : "match play");

  const form = () => (
    <EventSetupClient
      playersCount={4}
      today="2099-01-01"
      hasKnockout={false}
      courses={[{ id: "c1", name: "zz-Larchmere Links", city: "", address: "" }]}
      // A tournament with a round: the Overall result is only asked then.
      roundFormats={["Stroke Play"]}
      initial={{
        name: "zz-Spring Medal", playKind: "tournament", ...DAYS_A, dates: "", datesTentative: false,
        format: "stroke", course: "zz-Larchmere Links", courseId: "c1", courseMode: "fixed", city: "", address: "",
        regDeadline: "", regOpens: "", capacity: 32, playerCountMode: "registration", manualPlayerCount: 0,
      }}
    />
  );
  const formatChoice = (words: string) =>
    on().find(`the ${words} choice`, (n) => n.nodeName === "INPUT" && n.props.type === "radio" && n.props.name === "fmt" && plain(n.parentNode?.textContent ?? "").trim() === words);
  const choose = (words: string) => on().fire(formatChoice(words), "onChange");
  const day = (which: "first" | "last") =>
    on().find(`the ${which} day`, (n) => n.nodeName === "INPUT" && n.getAttribute("aria-label") === `Tournament dates, ${which} day`);
  const moveDays = (to: { startOn: string; endOn: string }) => {
    on().fire(day("first"), "onChange", { target: { value: to.startOn } });
    on().fire(day("last"), "onChange", { target: { value: to.endOn } });
  };
  const saveEvent = () => buttonSaying(/^(Save event|Saved|Adding the course…)$/);
  const press = async (button: ReturnType<typeof buttonSaying>) => {
    on().press(button);
    await settled();
  };
  const heldDays = () => ({ startOn: held.startOn, endOn: held.endOn });

  beforeEach(() => {
    held = { format: "stroke", ...DAYS_A };
    // Rule 2 and rule 4: a decision sent over one the club no longer holds is refused once, naming it; one it holds already is Saved.
    club.decide.saveEvent = (args) => {
      const press = args[0] as { format?: string };
      if (press.format === undefined || press.format === held.format) return { ok: true };
      const saw = seenIn(args, "format");
      if (saw !== undefined && saw !== held.format) {
        return { ok: false, error: lookAgain("The format", formatWords(held.format)), changed: { format: held.format } };
      }
      held = { ...held, format: press.format };
      return { ok: true };
    };
    club.decide.setTournamentDates = (args) => {
      const [startOn, endOn] = args as [string, string];
      if (startOn === held.startOn && endOn === held.endOn) return { ok: true, kept: { startOn, endOn } };
      const saw = { startOn: seenIn(args, "startOn"), endOn: seenIn(args, "endOn") };
      if (saw.startOn !== undefined && (saw.startOn !== held.startOn || saw.endOn !== held.endOn)) {
        return { ok: false, error: lookAgain("The days", `${held.startOn} to ${held.endOn}`, true), changed: heldDays() };
      }
      held = { ...held, startOn, endOn };
      return { ok: true, kept: { startOn, endOn } };
    };
  });

  it("EVENT-1 Match play stored and its answer lost, Stroke play put back: it can be sent, is the organizer's own, and is Saved", async () => {
    screen = await pressable(form());
    club.next = ["stored, answer lost"];
    choose("Match play");
    await press(saveEvent());
    expect(held.format, "CONTROL: the club did not store match play, so no answer was lost").toBe("match");
    expect(club.thrown, "the lost answer was thrown on, and took the form off the screen").toEqual([]);
    expect(said(), "the lost answer is not said").toMatch(MAY_NOT_HAVE);

    // Stroke play put back: what the screen opened on, and NOT what the club holds.
    choose("Stroke play");
    expect(plain(saveEvent().textContent).trim(), "Stroke play put back after a lost answer is called Saved, over a club that holds match play").toBe("Save event");
    expect(saveEvent().props.disabled, "Stroke play put back after a lost answer cannot be sent: Save event is shut").toBeFalsy();
    await press(saveEvent());
    expect(held.format, "the organizer's own lost save, put back, was refused as another screen's: the club still holds match play").toBe("stroke");
    expect(sentTo("saveEvent").map((args) => seenIn(args, "format")), "the put-back said it saw what the screen opened on, not its own lost match play").toEqual(["stroke", "match"]);
    expect(said(), "the put-back is said to be another screen's change").not.toMatch(ANOTHER_SCREEN);
    expect(plain(saveEvent().textContent).trim(), "the put-back was stored and the form does not say Saved").toBe("Saved");
  });

  it("EVENT-2 the days moved, stored and the answer lost, then moved again: over the organizer's own days, and kept", async () => {
    screen = await pressable(form());
    club.next = ["stored, answer lost"];
    moveDays(DAYS_B);
    await press(buttonSaying(/^Save dates$/));
    expect(heldDays(), "CONTROL: the club did not store the days, so no answer was lost").toEqual(DAYS_B);
    expect(club.thrown).toEqual([]);
    expect(said(), "the lost answer is not said").toMatch(MAY_NOT_HAVE);

    moveDays(DAYS_C);
    await press(buttonSaying(/^Save dates$/));
    expect(heldDays(), "the days moved over the organizer's own lost days were refused as another screen's").toEqual(DAYS_C);
    const saws = sentTo("setTournamentDates").map((args) => ({ startOn: seenIn(args, "startOn"), endOn: seenIn(args, "endOn") }));
    expect(saws, "the second move said it saw the days the screen opened on, not the days its own lost save left").toEqual([DAYS_A, DAYS_B]);
    expect(said(), "the second move is said to be over another screen's days").not.toMatch(ANOTHER_SCREEN);
  });

  it("EVENT-3 the days moved and never reached the club: Save dates again, nothing typed, repeats what it saw and is kept", async () => {
    screen = await pressable(form());
    club.next = ["never reached the club"];
    moveDays(DAYS_B);
    await press(buttonSaying(/^Save dates$/));
    expect(heldDays(), "CONTROL: it reached the club, so this is the other case").toEqual(DAYS_A);
    expect(said(), "the lost answer is not said").toMatch(MAY_NOT_HAVE);

    await press(buttonSaying(/^Save dates$/));
    expect(heldDays(), "sent again as the words ask, the days were not kept").toEqual(DAYS_B);
    const sent = sentTo("setTournamentDates");
    expect(sent.map(([startOn, endOn]) => ({ startOn, endOn }))).toEqual([DAYS_B, DAYS_B]);
    expect(sent.map((args) => ({ startOn: seenIn(args, "startOn"), endOn: seenIn(args, "endOn") })), "sent again untouched, the press no longer said it saw the days it began over").toEqual([DAYS_A, DAYS_A]);
  });
});

describe("Players & scoring: a lost save of who may play other tees, then the policy chosen again", () => {
  const OWN: TeePolicy = "own";
  const FLIGHT: TeePolicy = "flight";
  const ONE: TeePolicy = "one";
  /** What the club holds, setting by setting. */
  let held: TournamentSettings = { ...DEFAULT_SETTINGS, teePolicy: OWN };

  const card = (settings: TournamentSettings) => (
    <PlaySettings
      mode="tournament"
      settings={settings}
      canEdit
      tees={[{ id: "t1", name: "White", courseRating: 71.2, slopeRating: 131, rated: true }]}
      defaultTeeId="t1"
      howInHere={false}
      shareHere={false}
      teesHere
    />
  );
  const radio = (policy: TeePolicy) =>
    on().find(TEE_POLICY_LABEL[policy], (n) => n.nodeName === "INPUT" && n.props.type === "radio" && (n.parentNode?.textContent ?? "").includes(TEE_POLICY_LABEL[policy]));
  const choose = async (policy: TeePolicy) => {
    on().fire(radio(policy), "onChange");
    await settled();
  };
  const saveSettings = () => buttonSaying(/^(Save settings|Saved|Saving…)$/);
  const save = async () => {
    on().press(saveSettings());
    await settled();
  };
  const saws = () => sentTo("saveTournamentSettings").map((args) => seenIn(args, "teePolicy"));

  beforeEach(() => {
    held = { ...DEFAULT_SETTINGS, teePolicy: OWN };
    // Rule 2 and rule 4, as `a-tee-policy-nobody-chose-is-not-sent.test.tsx` has the club answer.
    club.decide.saveTournamentSettings = (args) => {
      const sent = args[0] as Partial<TournamentSettings>;
      const saw = seenIn(args, "teePolicy");
      if (sent.teePolicy !== undefined && sent.teePolicy !== held.teePolicy && saw !== undefined && saw !== held.teePolicy) {
        return {
          ok: false,
          error: `Who may play other tees was changed to “${TEE_POLICY_LABEL[held.teePolicy]}” on another screen. Look again before saving.`,
          changed: { teePolicy: held.teePolicy },
        };
      }
      held = { ...held, ...(sent.teePolicy === undefined ? {} : { teePolicy: sent.teePolicy }) };
      return { ok: true };
    };
  });

  /** A flight's tees chosen over own tees and saved; the club stores it, or never has it; the answer is lost either way. */
  const aFlightsTeesLost = async (how: Loss) => {
    screen = await pressable(card(held));
    club.next = [how];
    await choose(FLIGHT);
    await save();
    expect(held.teePolicy, "CONTROL: the club holds the wrong policy for this case, so it proves nothing").toBe(how === "stored, answer lost" ? FLIGHT : OWN);
    expect(club.thrown, "the lost answer was thrown on to React, and took the card off the screen").toEqual([]);
    expect(said(), "the lost answer is not said beside Save settings").toMatch(MAY_NOT_HAVE);
    expect(radio(FLIGHT).props.checked, "the policy the organizer chose is gone from the card").toBe(true);
  };

  it("PLAY-1 a flight's tees stored and the answer lost, own tees put back: it can be sent, is the organizer's own, and is Saved", async () => {
    await aFlightsTeesLost("stored, answer lost");
    await choose(OWN);
    expect(saveSettings().props.disabled, "own tees put back after a lost answer cannot be sent: Save settings is shut, over a club that holds a flight's tees").toBeFalsy();
    await save();
    expect(held.teePolicy, "the organizer's own lost choice, chosen over, was refused as another screen's").toBe(OWN);
    expect(saws(), "the put-back said it saw what the card opened on, not its own lost choice").toEqual([OWN, FLIGHT]);
    expect(said(), "the put-back is said to be another screen's change").not.toMatch(ANOTHER_SCREEN);
    expect(plain(saveSettings().textContent).trim(), "the put-back was stored and the card does not say Saved").toBe("Saved");
  });

  it("PLAY-2 a flight's tees stored and the answer lost, then the tournament's tees for everyone: over the organizer's own, and kept", async () => {
    await aFlightsTeesLost("stored, answer lost");
    await choose(ONE);
    await save();
    expect(held.teePolicy, "one set for everyone, chosen over the organizer's own lost choice, was refused as another screen's").toBe(ONE);
    expect(saws()).toEqual([OWN, FLIGHT]);
    expect(said()).not.toMatch(ANOTHER_SCREEN);
  });

  it("PLAY-3 a flight's tees never reached the club: Save settings again, nothing chosen, repeats what it saw and is kept", async () => {
    await aFlightsTeesLost("never reached the club");
    await save();
    expect(held.teePolicy, "sent again as the words ask, a flight's tees were not kept").toBe(FLIGHT);
    expect(saws(), "sent again untouched, the press no longer said it saw the own tees it began over").toEqual([OWN, OWN]);
  });
});
