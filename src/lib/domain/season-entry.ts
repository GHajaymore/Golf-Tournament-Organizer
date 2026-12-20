import { isMatch } from "../tournament-shape";
import { seasonOf, type SeasonWindow } from "./club-season";

/**
 * MAY THIS TOURNAMENT COUNT FOR THIS SEASON, AND WHAT A COPY IS ASKED ABOUT IT.
 *
 * Two doors write `Event.seriesId`: Seasons & honours (`setEventSeries`) and a copy (`cloneEvent`). Both ask
 * `seasonEntryRefusal`, so a round refused at one is refused at the other in the same words.
 *
 * A COPY ASKS (journey decision 10a). It dropped its season on purpose and said nothing, so a medal copied in a running
 * season counted for nothing and nobody was told. It is still never carried silently: the question is asked where the
 * copy is made, with the original's own answer offered first.
 *
 * A SEASON HAS NO DATES OF ITS OWN. Its days are the club's own seasons (`seasonOf`, the one rule) its tournaments
 * already fall in, from the first to the last. A season with no dated tournament yet holds any day.
 *
 * Pure: the form and the action read the same file.
 */

/** A season as a copy is asked about it. */
export interface CopySeason {
  id: string;
  name: string;
  /** "active", or "complete" once it is finished. */
  status: string;
  /** The first and last day a tournament already in it starts; "" while none has a day. */
  first: string;
  last: string;
}

/** What the form is told about one tournament that may be copied. */
export interface CopySeasonAsk {
  /** The club's own season, which decides what year a day is in. */
  window: SeasonWindow;
  /** The season the original counts for, or "". */
  original: string;
  /** The club's seasons still running, and the original's own whatever its state. */
  seasons: CopySeason[];
}

export interface CopySeasonQuestion {
  /** The seasons the copy could count for. Empty: nothing to ask. */
  seasons: CopySeason[];
  /** The answer offered first: a season's id, "" for no season, null when the original's own answer cannot be given again. */
  offered: string | null;
  /** Why the original's season is not on offer, in words. */
  why: string;
}

const finished = (s: Pick<CopySeason, "status">) => s.status === "complete";

/** Why a tournament of this shape may not join this season, or null. `season` is null when the club has no such season. */
export function seasonEntryRefusal(ask: { shape: string; season: Pick<CopySeason, "name" | "status"> | null }): string | null {
  if (isMatch(ask.shape)) return "A quick round isn't part of a season — it's one game, and it deletes itself.";
  if (!ask.season) return "Season not found.";
  if (finished(ask.season)) return `${ask.season.name} is finished. Reopen it before adding rounds.`;
  return null;
}

/** Whether a day falls in the years this season's own tournaments are in. No day, or not a day: no. */
function holds(s: CopySeason, day: string, window: SeasonWindow): boolean {
  const at = seasonOf(day, window);
  if (!at) return false;
  const first = seasonOf(s.first, window);
  const last = seasonOf(s.last, window);
  return !first || !last || (at.key >= first.key && at.key <= last.key);
}

/** "2026", or "2025 to 2026" for a season that has run over more than one. */
function yearsOf(s: CopySeason, window: SeasonWindow): string {
  const first = seasonOf(s.first, window)?.label ?? "";
  const last = seasonOf(s.last, window)?.label ?? "";
  return first === last ? first : `${first} to ${last}`;
}

export function copySeasonQuestion(ask: CopySeasonAsk | undefined, day: string): CopySeasonQuestion {
  const at = ask ? seasonOf(day, ask.window) : null;
  if (!ask || !at) return { seasons: [], offered: "", why: "" };
  const seasons = ask.seasons.filter((s) => !finished(s) && holds(s, day, ask.window));
  const original = ask.seasons.find((s) => s.id === ask.original);
  if (!original) return { seasons, offered: "", why: "" };
  if (seasons.includes(original)) return { seasons, offered: original.id, why: "" };
  const why = finished(original)
    ? `The original counts for ${original.name}, which is finished.`
    : `The original counts for ${original.name}, whose tournaments are in ${yearsOf(original, ask.window)}, and this day is in ${at.label}.`;
  if (seasons.length > 0) return { seasons, offered: null, why };
  return {
    seasons,
    offered: "",
    why: `The copy will count for no season. ${why}${finished(original) ? "" : " If it should count, add the copy on Seasons & honours."}`,
  };
}

/** The answer the form holds: what was pressed while it can still be given, else the one offered first. */
export function openingAnswer(question: CopySeasonQuestion, pressed: string | undefined): string | null {
  if (pressed === "" || question.seasons.some((s) => s.id === pressed)) return pressed!;
  return question.offered;
}

/** What is still to say before the copy can be made, or "". */
export function askBeforeCopy(question: CopySeasonQuestion, answer: string | null): string {
  if (question.seasons.length === 0 || answer !== null) return "";
  return question.seasons.length === 1
    ? `Say whether the copy counts for ${question.seasons[0].name}.`
    : "Say which season the copy counts for.";
}

/** What the copy will do, in one line, read before the button is pressed. "" when there is no season in it at all. */
export function copyCountsWords(ask: CopySeasonAsk | undefined, question: CopySeasonQuestion, answer: string | null): string {
  if (!ask || question.seasons.length === 0 || answer === null) return question.why;
  const original = ask.seasons.find((s) => s.id === ask.original);
  const chosen = question.seasons.find((s) => s.id === answer);
  if (chosen && chosen === original) return `The copy will count for ${chosen.name}, as the original does.`;
  if (!chosen && !original) return "The copy will count for no season, like the original.";
  return `The copy will count for ${chosen?.name ?? "no season"}. The original counts for ${original?.name ?? "no season"}.`;
}

/** The server's half of the same rule: why a copy on this day may not count for this season, or null. */
export function seasonDayRefusal(season: CopySeason, day: string, window: SeasonWindow): string | null {
  const at = seasonOf(day, window);
  if (!at) return `Pick the day the copy is played before it counts for ${season.name}.`;
  if (holds(season, day, window)) return null;
  return `This copy cannot count for ${season.name}: its tournaments are in ${yearsOf(season, window)}, and this day is in ${at.label}. Choose no season, or add the copy on Seasons & honours.`;
}

/** Home's line for the open tournament: what it counts for, or that it counts for none while a season could take it. */
export function homeSeasonWords(ask: CopySeasonAsk | undefined, day: string): string {
  const own = ask?.seasons.find((s) => s.id === ask.original);
  if (own) return `Counts for ${own.name}.`;
  return copySeasonQuestion(ask, day).seasons.length > 0 ? "Counts for no season." : "";
}
