"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { keepRound } from "@/app/actions/round-expiry";
import { Icon } from "./Icon";
import { MoreInfo } from "./MoreInfo";
import Link from "@/components/RoomLink";

/**
 * Telling somebody their round is temporary, while it still is.
 *
 * A casual round deletes itself once nobody has scored on it for about a day, and the whole
 * justification for that being acceptable is that the person it belongs to is
 * told BEFORE it happens and can stop it in one press. Without this banner the
 * feature is a scheduled data loss that nobody consented to; with it, it is a
 * default with an exit.
 *
 * So this is not decoration and must not be made subtle. It renders only on a
 * round that actually carries an expiry — never on a tournament, which has
 * none — and it disappears the moment the round is kept.
 */
export function RoundExpiryBanner({
  notice,
  canKeep,
  keepRefusal = null,
  short = "",
}: {
  /**
   * The casual round's one screen (2026-10-06): the warning in one line, with
   * the whole sentence behind the ⓘ. Still a bordered card with the clock and
   * the button — shorter is not subtler — because the card the golfer is
   * keeping sits directly beneath it and four lines of this pushed hole 1 off
   * the first screen.
   */
  short?: string;
  /**
   * Why this round cannot be kept at all — the Par terms (`casualKeepRefusal`).
   * Then there is no button to offer anybody, and the notice already names the
   * upgrade; the button that `keepRound` would refuse is not drawn.
   */
  keepRefusal?: string | null;
  /** Already-worded, from `expiryNotice`. Empty renders nothing. */
  notice: string;
  /**
   * Whether this viewer may keep it — staff of the round, which for a casual
   * round is whoever set it up.
   *
   * A player who cannot keep it is still TOLD. Hiding the warning from the
   * people whose scores are about to go is the wrong half to hide: the button
   * is the part they cannot use, the sentence is the part they need.
   */
  canKeep: boolean;
}) {
  const router = useRouter();
  const [kept, setKept] = useState(false);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  if (!notice || kept) return null;

  const keep = () =>
    startTransition(async () => {
      setError("");
      const res = await keepRound();
      if (!res.ok) {
        setError(res.error ?? "Couldn't keep this round.");
        return;
      }
      // Hidden immediately AND refreshed. The refresh is what makes the
      // server agree; hiding it locally is what stops the banner sitting
      // there claiming the round is about to go after it has been saved.
      setKept(true);
      router.refresh();
    });

  return (
    <div
      className="card elev-sm"
      style={{
        marginBottom: short ? 12 : 16,
        padding: short ? "8px 12px" : undefined,
        // `.card` is `display: flex; flex-direction: column`, so the row has to
        // be asked for. Three cards in this app came out as centred stacks
        // because an inline `display: flex` was assumed to undo that.
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        flexWrap: "wrap",
        borderColor: "var(--color-warning)",
      }}
    >
      <Icon name="clock" style={{ flex: "none" }} />
      <div style={{ minWidth: 0, flex: 1 }}>
        {short ? (
          <MoreInfo short={short}>{notice}</MoreInfo>
        ) : (
          <div style={{ fontSize: 13, lineHeight: 1.5 }}>{notice}</div>
        )}
        {error && (
          <div style={{ fontSize: 13, marginTop: 4, color: "var(--color-danger)" }}>{error}</div>
        )}
      </div>
      {canKeep && keepRefusal && (
        <Link className="btn btn-secondary" href="/organization#plan" style={{ minHeight: 44, flex: "none" }}>
          See plans
        </Link>
      )}
      {canKeep && !keepRefusal && (
        <button
          type="button"
          className="btn btn-primary"
          style={{ minHeight: 44, flex: "none" }}
          disabled={pending}
          onClick={keep}
        >
          {/* "Keep round" beside the one-line form — it says what it keeps.
              "Keep it" left the reader to work out what "it" was. */}
          {pending ? "Keeping…" : short ? "Keep round" : "Keep this round"}
        </button>
      )}
    </div>
  );
}
