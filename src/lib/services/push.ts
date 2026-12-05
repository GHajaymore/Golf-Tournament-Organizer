import "server-only";
import webpush from "web-push";
import { cookies } from "next/headers";
import { prisma } from "@/lib/db";
import { SECURE_COOKIES } from "@/lib/secure-cookies";
import { ADMIN_EMAIL } from "@/lib/contact";
import { demoRefusesMessage } from "@/lib/services/demo-guard";
import { livePass } from "@/lib/services/player-link";
import { guestWhoKey, isGuestKey, playerOfGuestKey, whoKeysForEntry } from "@/lib/domain/messaging";
import { endpointFingerprint } from "@/lib/domain/push-device";

/**
 * Sending a web-push notification to a member, on every device they opted in on.
 *
 * The non-email rail (Ajay, 2026-09-24): tee times and other in-app news are
 * too last-minute for an inbox, so this pushes to the phone instead. It reaches
 * a member by EMAIL — the same identity the player screens resolve by — so one
 * send lights up every browser they subscribed from.
 *
 * Never throws, like `field-notify`: the thing the notice is about (a published
 * tee sheet, a moved place) is already true in the database, and a push that
 * bounces must not undo it. A subscription the push service has retired (410
 * Gone / 404) is deleted on the spot, so the table cannot fill with dead
 * endpoints.
 */

let configured: boolean | null = null;

/**
 * Wire the VAPID keys once, and remember whether we could.
 *
 * Unset keys are the ordinary state of a machine nobody has configured push on
 * — a fresh clone, a preview with no secrets — so this is a quiet skip, exactly
 * as the email senders treat a missing `RESEND_API_KEY`. Production sets
 * `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` in its env.
 */
function ensureConfigured(): boolean {
  if (configured !== null) return configured;
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  // Who a push service writes to about this sender: the operator's own address, which is read.
  const subject = process.env.VAPID_SUBJECT || `mailto:${ADMIN_EMAIL}`;
  if (!publicKey || !privateKey) {
    configured = false;
    return false;
  }
  webpush.setVapidDetails(subject, publicKey, privateKey);
  configured = true;
  return true;
}

export interface PushPayload {
  title: string;
  body: string;
  /** Where a tap lands. Defaults to the player home. */
  url?: string;
  /** Collapses repeats: a second push with the same tag replaces the first. */
  tag?: string;
  /**
   * A safety notice (play suspended): the service worker asks for a long
   * vibration and keeps it on screen until dismissed. See `public/sw.js`.
   */
  urgent?: boolean;
}

/**
 * HOW THE PUSH SERVICE IS ASKED TO CARRY IT (2026-11-14, safety sweep G-5).
 *
 *   "ordinary"     tee times, a cup's lineup: the library's defaults, unchanged
 *                  (normal urgency; held for a phone that is off for weeks)
 *   "play-status"  play suspended, and play resumed (Rule 5.7): HIGH urgency, so
 *                  Android's push service wakes a dozing phone for it rather
 *                  than batching it, and a life of hours rather than weeks:
 *                  long enough for a dead spot through a lightning hold
 */
export type PushDelivery = "ordinary" | "play-status";

/**
 * Three hours (the Tournament Director's review of #1134). A lightning hold
 * commonly lasts 45–90 minutes, and a player on a no-signal hole when the
 * hooter goes must still be told when the phone finds signal — half an hour
 * dropped exactly that push. "Yesterday's stop now" cannot arrive: suspend and
 * resume share one tag (`play-<event>`) and the same life, and resume is sent
 * later, so a queued suspension is always followed and replaced by its resume.
 */
export const PLAY_STATUS_TTL_SECONDS = 3 * 60 * 60;

export function sendOptionsFor(delivery: PushDelivery): { urgency: "high"; TTL: number } | undefined {
  return delivery === "play-status" ? { urgency: "high", TTL: PLAY_STATUS_TTL_SECONDS } : undefined;
}

/**
 * HOW LONG ONE SEND MAY TAKE (2026-11-14, the #1133 security review F-1).
 *
 * The callers await the sender: publish a tee sheet, move a round, suspend
 * play. A send with no limit let ONE slow host (a dead push service, or a URL a
 * link holder filed) hold the organizer's press until the function limit. A
 * real push service answers in well under a second; three seconds leaves room
 * for a cold TLS handshake and still bounds the press, and the sends run side
 * by side, so every real phone is sent to in the same three seconds. The same
 * idea as the browser's `PUSH_WAIT_MS` (`push-client.ts`): every wait has a
 * limit, after which the caller goes on. A timed-out send keeps its row (a
 * slow service is not a gone one) and is logged without its endpoint.
 */
export const PUSH_SEND_TIMEOUT_MS = 3000;

/**
 * HOW MANY PHONES ONE GUEST LINK MAY HOLD (F-1). A forwarded link turned on in
 * phone after phone, or a script filing URL after URL, would otherwise grow
 * without end, and every notice is sent to every row. Five is a person's phone,
 * tablet and a couple of browsers with room to spare; past it the OLDEST row
 * goes, so the phone turned on most recently is always reached.
 */
export const GUEST_PUSH_ROWS = 5;

/**
 * HOW MANY PHONES ONE ACCOUNT MAY HOLD (B58 R-1, the #1157 security review).
 * The guest's cap, for an address: the save is budgeted (`push-device`, ten a
 * quarter-hour), but a budget alone let one account file about 960 rows a day
 * without end, and every notice to that address opens a connection to each.
 * Ten is a person's phones, tablets and browsers with room to spare; past it
 * the OLDEST row goes, so the phone turned on most recently is always reached.
 */
export const ACCOUNT_PUSH_ROWS = 10;

/**
 * WHO A PRESS ON THE ALERTS SWITCH IS COUNTED AGAINST (`push-device`, F-1/F-3):
 * the guest's pass, or the account's address. Never the endpoint (the caller
 * writes it) and never the client address (a club's one wifi).
 */
export function pushDeviceBudgetKey(owner: { email: string; guest: { passId: string } | null }): string {
  return owner.guest ? `pass:${owner.guest.passId}` : `email:${owner.email.trim().toLowerCase()}`;
}

/**
 * A PHONE THAT CHANGES HANDS STOPS BEING THE FIRST PERSON'S (2026-11-14,
 * safety sweep G-4; a Security Lead hole as much as a safety one).
 *
 * A subscription is a device's, stamped with the address of whoever turned
 * alerts on. Signing out left it there, so the first person's "play is
 * suspended" and tee times went on landing on a phone they no longer held, and
 * the next person was told "alerts are on" and got nothing of their own.
 *
 *   Sign out             forgets THIS device for the person signing out: the
 *                        endpoint the browser sends, OR the one this browser's
 *                        `ng_push_here` cookie remembers (B47 part 5), each
 *                        matched with the session's own address, so a
 *                        stranger's endpoint matches nothing
 *   Sign out everywhere  forgets every device of theirs: it is for the phone
 *                        they no longer hold, and that phone cannot be asked
 *
 * Never throws: signing out must always finish. A failure is RETURNED, typed,
 * with the caller named (B47 part a), so the caller decides and the log says
 * whose press it was.
 */
export function pushEndpointFrom(raw: unknown): string {
  // A plain form posts FormData (the account and choose pages); a button passes the string.
  const value = typeof FormData !== "undefined" && raw instanceof FormData ? raw.get("pushEndpoint") : raw;
  return typeof value === "string" ? value.trim().slice(0, 2048) : "";
}

/** Whose press asked for devices to be forgotten: named in the log, never the address. */
export type PushForgetCaller = "sign out" | "sign out everywhere" | "password reset";

/**
 * WHAT A FORGET DID (B47 part a, 2026-12-05). It used to swallow a database
 * error and return nothing, so a sign-out everywhere that left every phone's
 * alerts standing read exactly like one that ended them. Now the caller is
 * told, and must say what it does about it.
 */
export type PushForgetResult = { ok: true; forgotten: number } | { ok: false; caller: PushForgetCaller; failure: string };

/**
 * A failure as a log may carry it: the error's class and Prisma's code, never
 * its message. Prisma prints the query's arguments into a validation error's
 * message, and here those are the person's address.
 */
export function pushFailureName(e: unknown): string {
  if (!(e instanceof Error)) return "unknown";
  const code = (e as { code?: unknown }).code;
  const name = /^[A-Za-z]{1,60}$/.test(e.name) ? e.name : "Error";
  return typeof code === "string" && /^[A-Z][0-9]{4}$/.test(code) ? `${name} ${code}` : name;
}

function forgetFailed(caller: PushForgetCaller, e: unknown): PushForgetResult {
  const failure = pushFailureName(e);
  console.error(`[push] ${caller}: could not forget this person's devices (${failure})`);
  return { ok: false, caller, failure };
}

/**
 * THIS BROWSER REMEMBERS ITS OWN ALERTS (B47 part 5, 2026-12-05).
 *
 * Sign out forgot this device only when the browser SENT its endpoint, and the
 * browser reads it with a time limit (`PUSH_WAIT_MS`): a service worker slow to
 * answer, or a plain form posted before the page's script ran, sent "" and the
 * person's row stayed on a phone they had handed on. So a save also leaves the
 * endpoint's FINGERPRINT in an httpOnly cookie, which the browser sends with the
 * sign-out on its own, with no script and no wait. The fingerprint, never the
 * endpoint (the device's secret address). Unsigned on purpose: it is only ever
 * matched against the SIGNED-IN person's own rows, so a forged one can forget
 * nothing but the forger's own.
 */
export const PUSH_HERE_COOKIE = "ng_push_here";
const PUSH_HERE_SECONDS = 400 * 24 * 60 * 60;

export async function rememberPushHere(endpoint: string): Promise<void> {
  if (!endpoint) return;
  try {
    const jar = await cookies();
    jar.set(PUSH_HERE_COOKIE, await endpointFingerprint(endpoint), {
      httpOnly: true,
      sameSite: "lax",
      secure: SECURE_COOKIES,
      path: "/",
      maxAge: PUSH_HERE_SECONDS,
    });
  } catch {
    // Outside a request (a script, a test) there is no browser to remember it; the sent endpoint still works.
  }
}

async function pushFingerprintHere(): Promise<string> {
  try {
    const value = (await cookies()).get(PUSH_HERE_COOKIE)?.value ?? "";
    return /^[0-9a-f]{64}$/.test(value) ? value : "";
  } catch {
    return "";
  }
}

/** Sign out lets go of the cookie: the next person on this browser starts with nothing remembered. */
export async function letGoOfPushHere(): Promise<void> {
  try {
    (await cookies()).delete(PUSH_HERE_COOKIE);
  } catch {
    // Outside a request there is nothing to let go of.
  }
}

/**
 * SIGN OUT FORGETS THIS DEVICE (G-4; B47 part 5): every row of the SESSION's
 * address whose endpoint is the one the browser sent, or whose fingerprint is
 * the one this browser's cookie remembers. Only that address's rows are read
 * and only they are deleted, so nothing sent or forged reaches another person's.
 */
export async function forgetThisDevicePush(email: string, sent: string, caller: PushForgetCaller): Promise<PushForgetResult> {
  const who = email.trim().toLowerCase();
  const remembered = await pushFingerprintHere();
  if (!who || (!sent && !remembered)) return { ok: true, forgotten: 0 };
  try {
    const rows = await prisma.pushSubscription.findMany({ where: { email: who }, select: { id: true, endpoint: true } });
    const here: string[] = [];
    for (const r of rows) {
      if ((sent && r.endpoint === sent) || (remembered && (await endpointFingerprint(r.endpoint)) === remembered)) here.push(r.id);
    }
    if (here.length === 0) return { ok: true, forgotten: 0 };
    const { count } = await prisma.pushSubscription.deleteMany({ where: { email: who, id: { in: here } } });
    return { ok: true, forgotten: count };
  } catch (e) {
    return forgetFailed(caller, e);
  }
}

/** Every device of this address (sign out everywhere; a password reset). */
export async function forgetEveryDevicePush(email: string, caller: PushForgetCaller): Promise<PushForgetResult> {
  const who = email.trim().toLowerCase();
  if (!who) return { ok: true, forgotten: 0 };
  try {
    const { count } = await prisma.pushSubscription.deleteMany({ where: { email: who } });
    return { ok: true, forgotten: count };
  } catch (e) {
    return forgetFailed(caller, e);
  }
}

/**
 * Which of this person's devices have alerts on, as fingerprints — so the
 * toggle on a shared phone can tell whether the subscription the BROWSER holds
 * is the signed-in person's, rather than taking the browser's word for it
 * (`pushToggleState`). A fingerprint, never the endpoint: the endpoint is the
 * device's secret address, and the page needs only to recognise its own.
 */
export async function pushFingerprintsFor(email: string | null | undefined): Promise<string[]> {
  const who = (email ?? "").trim().toLowerCase();
  if (!who) return [];
  try {
    const rows = await prisma.pushSubscription.findMany({ where: { email: who }, select: { endpoint: true } });
    return Promise.all(rows.map((r) => endpointFingerprint(r.endpoint)));
  } catch {
    return [];
  }
}

/**
 * WHOSE DEVICES ARE ON, FOR THE PERSON THE PLAYER SCREEN IS FOR (G-4 with
 * J39/J40 PR 2). The toggle sits on Today, which is drawn for the PLAYER VIEWER
 * — an account or a guest's link — and Turn on files the row for that same
 * viewer (`savePushSubscription`), so "on" is asked of the same one:
 *
 *   an account   its own `PushSubscription` rows (`pushFingerprintsFor`)
 *   a guest      its pass's `PlayerPassPush` rows at the pass's CURRENT version
 *                only, so a row from before New link reads "off" (the sender
 *                skips it too, `routesFor`), and an account's row on the same
 *                browser is never the guest's
 *
 * Fingerprints, never endpoints, as `pushFingerprintsFor` gives them.
 */
export async function pushFingerprintsForViewer(
  viewer: { email: string; guest: { passId: string; version: number } | null } | null | undefined,
): Promise<string[]> {
  if (!viewer) return [];
  if (!viewer.guest) return pushFingerprintsFor(viewer.email);
  try {
    const rows = await prisma.playerPassPush.findMany({
      where: { passId: viewer.guest.passId, passVersion: viewer.guest.version },
      select: { endpoint: true },
    });
    return Promise.all(rows.map((r) => endpointFingerprint(r.endpoint)));
  } catch {
    return [];
  }
}

/**
 * An endpoint as a push service issues it: https, and bounded. Anything else is
 * not one, and is read as "" (the boundary check every door that takes one asks).
 */
export function pushEndpoint(value: unknown): string {
  const v = typeof value === "string" ? value.trim() : "";
  return v.length > 0 && v.length <= 1024 && v.startsWith("https://") ? v : "";
}

/**
 * A GUEST TURNS ALERTS ON HERE (J39/J40 PR 2; capped by the #1133 security
 * review F-1): the pass's row for this endpoint, at the pass's current version,
 * and then only the newest `GUEST_PUSH_ROWS` of the pass's rows are kept. A
 * refresh of a phone already on counts as its newest, so a phone in use is
 * never the one that goes.
 */
export async function fileGuestPush(
  guest: { passId: string; version: number },
  sub: { endpoint: string; p256dh: string; auth: string },
): Promise<void> {
  const { passId, version } = guest;
  const { endpoint, p256dh, auth } = sub;
  // An instant on one clock for both branches, so "newest" compares like with like.
  const filedAt = new Date();
  await prisma.playerPassPush.upsert({
    where: { passId_endpoint: { passId, endpoint } },
    update: { p256dh, auth, passVersion: version, createdAt: filedAt },
    create: { passId, passVersion: version, endpoint, p256dh, auth, createdAt: filedAt },
  });
  const beyond = await prisma.playerPassPush.findMany({
    where: { passId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: GUEST_PUSH_ROWS,
    select: { id: true, createdAt: true },
  });
  await dropGuestRowsAsRead(passId, beyond);
}

/**
 * THE TRIM DELETES ONLY WHAT IT READ (B58, the #1404 security gate C1). Between
 * the read of the rows past the cap and the delete, a second save can land: the
 * same phone turned on again moves its `createdAt` to now, so it is the NEWEST
 * row, and deleting it by id alone would drop the phone just turned on, with
 * nothing on the screen to say so. So a row goes only if it is still this
 * owner's AND its `createdAt` is the one read. Exported for the audit test,
 * which hands it a stale list (a race cannot be timed in a test).
 */
export async function dropGuestRowsAsRead(passId: string, read: { id: string; createdAt: Date }[]): Promise<void> {
  if (!passId || read.length === 0) return;
  await prisma.playerPassPush.deleteMany({ where: { passId, OR: read.map((r) => ({ id: r.id, createdAt: r.createdAt })) } });
}

/**
 * The account's trim, the same way (C1): still this ADDRESS's and unchanged
 * since the read. An account adds a second race a guest cannot have: another
 * account may take the endpoint's row over in between (the handed-on phone,
 * R-2), and this address's trim must never delete the other address's row.
 */
export async function dropAccountRowsAsRead(email: string, read: { id: string; createdAt: Date }[]): Promise<void> {
  const who = email.trim().toLowerCase();
  if (!who || read.length === 0) return;
  await prisma.pushSubscription.deleteMany({ where: { email: who, OR: read.map((r) => ({ id: r.id, createdAt: r.createdAt })) } });
}

/**
 * AN ACCOUNT TURNS ALERTS ON HERE (B58 R-1): the row for this endpoint, stamped
 * with the account's own address, and then only the newest `ACCOUNT_PUSH_ROWS`
 * of that address's rows are kept — the guest's cap (`fileGuestPush`), per
 * address. A refresh of a phone already on counts as its newest, so a phone in
 * use is never the one that goes.
 *
 * WHO MAY TAKE AN ENDPOINT'S ROW OVER (B47 part 3, 2026-12-05). The endpoint
 * is the natural key, and the save used to re-stamp whatever row held it: an
 * account that learned another's endpoint could file it under its own address
 * (with keys of its own, which that browser cannot read), and the other
 * person's phone then heard nothing, "play is suspended" included, with nothing
 * on any screen to say so. Now a row is re-stamped only by
 *
 *   its own address    a refresh, or the same person's new keys, as before
 *   the same browser   another address presenting the row's OWN keys: the
 *                      browser's subscription, whose `p256dh` and `auth` secret
 *                      never leave it, so this is the handed-on phone (G-4)
 *                      pressing Turn on, and the takeover it always was
 *
 * and anybody else is REFUSED ("held-by-another"), the row untouched. In one
 * conditional statement, so no second save can slip between a check and a write.
 */
export type AccountPushFiled = "filed" | "held-by-another";

export async function fileAccountPush(email: string, sub: { endpoint: string; p256dh: string; auth: string }): Promise<AccountPushFiled> {
  const who = email.trim().toLowerCase();
  const { endpoint, p256dh, auth } = sub;
  if (!who || !endpoint || !p256dh || !auth) return "held-by-another";
  // An instant on one clock for both branches, so "newest" compares like with like.
  const filedAt = new Date();
  const restamp = () =>
    prisma.pushSubscription.updateMany({
      where: { endpoint, OR: [{ email: who }, { p256dh, auth }] },
      data: { p256dh, auth, email: who, createdAt: filedAt },
    });
  if ((await restamp()).count === 0) {
    try {
      await prisma.pushSubscription.create({ data: { endpoint, p256dh, auth, email: who, createdAt: filedAt } });
    } catch (e) {
      if ((e as { code?: unknown } | null)?.code !== "P2002") throw e;
      // Somebody filed the endpoint between the two statements: it is ours to re-stamp only by the same rule.
      if ((await restamp()).count === 0) return "held-by-another";
    }
  }
  const beyond = await prisma.pushSubscription.findMany({
    where: { email: who },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: ACCOUNT_PUSH_ROWS,
    select: { id: true, createdAt: true },
  });
  await dropAccountRowsAsRead(who, beyond);
  return "filed";
}

/**
 * "TURN OFF" REMOVES THE CALLER'S OWN ROW ON THIS ENDPOINT, AND ONLY IT
 * (2026-11-14, the #1133 security review F-3; was `silenceEndpoint`, which
 * deleted every identity's row on the endpoint).
 *
 *   a guest     its pass's row for this endpoint (any version)
 *   an account  its own address's row for this endpoint
 *
 * Turn off ALONE removes nobody else's row, and since B47 part 3 the save that
 * used to come first cannot either (B58 R-2, the #1157 security review, was
 * accepted until then): an account that knew another account's endpoint could
 * take the row over and then Turn it off. `fileAccountPush` now re-stamps
 * another address's row only for a save carrying that row's own keys, which
 * only the browser holding the subscription has (the handed-on phone, G-4).
 * A guest never could (its save writes `PlayerPassPush`, never this table).
 * The phone still stops: the browser then unsubscribes (`turnOffThisBrowser`,
 * even when this press is refused, R-3), so the push service answers 410 for
 * the endpoint and the sender deletes any other identity's row on it at the next
 * notice (a previous holder's on a handed-on phone included; an account's
 * sign-out already forgets its own row, G-4).
 */
export async function turnOffHere(
  owner: { email: string; guest: { passId: string } | null },
  endpoint: unknown,
  held?: unknown,
): Promise<void> {
  const at = pushEndpoint(endpoint);
  if (!at) return;
  // A LATE TURN OFF TAKES ONLY THE SUBSCRIPTION IT WAS PRESSED ON (B47 part 4 follow-up). A cancelled first
  // ask can reach the server after the person pressed Turn on again on the same endpoint. That Turn on is a
  // NEW subscription, with keys of its own (the browser makes a fresh pair for every subscribe), so a delete
  // that names the keys the phone held at the press takes the old row and never the new one. Keys, not the
  // phone's clock: a press time from a phone running behind the server deleted nothing and still said "Off".
  // The keys only NARROW the delete (it stays the caller's own row on this endpoint); none sent (an older
  // page) keeps the old rule.
  const keys = pushKeysHeld(held);
  const sameSubscription = keys ? { p256dh: keys.p256dh, auth: keys.auth } : {};
  if (owner.guest) {
    await prisma.playerPassPush.deleteMany({ where: { passId: owner.guest.passId, endpoint: at, ...sameSubscription } });
    return;
  }
  const email = owner.email.trim().toLowerCase();
  if (!email) return;
  await prisma.pushSubscription.deleteMany({ where: { endpoint: at, email, ...sameSubscription } });
}

/**
 * The keys of the subscription a Turn off was pressed on, as the browser holds them
 * (`PushSubscription.toJSON().keys`): both strings, trimmed, 1–256 long. THE ONE RULE for a push key:
 * a save (`savePushSubscription`), a Turn off (the action, the route, `turnOffHere`) all read it here, so the
 * keys stored and the keys a delete names are cleaned alike (`push-keys-are-cleaned-in-one-place.test.ts`).
 * Anything else is null, which `turnOffHere` reads as "no keys sent" and a save refuses.
 */
export function pushKeysHeld(value: unknown): { p256dh: string; auth: string } | null {
  if (!value || typeof value !== "object") return null;
  const { p256dh, auth } = value as { p256dh?: unknown; auth?: unknown };
  const clean = (v: unknown) => {
    const s = typeof v === "string" ? v.trim() : "";
    return s.length > 0 && s.length <= 256 ? s : "";
  };
  const key = clean(p256dh);
  const secret = clean(auth);
  return key && secret ? { p256dh: key, auth: secret } : null;
}

/**
 * A GUEST'S LINK FORGOTTEN ON THIS PHONE (review of #1133, SEC-1): the held
 * pass's row for this endpoint, and only it. Forget changes no version, so
 * without this the sender's `livePass` check would go on passing and a
 * borrowed phone would keep getting the guest's tee times. Another identity's
 * row on the same browser (a signed-in account) is theirs and is left.
 */
export async function forgetPassHere(passId: string, endpoint: unknown): Promise<void> {
  const at = pushEndpoint(endpoint);
  if (!passId || !at) return;
  await prisma.playerPassPush.deleteMany({ where: { passId, endpoint: at } });
}

/**
 * WHERE A NOTICE CAN GO, FOR THESE WHO-KEYS — the one routing the sender and
 * the notices-off count share (J39/J40 PR 2, design §3), so the organizer's
 * "N players have notices off" can never claim somebody is reachable whom the
 * sender would skip.
 *
 *   an account's email   its `PushSubscription` rows, as always
 *   `guest:<playerId>`   its pass's `PlayerPassPush` rows, ONLY while the pass
 *                        is live at that row's version (`livePass`, the same
 *                        function the guest's cookie is checked by): New link,
 *                        Turn off, a withdrawal and expiry all stop it at once,
 *                        and the dead rows are returned to be deleted
 */
async function routesFor(whoKeys: string[]): Promise<{
  accounts: { endpoint: string; p256dh: string; auth: string; key: string }[];
  guests: { id: string; endpoint: string; p256dh: string; auth: string; key: string }[];
  deadGuestRows: string[];
}> {
  const emails = whoKeys.filter((k) => !isGuestKey(k));
  const guestIds = whoKeys.map(playerOfGuestKey).filter((id): id is string => !!id);
  const [subs, rows] = await Promise.all([
    emails.length ? prisma.pushSubscription.findMany({ where: { email: { in: emails } } }) : [],
    guestIds.length
      ? prisma.playerPassPush.findMany({
          where: { pass: { playerId: { in: guestIds } } },
          select: { id: true, endpoint: true, p256dh: true, auth: true, passVersion: true, passId: true, pass: { select: { playerId: true } } },
        })
      : [],
  ]);
  const guests: { id: string; endpoint: string; p256dh: string; auth: string; key: string }[] = [];
  const deadGuestRows: string[] = [];
  const liveAt = new Map<string, boolean>();
  for (const r of rows) {
    const at = `${r.passId}:${r.passVersion}`;
    if (!liveAt.has(at)) liveAt.set(at, !!(await livePass(r.passId, r.passVersion)));
    if (liveAt.get(at)) guests.push({ id: r.id, endpoint: r.endpoint, p256dh: r.p256dh, auth: r.auth, key: guestWhoKey(r.pass.playerId) });
    else deadGuestRows.push(r.id);
  }
  return {
    accounts: subs.map((s) => ({ endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth, key: s.email })),
    guests,
    deadGuestRows,
  };
}

/**
 * Push one payload to every device of every listed person, by WHO-KEY
 * (J39/J40 PR 2; was `sendPushToEmails`). An account's email reaches its
 * browsers as before; a guest's key reaches the browsers that guest turned
 * notices on in, while their link is live (`routesFor`). Keys are
 * lower-cased and de-duplicated. A person with no subscription is simply
 * skipped — opting in is theirs to do, and the absence is not an error. Never
 * an email, a text or a phone for a guest (ruled 7 Nov). The payload never
 * carries a code, and a tap opens Today (`public/sw.js`).
 */
export async function sendPushTo(
  whoKeys: string[],
  payload: PushPayload,
  /**
   * The tournament the push is about, or null for none — REQUIRED, so every
   * caller says, and the demo club's tournaments push nothing to anybody
   * (2026-10-24; docs/claude/demo-club.md). `delivery` defaults to "ordinary"
   * (`sendOptionsFor`).
   */
  scope: { eventId: string | null; delivery?: PushDelivery },
): Promise<void> {
  const targets = [...new Set(whoKeys.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (targets.length === 0) return;
  if (await demoRefusesMessage({ to: targets.filter((k) => !isGuestKey(k)), eventId: scope.eventId })) return;
  if (!ensureConfigured()) {
    console.warn("[push] VAPID keys not set — skipping push notification.");
    return;
  }

  try {
    const { accounts, guests, deadGuestRows } = await routesFor(targets);
    if (deadGuestRows.length) await prisma.playerPassPush.deleteMany({ where: { id: { in: deadGuestRows } } });
    if (accounts.length === 0 && guests.length === 0) return;

    const body = JSON.stringify(payload);
    // A guest's phone is carried exactly as an account's: play suspended wakes it too (G-5).
    const options = sendOptionsFor(scope.delivery ?? "ordinary");
    const deadAccounts: string[] = [];
    const deadGuests: string[] = [];

    const send = async (s: { endpoint: string; p256dh: string; auth: string }, onGone: () => void) => {
      // Every send has a limit (F-1): web-push's own socket timeout, and a deadline on the wait itself,
      // since a host that drips bytes never goes idle. The losing send's rejection is caught and dropped.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const sending = webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        body,
        { ...options, timeout: PUSH_SEND_TIMEOUT_MS },
      );
      const deadline = new Promise<"late">((resolve) => {
        timer = setTimeout(() => resolve("late"), PUSH_SEND_TIMEOUT_MS);
      });
      try {
        const outcome = await Promise.race([sending.then(() => "sent" as const), deadline]);
        if (outcome === "late") {
          sending.catch(() => {});
          console.error(`[push] send timed out after ${PUSH_SEND_TIMEOUT_MS} ms`);
        }
      } catch (e) {
        const code = (e as { statusCode?: number })?.statusCode;
        // 404/410: the browser unsubscribed or the push service retired it.
        if (code === 404 || code === 410) onGone();
        else console.error(`[push] send failed (${code ?? "?"}): ${e instanceof Error ? e.message : "unknown"}`);
      } finally {
        clearTimeout(timer);
      }
    };
    await Promise.all([
      ...accounts.map((s) => send(s, () => deadAccounts.push(s.endpoint))),
      ...guests.map((s) => send(s, () => deadGuests.push(s.id))),
    ]);

    if (deadAccounts.length) await prisma.pushSubscription.deleteMany({ where: { endpoint: { in: deadAccounts } } });
    if (deadGuests.length) await prisma.playerPassPush.deleteMany({ where: { id: { in: deadGuests } } });
  } catch (e) {
    console.error(`[push] Could not send notifications: ${e instanceof Error ? e.message : "unknown"}`);
  }
}

/**
 * HOW MANY OF THESE ENTRIES A PUSH CANNOT REACH: no key with a live
 * subscription behind it (J39/J40 PR 2). The organizer's "N players have
 * notices off. Tell them in person." beside Publish and beside a moved day. A
 * count only, for a staff screen; the same routing as `sendPushTo`
 * (`routesFor`), so the two agree on every row. Bounded to the event's own
 * entries, whatever ids are passed.
 */
export async function noticesOffAmong(eventId: string, playerIds: string[]): Promise<number> {
  return (await noticesOffPlayerIds(eventId, playerIds)).length;
}

/**
 * WHICH of those entries a push cannot reach: the ids behind
 * `noticesOffAmong`'s count, from the one routing, so the count beside Publish
 * and the names on the suspend confirm can never disagree.
 */
export async function noticesOffPlayerIds(eventId: string, playerIds: string[]): Promise<string[]> {
  if (playerIds.length === 0) return [];
  const players = await prisma.player.findMany({
    where: { eventId, id: { in: playerIds } },
    select: { id: true, email: true, standing: true },
  });
  const keysOf = players.map((p) => ({ id: p.id, keys: whoKeysForEntry(p) }));
  const { accounts, guests } = await routesFor(keysOf.flatMap((k) => k.keys));
  const reached = new Set([...accounts.map((a) => a.key.trim().toLowerCase()), ...guests.map((g) => g.key)]);
  return keysOf.filter((k) => !k.keys.some((key) => reached.has(key))).map((k) => k.id);
}
