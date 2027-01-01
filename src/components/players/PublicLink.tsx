"use client";
import { useId, useOptimistic, useState, useSyncExternalStore, useTransition } from "react";
import { rotatePublicToken, setRequirePhone } from "@/app/actions/tournament";
import { GuestEntrySwitch } from "@/components/GuestEntryStaff";
import { Icon } from "@/components/Icon";
import { SignUpPoster } from "@/components/SignUpPoster";
import { useCaughtUp } from "@/components/useAction";
import { bringIntoView } from "@/lib/bring-into-view";
import { PUBLIC_LINK } from "@/lib/domain/entries-terms";
import { GUEST_WORDS } from "@/lib/domain/guest-entry";
import { inWords } from "@/lib/press-in-words";
import { parseDeadlineIso, type EntriesOpen } from "@/lib/registration";

/**
 * THE PUBLIC SIGN-UP LINK ON THE ENTRIES ROOM (S3 of K7, piece E5): the old screen's card, moved. The same doors
 * (`rotatePublicToken`, `setRequirePhone`), the same payloads, the same sentences; `SignUpPoster` and `GuestEntrySwitch` are
 * mounted as they are. Two things differ, both the room's rules: no button is filled (the one primary is the Dock's), and each
 * door is asked through `inWords`, so a press with no answer says so beside itself and keeps the screen.
 *
 * The link's own line (`PublicLinkLine`) is a piece of its own because of WHERE it stands: above Customise while nobody is in and
 * entries are open, inside it otherwise (`linkStandsAbove`). It is on the page once.
 */

/** The page's origin never changes while it is open, so nothing to subscribe to. */
const noSubscription = () => () => {};

/**
 * The link that signs somebody up, or "" until entries have been opened once (the token is made then). The site's address is read
 * AFTER hydration: the server draws "/register/…" and the browser the whole address straight after, which both sides agree on.
 */
export function useSignUpUrl(token: string | null): string {
  const origin = useSyncExternalStore(
    noSubscription,
    () => window.location.origin,
    () => "",
  );
  return token ? `${origin}/register/${token}` : "";
}

/** Copy, and "Copied" on the button that was pressed for a moment. A browser that refuses says nothing, as on the old screen. */
export function useCopied(): { copied: string; copy: (text: string, tag: string) => Promise<void> } {
  const [copied, setCopied] = useState("");
  const copy = async (text: string, tag: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(tag);
      setTimeout(() => setCopied(""), 1600);
    } catch {
      setCopied("");
    }
  };
  return { copied, copy };
}

/** The link in a box that selects itself, and Copy link. */
export function PublicLinkLine({ url }: { url: string }) {
  const id = useId();
  const { copied, copy } = useCopied();
  return (
    <div className="e-link" data-public-link="">
      <label className="e-link-name" htmlFor={id}>
        {PUBLIC_LINK}
      </label>
      <div className="e-link-row">
        <input id={id} className="input e-link-box" readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
        <button type="button" className="btn btn-secondary e-press" onClick={() => copy(url, "reg")}>
          <Icon name="copy" /> {copied === "reg" ? "Copied" : "Copy link"}
        </button>
      </div>
    </div>
  );
}

interface PublicLinkProps {
  url: string;
  entries: EntriesOpen;
  /** The link's line is drawn above Customise, so not again here. */
  lineAbove: boolean;
  event: {
    name: string;
    dates: string;
    course: string;
    city: string;
    guestEntryOpen: boolean;
    requirePhone: boolean;
    /** The closing day in words, for the poster's warning and the guests' switch; "" for none. */
    closeWords: string;
    startOn: string;
    regDeadline: string;
  };
  isAdmin: boolean;
  /** The setup lock, or an archived event: the switches are off. */
  locked: boolean;
  /** Archived: nothing is replaced. */
  archived: boolean;
}

export function PublicLink({ url, entries, lineAbove, event, isAdmin, locked, archived }: PublicLinkProps) {
  const [pending, startTransition] = useTransition();
  const caughtUp = useCaughtUp();
  // A tap shows at once, and falls back to what the club holds if it is refused.
  const [requirePhoneShown, showRequirePhone] = useOptimistic(event.requirePhone);
  const [refused, setRefused] = useState("");
  const closes = parseDeadlineIso(event.regDeadline);

  const newLink = () => {
    if (
      !window.confirm(
        `Replace the sign-up link?\n\nThe current link stops working immediately — anyone who already has it, including in an email you sent, will get 'this registration link isn't open'. You'll need to send the new one out.\n\n${GUEST_WORDS.newLinkConfirm}`,
      )
    ) {
      return;
    }
    startTransition(async () => {
      setRefused("");
      const res = await inWords(() => rotatePublicToken("registration"), { not: "The link was not replaced", nothingTyped: true });
      if (!res.ok) setRefused(res.error ?? "Couldn't replace that link.");
    });
  };

  return (
    <section className="e-part" aria-label={PUBLIC_LINK}>
      {lineAbove || !url ? (
        <span className="e-part-title">{PUBLIC_LINK}</span>
      ) : (
        <PublicLinkLine url={url} />
      )}
      <p className="e-note">Share a link and people sign themselves up — no account needed. Entries appear in the field.</p>

      {/* A published link on a tournament that is not taking entries is live, copyable, and turns away everybody who follows it. */}
      {entries.linkPublished && !entries.open && (
        <p className="e-warn">
          <Icon name="warning-circle" /> The link is live but this tournament is not taking entries — anyone who follows it is turned away
          {entries.status.short ? ` (${entries.status.short})` : ""}.
        </p>
      )}

      {url && (
        <>
          {/* Every copy of the old link dies the moment this runs, so it is confirmed. Organizer only. */}
          {isAdmin && !archived && (
            <div>
              <button type="button" className="btn btn-secondary e-press" disabled={pending} title="Replace this link — the old one stops working" onClick={newLink}>
                <Icon name="arrows-clockwise" /> New link
              </button>
            </div>
          )}
          <SignUpPoster
            url={url}
            name={event.name}
            when={event.dates.trim()}
            where={[event.course.trim(), event.city.trim()].filter(Boolean).join(", ")}
            guests={event.guestEntryOpen}
            // Entries close before the first day, so the poster outlives them.
            closeWarning={event.closeWords && event.startOn && closes && closes < event.startOn ? GUEST_WORDS.posterWarn(event.closeWords) : ""}
          />
          <GuestEntrySwitch on={event.guestEntryOpen} until={event.closeWords} locked={locked} />

          {/* Per tournament, on every plan: a phone number is not needed to run a competition, so it is the club's call. */}
          <div className="field">
            <label className="e-tick">
              <input
                type="checkbox"
                name="require-mobile"
                checked={requirePhoneShown}
                disabled={pending || locked}
                onChange={(e) => {
                  const on = e.target.checked;
                  startTransition(async () => {
                    setRefused("");
                    showRequirePhone(on);
                    const res = caughtUp(await inWords(() => setRequirePhone(on), { nothingTyped: true }));
                    if (!res.ok) setRefused(res.error ?? "That change was not saved.");
                  });
                }}
              />
              <span>
                <span className="e-tick-name">Require a mobile number</span>
                <span className="e-note e-tick-says">
                  {event.requirePhone
                    ? "The sign-up form asks for a mobile and won't accept an entry without one. Use this for a shotgun start, where you may need to ring a group that hasn't arrived."
                    : "The sign-up form asks for a mobile but accepts an entry without one. Most tournaments don't need it — every extra required field costs you entries."}
                </span>
              </span>
            </label>
          </div>
        </>
      )}
      {refused && (
        <p role="alert" className="form-error e-refused" ref={bringIntoView}>
          {refused}
        </p>
      )}
    </section>
  );
}
