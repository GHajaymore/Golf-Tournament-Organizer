"use client";
import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import { getVapidPublicKey, savePushSubscription, removePushSubscription } from "@/app/actions/push";
import { deviceFrom, endpointFingerprint, pushToggleState, pushUnavailableWords } from "@/lib/domain/push-device";
import {
  pushRegistration,
  pushSupported,
  subscribeThisBrowser,
  subscriptionOf,
  thisBrowsersSubscription,
  TURN_OFF_FAILED,
  turnOffThisBrowser,
} from "@/lib/push-client";

/**
 * Why alerts cannot reach this device, and what still works (safety sweep
 * G-3): one quiet card, said where the Turn on button would have been.
 */
export function PushUnavailableNote({ words }: { words: NonNullable<ReturnType<typeof pushUnavailableWords>> }) {
  return (
    <div className="card elev-sm" role="note" style={{ display: "flex", flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
      <Icon name="megaphone" style={{ color: "var(--color-accent-200)", fontSize: 20, flex: "none", marginTop: 2 }} />
      <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
        <span style={{ fontSize: 14, fontWeight: 600 }}>{words.title}</span>
        {words.lines.map((line) => (
          <span key={line} className="text-muted" style={{ fontSize: 14, lineHeight: 1.4 }}>
            {line}
          </span>
        ))}
      </span>
    </div>
  );
}

/**
 * Turn on tee-time alerts — the opt-in for web push.
 *
 * Email is the wrong rail for a tee time posted an hour before play (Ajay,
 * 2026-09-24): players won't check an inbox in time. Push reaches the phone.
 * This is where a member grants it, once.
 *
 * DELIBERATELY SELF-EFFACING. Push needs three things a given browser may not
 * have — a service worker, the Push API, and Notifications — and iOS only
 * allows it in an INSTALLED PWA. Where any of that is missing, or push is not
 * configured on the server (no VAPID key), this renders nothing rather than
 * offering an alert that can never arrive — EXCEPT on an iPhone (2026-11-14,
 * safety sweep G-3), where it says why in a few short lines and what still
 * works, because there "nothing" left a player believing a locked phone would
 * be told that play was suspended. And once alerts are on it shrinks to
 * a single line, so it is a prompt, not a permanent fixture on a screen Ajay
 * asked to keep uncluttered.
 */

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

type State = "checking" | "unavailable" | "off" | "on" | "blocked";

export function PushToggleClient({
  mine,
  guestEvent,
}: {
  /**
   * Fingerprints of the signed-in person's own devices with alerts on
   * (`pushFingerprintsFor`). "On" means THIS browser's subscription is one of
   * them, never merely that the browser holds one (safety sweep G-4).
   */
  mine: readonly string[];
  /**
   * The event a GUEST's link is for, or null for an account (simplicity review
   * of #1133, findings 3 and 5). A guest's alerts are for that one event, so
   * the switch names it: one phone holding an account at one club and a link
   * at another then says whose switch this is. An account's alerts reach every
   * event of theirs, so its switch names none.
   */
  guestEvent: string | null;
}) {
  const [state, setState] = useState<State>("checking");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** Why alerts cannot work here and what still does, where there is something useful to say (G-3). */
  const [why, setWhy] = useState<ReturnType<typeof pushUnavailableWords>>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const supported = pushSupported() && "Notification" in window;
      if (!supported) {
        // An iPhone in Safari lands here every time: Apple allows web push only
        // from the Home Screen. Say so, and what still works, rather than
        // vanishing (safety sweep G-3).
        const nav = navigator as Navigator & { standalone?: boolean };
        const standalone = typeof window.matchMedia === "function" && window.matchMedia("(display-mode: standalone)").matches;
        setWhy(pushUnavailableWords(deviceFrom(nav, standalone), { guest: guestEvent !== null }));
        return setState("unavailable");
      }
      // No registered service worker (e.g. the dev server never registers one)
      // means nothing to subscribe against — treat as unavailable rather than
      // offering a button that cannot work.
      const reg = await pushRegistration();
      if (!reg) return void (!cancelled && setState("unavailable"));
      if (Notification.permission === "denied") return void (!cancelled && setState("blocked"));
      const sub = await subscriptionOf(reg);
      const browserFingerprint = sub ? await endpointFingerprint(sub.endpoint).catch(() => null) : null;
      if (!cancelled) setState(pushToggleState({ browserFingerprint, mine }));
    })();
    return () => {
      cancelled = true;
    };
  }, [mine, guestEvent]);

  const enable = async () => {
    setError("");
    setBusy(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "blocked" : "off");
        return;
      }
      const key = await getVapidPublicKey();
      if (!key) {
        setState("unavailable");
        return;
      }
      // Cast: a Uint8Array is a BufferSource, but TS 5.7's typed-array
      // generics don't narrow the ArrayBufferLike backing to ArrayBuffer.
      const sub = await subscribeThisBrowser(urlBase64ToUint8Array(key) as BufferSource);
      const json = sub.toJSON();
      const res = await savePushSubscription({
        endpoint: sub.endpoint,
        keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" },
      });
      if (!res.ok) {
        setError(res.error ?? "Couldn't turn on alerts.");
        return;
      }
      setState("on");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't turn on alerts.");
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    setError("");
    setBusy(true);
    try {
      const sub = await thisBrowsersSubscription();
      // The server removes the caller's own row on this endpoint (the #1133 security review F-3), then
      // the browser's own subscription goes, EVEN WHEN THE SERVER REFUSED (B58 R-3): the push service
      // answers 410 for it from then on, so every row on this phone is deleted at the next notice.
      // THIS PHONE stops, and a refusal is said after.
      if (sub) {
        // Through the Turn off route, which the browser can cancel: a server action could not be, and a
        // retry (or any later press) queued behind a silent one (B47 part 4, `forgetThroughRoute`).
        // MUTATION (claude/b47-turnoff-timeout-mut-v2): the queued design put back, the server action.
        const { stopped, error: refused } = await turnOffThisBrowser(sub, (endpoint) => removePushSubscription(endpoint));
        if (!stopped) {
          setError(refused || TURN_OFF_FAILED);
          return;
        }
        if (refused) setError(`Alerts are off on this phone. ${refused}`);
      }
      setState("off");
    } catch (e) {
      setError(e instanceof Error ? e.message : TURN_OFF_FAILED);
    } finally {
      setBusy(false);
    }
  };

  if (state === "unavailable" && why) return <PushUnavailableNote words={why} />;
  if (state === "checking" || state === "unavailable") return null;

  /**
   * BLOCKED IS AN ANSWER, so it is one line, not a card (2026-10-06). A player
   * who said no to notifications was shown the full prompt on every visit to
   * Today, asking them to go into their browser settings — a nag on the one
   * screen kept to the moment. Said once, quietly, like "alerts are on".
   */
  if (state === "blocked") {
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, color: "var(--color-text-muted)" }}>
        <Icon name="megaphone" style={{ color: "var(--color-accent-200)" }} />
        <span>Tee-time alerts are blocked in your browser settings.</span>
      </div>
    );
  }

  if (state === "on") {
    return (
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8, fontSize: 13, color: "var(--color-text-muted)" }}>
        <Icon name="megaphone" style={{ color: "var(--color-accent-200)" }} />
        {guestEvent && <span>{guestEvent}:</span>}
        <span>Tee-time alerts are on.</span>
        <button
          type="button"
          onClick={disable}
          disabled={busy}
          className="btn-link"
          style={{ fontSize: 13, padding: 0, background: "none", border: "none", color: "var(--color-accent-200)", cursor: "pointer", textDecoration: "underline" }}
        >
          {busy ? "…" : "Turn off"}
        </button>
        {error && (
          <span className="form-error" style={{ fontSize: 13 }}>
            {error}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="card elev-sm" style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
      <Icon name="megaphone" style={{ color: "var(--color-accent-200)", fontSize: 20, flex: "none" }} />
      <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 1 }}>
        <span style={{ fontSize: 14, fontWeight: 600 }}>Get tee-time alerts</span>
        <span className="text-muted" style={{ fontSize: 14, lineHeight: 1.4 }}>
          {guestEvent ? `For ${guestEvent}, when your tee time is posted or changes.` : "When your tee time is posted or changes."}
        </span>
        {error && (
          <span className="form-error" style={{ fontSize: 13, marginTop: 2 }}>
            {error}
          </span>
        )}
      </span>
      <button type="button" onClick={enable} disabled={busy} className="btn btn-secondary touch-target" style={{ flex: "none" }}>
        {busy ? "Turning on…" : "Turn on"}
      </button>
    </div>
  );
}
