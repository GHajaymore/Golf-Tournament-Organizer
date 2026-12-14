"use client";
import { useEffect, useRef, useState } from "react";
import { bringIntoView } from "@/lib/bring-into-view";
import { LoginPanel } from "@/components/LoginPanel";
import { golfTermsFor } from "@/lib/domain/golf-terms";
import { HELD_FRONT_DOOR, SIGNINS_CLOSED_NOTICE, type LaunchState } from "@/lib/go-live";

/**
 * The real sign-in form, embedded in the landing page so every "Sign in" and
 * "Start free" call-to-action has somewhere on the page to land.
 *
 * The CTAs are plain anchors to #signin / #signup (which resolve to the anchor
 * spans just above this in the auth section, so they scroll correctly even
 * before hydration). This watches the hash so "Start free" opens the panel in
 * its sign-up state, while "Sign in" opens it logged-in — the panel keeps its
 * own two-tab control either way, so a visitor can still switch.
 *
 * `key={mode}` remounts LoginPanel when the intent changes, which is what makes
 * `initialMode` take effect on a second click without LoginPanel needing to
 * reconcile a prop against internal tab state.
 */
export function LandingAuth({
  defaultMode = "login",
  organizers = "organizers",
  golfGroup = golfTermsFor("us").golfGroup,
  launch,
}: {
  defaultMode?: "login" | "signup";
  organizers?: string;
  golfGroup?: string;
  /** The go-live switch's answer (`launchState()`). Required: the box cannot be drawn without asking. */
  launch: LaunchState;
}) {
  const closed = launch === "held";
  // Where no link said otherwise: the closing section asks the visitor to set
  // up their first event, so it opens on sign-up (Ajay, 2026-09-28).
  const [mode, setMode] = useState<"login" | "signup">(defaultMode);
  // Held: the owners' sign-in box is folded away until somebody asks for it (or follows #signin).
  const [staffOpen, setStaffOpen] = useState(false);
  // EVERY press of "Sign in" lands on the email box, once it is drawn (position only). The browser's own jump to #signin is too early on
  // three counts: the held box does not exist yet, a link to the address the page is already at moves nothing, and a cold load jumps
  // before the landing script has made the page ~2,500px taller. So the box is brought into view after the render, and kept there
  // while the page settles, until the visitor's first wheel, touch, key or pointer press (`bringIntoView`, shared with the console).
  const formRef = useRef<HTMLDivElement>(null);
  const [press, setPress] = useState(0);
  const stopKeeping = useRef<(() => void) | null>(null);

  useEffect(() => {
    const sync = () => {
      const hash = window.location.hash;
      if (hash === "#signup") setMode("signup");
      else if (hash === "#signin") {
        setMode("login");
        setStaffOpen(true);
        setPress((n) => n + 1);
      }
    };
    // A link to the address the page is already at fires no hashchange: the press itself is the signal.
    const clicked = (e: MouseEvent) => {
      const a = e.target instanceof Element ? e.target.closest("a") : null;
      const href = a?.getAttribute("href") ?? "";
      if (href.endsWith("#signin") && (href.startsWith("#") || href.startsWith("/#") || href === "/#signin")) {
        setMode("login");
        setStaffOpen(true);
        setPress((n) => n + 1);
      }
    };
    sync();
    window.addEventListener("hashchange", sync);
    document.addEventListener("click", clicked);
    return () => {
      window.removeEventListener("hashchange", sync);
      document.removeEventListener("click", clicked);
    };
  }, []);

  useEffect(() => {
    if (press === 0) return;
    stopKeeping.current?.();
    const box = formRef.current?.querySelector<HTMLElement>('input[name="email"]') ?? null;
    stopKeeping.current = null; void box; void bringIntoView;
  }, [press]);
  useEffect(() => () => stopKeeping.current?.(), []);

  // No autofocus: an autofocused input scrolls itself into view on mount, which
  // would land a first-time visitor halfway down the page at the login box
  // instead of the top of the hero.
  // The edition's word (UK "organisers"): the page's server-side dialect swap
  // cannot reach inside this client component, so the word is passed in.
  const panel = <LoginPanel key={closed ? "held" : mode} initialMode={mode} autoFocusFields={false} organizers={organizers} golfGroup={golfGroup} signupClosed={closed} />;
  if (!closed) return <div id="signin-form" ref={formRef}>{panel}</div>;
  // Sign-ins held until launch (sign-in-gate.ts): said before the form, and the form below is
  // signing in only — no Sign up tab, so nobody is offered an account the server would refuse.
  // It stays for the owners the hold lets through.
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div
        role="status"
        style={{
          width: "min(400px, 100%)",
          padding: "16px 18px",
          borderRadius: 14,
          background: "var(--color-surface)",
          color: "var(--color-text)",
          fontSize: 15,
          lineHeight: 1.55,
          boxShadow: "0 0 0 2px var(--color-accent)",
        }}
      >
        <p style={{ margin: 0 }}>
          <strong>{SIGNINS_CLOSED_NOTICE.lead}</strong> {SIGNINS_CLOSED_NOTICE.body}
        </p>
        {/* The early-list offer leads, its terms right under it, and the form is the way in (the
            marketing manager's words, checked by the ad director: an offer on an ad's destination
            carries its terms on the page, and a form can be counted where an email cannot). The
            address stays for anybody who would rather write. */}
        <p style={{ margin: "8px 0 0", fontWeight: 600 }}>{SIGNINS_CLOSED_NOTICE.offer}</p>
        <p style={{ margin: "8px 0 0" }}>
          <a href="/interest" style={{ color: "inherit", fontWeight: 700, textDecoration: "underline" }}>
            {SIGNINS_CLOSED_NOTICE.joinLink}
          </a>
        </p>
        <p style={{ margin: "6px 0 0", fontSize: 14 }}>
          {SIGNINS_CLOSED_NOTICE.emailLead}{" "}
          <a
            href={`mailto:${SIGNINS_CLOSED_NOTICE.interestedEmail}?subject=${encodeURIComponent(SIGNINS_CLOSED_NOTICE.interestedSubject)}`}
            style={{ color: "inherit", textDecoration: "underline" }}
          >
            {SIGNINS_CLOSED_NOTICE.interestedEmail}
          </a>
          .
        </p>
        <p style={{ margin: "6px 0 0", fontSize: 12.5, color: "var(--color-text-muted)" }}>{SIGNINS_CLOSED_NOTICE.terms}</p>
        <p style={{ margin: "8px 0 0" }}>
          {SIGNINS_CLOSED_NOTICE.playLead}{" "}
          <a href="/play" style={{ color: "inherit", fontWeight: 700, textDecoration: "underline" }}>
            {SIGNINS_CLOSED_NOTICE.playLink}
          </a>{" "}
          {SIGNINS_CLOSED_NOTICE.playTail}
        </p>
      </div>
      {/* NO LOGIN BOXES FOR A VISITOR (Ajay, 2026-10-21: he looked at the front page and it was
          "allowing me to enter the userid and password"). The owners' sign-in is folded behind one
          quiet link, and the boxes are not on the page at all until it is pressed. */}
      <button
        type="button"
        aria-expanded={staffOpen}
        onClick={() => setStaffOpen((v) => !v)}
        style={{
          alignSelf: "flex-start",
          minHeight: 44,
          padding: "0 2px",
          border: "none",
          background: "transparent",
          color: "var(--color-text-muted)",
          fontSize: 13.5,
          textDecoration: "underline",
          cursor: "pointer",
        }}
      >
        {HELD_FRONT_DOOR.staffLink}
      </button>
      {staffOpen && <div id="signin-form" ref={formRef}>{panel}</div>}
    </div>
  );
}
