import { describe, it, expect } from "vitest";
import {
  WHERE_STORED_AT_CREATE,
  WHERE_WORDS,
  createAnswersRefusal,
  createButtonWord,
  createCourse,
  daysQuestion,
  runningFor,
  setupAnswersFor,
  startingName,
  whereFacts,
  type CreateAnswers,
} from "@/lib/domain/create-answers";
import { countQuestion } from "@/lib/domain/setup-questions";
import type { Where } from "@/lib/domain/event-where";
import { whereOf } from "@/lib/domain/event-where";
import { draftFromAnswers } from "@/lib/domain/setup-questions";
import { readSource } from "./source";

/** Every answer `whereOf` can read back: the whole union, so a new one cannot be forgotten here. */
const EVERY_WHERE: readonly Where[] = ["one", "several", "open", "unset"];

/** Worked by hand from a Wednesday, 2 Dec 2026: the next Saturday is the 5th. */
const TODAY = "2026-12-02";
const HOME = createCourse({ id: "c1", name: "Larchmere Links", standingTeeId: null, tees: [] });
const mk = (over: Partial<CreateAnswers> = {}): CreateAnswers => ({
  kind: "tournament",
  firstDay: "2026-12-05",
  days: 1,
  where: "one",
  name: "A name",
  ...over,
});

describe("the button says what it makes, in the club's word", () => {
  it("names the kind in its country's word", () => {
    expect(createButtonWord("tournament", "us")).toBe("Create tournament");
    // The US word for it is the table's: "charity outing" (a UK club is offered "charity day").
    expect(createButtonWord("charity", "us")).toBe("Create charity outing");
    expect(createButtonWord("charity", "uk")).toBe("Create charity day");
    expect(createButtonWord("league", "us")).toBe("Create league");
  });

  it("the kind's word is the table's (`playKindsFor`), never a list of this file's own", () => {
    expect(readSource("src/lib/domain", "create-answers.ts")).toContain("playKindsFor(");
  });
});

describe("the three questions become the questionnaire's answers", () => {
  it("a league is weekly, more than one day is days, anything else is a day", () => {
    expect(runningFor("league", 10)).toBe("league");
    expect(runningFor("championship", 2)).toBe("days");
    expect(runningFor("championship", 1)).toBe("day");
  });

  it("the count's bounds are the questionnaire's: 2 or 3 days, a league's weeks", () => {
    expect(daysQuestion("outing")).toMatchObject({ unit: "days", min: 2, max: countQuestion("days")!.max });
    // The bounds ARE countQuestion's, not a copy: a league's lowest is 2.
    expect(daysQuestion("league")).toMatchObject({ min: countQuestion("league")!.min, max: countQuestion("league")!.max });
    expect(daysQuestion("league")).toMatchObject({ unit: "weeks", min: 2, max: 26 });
  });

  it("a two-day event is made of two rounds, a day apart, from the day given", () => {
    const a = setupAnswersFor(mk({ kind: "championship", days: 2 }), "us", TODAY);
    expect(a).toMatchObject({ running: "days", firstDay: "2026-12-05", count: 2 });
  });

  it("the name starts as a suggestion and a kind's word, never blank", () => {
    expect(startingName(mk({ kind: "tournament" }), "us", "stroke")).toBe("Saturday Stroke Play");
    // "Medal" is the British word for the day.
    expect(startingName(mk({ kind: "tournament" }), "uk", "stroke")).toBe("Saturday Medal");
    expect(startingName(mk({ kind: "tournament" }), "au", "stroke")).toBe("Saturday Stroke");
    expect(startingName(mk({ kind: "tournament" }), "uk", "stableford")).toBe("Saturday Stableford");
    expect(startingName(mk({ kind: "charity" }), "us", "stroke")).toBe("Charity outing");
  });

  it("the suggested name carries the first day's own weekday, and falls back to Saturday with no day", () => {
    expect(startingName(mk({ firstDay: "2026-12-06" }), "us", "stroke")).toBe("Sunday Stroke Play");
    expect(startingName(mk({ firstDay: "2026-12-07" }), "us", "stroke")).toBe("Monday Stroke Play");
    expect(startingName(mk({ firstDay: "2026-12-09" }), "uk", "stableford")).toBe("Wednesday Stableford");
    expect(startingName(mk({ firstDay: "" }), "us", "stroke")).toBe("Saturday Stroke Play");
    // Two days carry no weekday, whatever day they start.
    expect(startingName(mk({ kind: "championship", days: 2, firstDay: "2026-12-06" }), "us", "stroke")).not.toContain("Sunday");
  });
});

describe("WHERE: the answers map to stored facts through whereOf, and only through it", () => {
  it.each(EVERY_WHERE.map((w) => [w]))("%s: what Create writes for it reads back as the same answer", (w) => {
    const f = whereFacts(w, HOME);
    expect(whereOf(f.event, f.venueCount)).toBe(w);
  });

  it("with no home course, one course reads as nothing yet, not as a course", () => {
    const f = whereFacts("one", null);
    expect(whereOf(f.event, f.venueCount)).toBe("unset");
  });

  it("CONTROL: it keeps no second reading of the course mode", () => {
    const src = readSource("src/lib/domain", "create-answers.ts");
    expect(src).not.toMatch(/courseModeOf\(|courseMode\s*===/);
  });

  it("offers exactly the answers the writer stores: all four, one list", () => {
    expect(WHERE_STORED_AT_CREATE).toEqual(["one", "several", "open", "unset"]);
    expect([...WHERE_STORED_AT_CREATE].sort()).toEqual([...EVERY_WHERE].sort());
    for (const w of EVERY_WHERE) expect(WHERE_WORDS[w], `${w} has no words`).toBeTruthy();
    // "Decide later" is Create's word alone: Event says "Required before launch".
    expect(WHERE_WORDS.unset).toBe("Decide later");
  });
});

describe("the draft the rows are read from", () => {
  it("a league's weeks are a week apart (the days are the draft's own, not a second reading)", () => {
    const weeks = setupAnswersFor(mk({ kind: "league", days: 4 }), "us", TODAY);
    expect(weeks.running).toBe("league");
    // Week four is 21 days after week one: 5 Dec + 21 = 26 Dec, worked by hand.
    expect(draftFromAnswers(weeks).rounds.map((r) => r.playedOn)).toEqual(["2026-12-05", "2026-12-12", "2026-12-19", "2026-12-26"]);
  });

  it("a knockout has one first day and its rounds are played by the days set on the draw", () => {
    const a = setupAnswersFor(mk({ shape: "knockout" }), "us", TODAY);
    expect(a.running).toBe("knockout");
    expect(draftFromAnswers(a).shape).toBe("knockout");
  });
});

describe("createAnswersRefusal: the payload is checked at the boundary", () => {
  const ok = { kind: "tournament", firstDay: "2026-12-05", days: 1, where: "one" };

  it("accepts one good payload", () => {
    expect(createAnswersRefusal(ok)).toBeNull();
  });

  it.each([
    ["an unknown kind", { ...ok, kind: "wedding" }, /Say what you are running/],
    ["no kind", { ...ok, kind: undefined }, /Say what you are running/],
    ["a day that is not a date", { ...ok, firstDay: "next saturday" }, /Choose the first day/],
    ["the 31st of February", { ...ok, firstDay: "2027-02-31" }, /Choose the first day/],
    ["a day with the time on it", { ...ok, firstDay: "2026-12-05T10:00" }, /Choose the first day/],
    ["a Where outside whereOf's answers", { ...ok, where: "somewhere" }, /Say where it is played, or choose Decide later\.$/],
    ["no Where", { ...ok, where: undefined }, /Say where/],
    ["zero days", { ...ok, days: 0 }, /Between 1 and 3/],
    ["four days", { ...ok, days: 4 }, /Between 1 and 3/],
    ["half a day", { ...ok, days: 1.5 }, /Between 1 and 3/],
    ["days as text", { ...ok, days: "2" }, /Between 1 and 3/],
  ])("refuses %s, in words", (_n, input, said) => {
    expect(createAnswersRefusal(input)).toMatch(said);
  });

  it("a league's count is weeks, and its bound is the questionnaire's", () => {
    expect(createAnswersRefusal({ ...ok, kind: "league", days: 10 })).toBeNull();
    expect(createAnswersRefusal({ ...ok, kind: "league", days: 27 })).toMatch(/How many weeks\? Between 2 and 26/);
    // A one-week league is not one: it used to be accepted and quietly made ten weeks (`reconcile`).
    expect(createAnswersRefusal({ ...ok, kind: "league", days: 1 })).toMatch(/How many weeks\? Between 2 and 26/);
  });

  it("two or more courses needs two or more of the club's, each named once", () => {
    const several = { ...ok, where: "several" };
    expect(createAnswersRefusal({ ...several, courseIds: ["a", "b"] })).toBeNull();
    for (const courseIds of [undefined, [], ["a"], ["a", "a"], ["a", 2], "a,b", Array.from({ length: 11 }, (_, i) => `c${i}`)]) {
      expect(createAnswersRefusal({ ...several, courseIds }), JSON.stringify(courseIds)).toBe("Choose two or more of the club's courses.");
    }
    // The other answers ask for no courses.
    for (const where of ["one", "open", "unset"]) expect(createAnswersRefusal({ ...ok, where })).toBeNull();
  });

  it("a payload that is not an object is refused rather than thrown on", () => {
    expect(createAnswersRefusal(null as never)).toMatch(/Say what you are running/);
  });
});
