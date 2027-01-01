"use client";
import { useId, useRef, useState, useTransition } from "react";
import { setInviteMessage } from "@/app/actions/tournament";
import { Icon } from "@/components/Icon";
import { SaveState, useSaveStatus } from "@/components/SaveState";
import { bringIntoView } from "@/lib/bring-into-view";
import { inWords } from "@/lib/press-in-words";
import { suggestedInvite } from "@/lib/registration";
import { useCopied } from "./PublicLink";

/**
 * INVITE PLAYERS ON THE ENTRIES ROOM (S3 of K7, piece E5): the old screen's card, moved. The same door (`setInviteMessage`), the
 * same message, the same five ways to send it. Nothing is sent by the app: each button hands the message to the phone's own
 * WhatsApp, texts or share sheet, or copies it.
 *
 * Two things differ, both the room's rules: no button is filled, and the message's save goes through `inWords`, so one that did
 * not land is said under the box. The box is saved when it is left after being typed in; it never compares itself with the screen.
 */
interface InvitePlayersProps {
  /** The sign-up link, or "" until entries have been opened once: with none there is nothing to invite anyone to. */
  url: string;
  event: { name: string; dates: string; course: string; organizationName: string; inviteMessage: string };
  /** An archived event: the message reads and is not changed. */
  archived: boolean;
}

export function InvitePlayers({ url, event, archived }: InvitePlayersProps) {
  const id = useId();
  const [invite, setInvite] = useState(event.inviteMessage);
  /** Typed in since it was last sent. */
  const typed = useRef(false);
  const [pending, startSave] = useTransition();
  const [notSaved, setNotSaved] = useState("");
  const status = useSaveStatus(pending, notSaved !== "");
  const { copied, copy } = useCopied();

  // Signed with the club's name so the recipient recognises who it is from: a bare link from an unknown app reads like spam.
  const signature = event.organizationName ? `\n— ${event.organizationName}` : "";
  // A PLACEHOLDER, never a stored value: rebuilt from the tournament each time, so it cannot be wrong about the date. It is also
  // what is SENT while the box is empty, so no member is handed a signature and a bare link.
  const suggestion = suggestedInvite({ name: event.name, dates: event.dates, course: event.course });
  const body = invite.trim() || suggestion;
  // The link that signs somebody up, never the site's front door: the token IS the invitation.
  const fullMessage = `${body}${signature}${url ? `\n\nSign up: ${url}` : ""}`;

  const sendWhatsApp = () => window.open(`https://wa.me/?text=${encodeURIComponent(fullMessage)}`, "_blank", "noopener");
  const sendSms = () => {
    window.location.href = `sms:?&body=${encodeURIComponent(fullMessage)}`;
  };
  const shareNative = async () => {
    const nav = navigator as Navigator & { share?: (d: { text: string; title?: string }) => Promise<void> };
    if (!nav.share) return copy(fullMessage, "share");
    try {
      await nav.share({ title: event.name, text: fullMessage });
    } catch {
      /* cancelled */
    }
  };
  const left = () => {
    // Left as it was: nothing is saved, and nothing is said.
    if (!typed.current) return;
    typed.current = false;
    startSave(async () => {
      setNotSaved("");
      const res = await inWords(async (): Promise<{ ok: boolean; error?: string }> => {
        await setInviteMessage(invite);
        return { ok: true };
      });
      if (!res.ok) {
        typed.current = true;
        setNotSaved(res.error ?? "The message was not saved. Try again.");
      }
    });
  };

  return (
    <section className="e-part" aria-label="Invite players">
      <span className="e-part-title">Invite players</span>
      <p className="e-note">
        Share the sign-up message and link. (Direct sending to a WhatsApp group needs the WhatsApp Business API — for now this opens a
        share sheet you confirm.)
      </p>
      <div className="field">
        <label htmlFor={id}>Message</label>
        <textarea
          id={id}
          className="input e-message"
          rows={3}
          value={invite}
          placeholder={suggestion}
          readOnly={archived}
          onChange={(e) => {
            typed.current = true;
            setInvite(e.target.value);
          }}
          onBlur={left}
        />
        <SaveState status={status} />
        {notSaved && (
          <p role="alert" className="form-error e-refused" ref={bringIntoView}>
            {notSaved}
          </p>
        )}
      </div>
      {/* Every one of these buttons puts the link in front of a member, and a link with no token is a dead end: better to say why. */}
      {!url && (
        <p className="e-warn">
          <Icon name="warning-circle" /> Open entries first — the sign-up link doesn&rsquo;t exist until you do, so there is nothing to
          invite anyone to yet.
        </p>
      )}
      <div className="e-presses">
        <button type="button" className="btn btn-secondary e-press" onClick={sendWhatsApp} disabled={!url}>
          <Icon name="whatsapp-logo" weight="fill" /> WhatsApp
        </button>
        <button type="button" className="btn btn-secondary e-press" onClick={sendSms} disabled={!url}>
          <Icon name="chat-text" /> SMS / Text
        </button>
        <button type="button" className="btn btn-secondary e-press" onClick={shareNative} disabled={!url}>
          <Icon name="share-network" /> {copied === "share" ? "Copied" : "Share…"}
        </button>
        <button type="button" className="btn btn-secondary e-press" onClick={() => copy(fullMessage, "msg")} disabled={!url}>
          <Icon name="copy" /> {copied === "msg" ? "Copied" : "Copy message"}
        </button>
        <button type="button" className="btn btn-secondary e-press" onClick={() => copy(url, "link")} disabled={!url}>
          <Icon name="link" /> {copied === "link" ? "Copied" : "Copy link"}
        </button>
      </div>
    </section>
  );
}
