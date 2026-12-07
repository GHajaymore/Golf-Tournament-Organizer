import { describe, it, expect } from "vitest";
import { readSource } from "./source";
import { drawnInto, ownWithdrawalOpen, registrationStatus, type RegistrationInput } from "../registration";

/**
 * A MEMBER MAY TAKE THEIR OWN NAME OFF UNTIL ENTRIES CLOSE — Ajay, 2026-09-26.
 *
 * Enumerated over EVERY registration state rather than two or three, because
 * the rule is "the same door that let them in", and a state added later must
 * be decided rather than fall through. `now` is fixed so the dates below mean
 * the same thing on any day this runs.
 */
const NOW = new Date("2026-06-15T12:00:00Z");
const base: RegistrationInput & { registrationOpen: boolean; drawn: boolean } = {
  drawn: false,
  registrationOpen: true,
  eventStatus: "draft",
  deadline: "",
  opens: "",
  capacity: 0,
  confirmedCount: 0,
  override: null,
  now: NOW,
};

const cases: [string, Partial<typeof base>, boolean][] = [
  ["open", {}, true],
  ["full (entries go to the waiting list)", { capacity: 4, confirmedCount: 4 }, true],
  ["not open yet (somebody entered early can still pull out)", { opens: "2026-07-01" }, true],
  ["kept open past the deadline by the organizer", { deadline: "2026-06-01", override: false }, true],
  ["past the deadline", { deadline: "2026-06-01" }, false],
  ["closed by the organizer", { override: true }, false],
  ["finished", { eventStatus: "completed" }, false],
];

describe("withdrawing yourself follows the entry door", () => {
  it.each(cases)("%s", (_label, over, expected) => {
    expect(ownWithdrawalOpen({ ...base, ...over })).toBe(expected);
  });

  it("covers every state registrationStatus can return (so a new one is decided, not guessed)", () => {
    const seen = new Set(cases.map(([, over]) => registrationStatus({ ...base, ...over }).state));
    expect([...seen].sort()).toEqual(
      ["closed-deadline", "closed-finished", "closed-manual", "full", "not-open-yet", "open", "open-extended"].sort(),
    );
  });

  it("is shut when the club does not take entries from members at all (the control)", () => {
    // Otherwise "open" above could pass on a rule that ignores the switch.
    expect(ownWithdrawalOpen({ ...base, registrationOpen: false })).toBe(false);
  });
});

/**
 * P26: IN THE DRAW, THE COMMITTEE'S. The member's button and their press ask this one predicate, widened
 * with `drawn`, so deadline open × drawn × launched × day-of is enumerated here, not guessed.
 */
describe("a member in the draw asks the organizer (P26)", () => {
  const sheet = (ids: string[]) => JSON.stringify({ savedAt: "", startType: "tee", groups: [{ name: "G1", startHole: 1, time: "09:00", playerIds: ids }] });
  const stage = (over: Partial<{ teeSheet: string | null; teeSheetPublished: boolean; closedAt: Date | null }> = {}) => ({
    teeSheet: sheet(["me"]),
    teeSheetPublished: true,
    closedAt: null,
    ...over,
  });

  // deadline open (entries open) × drawn × launched (status) × day-of (round open, so published sheet)
  const grid: [string, Partial<typeof base>, boolean][] = [
    ["open, not drawn, draft", { drawn: false, eventStatus: "draft" }, true],
    ["open, not drawn, launched (kept as withdrawn, not refused)", { drawn: false, eventStatus: "live" }, true],
    ["open, drawn, draft", { drawn: true, eventStatus: "draft" }, false],
    ["open, drawn, launched", { drawn: true, eventStatus: "live" }, false],
    ["open, drawn, launched, day of play", { drawn: true, eventStatus: "live", deadline: "2026-06-15" }, false],
    ["past the deadline, not drawn", { drawn: false, deadline: "2026-06-01" }, false],
    ["past the deadline, drawn", { drawn: true, deadline: "2026-06-01" }, false],
  ];
  it.each(grid)("%s", (_label, over, expected) => {
    expect(ownWithdrawalOpen({ ...base, ...over })).toBe(expected);
  });

  it("drawnInto: a published sheet of an unplayed round holding the member", () => {
    expect(drawnInto([stage()], ["me"])).toBe(true);
  });
  it.each([
    ["a draft sheet", stage({ teeSheetPublished: false }), ["me"]],
    ["a closed round", stage({ closedAt: new Date("2026-06-01T00:00:00Z") }), ["me"]],
    ["a sheet without them", stage({ teeSheet: sheet(["someone-else"]) }), ["me"]],
    ["no sheet at all", stage({ teeSheet: null }), ["me"]],
    ["a sheet that is not one", stage({ teeSheet: "not json" }), ["me"]],
    ["no entry of theirs", stage(), []],
  ])("drawnInto: not %s", (_label, st, ids) => {
    expect(drawnInto([st], ids)).toBe(false);
  });
});

describe("the button and the press ask the same drawn answer (P26)", () => {
  it("the Events card widens ownWithdrawalOpen with drawnInto, never a literal", () => {
    const src = readSource("src", "lib", "services", "club-events.ts");
    expect(src).toMatch(/drawn:\s*drawnInto\(/);
    expect(readSource("src", "app", "actions", "enter.ts")).toMatch(/drawn\s*=\s*drawnInto\(/);
  });
});
