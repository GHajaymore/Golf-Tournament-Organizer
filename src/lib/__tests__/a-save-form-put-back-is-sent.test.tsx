import { useState, type ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** What each action was sent, in order, and what it answers: the next of its list (a value, an Error thrown, or a promise held), else yes. */
const club = vi.hoisted(() => {
  // What React does with an error thrown on from a press. It is looked up as React loads, so it is given before anything is imported.
  (globalThis as { reportError?: (e: unknown) => void }).reportError = () => undefined;
  return { answers: {} as Record<string, unknown[]>, sent: [] as [string, ...unknown[]][] };
});
function actionModule() {
  return new Proxy(
    {},
    {
      has: () => true,
      get: (_t, key) =>
        typeof key === "string" && key !== "then"
          ? async (...args: unknown[]) => {
              club.sent.push([key, ...args]);
              const answer = club.answers[key]?.shift() ?? { ok: true };
              if (answer instanceof Error) throw answer;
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
  redirect: vi.fn(),
  notFound: vi.fn(),
}));
vi.mock("@/app/actions/attendance", actionModule);
vi.mock("@/app/actions/bet-name", actionModule);
vi.mock("@/app/actions/committee-figure", actionModule);
vi.mock("@/app/actions/courses", actionModule);
vi.mock("@/app/actions/cup", actionModule);
vi.mock("@/app/actions/first-place", actionModule);
vi.mock("@/app/actions/rounds", actionModule);
vi.mock("@/app/actions/settings", actionModule);
vi.mock("@/app/actions/skins", actionModule);
vi.mock("@/app/actions/standard-tees", actionModule);
vi.mock("@/app/actions/teams", actionModule);
vi.mock("@/app/actions/tournament", actionModule);
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} })); // it measures the page, and this one is not laid out
vi.mock("@/components/RoomLink", () => ({ default: ({ children, ...rest }: React.ComponentProps<"a">) => <a {...rest}>{children}</a> }));
vi.mock("@/components/CoursePicker", () => ({
  CoursePicker: ({ onChange }: { onChange: (id: string) => void }) => (
    <>
      <button type="button" onClick={() => onChange("c1")}>
        Pick Larchmere Links
      </button>
      <button type="button" onClick={() => onChange("c2")}>
        Pick Hollins Moss
      </button>
    </>
  ),
}));

import { EntryTermsCard } from "@/components/EntryTermsCard";
import { FirstPlaceSettle, useFirstPlaceFacts } from "@/components/FirstPlaceSettle";
import { ReportRecapEditor } from "@/components/ReportRecapEditor";
import { SkinsPotClient } from "@/components/SkinsPotClient";
import { EventDetails, type EventDetailsProps } from "@/components/event/EventDetails";
import { ShareCard } from "@/components/home/ShareCard";
import { EntriesHowInCard } from "@/components/players/EntriesHowInCard";
import { RoundsCard, type RoundsCardProps } from "@/components/rounds/RoundsCard";
import { eventRows, type EventRowsInput } from "@/lib/domain/event-rows";
import type { FirstPlace } from "@/lib/domain/first-place";
import { ATTENDANCE_MODE_LABEL } from "@/lib/domain/attendance";
import { DEFAULT_SETTINGS, LEADERBOARD_VISIBILITY_LABEL, PLAYER_ACCESS_LABEL } from "@/lib/tournament-settings";
import { EVENT, TODAY, rowsInput } from "./event-details-fixture";
import { act, pressable } from "./pressable";
import { round, roundsProps, type Seed } from "./rounds-card-fixture";

/**
 * A FORM WITH A SAVE BUTTON SAYS WHAT IS STORED (PE and QA, 19 Dec 2026).
 *
 * Each of these forms left out what "did not change", and asked that of the figure its screen was drawn with. After a save, before the
 * screen has caught up, and after a save whose answer was lost, that is not what the club holds: the old answer put back was seen as no
 * change, nothing was sent, and the form closed saying Saved.
 *
 * The real forms and real React. The screen is never drawn again unless the test draws it, so "before the screen catches up" is always
 * true here; each test first proves that the save before it was stored.
 */

const LOST = "That may not have saved. Press Save to send it again.";
const LEFT_UNSURE = "Your last change may not have saved. Save it again.";
const CHOOSE_AGAIN = "Your last answer may not have saved. Choose again, then press Save.";
const STILL_TO_SAVE = "What you changed while it was saving is not saved yet.";

const NBSP = String.fromCharCode(160);
const plain = (words: string) => words.split(NBSP).join(" ");

let card: Awaited<ReturnType<typeof pressable>>;
/** Every answer that can come has come, and the screen has been drawn with it. */
const answered = () =>
  act(async () => {
    await new Promise((done) => setTimeout(done, 0));
  });
const said = () => plain(card.text());
/** The phone lost its signal, so the save may have arrived or not. */
const lost = () => new TypeError("Failed to fetch");
/** The club answered with an error nobody can read: it may have stored the save before it failed. */
const serverError = () => new Error("An error occurred in the Server Components render.");
/** An answer that waits until the test gives it. */
const held = () => {
  let give: (answer: unknown) => void = () => undefined;
  const answer = new Promise((done) => (give = done));
  return { answer, give: (a: unknown) => give(a) };
};
const sentOf = (action: string) => club.sent.filter(([name]) => name === action).map(([, ...args]) => args);
const button = (name: string) => card.find(name, (n) => n.nodeName === "BUTTON" && plain(n.getAttribute("aria-label") ?? n.textContent).trim() === name);
const offered = (name: string) => card.box.all().some((n) => n.nodeName === "BUTTON" && plain(n.getAttribute("aria-label") ?? n.textContent).trim() === name);
const press = (name: string) => card.press(button(name));
/** A choice drawn as a radio with its words in the same label. */
const choice = (says: string) => {
  const label = card.find(`the choice ${says}`, (n) => n.nodeName === "LABEL" && plain(n.textContent).startsWith(says) && n.querySelector("input") !== null);
  return label.querySelector("input")!;
};
const choose = (says: string) => card.fire(choice(says), "onChange", { target: {} });
/** A choice by the answer it stands for. */
const answer = (value: string) => card.find(`the answer ${value}`, (n) => n.nodeName === "INPUT" && n.props.type === "radio" && n.props.value === value);
const pick = (value: string) => card.fire(answer(value), "onChange");
const typeIn = (node: ReturnType<typeof button>, value: string) => card.fire(node, "onChange", { target: { value } });
const input = (type: string) => card.find(`the ${type} box`, (n) => n.nodeName === "INPUT" && n.props.type === type);

beforeEach(() => {
  club.answers = {};
  club.sent = [];
});
afterEach(() => card?.close());

describe("the winner of a tied first place", () => {
  const who = (name: string) => ({ id: name, name });
  const place = (playoff: FirstPlace["playoff"]): FirstPlace => ({
    groupId: "", label: "", level: [who("Kit Rowan"), who("Sam Oake")], leaders: [who("Kit Rowan")], score: "140 gross", roundIds: ["s1"], playoff, stale: false,
  });
  const SAM = { winner: who("Sam Oake"), endedAt: "2nd extra hole" };
  const KIT = { winner: who("Kit Rowan"), endedAt: "2nd extra hole" };
  function Box({ now }: { now: FirstPlace["playoff"] }) {
    const [asking, setAsking] = useState(false);
    return <FirstPlaceSettle places={[place(now)]} canSettle asking={asking} onAsking={setAsking} />;
  }
  const winners = () => sentOf("settleFirstPlace").map(([answers]) => (answers as { winnerId: string }[]).map((a) => a.winnerId).join());
  const open = async (now: FirstPlace["playoff"]) => {
    card = await pressable(<Box now={now} />);
    press(now ? "Change" : "Settled by a play-off?");
  };
  const save = async (name: string) => {
    choose(name);
    press("Save");
    await answered();
  };

  it("the first winner put back after a save is sent: the club holds the other one", async () => {
    await open(SAM);
    await save("Kit Rowan");
    expect(winners()).toEqual(["Kit Rowan"]);
    expect(offered("Save"), "the first save was stored, so the question closed").toBe(false);
    press("Change");
    expect.soft(choice("Kit Rowan").props.checked, "the box holds what the club said yes to").toBe(true);
    await save("Sam Oake");
    expect(winners()).toEqual(["Kit Rowan", "Sam Oake"]);
  });

  it("and after a save whose answer was lost, where it is said beside the press", async () => {
    await open(SAM);
    club.answers.settleFirstPlace = [lost()];
    await save("Kit Rowan");
    expect.soft(said(), "a lost answer is said").toContain(LOST);
    await save("Sam Oake");
    expect(winners()).toEqual(["Kit Rowan", "Sam Oake"]);
    expect(offered("Save")).toBe(false);
    expect(said()).not.toContain(LEFT_UNSURE);
  });

  it("left without another try, the line still says it may not have saved, and the same answer can be sent again", async () => {
    await open(SAM);
    club.answers.settleFirstPlace = [lost()];
    await save("Kit Rowan");
    press("Cancel");
    expect(said()).toContain(LEFT_UNSURE);
    press("Change");
    expect(choice("Sam Oake").props.checked).toBe(true);
    press("Save");
    await answered();
    expect(winners()).toEqual(["Kit Rowan", "Sam Oake"]);
    expect(said()).not.toContain(LEFT_UNSURE);
  });

  it("and so it does when the dialog it is drawn in was shut and opened again", async () => {
    // The screen holds what was sent, as `LifecycleBar` does: the box itself is gone while its dialog is shut.
    function Screen({ open: shown }: { open: boolean }) {
      const kept = useFirstPlaceFacts([place(SAM)]);
      const [asking, setAsking] = useState(false);
      return shown ? <FirstPlaceSettle places={[place(SAM)]} canSettle asking={asking} onAsking={setAsking} kept={kept} /> : null;
    }
    card = await pressable(<Screen open />);
    press("Change");
    club.answers.settleFirstPlace = [lost()];
    await save("Kit Rowan");
    expect(winners()).toEqual(["Kit Rowan"]);
    press("Cancel");
    card.show(<Screen open={false} />);
    expect(offered("Change"), "CONTROL: the box is gone").toBe(false);
    card.show(<Screen open />);
    expect(said()).toContain(LEFT_UNSURE);
    press("Change");
    await save("Sam Oake");
    expect(winners()).toEqual(["Kit Rowan", "Sam Oake"]);
    expect(said()).not.toContain(LEFT_UNSURE);
  });

  it.each(["Kit Rowan", "Use countback"])("opened again after a lost answer, with no play-off on the screen, nothing is chosen for her: she chooses %s", async (name) => {
    await open(null);
    expect(button("Save").props.disabled, "CONTROL: the first time, Save is not shut").toBe(false);
    club.answers.settleFirstPlace = [lost()];
    await save("Kit Rowan");
    expect(choice("Kit Rowan").props.checked, "still open, it holds what she chose").toBe(true);
    expect(said()).not.toContain(CHOOSE_AGAIN);
    press("Cancel");
    press("Change");
    for (const each of ["Kit Rowan", "Sam Oake", "Use countback"]) expect.soft(choice(each).props.checked, each).toBe(false);
    expect.soft(said(), "and it says why").toContain(CHOOSE_AGAIN);
    expect(button("Save").props.disabled, "nothing can be sent that she did not choose").toBe(true);
    const why = button("Save").getAttribute("aria-describedby");
    expect(card.find("the reason Save is shut", (n) => why !== null && n.getAttribute("id") === why).textContent).toBe(CHOOSE_AGAIN);
    await save(name);
    expect(winners()).toEqual(["Kit Rowan", name === "Use countback" ? "" : name]);
    expect(said()).not.toContain(LEFT_UNSURE);
  });

  it("the countback is offered for a winner just saved, though the screen still shows none", async () => {
    await open(null);
    await save("Kit Rowan");
    expect(winners()).toEqual(["Kit Rowan"]);
    press(offered("Change") ? "Change" : "Settled by a play-off?");
    await save("Use countback");
    expect(winners()).toEqual(["Kit Rowan", ""]);
  });

  it("a refusal is said, and what the club holds is not sent to it again", async () => {
    await open(SAM);
    club.answers.settleFirstPlace = [{ ok: false, error: "Only an organizer can say who won." }];
    await save("Kit Rowan");
    expect(said()).toContain("Only an organizer can say who won.");
    await save("Sam Oake");
    expect(winners()).toEqual(["Kit Rowan"]);
    expect(said()).not.toContain(LEFT_UNSURE);
  });

  it("another phone's answer shows once this screen has caught up with its own", async () => {
    await open(SAM);
    await save("Kit Rowan");
    card.show(<Box now={KIT} />);
    card.show(<Box now={SAM} />);
    press("Change");
    expect(choice("Sam Oake").props.checked).toBe(true);
  });
});

describe("the entry terms", () => {
  const entries = { open: false, linkPublished: false, state: "not-published", label: "Not open", line: "Entries are not open yet.", status: {}, action: { do: "open", label: "Open entries" } } as never;
  const terms = (capacity: number) => (
    <EntryTermsCard entries={entries} regOpens="" regDeadline="" capacity={capacity} planLimit={null} approveMode={false} showApproval={() => {}} locked={false} canAdd />
  );
  const places = () => input("number");
  const sent = () => sentOf("saveEntryTerms").map(([t]) => (t as { capacity: number }).capacity);

  it("the first number put back after a save is sent", async () => {
    card = await pressable(terms(32));
    typeIn(places(), "40");
    press("Save entry terms");
    await answered();
    expect(offered("Saved"), "the first save was stored").toBe(true);
    typeIn(places(), "32");
    press("Save entry terms");
    await answered();
    expect(sent()).toEqual([40, 32]);
  });

  it("after a lost answer nothing here says Saved, and the first number can be sent", async () => {
    card = await pressable(terms(32));
    club.answers.saveEntryTerms = [lost()];
    typeIn(places(), "40");
    press("Save entry terms");
    await answered();
    expect.soft(said(), "a lost answer is said").toContain(LOST);
    typeIn(places(), "32");
    expect(offered("Saved")).toBe(false);
    press("Save entry terms");
    await answered();
    expect(sent()).toEqual([40, 32]);
    expect(offered("Saved")).toBe(true);
    expect(said()).not.toContain(LOST);
  });

  it("a change on another phone shows in a form nobody has touched", async () => {
    card = await pressable(terms(32));
    card.show(terms(60));
    expect(places().props.value).toBe(60);
    expect(offered("Saved")).toBe(true);
  });
});

describe("who can see the leaderboard, on Home", () => {
  const { participants, staff } = LEADERBOARD_VISIBILITY_LABEL;
  const share = (leaderboardVisibility: "participants" | "staff") => (
    <ShareCard settings={{ ...DEFAULT_SETTINGS, leaderboardVisibility }} shareToken={null} rounds={[]} eventName="zz-Autumn Medal" canEdit />
  );
  const SAVE = "Save who can see the leaderboard";
  const sent = () => sentOf("saveTournamentSettings").map(([s]) => (s as { leaderboardVisibility: string }).leaderboardVisibility);

  it("after a lost answer the first choice can be put back and sent", async () => {
    card = await pressable(share("participants"));
    club.answers.saveTournamentSettings = [lost()];
    choose(staff);
    press(SAVE);
    await answered();
    expect.soft(said(), "a lost answer is said").toContain(LOST);
    choose(participants);
    press(SAVE);
    await answered();
    expect(sent()).toEqual(["staff", "participants"]);
    expect(offered("Saved")).toBe(true);
    expect(said()).not.toContain(LOST);
  });

  it("and after a save that was stored", async () => {
    card = await pressable(share("participants"));
    choose(staff);
    press(SAVE);
    await answered();
    expect(offered("Saved"), "the first save was stored").toBe(true);
    choose(participants);
    press(SAVE);
    await answered();
    expect(sent()).toEqual(["staff", "participants"]);
  });
});

describe("how players get in", () => {
  const howIn = () => <EntriesHowInCard settings={{ ...DEFAULT_SETTINGS, playerAccess: "email" }} strandedCount={0} askedWeekly canEdit />;
  const SAVE = "Save how players get in";
  const sent = () => sentOf("saveTournamentSettings").map(([s]) => (s as { playerAccess: string }).playerAccess);

  it("the first choice put back after a save is sent", async () => {
    card = await pressable(howIn());
    choose(PLAYER_ACCESS_LABEL.both);
    press(SAVE);
    await answered();
    expect(sent()).toEqual(["both"]);
    expect(said(), "the first save was stored").not.toContain("saved. Press");
    choose(PLAYER_ACCESS_LABEL.email);
    press(SAVE);
    await answered();
    expect(sent()).toEqual(["both", "email"]);
    expect(offered("Saved")).toBe(true);
  });

  it("a lost answer is said beside the button, and the first choice can be sent", async () => {
    card = await pressable(howIn());
    club.answers.saveTournamentSettings = [lost()];
    choose(PLAYER_ACCESS_LABEL.both);
    press(SAVE);
    await answered();
    expect.soft(said(), "a lost answer is said").toContain(LOST);
    expect(card.find("the words", (n) => n.getAttribute("role") === "alert").textContent).toContain(LOST);
    choose(PLAYER_ACCESS_LABEL.email);
    press(SAVE);
    await answered();
    expect(sent()).toEqual(["both", "email"]);
  });

  it("what is changed while it is saving is never called saved", async () => {
    card = await pressable(howIn());
    const waits = held();
    club.answers.saveTournamentSettings = [waits.answer];
    choose(PLAYER_ACCESS_LABEL.both);
    press(SAVE);
    await answered();
    // A choice is shut while a save is on its way, so nothing can be changed under it.
    expect(choice(PLAYER_ACCESS_LABEL.email).props.disabled).toBe(true);
    expect(choice(ATTENDANCE_MODE_LABEL.everyone).props.disabled).toBe(true);
    waits.give({ ok: true });
    await answered();
    expect(offered("Saved")).toBe(true);
  });
});

describe("the final report's story", () => {
  const box = () => card.find("the story", (n) => n.nodeName === "TEXTAREA");
  const sent = () => sentOf("saveReportRecap").map(([text]) => text);

  it("a lost answer is said beside the button, and the first story can be sent", async () => {
    card = await pressable(<ReportRecapEditor recap="A fine day." />);
    club.answers.saveReportRecap = [serverError()];
    typeIn(box(), "Rain all morning.");
    press("Save the story");
    await answered();
    expect.soft(said(), "a lost answer is said").toContain(LOST);
    typeIn(box(), "A fine day.");
    press("Save the story");
    await answered();
    expect(sent()).toEqual(["Rain all morning.", "A fine day."]);
    expect(said()).toContain("Story saved.");
  });

  it("spaces round the story are no change, and an emptied box is", async () => {
    card = await pressable(<ReportRecapEditor recap="A fine day." />);
    typeIn(box(), "  A fine day. ");
    expect(button("Save the story").props.disabled).toBe(true);
    typeIn(box(), "   ");
    press("Save the story");
    await answered();
    expect(sent().map((text) => String(text).trim())).toEqual([""]);
    expect(said()).toContain("The report tells the story from the results again.");
  });
});

describe("the skins pot's name", () => {
  const view = {
    buyInCents: 0, stakeNote: "a pint", net: true, scope: "full", entrantIds: [], pendingIds: [], field: [], result: null, inDispute: false, transfers: [], nameById: {}, holes: [],
  } as unknown as ComponentProps<typeof SkinsPotClient>["view"];
  const box = () => card.find("the name box", (n) => n.nodeName === "INPUT" && String(n.getAttribute("id") ?? "").endsWith("-rename"));
  const sent = () => sentOf("renameBet").map(([, from, to]) => `${String(from)} to ${String(to)}`);

  it("after a lost answer the first name can be put back and sent", async () => {
    card = await pressable(<SkinsPotClient rounds={[{ stageId: "s1", label: "Round 1" }]} activeStageId="s1" view={view} groupKey="Dawn crew" groupLabel="Dawn crew" />);
    press("Rename");
    expect(button("Save name").props.disabled, "nothing to save yet").toBe(true);
    club.answers.renameBet = [lost()];
    typeIn(box(), "Early crew");
    press("Save name");
    await answered();
    expect(sent()).toEqual(["Dawn crew to Early crew"]);
    // The club kept the first one, so no game has the old name now: its refusal is said here and the box stays open.
    club.answers.renameBet = [{ ok: false, error: "No game on this round is called Dawn crew now." }];
    typeIn(box(), "Dawn crew");
    press("Save name");
    await answered();
    expect(sent()).toHaveLength(2);
    expect(said()).toContain("No game on this round is called Dawn crew now.");
    expect(offered("Save name")).toBe(true);
  });
});

describe("event details", () => {
  const props = (read: Partial<EventRowsInput>, over: Partial<EventDetailsProps>): EventDetailsProps => {
    const x = rowsInput(read);
    return {
      band: { kicker: "Set up · step 1 of 5", state: "Done" }, rows: eventRows(x), event: x.event, stored: { course: x.event.course, courseId: x.event.courseId, courseMode: x.event.courseMode, card: { pars: "", strokeIndex: "" }, teeId: x.defaultTeeId }, locked: false, locks: [], correction: null, teesDoor: x.teesDoor, playedFromDoor: x.teesDoor, isAdmin: true,
      mayKeepTees: true, dock: { line: null, press: null }, asked: null, marks: { name: null, date: null, course: null, tees: null }, today: TODAY, locale: "en-US", regDeadline: x.regDeadline,
      hasKnockout: false,
      courses: [
        { id: "c1", name: "Larchmere Links", city: "Ashford", address: "" },
        { id: "c2", name: "Hollins Moss", city: "York", address: "" },
      ],
      venueIds: x.venueIds, addCourseHref: "/courses", coursesAnchor: true, settings: x.settings, standard: x.standard, roundFormats: x.roundFormats, money: x.money, howInHere: false,
      shareHere: false, strandedCount: 0, asksWeekly: false, shareToken: null, rounds: [], ...over,
    };
  };
  const details = (over: Partial<EventDetailsProps> = {}, read: Partial<EventRowsInput> = {}) => <EventDetails {...props(read, over)} />;
  const name = () => card.find("the name box", (n) => n.getAttribute("aria-label") === "Name");

  it("one course put back after several were saved takes the second off the event", async () => {
    card = await pressable(details({ asked: "courses" }));
    pick("several");
    card.fire(card.find("Hollins Moss", (n) => n.nodeName === "INPUT" && n.props.type === "checkbox"), "onChange", { target: { checked: true } });
    press("Save courses");
    await answered();
    expect(sentOf("setEventCourses")).toEqual([[["c1", "c2"]]]);
    expect(said(), "the first save was stored").toContain("Courses saved for this event.");
    press("Change Courses");
    pick("one");
    press("Save courses");
    await answered();
    expect(sentOf("setEventCourses")).toEqual([[["c1", "c2"]], [["c1"]]]);
  });

  it("and after several courses whose answer was lost", async () => {
    card = await pressable(details({ asked: "courses" }));
    pick("several");
    card.fire(card.find("Hollins Moss", (n) => n.nodeName === "INPUT" && n.props.type === "checkbox"), "onChange", { target: { checked: true } });
    club.answers.setEventCourses = [lost()];
    press("Save courses");
    await answered();
    expect.soft(said(), "a lost answer is said").toContain(LOST);
    pick("one");
    press("Save courses");
    await answered();
    expect(sentOf("setEventCourses")).toEqual([[["c1", "c2"]], [["c1"]]]);
  });

  it("the first course put back takes the one just saved off the event", async () => {
    card = await pressable(details());
    press("Change Course");
    press("Pick Hollins Moss");
    press("Save course");
    await answered();
    expect(sentOf("setEventCourses")).toEqual([[["c2"]]]);
    expect(said(), "the first save was stored").toContain("Course saved for this event.");
    press("Change Course");
    press("Pick Larchmere Links");
    press("Save course");
    await answered();
    expect(sentOf("setEventCourses")).toEqual([[["c2"]], [["c1"]]]);
  });

  it("another line saved before the screen catches up does not put the old name back", async () => {
    card = await pressable(details());
    press("Change Name");
    typeIn(name(), "zz-Winter Medal");
    press("Save name");
    await answered();
    expect(said(), "the first save was stored").toContain("Name saved for this event.");
    press("Change Course");
    press("Pick Hollins Moss");
    press("Save course");
    await answered();
    // The second press says nothing of the name at all, so it can put back neither the old one nor one typed on another screen since.
    expect(sentOf("saveEvent").map(([sent]) => ["name" in (sent as object), (sent as { courseId?: string }).courseId])).toEqual([[true, undefined], [false, "c2"]]);
  });

  it("the first name put back after a save is sent, and after a lost answer", async () => {
    card = await pressable(details());
    for (const [typed, answerOf] of [["zz-Winter Medal", { ok: true }], [EVENT.name, lost()], [EVENT.name, { ok: true }]] as const) {
      club.answers.saveEvent = [answerOf];
      if (offered("Change Name")) press("Change Name");
      typeIn(name(), typed);
      press("Save name");
      await answered();
    }
    expect(sentOf("saveEvent").map(([sent]) => (sent as { name: string }).name)).toEqual(["zz-Winter Medal", EVENT.name, EVENT.name]);
  });

  it("a line left after a lost answer says it may not have saved, here and where it is opened again", async () => {
    card = await pressable(details());
    press("Change Name");
    typeIn(name(), "zz-Winter Medal");
    club.answers.saveEvent = [lost()];
    press("Save name");
    await answered();
    expect.soft(said(), "a lost answer is said").toContain(LOST);
    press("Cancel");
    expect(said()).toContain(LEFT_UNSURE);
    press("Change Name");
    expect.soft(said(), "a lost answer is said").toContain(LOST);
    press("Save name");
    await answered();
    expect(sentOf("saveEvent")).toHaveLength(2);
    expect(said()).toContain("Name saved for this event.");
    expect(said()).not.toContain(LEFT_UNSURE);
  });

  it("a refusal is said beside the press, and the line closed again says nothing is unsure", async () => {
    card = await pressable(details());
    press("Change Name");
    typeIn(name(), "zz-Winter Medal");
    club.answers.saveEvent = [{ ok: false, error: "That name is taken." }];
    press("Save name");
    await answered();
    expect(said()).toContain("That name is taken.");
    press("Cancel");
    expect(said()).not.toContain(LEFT_UNSURE);
    expect(said()).not.toContain("Name saved for this event.");
  });

  it("a name typed while the one before it was saving stays in the box, and is not called saved", async () => {
    card = await pressable(details());
    const waits = held();
    club.answers.saveEvent = [waits.answer];
    press("Change Name");
    typeIn(name(), "zz-Winter Medal");
    press("Save name");
    await answered();
    typeIn(name(), "zz-Spring Medal");
    waits.give({ ok: true });
    await answered();
    expect(name().props.value).toBe("zz-Spring Medal");
    expect(said()).toContain(STILL_TO_SAVE);
    press("Save name");
    await answered();
    expect(sentOf("saveEvent").map(([sent]) => (sent as { name: string }).name)).toEqual(["zz-Winter Medal", "zz-Spring Medal"]);
  });

  it("a blank name is asked for and never sent, and spaces round one are not kept", async () => {
    card = await pressable(details());
    press("Change Name");
    typeIn(name(), "   ");
    press("Save name");
    await answered();
    expect(club.sent).toEqual([]);
    typeIn(name(), "  zz-Winter Medal ");
    press("Save name");
    await answered();
    expect(sentOf("saveEvent").map(([sent]) => (sent as { name: string }).name)).toEqual(["zz-Winter Medal"]);
  });

  it("a change on another phone shows once this screen has caught up", async () => {
    card = await pressable(details());
    press("Change Name");
    typeIn(name(), "zz-Winter Medal");
    press("Save name");
    await answered();
    card.show(details({}, { event: { ...EVENT, name: "zz-Winter Medal" } }));
    card.show(details({}, { event: { ...EVENT, name: "zz-Summer Medal" } }));
    press("Change Name");
    expect(name().props.value).toBe("zz-Summer Medal");
  });
});

describe("rounds and formats", () => {
  const open = async (seeds: readonly Seed[], over: Partial<RoundsCardProps> = {}) => (card = await pressable(<RoundsCard {...roundsProps(seeds, over)} />));
  const ONE = [round(1)];
  const TWO_WITH_CUT = [round(1), round(2, { cut: { cutEnabled: true, cutCount: 12 } })];
  const save = async (what: string) => {
    press(`Save ${what}`);
    await answered();
  };

  it("net put back after gross was saved is sent", async () => {
    await open(ONE);
    press("Change Scoring");
    pick("gross");
    await save("scoring");
    expect(said(), "the first save was stored").toContain("Scoring saved.");
    press("Change Scoring");
    expect.soft(answer("gross").props.checked, "the line holds what the club said yes to").toBe(true);
    pick("net");
    await save("scoring");
    expect(sentOf("setStageScoringBasis").map(([, basis]) => basis)).toEqual(["gross", "net"]);
  });

  it("the recommended allowance put back after 100% was saved is sent", async () => {
    await open(ONE);
    press("Change Allowance");
    pick("100");
    await save("allowance");
    expect(said(), "the first save was stored").toContain("Allowance saved.");
    press("Change Allowance");
    pick("standard");
    await save("allowance");
    expect(sentOf("setStageAllowance").map(([, share]) => share)).toEqual([100, 0]);
  });

  it("a round's first day put back after a save is sent", async () => {
    await open(ONE);
    press("Change Round 1");
    typeIn(input("date"), "2026-12-26");
    await save("Round 1");
    expect(said(), "the first save was stored").toContain("Round 1 saved.");
    press("Change Round 1");
    typeIn(input("date"), "2026-12-19");
    await save("Round 1");
    expect(sentOf("saveRound").map(([, change]) => change)).toEqual([{ playedOn: "2026-12-26" }, { playedOn: "2026-12-19" }]);
  });

  it("and after a lost answer, the day alone: no other part of the round was in doubt", async () => {
    await open(ONE);
    press("Change Round 1");
    typeIn(input("date"), "2026-12-26");
    club.answers.saveRound = [lost()];
    await save("Round 1");
    expect.soft(said(), "a lost answer is said").toContain(LOST);
    typeIn(input("date"), "2026-12-19");
    await save("Round 1");
    expect(sentOf("saveRound")[1][1]).toEqual({ playedOn: "2026-12-19" });
  });

  it("the cut's first answers put back after a save are sent, its ties with it", async () => {
    await open(TWO_WITH_CUT);
    press("Change Cut");
    pick("playoff");
    await save("the cut");
    expect(sentOf("setStageCutTies")).toEqual([["r2", "playoff"]]);
    expect(said(), "the first save was stored").toContain("The cut is saved.");
    press("Change Cut");
    pick("ties");
    await save("the cut");
    expect(sentOf("setStageCutTies")).toEqual([
      ["r2", "playoff"],
      ["r2", "ties"],
    ]);
  });

  it("a knockout's first draw put back after a save is sent", async () => {
    await open([round(1), round(2, { type: "Bracket Stage", format: "Match Play" })], { arrangement: { mode: "single", secondLabel: "", canChange: true } });
    press("Change Draw");
    pick("split");
    await save("the draw");
    expect(said(), "the first save was stored").toContain("The draw is saved.");
    press("Change Draw");
    pick("single");
    await save("the draw");
    expect(sentOf("setBracketMode").map(([mode]) => mode)).toEqual(["split", "single"]);
  });

  it("a draw left after a lost answer can be saved again as it was, with nothing chosen first", async () => {
    await open([round(1), round(2, { type: "Bracket Stage", format: "Match Play" })], { arrangement: { mode: "single", secondLabel: "", canChange: true } });
    press("Change Draw");
    pick("split");
    club.answers.setBracketMode = [lost()];
    await save("the draw");
    expect(said(), "a lost answer is said").toContain(LOST);
    press("Cancel");
    expect(said()).toContain(LEFT_UNSURE);
    press("Change Draw");
    await save("the draw");
    expect(sentOf("setBracketMode").map(([mode]) => mode)).toEqual(["split", "single"]);
    expect(said()).not.toContain(LEFT_UNSURE);
  });

  it("the holes of every round put back after a save are sent to each of them", async () => {
    await open([1, 2, 3, 4, 5].map((n) => round(n)));
    press("Change Every round");
    pick("9");
    await save("every round");
    expect(sentOf("setStageHoles").map(([, holes]) => holes)).toEqual([9, 9, 9, 9, 9]);
    press("Change Every round");
    pick("18");
    await save("every round");
    expect(sentOf("setStageHoles").map(([, holes]) => holes)).toEqual([9, 9, 9, 9, 9, 18, 18, 18, 18, 18]);
  });

  it("a line left after a lost answer says it may not have saved", async () => {
    await open(ONE);
    press("Change Scoring");
    pick("gross");
    club.answers.setStageScoringBasis = [lost()];
    await save("scoring");
    expect.soft(said(), "a lost answer is said").toContain(LOST);
    press("Cancel");
    expect(said()).toContain(LEFT_UNSURE);
    press("Change Scoring");
    await save("scoring");
    expect(sentOf("setStageScoringBasis").map(([, basis]) => basis)).toEqual(["gross", "net"]);
    expect(said()).not.toContain(LEFT_UNSURE);
  });

  describe("the answer lost is about one round, and the line can speak for others", () => {
    /** Round 1 has scores, so "Every round" is the other two. */
    const THREE = [round(1, { cards: 12 }), round(2), round(3)];
    const IN_DOUBT = "Round 1 may not have saved. Choose Round 1 under “Which rounds?”, then press Save.";
    const LINES = [
      { label: "Scoring", action: "setStageScoringBasis", to: "gross", sent: "gross", was: "net", saved: "Scoring saved.", button: "Save scoring" },
      { label: "Allowance", action: "setStageAllowance", to: "100", sent: 100, was: 0, saved: "Allowance saved.", button: "Save allowance" },
    ];
    type Line = (typeof LINES)[number];
    /** Each press of the line: the round, the figure and that it is a correction. */
    const pressed = (line: Line) => sentOf(line.action).map((args) => args.slice(0, 3));
    /**
     * And what travels after them: the allowance's press says what was seen (Golf, 22 Dec, piece D 7a and 8; its figures are pinned in
     * `rounds-card.test.tsx`), the scoring's carries nothing more. One record, or after a lost answer a list of them (R1): every one of
     * them names an allowance.
     */
    const seenFigure = (arg: unknown) => {
      const saw = (arg as { saw?: unknown } | undefined)?.saw;
      const records: unknown[] = Array.isArray(saw) ? saw : [saw];
      return records.length > 0 && records.every((r) => typeof (r as { allowance?: unknown } | undefined)?.allowance === "number");
    };
    const restOf = (line: Line) =>
      sentOf(line.action).map((args) => (line.action === "setStageAllowance" ? args.length === 4 && seenFigure(args[3]) : args.length === 3));
    const correct = async () => {
      press("Change it for 12 cards");
      await answered();
    };
    /** Round 1 is put right, and the answer is lost. */
    const loseRoundOne = async (line: Line) => {
      await open(THREE);
      press(`Change ${line.label}`);
      pick("r1");
      pick(line.to);
      club.answers[line.action] = [lost()];
      await correct();
      expect(pressed(line)).toEqual([["r1", line.sent, true]]);
      expect(restOf(line), "what was seen travels with the allowance, and nothing more with the scoring").toEqual([true]);
      expect(said(), "a lost answer is said").toContain(LOST);
    };

    it.each(LINES)("$label: opened again it starts at that round, and Save sends it", async (line) => {
      await loseRoundOne(line);
      press("Cancel");
      press(`Change ${line.label}`);
      expect(answer("r1").props.checked, "the round in doubt, not every round").toBe(true);
      expect(said()).not.toContain(line.saved);
      await correct();
      expect(pressed(line)).toEqual([["r1", line.sent, true], ["r1", line.was, true]]);
      expect(restOf(line), "what was seen travels with the allowance, and nothing more with the scoring").toEqual([true, true]);
      expect(said()).toContain(line.saved);
      expect(said()).not.toContain(LEFT_UNSURE);
    });

    it.each(LINES)("$label: with other rounds chosen nothing is sent, so nothing is called saved, and it says which to choose", async (line) => {
      await loseRoundOne(line);
      for (const others of ["r2", "every"]) {
        pick(others);
        expect.soft(said(), "said before the press too: that Save would not send it again").not.toContain(LOST);
        press(line.button);
        await answered();
        expect(sentOf(line.action), others).toHaveLength(1);
        expect(said(), others).not.toContain(line.saved);
        expect(said(), others).toContain(IN_DOUBT);
      }
      pick("r1");
      await correct();
      expect(sentOf(line.action)).toHaveLength(2);
      expect(said()).toContain(line.saved);
    });

    it.each(LINES)("$label: a round that can no longer be changed here is looked at again, never called saved", async (line) => {
      await loseRoundOne(line);
      press("Cancel");
      card.show(<RoundsCard {...roundsProps([round(1, { cards: 12, shut: "Round 1 is finished." }), round(2), round(3)])} />);
      press(`Change ${line.label}`);
      press(line.button);
      await answered();
      expect(sentOf(line.action)).toHaveLength(1);
      expect(said()).not.toContain(line.saved);
      expect(said()).toContain("Round 1 may not have saved, and it can't be changed here now. Reload the page to see what is stored.");
    });

    it("and the draw: who goes through was lost, and the knockout is now the first round, so nothing here can send it", async () => {
      const arrangement: RoundsCardProps["arrangement"] = { mode: "single", secondLabel: "", canChange: true };
      const knockout = round(2, { type: "Bracket Stage", format: "Match Play" });
      await open([round(1), knockout], { arrangement });
      press("Change Draw");
      pick("overall");
      club.answers.setQualifyMode = [lost()];
      await save("the draw");
      expect(said(), "a lost answer is said").toContain(LOST);
      press("Cancel");
      card.show(<RoundsCard {...roundsProps([knockout], { arrangement })} />);
      press("Change Draw");
      await save("the draw");
      expect([sentOf("setQualifyMode").length, sentOf("setBracketMode").length, sentOf("setQualifyPerGroup").length]).toEqual([1, 0, 0]);
      expect(said()).not.toContain("The draw is saved.");
      expect(said()).toContain("Your last change may not have saved, and it can't be sent again from here. Reload the page to see what is stored.");
    });
  });

  it("a round whose adding was not answered is not asked for a second time", async () => {
    await open(ONE);
    press("Add a round");
    pick("stroke");
    club.answers.addStage = [lost()];
    press("Add Round 2");
    await answered();
    expect(sentOf("addStage")).toHaveLength(1);
    expect(said()).not.toContain("Press Save");
    expect(said()).toContain("We don't know if that was added. Reload the page and look before adding it again.");
  });
});
