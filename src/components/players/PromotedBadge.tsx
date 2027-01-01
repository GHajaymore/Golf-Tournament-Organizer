"use client";
import { useEffect, useState } from "react";
import { promotionState } from "@/lib/domain/promotion";

/**
 * "Promoted 2 days ago", beside a player who came off the waitlist.
 *
 * The organizer's half of the promise the registration email makes. The player
 * is asked to say if they can no longer play (within 48 hours, or sooner
 * when the round is near); this is how
 * somebody notices that they have not, and picks up the phone.
 *
 * It is a prompt to chase, never a status. The player is in the field either
 * way — nothing here is provisional, nothing expires, and no other screen has
 * to know this badge exists.
 *
 * Rendered on the client on purpose: "2 days ago" against the reader's own
 * clock is the point, and computing it on the server would freeze it at
 * whatever the page was last rendered.
 */
export function PromotedBadge({ promotedAt }: { promotedAt?: string | null }) {
  /**
   * "Rendered on the client on purpose" above is half right, and the half it
   * misses is what made this a bug: a `"use client"` component is still
   * SERVER-rendered for the initial HTML. Both sides ran `Date.now()`, so a
   * badge sitting either side of the 48-hour line went out as one label and
   * hydrated as the other — React #418, the same fault as `MessagesClient`'s
   * relative timestamps and the one `LiveRefresh` documents.
   *
   * Mount-only, so the server and the first client render agree. Until then
   * there is no clock and the badge is not drawn; a waitlist badge is not
   * worth a mismatch, and it appears on the same tick as everything else.
   */
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => setNow(Date.now()), []);

  if (now === null) return null;
  const state = promotionState(promotedAt, now);
  if (state.kind === "none") return null;
  const overdue = state.kind === "overdue";
  return (
    <span
      // `text-muted` and the two tokens below are the ones this app actually
      // defines. `--color-warning` was invented when this was written and
      // resolved to nothing, which is why it was avoided; it is a real token
      // since #464. `danger` is still right here — an unanswered promotion is
      // a problem to chase, not a caution.
      className={overdue ? undefined : "text-muted"}
      title={
        overdue
          ? "Promoted off the waitlist and not heard from since — worth a call to confirm they are playing."
          : "Promoted off the waitlist. They were asked to tell you if they cannot play."
      }
      style={{
        marginLeft: 8,
        fontSize: 13,
        fontWeight: 500,
        padding: "1px 7px",
        borderRadius: 999,
        whiteSpace: "nowrap",
        color: overdue ? "var(--color-danger)" : undefined,
        border: `1px solid ${overdue ? "var(--color-danger)" : "var(--color-divider)"}`,
      }}
    >
      {state.label}
    </span>
  );
}
