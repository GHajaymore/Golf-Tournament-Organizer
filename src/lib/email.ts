import "server-only";
import { Resend } from "resend";
import { prisma } from "@/lib/db";
import { classifySendFailure, type EmailKind, type EmailFailureReason } from "@/lib/domain/email-trouble";
import { appUrl } from "@/lib/domain/app-url";
import { orgRoleName } from "@/lib/roles";
import { emailDocument, emailText, escapeHtml } from "@/lib/domain/email-layout";
import { emailBrandFor } from "@/lib/services/email-brand";
import { EMAIL } from "@/lib/themes";
import { SALES_EMAIL, SUPPORT_EMAIL } from "@/lib/contact";
import { interestSubject } from "@/lib/domain/interest";
import { promotionReplyLine } from "@/lib/domain/promotion";
import { EARLY_LIST } from "@/lib/go-live";
import { signUpLinkFor } from "@/lib/domain/discount";
import { EMAIL_CODE_WORDS } from "@/lib/domain/email-code";
import { NEW_SIGN_IN_WORDS } from "@/lib/domain/device-words";
import { demoRefusesMessage } from "@/lib/services/demo-guard";

// Lazily constructed so a missing key doesn't crash module load — dev
// environments without RESEND_API_KEY fall back to logging the link.
const client = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

type Outgoing = Parameters<Resend["emails"]["send"]>[0];
type Sent = Awaited<ReturnType<Resend["emails"]["send"]>>;

/**
 * EVERY EMAIL LEAVES THROUGH HERE — and the demo club's never do (2026-10-24).
 *
 * Each sender below calls `resend.emails.send`, so the one place to refuse a
 * send is the client they all hold. An address on the demo's domain, or a
 * message sent on the demo club's behalf (`scope`), is refused here and
 * reported as sent: the demo must never message anyone (docs/claude/demo-club.md),
 * and a sender written later is held to it without knowing the rule exists.
 */
async function deliver(message: Outgoing, scope: { organizationId?: string | null; eventId?: string | null } = {}): Promise<Sent> {
  const to = [message.to, message.cc, message.bcc].flat().filter((a): a is string => typeof a === "string");
  if (await demoRefusesMessage({ to, organizationId: scope.organizationId, eventId: scope.eventId })) {
    console.warn("[email] not sent: the demo club sends nothing.");
    return { data: null, error: null } as unknown as Sent;
  }
  return client!.emails.send(message);
}

const resend = client ? { emails: { send: deliver } } : null;

/**
 * Resend's shared sandbox sender.
 *
 * It only delivers to the address that owns the Resend account, so leaving it
 * in place in production means reset emails work for the operator testing it
 * and silently fail for every real user — the same shape of bug as a logo that
 * only loads for the person who set it.
 */
const SANDBOX_FROM = "onboarding@resend.dev";
const FROM = process.env.RESEND_FROM_EMAIL ?? `TourneyHQ <${SANDBOX_FROM}>`;

/**
 * EVERY value a person typed goes through `escapeHtml` before it reaches an
 * email — and that is nearly every value. It was applied to the join request
 * alone, on the theory that the other senders interpolate "values the APP
 * produced — a club name it stored". A stored club name was TYPED; so is every
 * tournament's name, dates and course, and a tournament named
 * `<a href="…">Claim your prize</a>` would have been delivered as a working
 * link by TourneyHQ's own sender (2026-10-02,
 * `email-escapes-what-people-typed.test.ts`). Only what the app BUILT goes in
 * raw: its own URLs and the fixed sentences below. Subjects are plain text.
 *
 * The escaper lives with the layout (`domain/email-layout.ts`), so there is one.
 */

/**
 * One email, in the shared layout, with its plain-text twin (2026-10-03). Every
 * sender goes through this, so none can be the one that looks like a test
 * message or arrives without a text part. `whyHtml` is the footer line saying
 * why this person got it — escaped by the caller like the body.
 *
 * `organizationId`, when the email is sent on a club's behalf, puts that club's
 * name and logo under TourneyHQ's (or in its place, on a white-label plan).
 * `action` is the one thing to do, drawn as a button; `preview` is the line an
 * inbox shows beside the subject.
 */
async function compose(
  subject: string,
  bodyHtml: string,
  whyHtml: string,
  extras: { preview?: string; action?: { label: string; url: string }; organizationId?: string } = {},
) {
  const base = appUrl().base;
  const brand = await emailBrandFor(extras.organizationId, base);
  const parts = { subject, bodyHtml, whyHtml, base, preview: extras.preview, action: extras.action, brand };
  return { subject, html: emailDocument(parts), text: emailText(parts) };
}

/**
 * An address, logged without being an address.
 *
 * P2 of the 2026-08-12 audit: five lines printed a member's email into the
 * platform log on every send failure. Logs are read by more people than the
 * database is, kept longer, and shipped to whoever aggregates them — so a
 * club's membership list leaked a name at a time through its own error
 * handling, for no benefit an operator could point at.
 *
 * The domain survives, because it is the part that debugs anything: one
 * corporate mail server bouncing everything looks nothing like one member's
 * typo, and telling those apart is the only reason to log this at all. The
 * local part does not, beyond its first character — enough to match a support
 * email against a line, not enough to identify anybody from the line alone.
 */
export function maskEmail(address: string): string {
  const at = (address ?? "").lastIndexOf("@");
  if (at <= 0) return "an address";
  return `${address[0]}***@${address.slice(at + 1)}`;
}

export interface EmailConfig {
  /** Whether an API key is present at all. */
  configured: boolean;
  /** Still on the sandbox sender, which only reaches the account owner. */
  sandboxSender: boolean;
  /** Set when something is wrong — safe to show an organizer. */
  problem?: string;
}

/**
 * Whether outbound email will actually reach a stranger.
 *
 * Surfaced on an authenticated staff screen rather than on the public reset
 * form: the person who needs to know is the organizer, and telling an
 * anonymous visitor about the mail configuration helps nobody but an attacker.
 */
export function emailConfig(): EmailConfig {
  if (!resend) {
    return {
      configured: false,
      sandboxSender: false,
      problem:
        "Password reset emails aren't set up. Anyone who forgets their password won't be able to get back in — set RESEND_API_KEY on the server.",
    };
  }
  if (FROM.includes(SANDBOX_FROM)) {
    return {
      configured: true,
      sandboxSender: true,
      problem:
        "Reset emails are sending from Resend's test address, which only delivers to your own inbox. Verify your domain and set RESEND_FROM_EMAIL so players actually receive them.",
    };
  }
  /**
   * Mail sends, and every link in it is broken.
   *
   * Reported last because it only matters once the two above are clear — but it
   * is the most deceptive of the three. The provider accepts the message and
   * reports success, so nothing anywhere fails; the recipient simply gets a
   * link to `localhost` that opens nothing on their phone. Checked here because
   * this is the one function an organizer already consults about mail.
   */
  if (appUrl().brokenLinks) {
    return {
      configured: true,
      sandboxSender: false,
      problem:
        "Emails are sending, but every link inside them points at localhost, so nobody can use them. Set NEXT_PUBLIC_APP_URL to this site's address and redeploy.",
    };
  }
  return { configured: true, sandboxSender: false };
}

/**
 * Record a failed send so it can surface on the Access screen.
 *
 * Never throws, for the same reason the sends themselves never throw: this is
 * bookkeeping about a nicety, and it must not be able to break the registration
 * or password-reset path it is attached to. A failure to record a failure is
 * logged and dropped.
 *
 * "unconfigured" is deliberately not recorded. A missing API key is already
 * reported by `emailConfig()` in far plainer words, and writing a row per send
 * would fill the table with rows that say what the banner above them already
 * says — including on every developer machine.
 */
async function recordFailure(input: {
  kind: EmailKind;
  reason: EmailFailureReason;
  detail: string;
  organizationIds: string[];
  eventId?: string | null;
  toEmail?: string;
  toName?: string;
}): Promise<void> {
  if (input.reason === "unconfigured" || input.organizationIds.length === 0) return;
  try {
    await prisma.emailFailure.createMany({
      data: input.organizationIds.map((organizationId) => ({
        organizationId,
        eventId: input.eventId ?? null,
        kind: input.kind,
        reason: input.reason,
        detail: input.detail.slice(0, 500),
        toEmail: input.toEmail ?? "",
        toName: input.toName ?? "",
      })),
    });
  } catch (e) {
    console.error(`[email] Could not record a send failure: ${e instanceof Error ? e.message : "unknown"}`);
  }
}

/**
 * The organizations that would want to know an address could not be reached.
 *
 * There are TWO ways an address belongs to a club, and this used to look at one.
 *
 * `Member` is the club roster — the players an organizer entered, who mostly
 * never signed up for anything. `OrganizationMember` is the staff link between a
 * `User` and an organization, and it carries no email of its own; the address
 * lives on the `User` it points at. An organizer who never put themselves on
 * their own roster exists only in the second table.
 *
 * So a failed PASSWORD RESET for an organizer returned no organizations, and
 * `recordFailure` drops anything with an empty list — no row, no Access-screen
 * card, nothing. That is the worst possible person to lose the signal for: they
 * are the one who can fix the mail configuration, and the reset form cannot tell
 * them anything either (saying a send failed would leak which addresses are
 * registered). The failure was invisible from every direction at once, and the
 * one screen that would have shown it is behind the sign-in they cannot
 * complete.
 *
 * Both tables now, de-duplicated: an organizer who IS also on their own roster
 * is one organization, not two rows saying the same thing.
 */
export async function organizationsFor(email: string): Promise<string[]> {
  try {
    const [roster, staff] = await Promise.all([
      prisma.member.findMany({
        where: { email },
        select: { organizationId: true },
        distinct: ["organizationId"],
      }),
      prisma.organizationMember.findMany({
        where: { user: { email } },
        select: { organizationId: true },
        distinct: ["organizationId"],
      }),
    ]);
    return [...new Set([...roster, ...staff].map((r) => r.organizationId))];
  } catch {
    return [];
  }
}

/**
 * Send a password reset link.
 *
 * The caller must not vary its response based on the outcome — see
 * requestPasswordReset. Failures are logged here instead, because that's the
 * only place they can be recorded without telling the requester whether the
 * address was registered.
 */
export async function sendPasswordResetEmail(to: string, resetUrl: string): Promise<{ ok: boolean; error?: string }> {
  if (!resend) {
    /**
     * The link is a live credential. Never print it outside development.
     *
     * This logged the address AND the reset URL unconditionally, and
     * RESEND_API_KEY being unset is a state the app fully supports — it shows
     * a "not set up" banner rather than failing. So on any deployment without
     * a key, every password reset token in the club was written to the
     * platform log in plaintext next to the account it belonged to, for the
     * fifteen minutes it stayed valid. Anyone who could read the logs could
     * take over any account, organizers included.
     *
     * Development still prints it, because there is no other way to complete a
     * reset locally. Production gets the fact and nothing identifying.
     */
    if (process.env.NODE_ENV === "development") {
      console.warn(`[email] RESEND_API_KEY not set — password reset link for ${to}:\n${resetUrl}`);
    } else {
      console.warn("[email] RESEND_API_KEY not set — password reset email not sent.");
    }
    return { ok: false, error: "Email isn't configured on this server." };
  }
  try {
    const { error } = await resend.emails.send({
      from: FROM,
      replyTo: SUPPORT_EMAIL,
      to,
      ...(await compose(
        "Reset your TourneyHQ password",
        `<p>Somebody asked to reset the password for your TourneyHQ account. Choose a new one with the button below — it works for <strong>15 minutes</strong>.</p>`,
        `You're getting this because somebody asked to reset the password for this address on TourneyHQ. ` +
          `If it wasn't you, ignore this email and your password stays as it is.`,
        { preview: "Your reset link works for 15 minutes.", action: { label: "Reset your password", url: resetUrl } },
      )),
    });
    if (error) {
      console.error(`[email] Resend rejected the reset email for ${maskEmail(to)}: ${error.message}`);
      await recordFailure({
        kind: "reset",
        reason: classifySendFailure(error.message, (error as { statusCode?: number }).statusCode),
        detail: error.message,
        organizationIds: await organizationsFor(to),
        // Address deliberately omitted — see the model. The organizer's job
        // here is to fix the mail setup, and a durable list of who forgot
        // their password is a record worth not keeping.
      });
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (e) {
    const message = e instanceof Error ? e.message : "Failed to send email.";
    console.error(`[email] Failed sending reset email to ${maskEmail(to)}: ${message}`);
    await recordFailure({
      kind: "reset",
      reason: classifySendFailure(message),
      detail: message,
      organizationIds: await organizationsFor(to),
    });
    return { ok: false, error: message };
  }
}

/**
 * Whether a code can leave this server at all: a mail provider, or anywhere but
 * Vercel's production, where the code goes to the log (see below). A fact about
 * the installation and nobody's address, so a door can ask it before it looks
 * anybody up and tell everybody the same.
 */
export function canEmailCodes(): boolean {
  return !!resend || process.env.VERCEL_ENV !== "production";
}

/**
 * THE SIX-DIGIT CODE THAT PROVES AN ADDRESS (2026-10-21) — the marketing
 * panel's words, `EMAIL_CODE_WORDS.email`. Same sender and reply-to as a reset.
 *
 * With no mail provider the code is written to the SERVER's log and nowhere
 * else — never on the screen, never in the action's answer — so a developer, CI
 * and the e2e server can still finish a sign-up. Not on Vercel's production,
 * though: a log there is read by more people than an inbox, and a code in it is
 * the address. Production without a provider says it could not send.
 */
export async function sendEmailCodeEmail(
  to: string,
  code: string,
  purpose: "signup" | "claim" | "device" | "entry" | "asked",
  /** The tournament an entry code is for; typed by an organizer, so escaped below. */
  eventName?: string,
): Promise<{ ok: boolean; error?: string }> {
  const words = EMAIL_CODE_WORDS.email;
  if (!canEmailCodes()) {
    console.warn("[email] RESEND_API_KEY not set — email code not sent.");
    return { ok: false, error: "Email isn't configured on this server." };
  }
  if (!resend) {
    console.warn(`[email] RESEND_API_KEY not set — the ${purpose} code for ${maskEmail(to)} is ${code}`);
    return { ok: true };
  }
  const subject =
    purpose === "claim" ? words.claimSubject : purpose === "device" ? words.deviceSubject : purpose === "entry" ? words.entrySubject : purpose === "asked" ? words.askedSubject : words.subject;
  const intro =
    purpose === "claim"
      ? words.claimIntro
      : purpose === "device"
        ? words.deviceIntro
        : purpose === "entry"
          ? escapeHtml(words.entryIntro(eventName || "a tournament"))
          : purpose === "asked"
            ? words.askedIntro
            : words.intro;
  const ignore =
    purpose === "device" ? words.deviceIgnore : purpose === "entry" ? words.entryIgnore : purpose === "asked" ? words.askedIgnore : words.ignore;
  // Every word here is the app's own and the code is six digits it made, so
  // it all goes in raw; nothing anybody typed reaches this body.
  const body =
    `<p>${intro}</p>` +
    `<p style="font-size:30px;font-weight:700;letter-spacing:0.32em;margin:18px 0;font-family:ui-monospace,Menlo,Consolas,monospace">${code}</p>` +
    `<p>${words.where}</p>` +
    `<p>${ignore}</p>` +
    `<p>${words.signoff}</p>`;
  try {
    const { error } = await resend.emails.send({
      from: FROM,
      replyTo: SUPPORT_EMAIL,
      to,
      ...(await compose(subject, body, words.why, { preview: words.preheader })),
    });
    if (error) {
      console.error(`[email] Resend rejected the code email for ${maskEmail(to)}: ${error.message}`);
      await recordFailure({
        kind: "code",
        reason: classifySendFailure(error.message, (error as { statusCode?: number }).statusCode),
        detail: error.message,
        organizationIds: await organizationsFor(to),
      });
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (e) {
    const message = e instanceof Error ? e.message : "Failed to send email.";
    console.error(`[email] Failed sending code email to ${maskEmail(to)}: ${message}`);
    await recordFailure({ kind: "code", reason: classifySendFailure(message), detail: message, organizationIds: await organizationsFor(to) });
    return { ok: false, error: message };
  }
}

/**
 * "NEW SIGN-IN TO YOUR ACCOUNT" (2026-10-21): sent when somebody signs in with
 * a password on a browser this account has not been signed in on before
 * (`services/known-device.ts`). Best effort: the sign-in has already happened,
 * and an email that fails to go must not undo it, so a failure is logged and
 * nothing else. `device` and `when` are the app's own words ("Chrome on
 * Windows", "Wed 21 Oct at 14:05 UTC"); escaped all the same, because the
 * device's words are read from a header the browser chose.
 */
export async function sendNewSignInEmail(to: string, device: string, when: string): Promise<{ ok: boolean }> {
  const words = NEW_SIGN_IN_WORDS;
  if (!resend) {
    console.warn(`[email] RESEND_API_KEY not set — new sign-in email for ${maskEmail(to)} not sent.`);
    return { ok: false };
  }
  try {
    const body =
      `<p>${words.intro(escapeHtml(device), escapeHtml(when))}</p>` +
      `<p>${words.ifYou}</p>` +
      `<p>${words.ifNot}</p>` +
      `<p>${EMAIL_CODE_WORDS.email.signoff}</p>`;
    const { error } = await resend.emails.send({
      from: FROM,
      replyTo: SUPPORT_EMAIL,
      to,
      ...(await compose(words.subject, body, words.why, { preview: words.preheader })),
    });
    if (error) {
      console.error(`[email] Resend rejected the new sign-in email for ${maskEmail(to)}: ${error.message}`);
      return { ok: false };
    }
    return { ok: true };
  } catch (e) {
    console.error(`[email] Failed sending the new sign-in email to ${maskEmail(to)}: ${e instanceof Error ? e.message : String(e)}`);
    return { ok: false };
  }
}

/**
 * Best-effort "you're registered" confirmation for open registration.
 *
 * Deliberately fire-and-forget: registration is confirmed on-screen the moment
 * it succeeds, so email is a nicety, not the receipt. Without RESEND_API_KEY it
 * no-ops (dev, and any deploy that hasn't wired mail yet — decision #83), and a
 * send that fails is logged and swallowed. Nothing here may ever throw into the
 * registration path — a bounced confirmation must not undo a real entry.
 */
export async function sendRegistrationEmail(
  to: string,
  opts: {
    eventName: string;
    status: "confirmed" | "waitlisted" | "pending";
    /** So a failure can be shown to the club it happened in. */
    organizationId: string;
    eventId: string;
    /** For the follow-up: an organizer needs to know who to call. */
    toName?: string;
  },
): Promise<void> {
  if (!resend) {
    console.warn(`[email] RESEND_API_KEY not set — skipping registration email to ${maskEmail(to)} (${opts.status}).`);
    return;
  }
  const line =
    opts.status === "confirmed"
      ? "You're confirmed in the field."
      : opts.status === "waitlisted"
        ? "The field is full, so you're on the waitlist — we'll be in touch if a place opens."
        : "Your entry has been received and is waiting for the organizer to confirm it.";
  try {
    const { error } = await resend.emails.send({
      from: FROM,
      replyTo: SUPPORT_EMAIL,
      to,
      ...(await compose(
        `You're registered — ${opts.eventName}`,
        `<p>Thanks for entering <strong>${escapeHtml(opts.eventName)}</strong>.</p><p>${line}</p>`,
        `You're getting this because this address was used to enter ${escapeHtml(opts.eventName)} on TourneyHQ.`,
        { preview: line, organizationId: opts.organizationId },
      )),
    }, { organizationId: opts.organizationId, eventId: opts.eventId });
    if (error) {
      console.error(`[email] Resend rejected the registration email for ${maskEmail(to)}: ${error.message}`);
      await recordFailure({
        kind: "registration",
        reason: classifySendFailure(error.message, (error as { statusCode?: number }).statusCode),
        detail: error.message,
        organizationIds: [opts.organizationId],
        eventId: opts.eventId,
        toEmail: to,
        toName: opts.toName ?? "",
      });
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : "unknown error";
    console.error(`[email] Failed sending registration email to ${maskEmail(to)}: ${message}`);
    await recordFailure({
      kind: "registration",
      reason: classifySendFailure(message),
      detail: message,
      organizationIds: [opts.organizationId],
      eventId: opts.eventId,
      toEmail: to,
      toName: opts.toName ?? "",
    });
  }
}

/**
 * Tell somebody an organizer just gave them access.
 *
 * Adding staff created a `User` and an `OrganizationMember` and then said
 * nothing at all, so the person had no idea an account existed for them. The
 * organizer had to message them out of band, and the app's own instruction —
 * "claim the account by signing up" — was one nobody had been given.
 *
 * Fire-and-forget, exactly like the registration confirmation and for the same
 * reason: the membership is already written and correct, and a bounced
 * invitation must never undo it. Without `RESEND_API_KEY` this no-ops, which is
 * every developer machine.
 *
 * The wording splits on whether they can already sign in, because the two
 * situations need different instructions and guessing wrong wastes the one
 * email they will read. Someone with a password just signs in; someone without
 * has to set one first, and the sign-in screen routes them there once it
 * recognises club staff as provisioned — which it did not until the change
 * this ships alongside.
 */
export async function sendStaffInviteEmail(
  to: string,
  opts: {
    organizationName: string;
    /** So a failure can be shown to the club it happened in. */
    organizationId: string;
    /** "owner" | "admin" | "assistant" | "member" — shown as-is. */
    role: string;
    /** Whether they already have a password, which changes the instruction. */
    hasPassword: boolean;
    /** For the follow-up: an organizer needs to know who to chase. */
    toName?: string;
  },
): Promise<void> {
  if (!resend) {
    console.warn(`[email] RESEND_API_KEY not set — skipping staff invite to ${maskEmail(to)}.`);
    return;
  }

  const club = opts.organizationName || "a club";
  const base = appUrl().base;
  // The role as Staff & access names it. This printed the stored key, so
  // somebody made a Commissioner was told they had "owner access" — a word
  // the screen they then opened never uses.
  const role = orgRoleName(opts.role);
  const line = opts.hasPassword
    ? `<p>Sign in with this email address and you will see it.</p>`
    : `<p>You don't have a password yet. Enter this email address on the sign-in page and it will walk you through setting one.</p>`;

  try {
    const { error } = await resend.emails.send({
      from: FROM,
      replyTo: SUPPORT_EMAIL,
      to,
      ...(await compose(
        `You have been added to ${club} on TourneyHQ`,
        `<p>An organizer at <strong>${escapeHtml(club)}</strong> has given you ${escapeHtml(role)} access on TourneyHQ.</p>` +
          line +
          `<p>If you weren't expecting this, you can ignore it — nothing happens until you sign in.</p>`,
        `You're getting this because an organizer at ${escapeHtml(club)} added this address on TourneyHQ.`,
        {
          preview: `You now have ${role} access to ${club}.`,
          action: { label: opts.hasPassword ? "Sign in" : "Set your password", url: `${base}/#signin` },
          organizationId: opts.organizationId,
        },
      )),
    }, { organizationId: opts.organizationId });
    if (error) {
      console.error(`[email] Resend rejected the staff invite for ${maskEmail(to)}: ${error.message}`);
      await recordFailure({
        kind: "invite",
        reason: classifySendFailure(error.message, (error as { statusCode?: number }).statusCode),
        detail: error.message,
        organizationIds: [opts.organizationId],
        // The address IS kept here, unlike a reset. An organizer who invited
        // someone already knows they invited them, so this leaks nothing they
        // did not type themselves — and without it they cannot tell WHICH
        // invitation failed, which is the only thing they can act on.
        toEmail: to,
        toName: opts.toName ?? "",
      });
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : "unknown error";
    console.error(`[email] Failed sending staff invite to ${maskEmail(to)}: ${message}`);
    await recordFailure({
      kind: "invite",
      reason: classifySendFailure(message),
      detail: message,
      organizationIds: [opts.organizationId],
      toEmail: to,
      toName: opts.toName ?? "",
    });
  }
}

/**
 * Which way a player moved between the field and the waitlist.
 *
 * Two directions, and they are not symmetrical. Being promoted is good news
 * somebody will act on when they get round to it. Being demoted is information
 * they need BEFORE they set off for the course.
 */
export type FieldChange = "promoted" | "waitlisted";

/**
 * Tell a player their place in the field changed.
 *
 * The registration email makes a promise in writing — "The field is full, so
 * you're on the waitlist — we'll be in touch if a place opens" — and nothing
 * kept it. Three paths moved players between `confirmed` and `waitlisted` and
 * none of them told anybody:
 *
 *   - a confirmed player withdraws, and the earliest waitlisted is promoted
 *   - the field is enlarged, and the waitlist is promoted in bulk
 *   - the field is SHRUNK, and confirmed players are moved to the waitlist
 *
 * The third matters most, and it is not the one the promise is about. Every
 * other silent transition leaves somebody pleasantly surprised; that one leaves
 * a player who was told "You're confirmed in the field" standing at a golf
 * course with no tee time. So the demotion wording states the consequence
 * plainly rather than softening it, and says it in the first line — this is the
 * message nobody may skim.
 *
 * Fire-and-forget, like every other send here: the field is already correct in
 * the database, and a bounced notification must never undo a place in it.
 */
/**
 * Tell a club that somebody has asked to be let in.
 *
 * WHY EMAIL AT ALL, when the request is already on the access screen: a club
 * secretary does not sign in on a Tuesday to check whether anybody asked. The
 * screen is the record; this is what makes anybody look at it.
 *
 * THE ASYMMETRY IS DELIBERATE. This mail carries the asker's name AND their
 * address, because the club is being asked to hand somebody the keys and
 * cannot sensibly decide without knowing who they are. Nothing anywhere gives
 * the ASKER the club owner's address — they get a name and a button. They
 * chose to approach the club; the club did not choose to be approached.
 *
 * Fire-and-forget like every other sender here. The request row is already
 * written, so a bounced notification loses nothing: the ask still exists and is
 * still on the screen.
 */
/**
 * AN EARLY-LIST CODE, TO THE PERSON WHO JOINED (2026-10-23) — sent only by the owner's press on
 * /owner (`services/early-list.ts`), never by Go live itself. Its words are the go-live module's
 * (`EARLY_LIST.email`); the name they typed is escaped like everything else a person typed. Unlike
 * the other senders this one REPORTS its outcome, because the caller records a send only when it went.
 */
export async function sendEarlyListCodeEmail(to: string, name: string, code: string): Promise<{ ok: boolean; error?: string }> {
  if (!resend) return { ok: false, error: "Email isn't configured on this server." };
  const words = EARLY_LIST.email;
  const base = appUrl().base;
  const body = words
    .paragraphs(name, code)
    .map((p) => (p === code ? `<p style="font-size:22px;font-weight:700;letter-spacing:2px;margin:12px 0">${escapeHtml(p)}</p>` : `<p>${escapeHtml(p)}</p>`))
    .join("");
  try {
    const { error } = await resend.emails.send({
      from: FROM,
      replyTo: SALES_EMAIL,
      to,
      // The reason is the app's own fixed sentence, written raw like every other sender's.
      ...(await compose(words.subject, body, words.why, { preview: words.preview, action: { label: words.action, url: signUpLinkFor(base, code) } })),
    });
    if (error) {
      console.error(`[email] Resend rejected an early-list code for ${maskEmail(to)}: ${error.message}`);
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (e) {
    const message = e instanceof Error ? e.message : "Failed to send email.";
    console.error(`[email] Failed sending an early-list code to ${maskEmail(to)}: ${message}`);
    return { ok: false, error: message };
  }
}

/**
 * A NOTE OF INTEREST, TO INQUIRIES@ (2026-10-21) — somebody filled in /interest
 * before launch. Reply-To is THEIR address, so answering it answers them. The
 * row is on /owner whether or not this arrives; a failure is recorded like
 * every other send.
 */
export async function sendInterestEmail(
  to: string,
  /** What the person was promised — the go-live switch's sentence (`interestWords(state).toldInquiries`). */
  told: string,
  who: { name: string; email: string; phone: string; club: string; role: string; size: string; note: string },
): Promise<InterestCopy> {
  if (!resend) {
    console.warn(`[email] RESEND_API_KEY not set — skipping a note of interest to ${maskEmail(to)}.`);
    return { id: "", status: "unsent", detail: "RESEND_API_KEY is not set on the server." };
  }
  const base = appUrl().base;
  const line = (label: string, value: string) =>
    value ? `<p style="margin:4px 0"><strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}</p>` : "";
  const fail = async (message: string, status?: number) =>
    recordFailure({
      kind: "interest",
      reason: classifySendFailure(message, status),
      detail: message,
      organizationIds: [],
      toEmail: to,
      toName: "",
    });
  try {
    const { data, error } = await resend.emails.send({
      from: FROM,
      replyTo: who.email,
      to,
      ...(await compose(
        interestSubject(who),
        line("Name", who.name) +
          line("Email", who.email) +
          line("Phone", who.phone) +
          line("Club or group", who.club) +
          line("Who they are", who.role) +
          line("Size", who.size) +
          (who.note ? `<blockquote style="margin:12px 0;padding-left:12px;border-left:3px solid ${EMAIL.flag}">${escapeHtml(who.note)}</blockquote>` : "") +
          `<p>${escapeHtml(told)}</p>`,
        "You're getting this because the /interest form on tourneyhq.club sends here.",
        { preview: `${who.club || "A club"} — ${who.role || "interested"}.`, action: { label: "See every note", url: `${base}/owner?tab=accounts#interest` } },
      )),
    });
    if (error) {
      console.error(`[email] Resend rejected a note of interest: ${error.message}`);
      await fail(error.message, (error as { statusCode?: number }).statusCode);
      return { id: "", status: "failed", detail: error.message.slice(0, 500) };
    }
    return { id: data?.id ?? "", status: "sent", detail: "" };
  } catch (e) {
    const message = e instanceof Error ? e.message : "unknown error";
    console.error(`[email] Failed sending a note of interest: ${message}`);
    await fail(message);
    return { id: "", status: "failed", detail: message.slice(0, 500) };
  }
}

/**
 * What became of a copy to inquiries@, kept on the note's own row. `fail`
 * above records nothing for it — `recordFailure` files a failure under a club
 * and a note of interest has none — so until 2026-10-30 a refused copy left no
 * trace at all. The row is the trace now (`domain/email-delivery.ts`).
 */
export interface InterestCopy {
  id: string;
  status: "unsent" | "failed" | "sent";
  detail: string;
}

/**
 * THE EARLY-LIST CANARY'S SEND (2026-10-30). One message from production's own
 * sender to the provider's test mailbox `delivered@resend.dev` — never to
 * tourneyhq.club, whose forwarder has an allowance (Ajay, 28 Oct). It proves
 * the key, the sending domain and the account; the canary then asks the
 * provider whether it was delivered (`emailLastEvent`).
 */
export async function sendCanaryEmail(): Promise<{ id: string; error: string }> {
  if (!resend) return { id: "", error: "RESEND_API_KEY is not set on the server." };
  try {
    const { data, error } = await resend.emails.send({
      from: FROM,
      to: "delivered@resend.dev",
      subject: "TourneyHQ canary",
      text: "The hourly check that production can send email. Nobody reads this.",
    });
    if (error) return { id: "", error: error.message };
    return { id: data?.id ?? "", error: data?.id ? "" : "No message id came back." };
  } catch (e) {
    return { id: "", error: e instanceof Error ? e.message : "unknown error" };
  }
}

/** The provider's last word on a message it accepted: "delivered", "bounced", "suppressed" … "" when it cannot say. */
export async function emailLastEvent(id: string): Promise<string> {
  // A READ of the provider's record, not a send: it goes to the raw client, past `deliver`.
  if (!client || !id) return "";
  try {
    const { data } = await client.emails.get(id);
    return data?.last_event ?? "";
  } catch {
    return "";
  }
}

export async function sendJoinRequestEmail(
  to: string,
  opts: {
    organizationName: string;
    askerName: string;
    askerEmail: string;
    note: string;
    toName?: string;
  },
): Promise<void> {
  if (!resend) {
    console.warn(`[email] RESEND_API_KEY not set — skipping join request to ${maskEmail(to)}.`);
    return;
  }

  const club = opts.organizationName || "your club";
  const base = appUrl().base;
  const note = opts.note.trim()
    ? `<blockquote style="margin:12px 0;padding-left:12px;border-left:3px solid ${EMAIL.flag}">${escapeHtml(opts.note.trim())}</blockquote>`
    : "";

  try {
    const { error } = await resend.emails.send({
      from: FROM,
      replyTo: SUPPORT_EMAIL,
      to,
      ...(await compose(
        `${opts.askerName} asked to join ${club} on TourneyHQ`,
        `<p><strong>${escapeHtml(opts.askerName)}</strong> (${escapeHtml(opts.askerEmail)}) asked to join <strong>${escapeHtml(club)}</strong> on TourneyHQ.</p>` +
          note +
          `<p>Nothing has changed yet. If you don't recognise them, decline — they are told nothing about you beyond the name already shown when they searched.</p>`,
        `You're getting this because you run ${escapeHtml(club)} on TourneyHQ.`,
        {
          preview: `${opts.askerName} is waiting for an answer.`,
          /**
           * `#access`, not the top of the page. Walked it on 2026-09-17: club
           * settings is a long screen — branding, colour, house defaults,
           * handicaps, money, plan — and the request sits under "Staff & access"
           * at the bottom. A link to `/organization` lands somebody who came to
           * answer one question in front of a logo upload form.
           */
          action: { label: "Answer the request", url: `${base}/organization#access` },
        },
      )),
    });
    if (error) {
      console.error(`[email] Resend rejected the join request notice for ${maskEmail(to)}: ${error.message}`);
      await recordFailure({
        kind: "join",
        reason: classifySendFailure(error.message, (error as { statusCode?: number }).statusCode),
        detail: error.message,
        organizationIds: [],
        toEmail: to,
        toName: opts.toName ?? "",
      });
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : "unknown error";
    console.error(`[email] Failed sending join request notice to ${maskEmail(to)}: ${message}`);
    await recordFailure({
      kind: "join",
      reason: classifySendFailure(message),
      detail: message,
      organizationIds: [],
      toEmail: to,
      toName: opts.toName ?? "",
    });
  }
}

export async function sendFieldStatusEmail(
  to: string,
  opts: {
    change: FieldChange;
    eventName: string;
    /** Free text, as the organizer typed it — "12-14 June", "Saturday". */
    eventDates: string;
    eventCourse: string;
    /** So a failure can be shown to the club it happened in. */
    organizationId: string;
    eventId: string;
    /** For the follow-up: an organizer needs to know who to call. */
    toName?: string;
    /** Whole days from the CLUB's today to the first round; null/absent = unknown. */
    daysToFirstRound?: number | null;
  },
): Promise<void> {
  if (!resend) {
    console.warn(`[email] RESEND_API_KEY not set — skipping field-status email to ${maskEmail(to)}.`);
    return;
  }

  const where = [opts.eventDates, opts.eventCourse].filter((s) => s.trim()).map(escapeHtml).join(" &middot; ");
  const eventName = escapeHtml(opts.eventName);
  const heading = where ? `<p>${where}</p>` : "";

  const replyLine = opts.change === "promoted" ? promotionReplyLine(opts.daysToFirstRound ?? null) : null;

  const subject =
    opts.change === "promoted"
      ? `A place has opened - you're in the field for ${opts.eventName}`
      : `Your place in ${opts.eventName} has changed`;

  const body =
    opts.change === "promoted"
      ? `<p>A place has opened in <strong>${eventName}</strong> and you have moved off the waitlist.</p>` +
        heading +
        `<p><strong>You are now confirmed in the field.</strong> Your place is held - there is nothing you need to do to accept it.</p>` +
        // Asks for a reply: with the first round three or more days away (or
        // undated) in the same 48 hours the organizer's badge turns into a
        // nudge; nearer than that, sooner ("as soon as you can", "straight
        // away"), worded by `promotionReplyLine` from the club's day that
        // `field-notify` tells it. A request, not a deadline: the place is
        // theirs either way, and saying otherwise would be a threat the
        // software does not carry out.
        (replyLine ? `<p>${replyLine.before}<strong>${replyLine.strong}</strong>${replyLine.after}</p>` : "")
      : `<p>The field for <strong>${eventName}</strong> has been resized, and you have been moved to the waitlist.</p>` +
        heading +
        `<p><strong>You are not currently in the field, so please do not travel to the course expecting to play.</strong></p>` +
        `<p>You keep your place in the queue, and we will be in touch if a place opens again. If you think this is a mistake, contact the organizer.</p>`;

  try {
    const { error } = await resend.emails.send({
      from: FROM,
      replyTo: SUPPORT_EMAIL,
      to,
      ...(await compose(subject, body, `You're getting this because you're entered in ${eventName} on TourneyHQ.`, {
        preview:
          opts.change === "promoted"
            ? "You're now confirmed in the field — nothing to do to accept."
            : "You're on the waitlist — please don't travel expecting to play.",
        organizationId: opts.organizationId,
      })),
    }, { organizationId: opts.organizationId, eventId: opts.eventId });
    if (error) {
      console.error(`[email] Resend rejected the field-status email for ${maskEmail(to)}: ${error.message}`);
      await recordFailure({
        kind: "field",
        reason: classifySendFailure(error.message, (error as { statusCode?: number }).statusCode),
        detail: error.message,
        organizationIds: [opts.organizationId],
        eventId: opts.eventId,
        // The address is kept, as for registration and unlike a reset. The
        // organizer entered this player themselves, so it leaks nothing they
        // did not already have, and "who do I need to phone" is the only useful
        // thing to do about a notification that did not arrive.
        toEmail: to,
        toName: opts.toName ?? "",
      });
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : "unknown error";
    console.error(`[email] Failed sending field-status email to ${maskEmail(to)}: ${message}`);
    await recordFailure({
      kind: "field",
      reason: classifySendFailure(message),
      detail: message,
      organizationIds: [opts.organizationId],
      eventId: opts.eventId,
      toEmail: to,
      toName: opts.toName ?? "",
    });
  }
}

/**
 * A LAPSED CLUB'S ARCHIVE IS ABOUT TO BE DELETED — to each of its owners, 30
 * days before and again 7 days before (Ajay, 2026-10-21, decision A4;
 * `services/club-archive.ts` decides when). One email per owner, so no owner's
 * address is shown to another.
 *
 * The club's name was typed by a person and is escaped; the day comes worded
 * at the club's own clock (`clubDayInWords`). The way to keep everything is the
 * one button: the plan screen, where resubscribing lifts the archive.
 */
export async function sendArchiveNoticeEmail(n: {
  to: string[];
  organizationId: string;
  organizationName: string;
  days: 30 | 7;
  until: string;
  tournaments: number;
}): Promise<void> {
  const club = n.organizationName || "your club";
  if (!resend) {
    console.warn(`[email] RESEND_API_KEY not set — skipping the ${n.days}-day archive notice to ${n.to.length} owner(s).`);
    return;
  }
  const base = appUrl().base;
  const what = n.tournaments === 1 ? "1 tournament" : `${n.tournaments} tournaments`;
  const subject = `${club}: your archived tournaments are deleted on ${n.until}`;
  const body =
    `<p>The paid plan for <strong>${escapeHtml(club)}</strong> on TourneyHQ has ended, and its ${escapeHtml(what)} ${n.tournaments === 1 ? "has" : "have"} been kept read-only since.</p>` +
    `<p><strong>${n.days === 7 ? "In 7 days" : "In 30 days"}, on ${escapeHtml(n.until)}, ${n.tournaments === 1 ? "it is" : "they are"} deleted for good</strong> — entries, cards, results, prizes and money records.</p>` +
    `<p>To keep everything, choose a plan again before then: every tournament carries on exactly where it stopped. Or download what you want to keep from Results on each tournament.</p>`;
  for (const to of n.to) {
    const fail = async (message: string, statusCode?: number) =>
      recordFailure({
        kind: "archive",
        reason: classifySendFailure(message, statusCode),
        detail: message,
        organizationIds: [n.organizationId],
        toEmail: to,
      });
    try {
      const { error } = await resend.emails.send({
        from: FROM,
        replyTo: SUPPORT_EMAIL,
        to,
        ...(await compose(subject, body, `You're getting this because you own ${escapeHtml(club)} on TourneyHQ.`, {
          preview: `Choose a plan before ${n.until} to keep every tournament.`,
          action: { label: "Keep everything", url: `${base}/organization#plan` },
          organizationId: n.organizationId,
        })),
      }, { organizationId: n.organizationId });
      if (error) {
        console.error(`[email] Resend rejected the archive notice for ${maskEmail(to)}: ${error.message}`);
        await fail(error.message, (error as { statusCode?: number }).statusCode);
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : "unknown error";
      console.error(`[email] Failed sending the archive notice to ${maskEmail(to)}: ${message}`);
      await fail(message);
    }
  }
}
