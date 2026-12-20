/**
 * WHAT A SIGN-IN COOKIE SAYS, AND WHEN IT STOPS BEING GOOD (2026-10-11; a length for each person, 2026-12-19).
 *
 * The cookie used to carry the signed user id and nothing else. So it was the
 * same string for one person for ever: every device they had ever signed in
 * on held an identical value, and nothing on the server could tell an old one
 * from a new one. Three things followed, none of them visible on any screen:
 *
 *   - the life the cookie claims was a request to the browser. A copy
 *     of the value — off a shared clubhouse PC, a backup, a proxy log — went
 *     on working after the browser had dropped it, with no end date;
 *   - signing out removed the cookie from that browser and revoked nothing;
 *   - RESETTING A PASSWORD ended nobody's session. That is the one moment a
 *     person is saying "somebody else may be in my account", and whoever was
 *     in it stayed in.
 *
 * So the value now carries WHEN it was issued, inside the signature, and, once
 * a visit has renewed it, when the person really signed in:
 *
 *   <user id>~<issued at>                       a sign-in
 *   <user id>~<signed in at>~<issued at>        the same one, renewed
 *
 * (both times in seconds, base 36) and the server holds it to three rules:
 *
 *   - it is good for as long as a sign-in lasts from the moment it was ISSUED,
 *     whatever the browser does. A player's lasts 30 days, club staff's seven
 *     (`sessionSecondsFor`), because staff hold other people's details;
 *   - it is good for 180 days from the moment the person SIGNED IN, however
 *     often it has been renewed since;
 *   - it is good only if it was issued at or after the person's
 *     `sessionsValidFrom` — a date a password reset moves to now, which ends
 *     every earlier sign-in at once, on every device.
 *
 * A value with one time in it was never renewed: it signed the person in when
 * it was issued. A value with none is a cookie from before October 2026, and is
 * refused.
 *
 * What this does NOT do: end one device's session when that device signs out
 * elsewhere, or a single session picked from a list. That needs a session
 * table. Signing out still removes the cookie from the browser it is pressed
 * in, and a reset is the way to end the rest.
 *
 * Pure — no clock of its own, no database — so every rule here is unit-tested.
 */

const DAY = 60 * 60 * 24;

/** How long a sign-in lasts from its issue: the cookie's own max-age, and what the server holds it to. */
export function sessionSecondsFor({ staff }: { staff: boolean }): number {
  return staff ? 7 * DAY : 30 * DAY;
}

/** The most a sign-in lasts from the day somebody really signed in, however often a visit has renewed it. */
export const SIGN_IN_LIMIT_SECONDS = 180 * DAY;

/** A sign-in is renewed once a day at most. */
const RENEW_AFTER_SECONDS = DAY;

/**
 * A renewed cookie is dated this much BEFORE the renewal was asked for, so a reset that lands while it is on its way
 * is later than it, and ends it, even when the reset was written by a server whose clock is a little behind.
 */
const RENEWAL_BACKDATE_SECONDS = 60;

/**
 * How far ahead of the server's clock an issue time may be. Two servers a few
 * seconds apart must not sign somebody out; a value dated next week is not a
 * clock difference.
 */
const CLOCK_SKEW_SECONDS = 5 * 60;

const seconds = (d: Date) => Math.floor(d.getTime() / 1000);

export interface HeldSession {
  userId: string;
  /** Seconds since the epoch. */
  issuedAt: number;
  /** When the person really signed in, seconds since the epoch. The same as `issuedAt` until a visit renews it. */
  startedAt: number;
}

/** The value to sign into a session cookie for this person, signing in now. */
export function sessionValue(userId: string, now: Date = new Date()): string {
  return `${userId}~${seconds(now).toString(36)}`;
}

/** The value for a sign-in somebody already has: whose it is, when they signed in, and when this cookie is issued. */
export function carriedSessionValue(held: HeldSession): string {
  return `${held.userId}~${held.startedAt.toString(36)}~${held.issuedAt.toString(36)}`;
}

/** This sign-in, renewed by a visit asked for at `asked`: the day they signed in stays what it was. */
export function renewedSession(held: HeldSession, asked: Date): HeldSession {
  return { ...held, issuedAt: seconds(asked) - RENEWAL_BACKDATE_SECONDS };
}

/** Is this sign-in old enough for a visit to renew it? */
export function dueForRenewal(held: HeldSession, now: Date): boolean {
  return seconds(now) - held.issuedAt >= RENEW_AFTER_SECONDS;
}

/** A time as the value holds it, or null for anything that is not one. */
function timeIn(stamp: string): number | null {
  if (!/^[0-9a-z]{1,12}$/.test(stamp)) return null;
  const at = parseInt(stamp, 36);
  return Number.isSafeInteger(at) && at > 0 ? at : null;
}

/**
 * Read a VERIFIED cookie value. Null for anything that is not a user id and an
 * issue time, with the sign-in time between them when it has been renewed —
 * including the bare user id an old cookie holds.
 */
export function readSessionValue(value: string | null | undefined): HeldSession | null {
  if (!value) return null;
  const parts = value.split("~");
  if (parts.length !== 2 && parts.length !== 3) return null;
  const userId = parts[0];
  const startedAt = timeIn(parts[1]);
  const issuedAt = timeIn(parts[parts.length - 1]);
  if (!userId || startedAt === null || issuedAt === null || startedAt > issuedAt) return null;
  return { userId, issuedAt, startedAt };
}

export type SessionRefusal = "expired" | "ended" | "not yet";

/**
 * Why a session that reads correctly is still not good, or null when it is.
 *
 *   expired   older than a sign-in lasts (`lasts`, from `sessionSecondsFor`), or
 *             180 days from the day the person signed in
 *   ended     issued before the person's cutoff — a password reset since
 *   not yet   dated in the future, which no sign-in of ours is
 *
 * The cutoff is compared by the SECOND, like the issue time: a reset signs the
 * person straight back in, and that new session is issued in the same second
 * the cutoff was moved to. Comparing milliseconds would end it at birth.
 */
export function sessionRefusal(
  held: HeldSession,
  sessionsValidFrom: Date | null | undefined,
  now: Date,
  lasts: number,
): SessionRefusal | null {
  const at = seconds(now);
  if (held.issuedAt > at + CLOCK_SKEW_SECONDS) return "not yet";
  if (at - held.issuedAt > lasts) return "expired";
  if (at - held.startedAt > SIGN_IN_LIMIT_SECONDS) return "expired";
  if (sessionsValidFrom && held.issuedAt < seconds(sessionsValidFrom)) return "ended";
  return null;
}
