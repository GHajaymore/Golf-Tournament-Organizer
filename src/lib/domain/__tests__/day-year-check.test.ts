import { describe, it, expect } from "vitest";
import { YEAR_CHECK_AFTER_DAYS, YEAR_CHECK_WORDS, yearCheck } from "../day-year-check";
import { addDays } from "../round-dates";
import { readSource } from "../../__tests__/source";

/** S9: a day more than 60 days gone asks "Is that the year you meant?" and never refuses. The club's day is passed in. */
const today = "2026-12-12";

describe("is that the year you meant", () => {
  it("asks for a day more than 60 days in the past", () => {
    expect(yearCheck({ today, day: addDays(today, -(YEAR_CHECK_AFTER_DAYS + 1)), kept: "" })).toBe(YEAR_CHECK_WORDS);
    expect(yearCheck({ today, day: "2025-12-20", kept: "" })).toBe("Is that the year you meant?");
  });

  it("CONTROL: exactly 60 days ago, today and the future are not asked about", () => {
    expect(yearCheck({ today, day: addDays(today, -YEAR_CHECK_AFTER_DAYS), kept: "" })).toBe("");
    expect(yearCheck({ today, day: today, kept: "" })).toBe("");
    expect(yearCheck({ today, day: "2027-03-01", kept: "" })).toBe("");
  });

  it("an old day the event already holds is not asked about again; one the person picked is", () => {
    expect(yearCheck({ today, day: "2025-12-20", kept: "2025-12-20" })).toBe("");
    expect(yearCheck({ today, day: "2025-12-20", kept: "2026-12-20" })).toBe(YEAR_CHECK_WORDS);
  });

  it("an empty or half-typed box says nothing, and it is the club's day that is read, never a clock", () => {
    expect(yearCheck({ today, day: "", kept: "" })).toBe("");
    expect(yearCheck({ today, day: "2025-1", kept: "" })).toBe("");
    expect(yearCheck({ today: "", day: "2025-12-20", kept: "" })).toBe("");
    expect(readSource("src/lib/domain/day-year-check.ts")).not.toMatch(/new Date\(/);
  });

  it("is only a question: the dates' Save and the form do not read it", () => {
    expect(readSource("src/lib/services/event-days.ts")).not.toMatch(/yearCheck|YEAR_CHECK/);
    const when = readSource("src/components/event/EventWhen.tsx");
    expect(when).toMatch(/yearCheck\(\{ today, day: startOn, kept: kept\.start \}\)/);
    expect(when).toMatch(/yearCheck\(\{ today, day: endOn, kept: kept\.end \}\)/);
  });
});
