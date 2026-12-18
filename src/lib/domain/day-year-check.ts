import { cleanIsoDate, daysBetween } from "./round-dates";

/**
 * "IS THAT THE YEAR YOU MEANT?" (S9, 12 Dec 2026). A first or last day more than 60 days in the past is nearly always the wrong year
 * (a phone's date wheel opens on last year, a keyboard sends 2025 for 2026). It is ASKED beside the box and never refused: a club
 * may log a past event, and the Save says nothing different. Only a day the person PICKED is asked about; the days the event already
 * holds are not, so an old event's Event details does not nag.
 *
 * `today` is the club's day, passed in (`docs/claude/club-clock.md`): never read from a clock here.
 */
export const YEAR_CHECK_AFTER_DAYS = 60;
export const YEAR_CHECK_WORDS = "Is that the year you meant?";

export function yearCheck(input: { today: string; day: string; kept: string }): string {
  const day = cleanIsoDate(input.day);
  const today = cleanIsoDate(input.today);
  if (!day || !today || day === input.kept) return "";
  const ago = daysBetween(day, today);
  return ago !== null && ago > YEAR_CHECK_AFTER_DAYS ? YEAR_CHECK_WORDS : "";
}
