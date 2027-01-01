import { describe, expect, it } from "vitest";
import {
  COMPLETED_NOTE,
  CORE_ROWS,
  EACH_ROUNDS_OWN,
  KEEPS_NO_SET_DETAIL,
  MORE_ROWS,
  NO_TEES_HERE,
  NO_TEES_TO_CHOOSE,
  OTHER_TEES_FIXED,
  PUBLISHED_DATES,
  PUBLISHED_NOTE,
  SAVE_WORDS,
  SAVED_WORDS,
  STAFF_NOTE,
  STARTED_ROUND_KEEPS_TEES,
  TEES_FIXED,
  customiseTitle,
  dockFor,
  eventBand,
  eventDock,
  eventLocks,
  eventRows,
  lineShows,
  rowAskedFor,
  standardSettings,
  stillOpen,
  teesStillOwed,
  type EventRowId,
  type EventRowsInput,
  type StoredEvent,
} from "../domain/event-rows";
import type { EventNext } from "../domain/event-next";
import type { ScopeLock } from "../domain/tournament-status";
import { BLOCK_KEYS } from "@/components/event/event-save-plan";
import { CARD, EVENT, STANDARD, course, rowsInput as input, tee } from "./event-details-fixture";

/**
 * EVENT DETAILS, LINE BY LINE (RD-07): what each line says, where it says the answer came from, what is fixed and why, and what is
 * next. Every expectation is written by hand from the spec and the rulings of 14 Dec 2026; nothing here draws a screen.
 */

const rows = (over: Partial<EventRowsInput> = {}) => eventRows(input(over));
const event = (over: Partial<StoredEvent>) => ({ event: { ...EVENT, ...over } });

// L3 (28 Dec 2026), worked by hand. The line opened with by "players" and window "during". The person chose window "after"; another
// desk then made it by "staff". The line shows staff (the club's) and after (hers). Holds the whole of `lineShows`.
describe("what an open line shows of each answer", () => {
  const opened = { by: "players", window: "during" };
  it("an answer changed here keeps what was chosen; one nobody changed reads what the club holds now", () => {
    const draft = { ...opened, window: "after" };
    const held = { by: "staff", window: "during" };
    expect(lineShows(draft, held, (part) => part === "window")).toEqual({ by: "staff", window: "after" });
  });
  it("nothing changed here: the line is the club's, whatever it opened with", () => {
    expect(lineShows(opened, { by: "staff", window: "always" }, () => false)).toEqual({ by: "staff", window: "always" });
  });
  it("CONTROL: everything changed here is kept, though the club holds another", () => {
    expect(lineShows({ by: "staff", window: "after" }, opened, () => true)).toEqual({ by: "staff", window: "after" });
  });
});

describe("the four answers, each with its source", () => {
  it("the name is the event's own: no source, no standard", () => {
    expect(rows().faces.name).toMatchObject({ answer: "Autumn Medal", detail: "", dflt: null });
  });

  it("the date says the weekday and when entries close, until they have closed or the event is published", () => {
    const open = rows().faces.date;
    expect(open.answer).toContain("19");
    expect(open.detail).toMatch(/^Saturday\. Entries close .*18/);
    expect(rows({ today: "2026-12-19" }).faces.date.detail, "a closing day gone by is still promised").not.toContain("Entries close");
    const published = rows({ published: true }).faces.date.detail;
    expect(published).toContain(PUBLISHED_DATES);
    expect(published).not.toContain("Entries close");
  });

  it("several days are said as a range; tentative dates say so; an old event keeps its sentence", () => {
    const many = rows(event({ endOn: "2026-12-20" })).faces.date;
    expect(many.answer).toMatch(/19.*20/);
    expect(many.detail, "a range has no one weekday").not.toContain("Saturday");
    expect(rows(event({ datesTentative: true })).faces.date.detail).toContain("Tentative");
    expect(rows(event({ startOn: "", endOn: "", dates: "Spring meeting, first week" })).faces.date.answer).toBe("Spring meeting, first week");
    expect(rows(event({ startOn: "", endOn: "", dates: "" })).faces.date.value).toBe("");
  });

  it("the course: home is the proposal, another is as ordinary, and none is said plainly", () => {
    expect(rows().faces.course).toMatchObject({ answer: "Larchmere Links", dflt: { value: "c1", source: "your home course" } });
    expect(rows({ homeCourseId: "c2" }).faces.course).toMatchObject({ answer: "Larchmere Links", detail: "Ashford", dflt: null });
    expect(rows({ ...event({ course: "", courseId: "" }), venueIds: [], teeCourses: [] }).faces.course).toMatchObject({ value: "", answer: "Not chosen yet" });
    expect(rows(event({ courseMode: "open" })).faces.course.answer).toBe("Chosen by the players");
    expect(rows({ venueIds: ["c1", "c2"] }).faces.course.answer).toBe("Larchmere Links, Hollins Moss");
  });

  it("the tees: the club's standard, with who plays what", () => {
    expect(rows().tees).toMatchObject({ answer: "White for men, Red for women", asks: false, dflt: { value: "white", source: "your standard for this course" } });
  });
});

describe("the tees line, state by state", () => {
  it("asked: nothing is chosen for them, and the women's set is said", () => {
    const t = rows({ defaultTeeId: null, teesOwed: true, teeCourses: [course(null)] }).tees;
    expect(t).toMatchObject({ asks: true, value: "", chosenId: "", standard: null });
    expect(t.question).toMatch(/men/);
    expect(t.choices.map((c) => c.name)).toEqual(["Blue", "White"]);
    expect(t.women).toBe("Women: Red, the women's tees on this card");
    // The club's standard is offered by name and never taken as the answer.
    expect(rows({ defaultTeeId: null, teesOwed: true }).tees).toMatchObject({ asks: true, chosenId: "", standard: { id: "white" } });
  });

  it("another set than the standard is a change, with the way back said", () => {
    expect(rows({ defaultTeeId: "blue" }).tees).toMatchObject({ value: "blue", answer: "Blue for men, Red for women", dflt: { value: "white" }, standardSays: "Your standard is White" });
  });

  it("the only set on the card is in force and is no change from anything", () => {
    const one = [tee("white", "White", "any")];
    expect(rows({ defaultTeeId: null, onlyTeeId: "white", teeCourses: [course(null, one)] }).tees).toMatchObject({ asks: false, value: "white", dflt: { value: "white", source: "the only men's or open tees on this card" } });
  });

  it("a set that is no longer fit to play says why, and is never drawn as the standard", () => {
    const unrated = [tee("white", "White", "any", 0, 0), CARD[0], CARD[2]];
    const t = rows({ teeCourses: [course("blue", unrated)] }).tees;
    expect(t.value).toBe("white");
    expect(t.detail).not.toBe("");
    expect(t.dflt).toBeNull();
  });

  it("a card with no rated set says what players get until then, and where to put it right", () => {
    expect(rows({ defaultTeeId: null, teeCourses: [course(null, [])] }).tees).toMatchObject({ asks: false, detail: NO_TEES_HERE, press: { word: "Add tees", href: "/courses" } });
  });

  it("a card whose sets cannot be chosen is not said to have none", () => {
    const held = [tee("white", "White", "any", 0, 0), CARD[2]];
    expect(rows({ defaultTeeId: null, teeCourses: [course(null, held)] }).tees).toMatchObject({ asks: false, choices: [], detail: NO_TEES_TO_CHOOSE, press: { word: "Add tees", href: "/courses" } });
  });

  it("they are asked for while publishing waits for them, and again once a correction leaves the published event with none", () => {
    expect(teesStillOwed({ mark: "required-before-launch", published: false, on: "event" })).toBe(true);
    expect(teesStillOwed({ mark: null, published: true, on: "event" }), "the field would be priced off tees nobody chose").toBe(true);
    expect(teesStillOwed({ mark: null, published: true, on: "round" }), "a round's own line answers it").toBe(false);
    expect(teesStillOwed({ mark: null, published: true, on: null })).toBe(false);
    expect(teesStillOwed({ mark: null, published: false, on: "event" }), "asked before the machine asks").toBe(false);
  });

  it("one set for the whole field names no women's set, offers every rated one, and is never offered as the standard", () => {
    const t = rows({ settings: { ...STANDARD, teePolicy: "one" } }).tees;
    expect(t.answer).not.toContain("Red for women");
    expect(t.women).toBe("");
    expect(t.choices.map((c) => c.name)).toEqual(["Blue", "White", "Red"]);
    expect(t.course).toBeNull();
    expect(t.standard).toBeNull();
  });

  it("two women's sets: where the other is chosen is said; one: it is not", () => {
    expect(rows().tees.otherWomen).toBe(false);
    expect(rows({ teeCourses: [course("white", [...CARD, tee("gold", "Gold", "women", 68, 115)])] }).tees.otherWomen).toBe(true);
  });

  it("two courses: each set is named with its course, and the standard is left out of it", () => {
    const other = { id: "c2", name: "Hollins Moss", standingTeeId: null, tees: [tee("w2", "White", "any", 70, 120, "c2")] };
    const t = rows({ venueIds: ["c1", "c2"], teeCourses: [course(), other] }).tees;
    expect(t.answer).toBe("White at Larchmere Links");
    expect(t.choices.map((c) => c.note)).toEqual(["73.5 / 135 · Larchmere Links", "71.0 / 128 · Larchmere Links", "70.0 / 120 · Hollins Moss"]);
    expect(t.dflt).toBeNull();
  });

  it("with no course, or the players' own, there is nothing to choose and no press", () => {
    expect(rows({ ...event({ course: "", courseId: "" }), venueIds: [], teeCourses: [], defaultTeeId: null }).tees).toMatchObject({ press: null, choices: [], answer: "Chosen once there is a course" });
    expect(rows(event({ courseMode: "open" })).tees).toMatchObject({ press: null, choices: [] });
    // A course typed by name has no card: the way out is the club's courses.
    expect(rows({ ...event({ courseId: "", course: "Barrow Vale" }), venueIds: [], teeCourses: [], defaultTeeId: null }).tees.press).toEqual({ word: "Add course", href: "/courses" });
  });

  it("after publishing, Played from says a round that has started keeps its tees, before a card and after one; shut, it does not", () => {
    expect(rows({ published: true }).tees.detail).toContain(STARTED_ROUND_KEEPS_TEES);
    // A medal's first card shuts who may play other tees (`teesDoor`), not Played from (N6f): the sentence is still true.
    expect(rows({ published: true, teesDoor: "Round 1 has cards." }).tees.detail).toContain(STARTED_ROUND_KEEPS_TEES);
    expect(rows({ published: true, teesDoor: "The tournament is completed.", playedFromDoor: "The tournament is completed." }).tees.detail).not.toContain(STARTED_ROUND_KEEPS_TEES);
    expect(rows({ published: false }).tees.detail, "a draft has nothing started and nothing published").not.toContain(STARTED_ROUND_KEEPS_TEES);
    expect(rows({ published: true, teesOwed: true, defaultTeeId: null, teesDoor: "Round 1 has cards." }).tees.asks, "a shut line still asks").toBe(false);
  });

  it("a tournament that keeps no set: each round's own, the index where no set is rated, never 'Not chosen yet' (Keeps no set, 23 Dec)", () => {
    // The first course has a card and no tees; the second rates White and Blue. The tournament keeps no set (`keepsNoSet`).
    const second = { id: "c2", name: "Hollins Moss", standingTeeId: null, tees: [tee("w2", "White", "any", 72.9, 131, "c2"), tee("b2", "Blue", "men", 74.9, 137, "c2")] };
    const noSet = { keepsNoSet: true, defaultTeeId: null, venueIds: ["c1", "c2"], teeCourses: [course(null, []), second] };
    const t = rows(noSet).tees;
    expect(t).toMatchObject({ answer: EACH_ROUNDS_OWN, detail: KEEPS_NO_SET_DETAIL, value: "", chosenId: "", asks: false, dflt: null });
    expect(t.answer).not.toBe("Not chosen yet");
    // The other course's sets stay offered, each named with its course: a short cut for every round played there.
    expect(t.choices.map((c) => c.id)).toContain("b2");
    for (const c of t.choices) expect(c.note).toMatch(/ · Hollins Moss$/);
    // Asked only where publishing waits (a round naming the second course with no tees), and the published sentence joins it.
    expect(rows({ ...noSet, teesOwed: true }).tees.asks).toBe(true);
    expect(rows({ ...noSet, published: true }).tees.detail).toBe(`${KEEPS_NO_SET_DETAIL}. ${STARTED_ROUND_KEEPS_TEES}`);
    // CONTROL: the same courses without the mark are the plain two-course box.
    expect(rows({ ...noSet, keepsNoSet: false }).tees.answer).toBe("Not chosen yet");
  });
});

describe("what is under Customise", () => {
  it("a standard event has nothing changed, whatever kind it is", () => {
    expect(rows().changed).toBe(0);
    for (const [family, format] of [["stableford", "Stableford"], ["knockout", "Match Play"], ["league", "Stableford"], ["teamCup", "Four-Ball"]] as const) {
      const standard = standardSettings(family, format, "us", "2026-12-02");
      expect(rows({ settings: standard, standard }).changed, family).toBe(0);
    }
  });

  it("a league starts as a league: its players are in every week unless they say they are out, and a medal's are everybody entered", () => {
    const of = (family: "league" | "stableford") => standardSettings(family, "Stableford", "us", "2026-12-02");
    expect([of("league").attendanceMode, of("stableford").attendanceMode]).toEqual(["opt-out", "everyone"]);
  });

  it("counts each line moved off its standard, and names the standard", () => {
    const settings = { ...STANDARD, teePolicy: "one" as const, leaderboardVisibility: "public" as const };
    const r = rows({ settings });
    expect(r.changed).toBe(2);
    expect(r.faces.leaderboard).toMatchObject({ answer: "Anyone with the link", standardSays: "The standard is organizers and players" });
    expect(rows({ money: { ...input().money, currencyOverride: "GBP" } }).changed).toBe(1);
  });

  it("a line marked changed says what changed: each of the five settings alone, and the standard names that one and nothing the line already says", () => {
    const std: typeof STANDARD = { ...STANDARD, scoreEntryBy: "players", scoreEntryWindow: "during", voiceEntry: false, scoreApproval: "staff", attestBy: "marker" };
    const one = (settings: typeof STANDARD, standard: typeof STANDARD = std) => rows({ settings, standard });
    const dictated = one({ ...std, voiceEntry: true });
    expect(dictated.changed).toBe(1);
    expect(dictated.faces.scores.detail).toBe("During the round, hole by hole. Scores may be dictated. An organizer approves each card");
    expect(dictated.faces.scores.standardSays).toBe("The standard: scores are typed, not dictated");
    const after = one({ ...std, scoreEntryWindow: "after" });
    expect(after.changed).toBe(1);
    expect(after.faces.scores.standardSays).toBe("The standard: during the round, hole by hole");
    const approval = one({ ...std, scoreApproval: "players" });
    expect(approval.changed).toBe(1);
    expect(approval.faces.scores.standardSays).toBe("The standard: an organizer approves each card");
    const staff = one({ ...std, scoreEntryBy: "staff" });
    expect(staff.changed).toBe(1);
    expect(staff.faces.scores.standardSays).toBe("The standard: players may enter their own scores, during the round, hole by hole");
    const peers: typeof STANDARD = { ...std, scoreApproval: "players" };
    const attest = one({ ...peers, attestBy: "opponent" }, peers);
    expect(attest.changed).toBe(1);
    expect(attest.faces.scores.standardSays).toBe("The standard: one playing partner");
    // CONTROL: the standard itself is not marked changed.
    expect(one(std).changed).toBe(0);
  });

  it("a setting that does not apply is never a change: the window while only the staff enter", () => {
    const staff = { ...STANDARD, scoreEntryBy: "staff" as const, scoreApproval: "staff" as const };
    const other = { ...staff, scoreEntryWindow: staff.scoreEntryWindow === "during" ? ("after" as const) : ("during" as const), voiceEntry: !staff.voiceEntry };
    expect(rows({ settings: other, standard: staff }).changed).toBe(0);
    // CONTROL: the same two under "players enter" are.
    const players = { ...STANDARD, scoreEntryBy: "players" as const };
    expect(rows({ settings: { ...players, voiceEntry: !players.voiceEntry }, standard: players }).changed).toBe(1);
  });

  it("days and courses in the words the create uses", () => {
    expect(rows().faces.days.answer).toBe("One day");
    expect(rows(event({ endOn: "2026-12-21" })).faces.days.answer).toBe("3 days");
    expect(rows(event({ endOn: "2027-02-20" })).faces.days.answer, "a season counted in days").toBe("More than one day");
    expect(rows().faces.courses.answer).toBe("One course");
    expect(rows({ venueIds: ["c1", "c2"] }).faces.courses.answer).toBe("2 courses");
    expect(rows(event({ courseMode: "open" })).faces.courses.answer).toBe("The players arrange their own");
  });

  it("customise is spelt as the country spells it", () => {
    expect(customiseTitle("us")).toBe("Customize this event");
    expect(customiseTitle("uk")).toBe("Customise this event");
  });

  it("each setting this screen saves is written by the block that owns it", () => {
    expect(BLOCK_KEYS).toEqual({ tees: ["teePolicy"], howIn: ["playerAccess", "attendanceMode"], share: ["leaderboardVisibility"] });
  });
});

const lock = (over: Partial<ScopeLock> = {}): ScopeLock => ({
  scope: "details", by: "launch", because: "Locked because the tournament is live.", wayOut: { says: "Make a committee correction", href: "/event" }, correctable: true, ...over,
});

describe("what is fixed, and why, each reason once", () => {
  it("published: the name, the course and what they decide are fixed; the date, the days, the tees and the settings are not", () => {
    const { notes, lockOf } = eventLocks({ locks: [lock()], teesDoor: null, playedFromDoor: null, isAdmin: true });
    expect(notes).toEqual([{ id: "details", says: PUBLISHED_NOTE, wayOut: "correction" }]);
    expect([...CORE_ROWS, ...MORE_ROWS].filter((r) => lockOf(r) !== null)).toEqual(["name", "course", "kind", "courses", "result"]);
  });

  it("both doors shut (a started round with no one set to keep): the tees and who may play others, with the rounds rule's own sentence", () => {
    const { notes, lockOf } = eventLocks({ locks: [lock()], teesDoor: "Round 1 has cards.", playedFromDoor: "Round 1 has cards.", isAdmin: true });
    expect(notes.map((n) => n.says)).toEqual([PUBLISHED_NOTE, "The tees are fixed. Change them only if they are wrong. Round 1 has cards."]);
    expect(TEES_FIXED).toBe("The tees are fixed. Change them only if they are wrong.");
    expect([lockOf("tees"), lockOf("other-tees"), lockOf("date")]).toEqual(["tees", "tees", null]);
  });

  it("the first card of a medal (N6f): who may play other tees is shut with the sentence; the tournament's tees stay open, for the rounds not yet started", () => {
    const { notes, lockOf } = eventLocks({ locks: [lock()], teesDoor: "Round 1 has cards.", playedFromDoor: null, isAdmin: true });
    expect(notes.map((n) => n.says)).toEqual([PUBLISHED_NOTE, "Who may play other tees is fixed. Round 1 has cards."]);
    expect(OTHER_TEES_FIXED).toBe("Who may play other tees is fixed.");
    expect([lockOf("tees"), lockOf("other-tees"), lockOf("date")]).toEqual([null, "tees", null]);
  });

  it("completed: one reason for both, and its own way out, never a correction", () => {
    const reopen = { says: "Reopen it on the dashboard", href: "/dashboard" };
    const { notes, lockOf } = eventLocks({ locks: [lock({ by: "completed", because: "Locked because the tournament is completed.", wayOut: reopen, correctable: false })], teesDoor: "The tournament is completed.", playedFromDoor: "The tournament is completed.", isAdmin: true });
    // "Locked because …" stood over a date that still has its Change: it says which lines are fixed, and only those.
    expect(notes).toEqual([{ id: "details", says: COMPLETED_NOTE, wayOut: reopen }]);
    expect(COMPLETED_NOTE).toBe("The name, the course and the tees were fixed when the results were made final.");
    expect(["date", "days", "scores", "leaderboard", "money"].map((r) => lockOf(r as EventRowId))).toEqual([null, null, null, null, null]);
    expect([lockOf("tees"), lockOf("other-tees")]).toEqual(["details", "details"]);
  });

  it("anybody else on the staff is told who can, and is offered no press that would be refused", () => {
    const { notes } = eventLocks({ locks: [lock()], teesDoor: null, playedFromDoor: null, isAdmin: false });
    expect(notes.every((n) => n.wayOut === null)).toBe(true);
    expect(notes[0].says).toContain("Only the Organizer can make a committee correction.");
    expect(notes.at(-1)?.says).toBe(STAFF_NOTE);
    expect(eventLocks({ locks: [], teesDoor: null, playedFromDoor: null, isAdmin: false }).notes.map((n) => n.id)).toEqual(["staff"]);
    expect(eventLocks({ locks: [], teesDoor: null, playedFromDoor: null, isAdmin: true }).notes).toEqual([]);
  });
});

const stop = (key: string, over: Record<string, unknown> = {}) => ({ key, group: "setup", state: "todo", required: true, ...over });
const next = (over: Record<string, unknown> = {}): EventNext =>
  ({
    phase: "setting-up",
    stops: [stop("setup-details", { state: "now" }), stop("setup-rounds"), stop("setup-prizes", { required: false }), stop("setup-entries")],
    job: { text: "choose the tees.", action: "Go to Event details", enabled: true, door: { kind: "go", href: "/event" }, wayOut: null },
    ...over,
  }) as unknown as EventNext;
const about = { dated: true, courseOwed: false, isAdmin: true, shut: [], teesPress: null, teesElsewhere: null };

describe("the band and the dock", () => {
  it("counts the steps this event must take, and says so once it is published", () => {
    expect(eventBand(next(), "setup-details", false)).toEqual({ kicker: "Set up · step 1 of 3", state: "Now" });
    expect(eventBand(next({ phase: "live", stops: [stop("setup-details", { state: "done" })] }), "setup-details", false)).toEqual({ kicker: "Set up · published", state: "Done" });
    expect(eventBand(null, "setup-details", false)).toEqual({ kicker: "Set up", state: null });
  });

  it("never says Done where the rail says Locked, or over a line that says it is not chosen yet", () => {
    const locked = next({ phase: "live", stops: [stop("setup-details", { state: "locked" })] });
    expect(eventBand(locked, "setup-details", false), "Done, beside the rail's Locked").toEqual({ kicker: "Set up · published", state: null });
    const done = next({ stops: [stop("setup-details", { state: "done" }), stop("setup-rounds", { state: "now" })] });
    expect(eventBand(done, "setup-details", true), "Done, over Not chosen yet").toEqual({ kicker: "Set up · step 1 of 2", state: null });
    // CONTROL: every line answered, it is Done; and a step the event is at is Now, whatever is open.
    expect(eventBand(done, "setup-details", false).state).toBe("Done");
    expect(eventBand(next(), "setup-details", true).state).toBe("Now");
  });

  it("knows which lines are still open: no course, or tees that read Not chosen yet, owed or not", () => {
    expect(stillOpen(rows({ ...event({ course: "", courseId: "" }), venueIds: [], teeCourses: [] }))).toBe(true);
    expect(stillOpen(rows({ defaultTeeId: null, teesOwed: false, onlyTeeId: null }))).toBe(true);
    expect(stillOpen(rows()), "CONTROL: a course and its tees chosen").toBe(false);
    expect(stillOpen(rows(event({ courseMode: "open" }))), "the players choose their own: nothing is left to choose").toBe(false);
  });

  // L5 (28 Dec 2026). Holds `rows.tees.open` in `stillOpen`: read from the sentence again, both of these go red.
  it("asks the face's own field, never its sentence", () => {
    const chosen = rows();
    expect(stillOpen({ where: chosen.where, tees: { ...chosen.tees, answer: "Not chosen yet" } }), "a sentence that only reads so is not a line to choose").toBe(false);
    const owed = rows({ defaultTeeId: null, teesOwed: false, onlyTeeId: null });
    expect(stillOpen({ where: owed.where, tees: { ...owed.tees, answer: "Worded another way" } }), "the fact went with the words").toBe(true);
  });

  it("every Tees line that reads Not chosen yet carries the fact, and no other does", () => {
    const faces = [
      rows().tees,
      rows({ defaultTeeId: null, teesOwed: false, onlyTeeId: null }).tees,
      rows({ teeCourses: [] }).tees,
      rows(event({ courseMode: "open" })).tees,
      rows({ ...event({ course: "", courseId: "" }), venueIds: [], teeCourses: [] }).tees,
    ];
    for (const f of faces) expect(f.open, f.answer).toBe(f.answer === "Not chosen yet");
    expect(faces.filter((f) => f.open).length, "CONTROL: no face here reads Not chosen yet").toBeGreaterThan(0);
  });

  // Section 3 (UI/UX Lead, 28 Dec 2026). Holds `entries: entriesDoor(x.entriesName)` in `eventRows`.
  it("says where the entry dates and the places are set, with the room's own name as the way there", () => {
    const door = rows().entries;
    expect(`${door.before}${door.name}${door.after}`).toBe("Entry dates and places are set on Entries.");
    expect(door).toMatchObject({ name: "Entries", href: "/registration" });
    expect(rows({ entriesName: "Players" }).entries.name, "the name is the menu's, told").toBe("Players");
  });

  it("a job on this screen opens its line: the date first, then the course, then the tees", () => {
    expect(eventDock(next(), { ...about, dated: false, courseOwed: true }).press).toEqual({ label: "Set the date", row: "date" });
    expect(eventDock(next(), { ...about, courseOwed: true }).press, "the tees of no course were offered").toEqual({ label: "Choose the course", row: "course" });
    expect(eventDock(next(), about)).toEqual({ line: { lead: "Next:", says: "choose the tees." }, press: { label: "Choose the tees", row: "tees" } });
    expect(eventDock(next(), { ...about, teesPress: { word: "Add tees", href: "/courses" } }).press).toEqual({ label: "Add tees", href: "/courses" });
    expect(eventDock(next(), { ...about, teesElsewhere: { says: "Choose them on Rounds & formats", href: "/stages" } }).press).toEqual({ label: "Choose them on Rounds & formats", href: "/stages" });
    expect(eventDock(next(), { ...about, isAdmin: false }).press, "a press the server would refuse").toBeNull();
  });

  it("a job somewhere else is a link there, and publishing is on Home", () => {
    const go = next({ job: { text: "add your players.", action: "Go to Entries", enabled: true, door: { kind: "go", href: "/registration" }, wayOut: null } });
    expect(eventDock(go, about).press).toEqual({ label: "Go to Entries", href: "/registration" });
    const launch = next({ job: { text: "publish to players.", action: "Publish", enabled: true, door: { kind: "press", act: "publish" }, wayOut: null } });
    // Ready: the line is where the event stands (no "Next:"), and the press says what it goes to Home for.
    const ready = eventDock(launch, about);
    expect(ready.press).toEqual({ label: "Go to Home to publish", href: "/dashboard" });
    expect(ready.line).toEqual({ says: "publish to players." });
    expect(ready.line).not.toHaveProperty("lead");
    const jobOf = (act: "final" | "reopen") => next({ job: { text: "x.", action: "Go", enabled: true, door: { kind: "press", act }, wayOut: null } });
    expect(eventDock(jobOf("final"), about).press).toEqual({ label: "Go to Home to make results final", href: "/dashboard" });
    expect(eventDock(jobOf("reopen"), about).press).toEqual({ label: "Go to Home to reopen it", href: "/dashboard" });
    // CONTROL: an assistant is not offered the press, and still gets the plain way to Home with the "Next:" line.
    expect(eventDock(launch, { ...about, isAdmin: false })).toEqual({ line: { lead: "Next:", says: "publish to players." }, press: { label: "Go to Home", href: "/dashboard" } });
  });

  it("a job in a room this person may not open is said, and never offered; nor is a way out to one", () => {
    const go = next({ job: { text: "choose the tees.", action: "Open Event details", enabled: true, door: { kind: "go", href: "/event?open=tees" }, wayOut: null } });
    expect(dockFor(go, { isAdmin: false, shut: ["/event"] })).toEqual({ line: { lead: "Next:", says: "choose the tees." }, press: null });
    const refused = next({ job: { text: "publish to players.", action: "Publish", enabled: false, door: { kind: "press", act: "publish" }, wayOut: { says: "Go to Event details", href: "/event" } } });
    expect(dockFor(refused, { isAdmin: false, shut: ["/event"] }).press).toBeNull();
    // CONTROL: the same two for somebody the room lets in, and a room this person may open.
    expect(dockFor(go, { isAdmin: true, shut: [] }).press).toEqual({ label: "Open Event details", href: "/event?open=tees" });
    expect(dockFor(refused, { isAdmin: true, shut: [] }).press).toEqual({ label: "Go to Event details", href: "/event" });
    const entries = next({ job: { text: "add your players.", action: "Go to Entries", enabled: true, door: { kind: "go", href: "/registration" }, wayOut: null } });
    expect(dockFor(entries, { isAdmin: false, shut: ["/event"] }).press).toEqual({ label: "Go to Entries", href: "/registration" });
  });

  it("only waiting for a day: the line, its clock, and no button", () => {
    expect(eventDock(next({ job: { text: "Play starts on Dec 19.", action: null } }), about)).toEqual({ line: { says: "Play starts on Dec 19.", waiting: true }, press: null });
    expect(eventDock(next({ phase: "complete", job: { text: "The event is complete.", action: null } }), about).line?.waiting).toBe(false);
  });
});

describe("which line another screen asked for", () => {
  it("reads ?open=, and the places older links name", () => {
    expect(rowAskedFor("tees")).toBe("tees");
    expect(rowAskedFor("#default-tee")).toBe("tees");
    expect(rowAskedFor("#courses")).toBe("course");
    expect(rowAskedFor("courses")).toBe("courses");
    for (const none of [null, undefined, "", "#", "toString", "#tees"]) expect(rowAskedFor(none), String(none)).toBeNull();
  });

  it("every line has a Save that names what it keeps, and words for when it is kept", () => {
    for (const id of [...CORE_ROWS, ...MORE_ROWS]) {
      expect(SAVE_WORDS[id], id).toMatch(/^Save [a-z-]+$/);
      expect(SAVED_WORDS[id], id).toMatch(/ saved for this event\.$/);
    }
  });
});
