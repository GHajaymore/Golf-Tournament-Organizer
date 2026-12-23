import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** How a press is answered: it arrives; the club stores it and the answer is lost; or it is lost before it reaches the club. */
type Loss = "stored, answer lost" | "never reached the club";
/** Either of those; or the club stores it and the door answers with nothing at all, as Next does when a redirect brought no screen. */
type How = Loss | "answered with nothing";
/** The days a door says it kept, in the door's own shape (`KeptDays`, `services/event-days.ts`): the two days and their sentence. */
type Kept = { startOn: string; endOn: string; dates: string };
type Answer = { ok: boolean; error?: string; changed?: Record<string, unknown>; kept?: Kept };
/**
 * The days as a door answers with them. The form takes all three as stored (`onlyDays`), and draws the sentence under the boxes
 * (`EventWhen`), so an answer without it is one no door gives, and takes the form off the screen. The words are this test's own.
 */
const keptAs = (d: { startOn: string; endOn: string }): Kept => ({ startOn: d.startOn, endOn: d.endOn, dates: `kept: ${d.startOn}, ${d.endOn}` });

/**
 * The club behind both forms: every press of an action it judges, how the next ones are answered, how it judges each, and what was
 * thrown on to React (an error a press did not catch: with no boundary round the card, React takes the whole card off the screen).
 * `pick`: the course picker's own choice, as the person makes it (the picker itself is not drawn here).
 */
const club = vi.hoisted(() => {
  const state = {
    sent: [] as [string, ...unknown[]][],
    next: [] as How[],
    decide: {} as Record<string, (args: unknown[]) => Answer>,
    thrown: [] as unknown[],
    pick: null as ((id: string) => void) | null,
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
              if (how === "answered with nothing") return undefined;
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
vi.mock("@/components/CoursePicker", () => ({
  CoursePicker: ({ onChange }: { onChange: (id: string) => void }) => {
    club.pick = onChange;
    return null;
  },
}));

import { EventSetupClient } from "@/components/EventSetupClient";
import { PlaySettings } from "@/components/PlaySettings";
import { lookAgain, type SeenFact } from "@/lib/domain/seen-figure";
import { pressAsSeen } from "@/lib/services/seen-press";
import { pressFailureWords } from "@/lib/press-in-words";
import { DEFAULT_SETTINGS, TEE_POLICY_LABEL, type TeePolicy, type TournamentSettings } from "@/lib/tournament-settings";
import { act, pressable } from "./pressable";
import { seenAll, seenIn, seenRecords } from "./a-press-says-what-it-saw";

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
 *   EVENT-4  Event setup, the format: Match play saved by Save event and ANSWERED, Stroke play put back before the screen is drawn
 *            again: has seen match play (R1: a yes is how a figure is known). EVENT-5: the same for the days, then Save dates.
 *   PLAY-1   Players & scoring, the tee policy: own tees, a flight's tees stored and its answer lost, own tees put back.
 *   PLAY-2   the same, then the tournament's tees for everyone.
 *   PLAY-3   the same, never reached the club: Save settings again, nothing chosen, repeats what it saw.
 *   RL-14    the Golf Product Lead's ruling of 23 Dec 2026 (R1 to R6), its RL-1, RL-3 and RL-5 walks on the days (Save dates and
 *            Save event) and on the tee policy: after a lost answer the next press has seen BOTH the figure last known and the one
 *            sent, so a different figure typed then is the organizer's own, and another screen's is still refused, naming it.
 *   F1       Save dates and Save settings, the door answering with NOTHING (Next, after a redirect that brought no screen): the
 *            form stays, says the answer may not have come in `inWords`' sentence, and the next press has seen what was sent
 *            (the merge design for #1895, section 7: "The press was not answered."). CONTROL: a door that answers.
 *   F4       Event setup's days, the last day emptied: the club keeps that as a one-day event (`daysToKeep`), so after a lost
 *            answer the next press has seen the days AS THE CLUB KEEPS THEM, by either save. CONTROL: a last day given.
 *   F5       Event setup, a typed course's own card: the club keeps it when the course is only given another name, and drops
 *            it on any other move (#1881's `dropTheTypedCard`; the design's section 4, `typedCardIsKept`). After a lost rename,
 *            and after a yes, the next press has seen the card kept. CONTROL (the twin): a move to a club course drops it.
 *
 * F1, F4 and F5 are RED at f9d28e584 (by reading; not run) and turn green with the design's fixes; their CONTROL rows are green
 * on both. F5's club keeps the card by the ruling #1881 brought (design section 4), written here from its words, not its code.
 *
 * RED on bd0e27384 (by reading; not run): EVENT-1, EVENT-2, PLAY-1..3. EVENT-3 is green there and must stay green. The clubs judge a
 * press with the door's own judge (`pressAsSeen`), and EVENT-3, PLAY-3 and RL-14 read the list of figures a press saw after a lost
 * answer (the Principal Engineer's design for #1895): they do not pass until that build.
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
  club.pick = null;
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
  /** Every pair of days a press says the club may hold, the newest first: one, unless an answer was lost before it. */
  const daysSeen = (args: unknown[]) => seenRecords(args).map((r) => ({ startOn: r.startOn, endOn: r.endOn }));

  /** The format, and the days as ONE decision (rule 5, R4: the first and last day are seen whole). */
  const EVENT_FACTS: readonly SeenFact[] = [
    { name: "format", parts: ["format"], decides: true },
    { name: "days", parts: ["startOn", "endOn"], decides: true },
  ];
  const DAYS_FACT: readonly SeenFact[] = EVENT_FACTS.filter((f) => f.name === "days");
  /** The door's refusal of a fact, in the ruling's words, naming what the club holds. */
  const refusalOf = (fact: string): Answer =>
    fact === "format"
      ? { ok: false, error: lookAgain("The format", formatWords(held.format)), changed: { format: held.format } }
      : { ok: false, error: lookAgain("The days", `${held.startOn} to ${held.endOn}`, true), changed: heldDays() };
  const daysWords = (d: { startOn: string; endOn: string }) => `The days were changed to ${d.startOn} to ${d.endOn} on another screen. Look again before saving.`;

  beforeEach(() => {
    held = { format: "stroke", ...DAYS_A };
    // Rule 2 and rule 4, R1 and R2, by the door's own judge: a decision sent over one the club holds and the organizer never saw is
    // refused once, naming it; one it holds already is Saved.
    club.decide.saveEvent = (args) => {
      const press = args[0] as { format?: string; startOn?: string; endOn?: string };
      const judged = pressAsSeen(EVENT_FACTS, held, press);
      if (!judged.ok) return refusalOf(judged.fact);
      const writes = judged.write;
      held = {
        format: writes.includes("format") ? String(press.format) : held.format,
        startOn: writes.includes("startOn") ? String(press.startOn) : held.startOn,
        endOn: writes.includes("endOn") ? String(press.endOn) : held.endOn,
      };
      // As `saveEvent` answers: the days it kept only when it wrote them.
      return writes.includes("startOn") || writes.includes("endOn") ? { ok: true, kept: keptAs(heldDays()) } : { ok: true };
    };
    club.decide.setTournamentDates = (args) => {
      const [startOn, endOn, , rest] = args as [string, string, boolean, { saw?: unknown } | undefined];
      const judged = pressAsSeen(DAYS_FACT, held, { startOn, endOn, saw: rest?.saw });
      if (!judged.ok) return refusalOf("days");
      held = { ...held, startOn, endOn };
      return { ok: true, kept: keptAs({ startOn, endOn }) };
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

  /** The form as the page draws it where what it shows of the course is not what the event holds. */
  const drawn = (shows: { course: string; courseId: string }, holds: { course: string; courseId: string }) => {
    const { initial, ...rest } = form().props as React.ComponentProps<typeof EventSetupClient>;
    return (
      <EventSetupClient
        {...rest}
        initial={{ ...initial, ...shows }}
        stored={{ ...holds, courseMode: "fixed", card: { pars: "", strokeIndex: "" }, ...DAYS_A, format: "stroke", playerCountMode: "registration" }}
      />
    );
  };
  it("P-COPY-CARD the course has left the club's list, so the line is drawn empty and asks: Match play saved sends no course, and never an empty one over its name", async () => {
    screen = await pressable(drawn({ course: "", courseId: "" }, { course: "zz-Fallowmere Links", courseId: "" }));
    choose("Match play");
    await press(saveEvent());
    expect(held.format, "CONTROL: the press did not reach the club").toBe("match");
    const [sent] = sentTo("saveEvent")[0] as [Record<string, unknown>];
    for (const part of ["course", "courseId", "courseMode"]) expect(sent, "the empty course line was sent as the organizer's choice").not.toHaveProperty(part);
  });
  it("P-COPY-CARD CONTROL a course the event only inherits from its club is drawn, and is still sent with any save", async () => {
    screen = await pressable(drawn({ course: "zz-Larchmere Links", courseId: "c1" }, { course: "", courseId: "" }));
    choose("Match play");
    await press(saveEvent());
    expect(sentTo("saveEvent")[0][0]).toMatchObject({ course: "zz-Larchmere Links", courseId: "c1", courseMode: "fixed" });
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

  it("EVENT-3 the days moved and never reached the club: Save dates again, nothing typed, its seen days still hold the first, and it is kept", async () => {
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
    expect(sent.map(daysSeen), "sent again untouched, the press no longer said it may be over the days the club was last known to hold").toEqual([[DAYS_A], [DAYS_B, DAYS_A]]);
  });

  /*
   * EVENT-4 and EVENT-5: Save event ANSWERED YES, and the next change made before the club's new screen is drawn (this form is never
   * drawn again here, which is that window; CI 51314927180 on #1895 walked into it in a browser, `a-lost-save-put-back-is-the-organizers-own.spec.ts:119`).
   * R1 of the ruling of 23 Dec 2026: what a press saw is the figure the club was last KNOWN to hold, and a yes is how it is known. So the
   * next press has seen what the yes stored, and is never refused as another screen's change over the organizer's own saved figure.
   * RED on 2a28a9c17 by reading (not run): the yes forgets the facts typed (`useSeenFigures().press`) before Save event's after-yes
   * step asks `mine(...)` of them, so what the club said yes to is never kept and the next press says it saw the screen as drawn.
   */
  it("EVENT-4 Match play saved and answered, before the screen is drawn again; Stroke play put back: has seen match play, is stored, and is Saved", async () => {
    screen = await pressable(form());
    choose("Match play");
    await press(saveEvent());
    expect(held.format, "CONTROL: the club did not store match play").toBe("match");
    expect(club.thrown).toEqual([]);
    expect(plain(saveEvent().textContent).trim(), "CONTROL: the answer came and the form does not say Saved").toBe("Saved");

    choose("Stroke play");
    expect(plain(saveEvent().textContent).trim(), "CONTROL: Stroke play put back after a save is called Saved").toBe("Save event");
    await press(saveEvent());
    expect(sentTo("saveEvent").map((args) => seenAll(args, "format")), "after a yes, the next press said it saw the format the screen opened on, not the one the club said yes to").toEqual([["stroke"], ["match"]]);
    expect(held.format, "the put-back, over the organizer's own answered save, was refused as another screen's: the club still holds match play").toBe("stroke");
    expect(said(), "the put-back is said to be another screen's change").not.toMatch(ANOTHER_SCREEN);
    expect(plain(saveEvent().textContent).trim(), "the put-back was stored and the form does not say Saved").toBe("Saved");
  });

  it("EVENT-5 the days moved to B and saved by Save event, answered; C moved to and saved by Save dates: has seen B alone, and is kept", async () => {
    screen = await pressable(form());
    moveDays(DAYS_B);
    await press(saveEvent());
    expect(heldDays(), "CONTROL: the club did not store the days B").toEqual(DAYS_B);
    expect(club.thrown).toEqual([]);

    moveDays(DAYS_C);
    await press(buttonSaying(/^Save dates$/));
    expect(sentTo("setTournamentDates").map(daysSeen), "after Save event's yes, Save dates said it saw the days the screen opened on, not the days the club said yes to").toEqual([[DAYS_B]]);
    expect(heldDays(), "the days moved over the organizer's own answered days were refused as another screen's").toEqual(DAYS_C);
    expect(said(), "the second move is said to be over another screen's days").not.toMatch(ANOTHER_SCREEN);
  });

  /*
   * RL-14 (the ruling's finding 1): the RL-1, RL-3 and RL-5 walks on the days, by both saves. The club holds DAYS_A; DAYS_B is moved
   * to and its save never reaches the club; DAYS_C is moved to and saved. DAYS_D is another screen's.
   */
  const DAYS_D = { startOn: "2099-09-11", endOn: "2099-09-12" };
  const saveDates = () => press(buttonSaying(/^Save dates$/));
  const saveTheEvent = () => press(saveEvent());
  /** The days moved to B and saved by `save`; that save never reaches the club, and the form says so. */
  const daysBLost = async (save: () => Promise<void>) => {
    screen = await pressable(form());
    club.next = ["never reached the club"];
    moveDays(DAYS_B);
    await save();
    expect(heldDays(), "CONTROL: it reached the club, so this is the other case").toEqual(DAYS_A);
    expect(club.thrown).toEqual([]);
    expect(said(), "the lost answer is not said").toMatch(MAY_NOT_HAVE);
  };

  for (const [by, save, action] of [
    ["Save dates", saveDates, "setTournamentDates"],
    ["Save event", saveTheEvent, "saveEvent"],
  ] as const) {
    it(`RL-14 the days by ${by}: B never reached the club, C moved to and saved: kept, and nothing about another screen (RL-1)`, async () => {
      await daysBLost(save);
      moveDays(DAYS_C);
      await save();
      expect(heldDays(), "the days moved over the organizer's own lost days were refused as another screen's").toEqual(DAYS_C);
      expect(sentTo(action).map(daysSeen).at(-1), "the second move did not say both the days last known and its own lost days").toEqual([DAYS_B, DAYS_A]);
      expect(said()).not.toMatch(ANOTHER_SCREEN);
      expect(said(), "the club answered, and the form still speaks of a lost answer").not.toMatch(MAY_NOT_HAVE);
    });

    it(`RL-14 the days by ${by}: B never reached, another screen stores D, C moved to: refused naming D, no lost answer left (RL-3)`, async () => {
      await daysBLost(save);
      held = { ...held, ...DAYS_D };
      moveDays(DAYS_C);
      await save();
      expect(heldDays(), "the organizer's days went over another screen's they never saw").toEqual(DAYS_D);
      expect(said(), "the refusal does not name the days now held").toContain(daysWords(DAYS_D));
      expect(said(), "the club answered, and the form still speaks of a lost answer").not.toMatch(MAY_NOT_HAVE);
    });
  }

  it("RL-14 the days by Save dates: after RL-3, a third screen puts A back; Save dates again: refused naming A (R3, N6: what was seen is D alone)", async () => {
    await daysBLost(saveDates);
    held = { ...held, ...DAYS_D };
    moveDays(DAYS_C);
    await saveDates();
    expect(said()).toContain(daysWords(DAYS_D));
    held = { ...held, ...DAYS_A };
    await saveDates();
    expect(heldDays(), "after a refusal named D, the days once seen before it were taken as seen still, and C went over A").toEqual(DAYS_A);
    expect(sentTo("setTournamentDates").map(daysSeen).at(-1), "the refusal did not leave D as the only days seen").toEqual([DAYS_D]);
    expect(said()).toContain(daysWords(DAYS_A));
  });

  /*
   * F1 (the review of #1895, F1; the merge design, section 7). Next answers a press with nothing at all when a redirect brought no
   * screen with it. Nothing is not a yes, and it is not a refusal either: the club may have stored the days. The press must never
   * throw on to React (which takes the form off the screen); it is the lost case, "The press was not answered.", said in
   * `inWords`' sentence for a failure nobody can read, and what was sent is one of the figures the club may hold.
   */
  it("F1 Save dates, the door answers with nothing: the form stays, says it may not have gone through, and C moved to then has seen B", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      screen = await pressable(form());
      club.next = ["answered with nothing"];
      moveDays(DAYS_B);
      await saveDates();
      expect(heldDays(), "CONTROL: the club did not store the days, so this is another case").toEqual(DAYS_B);
      expect(club.thrown, "an answer of nothing was thrown on to React, and took the form off the screen").toEqual([]);
      expect(said(), "an answer of nothing is not said as a press whose answer nobody can read").toContain(pressFailureWords("unknown"));
      expect(
        logged.mock.calls.some(([e]) => e instanceof Error && e.message === "The press was not answered."),
        "an answer of nothing was not taken as the press not answered (the design's words), so no trace of it is left",
      ).toBe(true);
      expect(plain(buttonSaying(/^Save dates$/).textContent).trim(), "the days may not be stored, and Save dates is gone").toBe("Save dates");

      moveDays(DAYS_C);
      await saveDates();
      expect(heldDays(), "the days moved over the organizer's own days, stored behind an answer of nothing, were refused as another screen's").toEqual(DAYS_C);
      expect(sentTo("setTournamentDates").map(daysSeen), "after an answer of nothing the next press did not say it may be over the days it sent").toEqual([[DAYS_A], [DAYS_B, DAYS_A]]);
      expect(said()).not.toMatch(ANOTHER_SCREEN);
    } finally {
      logged.mockRestore();
    }
  });

  it("F1 CONTROL Save dates, the door answers yes: nothing thrown, nothing said of a lost answer, and the next press has seen B alone", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      screen = await pressable(form());
      moveDays(DAYS_B);
      await saveDates();
      expect(heldDays()).toEqual(DAYS_B);
      expect(club.thrown).toEqual([]);
      expect(said(), "an answer that came is said as one that may not have").not.toContain(pressFailureWords("unknown"));
      expect(logged.mock.calls.some(([e]) => e instanceof Error && e.message === "The press was not answered."), "an answer that came is called not answered").toBe(false);
      moveDays(DAYS_C);
      await saveDates();
      expect(heldDays()).toEqual(DAYS_C);
      expect(sentTo("setTournamentDates").map(daysSeen), "a yes left the days sent in what the next press saw").toEqual([[DAYS_A], [DAYS_B]]);
    } finally {
      logged.mockRestore();
    }
  });

  /*
   * F4 (the review of #1895, F4; the merge design, section 7). The club keeps an empty last day as the first (`daysToKeep`: "A blank
   * last day is a one-day event"), so a press of 9 Jan with the last day emptied leaves the club holding 9 Jan to 9 Jan. The hook
   * is told each fact "as the club will hold it", so after a lost answer the next press has seen 9 Jan to 9 Jan, not the 9 Jan and
   * nothing that no club ever holds; otherwise the organizer's own day is refused as another screen's.
   */
  const ONE_DAY_TYPED = { startOn: "2099-01-09", endOn: "" };
  const ONE_DAY_KEPT = { startOn: "2099-01-09", endOn: "2099-01-09" };
  /** The club behind both saves keeps an empty last day as the first day, as `daysToKeep` does, and answers with what it kept. */
  const theClubKeepsAOneDayEvent = () => {
    for (const action of ["saveEvent", "setTournamentDates"]) {
      const judge = club.decide[action];
      club.decide[action] = (args) => {
        const answer = judge(args);
        held = { ...held, endOn: held.endOn || held.startOn };
        return answer.ok ? { ...answer, kept: keptAs(heldDays()) } : answer;
      };
    }
  };

  for (const [by, save, action] of [
    ["Save dates", saveDates, "setTournamentDates"],
    ["Save event", saveTheEvent, "saveEvent"],
  ] as const) {
    it(`F4 by ${by}: 9 Jan with the last day emptied, kept as 9 to 9 Jan and the answer lost; 10 Jan typed as the last day: the organizer's own`, async () => {
      theClubKeepsAOneDayEvent();
      screen = await pressable(form());
      club.next = ["stored, answer lost"];
      moveDays(ONE_DAY_TYPED);
      await save();
      expect(heldDays(), "CONTROL: the club did not keep a one-day event on 9 Jan, so this proves nothing").toEqual(ONE_DAY_KEPT);
      expect(club.thrown).toEqual([]);
      expect(said(), "the lost answer is not said").toMatch(MAY_NOT_HAVE);

      on().fire(day("last"), "onChange", { target: { value: "2099-01-10" } });
      await save();
      expect(heldDays(), "the last day, typed over the organizer's own one-day event, was refused as another screen's").toEqual({ startOn: "2099-01-09", endOn: "2099-01-10" });
      expect(
        sentTo(action).map(daysSeen).at(-1),
        "after the lost answer the press said the days as typed (9 Jan and nothing), not as the club keeps them (9 to 9 Jan)",
      ).toEqual([ONE_DAY_KEPT, DAYS_A]);
      expect(said()).not.toMatch(ANOTHER_SCREEN);
    });

    it(`F4 CONTROL by ${by}: 9 to 11 Jan, kept and the answer lost; 12 Jan typed as the last day: the organizer's own, the days as sent`, async () => {
      theClubKeepsAOneDayEvent();
      screen = await pressable(form());
      club.next = ["stored, answer lost"];
      moveDays({ startOn: "2099-01-09", endOn: "2099-01-11" });
      await save();
      expect(heldDays(), "CONTROL: the club did not keep 9 to 11 Jan").toEqual({ startOn: "2099-01-09", endOn: "2099-01-11" });

      on().fire(day("last"), "onChange", { target: { value: "2099-01-12" } });
      await save();
      expect(heldDays()).toEqual({ startOn: "2099-01-09", endOn: "2099-01-12" });
      expect(sentTo(action).map(daysSeen).at(-1), "a last day that was given is no longer the one sent").toEqual([{ startOn: "2099-01-09", endOn: "2099-01-11" }, DAYS_A]);
      expect(said()).not.toMatch(ANOTHER_SCREEN);
    });
  }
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
  /** Every policy each press says the club may hold, the newest first. */
  const sawsAll = () => sentTo("saveTournamentSettings").map((args) => seenAll(args, "teePolicy"));

  /** Who may play other tees decides every Course Handicap (rule 2). */
  const TEE_FACT: readonly SeenFact[] = [{ name: "teePolicy", parts: ["teePolicy"], decides: true }];

  beforeEach(() => {
    held = { ...DEFAULT_SETTINGS, teePolicy: OWN };
    // Rule 2 and rule 4, R1 and R2, by the door's own judge, in the words `a-tee-policy-nobody-chose-is-not-sent.test.tsx` has the club answer.
    club.decide.saveTournamentSettings = (args) => {
      const sent = args[0] as Partial<TournamentSettings>;
      const judged = pressAsSeen(TEE_FACT, { teePolicy: held.teePolicy }, sent);
      if (!judged.ok) {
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

  it("PLAY-3 a flight's tees never reached the club: Save settings again, nothing chosen, its seen policies still hold own tees, and it is kept", async () => {
    await aFlightsTeesLost("never reached the club");
    await save();
    expect(held.teePolicy, "sent again as the words ask, a flight's tees were not kept").toBe(FLIGHT);
    expect(sawsAll(), "sent again untouched, the press no longer said it may be over the own tees the club was last known to hold").toEqual([[OWN], [FLIGHT, OWN]]);
  });

  /*
   * RL-14 (the ruling's finding 1) on the tee policy: own tees held; a flight's tees chosen and that save never reaching the club;
   * then another choice. Everyone on the tournament's tees is the third policy, so another screen's is "one" in RL-3.
   */
  it("RL-14 the tee policy: a flight's tees never reached the club, then one set for everyone chosen and saved: kept (RL-1)", async () => {
    await aFlightsTeesLost("never reached the club");
    await choose(ONE);
    await save();
    expect(held.teePolicy, "chosen over the organizer's own lost choice, it was refused as another screen's").toBe(ONE);
    expect(sawsAll().at(-1), "the second choice did not say both the policy last known and its own lost one").toEqual([FLIGHT, OWN]);
    expect(said()).not.toMatch(ANOTHER_SCREEN);
    expect(said(), "the club answered, and the card still speaks of a lost answer").not.toMatch(MAY_NOT_HAVE);
    expect(plain(saveSettings().textContent).trim()).toBe("Saved");
  });

  it("RL-14 the tee policy: a flight's tees never reached; another screen chooses one set for everyone; own tees chosen: refused naming it (RL-3)", async () => {
    await aFlightsTeesLost("never reached the club");
    held = { ...held, teePolicy: ONE };
    await choose(OWN);
    expect(saveSettings().props.disabled, "own tees chosen after a lost answer cannot be sent: Save settings is shut").toBeFalsy();
    await save();
    expect(held.teePolicy, "the organizer's choice went over another screen's policy they never saw").toBe(ONE);
    expect(said(), "the refusal does not name the policy now held").toContain(
      "Who may play other tees was changed to “Everyone plays the tournament's tees” on another screen. Look again before saving.",
    );
    expect(said(), "the club answered, and the card still speaks of a lost answer").not.toMatch(MAY_NOT_HAVE);
  });

  /* F1 on the other form whose press does not read the answer itself (the review of #1895, F1: `PlaySettings.tsx:162`). */
  it("F1 Save settings, the door answers with nothing: the card stays, says it may not have gone through, and one set for everyone then has seen a flight's tees", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      screen = await pressable(card(held));
      club.next = ["answered with nothing"];
      await choose(FLIGHT);
      await save();
      expect(held.teePolicy, "CONTROL: the club did not store a flight's tees, so this is another case").toBe(FLIGHT);
      expect(club.thrown, "an answer of nothing was thrown on to React, and took the card off the screen").toEqual([]);
      expect(said(), "an answer of nothing is not said as a press whose answer nobody can read").toContain(pressFailureWords("unknown"));
      expect(logged.mock.calls.some(([e]) => e instanceof Error && e.message === "The press was not answered."), "an answer of nothing was not taken as the press not answered").toBe(true);
      expect(radio(FLIGHT).props.checked, "the policy the organizer chose is gone from the card").toBe(true);

      await choose(ONE);
      await save();
      expect(held.teePolicy, "chosen over the organizer's own choice, stored behind an answer of nothing, it was refused as another screen's").toBe(ONE);
      expect(sawsAll(), "after an answer of nothing the next press did not say it may be over the policy it sent").toEqual([[OWN], [FLIGHT, OWN]]);
      expect(said()).not.toMatch(ANOTHER_SCREEN);
    } finally {
      logged.mockRestore();
    }
  });
});

/*
 * F5 (the review of #1895, F5; the merge design, section 4). Since #1881 the club decides what a venue's move does to the event's own
 * typed card (`detailsAnswer`, `dropTheTypedCard`): "a typed course only given another name keeps its typed card. Any other move of
 * the venue drops it." The form tells the hook the course AS THE CLUB WILL HOLD IT, card and all, so it must ask the same rule
 * (`typedCardIsKept`, one place), or after a lost rename, and after a yes, the next press says it saw a course with no card that
 * the club never held, and the organizer's own rename is refused as another screen's.
 */
describe("Event setup: a typed course's own card, after a rename and after a move", () => {
  /** An invented typed card: par 72, pars in no order, no four par 5s in a row, every stroke index once. */
  const CARD = {
    pars: JSON.stringify([4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5, 4, 4, 3, 5, 4]),
    strokeIndex: JSON.stringify([7, 11, 15, 1, 9, 3, 17, 13, 5, 8, 16, 4, 10, 2, 14, 18, 6, 12]),
  };
  const NO_CARD = { pars: "", strokeIndex: "" };
  type Venue = { course: string; courseId: string; courseMode: string; card: { pars: string; strokeIndex: string } };
  const TYPED: Venue = { course: "zz-Hollin Moor", courseId: "", courseMode: "fixed", card: CARD };
  const DAYS = { startOn: "2099-06-12", endOn: "2099-06-13" };
  /** What the club holds of the event's course, its own card with it. */
  let venue: Venue = { ...TYPED };

  /** The course and its own card are one decision (rule 5), compared as the club stores them. */
  const cardText = (v: unknown) => {
    const c = (v ?? {}) as { pars?: string; strokeIndex?: string };
    return `${c.pars ?? ""}|${c.strokeIndex ?? ""}`;
  };
  const COURSE_FACT: readonly SeenFact[] = [
    {
      name: "course",
      parts: ["course", "courseId", "courseMode", "card"],
      decides: true,
      clean: (p, v) => (p === "card" ? cardText(v) : p === "courseMode" ? (v === "open" ? "open" : "fixed") : String(v ?? "").trim()),
    },
  ];
  /**
   * The club's rule since #1881, from the design's words: the typed card stays when the venue did not move, or when a typed course
   * (no club course before or after, not "players choose", a whole card, a name still given) is only given another name.
   */
  const typedCardStays = (was: Venue, next: Omit<Venue, "card">) =>
    (was.course === next.course && was.courseId === next.courseId) ||
    (was.courseId === "" && next.courseId === "" && next.courseMode !== "open" && was.card.pars !== "" && was.card.strokeIndex !== "" && next.course.trim() !== "");

  const form = () => (
    <EventSetupClient
      playersCount={4}
      today="2099-01-01"
      hasKnockout={false}
      courses={[
        { id: "c1", name: "zz-Larchmere Links", city: "", address: "" },
        { id: "c2", name: "zz-Fellbrook", city: "", address: "" },
      ]}
      roundFormats={["Stroke Play"]}
      initial={{
        name: "zz-Autumn Foursomes", playKind: "tournament", ...DAYS, dates: "", datesTentative: false,
        format: "stroke", course: TYPED.course, courseId: "", courseMode: "fixed", city: "", address: "",
        regDeadline: "", regOpens: "", capacity: 32, playerCountMode: "registration", manualPlayerCount: 0,
      }}
      stored={{ course: TYPED.course, courseId: "", courseMode: "fixed", card: CARD, ...DAYS, format: "stroke", playerCountMode: "registration" }}
    />
  );
  const nameBox = () => on().find("the course name box", (n) => n.nodeName === "INPUT" && typeof n.props.id === "string" && n.props.id.endsWith("-course"));
  const typeName = (name: string) => on().fire(nameBox(), "onChange", { target: { value: name } });
  const pick = async (id: string) => {
    const choose = club.pick;
    if (!choose) throw new Error("the course picker was never drawn");
    await act(async () => choose(id));
  };
  const saveEvent = () => buttonSaying(/^(Save event|Saved|Adding the course…)$/);
  const saveIt = async () => {
    on().press(saveEvent());
    await settled();
  };
  /** The course of every record the last press says the club may hold, the newest first. */
  const courseSeen = () =>
    seenRecords(sentTo("saveEvent").at(-1) ?? []).map((r) => ({ course: r.course, courseId: r.courseId, courseMode: r.courseMode, card: r.card }));

  beforeEach(() => {
    venue = { ...TYPED };
    club.decide.saveEvent = (args) => {
      const press = args[0] as { course?: string; courseId?: string; courseMode?: string };
      const judged = pressAsSeen(COURSE_FACT, { ...venue }, press);
      if (!judged.ok) return { ok: false, error: lookAgain("The course", venue.course), changed: { ...venue } };
      if (judged.write.length > 0) {
        const next = { course: press.course ?? venue.course, courseId: press.courseId ?? venue.courseId, courseMode: press.courseMode ?? venue.courseMode };
        venue = { ...next, card: typedCardStays(venue, next) ? venue.card : NO_CARD };
      }
      return { ok: true };
    };
  });

  for (const [variant, again] of [
    ["a third name typed", "zz-Hollin Moor GC"],
    ["the first name put back", "zz-Hollin Moor"],
  ] as const) {
    it(`F5 a typed course renamed, kept with its card and the answer lost; ${variant}: the organizer's own, and the card still held`, async () => {
      screen = await pressable(form());
      club.next = ["stored, answer lost"];
      typeName("zz-Hollin Moor Golf Club");
      await saveIt();
      expect(venue, "CONTROL: the club did not keep the typed card on a rename, so this proves nothing").toEqual({ ...TYPED, course: "zz-Hollin Moor Golf Club" });
      expect(club.thrown).toEqual([]);
      expect(said(), "the lost answer is not said").toMatch(MAY_NOT_HAVE);

      typeName(again);
      await saveIt();
      expect(venue, "the organizer's own lost rename, named again, was refused as another screen's").toEqual({ ...TYPED, course: again });
      expect(courseSeen(), "after the lost rename the press said it saw the course with no card, which the club never held").toEqual([
        { ...TYPED, course: "zz-Hollin Moor Golf Club" },
        TYPED,
      ]);
      expect(said()).not.toMatch(ANOTHER_SCREEN);
    });
  }

  it("F5 a typed course renamed and Saved, then renamed again: the second press has seen the card the club kept, and is the organizer's own", async () => {
    screen = await pressable(form());
    typeName("zz-Hollin Moor Golf Club");
    await saveIt();
    expect(venue, "CONTROL: the club did not keep the typed card on a rename").toEqual({ ...TYPED, course: "zz-Hollin Moor Golf Club" });
    expect(plain(saveEvent().textContent).trim(), "CONTROL: the rename was stored and the form does not say Saved").toBe("Saved");

    typeName("zz-Hollin Moor GC");
    await saveIt();
    expect(venue, "the second rename, over the card the club kept, was refused as another screen's").toEqual({ ...TYPED, course: "zz-Hollin Moor GC" });
    expect(courseSeen(), "after a yes the form took the card as gone, though the club kept it").toEqual([{ ...TYPED, course: "zz-Hollin Moor Golf Club" }]);
    expect(said()).not.toMatch(ANOTHER_SCREEN);
  });

  it("F5 CONTROL (the twin) a typed course moved to a club course, the card dropped and the answer lost; another club course picked: the organizer's own", async () => {
    screen = await pressable(form());
    club.next = ["stored, answer lost"];
    await pick("c1");
    await saveIt();
    const LARCHMERE: Venue = { course: "zz-Larchmere Links", courseId: "c1", courseMode: "fixed", card: NO_CARD };
    expect(venue, "CONTROL: the club kept the typed card on a move to a club course, so this proves nothing").toEqual(LARCHMERE);
    expect(said(), "the lost answer is not said").toMatch(MAY_NOT_HAVE);

    await pick("c2");
    await saveIt();
    expect(venue, "the move, over the organizer's own lost move, was refused as another screen's").toEqual({ course: "zz-Fellbrook", courseId: "c2", courseMode: "fixed", card: NO_CARD });
    expect(courseSeen(), "after a lost move the press did not say the club may hold the club course with no card").toEqual([LARCHMERE, TYPED]);
    expect(said()).not.toMatch(ANOTHER_SCREEN);
  });
});
