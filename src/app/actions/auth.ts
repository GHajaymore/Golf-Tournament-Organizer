"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { randomBytes, createHash } from "node:crypto";
import { createSession, destroySession, setPreviewRole, setActiveEvent, getSession, hashPassword, verifyPasswordHash } from "@/lib/auth";
import { canEmailCodes, emailConfig, sendNewSignInEmail, sendPasswordResetEmail } from "@/lib/email";
import { isClubStaff, isKnownDevice, rememberDevice } from "@/lib/services/known-device";
import { DEFAULT_LOCALE, formatClock, formatDayAt } from "@/lib/domain/locale";
import { checkRateLimit, clearRateLimit, clientGuessGate } from "@/lib/rate-limit";
import { clientAddress } from "@/lib/client-address";
import { signUpLooksAutomated, AUTOMATED_SIGNUP } from "@/lib/services/bot-check";
import { passwordRefusal } from "@/lib/services/password-breach";
import { safeNextPath } from "@/lib/domain/safe-next";
import { appUrl } from "@/lib/domain/app-url";
import { prisma } from "@/lib/db";
import { effectiveAccess, hasAccess } from "@/lib/services/access";
import { createOrganizationWithOwner } from "@/lib/services/organization";
import { isOrgKind } from "@/lib/domain/org-profile";
import { homeFor } from "@/lib/roles";
import { isJobScreen } from "@/lib/domain/needs-you-now";
import { markStaffSeen } from "@/lib/services/staff-seen";
import { forgetEveryDevicePush, forgetThisDevicePush, pushEndpointFrom } from "@/lib/services/push";
import { normalizeDiscountCode } from "@/lib/plans";
import { discountRefusal } from "@/lib/domain/discount";
import { SIGNINS_CLOSED_MESSAGE } from "@/lib/sign-in-gate";
import { maySignInNow } from "@/lib/services/signins-switch";
import {
  checkEmailCode,
  latestCodeHere,
  latestSignupPending,
  markCodeBrowser,
  noSoonerThan,
  proveAddress,
  sendEmailCode,
  type PendingProof,
} from "@/lib/services/email-code";
// The app's one shape of an address — see `typed-limits.ts`.
import { EMAIL_RE } from "@/lib/domain/typed-limits";
import { EMAIL_CODE_WORDS } from "@/lib/domain/email-code";

const RESET_TOKEN_TTL_MS = 15 * 60 * 1000;

/**
 * One password hash spent on nothing, so an address with no password (or one
 * that is refused before its password is hashed) costs what one that goes on
 * costs. A fixed well-formed hash that nothing can match.
 */
const SPARE_HASH = `${"00".repeat(16)}:${"00".repeat(64)}`;
function spendAHash(password: string): void {
  verifyPasswordHash(password, SPARE_HASH);
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Where to send somebody once they are signed in.
 *
 * Always by way of `/choose`, never straight to the remembered path. `/choose`
 * is what resolves WHICH tournament somebody means — it skips itself when there
 * is only one, and shows the picker when there are several — and a deep link
 * says nothing about that. Jumping directly to `/prizes` for somebody in two
 * events would land them on whichever the cookie last happened to hold.
 *
 * The path is re-validated HERE rather than trusted from the form. This is a
 * `"use server"` export, so it is a public HTTP endpoint that will be called
 * with whatever the caller likes — the same reason `score-payload.ts` exists.
 * A client that has been tampered with cannot turn this into an open redirect.
 */
function afterSignIn(next?: string | null): string {
  const target = safeNextPath(next);
  return target ? `/choose?next=${encodeURIComponent(target)}` : "/choose";
}

/**
 * Start a session for this person. Sessions are anchored to the User, not to
 * any one tournament, so this succeeds even before they have any — /choose
 * then lets them create or pick one.
 */
async function startSessionFor(email: string): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) return false;
  // `createSession` refuses an address nobody has proved, and a sign-in hold.
  if (!(await createSession(user.id))) return false;
  // Whoever added this person as staff while they were away may now be shown
  // who they added (`markStaffSeen`).
  await markStaffSeen(user.id);
  return true;
}

/**
 * A password somebody PROVED is theirs: set, and on an address they showed
 * they read. A password on an unproved address is a sign-up nobody finished —
 * it stops nobody claiming or signing up again, and lets nobody in.
 */
function hasProvedPassword(user: { password: string; emailVerifiedAt: Date | null } | null): boolean {
  return !!user?.password && !!user.emailVerifiedAt;
}

/**
 * What it costs to send a code, asked of EVERY path that would send one, and of
 * the paths that would not (a claim for an address nobody invited), so a refusal
 * reads the same whether or not a code was due: the address's three in fifteen
 * minutes, and the client's sixty (so one connection cannot make many addresses
 * receive mail). Null when allowed.
 */
async function codeBudgetRefusal(email: string): Promise<string | null> {
  const byClient = await clientGuessGate("code-send-client", await clientAddress());
  if (!byClient.decision.allowed) return byClient.decision.message;
  const limit = await checkRateLimit("email-code-send", email);
  return limit.allowed ? null : limit.message;
}

/** Longer than the lookups, one password hash and an ordinary call to the mail provider. */
const CODE_ANSWER_MS = 1000;

/**
 * THE ONE ANSWER of the two doors that send some addresses nothing: "Set your
 * password" and "Send a new code". `send` looks the address up and sends, or finds
 * nothing to send; the caller then says the same thing either way, and no sooner
 * than `CODE_ANSWER_MS`.
 *
 * A mail that could not go is answered the same: only an address that is sent
 * codes could ever be told so. It is recorded for the club where the mail is sent
 * (`sendEmailCodeEmail`), the code before it still works, and the next press tries
 * again. Sign-up, a new device and an entry mail every address, so they say it
 * could not be sent (`askForCode`). A server that can mail nobody is asked about
 * first, by the door itself (`canEmailCodes`).
 */
async function answerAsIfSent(send: () => Promise<unknown>): Promise<void> {
  const began = performance.now();
  await send();
  await noSoonerThan(CODE_ANSWER_MS, began);
}

/**
 * Send a code to prove this address, counted against the address first.
 * `needsCode` turns the panel into "Enter your code". For the doors that mail
 * EVERY address; the ones that do not go through `answerAsIfSent`.
 */
async function askForCode(input: {
  userId: string;
  email: string;
  purpose: "signup" | "claim" | "device" | "asked";
  pending: PendingProof | null;
}): Promise<{ ok: false; error?: string; needsCode?: boolean }> {
  const refused = await codeBudgetRefusal(input.email);
  if (refused) return { ok: false, error: refused };
  const sent = await sendEmailCode(input);
  if (!sent.ok) return { ok: false, error: sent.error };
  return { ok: false, needsCode: true };
}

/**
 * Sign in with email + password.
 *
 * `needsClaim` is returned when the email was pre-provisioned by an organizer
 * (via registration, CSV import, or Staff & helpers) but has never had a
 * password set. The UI sends those people to the "set your password" step
 * rather than showing a misleading "wrong password" error.
 */
export async function signInWithPassword(
  email: string,
  password: string,
  next?: string,
): Promise<{ ok: boolean; error?: string; needsClaim?: boolean; needsCode?: boolean; codePurpose?: "device" }> {
  const clean = email.trim().toLowerCase();
  if (!clean || !EMAIL_RE.test(clean)) return { ok: false, error: "Enter a valid email address." };
  if (!(await maySignInNow(clean))) return { ok: false, error: SIGNINS_CLOSED_MESSAGE };
  if (!password) return { ok: false, error: "Enter your password." };

  /**
   * TWO LIMITS, AND NEITHER LOCKS THE REAL PERSON OUT (2026-11-13).
   *
   * 1. Per CLIENT (`signin-client`, 20 failed sign-ins in 15 minutes, counted
   *    up front and given back when the password is right): one script spraying
   *    a common password across every address is stopped on its 21st failure,
   *    which the per-address limit below could never see. It is the same
   *    function the round code uses (`clientGuessGate`), so the address is
   *    keyed by fingerprint, an IPv6 address by its /64, and the count is atomic.
   * 2. Per ADDRESS (`signin`, 5 in 15 minutes, counted before the lookup and
   *    keyed on the email, so the refusal reads the same for an address that has
   *    an account and one that never did). Over it, a refusal is no longer the
   *    whole answer: the RIGHT password from a browser this person has signed in
   *    on before still gets in, because that browser's secret cookie is something
   *    a stranger hammering the address does not hold. So a stranger can slow a
   *    sign-in from a NEW browser by up to fifteen minutes, but cannot lock the
   *    owner out of their own phone. A guess from a browser that is not known
   *    gets no free tries while locked: the password is not even compared.
   */
  const guess = await clientGuessGate("signin-client", await clientAddress());
  if (!guess.decision.allowed) return { ok: false, error: guess.decision.message };
  const limit = await checkRateLimit("signin", clean);

  const user = await prisma.user.findUnique({ where: { email: clean } });

  if (!limit.allowed) {
    const knownBrowserWithTheRightPassword =
      !!user?.password &&
      !!user.emailVerifiedAt &&
      (await isKnownDevice(user.id)) &&
      verifyPasswordHash(password, user.password);
    if (!knownBrowserWithTheRightPassword) return { ok: false, error: limit.message };
  }

  /**
   * NO ADDRESS IS TOLD APART FROM ANOTHER (2026-11-13, M2). An address nobody
   * has set a password for — invited to a club or a tournament, or never seen
   * at all — gets the same answer as a wrong password, and the same cost: one
   * password hash is spent either way. It used to say "needsClaim" for an
   * invited address and "wrong password" for the other, which was a list of who
   * belongs to which club, to anybody who tried a list of addresses. The way in
   * for somebody invited is the panel's "never set a password?" link, which
   * goes to `claimPassword`; whether the address is on a roster is said only
   * to its inbox, when the code goes out.
   */
  if (!user || !user.password) {
    const waiting = user ? await latestSignupPending(user.id) : null;
    const hadAHashToCheck = !!(user && waiting?.passwordHash);
    if (user && waiting?.passwordHash && verifyPasswordHash(password, waiting.passwordHash)) {
      /**
       * Signed up, and gone before the code came. Their password is still waiting
       * on that code's row, not on the account; the right one earns a NEW code to
       * the inbox — the password is still only applied when that is typed back.
       */
      await guess.succeeded();
      return askForCode({ userId: user.id, email: clean, purpose: "signup", pending: waiting });
    }
    // One hash on every path: a half-finished sign-up has already spent its one above.
    if (!hadAHashToCheck) spendAHash(password);
    return { ok: false, error: "Wrong email or password." };
  }

  if (!verifyPasswordHash(password, user.password)) {
    return { ok: false, error: "Wrong email or password." };
  }
  // A right password is not a spray: its attempt on this connection is given back.
  await guess.succeeded();

  // The right password on an address nobody has proved: prove it first.
  if (!user.emailVerifiedAt) {
    return askForCode({ userId: user.id, email: clean, purpose: "signup", pending: null });
  }

  /**
   * A NEW DEVICE (2026-10-21; `services/known-device.ts`). Club staff on a
   * browser not seen before are asked for a code from the inbox first: a
   * password alone opens members' details and the money records. Anybody
   * else is signed in, and told by email that a new browser was used.
   */
  const known = await isKnownDevice(user.id);
  // Club staff AND the platform owners (`OWNER_EMAILS`): the owner's password
  // alone used to open launch, plans, prices and discount codes on any browser.
  if (!known && (await isClubStaff(user.id, clean))) {
    const asked = await askForCode({ userId: user.id, email: clean, purpose: "device", pending: null });
    return asked.needsCode ? { ...asked, codePurpose: "device" } : asked;
  }

  const signedIn = await startSessionFor(clean);
  if (!signedIn) return { ok: false, error: "Something went wrong." };
  await clearRateLimit("signin", clean);
  if (!known) {
    const device = await rememberDevice(user.id);
    const now = new Date();
    await sendNewSignInEmail(clean, device, `${formatDayAt(now, DEFAULT_LOCALE, "UTC")} at ${formatClock(now, DEFAULT_LOCALE, { hour: "2-digit", minute: "2-digit", timeZone: "UTC" })} UTC`);
  }
  redirect(afterSignIn(next));
}

/**
 * First-time password for an email an organizer already provisioned.
 *
 * Only ever sets a password that isn't there yet. This is a server action, so
 * it is directly callable regardless of what the UI shows — without the
 * already-claimed check it would set a new password on *any* email holding an
 * Account row and sign the caller straight in, which is account takeover of
 * every player and organizer whose address someone knows. `signUp` has always
 * refused to overwrite an existing password; this is the same rule.
 *
 * AND IT SETS NOTHING UNTIL THE ADDRESS IS PROVED (2026-10-21). "A password
 * that isn't there yet" was the whole check, so whoever typed an invited
 * address FIRST became that person — an Admin seat, a member's card. Now the
 * password, hashed, waits on a code emailed to the address
 * (`services/email-code.ts`), and is set by `verifyEmailCode` when the code is
 * typed back in the same browser. `next` is carried by the panel to that step.
 */
export async function claimPassword(
  email: string,
  password: string,
  next?: string,
): Promise<{ ok: boolean; error?: string; needsCode?: boolean }> {
  void next;
  const clean = email.trim().toLowerCase();
  if (!clean || !EMAIL_RE.test(clean)) return { ok: false, error: "Enter a valid email address." };
  if (!(await maySignInNow(clean))) return { ok: false, error: SIGNINS_CLOSED_MESSAGE };
  if (!canEmailCodes()) return { ok: false, error: EMAIL_CODE_WORDS.couldNotSend };

  const limit = await checkRateLimit("claim-password", clean);
  if (!limit.allowed) return { ok: false, error: limit.message };

  // The address is the only thing known about them at this point, and it is
  // enough for the rule that matters here: an invited assistant claiming an
  // account should not set their password to their own email local part.
  const weak = await passwordRefusal(password, { email: clean });
  if (weak) return { ok: false, error: weak };

  /**
   * THE SAME ANSWER FOR EVERY ADDRESS (2026-11-13, M2). "No tournament access
   * found" and "this email already has a password" told anybody who tried an
   * address whether it was on a roster and whether it had an account. Now an
   * address with no seat anywhere, and one that already holds a proved
   * password, are answered exactly as one that can claim: "check your inbox".
   * The code goes out only to an address that can use it; the person who
   * cannot is told what to do by the panel's own words, not by this answer.
   * So everything that could differ happens inside `answerAsIfSent`: the budget
   * is counted and the browser marked before anybody is looked up.
   * Club staff have no Account row until they are added to a specific event,
   * so `hasAccess` asks the seats as well as the Accounts.
   */
  const refused = await codeBudgetRefusal(clean);
  if (refused) return { ok: false, error: refused };
  const browser = await markCodeBrowser();
  await answerAsIfSent(async () => {
    const existing = await prisma.user.findUnique({ where: { email: clean } });
    if (!(await hasAccess(clean)) || hasProvedPassword(existing)) {
      // The hash the other path spends on the password chosen here, spent anyway.
      spendAHash(password);
      return;
    }

    /**
     * A name to file them under, when there is no User row yet.
     *
     * Only the `create` branch needs it, and only an event-provisioned person can
     * reach it: club staff already have a User row from `addOrganizationMember`,
     * so they take `update`. Falling back to the empty string rather than
     * asserting a row exists — `hasAccess` may have been satisfied by an
     * organization membership, in which case there is no Account to read a name
     * from and the old `accounts[0].name` would have thrown.
     */
    const provisioned = await prisma.account.findFirst({
      where: { email: clean },
      select: { name: true },
    });

    // A row to hang the code on, and NO password on it: the one chosen here is
    // held, hashed, on the code's row until the code comes back.
    const user = await prisma.user.upsert({
      where: { email: clean },
      update: {},
      create: { email: clean, name: provisioned?.name ?? "" },
      select: { id: true },
    });
    await sendEmailCode({ userId: user.id, email: clean, purpose: "claim", pending: { passwordHash: hashPassword(password) }, browser });
  });
  return { ok: false, needsCode: true };
}

/**
 * The code typed back: the address is proved, what waited on it takes effect,
 * and the person is signed in and sent on as a sign-in would send them.
 *
 * The code is checked against THIS browser's newest one for the address
 * (`checkEmailCode`), so a code a stranger caused to be sent cannot be used
 * here to apply the stranger's password, and five wrong tries spend it.
 */
export async function verifyEmailCode(
  email: string,
  code: string,
  next?: string,
): Promise<{ ok: boolean; error?: string }> {
  const clean = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!clean || !EMAIL_RE.test(clean)) return { ok: false, error: "Enter a valid email address." };
  if (!(await maySignInNow(clean))) return { ok: false, error: SIGNINS_CLOSED_MESSAGE };

  const checked = await checkEmailCode(clean, code);
  if (!checked.ok) return { ok: false, error: checked.error };
  // A code made for an ENTRY on a tournament's link is spent on that entry
  // (`confirmEntryCode`), never on a sign-in.
  if (checked.purpose === "entry") return { ok: false, error: EMAIL_CODE_WORDS.refusal.wrong };
  await proveAddress(checked);

  /**
   * A sign-up's club is made NOW, not when the form was sent: an address that
   * was never proved is nobody, and a club made for nobody would be a club a
   * stranger could make in your name. Only when they do not already run one —
   * see the note in `signUp`.
   */
  const { pending } = checked;
  if (checked.purpose === "signup" && pending.kind && isOrgKind(pending.kind)) {
    const owned = await prisma.organizationMember.findFirst({
      where: { userId: checked.userId, role: { in: ["owner", "admin"] } },
      select: { id: true },
    });
    if (!owned) {
      const person = await prisma.user.findUniqueOrThrow({ where: { id: checked.userId }, select: { name: true } });
      const organizationId = await createOrganizationWithOwner({ email: clean, displayName: person.name, kind: pending.kind });
      // Kept for the club's plan checkout, which asks again whether it is still usable.
      if (pending.discountCode) {
        await prisma.organization.update({ where: { id: organizationId }, data: { discountCode: pending.discountCode } });
      }
    }
  }
  if (checked.purpose === "claim") await clearRateLimit("claim-password", clean);

  const signedIn = await startSessionFor(clean);
  if (!signedIn) return { ok: false, error: "Something went wrong." };
  // A code typed back here came out of the inbox: this browser is now known,
  // and its sign-in needs no "new sign-in" email — the code was one.
  await rememberDevice(checked.userId);
  if (checked.purpose === "device") await clearRateLimit("signin", clean);
  redirect(afterSignIn(next));
}

/**
 * "Send a new code": another code of the same kind to the same address, from
 * this browser's last one of the past hour. Counted BEFORE anything is looked up,
 * against the connection and the address as every code is (`codeBudgetRefusal`),
 * and the same answer, in about the same time (`answerAsIfSent`), whether or not
 * there was anything to resend.
 *
 * AFTER A LOST ANSWER (2026-12-20). The code was right, the password was set, and
 * the signal dropped before this browser heard. The code is spent, so typing it
 * again cannot work, and the old claim or sign-up has nothing left to set: what is
 * sent is a plain sign-in code (`asked`), which `signUp` sends an account that
 * exists. NEVER the old row again: the password waiting on it may have been
 * replaced since.
 */
export async function resendEmailCode(email: string): Promise<{ ok: boolean; error?: string }> {
  const clean = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!clean || !EMAIL_RE.test(clean)) return { ok: false, error: "Enter a valid email address." };
  if (!(await maySignInNow(clean))) return { ok: false, error: SIGNINS_CLOSED_MESSAGE };
  if (!canEmailCodes()) return { ok: false, error: EMAIL_CODE_WORDS.couldNotSend };

  const refused = await codeBudgetRefusal(clean);
  if (refused) return { ok: false, error: refused };
  const browser = await markCodeBrowser();
  await answerAsIfSent(async () => {
    const user = await prisma.user.findUnique({ where: { email: clean }, select: { id: true, emailVerifiedAt: true, password: true } });
    const last = user ? await latestCodeHere(user.id) : null;
    if (!user || !last) return;
    // Proved, and its password set: that claim or sign-up is finished. With no
    // password yet (somebody who proved the address by entering a tournament) it
    // is still being chosen, so the same code goes again.
    const finished = hasProvedPassword(user) && (last.purpose === "claim" || last.purpose === "signup");
    const again = finished ? { purpose: "asked" as const, pending: null } : last;
    await sendEmailCode({ userId: user.id, email: clean, purpose: again.purpose, pending: again.pending, browser });
  });
  return { ok: true };
}

/**
 * Request a password-reset email. Always reports success regardless of
 * whether the email has an account, so this can't be used to enumerate
 * registered users. A User that exists but has never claimed a password
 * (organizer-provisioned only) is directed to sign-in instead — sending a
 * reset link would let someone hijack an identity nobody has claimed yet.
 */
export async function requestPasswordReset(email: string): Promise<{ ok: boolean; error?: string; sent?: boolean }> {
  const clean = email.trim().toLowerCase();
  if (!clean || !EMAIL_RE.test(clean)) return { ok: false, error: "Enter a valid email address." };
  if (!(await maySignInNow(clean))) return { ok: false, error: SIGNINS_CLOSED_MESSAGE };

  const limit = await checkRateLimit("password-reset", clean);
  if (!limit.allowed) return { ok: false, error: limit.message };

  /**
   * NO WAY TO SEND MAIL, SO NO CLAIM THAT ANY WAS SENT (Ajay, 2026-10-11:
   * "yes for now").
   *
   * With no mail provider this used to make a token, fail to send it, and
   * answer `{ ok: true }` — and the screen then said "a reset link is on its
   * way" to somebody who would wait for a message that could not come.
   *
   * Decided HERE, before the address is looked up, on a fact about the
   * installation and nothing about the person: the answer is the same for a
   * registered address and a made-up one, so it is not the oracle the comment
   * below is about. And no token is made — a working credential nobody can
   * ever receive is a thing to not have lying about.
   */
  if (!emailConfig().configured) return { ok: true, sent: false };

  const user = await prisma.user.findUnique({ where: { email: clean } });
  if (user && user.password) {
    const token = randomBytes(32).toString("hex");
    await prisma.passwordResetToken.create({
      data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS) },
    });
    const base = appUrl().base;
    // Result deliberately ignored. Returning a send failure here would make
    // this an oracle: a registered address would error while an unregistered
    // one succeeded, which is exactly the enumeration this function is
    // supposed to prevent. Failures are logged inside sendPasswordResetEmail,
    // and organizers see mail-configuration problems on Staff & helpers.
    await sendPasswordResetEmail(clean, `${base}/reset-password?token=${token}`);
  }
  // Always the same answer, whether or not the address is registered.
  return { ok: true, sent: true };
}

/** Complete a password reset from the emailed link. */
export async function resetPassword(token: string, password: string): Promise<{ ok: boolean; error?: string }> {
  if (!token) return { ok: false, error: "Missing reset token." };

  /**
   * The link is checked BEFORE the password now, which is a deliberate
   * reordering: there is no point telling someone their password is too short
   * for a link that expired an hour ago, and they would fix the password, press
   * the button again, and only then be told to start over.
   *
   * It also buys the account, and with it the name and address that
   * `passwordProblem` needs to refuse a password that is simply who they are.
   * Reset used to be the one path that could not make that check, so
   * `annasmith` was refused at sign-up and accepted here — the same rule
   * disagreeing with itself depending on which form you reached it through.
   */
  const record = await prisma.passwordResetToken.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!record || record.usedAt || record.expiresAt < new Date()) {
    return { ok: false, error: "This reset link is invalid or has expired — request a new one." };
  }

  const owner = await prisma.user.findUnique({
    where: { id: record.userId },
    select: { email: true, name: true, emailVerifiedAt: true },
  });
  if (!(await maySignInNow(owner?.email))) return { ok: false, error: SIGNINS_CLOSED_MESSAGE };
  const weak = await passwordRefusal(password, owner ? { email: owner.email, name: owner.name } : undefined);
  if (weak) return { ok: false, error: weak };

  /**
   * A RESET ENDS EVERY EARLIER SIGN-IN (2026-10-11).
   *
   * Resetting a password is the one moment somebody is saying "another person
   * may be in my account". It used to change the password and leave every
   * session that already existed exactly as it was — whoever was in, stayed
   * in. Moving `sessionsValidFrom` to now makes every cookie issued before
   * this moment stop working, on every device (`sessionRefusal`), and the
   * sign-in a few lines below is issued after it.
   *
   * And every OTHER reset link still out for this account goes with it. Two
   * requests made a minute apart are two working links for fifteen minutes;
   * using one must not leave the other good.
   */
  const now = new Date();
  // A reset link only ever reaches the inbox, so finishing one PROVES the
  // address as a typed-back code does (2026-10-21) — kept from the first proof.
  const user = await prisma.user.update({
    where: { id: record.userId },
    data: { password: hashPassword(password), sessionsValidFrom: now, emailVerifiedAt: owner?.emailVerifiedAt ?? now },
  });
  await prisma.passwordResetToken.updateMany({ where: { userId: record.userId, usedAt: null }, data: { usedAt: now } });
  /**
   * AND EVERY DEVICE'S ALERTS STOP WITH THEM, as Sign out everywhere does
   * (2026-12-18). AFTER `sessionsValidFrom` is written: until then an earlier
   * sign-in still works and could turn its alerts straight back on. BEFORE the
   * sign-in below, which can fail and return early.
   */
  await forgetEveryDevicePush(user.email);

  const signedIn = await startSessionFor(user.email);
  if (!signedIn) return { ok: false, error: "Password updated, but sign-in failed. Try logging in." };
  // The link came out of the inbox, so this browser is the inbox's (2026-10-21).
  await rememberDevice(user.id);
  /**
   * No `next` here, deliberately. A reset arrives by following a link out of an
   * email, so there is no interrupted journey to resume — the destination they
   * were heading for was the reset itself. Threading one through would mean
   * carrying it in the emailed URL, which is a live credential and not a place
   * to put more parameters than it needs.
   */
  redirect("/choose");
}

/**
 * Self-serve sign-up: the person's login identity, and the organization they
 * are signing up ON BEHALF OF.
 *
 * Still creates no Event, Account or Stage — creating an account and creating a
 * tournament are separate acts, and the new user lands on /choose with an empty
 * list and an explicit "create your first tournament" step.
 *
 * The organization is new. It used to be created lazily, on the first
 * tournament, which left a signed-up organizer with no tenant at all and so
 * nothing to hang a kind, a name, a plan or a setup checklist off. The kind is
 * asked here because it is the cheapest question in the product and it decides
 * the most: which setup steps exist, whether money defaults to a settle-up, and
 * whether the roster is shared. See lib/domain/org-profile.ts.
 *
 * `kind` is VALIDATED, not trusted. A "use server" export is a public HTTP
 * endpoint and TypeScript types are erased at runtime, so this is called with
 * whatever the caller likes — and an unrecognised kind stored here would be
 * resolved by `orgProfile`'s permissive fallback forever after, silently giving
 * a club the wrong product.
 */
export async function signUp(
  name: string,
  email: string,
  password: string,
  kind: string,
  next?: string,
  discountInput?: string,
): Promise<{ ok: boolean; error?: string; needsClaim?: boolean; needsCode?: boolean }> {
  const cleanName = name.trim();
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanName) return { ok: false, error: "Enter your name." };
  if (!EMAIL_RE.test(cleanEmail)) return { ok: false, error: "Enter a valid email address." };
  if (!(await maySignInNow(cleanEmail))) return { ok: false, error: SIGNINS_CLOSED_MESSAGE };
  // Both are on the form being submitted, so this is the one path that can
  // refuse a password made of the name typed two fields above it.
  const weak = await passwordRefusal(password, { email: cleanEmail, name: cleanName });
  if (weak) return { ok: false, error: weak };
  if (!isOrgKind(kind)) return { ok: false, error: "Choose what you're organizing golf for." };
  // A discount code is optional; one that is given must be usable, said here
  // rather than at a checkout weeks later. Counted per address, like a sign-in.
  const discountCode = normalizeDiscountCode(typeof discountInput === "string" ? discountInput : "");
  if (discountCode) {
    const limit = await checkRateLimit("discount-check", cleanEmail);
    if (!limit.allowed) return { ok: false, error: limit.message };
    const refusal = discountRefusal(await prisma.discountCode.findUnique({ where: { code: discountCode } }), new Date());
    if (refusal) return { ok: false, error: refusal };
  }

  // A script is refused before it costs a lookup or a password hash. See
  // bot-check.ts for why this lets a person in when the check itself fails.
  if (await signUpLooksAutomated()) return { ok: false, error: AUTOMATED_SIGNUP };

  const existing = await prisma.user.findUnique({ where: { email: cleanEmail } });

  /**
   * ONE ANSWER FOR EVERY ADDRESS (2026-11-13, M2). "An account already exists"
   * and "this address was invited" told anybody who typed an address what it
   * was. Now all three — new, already signed up, invited — are answered "check
   * your inbox for a code", and what the code does is decided by who owns the
   * inbox:
   *  - a person who already has an account (a proved password; this is somebody
   *    who forgot they had signed up) is sent a "confirm it's you" code, and
   *    typing it signs them in; no second account is made, no password changes;
   *  - an invited address is sent a claim code, and typing it sets the password
   *    chosen here;
   *  - a new address is sent a sign-up code.
   * (A sign-up nobody finished proving is not an account — it may be a stranger's.)
   */
  if (existing && hasProvedPassword(existing)) {
    spendAHash(password);
    // Nobody has proved anything but the address being typed: said so in the email ("asked").
    return askForCode({ userId: existing.id, email: cleanEmail, purpose: "asked", pending: null });
  }
  // An invited address: the same call below, but its code is a CLAIM's (it sets
  // the password and nothing else; no club is made for somebody already in one).
  const purpose = existing && (await hasAccess(cleanEmail)) ? "claim" : "signup";

  /**
   * THE ADDRESS IS PROVED BEFORE ANYTHING IS ITS (2026-10-21). The account row
   * is made (or kept) with NO password and no name; what was typed — the
   * password hashed, the name, the club's kind, a discount code — waits on a
   * code emailed to the address, and `verifyEmailCode` applies it, makes the
   * club and signs them in. Until then this address is nobody: access follows
   * the address, so a session here would have been every tournament it was
   * ever entered in, for whoever typed it first.
   *
   * The club is made at verification and only when they do not already run
   * one. Someone invited as staff already has a User row and a membership but
   * no password; creating a second organization for them would leave a junk
   * personal tenant beside their real club, and the answer they just gave must
   * not restate what their club is — the same rule `newOrganizationName`
   * follows in never renaming an existing organization from a later form.
   */
  const user = await prisma.user.upsert({
    where: { email: cleanEmail },
    update: {},
    create: { email: cleanEmail, name: "" },
    select: { id: true },
  });
  // `next` rides with the panel to the code step, as the email does.
  void next;
  return askForCode({
    userId: user.id,
    email: cleanEmail,
    purpose,
    pending: { passwordHash: hashPassword(password), name: cleanName, kind, discountCode },
  });
}

/**
 * Switch into one of the tournaments this signed-in user has access to, and
 * land wherever that role actually belongs.
 *
 * A PLAYER goes to the player app, not the console. Every route in here sent
 * everybody to /dashboard, so a player who signed in got the organizer's
 * screen with most of it removed by the role guards — a stripped console
 * instead of the four-tab app built for exactly them. The player shell, the
 * card, the board and the availability calendar were all unreachable unless
 * somebody typed /me by hand.
 *
 * Staff still land on the dashboard: it is their tournament's command centre
 * and the thing they came for — EXCEPT from the play shell's own tournament
 * switcher, which passes `"player"`. Somebody switching tournaments there is
 * using the player app, and throwing them into the console because they also
 * happen to run the club is the same mistake as above in the other direction.
 *
 * `stay` arrives from the client like every argument here, so it is compared
 * with `===` and can only ever choose between the two homes; access is still
 * decided by `effectiveAccess` alone.
 */
export async function enterTournament(eventId: string, stay?: unknown): Promise<void> {
  const session = await getSession();
  if (!session) redirect("/");
  const access = await effectiveAccess(session.email, eventId);
  if (!access) throw new Error("You don't have access to that tournament");
  await setActiveEvent(eventId);
  // Somebody already signed in when a club added them: opening one of that
  // club's tournaments is them having been back.
  const opened = await prisma.event.findUnique({ where: { id: eventId }, select: { organizationId: true } });
  if (opened?.organizationId) await markStaffSeen(session.userId, opened.organizationId);
  // "board" is the events list's Leaderboard / Results button, which should
  // land on the board it names rather than on Today.
  if (stay === "board") redirect("/me/board");
  if (stay === "player") redirect("/me");
  /**
   * A JOB ON THE SECRETARY'S HOME, in another of the club's tournaments
   * (2026-10-24): open that tournament AND go to the screen that does the job.
   * Only a screen on the jobs' own list (`JOB_SCREENS`), and only for staff of
   * that tournament — anybody else lands on their home exactly as before.
   */
  if (isJobScreen(stay) && (access.role === "admin" || access.role === "assistant")) redirect(stay);
  redirect(homeFor(access.role));
}

/**
 * The "Open" button on the player's events list (`/me/events`), as a plain form.
 *
 * It was written inline in that page with its own `"use server"`, where the
 * every-action, club-role and idor sweeps (which read this folder only) could
 * not see it (2026-12-06). It is a public endpoint, so it checks who is calling
 * and what was posted, writes nothing, and hands to `enterTournament`, which asks
 * `effectiveAccess` before it sets the active tournament — a forged `eventId`
 * is refused there, not by a second copy of the rule written on a screen.
 *
 * `to` is compared with `===`: it can only choose between the board and Today.
 */
export async function openTournament(formData: FormData): Promise<void> {
  const session = await getSession();
  if (!session) redirect("/");
  const posted = formData.get("eventId");
  if (typeof posted !== "string" || posted.length === 0 || posted.length > 64) return;
  await enterTournament(posted, formData.get("to") === "today" ? "player" : "board");
}

/**
 * Sign out of THIS browser — and take this device's alerts with you (2026-11-14,
 * safety sweep G-4). `device` is the browser's own push endpoint, sent by the
 * sign-out button (a string) or a plain form's hidden field (FormData); it is
 * matched against the SESSION's address, so it can only ever forget the caller's
 * own subscription. Without it (no script yet, no alerts) nothing else changes.
 */
export async function signOutAction(device?: unknown) {
  const session = await getSession();
  if (session) await forgetThisDevicePush(session.email, pushEndpointFrom(device));
  await destroySession();
  redirect("/");
}

/**
 * SIGN OUT EVERYWHERE (Ajay, 2026-10-11: "yes do it").
 *
 * The ordinary Sign out takes the cookie off THIS browser and nothing else —
 * right for a shared laptop, and no help at all to somebody who has just
 * realised they are still signed in on the pro shop's computer, or on a phone
 * they no longer hold. Until now the only way to end those was to reset the
 * password, which nobody thinks of when the password is not the worry.
 *
 * It uses the line a reset already moves: `sessionsValidFrom` becomes now, and
 * every cookie issued before this moment is nobody's session on any device
 * (`sessionRefusal`). The password is untouched, so the person signs straight
 * back in wherever they actually are.
 *
 * WHOSE sessions is the session's own, never an argument — a "use server"
 * export is a public endpoint. Called by nobody signed in, it writes nothing.
 */
export async function signOutEverywhereAction() {
  const session = await getSession();
  if (session) {
    await prisma.user.update({ where: { id: session.userId }, data: { sessionsValidFrom: new Date() } });
    // And their alerts on every device: this is the press for a phone they no longer hold, and that
    // phone would otherwise go on showing their tee times and "play is suspended" (safety sweep G-4).
    await forgetEveryDevicePush(session.email);
  }
  await destroySession();
  redirect("/");
}

export async function setPreviewAction(previewRole: string) {
  await setPreviewRole(previewRole);
  revalidatePath("/", "layout");
}
