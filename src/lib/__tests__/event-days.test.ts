import { describe, it, expect } from "vitest";
import { followFirstDay, eventDaysRefusal, dayYearRefusal } from "@/lib/domain/event-days";
import { formatDayRange } from "@/lib/domain/locale";

/** Types a first day a keystroke at a time, the way a date input reports it, and returns the last day. */
function typeFirstDay(values: string[], startEnd = ""): { start: string; end: string } {
  let start = "";
  let end = startEnd;
  for (const v of values) {
    end = followFirstDay(start, end, v);
    start = v;
  }
  return { start, end };
}

describe("the last day while the first day is typed", () => {
  it("ends at the full year, never year 2", () => {
    const r = typeFirstDay(["0002-12-05", "0020-12-05", "0202-12-05", "2026-12-05"]);
    expect(r).toEqual({ start: "2026-12-05", end: "2026-12-05" });
    expect(formatDayRange(r.start, r.end)).toContain("2026");
  });

  it("keeps a last day chosen by hand", () => {
    expect(followFirstDay("2026-12-05", "2026-12-07", "2026-12-04")).toBe("2026-12-07");
  });

  it("follows a last day that was never chosen, even when the first day moves earlier", () => {
    expect(followFirstDay("2026-12-05", "2026-12-05", "2026-12-03")).toBe("2026-12-03");
  });

  it("moves a last day that the new first day has passed", () => {
    expect(followFirstDay("2026-12-05", "2026-12-07", "2026-12-09")).toBe("2026-12-09");
  });

  it("leaves the last day alone when the first day is cleared", () => {
    expect(followFirstDay("2026-12-05", "2026-12-07", "")).toBe("2026-12-07");
  });
});

describe("what is refused, in words", () => {
  it("a year before 1900 or after 2100", () => {
    expect(eventDaysRefusal("0002-12-05", "")).toMatch(/year 2\b/);
    expect(eventDaysRefusal("2026-12-05", "2202-12-06")).toMatch(/last day/);
    expect(dayYearRefusal("2101-01-01")).toMatch(/2101/);
  });
  it("a last day before the first", () => {
    expect(eventDaysRefusal("2026-12-05", "2026-12-04")).toMatch(/before the first/);
  });
  it("CONTROL: ordinary days, one day, and empty are fine", () => {
    expect(eventDaysRefusal("2026-12-05", "2026-12-07")).toBeNull();
    expect(eventDaysRefusal("1900-01-01", "2100-12-31")).toBeNull();
    expect(eventDaysRefusal("2026-12-05", "2026-12-05")).toBeNull();
    expect(eventDaysRefusal("", "")).toBeNull();
  });
});
