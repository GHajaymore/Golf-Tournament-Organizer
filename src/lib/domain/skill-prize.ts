/**
 * THE SKILL PRIZES, by the words the committee typed. Beside `one-prize.ts`, which asks whether a line counts, and
 * `prize-line.ts`, which never says of "Nearest the pin — Ladies" that there is no such flight.
 */

/**
 * Whether a name reads as a SKILL prize rather than a placing one — the default
 * for a line typed by hand, which the organizer can switch on the row.
 *
 * Kept narrow on purpose. A wrong "skill" lets a player take two placing
 * prizes without anybody choosing it; a wrong "placing" is refused on the
 * screen, where the switch beside it is the remedy.
 */
export function looksLikeSkillPrize(category: string): boolean {
  // "Twos", never "two": "Day two winner" is a placing prize.
  return measuredOnTheCourse(category) || /\btwos\b|\bhole[\s-]in[\s-]one\b/.test(category.toLowerCase());
}

/** The skill prizes MEASURED on the course (nearest the pin, longest drive): no card decides one, unlike the twos. */
export function measuredOnTheCourse(category: string): boolean {
  const c = category.toLowerCase();
  return (
    /\b(nearest|closest)\b.*\b(pin|hole|flag)\b/.test(c) ||
    /\bkp\b|\bntp\b|\bctp\b/.test(c) ||
    /\b(longest|straightest)\s+(drive|putt)\b/.test(c) ||
    /\blong\s+drive\b/.test(c)
  );
}
