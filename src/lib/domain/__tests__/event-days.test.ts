import { describe, it, expect } from "vitest";
import {
  DAY_NOT_READ,
  LAST_BEFORE_FIRST,
  LAUNCHED_NEEDS_A_DAY,
  daysFromStored,
  daysInWords,
  daysToKeep,
  pickFirst,
  pickLast,
  roundMovesInWords,
  roundsWithTheEvent,
  type DaysPicked,
} from "@/lib/domain/event-days";

/** The two boxes after a run of changes. */
const boxes = (d: DaysPicked) => [d.start, d.end];
const firsts = (from: DaysPicked, ...vs: string[]) => vs.reduce(pickFirst, from);

describe("the two boxes", () => {
  it("a first day picked wrong and put right, before anything is saved: the last day is the right one too", () => {
    expect(boxes(firsts(daysFromStored("", ""), "2026-12-15", "2026-12-20"))).toEqual(["2026-12-20", "2026-12-20"]);
    // Put right to an earlier one as well.
    expect(boxes(firsts(daysFromStored("", ""), "2026-12-20", "2026-12-15"))).toEqual(["2026-12-15", "2026-12-15"]);
  });

  it("typed on a keyboard: the years 0002, 0020 and 0202 on the way leave nothing behind", () => {
    const typed = ["0002-12-20", "0020-12-20", "0202-12-20", "2026-12-20"];
    expect(boxes(firsts(daysFromStored("", ""), ...typed))).toEqual(["2026-12-20", "2026-12-20"]);
    // Over a saved one-day event, and over a saved three-day one, which keeps its length.
    expect(boxes(firsts(daysFromStored("2026-12-12", "2026-12-12"), ...typed))).toEqual(["2026-12-20", "2026-12-20"]);
    expect(boxes(firsts(daysFromStored("2026-12-12", "2026-12-14"), ...typed))).toEqual(["2026-12-20", "2026-12-22"]);
  });

  it("an iPhone's wheel puts in today as it opens, then the day: the last day is the day", () => {
    expect(boxes(firsts(daysFromStored("", ""), "2026-12-12", "2026-12-28"))).toEqual(["2026-12-28", "2026-12-28"]);
  });

  it("a last day the person set stays, and is only pushed on when the first day passes it", () => {
    const set = pickLast(pickFirst(daysFromStored("", ""), "2026-12-12"), "2026-12-14");
    expect(boxes(set)).toEqual(["2026-12-12", "2026-12-14"]);
    expect(boxes(pickFirst(set, "2026-12-13"))).toEqual(["2026-12-13", "2026-12-14"]);
    expect(boxes(pickFirst(set, "2026-12-20"))).toEqual(["2026-12-20", "2026-12-22"]);
    // Pushed on by a wrong first day, then put right: the last day they set is back, not the pushed one.
    expect(boxes(firsts(set, "2026-12-20", "2026-12-13"))).toEqual(["2026-12-13", "2026-12-14"]);
    // Emptied, it follows again.
    expect(boxes(pickFirst(pickLast(set, ""), "2026-12-20"))).toEqual(["2026-12-20", "2026-12-20"]);
  });

  it("only a last day given: one day, until the first is said; a last day before the first is left for the save to refuse", () => {
    const only = firsts(pickLast(pickLast(daysFromStored("", ""), "2026-12-12"), "2026-12-14"));
    expect(boxes(only)).toEqual(["2026-12-14", "2026-12-14"]);
    expect(boxes(pickFirst(only, "2026-12-13"))).toEqual(["2026-12-13", "2026-12-14"]);
    expect(boxes(pickLast(daysFromStored("2026-12-21", "2026-12-21"), "2026-12-14"))).toEqual(["2026-12-21", "2026-12-14"]);
  });

  it("the first day emptied empties both, and a day typed next is measured from what was there", () => {
    const empty = pickFirst(daysFromStored("2026-12-12", "2026-12-14"), "");
    expect(boxes(empty)).toEqual(["", ""]);
    expect(boxes(pickFirst(empty, "2026-12-20"))).toEqual(["2026-12-20", "2026-12-22"]);
  });
});

describe("what is kept", () => {
  const keep = (startOn: unknown, endOn: unknown, launched = false, hadFirst = true) => daysToKeep({ startOn, endOn, launched, hadFirst });

  it("a blank last day is the first day; both blank is no day", () => {
    expect(keep("2026-12-20", "")).toEqual({ ok: true, startOn: "2026-12-20", endOn: "2026-12-20" });
    expect(keep("2026-12-20", "2026-12-22")).toEqual({ ok: true, startOn: "2026-12-20", endOn: "2026-12-22" });
    expect(keep("", "")).toEqual({ ok: true, startOn: "", endOn: "" });
  });

  it("a last day before the first, and a year nobody plays in, are refused in words, never put right in silence", () => {
    expect(keep("2026-12-20", "2026-12-14")).toEqual({ ok: false, error: LAST_BEFORE_FIRST });
    expect(keep("0002-12-20", "")).toEqual({ ok: false, error: DAY_NOT_READ });
    expect(keep("2026-12-20", "0002-12-20")).toEqual({ ok: false, error: DAY_NOT_READ });
    expect(keep("2026-02-30", "")).toEqual({ ok: false, error: DAY_NOT_READ });
  });

  it("a launched event keeps a first day; one that never had one is left alone; anything that is not words is nothing", () => {
    expect(keep("", "", true)).toEqual({ ok: false, error: LAUNCHED_NEEDS_A_DAY });
    expect(keep("", "", true, false).ok).toBe(true);
    expect(keep({ a: 1 }, 7)).toEqual({ ok: true, startOn: "", endOn: "" });
  });

  it("the sentence is the days', in the club's order; an old sentence with no days is left; a day taken away takes its words", () => {
    const had = { startOn: "2026-12-12", dates: "12 Dec 2026" };
    expect(daysInWords("2026-12-20", "2026-12-20", "en-GB", had)).toBe("20 Dec 2026");
    expect(daysInWords("2026-12-20", "", "en-US", had)).toBe("Dec 20, 2026");
    expect(daysInWords("2026-12-20", "2026-12-22", "en-GB", had)).toMatch(/^20\D+22 Dec 2026$/);
    expect(daysInWords("", "", "en-GB", had)).toBe("");
    expect(daysInWords("", "", "en-GB", { startOn: "", dates: "Spring meeting, first week" })).toBe("Spring meeting, first week");
    expect(daysInWords("0002-12-20", "0002-12-20", "en-GB", had), "a half typed year was put into words").toBe("");
  });
});

describe("the rounds move with the event", () => {
  const round = (n: number, playedOn: string, deadline = "") => ({ id: `r${n}`, label: `Round ${n}`, playedOn, deadline });
  const days = (startOn: string, endOn = startOn) => ({ startOn, endOn });
  const said = (...a: Parameters<typeof roundsWithTheEvent>) => roundMovesInWords(roundsWithTheEvent(...a), "en-GB");

  it("a one-day event moved a week on takes its round, and the day its results are due", () => {
    const plan = roundsWithTheEvent(days("2026-12-21"), days("2026-12-28"), [round(1, "2026-12-21", "2026-12-23")], true);
    expect(plan).toEqual({ moves: [{ id: "r1", label: "Round 1", from: "2026-12-21", to: "2026-12-28", deadline: "2026-12-30" }], left: [] });
    expect(roundMovesInWords(plan, "en-GB")).toBe("The round moved with the event: Round 1 is now on Mon 28 Dec.");
  });

  it("a two-day event moved keeps each round its place, across a month and a clock change", () => {
    const plan = roundsWithTheEvent(days("2026-03-28", "2026-03-29"), days("2026-04-04", "2026-04-05"), [round(1, "2026-03-28"), round(2, "2026-03-29")], true);
    expect(plan.moves.map((m) => m.to)).toEqual(["2026-04-04", "2026-04-05"]);
    expect(roundMovesInWords(plan, "en-GB")).toBe("The rounds moved with the event: Round 1 is now on Sat 4 Apr and Round 2 is now on Sun 5 Apr.");
  });

  it("a round played, or kept by the rounds rule, stays, and is named where it is now outside the event", () => {
    expect(said(days("2026-12-21"), days("2026-12-28"), [round(1, "2026-12-21")], false)).toBe(
      "Round 1 is still on Mon 21 Dec. Change its day on Rounds & formats.",
    );
  });

  it("a league's weeks, each on its own day past the event's, are never moved", () => {
    const weeks = [round(1, "2026-04-07"), round(2, "2026-04-14"), round(3, "2026-04-21")];
    expect(roundsWithTheEvent(days("2026-04-07"), days("2026-04-08"), weeks, true).moves).toEqual([]);
    // Over its whole season, the season moved is moved.
    expect(roundsWithTheEvent(days("2026-04-07", "2026-04-21"), days("2026-04-14", "2026-04-28"), weeks, true).moves.map((m) => m.to)).toEqual([
      "2026-04-14", "2026-04-21", "2026-04-28",
    ]);
  });

  it("a first day put right moves no round: twelve weeks stay where they are, and the one now outside is named", () => {
    // Every Tuesday from 7 April, the season to 30 June; week 1 rained off, so the first day alone is changed to the 14th.
    const tuesdays = ["2026-04-07", "2026-04-14", "2026-04-21", "2026-04-28", "2026-05-05", "2026-05-12", "2026-05-19", "2026-05-26", "2026-06-02", "2026-06-09", "2026-06-16", "2026-06-23"];
    const weeks = tuesdays.map((on, i) => ({ ...round(i + 1, on), label: `Week ${i + 1}` }));
    const plan = roundsWithTheEvent(days("2026-04-07", "2026-06-30"), days("2026-04-14", "2026-06-30"), weeks, true);
    expect(plan).toEqual({ moves: [], left: [{ label: "Week 1", on: "2026-04-07" }] });
  });

  it("two rounds and a spare day, the first day put right: the second round is not pushed to the spare day", () => {
    const plan = roundsWithTheEvent(days("2026-05-01", "2026-05-04"), days("2026-05-02", "2026-05-04"), [round(1, "2026-05-01"), round(2, "2026-05-03")], true);
    expect(plan).toEqual({ moves: [], left: [{ label: "Round 1", on: "2026-05-01" }] });
  });

  it("a day added at either end moves nothing and says nothing", () => {
    const one = [round(1, "2026-12-21")];
    expect(roundsWithTheEvent(days("2026-12-21"), days("2026-12-20", "2026-12-21"), one, true)).toEqual({ moves: [], left: [] });
    expect(roundsWithTheEvent(days("2026-12-21"), days("2026-12-21", "2026-12-22"), one, true)).toEqual({ moves: [], left: [] });
  });

  it("an event made shorter so its rounds no longer fit leaves them, and names the one outside", () => {
    expect(said(days("2026-12-21", "2026-12-22"), days("2026-12-21"), [round(1, "2026-12-21"), round(2, "2026-12-22")], true)).toBe(
      "Round 2 is still on Tue 22 Dec. Change its day on Rounds & formats.",
    );
  });

  it("CONTROL: undated rounds, an event with no day before, and the same days again do nothing", () => {
    expect(roundsWithTheEvent(days("2026-12-21"), days("2026-12-28"), [round(1, "")], true)).toEqual({ moves: [], left: [] });
    expect(roundsWithTheEvent(days(""), days("2026-12-28"), [round(1, "2026-12-21")], true)).toEqual({ moves: [], left: [] });
    expect(roundsWithTheEvent(days("2026-12-21", ""), days("2026-12-21"), [round(1, "2026-12-21")], true)).toEqual({ moves: [], left: [] });
  });
});
