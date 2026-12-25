import { isMatch } from "../tournament-shape";
import { seasonOf, seasonWindow, type SeasonWindow } from "./club-season";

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
 * A CLUB THAT NEVER SAVED ITS SEASON DATES IS ASKED, NOT TOLD (product ruling, 20 Dec 2026). Its years are then only the
 * calendar's, and a winter league copied into January was told it did not count. So there a day in another year rules no
 * running season out, and chooses none: the person does.
 *
 * Pure, and one answer: the form offers exactly the seasons `copySeasonRefusal` lets the action take.
 */

/** A season as a copy is asked about it. */
export interface CopySeason {
  id: string;
  /** As it is read: with its days after it where the club has another season of the same name (`copySeasonsFor`). */
  name: string;
  /** "active", or "complete" once it is finished. */
  status: string;
  /** The first and last day a tournament already in it starts; "" while none has a day. */
  first: string;
  last: string;
}

/** What the form is told about one tournament that may be copied. */
export interface CopySeasonAsk {
  /** The club's own season, which decides what year a day is in. Null: it has saved none (`savedSeasonWindow`). */
  window: SeasonWindow | null;
  /** The screen its season dates are set on, as this club's menu names it (`orgProfile(...).settingsLabel`). */
  settings: string;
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
  /** Why the original's own answer is not chosen, in words. */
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

/** The club's year a day is in: by its saved dates, else the calendar's. */
const yearAt = (day: string, window: SeasonWindow | null) => seasonOf(day, window ?? seasonWindow("", ""));

/** Whether a day falls in the years this season's own tournaments are in. No day, or not a day: no. */
function inItsYears(s: CopySeason, day: string, window: SeasonWindow | null): boolean {
  const at = yearAt(day, window);
  if (!at) return false;
  const first = yearAt(s.first, window);
  const last = yearAt(s.last, window);
  return !first || !last || (at.key >= first.key && at.key <= last.key);
}

/** "2026", or "2025 to 2026" for a season that has run over more than one. */
function yearsOf(s: CopySeason, window: SeasonWindow | null): string {
  const first = yearAt(s.first, window)?.label ?? "";
  const last = yearAt(s.last, window)?.label ?? "";
  return first === last ? first : `${first} to ${last}`;
}

/**
 * WHY A COPY ON THIS DAY MAY NOT COUNT FOR THIS SEASON, or null. The one answer: the form offers the seasons this refuses
 * nothing about, and `cloneEvent` asks it again of whatever was sent.
 */
export function copySeasonRefusal(ask: { shape: string; season: CopySeason | null; day: string; window: SeasonWindow | null }): string | null {
  const { season, day, window } = ask;
  const refused = seasonEntryRefusal(ask);
  if (refused || !season) return refused ?? "Season not found.";
  const at = yearAt(day, window);
  if (!at) return `Pick the day the copy is played before it counts for ${season.name}.`;
  // No season dates saved: the years are only the calendar's, and nothing is refused on them.
  if (window === null || inItsYears(season, day, window)) return null;
  return `This copy cannot count for ${season.name}: its tournaments are in ${yearsOf(season, window)}. This day is in ${at.label}. Choose no season, and you can add it later on Seasons & honours.`;
}

export function copySeasonQuestion(ask: CopySeasonAsk | undefined, day: string): CopySeasonQuestion {
  const at = ask ? yearAt(day, ask.window) : null;
  if (!ask || !at) return { seasons: [], offered: "", why: "" };
  // A casual round is never asked (`copySeasonsFor` leaves it out), so the shape rules nothing out here.
  const seasons = ask.seasons.filter((season) => copySeasonRefusal({ shape: "", season, day, window: ask.window }) === null);
  const original = ask.seasons.find((s) => s.id === ask.original);
  if (!original) return { seasons, offered: "", why: "" };
  const open = seasons.includes(original);
  if (open && inItsYears(original, day, ask.window)) return { seasons, offered: original.id, why: "" };
  const why = finished(original)
    ? `The original counts for ${original.name}, which is finished.`
    : `The original counts for ${original.name}, whose tournaments are in ${yearsOf(original, ask.window)}. This day is in ${at.label}.`;
  if (open) return { seasons, offered: null, why: `${why} If your season runs over the new year, set Season under Money in ${ask.settings}.` };
  if (seasons.length > 0) return { seasons, offered: null, why };
  return {
    seasons,
    offered: "",
    why: `The copy will count for no season. ${why}${finished(original) ? "" : " If it should count, you can add it later on Seasons & honours."}`,
  };
}

/**
 * The answer the form holds: what was pressed, while it can still be given and while the tournament it was given FOR is
 * still the one being copied; else the one offered first.
 */
export function openingAnswer(question: CopySeasonQuestion, pressed: { of: string; answer: string } | undefined, source: string): string | null {
  const given = pressed?.of === source ? pressed.answer : undefined;
  if (given === "" || question.seasons.some((s) => s.id === given)) return given!;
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

/** Home's line for the open tournament: what it counts for, or that it counts for none while a season could take it. */
export function homeSeasonWords(ask: CopySeasonAsk | undefined, day: string): string {
  const own = ask?.seasons.find((s) => s.id === ask.original);
  if (own) return `Counts for ${own.name}.`;
  return copySeasonQuestion(ask, day).seasons.length > 0 ? "Counts for no season." : "";
}
