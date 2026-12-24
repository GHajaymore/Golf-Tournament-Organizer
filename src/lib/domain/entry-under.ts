import { halvedByAbsence } from "./absent-pair";
import type { CardCell } from "./card-write";
import { matchIsOver } from "./match";
import { MATCH_STANDS, entered, enteredByHand, holesIn, namesTheMatch, standsKey, type CardsUnder, type MatchStands } from "./match-started-from";
import { isWorkedFromCards, readResultOnly, workedFromCardsColumn } from "./result-only";

/**
 * AN ENTRY UNDER SCORES (19 Dec 2026): a match somebody entered is kept, and put back, by the club in one save.
 *
 * A result stood, 2&1. A score was typed over it by mistake and taken off again, and the result was gone: the cards had made
 * the match blank. The screens put it back by sending it again, and an answer lost, or another phone in between, made them
 * send it when nobody had pressed. So the club keeps it, on the match's own row (`Match.under`).
 *
 *  1. An entered match stands until a save puts a NEW SCORE on a stroke card (`newScore`). A save that changes nothing, or only
 *     takes scores off, stores its card and leaves the match alone.
 *  2. A new score goes over an entry only where the save names it, else nothing is written. A player's own card and a side's
 *     name nothing: over holes not finished they may, and over a finished result they may not.
 *  3. Then the entry is kept, with the cards exactly as they were before that save.
 *  4. When no card has a score that was not there when it was kept, the entry is put back by the same save, and waits for
 *     approval again (`putBack`).
 *  5. Any other write of the match ends what was kept. Only a correction of where it was played does not.
 *  6. Every answer carries the match as the club holds it (`heldAs`).
 *
 * It is read only while the holes written in its place are still the row's (`keptUnder`), so a writer that forgot rule 5 could
 * still bring nothing back over holes somebody entered. No database here: the club and the screens ask the same functions.
 *
 * A CONCESSION BENEATH A WON CARD IS KEPT IN THE SAME PLACE (24 Dec 2026), beside the entry or alone: `conceded`, the side that
 * conceded. What puts it there and what brings it back is `domain/concession-kept.ts`; here is only how it is written and read. Rule
 * 5 is not its rule: a tap, a card or a course writes it again with the new holes, and only what ends a concession leaves it out.
 */

/** The columns of an entry: what it said, and whose it was. */
export interface Entry {
  holes: string;
  resultOnly: string;
  forfeitedBy: string;
  absentSide: string;
  scoreStatus: string;
  enteredBy: string;
  enteredById: string;
  /** The side whose concession was kept beneath this entry when it was kept itself; absent for none. */
  conceded?: string;
}
/** A match's stroke cards: "A" and "B" between two players, `sideCardKey` between sides. A pick-up is a score, "P". */
export type MatchCards = Record<string, CardCell[]>;
export const sideCardKey = (teamId: string, playerId: string): string => `${teamId}/${playerId}`;

export interface EntryUnder {
  /** What went over it: scores on the cards, or holes tapped at the desk. */
  by: "cards" | "holes";
  entry: Entry;
  /** The cards as they were when it was kept, and never edited after. */
  cards: MatchCards;
  /**
   * The holes written in its place, as the row stores them. Null between the card's own save and the match being worked from
   * it: the row still holds the entry itself then, so a score taken off in that moment finds it.
   */
  over: string | null;
}

/** The row a ruling is made on. */
export interface RowHeld extends MatchStands {
  absentSide: string;
  enteredBy: string;
  enteredById: string;
  /** The match's write number, where the row was read with it (`domain/save-order.ts`). */
  writeNo?: number;
}
export const ROW_HELD = { ...MATCH_STANDS, absentSide: true, enteredBy: true, enteredById: true } as const;
/** The two sides a match is between: both empty between two players. */
export interface Sides {
  teamAId: string;
  teamBId: string;
}

const entryOf = (row: RowHeld): Entry => ({
  holes: row.holes,
  resultOnly: row.resultOnly,
  forfeitedBy: row.forfeitedBy,
  absentSide: row.absentSide,
  scoreStatus: row.scoreStatus,
  enteredBy: row.enteredBy,
  enteredById: row.enteredById,
  ...(concessionUnder(row) !== "" ? { conceded: concessionUnder(row) } : {}),
});
const store = (kept: EntryUnder): string => JSON.stringify(kept);

/** `Match.under` with this concession in it, beside the entry already there or alone. `over`: the holes that won the card, as stored. */
export function withConcession(under: string, conceded: string, over: string): string {
  if (conceded === "") return under;
  const entry: unknown = under === "" ? {} : JSON.parse(under);
  return JSON.stringify({ ...(entry as object), over, conceded });
}

/**
 * THE SIDE WHOSE CONCESSION IS KEPT BENEATH THIS MATCH'S WON CARD, or "". Read as an entry is: only while the holes it was kept under
 * are still the row's. A concession that stands on the row itself is `forfeitedBy`, and nothing is beneath it.
 */
export function concessionUnder(row: { holes: string; forfeitedBy: string; under: string }): string {
  if (!row.under || row.forfeitedBy) return "";
  try {
    const kept = JSON.parse(row.under) as { over?: unknown; conceded?: unknown } | null;
    // The match is not worked from its cards yet: the entry is on the row still, with what was beneath it.
    if (kept?.over === null) return keptUnder(row)?.entry.conceded ?? "";
    return kept?.over === row.holes && typeof kept.conceded === "string" ? kept.conceded : "";
  } catch {
    return "";
  }
}

/** What is left of `Match.under` when the entry in it ends and the concession does not. */
export const concessionAlone = (row: { holes: string; forfeitedBy: string; under: string }): string => withConcession("", concessionUnder(row), row.holes);

/** The same column with no concession in it: approved since, so nothing brings one back, the entry's own put aside by that card with it. */
export function withoutConcession(under: string): string {
  const kept = JSON.parse(under) as { conceded?: string; entry?: Entry };
  if (!kept.entry) return "";
  const forfeitedBy = kept.entry.forfeitedBy === kept.conceded ? "" : kept.entry.forfeitedBy;
  return JSON.stringify({ ...kept, conceded: undefined, entry: { ...kept.entry, conceded: undefined, forfeitedBy } });
}

const isCell = (v: unknown): v is CardCell => v === null || v === "P" || typeof v === "number";
function parsed(raw: string): EntryUnder | null {
  if (raw === "") return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== "object" || v === null) return null;
    const { by, entry, cards, over } = v as { by?: unknown; entry?: unknown; cards?: unknown; over?: unknown };
    if ((by !== "cards" && by !== "holes") || (over !== null && typeof over !== "string")) return null;
    if (typeof entry !== "object" || entry === null || typeof cards !== "object" || cards === null) return null;
    const e = entry as Record<string, unknown>;
    const text = (k: keyof Entry): string => {
      const value = e[k];
      if (typeof value !== "string") throw new Error(k);
      return value;
    };
    const lists = Object.entries(cards as Record<string, unknown>).map(([key, card]): [string, CardCell[]] => {
      if (!Array.isArray(card) || !card.every(isCell)) throw new Error(key);
      return [key, card];
    });
    return {
      by,
      over,
      cards: Object.fromEntries(lists),
      entry: {
        holes: text("holes"),
        resultOnly: text("resultOnly"),
        forfeitedBy: text("forfeitedBy"),
        absentSide: text("absentSide"),
        scoreStatus: text("scoreStatus"),
        enteredBy: text("enteredBy"),
        enteredById: text("enteredById"),
        ...(typeof e.conceded === "string" ? { conceded: e.conceded } : {}),
      },
    };
  } catch {
    return null;
  }
}

/** The entry kept under this match, or null: only while the holes on the row are still the ones written in its place. */
export function keptUnder(row: { holes: string; under: string }): EntryUnder | null {
  const kept = parsed(row.under);
  return kept !== null && row.holes === (kept.over ?? kept.entry.holes) ? kept : null;
}

/**
 * WHETHER A CARD HAS A SCORE IT DID NOT HAVE. The one place that says what "new" is: a hole with a score, or a pick-up, that is
 * not what that hole held before. A score taken off is not; one corrected is; one taken off, saved, and typed again is, because
 * the card it is compared with no longer had it.
 */
export function newScore(was: readonly CardCell[] | undefined, now: readonly CardCell[] | undefined): boolean {
  return (now ?? []).some((cell, i) => cell !== null && cell !== 0 && cell !== (was?.[i] ?? null));
}
const anyNewScore = (was: MatchCards, now: MatchCards): boolean => Object.keys(now).some((key) => newScore(was[key], now[key]));

/** Where each side has a score, from its cards. */
export function cardsUnderOf(cards: MatchCards, sides: Sides, total: number): CardsUnder {
  const between = sides.teamAId && sides.teamBId ? "sides" : "players";
  const of = (slot: "A" | "B", teamId: string): boolean[] => {
    const mine = Object.entries(cards).filter(([key]) => (between === "sides" ? key.startsWith(sideCardKey(teamId, "")) : key === slot));
    return Array.from({ length: total }, (_, i) => mine.some(([, card]) => newScore([null], [card[i] ?? null])));
  };
  return { between, a: of("A", sides.teamAId), b: of("B", sides.teamBId) };
}

/**
 * AN ENTRY BACK ON ITS ROW: as it was entered, by whoever entered it, and waiting for approval. The old sign-off is not restored,
 * the result going back identical or not: somebody signed it, and it was changed since. A dispute is nobody's approval, so a
 * disputed result is disputed still.
 *
 * `scoredAt` is now where the entry is over or conceded, or a result entered yesterday would read signed off by the clock the
 * moment it was back (`effectiveScoreStatus`). An unfinished match has none, as every other save of its holes leaves it: it is
 * nobody's result, and dated it read signed off a day later, and the players' next hole was refused. `startHole` is where
 * THESE holes are read from (`matchStartsFor`, asked of the entry's holes and not of the row's).
 */
export const putBack = (entry: Entry, now: Date, startHole: number) => ({
  holes: entry.holes,
  resultOnly: entry.resultOnly,
  forfeitedBy: entry.forfeitedBy,
  absentSide: entry.absentSide,
  enteredBy: entry.enteredBy,
  enteredById: entry.enteredById,
  scoreStatus: entry.scoreStatus === "disputed" ? "disputed" : "pending",
  scoredAt: entry.forfeitedBy !== "" || matchIsOver(holesIn(entry.holes), startHole) ? now : null,
  confirmedById: null,
  confirmedBy: "",
  attestedBy: "[]",
  under: withConcession("", entry.conceded ?? "", entry.holes),
});

/** What one card's save does to its match. `no`: nothing is written, and the answer says why. */
export type CardRuling =
  /** `signed`: signed off or disputed since the save read it. `result`, `holes`: an entry the save does not name. */
  | { may: "no"; why: "signed" | "result" | "holes" }
  /** The card only (`leave`), or the match worked from the cards after it (`work`). `under` is what the row keeps. */
  | { may: "yes"; then: "leave" | "work"; under: string }
  | { may: "yes"; then: "back"; entry: Entry };

/** RULES 1 TO 4, for one stroke card about to be saved: asked of the row and the cards as they are, with the row held. */
export function rulingOnACard(input: {
  row: RowHeld;
  sides: Sides;
  /** Every card of the match as stored, before this save. */
  cards: MatchCards;
  /** The card this save writes, and what it will hold. */
  key: string;
  now: CardCell[];
  total: number;
  startHole: number;
  /** The matches the save says it started from, as posted; undefined where the screen names none. */
  startedFrom: unknown;
  /** The match as the save was let write it (`standsKey`): a sign-off or a dispute since stands. */
  seen: string;
  /** "The match shown stands over these scores": store the card only. Only over an entry on the row, and only where it is named. */
  stands?: boolean;
}): CardRuling {
  const { row, sides, cards, key, now, total, startHole, startedFrom, seen } = input;
  if ((row.scoreStatus === "confirmed" || row.scoreStatus === "disputed") && standsKey(row) !== seen) return { may: "no", why: "signed" };
  const kept = keptUnder(row);
  const puts = newScore(cards[key], now);
  const named = startedFrom !== undefined && namesTheMatch(startedFrom, row.holes, total);
  // Of an entry already kept and still on the row, its own cards are asked: the ones stored since were put over it.
  const before = cardsUnderOf(kept?.over === null ? kept.cards : cards, sides, total);
  const finished = enteredByHand(row, before, startHole);
  const unnamed = !named && (finished || startedFrom !== undefined) && !halvedByAbsence({ ...row, ...sides });
  const refused: CardRuling = { may: "no", why: finished ? "result" : "holes" };

  if (kept?.by === "cards") {
    // The row still holds the entry until the match is worked, so a new score over it is asked the same question.
    const onTheRow = kept.over === null;
    if (onTheRow && input.stands === true && named) return { may: "yes", then: "leave", under: concessionAlone(row) };
    if (onTheRow && puts && unnamed) return refused;
    // Kept once: the cards are not taken again, or a score already over it would pass for one that was there before.
    return anyNewScore(kept.cards, { ...cards, [key]: now }) ? { may: "yes", then: "work", under: row.under } : { may: "yes", then: "back", entry: kept.entry };
  }
  const under = kept ? row.under : concessionAlone(row);
  // What the cards made, or nothing yet: worked again, whatever this save changes, so one that stopped before is finished.
  if (!entered(row, before)) return { may: "yes", then: "work", under: concessionAlone(row) };
  if (!puts) return { may: "yes", then: "leave", under };
  if (input.stands === true && named) return { may: "yes", then: "leave", under: concessionAlone(row) };
  if (unnamed) return refused;
  return { may: "yes", then: "work", under: store({ by: "cards", entry: entryOf(row), cards, over: null }) };
}

/**
 * WHAT A CARD'S SAVE LEAVES ON ITS MATCH'S ROW, written with the card: the entry kept; and, where it was ruled that the cards made
 * these holes, the mark that says so. A match stored before 19 Dec 2026 has no such mark, so its cards are asked; and once this
 * card is in they answer otherwise, for a hole whose score it took off. The ruling was made while they still said it, so it is
 * written down, and `underOnceWorked` reads it there. Whatever anybody enters in between writes holes or a mark of its own.
 */
export function leftOnTheRow(row: RowHeld, ruling: Extract<CardRuling, { then: "leave" | "work" }>): Pick<RowHeld, "under" | "resultOnly"> {
  const byTheCards = ruling.then === "work" && parsed(ruling.under) === null ? holesIn(row.holes) : [];
  const toMark = byTheCards.some((h) => h !== null) && !isWorkedFromCards(row);
  return { under: ruling.under, resultOnly: toMark ? workedFromCardsColumn(byTheCards) : row.resultOnly };
}

/**
 * MAY THE HOLES WORKED FROM THE CARDS BE STORED OVER THIS ROW, and what does it keep? Asked of the row again on every try: what
 * was entered, put back, signed off or cleared since the cards were read stands, and null is the answer.
 *
 * A concession beneath is not in the answer: whoever stores the holes asks `scoreOverConcession` what becomes of it.
 *
 * Over an entry that is kept they may, whatever its sign-off: the save that kept it was let write over it. A match halved by
 * absence while they were worked is the league's answer to a pair that was playing, so they may, and the halve is kept.
 */
export function underOnceWorked(input: {
  row: RowHeld;
  sides: Sides;
  cards: MatchCards;
  /** The holes as they will be stored. */
  holes: string;
  total: number;
  /** The matches this save may write over though they are signed (`standsKey`). */
  judged: ReadonlySet<string>;
}): string | null {
  const { row, sides, cards, holes, total, judged } = input;
  const kept = keptUnder(row);
  if (kept?.by === "cards" && kept.over === null) return store({ ...kept, over: holes });
  if ((row.scoreStatus === "confirmed" || row.scoreStatus === "disputed") && !judged.has(standsKey(row))) return null;
  if (kept?.by === "cards") return store({ ...kept, over: holes });
  if (halvedByAbsence({ ...row, ...sides })) return store({ by: "cards", entry: entryOf(row), cards: {}, over: holes });
  return entered(row, cardsUnderOf(cards, sides, total)) ? null : "";
}

/** What a tap card saved at the desk does to the match. The phones' taps keep nothing: they say what they read, not what they saw. */
export type TapRuling = { then: "leave" } | { then: "write"; under: string } | { then: "back"; entry: Entry };
export function rulingOnTappedHoles(row: RowHeld, sent: string, startedFrom: unknown, total: number): TapRuling {
  const blank = holesIn(sent).every((h) => h === null);
  const kept = keptUnder(row);
  if (kept?.by === "holes" && namesTheMatch(startedFrom, kept.entry.holes, total)) {
    return blank ? { then: "back", entry: kept.entry } : { then: "write", under: store({ ...kept, over: sent }) };
  }
  if (readResultOnly(row) === null) return { then: "write", under: "" };
  // A Final result has no hole to take off, so a card with none on it says nothing about it.
  return blank ? { then: "leave" } : { then: "write", under: store({ by: "holes", entry: entryOf(row), cards: {}, over: sent }) };
}

/** The match as the club holds it, in every answer to a save. `kept`: the entry that comes back when what went over it is taken off. */
export interface HeldMatch extends Pick<Entry, "holes" | "resultOnly" | "forfeitedBy" | "absentSide" | "scoreStatus"> {
  kept: (Pick<Entry, "holes" | "resultOnly" | "forfeitedBy" | "absentSide"> & { by: EntryUnder["by"]; cards: MatchCards }) | null;
  /** The number of the match shown here: what a page that takes this in has seen (`OrderAnswer`). */
  writeNo?: number;
}
export function heldAs(row: RowHeld): HeldMatch {
  const { holes, resultOnly, forfeitedBy, absentSide, scoreStatus } = row;
  const under = keptUnder(row);
  const kept = under && {
    holes: under.entry.holes,
    resultOnly: under.entry.resultOnly,
    forfeitedBy: under.entry.forfeitedBy,
    absentSide: under.entry.absentSide,
    by: under.by,
    cards: under.cards,
  };
  return { holes, resultOnly, forfeitedBy, absentSide, scoreStatus, kept, ...(row.writeNo !== undefined ? { writeNo: row.writeNo } : {}) };
}
