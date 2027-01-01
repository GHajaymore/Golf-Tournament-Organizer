import { describe, expect, it } from "vitest";
import { createCourse, type CreateAnswers } from "@/lib/domain/create-answers";
import { formatWeekday } from "@/lib/domain/locale";
import {
  CHOOSE_TEES,
  WHAT_OPTIONS,
  createDaysRefusal,
  createNeeds,
  createRows,
  limitFace,
  longOptions,
  madeRoundWords,
  whatAnswers,
  type RowsContext,
} from "@/lib/domain/create-rows";

/**
 * THE CREATE'S ROWS (RD-06): what each of the four lines says, where the answer came from, and what stands between the person and
 * a made event. The dates are worked by hand: 2 Dec 2026 is a Wednesday, so the next Saturday is the 5th.
 */
const tee = (id: string, name: string, gender: string, courseRating: number, slopeRating: number) => ({ id, courseId: "c1", name, gender, courseRating, slopeRating });
const TEES = [tee("blue", "Blue", "men", 73.5, 135), tee("white", "White", "any", 71, 128), tee("red", "Red", "women", 70.1, 121)];
const home = (standingTeeId: string | null = "white") => createCourse({ id: "c1", name: "Larchmere Links", standingTeeId, tees: TEES });
const ctx = (at: ReturnType<typeof home> | null = home()): RowsContext => ({
  register: "us",
  today: "2026-12-02",
  locale: "en-US",
  home: at,
  courses: at ? [{ id: at.id, name: at.name }] : [],
});
const mk = (over: Partial<CreateAnswers> = {}): CreateAnswers => ({ kind: "tournament", firstDay: "2026-12-05", days: 1, where: "one", name: "A name", ...over });

describe("what each choice stands for", () => {
  it("offers the standard first, marked, and four choices in all", () => {
    expect(WHAT_OPTIONS.map((o) => o.value)).toEqual(["one", "more", "knockout", "league"]);
    expect(WHAT_OPTIONS.filter((o) => o.standard).map((o) => o.value)).toEqual(["one"]);
  });

  it("makes a tournament of one day, of several, a knockout, or a league of weeks", () => {
    expect(whatAnswers("one", 5)).toEqual({ kind: "tournament", days: 1 });
    expect(whatAnswers("more", 2)).toMatchObject({ kind: "tournament", days: 2 });
    expect(whatAnswers("knockout", 3)).toEqual({ kind: "tournament", days: 1, shape: "knockout" });
    expect(whatAnswers("league", 8)).toMatchObject({ kind: "league", days: 8 });
  });

  it("holds the days inside what the questionnaire allows, never past it", () => {
    expect(whatAnswers("more", 99).days).toBeLessThan(99);
    expect(whatAnswers("more", 0).days).toBeGreaterThanOrEqual(1);
  });
});

describe("the four lines and their sources", () => {
  const rows = createRows(mk(), ctx(), false);

  it("What is the standard one-day event, said to be so", () => {
    expect(rows.what.answer).toBe("One round of stroke play");
    expect(rows.what.dflt?.source).toBe("the standard one-day event");
    expect(rows.what.value).toBe(rows.what.dflt?.value);
  });

  // 4b (UI/UX Lead, 28 Dec 2026): the walk no longer visits Rounds & formats to read the round, so the card says it before the press.
  // Holds `let detail = n === 1 ? madeRoundWords(draft.rounds[0]) : ""` in `whatFace`: without it the detail is "".
  it("What says the one round as it will be made: its format, its length and that it is net", () => {
    expect(rows.what.detail).toBe("Stroke play, 18 holes. Net");
    expect(madeRoundWords({ format: "Stableford", holes: 9, scoringBasis: "gross" })).toBe("Stableford, 9 holes. Gross");
    expect(createRows(mk({ days: 3 }), ctx(), false).what.detail, "three rounds say their own shape").toBe("One round a day");
    expect(createRows(mk({ shape: "knockout" }), ctx(), false).what.detail, "a knockout says its draw").not.toContain("18 holes");
  });

  it("When is the next Saturday, with the day entries close", () => {
    expect(rows.when.value).toBe("2026-12-05");
    expect(rows.when.dflt).toMatchObject({ value: "2026-12-05", source: "the next Saturday" });
    expect(rows.when.detail).toMatch(/^Entries close /);
  });

  // Both worked from a calendar. Any day is a usual day for golf: it is no change from a standard, and has none to go back to.
  it.each([
    ["2026-12-12", "Saturday. Entries close "],
    ["2026-12-07", "Monday. Entries close "],
  ])("another day (%s) says its weekday and claims no standard", (firstDay, starts) => {
    const other = createRows(mk({ firstDay }), ctx(), false).when;
    expect(other.dflt).toBeNull();
    expect(other.standardSays).toBe("");
    expect(other.detail.startsWith(starts), other.detail).toBe(true);
  });

  it("the weekday is in the club's own language, and what is not a day has none", () => {
    expect([formatWeekday("2026-12-07", "en-GB"), formatWeekday("2026-12-07", "de-DE")]).toEqual(["Monday", "Montag"]);
    expect(formatWeekday("not a day", "en-US")).toBe("");
  });

  it("Where is the home course, or to be decided when the club has none", () => {
    expect(rows.where).toMatchObject({ answer: "Larchmere Links", dflt: { value: "one", source: "your home course" } });
    const none = createRows(mk({ where: "unset" }), ctx(null), false).where;
    expect(none.dflt?.value).toBe("unset");
    expect(none.answer).toMatch(/Decide later|to be/i);
  });

  it("Tees are the club's standing set, said to be its standard", () => {
    expect(rows.tees).toMatchObject({ mode: "set", chosenId: "white", standardId: "white" });
    expect(rows.tees.answer).toBe("White for men, Red for women");
    expect(rows.tees.dflt).toEqual({ value: "white", source: "your standard for this course" });
    expect(rows.tees.press).toBeNull();
  });

  it("a set changed for this event names the standard it left, not the app's", () => {
    const blue = createRows(mk({ teeId: "blue" }), ctx(), false).tees;
    expect(blue.answer).toBe("Blue for men, Red for women");
    expect(blue.standardSays).toBe("Your standard is White");
  });

  it("Tees are asked when the club never said, with nothing chosen for them", () => {
    const asked = createRows(mk(), ctx(home(null)), false).tees;
    expect(asked).toMatchObject({ mode: "asks", chosenId: "", question: "Which tees do your men play from?" });
    expect(asked.choices.map((c) => c.id)).toContain("white");
  });

  it("Decide later answers the question with a said answer, not a set", () => {
    const later = createRows(mk(), ctx(home(null)), true).tees;
    expect(later).toMatchObject({ mode: "asks", answer: "Decide later", chosenId: "" });
  });

  it("with no course there are no tees to ask: the row says when they will be chosen", () => {
    const none = createRows(mk({ where: "unset" }), ctx(null), false).tees;
    expect(none.mode).toBe("none");
    expect(none.answer).toBe("Chosen once there is a course");
    expect(none.press).toEqual({ word: "Add course", href: "/courses" });
    // CONTROL: with a home course, put off, there is nothing to add.
    expect(createRows(mk({ where: "unset" }), ctx(), false).tees.press).toBeNull();
  });

  it("a course with no usable set is 'Not chosen yet', with the reason under it", () => {
    const bare = createCourse({ id: "c1", name: "Larchmere Links", standingTeeId: null, tees: [tee("g", "Green", "any", 0, 0)] });
    const row = createRows(mk(), ctx(bare), false).tees;
    expect(row).toMatchObject({ mode: "nocard", answer: "Not chosen yet" });
    expect(row.detail).not.toBe("");
    expect(row.press).toEqual({ word: "Add tees", href: "/courses" });
  });

  it("a knockout says how its draw is made", () => {
    const k = createRows(mk({ shape: "knockout" }), ctx(), false).what;
    expect(k.answer).toMatch(/^A knockout/);
    expect(k.detail).not.toBe("");
  });
});

describe("what stands between the person and a made event", () => {
  const ok = { name: "A name", firstDay: "2026-12-05", where: "one" as const, chosenCourses: 0, teesAsked: false, clubNameOwed: false, noun: "club" };

  it("is nothing when everything is answered", () => {
    expect(createNeeds(ok)).toBeNull();
  });

  it.each([
    ["no name", { name: "  " }, "name"],
    ["no first day", { firstDay: "" }, "when"],
    ["one course ticked of several", { where: "several" as const, chosenCourses: 1 }, "where"],
    ["tees asked", { teesAsked: true }, "tees"],
    ["the club's name owed", { clubNameOwed: true }, "club"],
  ])("%s opens its own line", (_n, over, row) => {
    expect(createNeeds({ ...ok, ...over })?.row).toBe(row);
  });

  it("the tees say 'Choose the tees, or Decide later.'", () => {
    expect(createNeeds({ ...ok, teesAsked: true })?.says).toBe(CHOOSE_TEES);
  });

  it("takes the lines in the order the card reads: the name before the tees", () => {
    expect(createNeeds({ ...ok, name: "", teesAsked: true })?.row).toBe("name");
  });
});

describe("the plan's limit", () => {
  const limit = { planName: "Free", max: 1, long: true, running: { id: "e1", name: "Zz Spring Medal", state: "Not published yet" } };

  it("says one event at a time, what is running, the way to it, and what does not count", () => {
    const face = limitFace(limit);
    expect(face).toMatchObject({ kicker: "Free plan", title: "One event at a time", button: "Go to Zz Spring Medal" });
    // Ruling 6 (14 Dec 2026), word for word: the create stays open under the card for those two alone.
    expect(face.below).toBe("A knockout or a league does not count. Start one below.");
    expect(face.running).toMatchObject({ answer: "Zz Spring Medal", detail: "Not published yet" });
    expect(face.plans.href).toBe("/organization#plan");
  });

  it("names no event that could be started to a club that may run none over weeks (ruling 13)", () => {
    const face = limitFace({ ...limit, long: false });
    expect(face.below).toBeNull();
    expect(JSON.stringify(face)).not.toMatch(/knockout|league|not count/i);
    expect(face).toMatchObject({ title: "One event at a time", button: "Go to Zz Spring Medal" });
  });

  it("counts the events when the plan runs more than one", () => {
    expect(limitFace({ ...limit, max: 3 }).title).toBe("3 events at a time");
  });

  it("leaves a knockout and a league to start, and no other choice, whatever was chosen before", () => {
    for (const was of WHAT_OPTIONS) {
      const left = longOptions(mk(whatAnswers(was.value, 3)), ctx());
      expect(left.map((o) => o.value), was.says).toEqual(["knockout", "league"]);
    }
    // CONTROL: the list it is taken from has the two that count as well.
    expect(WHAT_OPTIONS.map((o) => o.value)).toEqual(["one", "more", "knockout", "league"]);
  });
});

describe("a season on a plan that runs none (ruling 13)", () => {
  const par = { plan: "free", termsApply: true };
  const league = (weeks: number) => mk(whatAnswers("league", weeks));

  it("is refused once its weeks run past seven days, in the ruling's words", () => {
    // Saturdays 5, 12 and 19 December: two weeks are seven days apart, three are fourteen.
    expect(createDaysRefusal(league(3), ctx(), par)).toBe("On the Par plan a tournament's rounds fall within 7 days. A season needs a paid plan.");
    expect(createDaysRefusal(league(2), ctx(), par)).toBeNull();
  });

  it("CONTROL: a paid club and one the terms do not hold run their ten weeks, and Par its days and its knockout", () => {
    expect(createDaysRefusal(league(10), ctx(), { plan: "club", termsApply: true })).toBeNull();
    expect(createDaysRefusal(league(10), ctx(), { plan: "free", termsApply: false })).toBeNull();
    for (const choice of ["one", "more", "knockout"] as const) expect(createDaysRefusal(mk(whatAnswers(choice, 3)), ctx(), par), choice).toBeNull();
  });
});
