import { describe, expect, it } from "vitest";
import { lateGroup } from "../late-group";
import type { TeeSheet } from "../tee-sheet";

/**
 * A LATE ENTRY WITH EVERY GROUP FULL (the Golf lead, 1 Jan 2027): one group after the last, at the sheet's own interval; a shotgun's
 * goes on a start with nobody on it, at the shotgun's time. Every time here is added up on paper, never by the app's own clock helpers.
 */
const sheet = (startType: string, starts: [string, number][]): TeeSheet => ({
  savedAt: "",
  startType,
  groups: starts.map(([time, startHole], i) => ({ name: `Group ${i + 1}`, startHole, time, playerIds: [`p${i}`] })),
  byHand: [],
});
const at = (s: TeeSheet, typed = "", holes = 18) => {
  const r = lateGroup(s, holes, typed);
  return r.ok ? `${r.group.name} · ${r.group.time} · hole ${r.group.startHole} · ${r.group.playerIds.length}` : r.says;
};

describe("one group after the last", () => {
  it("8:00, 8:10, 8:20 at ten minutes: 8:30", () => {
    expect(at(sheet("tee", [["8:00 AM", 1], ["8:10 AM", 1], ["8:20 AM", 1]]))).toBe("Group 4 · 8:30 AM · hole 1 · 0");
  });
  it("12:45 and 12:54 at nine minutes: 1:03, past the hour", () => {
    expect(at(sheet("tee", [["12:45 PM", 1], ["12:54 PM", 1]]))).toBe("Group 3 · 1:03 PM · hole 1 · 0");
  });
  it("a sheet of one group has no interval of its own: ten minutes, and a sheet on the 24-hour clock stays on it", () => {
    expect(at(sheet("tee", [["13:55", 1]]))).toBe("Group 2 · 14:05 · hole 1 · 0");
  });
  it("off two tees: the tee that is free first, so the 10th at 8:10, and with both at 8:10 the 1st at 8:20", () => {
    expect(at(sheet("split", [["8:00 AM", 1], ["8:00 AM", 10], ["8:10 AM", 1]]))).toBe("Group 4 · 8:10 AM · hole 10 · 0");
    expect(at(sheet("split", [["8:00 AM", 1], ["8:00 AM", 10], ["8:10 AM", 1], ["8:10 AM", 10]]))).toBe("Group 5 · 8:20 AM · hole 1 · 0");
  });
  it("the time the desk typed is taken where it is after the last group, and no other", () => {
    const s = sheet("tee", [["8:00 AM", 1], ["8:10 AM", 1]]);
    expect(at(s, "09:25")).toBe("Group 3 · 9:25 AM · hole 1 · 0");
    for (const early of ["08:10", "07:30"]) expect(at(s, early)).toBe("Choose a time after 8:10 AM, when the last group goes off.");
  });
  it("never into the next day, and never from a sheet whose times cannot be read", () => {
    expect(at(sheet("tee", [["11:45 PM", 1], ["11:55 PM", 1]]))).toBe("Choose a time after 11:55 PM, when the last group goes off.");
    expect(at(sheet("tee", [["", 1]]))).toBe("This sheet has no times to follow. Re-draw it to make room.");
  });
  it("a sheet of three with a Group 4 on it: the new one is Group 5, never a second Group 4", () => {
    const s = sheet("tee", [["8:00 AM", 1], ["8:10 AM", 1], ["8:20 AM", 1]]);
    s.groups[2].name = "Group 4";
    expect(at(s)).toBe("Group 5 · 8:30 AM · hole 1 · 0");
  });
});

describe("a shotgun", () => {
  it("the first hole with nobody starting on it, at the shotgun's own time, whatever was typed", () => {
    const s = sheet("shotgun", [["9:00 AM", 1], ["9:00 AM", 2], ["9:00 AM", 4]]);
    expect(at(s)).toBe("Group 4 · 9:00 AM · hole 3 · 0");
    expect(at(s, "10:00")).toBe("Group 4 · 9:00 AM · hole 3 · 0");
  });
  it("every hole taken: refused, on nine holes at nine groups; on eighteen the same nine leave the 10th", () => {
    const s = sheet("shotgun", Array.from({ length: 9 }, (_, i): [string, number] => ["9:00 AM", i + 1]));
    expect(at(s, "", 9)).toBe("Every hole has a group starting on it. Re-draw the sheet to make room.");
    expect(at(s, "", 18)).toBe("Group 10 · 9:00 AM · hole 10 · 0");
  });
});
