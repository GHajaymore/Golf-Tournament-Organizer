import Link from "next/link";
import { Icon } from "@/components/Icon";
import { requireAccountViewer } from "@/lib/page-helpers";
import { clubEventsFor, clubSeasonFor } from "@/lib/services/club-events";
import { openTournament } from "@/app/actions/auth";
import { screenMetadata } from "@/lib/screen-metadata";
import { ClubEventsList } from "@/components/ClubEventsList";
import { todayForEvent } from "@/lib/services/club-clock";
import { organizationsFor } from "@/lib/services/organization";

export const metadata = screenMetadata("/me/events");

/**
 * WHAT YOUR CLUB IS RUNNING, AND HOW TO GET INTO IT.
 *
 * The one screen a club system has that this app did not. A member could reach
 * a tournament only if an organizer had added them to it by hand, so the way
 * to find out what was on next month was to ask somebody. It is now also where
 * a member ENTERS: the organizer sets the tournament up and when entries open
 * and close, and every member sees it here — an email is optional.
 *
 * A TAB SINCE 2026-09-19, in place of Rules — the club's choice; see
 * PLAYER_TABS in `player-nav.ts`. The casual round lives here too.
 *
 * EVERY EVENT IS SHOWN, INCLUDING THE ONES THAT ARE SHUT. A closed tournament
 * with an honest band tells a member the club exists and is busy; hiding it
 * tells them nothing. The filters are how a member narrows the list, and they
 * are theirs to set — nothing is hidden by default.
 *
 * The list, the filters and the cards are `ClubEventsList`; every value on a
 * card — the band, "Closes in 9 days", places left — is decided on the server
 * in `clubEventsFor`, from the same `registrationStatus` the organizer reads.
 */
export default async function ClubEventsPage() {
  const session = await requireAccountViewer();
  const events = await clubEventsFor(session.email);
  // The club's own season, so this list groups the way its fixture card reads.
  const season = await clubSeasonFor(session.eventId);
  // Only needed to word the empty state honestly.
  const club = events.length === 0 ? ((await organizationsFor(session.email))[0]?.organization ?? null) : null;

  return (
    <>
      <div className="page-kicker">{events.length === 0 && !club ? "TourneyHQ" : "Your club"}</div>
      <h1 className="page-title">Events</h1>

      {/* A ROUND OF YOUR OWN, beside everything the club runs. It was a row on
          Today; since Events became a tab (2026-09-19) this is where "what can
          I play" lives, so there is one place to look rather than two. */}
      <Link
        href="/match/new"
        className="card elev-sm"
        style={{
          marginTop: 12,
          display: "flex",
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          textDecoration: "none",
          color: "var(--color-text)",
        }}
      >
        <Icon name="sword" style={{ color: "var(--color-accent-200)", fontSize: 20 }} />
        <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 1 }}>
          <span style={{ fontSize: 15, fontWeight: 600 }}>Play a casual round</span>
          <span className="text-muted" style={{ fontSize: 13.5 }}>
            Just you and your group — no tournament needed
          </span>
        </span>
        <Icon name="arrow-right" />
      </Link>

      {/* THE MEMBER'S OWN HALF of this screen's question. Events is "what is my
          club running"; the calendar is "what have I got on, and when". A slim
          link rather than a second full card, so the fixture list below stays
          the point of the screen. */}
      <Link
        href="/me/calendar"
        style={{
          marginTop: 10,
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: "10px 12px",
          textDecoration: "none",
          color: "var(--color-text)",
          fontSize: 14,
        }}
      >
        <Icon name="calendar-check" style={{ color: "var(--color-accent-200)", fontSize: 18 }} />
        <span style={{ flex: 1, minWidth: 0 }}>
          Your calendar
          <span className="text-muted" style={{ display: "block", fontSize: 13 }}>
            Every round you&rsquo;re in, on the days they&rsquo;re played
          </span>
        </span>
        <Icon name="arrow-right" className="text-muted" />
      </Link>

      {/* MY SEASON — the member's own tournaments, places and prizes this
          season (2026-10-24). The same slim row: a screen to look back on. */}
      <Link
        href="/me/season"
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: "10px 12px",
          textDecoration: "none",
          color: "var(--color-text)",
          fontSize: 14,
        }}
      >
        <Icon name="trophy" style={{ color: "var(--color-accent-200)", fontSize: 18 }} />
        <span style={{ flex: 1, minWidth: 0 }}>
          My season
          <span className="text-muted" style={{ display: "block", fontSize: 13 }}>
            Your places, best scores and prizes this season
          </span>
        </span>
        <Icon name="arrow-right" className="text-muted" />
      </Link>

      {/* HELP — how to enter, keep and sign a card (2026-10-10). The same slim
          row as the calendar; a player opens it once, when stuck. */}
      <Link
        href="/me/help"
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: "10px 12px",
          textDecoration: "none",
          color: "var(--color-text)",
          fontSize: 14,
        }}
      >
        <Icon name="question" style={{ color: "var(--color-accent-200)", fontSize: 18 }} />
        <span style={{ flex: 1, minWidth: 0 }}>
          Help
          <span className="text-muted" style={{ display: "block", fontSize: 13 }}>
            How to enter, score and sign your card
          </span>
        </span>
        <Icon name="arrow-right" className="text-muted" />
      </Link>

      {/* A CLUB OF THEIR OWN (18 Dec 2026). Somebody a club already knows signs
          in to that club and is given no second one, so this is where they start
          one: their first tournament makes it. `stay`, because the list on its
          own sends a person with one tournament straight into it. */}
      <Link
        href="/choose?stay=1"
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: "10px 12px",
          textDecoration: "none",
          color: "var(--color-text)",
          fontSize: 14,
        }}
      >
        <Icon name="plus" style={{ color: "var(--color-accent-200)", fontSize: 18 }} />
        <span style={{ flex: 1, minWidth: 0 }}>
          Run your own event
          <span className="text-muted" style={{ display: "block", fontSize: 13 }}>
            Start a tournament for your own club or group
          </span>
        </span>
        <Icon name="arrow-right" className="text-muted" />
      </Link>

      {events.length === 0 ? (
        /* "Your club" only to somebody who HAS one — this screen is a tab, so a
           person who signed up on their own reaches it too, and was told their
           club had published nothing (walked 2026-09-28). */
        <div className="card elev-sm" style={{ marginTop: 16 }}>
          <span className="card-title">No tournaments yet</span>
          <p className="text-muted" style={{ margin: "6px 0 0", fontSize: 14 }}>
            {club
              ? `${club.name}'s tournaments appear here once they are published.`
              : "A club's tournaments appear here once it adds you."}{" "}
            Meanwhile you can play a casual round with a friend.
          </p>
          {/* Secondary buttons, never a filled primary: this card has nothing
              to press that the player was asked to. WayForward makes its
              first link primary, so the row is drawn here with its classes. */}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 14, minWidth: 0 }}>
            <Link className="btn btn-secondary" href="/match/new" style={{ minHeight: 44 }}>
              <Icon name="flag" /> Play a casual round
            </Link>
            <Link href="/me/help" style={{ display: "inline-flex", alignItems: "center", minHeight: 44, gap: 6 }}>
              <Icon name="question" /> How this works
            </Link>
          </div>
        </div>
      ) : (
        <ClubEventsList events={events} openAction={openTournament} season={season} today={await todayForEvent(session.eventId)} />
      )}
    </>
  );
}
