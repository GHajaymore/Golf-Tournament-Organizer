import { keepsDataForever, PLANS, PAR_ROUND_WINDOW_DAYS, PAR_LIFESPAN_DAYS } from "../plans";
import { clubDayBegins, clubToday } from "./club-clock";
import { addDays } from "./round-dates";

/**
 * DOES COMPLETING THIS TOURNAMENT DELETE IT?
 *
 * Ajay, 2026-09-29: on the Free plan a tournament's data is wiped the moment
 * it is closed, and the terms apply to NEW clubs only. Kept pure and apart from
 * anything that deletes, for the reason `retention.ts` gives: this decides what
 * gets destroyed, so it must be provable on its own.
 *
 * Every condition must hold, and each one fails SAFE (towards keeping):
 *   - the club is held to the published terms (`planTermsApply`). An existing
 *     club is grandfathered, and a club with no subscription row is treated
 *     as grandfathered too, never as new;
 *   - its plan does not keep data (`keepsDataForever` false, so Free only);
 *   - it is a tournament, not a casual round. A quick round has its own 24-hour
 *     expiry (`round-expiry.ts`) and is not what this rule is about;
 *   - nobody has put an explicit hold on it (`retainUntil` in the future). A
 *     hold only ever extends, the same rule `retentionDecision` keeps;
 *   - it is not in a lapsed paid club's archive (`archivedAt`, 2026-10-21).
 *     Those were never Par's tournaments, and follow the archive's own
 *     twelve months (`domain/club-archive.ts`). REQUIRED, so every caller
 *     says whether it asked.
 */
export interface CloseTermsInput {
  planTermsApply: boolean | null | undefined;
  plan: string | null | undefined;
  shape: string;
  retainUntil?: Date | null;
  archivedAt: Date | null;
}

/**
 * THE PLAN KEYS WHOSE TOURNAMENTS ARE DELETED — every plan that does not keep
 * data (Par, today). Derived so the sweep's `where` and `wipesOnClose` cannot
 * name different plans.
 */
export const PLANS_THAT_DELETE: string[] = Object.values(PLANS)
  .filter((p) => !keepsDataForever(p.key))
  .map((p) => p.key);

export function wipesOnClose(input: CloseTermsInput, now: Date = new Date()): boolean {
  if (input.planTermsApply !== true) return false;
  if (input.archivedAt) return false;
  if (keepsDataForever(input.plan ?? "free")) return false;
  if (input.shape === "match") return false;
  if (input.retainUntil && now.getTime() < new Date(input.retainUntil).getTime()) return false;
  return true;
}

/**
 * A PAR TOURNAMENT IS A ONE-OFF (Ajay, 2026-09-29), and the rule has to hold
 * whether or not anybody presses Complete:
 *
 *   - its rounds fall within ROUND_WINDOW_DAYS of each other — a weekend, a
 *     rain delay, a two-day outing; a season of weekly rounds is Birdie;
 *   - it closes LIFESPAN_DAYS after its golf began, whatever happens after.
 *
 * The clock starts at the FIRST golf and is never extended. The first draft
 * counted from the LAST score, and a club entering one score a week would have
 * kept it alive for ever — activity must not buy time.
 */
// One source for both numbers: `retentionNotice` in plans.ts says them too.
export const ROUND_WINDOW_DAYS = PAR_ROUND_WINDOW_DAYS;
export const LIFESPAN_DAYS = PAR_LIFESPAN_DAYS;
const DAY = 24 * 3600 * 1000;

/**
 * A calendar day moved by whole days — calendar arithmetic, never 24-hour blocks (a club's day can be 23 or 25 hours).
 * The one calendar shift the app has (`addDays`, round-dates), never a day cut off an ISO timestamp.
 */
const dayPlus = (day: string, days: number): string => addDays(day, days);

/**
 * THE CLUB'S DAY THE GOLF BEGAN, from what can be seen: the earliest round date
 * whose day has come AT THE CLUB, or the club's day on which a result was first
 * seen (`resultSeenAt`, the sweep's own clock — no result table carries a
 * timestamp). Null while neither has happened: a tournament with nothing played
 * has nothing to close.
 *
 * A DAY, and the club's (P1, 22 Dec 2026): it was midnight in London, so a club
 * west of London lost its tournament while its fourteenth day was still running.
 * The zone and the instant are REQUIRED: this decides what the sweep destroys.
 */
export function golfBeganOn(
  roundDates: readonly string[],
  resultSeenAt: Date | null,
  timeZone: string | null | undefined,
  now: Date,
): string | null {
  const today = clubToday(timeZone, now);
  const days = [
    ...roundDates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= today),
    ...(resultSeenAt ? [clubToday(timeZone, resultSeenAt)] : []),
  ].sort();
  return days[0] ?? null;
}

/**
 * Anything entered at all in a stored hole list — a stroke count, or a match
 * hole's "A", "B" or "H". The first draft looked for a DIGIT, and a match
 * stores its holes as letters, so a match-play Par tournament with undated
 * rounds would never have started its clock: a loophole in the rule itself.
 */
export function holesEntered(json: string): boolean {
  try {
    const raw: unknown = JSON.parse(json);
    return Array.isArray(raw) && raw.some((v) => v !== null && v !== "" && v !== undefined);
  } catch {
    return false;
  }
}

/**
 * When a tournament whose golf began on the club's day `beganOn` closes: once the club's day LIFESPAN_DAYS on has
 * begun. Played first on day D, it is there for the whole of D+13 and goes at the club's midnight that begins D+14,
 * the day the dashboard names ("it closes on D+14 and is deleted then").
 */
export function closesAtFrom(beganOn: string, timeZone: string | null | undefined): Date {
  return clubDayBegins(timeZone, dayPlus(beganOn, LIFESPAN_DAYS));
}

/**
 * THE INSTANT A STORED CLOSING MOMENT IS DELETED: the start of the club's day it names, read the same way for every
 * row. A clock stamped by this file is already a club's midnight, and is its own answer. One stamped before 22 Dec 2026
 * is an instant somewhere inside a day (midnight in London, or 15 x 24 hours after a press), and is read as the club's
 * day AFTER the one it fell in — never earlier than it was stored, so the cure only ever keeps a tournament longer.
 * Asked by the sweep (what it deletes) and by every sentence naming the day (what the club is told), so the two cannot
 * name different days.
 */
export function parDeletionBegins(closesAt: Date, timeZone: string | null | undefined): Date {
  return clubDayBegins(timeZone, dayPlus(clubToday(timeZone, new Date(closesAt.getTime() - 1)), 1));
}

/**
 * COMPLETING A PAR TOURNAMENT KEEPS IT, READ-ONLY, FOR 15 DAYS (Ajay, 2026-10-21: "keep it for
 * 15 days"). It used to be deleted the moment it was completed — at prize-giving, with the link
 * the members had just been sent and the settle-up of who owes whom going with it.
 *
 * Completing stamps `closesAt`, and the daily sweep deletes on that date, as it already does for the
 * 14-day lifespan. Read-only meanwhile: a completed tournament is closed.
 *
 * FIFTEEN WHOLE CLUB DAYS (Golf Product Lead, 22 Dec 2026): completed on the club's day C, it is kept
 * through the whole of C+15 and deleted on C+16, the day the screen names. Fifteen times 24 hours from
 * the press took up to a day off the promise for a club completing in the evening west of London.
 */
export const KEPT_AFTER_COMPLETE_DAYS = 15;

/**
 * When a Par tournament completed at the instant `now` closes: the club's midnight that begins the day
 * KEPT_AFTER_COMPLETE_DAYS + 1 after the club's day of completing, and never earlier than a clock
 * already running (`existing`, the 14-day lifespan). The zone and the instant are REQUIRED.
 *
 * It needs no cap because it happens once: a completed Par tournament is READ-ONLY and cannot be
 * reopened (`reopenRefusal`) — a first draft capped it instead, and its own test showed that
 * reopening and completing again still bought fifteen days each time.
 */
export function closesAtOnComplete(existing: Date | null | undefined, timeZone: string | null | undefined, now: Date): Date {
  const fifteen = clubDayBegins(timeZone, dayPlus(clubToday(timeZone, now), KEPT_AFTER_COMPLETE_DAYS + 1));
  if (!existing) return fifteen;
  return fifteen.getTime() > new Date(existing).getTime() ? fifteen : new Date(existing);
}

/**
 * Why a completed tournament cannot be reopened, or null when it can. On the Par terms it is kept
 * read-only until it is deleted; reopening it would be a way round the fifteen days. The sentence names
 * the DAY IT IS DELETED ("deleted on"), so "until" never has to be guessed (Golf Product Lead, 22 Dec 2026).
 */
export function reopenRefusal(input: CloseTermsInput, deletedOnInWords: string | null): string | null {
  if (!wipesOnClose(input)) return null;
  // The day comes worded already, in the club's own way (`formatDay`): this file has no locale.
  const deleted = deletedOnInWords ? `is deleted on ${deletedOnInWords}` : "is then deleted";
  return `This tournament is completed and read-only, and ${deleted}. Move to a paid plan to reopen it or keep it.`;
}

/** A calendar day as a count of days, or null for an empty or unreadable one. */
const dayNumber = (d: string): number | null => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T00:00:00Z`).getTime() / DAY : null);

/**
 * How many days lie between the first and the last of these (`yyyy-mm-dd`): a Saturday and the next one are 7. Empty and
 * unreadable ones are left out, and fewer than two days span nothing.
 */
export function spanInDays(dates: readonly string[]): number {
  const days = dates.map(dayNumber).filter((n): n is number => n !== null);
  return days.length < 2 ? 0 : Math.max(...days) - Math.min(...days);
}

/**
 * Refuses a round date outside the window the other rounds set. Null when it
 * fits. Dates are `yyyy-mm-dd`; an empty or unreadable one is not refused
 * here, because an undated round is not a date outside anything.
 */
export function roundWindowRefusal(date: string, otherDates: readonly string[]): string | null {
  if (dayNumber(date) === null || spanInDays([date, ...otherDates]) <= ROUND_WINDOW_DAYS) return null;
  return `On the ${PLANS.free.name} plan a tournament's rounds fall within ${ROUND_WINDOW_DAYS} days. A season needs a paid plan.`;
}

/**
 * WHY A CASUAL ROUND CANNOT BE KEPT, or null when it can.
 *
 * On the Par terms a casual round keeps its 24 hours (2026-09-29): one press
 * to keep it for ever was a way round "Par keeps nothing", and a kept round
 * could be grown into a whole tournament the sweep and the limit never count.
 * The ONE answer, read by `keepRound` (the refusal), `expiryNotice` (the
 * sentence) and the banner (the button), so the screen cannot offer a keep the
 * action refuses.
 */
export function casualKeepRefusal(
  sub: { plan: string; planTermsApply: boolean } | null | undefined,
): string | null {
  if (sub?.planTermsApply !== true || keepsDataForever(sub.plan)) return null;
  return `On the free ${PLANS.free.name} plan a casual round is kept for 24 hours. Upgrade to ${PLANS.society.name} to keep it for good.`;
}

/**
 * What the organizer is told before they complete a tournament on the Par terms. Completing no
 * longer deletes it on the spot (Ajay, 2026-10-21): it stays open to view, read-only, for
 * KEPT_AFTER_COMPLETE_DAYS, and is deleted after that. Worded with the terms draft's own sentence.
 */
export const WIPE_ON_CLOSE =
  `On the free ${PLANS.free.name} plan, a completed tournament's board, results and settle-up stay open to view, read-only, for ${KEPT_AFTER_COMPLETE_DAYS} days. ` +
  "After that it is deleted for good — entries, cards, results, prizes and money. Download anything you want to keep from Reports before then, or move to a paid plan to keep it.";
