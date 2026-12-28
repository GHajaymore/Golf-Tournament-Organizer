/**
 * WHERE ONE ROUND'S TEE SHEET STANDS, ONE RULE, AND ITS WORDS (T1 of Tee times & draw, 28 Dec 2026). NO DIRECTIVE: pure.
 *
 * Of the round asked and no other. It reads no clock and no row, and it decides nothing another rule decides already:
 *
 *   whether a sheet is this kind of round's question   `asksTeeSheet`, asked of the type alone: a stroke round a cut feeds has
 *                                                       groups like any other
 *   who is still in a group, and who has none           `teeSheetAsPlayed`, `undrawnOn`
 *   which time comes first                              `minutesOfTeeTime`
 *   which groups have begun                             `slotLocks`, over the sheet as STORED, so the card of a player who has since
 *                                                       withdrawn still says that their group went out
 *
 * A GROUP WITH NOBODY IN IT IS NO GROUP: it is not counted, it has no first time to give, and it never starts.
 *
 * Whether the sheet may be changed is `teeSheetDoors`; a draw on the screen that nobody saved is `sheetStatusLine`.
 */
import { asksTeeSheet } from "../stage-types";
import { minutesOfTeeTime, teeSheetAsPlayed, undrawnOn, type TeeSheet, type TeeSheetGroup } from "./tee-sheet";
import { slotLocks } from "./tee-sheet-moves";

export type SheetStateKey = "no-groups" | "not-drawn" | "not-shown" | "shown";

/** Every word of the state, here and nowhere else. */
export const SHEET_WORDS: { state: Record<SheetStateKey, string>; times: (groups: number, first: string) => string; noTimes: string } = {
  // The new room (T2) changes this one line: "Saved, not published" becomes "Not published".
  state: { "no-groups": "Not drawn yet", "not-drawn": "Not drawn yet", "not-shown": "Saved, not published", shown: "Published" },
  times: (groups, first) => `${groups} groups, first off ${first}`,
  noTimes: "No tee times yet",
};

export interface SheetStateFacts {
  /** The round's `Stage.type`. */
  type: string;
  /** What is stored, read by `parseTeeSheet`; null while nothing is saved. */
  sheet: TeeSheet | null;
  /** `Stage.teeSheetPublished`. */
  shown: boolean;
  /** The round's field NOW (`sheetFieldFor`): entries, withdrawals, the week, the cut. */
  fieldIds: ReadonlySet<string>;
}

export interface SheetState {
  key: SheetStateKey;
  /** The groups somebody in the field is in. */
  groups: number;
  /** The earliest time of those, as it is written, and how many go then: a shotgun's is every group. */
  firstOff: { time: string; groups: number } | null;
  /** Of the field, in no group of the saved sheet; 0 while none is saved. */
  unplaced: number;
}

/** A group's time to compare by: the clock's, or the text itself where nobody can read it as one. */
const timeOf = (g: Pick<TeeSheetGroup, "time">): number | string => minutesOfTeeTime(g.time) ?? g.time;

/** THE GROUPS THAT GO OFF: those somebody is in, the earliest first. A time nobody can read goes last. */
export function groupsGoingOff(groups: readonly TeeSheetGroup[]): TeeSheetGroup[] {
  const at = (g: TeeSheetGroup) => minutesOfTeeTime(g.time) ?? 24 * 60;
  return groups.filter((g) => g.playerIds.length > 0).sort((a, b) => at(a) - at(b));
}

export function sheetStateOf(f: SheetStateFacts): SheetState {
  if (!f.sheet) return { key: asksTeeSheet({ type: f.type, cutEnabled: false }) ? "not-drawn" : "no-groups", groups: 0, firstOff: null, unplaced: 0 };
  const off = groupsGoingOff(teeSheetAsPlayed(f.sheet, f.fieldIds).groups);
  const [first] = off;
  return {
    key: f.shown ? "shown" : "not-shown",
    groups: off.length,
    firstOff: first ? { time: first.time, groups: off.filter((g) => timeOf(g) === timeOf(first)).length } : null,
    unplaced: undrawnOn(f.sheet, [...f.fieldIds]).length,
  };
}

/** "15 groups, first off 8:00 AM", or that there are no times yet. */
export function sheetTimes(s: SheetState): string {
  return s.firstOff ? SHEET_WORDS.times(s.groups, s.firstOff.time) : SHEET_WORDS.noTimes;
}

export interface StartedFacts extends Pick<SheetStateFacts, "sheet" | "shown" | "fieldIds"> {
  /** The round's own day, yyyy-mm-dd; "" for none. */
  day: string;
  /** The CLUB's day and clock (`clubWallClock`), told. */
  now: { day: string; minutes: number };
  /** Who has a card in for the round, as `slotLocksFor` reads it. */
  cardsIn: ReadonlySet<string>;
}

/**
 * "3 of 15 groups have started". On a sheet players were never shown the clock starts nobody, because nobody was told a time; only
 * a card in does (Golf's ruling 3, 28 Dec 2026). `slotLocks` is asked that by leaving the round's day out, which marks nobody by
 * the clock.
 */
export function groupsStarted(f: StartedFacts): { started: number; of: number } {
  if (!f.sheet) return { started: 0, of: 0 };
  const locks = slotLocks(f.sheet, { roundDay: f.shown ? f.day : "", now: f.now, cardsIn: f.cardsIn });
  // The same groups in the same places as the stored sheet, without those who have left the field.
  const going = teeSheetAsPlayed(f.sheet, f.fieldIds).groups.flatMap((g, i) => (g.playerIds.length > 0 ? [i] : []));
  return { started: going.filter((i) => i in locks).length, of: going.length };
}
