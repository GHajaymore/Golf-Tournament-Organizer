import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

/** What each action answers, what it was sent, and whether the page was read again. */
const server = vi.hoisted(() => ({
  answers: {} as Record<string, unknown>,
  sent: [] as [string, ...unknown[]][],
  refreshed: 0,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: () => void (server.refreshed += 1) }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/event",
  redirect: vi.fn(),
  notFound: vi.fn(),
}));
function actionModule() {
  return new Proxy(
    {},
    {
      // Every action is there to be called: without this the mock has "no such export" the moment one is.
      has: () => true,
      get: (_t, key) =>
        typeof key === "string" && key !== "then"
          ? async (...args: unknown[]) => {
              server.sent.push([key, ...args]);
              const answer = server.answers[key] ?? { ok: true };
              if (answer instanceof Error) throw answer;
              return answer;
            }
          : undefined,
    },
  ) as Record<string, unknown>;
}
vi.mock("@/app/actions/courses", actionModule);
vi.mock("@/app/actions/tournament", actionModule);
vi.mock("@/app/actions/settings", actionModule);
vi.mock("@/app/actions/standard-tees", actionModule);
// The course box has a test of its own; here it is the one thing a person does with it.
vi.mock("@/components/CoursePicker", () => ({
  CoursePicker: ({ onChange }: { onChange: (id: string) => void }) => (
    <>
      <button type="button" onClick={() => onChange("c2")}>
        Pick Hollins Moss
      </button>
      <button type="button" onClick={() => onChange("__other")}>
        Enter it by hand
      </button>
      <button type="button" onClick={() => onChange("")}>
        No course
      </button>
    </>
  ),
}));

// A plain link: `next/link` watches the window, and there is none here.
vi.mock("@/components/RoomLink", () => ({ default: ({ children, ...rest }: React.ComponentProps<"a">) => <a {...rest}>{children}</a> }));

import { EventDetails, type EventDetailsProps } from "@/components/event/EventDetails";
import { CHANGE_LOST, FIXED_WHILE_OPEN } from "@/components/room/RoomCard";
import { CHOOSE_A_TEE, NAME_THE_COURSE, NO_COURSE_NOW, PUBLISHED_NOTE, STAFF_NOTE, TWO_COURSES, eventRows, type EventRowsInput, type StoredEvent } from "@/lib/domain/event-rows";
import type { ScopeLock } from "@/lib/domain/tournament-status";
import { FORM_MAY_NOT_HAVE_SAVED, PRESS_MAY_NOT_HAVE_SAVED } from "@/lib/domain/typed-box";
import { EVENT, STANDARD, TODAY, course, rowsInput } from "./event-details-fixture";
import { act, isShut, pressable } from "./pressable";
import { readSource } from "./source";
import { unnamedControls } from "./unnamed-controls";

/**
 * EVENT DETAILS IN THE NEW LOOK (RD-07): one card of four answers, one Change each, one line open at a time, everything else under the
 * one closed Customise, and each line saved through the action the screen has always used for it. Pressed here without a browser; on a
 * phone and a desk it is `e2e/event-setup-calm.spec.ts`.
 */

const LOCK: ScopeLock = { scope: "details", by: "launch", because: "Locked because the tournament is live.", wayOut: { says: "Make a committee correction", href: "/event" }, correctable: true };

const base = (read: Partial<EventRowsInput> = {}, over: Partial<EventDetailsProps> = {}): EventDetailsProps => {
  const x = rowsInput(read);
  return {
    band: { kicker: "Set up · step 1 of 5", state: "Done" },
    rows: eventRows(x),
    event: x.event,
    stored: { course: x.event.course, courseId: x.event.courseId, courseMode: x.event.courseMode, card: { pars: "", strokeIndex: "" }, teeId: x.defaultTeeId },
    locked: false,
    locks: [],
    correction: null,
    teesDoor: x.teesDoor,
    // Both doors the same here unless a test says otherwise: the one-door split is held by event-rows.test.ts (N6f).
    playedFromDoor: x.teesDoor,
    isAdmin: true,
    mayKeepTees: true,
    dock: { line: { lead: "Next:", says: "add your players." }, press: { label: "Go to Entries", href: "/registration" } },
    asked: null,
    marks: { name: null, date: null, course: null, tees: null },
    today: TODAY,
    locale: "en-US",
    regDeadline: x.regDeadline,
    hasKnockout: false,
    courses: [
      { id: "c1", name: "Larchmere Links", city: "Ashford", address: "" },
      { id: "c2", name: "Hollins Moss", city: "York", address: "" },
    ],
    venueIds: x.venueIds,
    addCourseHref: "/courses",
    coursesAnchor: true,
    settings: x.settings,
    standard: x.standard,
    roundFormats: x.roundFormats,
    money: x.money,
    howInHere: false,
    shareHere: false,
    strandedCount: 0,
    asksWeekly: false,
    shareToken: null,
    rounds: [],
    ...over,
  };
};
const html = (read: Partial<EventRowsInput> = {}, over: Partial<EventDetailsProps> = {}) => renderToStaticMarkup(<EventDetails {...base(read, over)} />);
const words = (markup: string) => markup.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|").replaceAll("&#x27;", "'");
const lines = (markup: string) => [...markup.matchAll(/data-setup-row="([^"]+)"/g)].map((m) => m[1]);
const event = (over: Partial<StoredEvent>) => ({ event: { ...EVENT, ...over } });

let card: Awaited<ReturnType<typeof pressable>>;
const open = async (read: Partial<EventRowsInput> = {}, over: Partial<EventDetailsProps> = {}) => (card = await pressable(<EventDetails {...base(read, over)} />));
const answered = () => act(async () => {});
const row = (id: string) => card.find(`the ${id} line`, (n) => n.getAttribute("data-setup-row") === id);
const radio = (value: string) => card.find(`the answer ${value}`, (n) => n.nodeName === "INPUT" && n.props.type === "radio" && n.props.value === value);
const pick = (value: string) => card.fire(radio(value), "onChange");
const box = (label: string) => {
  const named = card.find(`the label ${label}`, (n) => n.nodeName === "LABEL" && n.textContent === label);
  return card.find(label, (n) => n.nodeName === "INPUT" && n.getAttribute("id") === (named.getAttribute("for") ?? named.props.htmlFor));
};
const type = (box: ReturnType<typeof row>, value: string) => card.fire(box, "onChange", { target: { value } });
const name = () => card.find("the name box", (n) => n.getAttribute("aria-label") === "Name");
const names = () => server.sent.map(([action]) => action);
/** The days of the event as the card showed them, as a press of the days says it saw them. */
const DAYS_SEEN = { saw: { startOn: "2026-12-19", endOn: "2026-12-19" } };

beforeEach(() => {
  server.answers = {};
  server.sent = [];
  server.refreshed = 0;
});
afterEach(() => card?.close());

describe("on arrival: one card, four answers, nothing open, nothing said twice", () => {
  it("draws Name, Date, Course and Tees, and the one closed Customise under them", () => {
    const out = html();
    expect(lines(out)).toEqual(["name", "date", "course", "tees"]);
    expect(out.match(/data-look="card"/g)).toHaveLength(1);
    expect(out.match(/aria-expanded="false"/g)).toHaveLength(1);
    expect(words(out)).toContain("Customize this event|Days, courses, other tees, scores, leaderboard");
    expect(out, "a line is open").not.toContain("r-editor");
  });

  it("each is answered with its source, and has one Change", () => {
    const said = words(html());
    for (const part of ["Autumn Medal", "Saturday", "Larchmere Links|Your home course", "White for men, Red for women|Your standard for this course"]) expect(said).toContain(part);
    for (const label of ["Name", "Date", "Course", "Tees"]) expect(html().match(new RegExp(`aria-label="Change ${label}"`, "g")), label).toHaveLength(1);
  });

  // Section 3 (UI/UX Lead, 28 Dec 2026). Holds the `ev-entries` line of `EventDetails`: without it nothing on the card says it.
  it("the last thing on the card says where entry dates and places are set, and Entries is the way there", () => {
    const out = html();
    expect(words(out)).toContain("Entry dates and places are set on |Entries|.");
    expect(out).toMatch(/<a[^>]*href="\/registration"[^>]*>Entries<\/a>/);
    const at = out.indexOf("data-entries-door");
    expect(at, "it is above a line of the card").toBeGreaterThan(out.lastIndexOf("data-setup-row="));
    expect(at, "it is under the dock").toBeLessThan(out.indexOf("data-dock"));
    expect(out.match(/Entry dates and places/g), "said twice").toHaveLength(1);
  });

  it("the old screen's second title, jump list, cards, More fold and save bar are not on it", () => {
    const said = words(html());
    for (const gone of ["On this page", "What, when, where", "Players & scoring", "Where it's played, when", "More|", "Unsaved", "Player count"]) expect(said, gone).not.toContain(gone);
    expect(html().match(/Event details/g)).toHaveLength(1);
    expect(html().match(/class="c-primary"/g)).toHaveLength(1);
  });

  it("opened, Customise holds everything else once, and every control on the card is named", async () => {
    await open();
    card.press(card.button(/^Customize this event/));
    const inside = card.box.all().map((n) => n.getAttribute("data-setup-row")).filter((id) => id !== null);
    expect(inside).toEqual(["name", "date", "course", "tees", "kind", "days", "courses", "other-tees", "result", "scores", "leaderboard", "money"]);
    expect(card.text()).toContain("All at the standard. Change only what you need.");
  });

  it("every line's editor has a name on every control", () => {
    for (const asked of ["name", "date", "tees", "kind", "days", "courses", "other-tees", "result", "scores", "leaderboard", "sign-in", "money"]) {
      const out = html({}, { asked, howInHere: true });
      expect(out, `${asked} did not open`).toContain("r-editor");
      expect(unnamedControls(out), asked).toEqual([]);
    }
  });

  it("the overall result is asked only once there is a round to decide it", () => {
    expect(lines(html({}, { asked: "days" }))).toContain("result");
    expect(lines(html({}, { asked: "days", roundFormats: [] }))).not.toContain("result");
  });

  it("how players sign in, the links and the codes are here only until their own rooms are shown", () => {
    expect(lines(html({}, { asked: "days" }))).not.toContain("sign-in");
    expect(lines(html({}, { asked: "days", howInHere: true }))).toContain("sign-in");
    const shared = { ...STANDARD, playerAccess: "both" as const };
    const codes = { rounds: [{ stageId: "s1", label: "Round 1", code: "ABCD1234" }], settings: shared, asked: "leaderboard" };
    expect(html({ settings: shared }, { ...codes, shareHere: true })).toContain("Round Codes");
    expect(html({ settings: shared }, { ...codes, shareHere: false })).not.toContain("Round Codes");
  });
});

describe("each line saves itself, and nothing else", () => {
  it("the name: one Save, through saveEvent, with nothing else sent and what the card showed of the rest said", async () => {
    await open();
    card.press(card.button("Change Name"));
    type(name(), "  Winter Medal ");
    card.press(card.button("Save name"));
    await answered();
    expect(names()).toEqual(["saveEvent"]);
    const { saw, ...stored } = server.sent[0][1] as Record<string, unknown>;
    expect(stored, "a fact nobody changed here was sent from this page's copy").toEqual({ name: "Winter Medal" });
    expect(saw).toMatchObject({ course: "Larchmere Links", courseId: "c1", courseMode: "fixed", startOn: "2026-12-19", endOn: "2026-12-19", format: "stroke", playerCountMode: "registration" });
    expect(card.text()).toContain("Name saved for this event.");
    expect(card.box.all().some((n) => n.getAttribute("aria-label") === "Name"), "the line stayed open").toBe(false);
  });

  it("a blank name is never sent, and says what is missing", async () => {
    await open();
    card.press(card.button("Change Name"));
    type(name(), "   ");
    card.press(card.button("Save name"));
    await answered();
    expect(server.sent).toEqual([]);
    expect(card.text()).toContain("Give it a name.");
  });

  it("the date goes through setTournamentDates, as it must once the event is published, and a one-day event stays one day", async () => {
    server.answers.setTournamentDates = { ok: true, said: "The round moved with the event: Round 1 is now on Dec 26." };
    await open({ published: true }, { locked: true, locks: [LOCK] });
    card.press(card.button("Change Date"));
    type(box("First day"), "2026-12-26");
    expect(card.text(), "what does not move with it is not said").toContain("entries still close on");
    card.press(card.button("Save date"));
    await answered();
    expect(server.sent).toEqual([["setTournamentDates", "2026-12-26", "2026-12-26", undefined, DAYS_SEEN]]);
    expect(card.text()).toContain("Date saved for this event. The round moved with the event");
  });

  it("Days: more than one needs a last day after the first; one day drops it; whether they are settled is sent only where it was changed", async () => {
    await open({}, { asked: "days" });
    pick("more");
    card.press(card.button("Save days"));
    await answered();
    expect(server.sent, "one day was kept as several").toEqual([]);
    type(box("Last day"), "2026-12-20");
    card.fire(card.find("tentative", (n) => n.nodeName === "INPUT" && n.props.type === "checkbox"), "onChange", { target: { checked: true } });
    card.press(card.button("Save days"));
    await answered();
    expect(server.sent).toEqual([["setTournamentDates", "2026-12-19", "2026-12-20", true, DAYS_SEEN]]);
    card.close();
    server.sent = [];
    await open(event({ endOn: "2026-12-20" }), { asked: "days" });
    pick("one");
    card.press(card.button("Save days"));
    await answered();
    expect(server.sent).toEqual([["setTournamentDates", "2026-12-19", "2026-12-19", undefined, { saw: { startOn: "2026-12-19", endOn: "2026-12-20" } }]]);
  });

  it("Days: only whether they are settled was changed, so the days are not sent; one chosen and put back is not sent either", async () => {
    const tick = (checked: boolean) => card.fire(card.find("tentative", (n) => n.nodeName === "INPUT" && n.props.type === "checkbox"), "onChange", { target: { checked } });
    await open({}, { asked: "days" });
    tick(true);
    card.press(card.button("Save days"));
    await answered();
    expect(server.sent).toEqual([["setTournamentDates", undefined, undefined, true, DAYS_SEEN]]);
    card.close();
    server.sent = [];
    await open({}, { asked: "days" });
    pick("more");
    tick(true);
    pick("one");
    card.press(card.button("Save days"));
    await answered();
    expect(server.sent).toEqual([["setTournamentDates", undefined, undefined, true, DAYS_SEEN]]);
  });

  it("Save over a line where nothing was changed sends nothing, says nothing was saved, and closes it", async () => {
    for (const [asked, save] of [["days", "Save days"], ["scores", "Save scores"], ["leaderboard", "Save leaderboard"], ["other-tees", "Save choice"]]) {
      await open({}, { asked });
      expect(card.box.all().filter((n) => String(n.getAttribute("class") ?? "").includes("r-editor")).length, `CONTROL: ${asked} is not open`).toBeGreaterThan(0);
      card.press(card.button(save));
      await answered();
      expect(server.sent, asked).toEqual([]);
      expect(card.text(), asked).not.toMatch(/saved for this event/i);
      expect(card.box.all().some((n) => String(n.getAttribute("class") ?? "").includes("r-editor")), `${asked} stayed open`).toBe(false);
      card.close();
    }
  });

  // L2 (28 Dec 2026). Holds `["course", "city", "address"].some(moved) || rowUnsure("course")` on the Course line's Save: without it
  // the line sends the course it happens to show, which after a page read again may be another desk's, written back as this one's.
  it("the Course line saved with nothing changed on it sends nothing, and closes", async () => {
    await open();
    card.press(card.button("Change Course"));
    card.press(card.button("Save course"));
    await answered();
    expect(server.sent, "a course nobody changed was sent").toEqual([]);
    expect(card.text()).not.toMatch(/saved for this event/i);
    expect(card.box.all().some((n) => String(n.getAttribute("class") ?? "").includes("r-editor")), "the line stayed open").toBe(false);
  });

  it("another course replaces the one the event was on: it is not left behind as a second", async () => {
    await open();
    card.press(card.button("Change Course"));
    card.press(card.button("Pick Hollins Moss"));
    card.press(card.button("Save course"));
    await answered();
    expect(server.sent.map(([a, x]) => (a === "saveEvent" ? [a, (x as { courseId: string }).courseId] : [a, x]))).toEqual([["saveEvent", "c2"], ["setEventCourses", ["c2"]]]);
    expect(card.text()).toContain("Course saved for this event.");
  });

  it("and where a round was played on the old one, the course is kept and the old one is said to stay", async () => {
    server.answers.setEventCourses = { ok: false, error: "Round 1 was played at Larchmere Links." };
    await open();
    card.press(card.button("Change Course"));
    card.press(card.button("Pick Hollins Moss"));
    card.press(card.button("Save course"));
    await answered();
    expect(card.text()).toContain("Course saved for this event. The old course is still on it. Round 1 was played at Larchmere Links.");
  });

  it("where a round with scores stayed at the old course nothing more is sent, and one message says which is where", async () => {
    const said = "Round 1 stays at Larchmere Links, because it already has scores. Round 2 is now at Hollins Moss.";
    server.answers.saveEvent = { ok: true, said, roundsKept: true };
    await open();
    card.press(card.button("Change Course"));
    card.press(card.button("Pick Hollins Moss"));
    card.press(card.button("Save course"));
    await answered();
    expect(server.sent.map(([a]) => a)).toEqual(["saveEvent"]);
    expect(card.text()).toContain(`Course saved for this event. ${said}`);
    expect(card.text()).not.toContain("The old course is still on it");
  });

  it("a course to be typed by hand is not sent while its name is blank: it would take the courses and the rounds' tees off the event", async () => {
    await open();
    card.press(card.button("Change Course"));
    card.press(card.button("Enter it by hand"));
    card.press(card.button("Save course"));
    await answered();
    expect(server.sent).toEqual([]);
    expect(card.text()).toContain(NAME_THE_COURSE);
    expect(card.button("Save course"), "the line closed over it").toBeTruthy();
    // CONTROL: with a name it is kept.
    type(box("Course name"), "Elm Hollow");
    card.press(card.button("Save course"));
    await answered();
    expect(server.sent.map(([a, x]) => (a === "saveEvent" ? [a, (x as { course: string }).course] : [a, x]))).toEqual([["saveEvent", "Elm Hollow"], ["setEventCourses", []]]);
  });

  it("no course at all says so, and one that a round was played on stays with the reason", async () => {
    await open();
    card.press(card.button("Change Course"));
    card.press(card.button("No course"));
    card.press(card.button("Save course"));
    await answered();
    expect(card.text()).toContain(NO_COURSE_NOW);
    expect(card.text()).not.toContain("Course saved");
    card.close();
    server.answers.setEventCourses = { ok: false, error: "Round 1 was played at Larchmere Links." };
    await open();
    card.press(card.button("Change Course"));
    card.press(card.button("No course"));
    card.press(card.button("Save course"));
    await answered();
    expect(card.text()).toContain("Round 1 was played at Larchmere Links.");
    expect(card.text()).not.toContain(NO_COURSE_NOW);
  });

  it("Enter saves the name once: a second while it is still being kept sends nothing", async () => {
    server.answers.saveEvent = new Promise(() => {});
    await open();
    card.press(card.button("Change Name"));
    type(name(), "Winter Medal");
    card.fire(name(), "onKeyDown", { key: "Enter", preventDefault: () => {} });
    await answered();
    expect(names()).toEqual(["saveEvent"]);
    card.fire(name(), "onKeyDown", { key: "Enter", preventDefault: () => {} });
    await answered();
    expect(names()).toEqual(["saveEvent"]);
  });

  /** The controls of the open line, each with whether it takes anything from a person now. */
  const controls = () => {
    const editor = card.find("the open editor", (n) => n.getAttribute("class") === "r-editor");
    return editor.all().filter((n) => ["INPUT", "SELECT", "TEXTAREA", "BUTTON"].includes(n.nodeName)).map(isShut);
  };

  it("a second name typed after the first was sent is never lost: the box is shut until the answer, then takes it, and it is sent", async () => {
    let yes = (_: unknown) => {};
    server.answers.saveEvent = new Promise((r) => (yes = r));
    await open();
    card.press(card.button("Change Name"));
    type(name(), "Winter Medal");
    expect(isShut(name()), "CONTROL: open, the box takes what is typed").toBe(false);
    card.press(card.button("Save name"));
    await answered();
    expect(isShut(name()), "the box took a second name while the first was on its way, and the yes forgot it").toBe(true);
    yes({ ok: true });
    await answered();
    card.press(card.button("Change Name"));
    type(name(), "Spring Medal");
    card.press(card.button("Save name"));
    await answered();
    expect(server.sent.map(([, change]) => (change as { name?: string }).name)).toEqual(["Winter Medal", "Spring Medal"]);
  });

  it("every control of a line is shut while its own save is out, and open again when it is refused", async () => {
    let no = (_: unknown) => {};
    server.answers.saveTournamentSettings = new Promise((r) => (no = r));
    await open({}, { asked: "scores" });
    pick("after");
    const before = controls();
    expect([before.length > 4, before.some(Boolean)], "CONTROL").toEqual([true, false]);
    card.press(card.button("Save scores"));
    await answered();
    expect(controls().every(Boolean), "a control was left open").toBe(true);
    no({ ok: false, error: "zz refused" });
    await answered();
    expect(controls().some(Boolean), "a control stayed shut after the answer").toBe(false);
  });

  it("two courses: the event's own is always one of them, and one alone is not two", async () => {
    await open({}, { asked: "courses" });
    pick("several");
    card.press(card.button("Save courses"));
    await answered();
    expect(server.sent).toEqual([]);
    expect(card.text()).toContain(TWO_COURSES);
    card.fire(card.find("Hollins Moss", (n) => n.nodeName === "INPUT" && n.props.type === "checkbox"), "onChange", { target: { checked: true } });
    card.press(card.button("Save courses"));
    await answered();
    expect(server.sent).toEqual([["setEventCourses", ["c1", "c2"]]]);
  });

  it("several courses and none its own: choosing One course says before Save that the others come off the rounds", async () => {
    const several = { ...event({ course: "", courseId: "" }), venueIds: ["c1", "c2"] };
    await open(several, { asked: "courses" });
    expect(card.text(), "said before any choice").not.toContain("takes the others");
    pick("one");
    await answered();
    expect(card.text()).toContain("One course takes the others, and their tees, off its rounds.");
    pick("several");
    await answered();
    expect(card.text(), "said under the wrong answer").not.toContain("takes the others");
    // CONTROL: an event with a course of its own drops nothing it holds when it keeps one.
    await open({ venueIds: ["c1", "c2"] }, { asked: "courses" });
    pick("one");
    await answered();
    expect(card.text()).not.toContain("takes the others");
  });

  it("the players arrange their own: no course is left on the event to score a match against", async () => {
    await open({}, { asked: "courses" });
    pick("open");
    card.press(card.button("Save courses"));
    await answered();
    expect(names()).toEqual(["saveEvent"]);
    expect(server.sent[0][1]).toMatchObject({ courseMode: "open", course: "", courseId: "", city: "", address: "" });
  });

  it("an event on two courses changes them on the one line that says how many", async () => {
    await open({ venueIds: ["c1", "c2"] });
    expect(card.box.all().filter((n) => n.getAttribute("aria-label") === "Change Course").map((n) => n.nodeName)).toEqual(["A"]);
    expect(html({ venueIds: ["c1", "c2"] }, { asked: "course" })).toContain('aria-label="How many courses?"');
  });

  it("a setting is sent alone: the board never writes back the tees' policy from this page's copy", async () => {
    await open({}, { asked: "leaderboard" });
    pick("public");
    card.press(card.button("Save leaderboard"));
    await answered();
    expect(server.sent).toEqual([["saveTournamentSettings", { leaderboardVisibility: "public", saw: { leaderboardVisibility: STANDARD.leaderboardVisibility } }]]);
  });

  it("the scores' five settings go together, and 'Use the standard' puts back those five at once", async () => {
    const staff = { ...STANDARD, scoreEntryBy: "staff" as const };
    await open({ settings: staff }, { asked: "scores" });
    card.press(card.button("Cancel"));
    expect(row("scores").textContent).toContain("Changed for this event");
    card.press(card.button("Use the standard for Scores"));
    await answered();
    expect(names()).toEqual(["saveTournamentSettings"]);
    const { saw, ...stored } = server.sent[0][1] as Record<string, object>;
    const five = ["attestBy", "scoreApproval", "scoreEntryBy", "scoreEntryWindow", "voiceEntry"];
    expect(Object.keys(stored).sort()).toEqual(five);
    expect(Object.keys(saw).sort(), "what was seen of one of the five is not said").toEqual(five);
    expect([stored, saw]).toMatchObject([{ scoreEntryBy: "players" }, { scoreEntryBy: "staff" }]);
  });

  it("'Use the standard' is an answer of its own: it is sent though nothing on the line was changed first", async () => {
    await open({ settings: { ...STANDARD, leaderboardVisibility: "public", teePolicy: "one" } }, { asked: "days" });
    card.press(card.button("Use the standard for Leaderboard"));
    await answered();
    card.press(card.button("Use the standard for Other tees"));
    await answered();
    expect(server.sent).toEqual([
      ["saveTournamentSettings", { leaderboardVisibility: STANDARD.leaderboardVisibility, saw: { leaderboardVisibility: "public" } }],
      ["saveTournamentSettings", { teePolicy: STANDARD.teePolicy, saw: { teePolicy: "one" } }],
    ]);
  });

  it("one of the scores' five changed is sent alone, with what the card showed of all five", async () => {
    await open({}, { asked: "scores" });
    pick("after");
    card.press(card.button("Save scores"));
    await answered();
    const { saw, ...stored } = server.sent[0][1] as Record<string, object>;
    expect(stored).toEqual({ scoreEntryWindow: "after" });
    expect(Object.keys(saw).sort()).toEqual(["attestBy", "scoreApproval", "scoreEntryBy", "scoreEntryWindow", "voiceEntry"]);
  });
});

describe("an event with no course", () => {
  const NONE = { ...event({ course: "", courseId: "", city: "" }), venueIds: [], teeCourses: [], defaultTeeId: null };
  const marks = { name: null, date: null, tees: null };

  it("is asked for its course on arrival, with nothing chosen, while publishing waits for one", async () => {
    await open(NONE, { marks: { ...marks, course: "required-before-launch" } });
    expect(row("course").getAttribute("data-row-state")).toBe("asks");
    expect(card.button("Pick Hollins Moss")).toBeTruthy();
    expect(card.box.ownerDocument.activeElement, "the keyboard was taken").toBeNull();
    card.press(card.button("Pick Hollins Moss"));
    card.press(card.button("Save course"));
    await answered();
    expect(names()).toEqual(["saveEvent"]);
  });

  it("the dock never offers a line that cannot open", () => {
    const dock = (row: "tees" | "course", label: string) => ({ line: { lead: "Next:", says: "add the course it is played on." }, press: { label, row } });
    expect(words(html(NONE, { marks: { ...marks, course: null }, dock: dock("tees", "Choose the tees") }))).not.toContain("Choose the tees");
    // CONTROL: the course's line can.
    expect(words(html(NONE, { marks: { ...marks, course: null }, dock: dock("course", "Choose the course") }))).toContain("Choose the course");
  });

  it("CONTROL: with nothing waiting for it the line is shut, and says it is not chosen", () => {
    const out = html(NONE, { marks: { ...marks, course: null } });
    expect(out).not.toContain("r-editor");
    expect(words(out)).toContain("Not chosen yet");
  });
});

describe("the tees question (RD-39) is answered on its own line", () => {
  const ASKED = { defaultTeeId: null, teesOwed: true, teeCourses: [course(null)] };

  it("it is open on arrival, lit, with nothing chosen for them; the keyboard is left alone", async () => {
    await open(ASKED);
    expect(row("tees").getAttribute("data-row-state")).toBe("asks");
    expect(radio("white").props.checked).toBe(false);
    expect(radio("blue").props.checked).toBe(false);
    expect(card.box.ownerDocument.activeElement).toBeNull();
  });

  it("Save with nothing chosen sends nothing and says so; the answer keeps the standard too, as it says it will", async () => {
    await open(ASKED);
    card.press(card.button("Save tees"));
    await answered();
    expect(server.sent).toEqual([]);
    expect(card.text()).toContain(CHOOSE_A_TEE);
    pick("white");
    expect(card.text()).toContain("Use these for every new event at Larchmere Links");
    card.press(card.button("Save tees"));
    await answered();
    expect(server.sent).toEqual([["setEventDefaultTee", "white", { saw: { teeId: null } }], ["setStandingTees", "c1", "white", { saw: { teeId: null } }]]);
    expect(card.text()).toContain("and as your standard for Larchmere Links.");
  });

  it("somebody who may not change the club's courses is not offered the standard", async () => {
    await open(ASKED, { mayKeepTees: false });
    pick("white");
    expect(card.text()).not.toContain("every new event");
    card.press(card.button("Save tees"));
    await answered();
    expect(names()).toEqual(["setEventDefaultTee"]);
  });

  it("another set than the standard is this event's alone until it is said to be more", async () => {
    await open();
    card.press(card.button("Change Tees"));
    expect(card.text(), "asked before there is anything to ask").not.toContain("Just this event");
    pick("blue");
    expect(radio("event").props.checked).toBe(true);
    card.press(card.button("Save tees"));
    await answered();
    expect(server.sent).toEqual([["setEventDefaultTee", "blue", { saw: { teeId: "white" } }]]);
  });

  it("kept for the event and refused as the standard says both, and stays open to finish", async () => {
    server.answers.setStandingTees = { ok: false, error: "Only an organization owner can." };
    await open();
    card.press(card.button("Change Tees"));
    pick("blue");
    pick("standard");
    card.press(card.button("Save tees"));
    await answered();
    expect(card.text()).toContain("The tees were saved for this event, but not as your standard. Only an organization owner can.");
    expect(radio("blue").props.checked).toBe(true);
  });

  it("the way-out link's place is just above the line, and ?open=tees opens it with the keyboard in it", async () => {
    const out = html();
    expect(out.indexOf('id="default-tee"')).toBeGreaterThan(out.indexOf('data-setup-row="course"'));
    expect(out.indexOf('id="default-tee"')).toBeLessThan(out.indexOf('data-setup-row="tees"'));
    await open({}, { asked: "tees" });
    expect(card.box.ownerDocument.activeElement).toBe(radio("white"));
  });

  it("arriving on that place (/event#default-tee) opens the line too", async () => {
    vi.stubGlobal("location", { hash: "#default-tee", href: "https://example.invalid/event#default-tee", origin: "https://example.invalid", pathname: "/event" });
    try {
      await open();
      expect(card.box.ownerDocument.activeElement).toBe(radio("white"));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("refused, and no answer", () => {
  it("the server's words are over the dock, what was chosen stays, and the screen is read again", async () => {
    server.answers.saveEvent = { ok: false, error: "Another event is already called Winter Medal." };
    await open();
    card.press(card.button("Change Name"));
    type(name(), "Winter Medal");
    card.press(card.button("Save name"));
    await answered();
    expect(card.text()).toContain("Another event is already called Winter Medal.");
    expect(name().props.value).toBe("Winter Medal");
    expect(server.refreshed).toBe(1);
    type(name(), "Winter Medal 2");
    expect(card.text(), "the last refusal is said over a new answer").not.toContain("already called");
  });

  // L3 (UI/UX Lead's ruling, section 2, 28 Dec 2026): two answers in Scores, one changed here, the other changed at another desk,
  // refused. Holds `scoresShown = lineShows(scores.draft, now.scores, mine)`: drawn from the draft alone, dictation still reads what
  // the line opened with, a choice the club no longer holds and Save will not send.
  it("after a refusal an answer not changed here shows what the club holds now; the one changed here keeps what was chosen", async () => {
    server.answers.saveTournamentSettings = { ok: false, error: "Scores were changed on another screen." };
    await open({}, { asked: "scores" });
    const dictation = () => card.find("the dictation tick", (n) => n.nodeName === "INPUT" && n.props.type === "checkbox");
    expect(dictation().props.checked, "CONTROL: the line opens on the club's own answer").toBe(STANDARD.voiceEntry);
    pick("after");
    card.press(card.button("Save scores"));
    await answered();
    expect(card.text()).toContain("Scores were changed on another screen.");
    expect(server.refreshed, "the page was not read again").toBe(1);
    // The page, read again: the other desk turned dictation the other way meanwhile.
    card.show(<EventDetails {...base({ settings: { ...STANDARD, voiceEntry: !STANDARD.voiceEntry } }, { asked: "scores" })} />);
    expect(dictation().props.checked, "the line still shows the answer it opened with, which the club no longer holds").toBe(!STANDARD.voiceEntry);
    expect(radio("after").props.checked, "what was chosen here was thrown away by the refusal").toBe(true);
    // Save sends her answer alone, and says it saw the other desk's.
    server.answers.saveTournamentSettings = { ok: true };
    card.press(card.button("Save scores"));
    await answered();
    const { saw, ...stored } = server.sent[1][1] as { saw: Record<string, unknown> } & Record<string, unknown>;
    expect(stored).toEqual({ scoreEntryWindow: "after" });
    expect(saw.voiceEntry, "the press did not say what the card showed of dictation").toBe(!STANDARD.voiceEntry);
  });

  it("'Use the standard' is pressed on a line that is shut: what refused it is said all the same, or that nothing came back", async () => {
    const refusals: [unknown, string][] = [[{ ok: false, error: "The pot is in dollars." }, "The pot is in dollars."], [new Error("network"), PRESS_MAY_NOT_HAVE_SAVED]];
    for (const [answer, says] of refusals) {
      server.answers.setEventFormatting = answer;
      await open({ money: { localeOverride: "", currencyOverride: "GBP", clubLocale: "en-US", clubCurrency: "USD" } }, { asked: "money" });
      card.press(card.button("Cancel"));
      card.press(card.button("Use the standard for Money"));
      await answered();
      const alert = card.find("the refusal", (n) => n.getAttribute("role") === "alert");
      expect(alert.textContent).toContain(says);
      expect(row("money").textContent, "the line reads what was refused").toContain("Changed for this event");
      card.close();
    }
  });

  it("a press whose answer never came says it may not have saved", async () => {
    server.answers.setTournamentDates = new Error("network");
    await open();
    card.press(card.button("Change Date"));
    type(box("First day"), "2026-12-26");
    card.press(card.button("Save date"));
    await answered();
    expect(card.text()).toContain(FORM_MAY_NOT_HAVE_SAVED);
    expect(card.button("Save date")).toBeTruthy();
  });
});

describe("fixed: what the machine locks, in its words", () => {
  const PUBLISHED = { locked: true, locks: [LOCK] };

  it("published: the name and the course are Fixed, one note says why, the date and the tees still change", () => {
    const out = html({ published: true }, PUBLISHED);
    expect(out.match(/data-row-state="locked"/g)).toHaveLength(2);
    expect(words(out).split(PUBLISHED_NOTE)).toHaveLength(2);
    for (const gone of ["Change Name", "Change Course"]) expect(out).not.toContain(`aria-label="${gone}"`);
    for (const still of ["Change Date", "Change Tees"]) expect(out).toContain(`aria-label="${still}"`);
  });

  it("the correction opens the app's own dialog, outside the card", async () => {
    await open({ published: true }, PUBLISHED);
    card.press(card.button("Make a committee correction"));
    const dialog = card.find("the dialog", (n) => n.getAttribute("role") === "dialog");
    let up: typeof dialog | null = dialog;
    while (up) {
      expect(up.getAttribute("data-look"), "the dialog is inside the card, which cuts it off").toBeNull();
      up = up.parentNode;
    }
  });

  it("a line asked for that is fixed is not opened", () => {
    expect(html({ published: true }, { ...PUBLISHED, asked: "name" })).not.toContain("r-editor");
  });

  it("published in another hand while the name is open: the box goes, the dock has no Save, and it is said", async () => {
    await open();
    card.press(card.button("Change Name"));
    type(name(), "Winter Medal");
    card.show(<EventDetails {...base({ published: true }, PUBLISHED)} />);
    expect(card.text()).toContain(`${FIXED_WHILE_OPEN} ${CHANGE_LOST}`);
    expect(card.box.all().filter((n) => n.nodeName === "BUTTON" && /^Save/.test(n.textContent))).toEqual([]);
    expect(row("name").textContent).toContain("Autumn Medal");
    expect(card.box.all().some((n) => n.textContent === "Go to Entries"), "the room's own press is not back").toBe(true);
  });

  it("the first score lands while the tees are open: the same, with the rounds rule's reason under the lines", async () => {
    const door = "Round 1 has cards, so its tees stay as they are.";
    await open({ published: true }, PUBLISHED);
    card.press(card.button("Change Tees"));
    card.show(<EventDetails {...base({ published: true, teesDoor: door }, PUBLISHED)} />);
    expect(card.text()).toContain(FIXED_WHILE_OPEN);
    expect(card.text(), "nothing was chosen, so nothing was lost").not.toContain(CHANGE_LOST);
    expect(card.text()).toContain(door);
    expect(row("tees").getAttribute("data-row-state")).toBe("locked");
    expect(card.box.all().filter((n) => n.nodeName === "BUTTON" && /^Save/.test(n.textContent))).toEqual([]);
  });

  it("staff who are not the organizer read every line, and are offered no press that would be refused", () => {
    const out = html({}, { isAdmin: false, asked: "days" });
    expect(out).not.toMatch(/aria-label="(Change|Choose) /);
    expect(out).not.toContain("r-editor");
    expect(words(out)).toContain(STAFF_NOTE);
  });
});

describe("the page mounts the old screen or the new, never both", () => {
  const page = readSource("src/app/(app)/event/page.tsx");
  const count = (needle: string) => page.split(needle).length - 1;

  it("chooses by the one question, and returns the new one before the old is reached", () => {
    expect(page).toMatch(/const eventShown = shown\.has\("event"\)/);
    expect([count("<EventDetails"), count("<EventSetupClient")]).toEqual([1, 1]);
    const at = (what: string) => page.indexOf(what);
    // Asked and nothing more: a condition that can never hold would leave the old screen drawn for good.
    expect(count("if (eventShown) {")).toBe(1);
    expect(at("if (eventShown) {")).toBeLessThan(at("<EventDetails"));
    expect(at("<EventDetails")).toBeLessThan(at("<EventSetupClient"));
    // Nothing of the old screen is drawn round the new one.
    const fresh = page.slice(at("if (eventShown) {"), at("const sections: SettingsSection[]"));
    for (const old of ["<SettingsNav", "<SetupChecklist", "<SetupFlowFooter", "<ScopeLockBanner", "<PlaySettings", "page-title"]) expect(fresh, old).not.toContain(old);
  });

  it("leaves the course library to Courses once that is shown", () => {
    expect(page).toMatch(/const libraryHere = !shown\.has\("courses"\)/);
    expect(page).toMatch(/\{libraryHere && <div[^>]*>\{courseLibrary\}<\/div>\}/);
  });
});
