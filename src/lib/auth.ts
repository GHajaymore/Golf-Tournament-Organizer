import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { createHmac, timingSafeEqual, scryptSync, randomBytes, hkdfSync } from "node:crypto";
import { prisma } from "./db";
import { SECURE_COOKIES } from "./secure-cookies";
import { accessibleEvents, effectiveAccess } from "./services/access";
import { landingEvent } from "./domain/landing-event";
import {
  SIGN_IN_LIMIT_SECONDS,
  carriedSessionValue,
  dueForRenewal,
  readSessionValue,
  renewedSession,
  sessionRefusal,
  sessionSecondsFor,
  sessionValue,
  type HeldSession,
} from "./domain/session-token";
import { isClubStaff } from "./services/club-staff";
import { maySignInNow, signInsHeld } from "./services/signins-switch";

// Lightweight signed-cookie sessions plus scrypt password hashing (both
// Node built-ins, no external auth provider). Swap this module for
// Auth.js/OAuth in production without touching callers — the Session
// shape and createSession/getSession contract stay the same either way.

const COOKIE = "ng_session";
const PREVIEW_COOKIE = "ng_preview_player";
const ACTIVE_COOKIE = "ng_active_event";
const DEV_SECRET = "dev-secret";

/**
 * The cookie-signing key.
 *
 * Resolved per call rather than at module load, and deliberately not a
 * constant: `next build` runs with NODE_ENV=production and no AUTH_SECRET, so
 * a module-level throw would break the build rather than the deploy.
 *
 * A missing AUTH_SECRET in production used to fall through to a literal that
 * is published in this repository. Anyone reading it could mint an `ng_session`
 * for any user id and an `ng_play` for any player — the whole console, from a
 * public source file. Refusing to sign is the only safe answer: a deploy that
 * is missing its key must fail loudly at the first request, not run on a key
 * the internet already has.
 */
function secret(): string {
  const configured = process.env.AUTH_SECRET;
  if (configured) return configured;
  if (process.env.NODE_ENV === "production") {
    throw new Error("AUTH_SECRET is not set. Refusing to sign cookies with the development fallback.");
  }
  return DEV_SECRET;
}

// Session cookies must never travel over plain HTTP in production. Local dev
// runs on http://localhost, where `secure` cookies are rejected, so the flag
// is conditional rather than hard-coded — decided once, in `secure-cookies.ts`.

/**
 * Shared flags for every cookie this module sets. Each says how long the browser is asked to keep it: a sign-in for as long as
 * `sessionSecondsFor` says this person's lasts, which the server holds it to itself (`sessionRefusal`), because a max-age is a request.
 */
const COOKIE_OPTS = {
  httpOnly: true,
  sameSite: "lax",
  secure: SECURE_COOKIES,
  path: "/",
} as const;

/** Exported so the Round Code play session can sign its own cookie with the
 *  same secret and scheme, rather than growing a second implementation. */
export function sign(value: string): string {
  const mac = createHmac("sha256", secret()).update(value).digest("base64url");
  return `${value}.${mac}`;
}

/**
 * A keyed digest of a value, for binding a credential into a signed cookie
 * without putting the credential itself into it.
 *
 * Keyed rather than a plain hash because the values this is used on are drawn
 * from small alphabets — a Round Code is six characters — and an unkeyed digest
 * of one of those is a lookup table away from the code. The secret is not
 * exported for the same reason a raw hash is not enough.
 */
export function fingerprint(value: string): string {
  return createHmac("sha256", secret()).update(value).digest("base64url");
}

/**
 * A 32-byte key of its own for one job, derived from the app secret by HKDF
 * under a label (2026-11-13, the guest player link: one key finds a code's row,
 * another seals the code, a third hashes a browser). A key per label means a
 * value made for one job can never be replayed as another's, and the secret
 * itself still leaves this module only as a derivation.
 */
export function derivedKey(label: string): Buffer {
  return Buffer.from(hkdfSync("sha256", secret(), "", label, 32));
}

/**
 * A value signed under a key of ITS OWN (HKDF label, `derivedKey`), not the raw app secret that `sign` uses for the
 * session, guest and play cookies. A value signed for one job can then never be replayed as another's, whatever a
 * caller lets a visitor choose. Same shape as `sign` (`value.mac`), same constant-time check as `verify`.
 */
export function signUnder(label: string, value: string): string {
  const mac = createHmac("sha256", derivedKey(label)).update(value).digest("base64url");
  return `${value}.${mac}`;
}

export function verifyUnder(label: string, signed: string | undefined): string | null {
  if (!signed) return null;
  const idx = signed.lastIndexOf(".");
  if (idx < 0) return null;
  const value = signed.slice(0, idx);
  const a = Buffer.from(signed.slice(idx + 1));
  const b = Buffer.from(createHmac("sha256", derivedKey(label)).update(value).digest("base64url"));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return value;
}

export function verify(signed: string | undefined): string | null {
  if (!signed) return null;
  const idx = signed.lastIndexOf(".");
  if (idx < 0) return null;
  const value = signed.slice(0, idx);
  const mac = signed.slice(idx + 1);
  const expected = createHmac("sha256", secret()).update(value).digest("base64url");
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return value;
}

/** scrypt password hash, stored as "salt:hash" (both hex). */
export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPasswordHash(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const test = scryptSync(password, salt, 64);
  let real: Buffer;
  try {
    real = Buffer.from(hash, "hex");
  } catch {
    return false;
  }
  return test.length === real.length && timingSafeEqual(test, real);
}

// Re-exported so existing callers can keep importing Role from here; the
// definition lives with the access map in ./roles.
export type { Role } from "./roles";
import type { Role } from "./roles";

/**
 * Read and never written: one draw's layout, page and services are all handed the SAME session (`sessionThisDraw`), so a field
 * changed by one of them would be believed by every check after it. Make a new one instead.
 */
export interface Session {
  /**
   * The signed-in PERSON, from the User row. Always set.
   *
   * `accountId` below is per-event and is empty whenever the role came from
   * organization membership rather than an Account row, so it is not an
   * identity — it is a grant. Anything that has to name the person (a spend
   * budget, an audit line) keys on this; anything that describes their
   * standing in one tournament keys on that.
   */
  readonly userId: string;
  readonly accountId: string;
  readonly eventId: string;
  readonly name: string;
  readonly email: string;
  /** The account's real role. */
  readonly role: Role;
  /** Effective role after an optional admin "preview as player" toggle. */
  readonly viewRole: Role;
  /**
   * True when the event this browser had open has been DELETED (on another device, or by the free plan's sweep), so `eventId` is the
   * one that was left. The console's own screens say so and show the list (`requireEventSession`), never another event in its place.
   */
  readonly openEventDeleted?: boolean;
}

/**
 * Start a session for a person. Takes a User id — sessions are not tied to
 * any one tournament, so signing up before creating one is possible.
 *
 * Answers whether it made one. Two rules are checked HERE, where every session
 * is made, so a door added later is shut without knowing either; the actions
 * check first only to say why.
 *
 * `carryOn` is for a press that is not a sign-in but has to leave the browser
 * with no tournament open (deleting a club): the sign-in this browser holds is
 * written again with both its times as they were, so nothing is made newer, and
 * a browser that holds none of this person's gets none.
 */
export async function createSession(userId: string, { carryOn = false }: { carryOn?: boolean } = {}): Promise<boolean> {
  const who = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, emailVerifiedAt: true } });
  /**
   * NO SESSION FOR AN ADDRESS NOBODY HAS PROVED (2026-10-21). Access follows
   * the address — a roster row, a staff seat, an entry — so a session for an
   * address is that person's tournaments. Until this line anybody who typed an
   * invited address first became its owner. `emailVerifiedAt` is set by a code
   * typed back from the inbox or a reset finished from its emailed link
   * (`services/email-code.ts`); `the-session-asks-for-a-proved-address.test.ts`
   * holds every door to this function.
   */
  if (!who?.emailVerifiedAt) return false;
  // Sign-ins held until launch (sign-in-gate.ts).
  if ((await signInsHeld()) && !(await maySignInNow(who.email))) return false;
  const already = carryOn ? await heldHere() : null;
  if (carryOn && already?.userId !== userId) return false;
  // Who, and WHEN — see session-token.ts. The bare user id this used to sign
  // was one value per person for ever, with no end and no way to end it.
  const value = already ? carriedSessionValue(already) : sessionValue(userId);
  await writeSignIn(value, sessionSecondsFor({ staff: await isClubStaff(userId, who.email) }));
  const jar = await cookies();
  jar.delete(PREVIEW_COOKIE);
  jar.delete(ACTIVE_COOKIE);
  return true;
}

/** The one line that writes the session cookie, for a sign-in and for a renewal. */
async function writeSignIn(value: string, seconds: number): Promise<void> {
  const jar = await cookies();
  jar.set(COOKIE, sign(value), { ...COOKIE_OPTS, maxAge: seconds });
}

/** What this browser's session cookie says, read and not yet judged: `getSession` says whether it is good. */
async function heldHere(): Promise<HeldSession | null> {
  const jar = await cookies();
  return readSessionValue(verify(jar.get(COOKIE)?.value));
}

/** Is this browser's sign-in old enough for a visit to renew it? Reads the cookie and no row; the renewal judges the rest. */
export async function signInIsDueForRenewal(): Promise<boolean> {
  const held = await heldHere();
  return !!held && dueForRenewal(held, new Date());
}

/**
 * A VISIT KEEPS A PLAYER SIGNED IN (2026-12-19). Answers whether it renewed the sign-in. Called by `POST /api/keep-signed-in`,
 * and by the presses with which a player makes themselves staff: a casual round, a first tournament, a course added for either
 * (`createMatch`, `createTournament`, `importCourseFromDirectory`). Each makes them a club of their own, and from then on seven
 * days is how long theirs lasts, so each renews first, while they are still a player. Without it their own press asks them to
 * sign in on the next screen. Nobody else's press calls it: a player made staff by somebody else is asked to sign in again.
 *
 * Never `createSession`: this is not a sign-in. It keeps the day the person signed in, so 180 days from it is still the end; it
 * leaves the tournament they have open alone, because choosing another may be on its way at the same moment; and it writes
 * nothing for club staff, whose seven days are not renewed.
 *
 * THE CLOCK IS READ FIRST, before any row is. The new cookie is dated from that moment (`renewedSession`), so a password reset
 * or "Sign out everywhere" that lands at any point after it is the later of the two, and ends it.
 */
export async function renewSession(): Promise<boolean> {
  const asked = new Date();
  const held = await heldHere();
  if (!held || !dueForRenewal(held, asked)) return false;
  // The hold, the person, the cutoff and how long theirs lasts, by the one reader of all four.
  const session = await getSession();
  if (session?.userId !== held.userId) return false;
  const who = await prisma.user.findUnique({ where: { id: held.userId }, select: { email: true, emailVerifiedAt: true } });
  if (!who?.emailVerifiedAt) return false;
  if (await isClubStaff(held.userId, who.email)) return false;
  await writeSignIn(carriedSessionValue(renewedSession(held, asked)), sessionSecondsFor({ staff: false }));
  return true;
}

export async function destroySession(): Promise<void> {
  const jar = await cookies();
  jar.delete(COOKIE);
  jar.delete(PREVIEW_COOKIE);
  jar.delete(ACTIVE_COOKIE);
}

/**
 * Switch which tournament the organizer is managing (their events only). Kept for as long as a sign-in can last: a renewal does not
 * touch it, and signing in or out clears it.
 */
export async function setActiveEvent(eventId: string): Promise<void> {
  const jar = await cookies();
  jar.set(ACTIVE_COOKIE, sign(eventId), { ...COOKIE_OPTS, maxAge: SIGN_IN_LIMIT_SECONDS });
}

/** Admin-only preview of another role's view: "assistant" | "player" (anything else clears it). */
export async function setPreviewRole(previewRole: string): Promise<void> {
  const jar = await cookies();
  if (previewRole === "assistant" || previewRole === "player") {
    jar.set(PREVIEW_COOKIE, previewRole, { httpOnly: true, sameSite: "lax", secure: SECURE_COOKIES, path: "/" });
  } else {
    jar.delete(PREVIEW_COOKIE);
  }
}

/** The session worked out once for a draw of a screen. React's `cache` is one request's and nobody else's: never a `Map` here. */
const sessionThisDraw = cache(() => readSession());

/**
 * WHO IS ASKING, and which tournament they have open.
 *
 * Asked by the layout, the page, its title and the services under them, and worked out from nothing each time, more than
 * once on every screen (14 Dec 2026). One draw now does it once. An action, a route handler and a test are not a draw,
 * so there every call reads the account, the hold and the role as they stand.
 */
export async function getSession(): Promise<Session | null> {
  return sessionThisDraw();
}

async function readSession(): Promise<Session | null> {
  const jar = await cookies();
  const held = readSessionValue(verify(jar.get(COOKIE)?.value));
  if (!held) return null;
  const user = await prisma.user.findUnique({ where: { id: held.userId } });
  if (!user) return null;
  // Older than a sign-in lasts, or issued before this person last reset their
  // password: not a session, whatever the browser still holds.
  const now = new Date();
  if (sessionRefusal(held, user.sessionsValidFrom, now, sessionSecondsFor({ staff: false }))) return null;
  // Past the seven days club staff get, and good only for a player. Asked NOW and not when they signed in, so a player made
  // staff since is asked to sign in again; and asked only here, so a sign-in under seven days old costs no extra read.
  const pastStaffsDays = sessionRefusal(held, user.sessionsValidFrom, now, sessionSecondsFor({ staff: true })) !== null;
  if (pastStaffsDays && (await isClubStaff(user.id, user.email))) return null;
  // A session made before sign-ins closed is not honoured either.
  if (!(await maySignInNow(user.email))) return null;

  // A session belongs to a person, not to a tournament. Which tournament
  // they're currently working in is resolved separately — from the active-event
  // cookie if it's set, otherwise the newest one that is their own. Someone who
  // has signed up but has no tournaments yet gets a valid session with no
  // event; the app shell sends them to /choose to create or pick one.
  //
  // Access covers both explicit per-event roles and roles inherited from
  // organization membership, so a club admin reaches events their colleagues
  // created without being added to each one by hand.
  const accessible = await accessibleEvents(user.email);
  if (accessible.length === 0) {
    return {
      userId: user.id,
      accountId: "",
      eventId: "",
      name: user.name,
      email: user.email,
      role: "player",
      viewRole: "player",
    };
  }

  const activeEventId = verify(jar.get(ACTIVE_COOKIE)?.value);
  let current = activeEventId ? accessible.find((a) => a.eventId === activeEventId) : undefined;

  if (!current) {
    const events = await prisma.event.findMany({
      where: { id: { in: accessible.map((a) => a.eventId) } },
      select: { id: true, createdAt: true, status: true },
      orderBy: { createdAt: "desc" },
    });
    // Their own tournament being played now, not the club's newest — see
    // landing-event.ts.
    current = landingEvent(accessible, events) ?? accessible[0];
  }
  // Existence only, as `/choose` asks it: an event they were merely taken out of still exists, and is not described as deleted.
  const openEventDeleted =
    !!activeEventId &&
    current.eventId !== activeEventId &&
    !(await prisma.event.findUnique({ where: { id: activeEventId }, select: { id: true } }));

  const access = await effectiveAccess(user.email, current.eventId);
  const role: Role = access?.role ?? current.role;
  const preview = jar.get(PREVIEW_COOKIE)?.value;
  const viewRole: Role =
    role === "admin" && (preview === "assistant" || preview === "player") ? (preview as Role) : role;

  return {
    userId: user.id,
    accountId: access?.accountId ?? "",
    eventId: current.eventId,
    name: access?.name || user.name,
    email: user.email,
    role,
    viewRole,
    ...(openEventDeleted ? { openEventDeleted } : {}),
  };
}

// Screen-level permissions live in ./roles (SCREEN_ACCESS), shared by the
// sidebar and the server-side guards so the two can't drift apart.
