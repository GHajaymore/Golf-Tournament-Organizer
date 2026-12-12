import { formatDeadline } from "../deadline";

/**
 * WHAT DOES NOT MOVE WHEN THE EVENT'S DAYS DO (F-1769-4, QA gate on #1769, 12 Dec 2026).
 *
 * Moving the first and last day moves the rounds with them (`moveRounds`). Two dates are the organizer's own and stay where
 * they were: the day entries close (`regDeadline`) and a knockout's "play by" dates (`knockout-play-by.ts`). Nothing said so,
 * so a club that moved a weekend a month later went on closing entries before the old weekend. This is the sentence named
 * beside the press; it MOVES NOTHING (the brief: name them, do not move them).
 *
 * "" when there is nothing to name, so a caller draws a line only when it has words.
 */
export function datesStayBehindWords(a: { regDeadline: string; hasKnockout: boolean; locale: string }): string {
  const closes = a.regDeadline.trim() ? formatDeadline(a.regDeadline, a.locale) : "";
  const parts: string[] = [];
  if (closes) parts.push(`entries still close on ${closes}`);
  if (a.hasKnockout) parts.push("the knockout's play-by dates stay as they are");
  if (parts.length === 0) return "";
  const said = parts.join(", and ");
  const where = closes && a.hasKnockout ? "Change them on Entries and Rounds & formats." : closes ? "Change it on Entries." : "Change them on Rounds & formats.";
  return `Moving the days does not move the other dates: ${said}. ${where}`;
}
