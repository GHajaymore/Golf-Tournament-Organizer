import { describe, expect, it } from "vitest";
import { readSource } from "../../__tests__/source";
import { clubWallClock } from "../club-clock";
import { eventNext, type EventNext } from "../event-next";
import { publishTimesAct } from "../launch-words";
import { NO_TIMES_YET, publishLines } from "../publish-lines";
import { SHEET_WORDS, groupsStarted, sheetStateOf, sheetTimes, type SheetStateFacts, type StartedFacts } from "../sheet-state";
import { parseTeeSheet, teeSheetAsPlayed, teeSheetDrift, type TeeSheet } from "../tee-sheet";
import { shownSheetStays, startedGroupsRefusal } from "../tee-sheet-change";
import { slotLocks } from "../tee-sheet-moves";
import { tournamentStatus } from "../tournament-status";
import { TODAY, cellOf, day, type CellFamily } from "./event-next-fixtures";

/**
 * THE TEE SHEET'S TRUE STATE, ONE RULE, AND ITS WORDS (T1 of Tee times & draw). THE HARD CASES, WRITTEN BEFORE THE RULE.
 *
 * The rule is `src/lib/domain/sheet-state.ts`. Pure: no database, no clock, every argument REQUIRED.
 *
 *   type SheetStateKey = "no-groups" | "not-drawn" | "not-shown" | "shown";
 *
 *   interface SheetStateFacts {
 *     type: string;                    // the round's `Stage.type`
 *     sheet: TeeSheet | null;          // `parseTeeSheet` of what is stored; null while nothing is saved
 *     shown: boolean;                  // `Stage.teeSheetPublished`
 *     fieldIds: ReadonlySet<string>;   // the round's field NOW (`sheetFieldFor`): entries, withdrawals, the week, the cut
 *   }
 *   interface SheetState {
 *     key: SheetStateKey;
 *     groups: number;                                     // groups somebody in the field is in
 *     firstOff: { time: string; groups: number } | null;  // the earliest time of those, as written, and how many go then
 *     unplaced: number;                                   // of the field, in no group of the saved sheet; 0 while none is saved
 *   }
 *   function sheetStateOf(f: SheetStateFacts): SheetState;
 *
 *   interface StartedFacts extends Pick<SheetStateFacts, "sheet" | "shown" | "fieldIds"> {
 *     day: string;                               // the round's own day, yyyy-mm-dd; "" for none
 *     now: { day: string; minutes: number };     // `clubWallClock(zone)`: the CLUB's day and clock, told
 *     cardsIn: ReadonlySet<string>;              // who has a card in for the round, as `slotLocksFor` reads it
 *   }
 *   function groupsStarted(f: StartedFacts): { started: number; of: number };   // "3 of 15 groups have started"
 *
 *   const SHEET_WORDS: { state: Record<SheetStateKey, string>; times: (groups: number, first: string) => string; noTimes: string };
 *   function sheetTimes(s: SheetState): string;   // `SHEET_WORDS.times(...)`, or `noTimes` where `firstOff` is null
 *
 * Two functions, because the two answers on the screen today need no card and no clock: a page that only says them reads nothing more.
 *
 * WHO DECIDES WHAT (called, never written again):
 *   whether a tee sheet is this kind of round's question     `asksTeeSheet` (stage-types), asked of the TYPE alone: a stroke round a
 *                                                             cut feeds has groups like any other
 *   who is still in a group                                   `teeSheetAsPlayed` (tee-sheet)
 *   who has no group                                          `undrawnOn` (tee-sheet)
 *   which of two times comes first                            `minutesOfTeeTime` (tee-sheet)
 *   which groups have begun                                   `slotLocks` (tee-sheet-moves), over the STORED sheet
 *
 * THE GOLF (rulings of 28 Dec 2026, which win over anything older): a sheet is not put in front of players while anybody has no
 * group, and one already shown STAYS shown when somebody enters late; on a sheet nobody was shown the clock starts nobody, only a
 * card in does; a group with nobody in it never starts, and nobody goes off at its time.
 *
 * NOT HERE: whether the sheet may be changed, and that a completed one is final (`teeSheetDoors`); a draw on the screen that nobody
 * saved, which is no fact of the round (`sheetStatusLine`).
 *
 * Every player is a letter. Every expected answer is worked by hand from the sheet written beside it.
 */

const ids = (letters: string) => letters.split("").filter((x) => x !== " ");
const field = (letters: string): ReadonlySet<string> => new Set(ids(letters));

/** A group as it is written on the sheet: its time, who is in it, and its tee where that is not the 1st. */
type Row = [time: string, players: string, startHole?: number, half?: string];
/** A saved sheet, through the one reader of a stored one, so it is what a screen is handed whatever else a sheet comes to hold. */
function sheetOf(rows: Row[], startType = "tee"): TeeSheet {
  const groups = rows.map(([time, players, startHole = 1, half], i) => ({ name: `Group ${i + 1}`, startHole, half, time, playerIds: ids(players) }));
  return parseTeeSheet(JSON.stringify({ savedAt: "2026-11-02T18:00:00.000Z", startType, groups }))!;
}

const STROKE = "Stroke Play Round";
/** Three groups off the 1st, every ten minutes: ten players. */
const THREE = sheetOf([["8:00 AM", "abcd"], ["8:10 AM", "efg"], ["8:20 AM", "hij"]]);
const TEN = field("abcdefghij");

const stateOf = (over: Partial<SheetStateFacts> = {}) => sheetStateOf({ type: STROKE, sheet: THREE, shown: false, fieldIds: TEN, ...over });

const SATURDAY = "2026-11-07";
const at = (hour: number, minute: number, on = SATURDAY) => ({ day: on, minutes: hour * 60 + minute });
const startedOf = (over: Partial<StartedFacts> = {}) =>
  groupsStarted({ sheet: THREE, shown: true, fieldIds: TEN, day: SATURDAY, now: at(7, 30), cardsIn: new Set<string>(), ...over });
/** The locks a move and a take-back are refused by, of the same facts. */
const locksOf = (sheet: TeeSheet, now: { day: string; minutes: number }, cards = "") => {
  const told = { roundDay: SATURDAY, now, cardsIn: field(cards), shown: true };
  return slotLocks(sheet, told);
};

describe("the words, in one table", () => {
  it("today's exact words: Not drawn yet, Saved not published, Published, 15 groups first off 8:00 AM, No tee times yet", () => {
    expect(SHEET_WORDS.state).toEqual({
      "no-groups": "Not drawn yet",
      "not-drawn": "Not drawn yet",
      "not-shown": "Saved, not published",
      shown: "Published",
    });
    expect(SHEET_WORDS.times(15, "8:00 AM")).toBe("15 groups, first off 8:00 AM");
    expect(SHEET_WORDS.noTimes).toBe("No tee times yet");
    expect(SHEET_WORDS.noTimes, "Home's empty words are the same ones").toBe(NO_TIMES_YET);
  });

  it("Tee times & draw types none of them itself: its two lines are read from the rule", () => {
    const page = readSource("src/app/(app)/foursomes/page.tsx");
    expect(page).toContain("sheetStateOf(");
    expect(page).toContain("sheetTimes(");
    for (const typed of ['"Published"', '"Saved, not published"', '"Not drawn yet"', '"No tee times yet"', "first off"]) expect(page, typed).not.toContain(typed);
  });
});

describe("not drawn, saved and not shown, shown", () => {
  it("nothing saved: Not drawn yet, no tee times yet", () => {
    const s = stateOf({ sheet: null });
    expect(s).toEqual({ key: "not-drawn", groups: 0, firstOff: null, unplaced: 0 });
    expect(sheetTimes(s)).toBe(SHEET_WORDS.noTimes);
  });

  it("nothing saved and the shown mark still on: not drawn all the same, because there is nothing for players to see", () => {
    expect(stateOf({ sheet: null, shown: true }).key).toBe("not-drawn");
    expect(stateOf({ shown: true }).key, "CONTROL: with a sheet the mark is read").toBe("shown");
  });

  it("saved, players cannot see it: 3 groups, first off 8:00 AM", () => {
    const s = stateOf();
    expect(s).toEqual({ key: "not-shown", groups: 3, firstOff: { time: "8:00 AM", groups: 1 }, unplaced: 0 });
    expect(sheetTimes(s)).toBe(SHEET_WORDS.times(3, "8:00 AM"));
  });

  it("shown: the same groups and the same first time, and only who can see them is different", () => {
    expect(stateOf({ shown: true })).toEqual({ ...stateOf(), key: "shown" });
  });
});

describe("a group with nobody in it, in a sheet made by hand", () => {
  it("the 8:00 group is still empty: nobody goes off at 8:00, so first off is 8:10 AM, with 2 groups made", () => {
    const s = stateOf({ sheet: sheetOf([["8:00 AM", ""], ["8:10 AM", "efg"], ["8:20 AM", "hij"]]), fieldIds: field("efghij") });
    expect(s).toEqual({ key: "not-shown", groups: 2, firstOff: { time: "8:10 AM", groups: 1 }, unplaced: 0 });
  });

  it("an empty group later on changes no first time, and is not counted", () => {
    const s = stateOf({ sheet: sheetOf([["8:00 AM", "abcd"], ["8:10 AM", ""], ["8:20 AM", "hij"]]), fieldIds: field("abcdhij") });
    expect([s.groups, s.firstOff?.time]).toEqual([2, "8:00 AM"]);
  });

  it("every group is empty: it is saved and not shown, and nobody has a time yet", () => {
    const s = stateOf({ sheet: sheetOf([["8:00 AM", ""], ["8:10 AM", ""]]) });
    expect(s).toEqual({ key: "not-shown", groups: 0, firstOff: null, unplaced: 10 });
    expect(sheetTimes(s)).toBe(SHEET_WORDS.noTimes);
  });

  it("half made: 3 of the 10 are placed, so 7 have no group", () => {
    expect(stateOf({ sheet: sheetOf([["8:00 AM", "abc"], ["8:10 AM", ""], ["8:20 AM", ""]]) })).toMatchObject({ key: "not-shown", groups: 1, unplaced: 7 });
  });
});

describe("a shotgun and two tees: first off is a time, not one group", () => {
  it("a shotgun at 8:30: all 20 groups are first off, two of them on the 1st and two on the 2nd", () => {
    const rows = Array.from({ length: 20 }, (_, i): Row => ["8:30 AM", String.fromCharCode(97 + i), (i % 18) + 1, i < 18 ? "A" : "B"]);
    const s = stateOf({ sheet: sheetOf(rows, "shotgun"), fieldIds: field("abcdefghijklmnopqrst") });
    expect(s).toMatchObject({ groups: 20, firstOff: { time: "8:30 AM", groups: 20 } });
    expect(sheetTimes(s)).toBe(SHEET_WORDS.times(20, "8:30 AM"));
  });

  it("two tees: 2 groups are first off at 8:00, one from the 1st and one from the 10th", () => {
    const two = sheetOf([["8:00 AM", "abc", 1], ["8:00 AM", "def", 10], ["8:10 AM", "ghi", 1], ["8:10 AM", "j", 10]], "split");
    expect(stateOf({ sheet: two })).toMatchObject({ groups: 4, firstOff: { time: "8:00 AM", groups: 2 } });
  });

  it("two tees with nobody yet at 8:00 on the 1st: the 10th still goes at 8:00, and it is one group", () => {
    const two = sheetOf([["8:00 AM", "", 1], ["8:00 AM", "def", 10], ["8:10 AM", "ghi", 1]], "split");
    expect(stateOf({ sheet: two, fieldIds: field("defghi") })).toMatchObject({ groups: 2, firstOff: { time: "8:00 AM", groups: 1 } });
  });

  it("the earliest time is first off wherever it stands on the sheet, by the clock and not by its letters", () => {
    // As text "1:03 PM" is before "12:45 PM", and "10:00 AM" before "9:50 AM".
    expect(stateOf({ sheet: sheetOf([["1:03 PM", "abc"], ["12:45 PM", "def"], ["12:54 PM", "ghij"]]) }).firstOff).toEqual({ time: "12:45 PM", groups: 1 });
    expect(stateOf({ sheet: sheetOf([["10:00 AM", "abc"], ["9:50 AM", "def"], ["10:10 AM", "ghij"]]) }).firstOff).toEqual({ time: "9:50 AM", groups: 1 });
    expect(stateOf({ sheet: sheetOf([["13:05", "abc"], ["12:55", "defg"], ["13:15", "hij"]]) }).firstOff).toEqual({ time: "12:55", groups: 1 });
  });
});

describe("play is on: how many groups have started", () => {
  it("by the clock, on a shown sheet: none at 7:59, the 8:00 group at 8:00, 2 of 3 at 8:15, all 3 the next day", () => {
    expect(startedOf({ now: at(7, 59) })).toEqual({ started: 0, of: 3 });
    expect(startedOf({ now: at(8, 0) })).toEqual({ started: 1, of: 3 });
    expect(startedOf({ now: at(8, 15) })).toEqual({ started: 2, of: 3 });
    expect(startedOf({ now: at(6, 0, "2026-11-08") })).toEqual({ started: 3, of: 3 });
  });

  it("by a card in before its time: the 8:20 group sent out early is started at 7:30, on a shown sheet and on one never shown", () => {
    expect(startedOf({ cardsIn: field("i") })).toEqual({ started: 1, of: 3 });
    expect(startedOf({ shown: false, cardsIn: field("i") })).toEqual({ started: 1, of: 3 });
    expect(startedOf({ now: at(7, 30, "2026-11-06"), cardsIn: field("i") }), "the evening before").toEqual({ started: 1, of: 3 });
    expect(startedOf(), "CONTROL: with no card in nobody is out at 7:30").toEqual({ started: 0, of: 3 });
  });

  it("a sheet never shown, at 8:15 and even the day after: nobody was told a time, so nobody has started", () => {
    expect(startedOf({ shown: false, now: at(8, 15) })).toEqual({ started: 0, of: 3 });
    expect(startedOf({ shown: false, now: at(9, 0, "2026-11-08") })).toEqual({ started: 0, of: 3 });
    expect(startedOf({ shown: false, now: at(8, 15), cardsIn: field("a") }), "one card in: that group, and no other").toEqual({ started: 1, of: 3 });
    expect(startedOf({ shown: true, now: at(8, 15) }), "CONTROL: the moment it is shown, 8:00 and 8:10 have gone").toEqual({ started: 2, of: 3 });
  });

  it("an empty 8:00 group never starts, and is not one of the groups", () => {
    const empty = sheetOf([["8:00 AM", ""], ["8:10 AM", "efg"], ["8:20 AM", "hij"]]);
    expect(startedOf({ sheet: empty, now: at(8, 5) })).toEqual({ started: 0, of: 2 });
    expect(startedOf({ sheet: empty, now: at(8, 10) }), "CONTROL: 8:10 has players and goes").toEqual({ started: 1, of: 2 });
  });

  it("a player played three holes and withdrew: the group that went out early with them has still started", () => {
    expect(startedOf({ fieldIds: field("abcdefghj"), cardsIn: field("i") })).toEqual({ started: 1, of: 3 });
  });

  it("a shotgun: nobody at 8:29, every group at 8:30; two tees: both 8:00 groups at 8:00", () => {
    const shotgun = sheetOf([["8:30 AM", "abcd", 1], ["8:30 AM", "efg", 2], ["8:30 AM", "hij", 3]], "shotgun");
    expect(startedOf({ sheet: shotgun, now: at(8, 29) })).toEqual({ started: 0, of: 3 });
    expect(startedOf({ sheet: shotgun, now: at(8, 30) })).toEqual({ started: 3, of: 3 });
    const two = sheetOf([["8:00 AM", "abcd", 1], ["8:00 AM", "efg", 10], ["8:10 AM", "hij", 1]], "split");
    expect(startedOf({ sheet: two, now: at(8, 0) })).toEqual({ started: 2, of: 3 });
  });

  it("nothing saved, or a round with no day: no group has started by the clock", () => {
    expect(startedOf({ sheet: null, now: at(12, 0) })).toEqual({ started: 0, of: 0 });
    expect(startedOf({ day: "", now: at(12, 0) })).toEqual({ started: 0, of: 3 });
    expect(startedOf({ day: "", now: at(12, 0), cardsIn: field("a") }), "a card is a card without a day").toEqual({ started: 1, of: 3 });
  });

  it("a shown sheet may be taken back exactly while this says no group has started", () => {
    for (const [now, cards] of [[at(7, 59), ""], [at(8, 0), ""], [at(8, 15), ""], [at(7, 30), "i"], [at(23, 59, "2026-11-06"), ""]] as const) {
      const { started } = startedOf({ now, cardsIn: field(cards) });
      expect(shownSheetStays(locksOf(THREE, now, cards)) !== null, `${now.day} ${now.minutes} "${cards}"`).toBe(started > 0);
    }
  });
});

describe("a new draw saved over a sheet players were shown", () => {
  const redrawn = sheetOf([["9:00 AM", "aeh"], ["9:10 AM", "bfi"], ["9:20 AM", "cdgj"]]);

  it("saved without showing it, before anybody starts: Saved, not published, first off the new 9:00 AM", () => {
    expect(stateOf({ shown: true }), "CONTROL: what players had").toMatchObject({ key: "shown", firstOff: { time: "8:00 AM" } });
    expect(stateOf({ sheet: redrawn, shown: false })).toEqual({ key: "not-shown", groups: 3, firstOff: { time: "9:00 AM", groups: 1 }, unplaced: 0 });
    expect(startedOf({ sheet: redrawn, shown: false, now: at(9, 5) }), "and its 9:00 group is not out at 9:05: nobody was told").toEqual({ started: 0, of: 3 });
  });

  it("the 8:00 group is out: the new draw is refused, so the sheet stays shown, first off 8:00 AM, 1 of 3 started", () => {
    const locks = locksOf(THREE, at(8, 5));
    expect(startedGroupsRefusal(THREE, redrawn, locks)).not.toBeNull();
    expect(stateOf({ shown: true })).toMatchObject({ key: "shown", firstOff: { time: "8:00 AM" } });
    expect(startedOf({ now: at(8, 5) })).toEqual({ started: 1, of: 3 });
  });

  it("the 8:00 group is out and the new draw keeps it: shown again, and that group is still the one that has started", () => {
    const kept = sheetOf([["8:30 AM", "efhi"], ["8:00 AM", "abcd"], ["8:40 AM", "gj"]]);
    expect(startedGroupsRefusal(THREE, kept, locksOf(THREE, at(8, 5)))).toBeNull();
    expect(stateOf({ sheet: kept, shown: true })).toMatchObject({ key: "shown", groups: 3, firstOff: { time: "8:00 AM", groups: 1 } });
    expect(startedOf({ sheet: kept, now: at(8, 5) })).toEqual({ started: 1, of: 3 });
  });
});

describe("today is the club's day, never the server's", () => {
  // One instant: Friday 6 November 2026, 22:30 in London. It is Saturday 09:30 in Sydney and Friday 17:30 in New York.
  const instant = new Date("2026-11-06T22:30:00Z");
  const saturday = sheetOf([["8:00 AM", "abcd"], ["9:20 AM", "efg"], ["9:40 AM", "hij"]]);
  const inZone = (zone: string) => startedOf({ sheet: saturday, now: clubWallClock(zone, instant) });

  it("Saturday's round at one instant: in Sydney 2 of 3 groups are out, in New York it is still Friday and nobody is", () => {
    expect([clubWallClock("Australia/Sydney", instant), clubWallClock("America/New_York", instant)], "CONTROL: a day apart").toEqual([at(9, 30), at(17, 30, "2026-11-06")]);
    expect(inZone("Australia/Sydney")).toEqual({ started: 2, of: 3 });
    expect(inZone("America/New_York")).toEqual({ started: 0, of: 3 });
  });
});

describe("a player entered or withdrawn after the draw", () => {
  it("a late entry on a shown sheet: it stays shown, and 1 player has no group", () => {
    const s = stateOf({ shown: true, fieldIds: field("abcdefghijk") });
    expect(s).toEqual({ key: "shown", groups: 3, firstOff: { time: "8:00 AM", groups: 1 }, unplaced: 1 });
    expect(stateOf({ shown: true }).unplaced, "CONTROL").toBe(0);
  });

  it("two late entries on a sheet not shown: still saved and not shown, never not drawn, and 2 have no group", () => {
    expect(stateOf({ fieldIds: field("abcdefghijkm") })).toMatchObject({ key: "not-shown", groups: 3, unplaced: 2 });
  });

  it("a withdrawal: the sheet stays shown, still 3 groups, and nobody is without a group", () => {
    expect(stateOf({ shown: true, fieldIds: field("bcdefghij") })).toEqual(stateOf({ shown: true }));
  });

  it("everybody in the 8:00 group withdrew: nobody goes off at 8:00, so first off is 8:10 AM, with 2 groups", () => {
    expect(stateOf({ shown: true, fieldIds: field("efghij") })).toEqual({ key: "shown", groups: 2, firstOff: { time: "8:10 AM", groups: 1 }, unplaced: 0 });
    expect(startedOf({ fieldIds: field("efghij"), now: at(8, 5) }), "and at 8:05 nobody is out").toEqual({ started: 0, of: 2 });
  });

  it("the card that says the sheet no longer matches the field counts the same players", () => {
    for (const now of ["abcdefghij", "abcdefghijk", "bcdefghijkm", "efghij"]) {
      expect(stateOf({ shown: true, fieldIds: field(now) }).unplaced, now).toBe(teeSheetDrift(THREE, new Set(ids(now))).undrawn.length);
    }
  });
});

describe("a cut made after the sheet", () => {
  // Round 2 was drawn from all ten, then the cut was made: a, c and d are through from 8:00, e from 8:10, h from 8:20.
  const through = field("acdeh");

  it("the sheet stays what it was, shown or not shown: a cut never makes it not drawn, and nobody through is without a group", () => {
    for (const shown of [true, false]) expect(stateOf({ shown, fieldIds: through })).toMatchObject({ key: shown ? "shown" : "not-shown", unplaced: 0 });
  });

  it("only the groups with somebody through go off: the 8:00 group all missed it, so first off is 8:10 AM", () => {
    expect(stateOf({ shown: true, fieldIds: through }), "CONTROL: somebody through in each group is all three groups").toMatchObject({ groups: 3, firstOff: { time: "8:00 AM", groups: 1 } });
    expect(stateOf({ shown: true, fieldIds: field("eh") })).toMatchObject({ groups: 2, firstOff: { time: "8:10 AM", groups: 1 } });
  });

  it("the cut is made and nobody has drawn the round: not drawn, never a round with no groups", () => {
    expect(stateOf({ sheet: null, fieldIds: through }).key).toBe("not-drawn");
    expect(stateOf({ sheet: null, fieldIds: field("") }).key, "before the cut, with nobody through yet").toBe("not-drawn");
  });
});

describe("a round of matches, a league week, a cup session, a knockout: no groups, so none is owed", () => {
  const TYPES = ["Round Robin", "Team Session", "Bracket Stage"];

  it("nothing saved: it has no groups, which is not the same as a stroke round nobody drew", () => {
    for (const type of TYPES) expect(stateOf({ type, sheet: null }), type).toEqual({ key: "no-groups", groups: 0, firstOff: null, unplaced: 0 });
    expect(stateOf({ type: STROKE, sheet: null }).key, "CONTROL").toBe("not-drawn");
  });

  it("a single match is not one of them: two players and one tee time, which the app asks for as it does a stroke round's", () => {
    expect(stateOf({ type: "Single Match Stage", sheet: null, fieldIds: field("ab") }).key).toBe("not-drawn");
  });

  it("the club saved a sheet for it all the same: it is said like any other sheet", () => {
    for (const type of TYPES) {
      expect(stateOf({ type }), type).toEqual(stateOf());
      expect(stateOf({ type, shown: true }), type).toEqual(stateOf({ shown: true }));
    }
  });
});

/* ------------------------------------------------------------- one answer */

/** What a round's sheet looks like to Home's Publish box and to What's next, through THEIR rules, from the facts of the round. */
interface Moment {
  family: CellFamily;
  /** ready: set up, not published to players. upcoming: published, six days ahead. live: today is the round's day. */
  phase: "ready" | "upcoming" | "live";
  sheet: TeeSheet | null;
  shown: boolean;
  fieldIds: ReadonlySet<string>;
  /** A card is in. */
  started: boolean;
}
const moment = (over: Partial<Moment>): Moment => ({ family: "stroke", phase: "upcoming", sheet: THREE, shown: false, fieldIds: TEN, started: false, ...over });

function threeAnswers(m: Moment) {
  const saved = m.sheet !== null;
  const out = saved && m.shown;
  const cell = cellOf(m.family, m.phase, (f) => ({ ...f, rounds: f.rounds.map((r) => ({ ...r, teeSheetSaved: r.teeSheetSaved === null ? null : saved, teeSheetPublished: out })) }))!;
  const tf = { ...cell.tf, rounds: cell.tf.rounds.map((r, i) => ({ ...r, hasResult: i === 0 && m.started })) };
  const status = tournamentStatus(tf);
  const [r1] = tf.rounds;
  const here = cell.next.rounds[0];
  const next: EventNext = eventNext({
    status,
    facts: {
      ...cell.next,
      rounds: cell.next.rounds.map((r) => ({ ...r, teeSheetPublished: out })),
      board: cell.next.board ? { ...cell.next.board, started: m.started ? 1 : 0, certified: 0 } : null,
      // The first round nobody has started, as the service reads it.
      nextSheet: m.started ? null : { roundId: r1.id, round: r1.label, day: here.day, published: out, saved },
    },
    today: TODAY,
    day,
  })!;
  // Home is handed the sheet as it is played: a player who has gone is in no group. Null where a tee sheet is not the round's question.
  const groups = m.sheet ? teeSheetAsPlayed(m.sheet, m.fieldIds).groups : [];
  const home = publishLines({
    stops: next.stops,
    confirmed: m.fieldIds.size,
    times: r1.teeSheetSaved === null ? null : { round: r1.label, groups, held: null },
    round: { id: r1.id, says: "zz" },
    tees: null,
    allowance: null,
    ties: null,
    teesOwed: null,
    launch: { enabled: true, refusal: null, wayOut: null },
  }).lines.find((l) => l.key === "times")?.value;
  const drawStop = next.stops.find((s) => s.key === "setup-draw")?.reason ?? "";
  return {
    state: sheetStateOf({ type: r1.type, sheet: m.sheet, shown: m.shown, fieldIds: m.fieldIds }),
    home: home ?? null,
    whatsNext: next.job.key === "tee-sheet" ? ("not published" as const) : /\b(no|without) tee times\b/.test(drawStop) ? ("no tee times" as const) : ("nothing owed" as const),
    job: next.job,
  };
}

const SHOTGUN = sheetOf([["8:30 AM", "abcd", 1], ["8:30 AM", "efg", 2], ["8:30 AM", "hij", 3]], "shotgun");
const TWO_TEES = sheetOf([["8:00 AM", "abcd", 1], ["8:00 AM", "efg", 10], ["8:10 AM", "hij", 1]], "split");
const FIRST_EMPTY = sheetOf([["8:00 AM", ""], ["8:10 AM", "efg"], ["8:20 AM", "hij"]]);
const ALL_EMPTY = sheetOf([["8:00 AM", ""], ["8:10 AM", ""], ["8:20 AM", ""]]);
const NO_TIMES = "Round 1: no tee times yet";
const from = (time: string) => `Round 1, from ${time}`;

/**
 * Every state, with the three answers written by hand: the rule's, the start of Home's Times line (null: no such line), and what
 * What's next has to say of the sheet.
 */
const STATES: [says: string, m: Moment, state: string, first: string | null, home: string | null, whatsNext: "not published" | "no tee times" | "nothing owed"][] = [
  ["not drawn, setting up: no tee times on all three", moment({ phase: "ready", sheet: null }), "not-drawn", null, NO_TIMES, "no tee times"],
  ["not drawn, already published to players: no time, and players have no sheet", moment({ sheet: null }), "not-drawn", null, NO_TIMES, "not published"],
  ["not drawn, on the day: played without tee times", moment({ phase: "live", sheet: null }), "not-drawn", null, NO_TIMES, "no tee times"],
  ["saved, setting up: from 8:00 AM, and it goes out with Publish to players, so nothing is owed", moment({ phase: "ready" }), "not-shown", "8:00 AM", from("8:00 AM"), "nothing owed"],
  ["saved and not shown, the round six days ahead", moment({}), "not-shown", "8:00 AM", from("8:00 AM"), "not published"],
  ["saved and not shown on the morning, nobody out: publishing it is still the job", moment({ phase: "live" }), "not-shown", "8:00 AM", from("8:00 AM"), "not published"],
  ["saved and not shown with a card in: the cards are the job", moment({ phase: "live", started: true }), "not-shown", "8:00 AM", from("8:00 AM"), "nothing owed"],
  ["shown, the round six days ahead", moment({ shown: true }), "shown", "8:00 AM", from("8:00 AM"), "nothing owed"],
  ["shown, play on", moment({ phase: "live", shown: true, started: true }), "shown", "8:00 AM", from("8:00 AM"), "nothing owed"],
  ["a new draw saved over a shown sheet: from the new time, and players no longer have one", moment({ sheet: sheetOf([["9:00 AM", "aehb"], ["9:10 AM", "fic"], ["9:20 AM", "dgj"]]) }), "not-shown", "9:00 AM", from("9:00 AM"), "not published"],
  ["a shotgun, not shown", moment({ sheet: SHOTGUN }), "not-shown", "8:30 AM", from("8:30 AM"), "not published"],
  ["a shotgun, shown", moment({ sheet: SHOTGUN, shown: true }), "shown", "8:30 AM", from("8:30 AM"), "nothing owed"],
  ["two tees, not shown", moment({ sheet: TWO_TEES }), "not-shown", "8:00 AM", from("8:00 AM"), "not published"],
  ["shown, then a late entry: still shown", moment({ shown: true, fieldIds: field("abcdefghijk") }), "shown", "8:00 AM", from("8:00 AM"), "nothing owed"],
  ["made by hand, the 8:00 group empty: nobody goes at 8:00, so all say 8:10", moment({ phase: "ready", sheet: FIRST_EMPTY, fieldIds: field("efghij") }), "not-shown", "8:10 AM", from("8:10 AM"), "nothing owed"],
  ["made by hand, every group empty: nobody has a time", moment({ phase: "ready", sheet: ALL_EMPTY }), "not-shown", null, NO_TIMES, "nothing owed"],
  ["shown, and the whole 8:00 group withdrew: all say 8:10", moment({ shown: true, fieldIds: field("efghij") }), "shown", "8:10 AM", from("8:10 AM"), "nothing owed"],
  ["a league week with no sheet: none has one to give", moment({ family: "league", sheet: null }), "no-groups", null, null, "nothing owed"],
  ["a cup session with no sheet: none has one to give", moment({ family: "teamCup", sheet: null }), "no-groups", null, null, "nothing owed"],
  ["a league week the club saved a sheet for, not shown", moment({ family: "league" }), "not-shown", "8:00 AM", null, "not published"],
  ["a cup session the club showed a sheet for", moment({ family: "teamCup", shown: true }), "shown", "8:00 AM", null, "nothing owed"],
  ["a knockout nobody made a sheet for, setting up", moment({ family: "knockout", phase: "ready", sheet: null }), "no-groups", null, null, "nothing owed"],
];

describe("ONE ANSWER: Tee times & draw, Home's Times line and What's next, asked of their own rules", () => {
  it.each(STATES)("%s", (_says, m, key, first, home, whatsNext) => {
    const a = threeAnswers(m);
    expect({ key: a.state.key, first: a.state.firstOff?.time ?? null, whatsNext: a.whatsNext }).toEqual({ key, first, whatsNext });
    if (home === null) expect(a.home).toBeNull();
    else expect(a.home?.startsWith(home), `Home says "${a.home}"`).toBe(true);
  });

  it("whatever the state, no two of the three disagree about a time, or about whether players can see it", () => {
    for (const [says, m] of STATES) {
      const a = threeAnswers(m);
      const time = a.state.firstOff?.time;
      if (a.home !== null) expect(a.home, says).toContain(time ?? "no tee times yet");
      if (a.whatsNext === "no tee times") expect(time, says).toBeUndefined();
      if (a.state.key === "shown") expect(a.whatsNext, says).toBe("nothing owed");
      if (a.whatsNext === "not published") expect(a.job.action, says).toBe(publishTimesAct("Round 1"));
    }
    expect(STATES.map(([, , key]) => key).filter((k, i, all) => all.indexOf(k) === i).sort(), "CONTROL: every state is in the table").toEqual(Object.keys(SHEET_WORDS.state).sort());
  });

  it("Home is handed the sheet as it is played, so a group that has all withdrawn gives it no time", () => {
    expect(readSource("src/lib/services/publish-lines.ts")).toContain("teeSheetAsPlayed(");
  });
});

describe("three rounds: the state is of the round asked", () => {
  // Round 1 played today, Round 2 tomorrow saved and not shown, Round 3 the day after not drawn.
  const SUNDAY = "2026-11-08";
  const rounds = {
    r1: { type: STROKE, sheet: THREE, shown: true, fieldIds: TEN, day: SATURDAY, cardsIn: TEN },
    r2: { type: STROKE, sheet: sheetOf([["10:00 AM", "jihg"], ["10:10 AM", "fed"], ["10:20 AM", "cba"]]), shown: false, fieldIds: TEN, day: SUNDAY, cardsIn: field("") },
    r3: { type: STROKE, sheet: null, shown: false, fieldIds: TEN, day: "2026-11-09", cardsIn: field("") },
  };
  const now = at(17, 0);
  const ask = (id: keyof typeof rounds) => {
    const r = rounds[id];
    const s = sheetStateOf({ type: r.type, sheet: r.sheet, shown: r.shown, fieldIds: r.fieldIds });
    return [s.key, s.firstOff?.time ?? null, groupsStarted({ sheet: r.sheet, shown: r.shown, fieldIds: r.fieldIds, day: r.day, now, cardsIn: r.cardsIn }).started];
  };

  it("Round 1 shown and all 3 groups started, Round 2 saved and not shown, Round 3 not drawn, in whatever order they are opened", () => {
    const expected = { r1: ["shown", "8:00 AM", 3], r2: ["not-shown", "10:00 AM", 0], r3: ["not-drawn", null, 0] } as const;
    for (const order of [["r1", "r2", "r3"], ["r3", "r1", "r2"], ["r2", "r3", "r1"], ["r1", "r1", "r3"]] as const) {
      for (const id of order) expect(ask(id), `${order.join(" ")}: ${id}`).toEqual(expected[id]);
    }
  });

  it("the facts are one round's, so there is no list of rounds in the rule to pick the wrong one from", () => {
    const src = readSource("src/lib/domain/sheet-state.ts");
    expect(src).not.toMatch(/nextUnplayed|\brounds\b|\bstages\b/);
    expect(src, "and no clock of its own").not.toMatch(/new Date|Date\.now|clubToday|clubWallClock|clubDay/);
    expect(src, "CONTROL: it is the rule that was read").toContain("export function sheetStateOf(");
  });
});
