import { describe, it, expect } from "vitest";
import {
  minutesOfTeeTime,
  markTeedOff,
  drawTimesFrom,
  placeInGroup,
  teeSheetDrift,
  driftSentence,
  teeSheetAsPlayed,
  validateTeeSheet,
  type GroupWithRoom,
  type TeeSheet,
  type TeeSheetGroup,
} from "../domain/tee-sheet";
import { clubWallClock } from "../domain/club-clock";

/**
 * THE TEE SHEET ON THE DAY, WORKED BY HAND.
 *
 * Every expectation is a figure written on paper (minutes after midnight are
 * hours x 60 + minutes) or a sentence the secretary reads, not a call back into
 * the module. The club's day and minute are HANDED IN (`clubWallClock` of a fixed
 * instant in the club's own zone), never read off the server's clock.
 *
 * Rule 5.3a: a player has started their round when they make a stroke to begin
 * it; a group whose starting time has come has teed off.
 *
 * Ruled (Golf Pro, 8 Dec): `validateTeeSheet` refuses a group of five (see (g)).
 */

const ZONE = "Pacific/Auckland"; // NZDT, UTC+13 in December
// 2026-12-07 20:10Z is 2026-12-08 09:10 at the club (20:10 + 13h = 33:10 = next day 09:10).
const AT = new Date("2026-12-07T20:10:00Z");

const room = (name: string, time: string): GroupWithRoom => ({ index: 0, name, time, startHole: 1, players: 2 });
const g = (name: string, time: string, playerIds: string[], startHole = 1, half?: string): TeeSheetGroup => ({
  name,
  time,
  playerIds,
  startHole,
  ...(half ? { half } : {}),
});
const sheet = (groups: TeeSheetGroup[]): TeeSheet => ({ savedAt: "2026-12-01T00:00:00Z", startType: "tee", groups, byHand: [] });

describe("the club's own day and minute are handed in", () => {
  it("20:10Z is 9:10 on the 8th at an Auckland club: 9 x 60 + 10 = 550", () => {
    expect(clubWallClock(ZONE, AT)).toEqual({ day: "2026-12-08", minutes: 550 });
  });
});

describe("(a) printed times, read on paper", () => {
  const cases: [string, number | null][] = [
    ["8:10 AM", 8 * 60 + 10], // 490
    ["12:05 AM", 5], // 12 AM is hour 0
    ["12:45 PM", 12 * 60 + 45], // 765, noon hour stays 12
    ["1:05 PM", 13 * 60 + 5], // 785
    ["13:05", 13 * 60 + 5], // 24-hour reads as written
    ["  8:10 am ", 490], // padding and lower case
    ["8.10", null], // a dot is not a colon
    ["", null],
    ["25:00", null],
    ["8:75 AM", null],
  ];
  for (const [text, want] of cases) {
    it(`"${text}" reads as ${want === null ? "unreadable" : `${want} minutes`}`, () => {
      expect(minutesOfTeeTime(text)).toBe(want);
    });
  }
});

describe("(b) who has teed off (Rule 5.3a), asked of the club's day and minute", () => {
  const groups = [room("Group 1", "8:10 AM"), room("Group 2", "8:20 AM")];
  const out = (day: string, minutes: number, roundDay = "2026-12-08") =>
    markTeedOff(groups, roundDay, { day, minutes }).filter((x) => x.teedOff).map((x) => x.name);

  it("at 8:09 (489) nobody is out; at 8:10 (490) Group 1 is; at 8:20 both", () => {
    expect(out("2026-12-08", 489)).toEqual([]);
    expect(out("2026-12-08", 490)).toEqual(["Group 1"]);
    expect(out("2026-12-08", 499)).toEqual(["Group 1"]);
    expect(out("2026-12-08", 500)).toEqual(["Group 1", "Group 2"]);
  });
  it("on a later day every group is out, on an earlier day none is", () => {
    expect(out("2026-12-09", 0)).toEqual(["Group 1", "Group 2"]);
    expect(out("2026-12-07", 23 * 60 + 59)).toEqual([]);
  });
  it("a round with no day marks nobody, even late in the day", () => {
    expect(out("2026-12-08", 1000, "")).toEqual([]);
  });
  it("an unreadable time is never out, even on a later day's minute 1439", () => {
    const r = markTeedOff([room("Group X", "8.10")], "2026-12-08", { day: "2026-12-08", minutes: 1439 });
    expect(r[0].teedOff).toBe(false);
    // a later DAY is out for everyone, readable or not: the day rule comes first
    expect(markTeedOff([room("Group X", "8.10")], "2026-12-08", { day: "2026-12-09", minutes: 0 })[0].teedOff).toBe(true);
  });
  it("groups still to go are listed first, those already out last, each in sheet order", () => {
    const three = [room("A", "8:00 AM"), room("B", "9:00 AM"), room("C", "10:00 AM")];
    // 9:00 is minute 540: A and B are out, C is not
    const r = markTeedOff(three, "2026-12-08", { day: "2026-12-08", minutes: 540 });
    expect(r.map((x) => x.name)).toEqual(["C", "A", "B"]);
    // at 8:30 only A is out: B and C stay in order ahead of it
    const r2 = markTeedOff(three, "2026-12-08", { day: "2026-12-08", minutes: 510 });
    expect(r2.map((x) => x.name)).toEqual(["B", "C", "A"]);
  });
  it("a shotgun (all one time) flips together", () => {
    const shot = ["A", "B", "C", "D"].map((n) => room(n, "9:00 AM"));
    expect(markTeedOff(shot, "2026-12-08", { day: "2026-12-08", minutes: 539 }).some((x) => x.teedOff)).toBe(false);
    expect(markTeedOff(shot, "2026-12-08", { day: "2026-12-08", minutes: 540 }).every((x) => x.teedOff)).toBe(true);
  });
  it("the club's own clock at 09:10 puts a 9:00 AM group out and a 9:20 AM one not", () => {
    const now = clubWallClock(ZONE, AT);
    const r = markTeedOff([room("Nine", "9:00 AM"), room("Later", "9:20 AM")], "2026-12-08", now);
    expect(r.find((x) => x.name === "Nine")!.teedOff).toBe(true);
    expect(r.find((x) => x.name === "Later")!.teedOff).toBe(false);
  });
});

describe("(c) a re-draw starts from the saved sheet's own first time and interval", () => {
  it("one tee at nine-minute gaps: 12:45 PM then 12:54 PM gives 12:45 and 9", () => {
    // 12:45 PM = 765; 12:54 PM = 774; 774 - 765 = 9
    const saved = [g("1", "12:45 PM", ["a"]), g("2", "12:54 PM", ["b"]), g("3", "1:03 PM", ["c"])];
    expect(drawTimesFrom(saved)).toEqual({ firstTee: "12:45", interval: 9 });
  });
  it("two tees: 1st and 10th at the same minute, the interval is read off the SAME tee, never 0", () => {
    const saved = [
      g("1", "8:00 AM", ["a"], 1),
      g("10", "8:00 AM", ["b"], 10),
      g("2", "8:12 AM", ["c"], 1),
      g("11", "8:12 AM", ["d"], 10),
    ];
    expect(drawTimesFrom(saved)).toEqual({ firstTee: "08:00", interval: 12 });
  });
  it("a single group gives a first tee and no interval", () => {
    expect(drawTimesFrom([g("1", "7:30 AM", ["a"])])).toEqual({ firstTee: "07:30" });
  });
  it("an unreadable first time, and no sheet, leave the defaults", () => {
    expect(drawTimesFrom([g("1", "8.10", ["a"])])).toEqual({});
    expect(drawTimesFrom([])).toEqual({});
  });
  it("12:05 AM pads to 00:05", () => {
    expect(drawTimesFrom([g("1", "12:05 AM", ["a"])])).toEqual({ firstTee: "00:05" });
  });
});

describe("(d) a late entry goes into a group with room", () => {
  const field = new Set(["a", "b", "c", "d", "e", "f", "x"]);
  const base = sheet([g("Group 1", "8:00 AM", ["a", "b", "c", "d"]), g("Group 2", "8:10 AM", ["e", "f"])]);

  it("a group of four is full, in words", () => {
    const r = placeInGroup(base, "x", 0, field);
    expect(r).toEqual({ ok: false, says: "Group 1 is full. Choose a group with room." });
  });
  it("a group of four with one withdrawn has room for one more", () => {
    const afterWithdrawal = new Set(["a", "b", "c", "e", "f", "x"]); // d left the field
    const r = placeInGroup(base, "x", 0, afterWithdrawal);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.group.playerIds).toEqual(["a", "b", "c", "d", "x"]); // d's id stays in the stored group
  });
  it("a group of two takes the third and nobody else moves", () => {
    const r = placeInGroup(base, "x", 1, field);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.sheet.groups[1].playerIds).toEqual(["e", "f", "x"]);
      expect(r.sheet.groups[0]).toEqual(base.groups[0]);
      expect(r.group.time).toBe("8:10 AM");
    }
  });
  it("a player already drawn is refused, naming their group", () => {
    expect(placeInGroup(base, "e", 0, field)).toEqual({
      ok: false,
      says: "They are already in Group 2. To move them, re-draw the sheet.",
    });
  });
  it("a player outside the field is refused", () => {
    expect(placeInGroup(base, "zz-nobody", 1, field)).toEqual({ ok: false, says: "That player isn’t in this round’s field." });
  });
  it("a group not on the sheet is refused: index 2, -1 and 0.5", () => {
    for (const i of [2, -1, 0.5]) {
      expect(placeInGroup(base, "x", i, field)).toEqual({ ok: false, says: "That group isn’t on the sheet." });
    }
  });
  it("the stored sheet is not changed by a placement", () => {
    const before = JSON.stringify(base);
    placeInGroup(base, "x", 1, field);
    expect(JSON.stringify(base)).toBe(before);
  });
});

describe("(e) drift after a withdrawal and after a cut", () => {
  const ids = (p: string, n: number) => Array.from({ length: n }, (_, i) => `${p}${i + 1}`);
  const three = sheet([g("Group 1", "8:00 AM", ["a", "b"]), g("Group 2", "8:10 AM", ["c", "d"])]);

  it("one withdrawal: one left, one short group, nobody undrawn", () => {
    const d = teeSheetDrift(three, new Set(["a", "c", "d"]));
    expect(d).toMatchObject({ departed: ["b"], undrawn: [], shortGroups: ["Group 1"], stale: true });
    expect(driftSentence(d)).toBe("1 drawn player has left the field. That leaves Group 1 short.");
  });
  it("a cut and a withdrawal are counted apart", () => {
    const d = teeSheetDrift(three, new Set(["a"])); // b, c, d gone
    expect(driftSentence(d, new Set(["c", "d"]))).toBe(
      "2 drawn players have missed the cut. 1 drawn player has left the field. That leaves these groups short: Group 1, Group 2.",
    );
  });
  it("only the cut: no 'left the field' part", () => {
    const d = teeSheetDrift(three, new Set(["a", "b"]));
    expect(driftSentence(d, new Set(["c", "d"]))).toBe(
      "2 drawn players have missed the cut. That leaves Group 2 short.",
    );
  });
  it("names up to six short groups, a count past six", () => {
    const six = sheet(Array.from({ length: 6 }, (_, i) => g(`G${i + 1}`, "8:00 AM", [`p${i}`, `q${i}`])));
    const d6 = teeSheetDrift(six, new Set(Array.from({ length: 6 }, (_, i) => `p${i}`)));
    expect(driftSentence(d6)).toBe(
      "6 drawn players have left the field. That leaves these groups short: G1, G2, G3, G4, G5, G6.",
    );
    const seven = sheet(Array.from({ length: 7 }, (_, i) => g(`G${i + 1}`, "8:00 AM", [`p${i}`, `q${i}`])));
    const d7 = teeSheetDrift(seven, new Set(Array.from({ length: 7 }, (_, i) => `p${i}`)));
    expect(driftSentence(d7)).toBe("7 drawn players have left the field. That leaves 7 groups short.");
  });
  it("counts players with no tee time, singular and plural", () => {
    const one = teeSheetDrift(three, new Set(["a", "b", "c", "d", "n1"]));
    expect(driftSentence(one)).toBe("1 confirmed player has no tee time.");
    const two = teeSheetDrift(three, new Set(["a", "b", "c", "d", "n1", "n2"]));
    expect(driftSentence(two)).toBe("2 confirmed players have no tee time.");
  });
  it("a withdrawal and a late entry together say both", () => {
    const d = teeSheetDrift(three, new Set(["a", "c", "d", "n1"]));
    expect(driftSentence(d)).toBe("1 drawn player has left the field. That leaves Group 1 short. 1 confirmed player has no tee time.");
  });
  it("a field exactly matching the sheet is not stale and says nothing", () => {
    const d = teeSheetDrift(three, new Set(["a", "b", "c", "d"]));
    expect(d.stale).toBe(false);
    expect(driftSentence(d)).toBe("");
  });
  it("an unnamed group is called 'A group'", () => {
    const d = teeSheetDrift(sheet([g("", "8:00 AM", ["a", "b"])]), new Set(["a"]));
    expect(driftSentence(d)).toBe("1 drawn player has left the field. That leaves A group short.");
  });
  it("sixteen drawn into four groups, four leave one group: one short, others whole", () => {
    const four = sheet(ids("p", 16).map((_, i) => i).filter((i) => i % 4 === 0).map((i) =>
      g(`Group ${i / 4 + 1}`, "8:00 AM", ids("p", 16).slice(i, i + 4)),
    ));
    const field = new Set(ids("p", 16).filter((p) => !["p5", "p6"].includes(p)));
    const d = teeSheetDrift(four, field);
    expect(d.shortGroups).toEqual(["Group 2"]);
    expect(d.departed).toEqual(["p5", "p6"]);
  });
});

describe("(f) the view drops a withdrawn name and never rewrites the stored sheet", () => {
  it("teeSheetAsPlayed drops the departed and leaves its input alone", () => {
    const stored = sheet([g("Group 1", "8:00 AM", ["a", "b", "c"])]);
    const before = JSON.stringify(stored);
    const view = teeSheetAsPlayed(stored, new Set(["a", "c"]));
    expect(view.groups[0].playerIds).toEqual(["a", "c"]);
    expect(JSON.stringify(stored)).toBe(before);
    expect(stored.groups[0].playerIds).toEqual(["a", "b", "c"]);
  });
});

describe("(g) ruled (Golf Pro ruling 2, 8 Dec): a group of five is refused at publish", () => {
  const all = new Set(["a", "b", "c", "d", "e", "f"]);
  it("publishing a five-ball is refused, naming the group, the count and the way out", () => {
    const five = sheet([g("Group 3", "8:00 AM", ["a", "b", "c", "d", "e"])]);
    expect(validateTeeSheet(five, new Set(["a", "b", "c", "d", "e"]), "publish")).toEqual([
      "Group 3 has 5 players. A group takes four at most. Move one to another group.",
    ]);
  });
  it("groups of two, three and four are accepted (control)", () => {
    const ok = sheet([g("Group 1", "8:00 AM", ["a", "b"]), g("Group 2", "8:10 AM", ["c", "d", "e"])]);
    expect(validateTeeSheet(ok, new Set(["a", "b", "c", "d", "e"]), "publish")).toEqual([]);
    expect(validateTeeSheet(sheet([g("Group 1", "8:00 AM", ["a", "b", "c", "d"])]), new Set(["a", "b", "c", "d"]), "publish")).toEqual([]);
  });
  it("a group of one is accepted (Golf Pro ruling 2: leave as is)", () => {
    expect(validateTeeSheet(sheet([g("Group 1", "8:00 AM", ["a"])]), new Set(["a"]), "publish")).toEqual([]);
  });
  it("five ids of which one is not in the field: the existing refusal only, no double message", () => {
    const s = sheet([g("Group 1", "8:00 AM", ["a", "b", "c", "d", "zz"])]);
    expect(validateTeeSheet(s, new Set(["a", "b", "c", "d"]), "publish")).toEqual(["Group 1 includes a player who isn't in the confirmed field."]);
  });
  it("publish and the day-of door agree: the same count refuses a fifth", () => {
    const r = placeInGroup(sheet([g("Group 1", "8:00 AM", ["a", "b", "c", "d"])]), "e", 0, all);
    expect(r.ok).toBe(false);
  });
});

describe("(i) control", () => {
  it("an empty sheet is refused with 'The sheet has no groups.'", () => {
    expect(validateTeeSheet(sheet([]), new Set(), "publish")).toEqual(["The sheet has no groups."]);
  });
  it("an empty group and a repeated player are each refused in words", () => {
    const s = sheet([g("Group 1", "8:00 AM", ["a"]), g("Group 2", "8:10 AM", []), g("Group 3", "8:20 AM", ["a"])]);
    expect(validateTeeSheet(s, new Set(["a"]), "publish")).toEqual([
      "Group 2 has nobody in it.",
      "A player appears in both Group 1 and Group 3.",
    ]);
  });
});
