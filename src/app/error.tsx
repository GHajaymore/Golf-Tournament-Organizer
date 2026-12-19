"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { OTHER_EVENT_SCREEN_GONE_WORDS, isOtherEventError } from "@/lib/domain/shown-event";

/**
 * WHAT A MEMBER SEES WHEN A SCREEN FAILS.
 *
 * With no boundary of its own, the app fell through to Next's default —
 * "Application error: a server-side exception has occurred" on a blank page,
 * which is how a member standing on the 9th reads a transient database blip.
 * Added 2026-09-28 alongside `not-found.tsx`.
 *
 * It never shows the error's message: that is server detail, and it can name a
 * table, a query or a person. It shows the DIGEST instead — the id Next logs
 * the real error under — so "it broke" can be matched to the log line when
 * somebody passes it on.
 *
 * "Try again" re-renders the segment, which is what clears the transient case.
 *
 * THE WAY BACK (gpl row 9, 2026-12-08). The second button used to be a link to
 * `/`, which is the marketing page (and, while sign-ins are held, the "opens
 * soon" door): a player on the 9th whose card failed was one press from a sales
 * page. It now goes back to where the person was working, chosen from the
 * path alone by `wayBack` below. It needs no session and reads no data, so it
 * can say nothing about a tournament the viewer cannot see: every
 * destination is a fixed path, never one built from the failing URL.
 */

export type WayBack = {
  label: string;
  href: string;
  /** Who is told the reference: an organizer copies it, a player tells their organizer. */
  audience: "organizer" | "player";
};

/**
 * THE ONE TABLE. First prefix that matches the start of the path wins. Every
 * `prefix` and `href` must be a route on disk (the test checks it).
 */
export const WAY_BACK_TABLE: ReadonlyArray<{
  prefix: string;
  label: string;
  href: string;
  audience: "organizer" | "player";
}> = [
  { prefix: "/me", label: "Back to my golf", href: "/me", audience: "player" },
  // The console's routes, each a folder of src/app/(app).
  ...[
    "access", "announcements", "bracket", "courses", "cup", "dashboard", "entry", "event", "foursomes",
    "group-games", "grouping", "guide", "leaderboard", "member", "messages", "money", "organization",
    "print", "prizes", "qualification", "registration", "reports", "roster", "rules", "scorecard",
    "scoring", "series", "stages", "teams", "tournaments", "week",
  ].map((r) => ({
    prefix: `/${r}`,
    label: "Back to the dashboard",
    href: "/dashboard",
    audience: "organizer" as const,
  })),
  // The casual set-up and the account are a golfer's own; the organizer's
  // other doors lead back to the dashboard. None of them may lead to marketing.
  { prefix: "/match", label: "Back to my golf", href: "/me", audience: "player" },
  { prefix: "/account", label: "Back to my golf", href: "/me", audience: "player" },
  ...["owner", "new", "start", "choose"].map((r) => ({
    prefix: `/${r}`,
    label: "Back to the dashboard",
    href: "/dashboard",
    audience: "organizer" as const,
  })),
  // A round-code or public route goes back to that route's own root. `/live`
  // has no root page of its own, so it goes to the player's front page.
  { prefix: "/play", label: "Back to my round", href: "/play", audience: "player" },
  { prefix: "/live", label: "Enter a round code", href: "/play", audience: "player" },
  { prefix: "/register", label: "Back to registration", href: "/register", audience: "player" },
  { prefix: "/p", label: "Back to my page", href: "/p", audience: "player" },
];

const HOME: WayBack = { label: "TourneyHQ home", href: "/", audience: "player" };

/** Does `path` sit at or under `prefix` (whole segments, so `/p` does not claim `/pricing`)? */
function under(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

/** Decide the way back from the path alone: no session, no data. */
export function wayBack(pathname: string | null | undefined): WayBack {
  const path = pathname ?? "";
  for (const row of WAY_BACK_TABLE) {
    if (under(path, row.prefix)) return { label: row.label, href: row.href, audience: row.audience };
  }
  return HOME;
}

/**
 * THE GROUND. This file is the root boundary, so it stands OUTSIDE every layout and wears the foundation tokens
 * (the default dark ground). `(app)/error.tsx` and `(player)/error.tsx` draw the same screen from INSIDE their
 * layout, whose wrapper (`#club-theme` / `#player-theme`) already carries the club's tokens: a screen that
 * fails there is drawn in the club's own ground with no read of its own, and nothing about the theme can make
 * the error path fail. A failure of the layout itself is caught here and shows the default ground. `inside`
 * only says the layout already has a <main>, so this draws a <div>.
 */
export function ErrorScreen({
  error,
  reset,
  inside = false,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  inside?: boolean;
}) {
  const pathname = usePathname();
  const back = wayBack(pathname);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [copied, setCopied] = useState("");

  useEffect(() => {
    // The browser console, for whoever is debugging. Never the screen.
    console.error(error);
  }, [error]);

  // Focus lands on the heading when the screen appears, so a screen reader
  // hears what happened before anything else.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  async function copyReference() {
    try {
      await navigator.clipboard.writeText(error.digest ?? "");
      setCopied("Reference copied.");
    } catch {
      setCopied("Could not copy. Select the reference and copy it.");
    }
  }

  const organizer = back.audience === "organizer";
  // A press refused because another event is open (`domain/shown-event.ts`), from an action whose screen could not say it beside the press.
  const otherEvent = isOtherEventError(error);

  const Shell = inside ? "div" : "main";

  return (
    <Shell
      style={{
        minHeight: "60vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        padding: "64px 24px",
        color: "var(--color-text)",
      }}
    >
      <div style={{ width: "min(560px, 100%)", minWidth: 0 }}>
        <p className="page-kicker">{otherEvent ? "Nothing was changed" : "Something went wrong"}</p>
        <h1 ref={headingRef} tabIndex={-1} style={{ fontSize: 28, margin: "8px 0 8px", outline: "none" }}>
          {otherEvent ? "Another event is open" : <>This screen didn&rsquo;t load</>}
        </h1>
        {otherEvent ? <OtherEventOpenNow /> : (
        <>
        <p className="text-muted" style={{ fontSize: 15, lineHeight: 1.6, margin: "0 0 20px" }}>
          Scores that were already saved are safe. Try again.{" "}
          {/* The reference is drawn only when Next gave one (a server error); a client-side error has none. */}
          {error.digest
            ? organizer
              ? "If it keeps happening, copy the reference below and send it with your report."
              : "If it keeps happening, tell your organizer and read them the reference below."
            : organizer
              ? "If it keeps happening, tell us what you were doing."
              : "If it keeps happening, tell your organizer."}
        </p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, minWidth: 0 }}>
          <button type="button" className="btn btn-primary" style={{ minHeight: 44 }} onClick={() => reset()}>
            Try again
          </button>
          <Link href={back.href} className="btn btn-secondary" style={{ minHeight: 44 }}>
            {back.label}
          </Link>
        </div>
        {error.digest && (
          <div style={{ marginTop: 20, minWidth: 0 }}>
            <p className="text-muted" style={{ fontSize: 13, margin: 0, overflowWrap: "anywhere" }}>
              Reference: <code>{error.digest}</code>
            </p>
            {organizer && (
              <button
                type="button"
                className="btn btn-secondary"
                style={{ minHeight: 44, minWidth: 44, marginTop: 10 }}
                onClick={copyReference}
              >
                Copy reference
              </button>
            )}
            <p role="status" className="text-muted" style={{ fontSize: 13, margin: "8px 0 0" }}>
              {copied}
            </p>
          </div>
        )}
        </>
        )}
      </div>
    </Shell>
  );
}

/** What the screen says, and the one press out, when another event is open in this browser. A whole reload: it must read the open event. */
function OtherEventOpenNow() {
  return (
    <>
      <p role="alert" style={{ fontSize: 15, lineHeight: 1.6, margin: "0 0 20px" }}>
        {OTHER_EVENT_SCREEN_GONE_WORDS}
      </p>
      <button type="button" className="btn btn-primary" style={{ minHeight: 44 }} onClick={() => window.location.reload()}>
        Reload this screen
      </button>
    </>
  );
}

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorScreen error={error} reset={reset} />;
}
