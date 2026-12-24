/**
 * How long a casual round is kept, and what may be swept away when it is not.
 *
 * A quick round is disposable by design. It is created in one screen, played
 * the same morning, and read once — and the app should not accumulate a
 * lifetime of "zz v Sam, Sunday" events between the tournaments somebody
 * actually runs. So a casual round carries an expiry and a tournament does
 * not.
 *
 * EVERYTHING HERE IS ABOUT MAKING A DELETION UNABLE TO REACH THE WRONG ROW.
 * That is not caution for its own sake: this is the only scheduled DELETE in
 * the product, it runs unattended against production, and a tournament it
 * removed would take its field, its cards, its money and its history with it,
 * with nobody watching and no way back. The rules are therefore:
 *
 *   1. An expiry is STORED, never inferred. `expiresAt` is set when the round
 *      is set up (`expiryFrom`) and moved on, never back, by a score reaching
 *      it (`scoreReachedTheRound`); every other row in the database has null. The condition is
 *      `expiresAt < now` and nothing else, so a tournament is unreachable even
 *      if every other part of the query is wrong. The rejected alternative —
 *      "delete anything with shape = 'match' older than a day" — reads a
 *      row's LIFETIME off a description of the GAME, and those come apart.
 *   2. It is CLEARABLE. `keepForever` sets it back to null, so a round worth
 *      keeping is one button away from permanent. A default that destroys
 *      something has to have an exit before it ships.
 *   3. The window is generous and stated. Nobody is told a round is kept for
 *      a day and then finds it gone in twenty hours.
 */

/**
 * How long a casual round lives.
 *
 * A day, measured from the LATER of when it was set up and when its last score
 * reached the club (Golf Product Lead, 22 Dec 2026): a round still being scored
 * is never taken from under its players, and a round nobody ever entered a
 * score on still goes a day after it was set up — the abandoned "let's play
 * Sunday" that never happened. Finishing is not the clock: a round nobody
 * finishes would never expire.
 *
 * A day is comfortably longer than the gap between setting a round up and
 * playing it, which is the case that must never lose data. Somebody arranging
 * a game more than a day ahead is doing something the round-expiry rule should
 * not silently punish, which is why `keepForever` exists.
 */
export const QUICK_ROUND_TTL_HOURS = 24;

const HOUR_MS = 60 * 60 * 1000;

/** When a round set up now should stop existing. */
export function expiryFrom(createdAt: Date): Date {
  return new Date(createdAt.getTime() + QUICK_ROUND_TTL_HOURS * HOUR_MS);
}

/**
 * Whether this row may be swept, given only what the row says.
 *
 * The whole rule, in one place, so the query and the screen cannot disagree
 * about what is about to happen. A row with no expiry is never expired — that
 * is the tournament case and it is checked FIRST, before anything about dates,
 * because a null compared against a date is the class of bug that quietly
 * answers "yes".
 */
export function isExpired(
  event: { expiresAt?: Date | null },
  now: Date = new Date(),
): boolean {
  const at = event.expiresAt;
  if (!at) return false;
  return at.getTime() <= now.getTime();
}

/**
 * How long is left, in whole hours, or null for a round that never expires.
 *
 * Rounded DOWN and floored at zero, so the screen never promises time that has
 * already gone. "1 hour left" on a round with fifty minutes on it is the
 * direction that loses somebody's card.
 */
export function hoursLeft(
  event: { expiresAt?: Date | null },
  now: Date = new Date(),
): number | null {
  const at = event.expiresAt;
  if (!at) return null;
  return Math.max(0, Math.floor((at.getTime() - now.getTime()) / HOUR_MS));
}

/**
 * What the player is told, before it happens rather than afterwards.
 *
 * Deliberately plain about the consequence — "deleted", not "archived" or
 * "cleared" — because those read as recoverable and this is not. The sentence
 * always names the way out, because a warning with no action attached is just
 * bad news.
 *
 * NO COUNTDOWN, and that is a correction rather than a simplification. The
 * first version said "deleted in about 7 hours", read straight off
 * `hoursLeft`, and it would have been a lie: the sweep runs once a day, so a
 * round that expires at 07:00 is not actually removed until the next pass.
 * Promising an hour the app cannot keep is worse than promising a day it can,
 * because the person who believes the precise version is the one who waits.
 *
 * `hoursLeft` is still the right reading of the COLUMN, and stays for anything
 * that wants it. It is just not what the player should be told.
 */
export function expiryNotice(hours: number | null, canKeep = true, keepRefusal: string | null = null): string {
  if (hours === null) return "";
  /**
   * SOMEBODY WHO CANNOT KEEP IT IS NOT SOLD AN UPGRADE (2026-10-04). The branch
   * below pitches the plan, which is the right remedy for the person who set
   * the round up and the wrong one for a partner who joined by its code: walked
   * at 393px, their own scorecard opened on "Upgrade to Birdie to keep it for
   * good" — a plan for a club they do not have, on a round they did not make.
   * Their remedy is the person who can, whatever that person then has to do.
   */
  if (!canKeep) {
    const ask = "Ask whoever set it up if you want the scores kept.";
    return hours <= 0
      ? `This round has passed its day and will be deleted shortly. ${ask}`
      : `This round is temporary — it's deleted once nobody has scored on it for about a day. ${ask}`;
  }
  /**
   * AND NOBODY IS TOLD TO KEEP A ROUND THAT CANNOT BE KEPT (2026-09-29). On the
   * Par terms a casual round keeps its 24 hours — `casualKeepRefusal` — so both
   * remedies below would be instructions that fail when followed. The remedy
   * that exists there is upgrading, and it is the one named.
   */
  if (keepRefusal) {
    return hours <= 0
      ? `This round has passed its day and will be deleted shortly. ${keepRefusal}`
      : `This round is temporary — it's deleted once nobody has scored on it for about a day. ${keepRefusal}`;
  }
  /**
   * The way out, worded for whoever is reading it.
   *
   * "Keep it to hold on to the scores" names a button only staff have — for a
   * casual round, whoever set it up. `keepRound` refuses everybody else and
   * says so, so telling the other three players to press it is an instruction
   * they cannot follow, about scores they are about to lose.
   *
   * They are still TOLD. Hiding the warning from the people whose scores are
   * going is the wrong half to hide: the button is the part they cannot use,
   * the sentence is the part they need. So the remedy becomes the one they
   * actually have, which is to ask the person who can.
   */
  const remedy = canKeep
    ? "Keep it to hold on to the scores."
    : "Ask whoever set it up to keep it if you want the scores.";
  if (hours <= 0) {
    return `This round has passed its day and will be deleted shortly. ${remedy}`;
  }
  return `This round is temporary — it's deleted once nobody has scored on it for about a day. ${remedy}`;
}

/**
 * The same warning in one line, for the casual round's one screen, where
 * `expiryNotice`'s full sentence sits behind the ⓘ. Same three readers, same
 * order, so the line and the sentence under it cannot disagree about who can
 * do what: the person who can keep it is not told to ask, and the person who
 * cannot is not shown a button.
 */
export function expiryShort(hours: number | null, canKeep = true): string {
  if (hours === null) return "";
  // SAYS WHAT HAPPENS, ACTIVELY. "Kept for a day only" was read as a
  // statement about something kept, not as a warning that the round goes
  // (Ajay: "dont understand this", 2026-10-06). "Deleted" is the word
  // `expiryNotice` already insists on, because it does not read as
  // recoverable.
  const when = hours <= 0 ? "Being deleted soon" : "Deleted after a day";
  // Whoever can keep it has the button beside this — Keep round, or See
  // plans on the Par terms — so the line is ONE line at 393px (measured: the
  // first wording wrapped to three). Whoever cannot has no button, so the
  // line carries their remedy itself.
  return canKeep ? `${when}.` : `${when} — ask whoever set it up to keep it.`;
}
