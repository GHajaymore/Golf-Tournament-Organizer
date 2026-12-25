"use client";
import { useId, useState, useTransition } from "react";
import { confirmEntryCode, registerForEvent, type RegisterResult } from "@/app/actions/register";
import { EMAIL_CODE_WORDS } from "@/lib/domain/email-code";
import type { ApprovalMode } from "@/lib/domain/registration-intake";
import type { RegistrationPrefill } from "@/lib/services/registration";
import { formatDeadline } from "@/lib/deadline";
import { indexFigure } from "@/lib/domain/handicap-label";
import { Icon } from "./Icon";

/**
 * The self-service registration form.
 *
 * A short, no-account form: name, email, handicap, and an optional phone. The
 * server is the authority on everything — capacity, the deadline, where the
 * entry lands — so this component's job is only to collect, show what the field
 * looks like right now, and report back what the server decided.
 */

interface Props {
  token: string;
  eventName: string;
  formatLabel: string;
  regDeadline: string;
  /** Field is full: a new entry waitlists. */
  waitlistOnly: boolean;
  /** Remaining confirmed places, or null for an unlimited field. */
  spotsLeft: number | null;
  approvalMode: ApprovalMode;
  prefill: RegistrationPrefill | null;
  /** This tournament asks for a mobile number and refuses without one. */
  requirePhone?: boolean;
  /** How this tournament writes a date; omitted falls back to the default. */
  locale?: string;
  /**
   * The visitor is signed in — a member sent here from their own Events screen
   * to give the one detail one-tap entry was missing. Their confirmation then
   * leads back into the app: this page has no navigation, and inside the
   * installed app there is no browser back button, so "You're in!" was a room
   * with no door (walked 2026-09-27).
   */
  signedIn?: boolean;
  /** The club's word for who runs it — organizer or organiser (`golf-terms.ts`). */
  organizer?: string;
}

/** The home page's sign-in, coming back to the member's own screen after. */
export const SIGN_IN_TO_ME = "/?next=%2Fme#signin";

/** True for a field at its own limit and for one at its plan's (24 Dec 2026): somebody entering is told neither whose limit it is. */
export const EVERY_PLACE_TAKEN = "Every place is taken";

/** They were never asked for a password: the way to choose one is under the sign-in's refusal, so it says to expect that. */
const NO_PASSWORD_YET =
  "No password yet? On the next screen, type this email and any password. When it is refused, press “Invited, and never set a password?” and choose yours.";

/**
 * What the confirmation says, and whether it leads back into the app.
 *
 * A signed-in member is not told to "use this email to sign in" — they are
 * signed in — and is given the way back to their Events screen, which is where
 * they came from (see `signedIn`).
 */
export function entryReceipt(
  done: Pick<RegisterResult, "already" | "status">,
  eventName: string,
  signedIn: boolean,
  organizer = "organizer",
): { heading: string; detail: string; good: boolean; backToApp: boolean; signIn: boolean; noPassword: string } {
  const heading = done.already
    ? "You're already registered"
    : done.status === "confirmed"
      ? "You're in!"
      : done.status === "waitlisted"
        ? "You're on the waitlist"
        : "Entry received";
  const detail = done.already
    ? `We already have you in the field for ${eventName}.`
    : done.status === "confirmed"
      ? `You're confirmed in the field for ${eventName}.${signedIn ? "" : " Use this email to sign in."}`
      : done.status === "waitlisted"
        ? `${EVERY_PLACE_TAKEN}, so you're on the waitlist. We'll be in touch if a place opens up.`
        : `Your entry is with the ${organizer} for approval. You'll hear once it's confirmed.`;
  /**
   * AND A SIGNED-OUT ENTRANT IS GIVEN THE DOOR IN (2026-10-04).
   *
   * "You're confirmed … Use this email to sign in." was the whole screen: no
   * button, no link, on a page with no navigation, reached from a link the
   * secretary texted. The member who has just entered is the person most
   * likely to want their tee time and, on the day, their card — and they were
   * left to find the sign-in on their own. Anybody holding a place, or a place
   * in the queue, is offered it; their first sign-in sets their password.
   */
  const signIn = !signedIn && (!!done.already || done.status === "confirmed" || done.status === "waitlisted");
  return { heading, detail, good: !!done.already || done.status === "confirmed", backToApp: signedIn, signIn, noPassword: signIn ? NO_PASSWORD_YET : "" };
}

export function RegisterClient({
  token,
  eventName,
  formatLabel,
  regDeadline,
  waitlistOnly,
  spotsLeft,
  approvalMode,
  prefill,
  requirePhone = false,
  locale,
  signedIn = false,
  organizer = "organizer",
}: Props) {
  const [name, setName] = useState(prefill?.name ?? "");
  const [email, setEmail] = useState(prefill?.email ?? "");
  const [handicap, setHandicap] = useState(
    // As a golfer writes it, which is also how the box reads it back: "+2.4", never "-2.4".
    prefill && prefill.handicap !== 0 ? indexFigure(prefill.handicap) : "",
  );
  const [handicapType, setHandicapType] = useState(prefill?.handicapType === "9" ? "9" : "18");
  const [phone, setPhone] = useState(prefill?.phone ?? "");
  const [error, setError] = useState("");
  const [done, setDone] = useState<RegisterResult | null>(null);
  // The address is proved before the entry is made: set once a code is on its way.
  const [codeSentTo, setCodeSentTo] = useState("");
  const [code, setCode] = useState("");
  const [resent, setResent] = useState(false);
  const [pending, startTransition] = useTransition();
  const uid = useId();

  const submit = () => {
    if (!name.trim()) {
      setError("Enter your name.");
      return;
    }
    if (!email.trim()) {
      setError("Enter your email.");
      return;
    }
    // After name and email, matching the server's order — a blank form should
    // complain about the first empty box, not the newest one. Checked here as
    // well as on the server only so the message arrives without a round trip;
    // the server still decides.
    if (requirePhone && !phone.trim()) {
      setError("Enter a mobile number — this tournament needs one to reach you on the day.");
      return;
    }
    setError("");
    startTransition(async () => {
      const result = await registerForEvent(token, {
        name,
        email,
        handicap,
        handicapType,
        phone,
      });
      if (!result.ok) {
        setError(result.error ?? "Something went wrong. Try again.");
        return;
      }
      if (result.needsCode) {
        setCodeSentTo(result.sentTo ?? "your email");
        return;
      }
      setDone(result);
    });
  };

  // The code typed back: the entry is made now, by the server, from what was held.
  const confirm = () => {
    setError("");
    startTransition(async () => {
      const result = await confirmEntryCode(token, email, code);
      if (!result.ok) {
        setError(result.error ?? "Something went wrong. Try again.");
        return;
      }
      setCodeSentTo("");
      setDone(result);
    });
  };

  // "Send a new code" is the same press as Register: the form is still here.
  const sendAnother = () => {
    setError("");
    setResent(false);
    startTransition(async () => {
      const result = await registerForEvent(token, { name, email, handicap, handicapType, phone });
      if (!result.ok) {
        setError(result.error ?? "Something went wrong. Try again.");
        return;
      }
      setResent(true);
    });
  };

  // The address is proved first (security sweep M5): nobody is entered until the
  // code that was emailed to it is typed back.
  if (codeSentTo && !done) {
    return (
      <form
        className="card elev-sm"
        style={{ gap: 12 }}
        onSubmit={(e) => {
          e.preventDefault();
          confirm();
        }}
      >
        <h2 style={{ fontSize: 19, margin: 0, fontFamily: "var(--font-heading)" }}>{EMAIL_CODE_WORDS.entryHeading}</h2>
        <p className="text-muted" style={{ fontSize: 13.5, margin: 0 }}>{EMAIL_CODE_WORDS.entryLine(codeSentTo)}</p>
        <div className="field">
          <label htmlFor={`${uid}-code`}>{EMAIL_CODE_WORDS.box}</label>
          <input
            id={`${uid}-code`}
            className="input"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder={EMAIL_CODE_WORDS.placeholder}
            inputMode="numeric"
            autoComplete="one-time-code"
          />
        </div>
        <button type="submit" className="btn btn-primary btn-block" disabled={pending}>
          {pending ? EMAIL_CODE_WORDS.confirming : EMAIL_CODE_WORDS.confirm}
        </button>
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 13 }}>
          <button type="button" className="btn btn-ghost" disabled={pending} onClick={sendAnother}>
            {resent ? EMAIL_CODE_WORDS.resent : EMAIL_CODE_WORDS.resend}
          </button>
          <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => { setCodeSentTo(""); setCode(""); setError(""); }}>
            {EMAIL_CODE_WORDS.startAgain}
          </button>
        </div>
        {error && (
          <p role="alert" style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
            <Icon name="warning-circle" /> {error}
          </p>
        )}
      </form>
    );
  }

  // Confirmation — this IS the receipt (email is best-effort and deferred).
  if (done) {
    const { heading, detail, good, backToApp, signIn, noPassword } = entryReceipt(done, eventName, signedIn, organizer);
    return (
      <div className="card elev-sm" style={{ alignItems: "center", textAlign: "center", gap: 10, padding: "26px 20px" }}>
        <Icon name={good ? "ph-fill ph-check-circle" : "ph ph-clock"}
          style={{ fontSize: 34, color: good ? "var(--color-accent-2-200)" : "var(--color-accent-200)" }}
        />
        <h2 style={{ fontSize: 20, margin: 0, fontFamily: "var(--font-heading)" }}>{heading}</h2>
        <p className="text-muted" style={{ fontSize: 13.5, margin: 0, maxWidth: 340 }}>{detail}</p>
        {backToApp && (
          <a href="/me/events" className="btn btn-primary" style={{ marginTop: 6, minHeight: 44 }}>
            Back to your events
          </a>
        )}
        {signIn && (
          // The sign-in on the home page, returning to their own screen.
          <a href={SIGN_IN_TO_ME} className="btn btn-primary" style={{ marginTop: 6, minHeight: 44 }}>
            Sign in to see your entry
          </a>
        )}
        {noPassword && <p className="text-muted" style={{ fontSize: 13, margin: 0, maxWidth: 340 }}>{noPassword}</p>}
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {/* What the field looks like right now. */}
      <div
        className="card elev-sm"
        style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}
      >
        <Icon name={waitlistOnly ? "ph ph-hourglass-medium" : "ph ph-door-open"}
          style={{ fontSize: 18, color: waitlistOnly ? "var(--color-accent-200)" : "var(--color-accent-200)" }}
        />
        <span style={{ fontSize: 13, flex: 1, minWidth: 200 }}>
          {waitlistOnly ? (
            <strong>{EVERY_PLACE_TAKEN}: you would join the waitlist</strong>
          ) : spotsLeft === null ? (
            "Open for entries"
          ) : (
            <>
              <strong>{spotsLeft}</strong> {spotsLeft === 1 ? "place" : "places"} left
            </>
          )}
          <span className="text-muted">
            {" · "}
            {formatLabel}
            {regDeadline ? ` · closes ${formatDeadline(regDeadline, locale)}` : ""}
          </span>
        </span>
      </div>

      {approvalMode === "approve" && (
        <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
          <Icon name="info" /> Entries for this event are confirmed by the {organizer}, so yours will be
          held for approval.
        </p>
      )}

      {/* EVERY BOX NAMED BY ITS CAPTION (2026-09-26). The captions were on
          screen and attached to nothing, so a screen reader announced six
          unlabelled boxes on the first page a member ever opens. #627 named
          every console and player control and missed this one, which is
          neither. */}
      <div className="card elev-sm" style={{ gap: 12 }}>
        <div className="field">
          <label htmlFor={`${uid}-name`}>Your name</label>
          <input
            id={`${uid}-name`}
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Full name"
            autoComplete="name"
          />
        </div>
        <div className="field">
          <label htmlFor={`${uid}-email`}>Email</label>
          <input
            id={`${uid}-email`}
            className="input"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@email"
            autoComplete="email"
          />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <div className="field">
            <label htmlFor={`${uid}-hcp`}>Handicap index</label>
            <input
              id={`${uid}-hcp`}
              className="input"
              value={handicap}
              onChange={(e) => setHandicap(e.target.value)}
              placeholder="e.g. 12.4"
              inputMode="text"
            />
          </div>
          <div className="field">
            <label htmlFor={`${uid}-hcp-type`}>Index is a…</label>
            <select
              id={`${uid}-hcp-type`}
              className="input"
              value={handicapType}
              onChange={(e) => setHandicapType(e.target.value)}
            >
              <option value="18">18-hole</option>
              <option value="9">9-hole</option>
            </select>
          </div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <div className="field">
            <label htmlFor={`${uid}-phone`}>
              Mobile{" "}
              {requirePhone ? (
                <span className="text-muted">· required</span>
              ) : (
                <span className="text-muted">· optional</span>
              )}
            </label>
            <input
              id={`${uid}-phone`}
              className="input"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+1…"
              required={requirePhone}
              inputMode="tel"
              autoComplete="tel"
            />
            {/* Why, not just that. A required field with no reason beside it is
                the one people abandon; a required field with a reason is the
                one they fill in. */}
            {requirePhone && (
              <span className="text-muted" style={{ fontSize: 13 }}>
                The {organizer} needs this to reach you on the day.
              </span>
            )}
          </div>
          {/* NO "Preferred tee" BOX. There was one, and what a stranger typed in
              it became the tees they were scored off, ahead of their flight's.
              The organizer decides the tees — see `TEE_POLICY`. */}
        </div>

        <button type="button" className="btn btn-primary btn-block" disabled={pending} onClick={submit}>
          <Icon name="check" /> {pending ? "Registering…" : waitlistOnly ? "Join the waitlist" : "Register"}
        </button>
        {error && (
          <p role="alert" style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
            <Icon name="warning-circle" /> {error}
          </p>
        )}
      </div>
    </div>
  );
}
