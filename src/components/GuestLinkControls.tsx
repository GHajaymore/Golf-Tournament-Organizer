"use client";
import { useState, useTransition } from "react";
import { Icon } from "./Icon";
import { FORGET_ME_ON_THIS_PHONE } from "@/lib/domain/guest-waiting-words";
import { choosePlayerView, forgetThisPhone } from "@/app/actions/player-link";
import { thisDevicesPushEndpoint } from "@/lib/push-client";
import { dropGuestCode } from "@/lib/guest-code-memory";
import { useSecondTap } from "./useSecondTap";

/**
 * A GUEST'S OWN TWO CONTROLS in the player shell (J39/J40 PR 1).
 *
 * "Forget me on this phone" takes the place of Sign out for a guest: there is
 * no account to leave. It clears the link from THIS browser and revokes
 * nothing — the slip in their pocket still opens it. Confirmed first, as Sign
 * out is, because a tap by feel on a phone passed round a fourball is easy.
 * It also stops the guest's notices on THIS phone (review of #1133, SEC-1).
 * The endpoint is asked through `push-client.ts`, which never waits for ever
 * (a Forget press must always land, as a Sign out must); the browser keeps its
 * subscription, since another identity on this phone may still hold it.
 */

export function GuestForget({ frame = false }: { /** The new look, where the yes is drawn in the asking press's place: it takes no tap for a moment. */ frame?: boolean }) {
  const [asking, setAsking] = useState(false);
  const unread = useSecondTap(String(asking));
  const [pending, start] = useTransition();
  if (!asking) {
    return (
      <button type="button" className="btn btn-secondary" style={{ fontSize: 13, padding: "6px 10px" }} onClick={() => setAsking(true)}>
        <Icon name="sign-out" /> {FORGET_ME_ON_THIS_PHONE}
      </button>
    );
  }
  return (
    <span style={{ display: "inline-flex", gap: 6 }}>
      <button
        type="button"
        className="btn btn-primary"
        style={{ fontSize: 13, padding: "6px 10px" }}
        disabled={pending}
        {...(frame ? unread : undefined)}
        // This browser's push endpoint, so the guest's notices stop on this phone too (SEC-1). The
        // action itself redirects to /p; no navigation here, or the two race (QA finding G638-1 #2). The code the
        // page holds goes first: the redirect is a soft one and page memory outlives it (security review, 9 Dec).
        onClick={() =>
          start(async () => {
            dropGuestCode();
            await forgetThisPhone(await thisDevicesPushEndpoint());
          })
        }
      >
        Forget
      </button>
      <button type="button" className="btn btn-secondary" style={{ fontSize: 13, padding: "6px 10px" }} onClick={() => setAsking(false)}>
        Keep
      </button>
    </span>
  );
}

/**
 * A BROWSER HOLDING BOTH A SIGN-IN AND A PLAYER LINK (the review's S4): one
 * line saying which this screen is looking through, and the other beside it.
 * The two are never merged; pressing switches between two things this browser
 * already holds and grants nothing new.
 */
export function PlayerViewSwitchLine({ line, button, to }: { line: string; button: string; to: "guest" | "account" }) {
  const [pending, start] = useTransition();
  return (
    <div
      className="no-print"
      data-testid="player-view-switch"
      style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", padding: "8px 16px", borderBottom: "1px solid var(--color-divider)", fontSize: 13 }}
    >
      <span style={{ minWidth: 0 }}>{line}</span>
      <button
        type="button"
        className="btn btn-secondary"
        style={{ fontSize: 13, padding: "4px 10px" }}
        disabled={pending}
        onClick={() =>
          start(async () => {
            await choosePlayerView(to);
            window.location.assign("/me");
          })
        }
      >
        {button}
      </button>
    </div>
  );
}
