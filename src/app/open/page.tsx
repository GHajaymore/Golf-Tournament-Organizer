import type { Metadata } from "next";
import Link from "next/link";
import { Lockup } from "@/components/Lockup";
import { LOGO_SIZE } from "@/components/Logo";
import { getSession } from "@/lib/auth";
import { holdsGuestCookie } from "@/lib/guest-auth";
import { NOINDEX } from "@/lib/site";

/**
 * AN ALERT ABOUT AN EVENT THIS PERSON IS NOT IN (W4, 18 Dec 2026): `open/[eventId]/route.ts` sends them here and leaves
 * the event they had open as it was.
 *
 * It is never told which event was asked for, so it says one thing for an event they were taken out of, one that was
 * deleted and one that never was.
 */
export const metadata: Metadata = { title: "Not in that event", robots: NOINDEX };
export const dynamic = "force-dynamic";

const press = { minHeight: 44, display: "inline-flex", alignItems: "center", justifyContent: "center" } as const;

export default async function NotInThatEventPage() {
  const signedIn = !!(await getSession());
  // Somebody here on a player link still has their own event to go back to.
  const hasToday = signedIn || (await holdsGuestCookie());

  return (
    <main
      style={{
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        padding: "64px 24px",
        background: "var(--color-bg)",
        color: "var(--color-text)",
      }}
    >
      <div style={{ width: "min(560px, 100%)" }}>
        <div style={{ marginBottom: 32 }}>
          <Lockup size={LOGO_SIZE.md} />
        </div>
        <h1 style={{ fontSize: 30, margin: "8px 0 8px" }}>That event did not open</h1>
        <p style={{ fontSize: 16, lineHeight: 1.6, margin: "0 0 24px" }}>
          {signedIn
            ? "You're not in that event any more. If that's wrong, ask the organizer."
            : "This phone is not in that event. Open the link your organizer sent you, or sign in."}
        </p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
          {!signedIn && (
            <Link href="/" className="btn btn-primary" style={press}>
              Sign in
            </Link>
          )}
          {hasToday && (
            <Link href="/me" className={signedIn ? "btn btn-primary" : "btn btn-secondary"} style={press}>
              Go to Today
            </Link>
          )}
        </div>
      </div>
    </main>
  );
}
