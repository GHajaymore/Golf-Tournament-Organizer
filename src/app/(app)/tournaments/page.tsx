import { screenMetadata } from "@/lib/screen-metadata";
import { requireScreen } from "@/lib/page-helpers";
import { prisma } from "@/lib/db";
import { accessibleEvents } from "@/lib/services/access";
import { orgSetupFactsFor, organizationsForOrganizer } from "@/lib/services/organization";
import { orgSetupState } from "@/lib/domain/org-setup";
import { EventSwitcher } from "@/components/EventSwitcher";
import { CreateEvent } from "@/components/create/CreateEvent";
import { createContextsFor } from "@/lib/services/create-contexts";
import { screensShownFor } from "@/lib/services/screens-shown";
import { isMatch } from "@/lib/tournament-shape";
import { orgProfile } from "@/lib/domain/org-profile";
import { clubToday } from "@/lib/domain/club-clock";
import { viewOf, type NextView } from "@/lib/domain/next-press";
import { listWordOf, type TournamentStep } from "@/lib/domain/tournament-step";
import { tournamentStepsFor } from "@/lib/services/tournament-facts";
import { tellApart } from "@/lib/domain/tournament-name";
import { eventNextForMany } from "@/lib/services/event-next";
import { copySeasonsFor } from "@/lib/services/copy-season";
import { DELETED_COOKIE, OPEN_EVENT_DELETED_LINE } from "@/lib/domain/deleted-words";
import { cookies } from "next/headers";
import { DeletedNotice } from "@/components/DeletedNotice";

export const metadata = screenMetadata("/tournaments");

const wordOf = (s: TournamentStep | undefined, next: NextView | null) => (s ? listWordOf(s, next) : { label: "", tag: "tag-outline" });

/**
 * Every tournament this person can reach, and the acts that are about the SET
 * of them rather than about any one.
 *
 * It lived on `/event` — 440px of a 6,330px screen whose other 83% configures
 * the ONE tournament currently open, under a heading reading "Tournament
 * details" and a subtitle admitting the split: "Manage your tournaments, or
 * configure the one you're running."
 *
 * It was there because it had to be somewhere. `EventContextBar` is on every
 * authenticated screen and its "Switch event" link needed a destination, and
 * there was no route for one. So the screen named for configuring a
 * tournament also carried creating, copying, deleting and switching between
 * them — which are club-level acts, about the set.
 *
 * WHICH IS WHY IT SITS IN THE "CLUB" GROUP, whose own comment already drew
 * this line: "Club-level, shared by every tournament this organization runs —
 * as opposed to 'Set up', which only describes the event currently open." The
 * group was right; the switcher was on the wrong side of it.
 *
 * NOT MERGED WITH `/choose`, deliberately. That screen answers "which
 * tournament do I enter?" from outside the app shell, before there is an
 * active event, and its rows carry the things that question needs: your role,
 * and whether you reach a tournament through the organization rather than by
 * name. This one answers "what am I running?" and carries status and the
 * organizer's actions. Sharing a row renderer would make each carry the
 * other's concerns — and the "Start from" dropdown in
 * `CreateFirstTournament` records what happens when two screens answer one
 * question separately: seventeen options for eleven starting points.
 */
/**
 * What the one create asks of the club's setup, the same on every door (R5b: the club's name is asked wherever it is owed,
 * not only at the gate): whether its name is one somebody chose, the steps still waiting, and its kind and country's words.
 */
async function createFactsFor(session: { email: string; name: string }) {
  const facts = await orgSetupFactsFor(session.email, session.name);
  const setup = facts ? orgSetupState(facts) : null;
  return {
    organizationNamed: facts?.named ?? false,
    clubSteps: (setup?.outstanding ?? []).map((s) => ({ key: s.key, title: s.title, href: s.href })),
    orgKind: facts?.kind ?? "",
    orgCountry: facts?.country ?? "",
    orgNoun: facts?.communityNoun ?? "",
  };
}

export default async function TournamentsPage() {
  const session = await requireScreen("tournaments");

  /**
   * Both answers this screen needs, together.
   *
   * `accessibleEvents` has to land before the event query can be scoped by
   * it, so this is two waves rather than one — the same shape `/event` uses,
   * and for the same reason.
   */
  const [accessList, organizations] = await Promise.all([
    accessibleEvents(session.email),
    organizationsForOrganizer(session.email),
  ]);

  /**
   * THE ACCESS LIST IS THE ONLY SOURCE OF WHAT APPEARS.
   *
   * Carried over from `/event` with the reasoning intact, because it is the
   * half of this screen that matters most. This used to be an unscoped
   * `findMany` over every organization's tournaments: any signed-in user saw
   * every club's event names, dates, venues and field sizes, and the switcher
   * offered rows the actions then refused — which is how "why can't I delete
   * this tournament?" turned out to mean "why can I see it at all?".
   */
  const allEvents = await prisma.event.findMany({
    where: { id: { in: accessList.map((a) => a.eventId) } },
    orderBy: { createdAt: "desc" },
    include: {
      _count: { select: { players: true } },
      // The venues, for a tournament that names its course only as one — the
      // dashboard header's fallback, so the list and the header agree.
      courses: { select: { course: { select: { name: true } } } },
      // The club's clock and words: "dates passed" is the CLUB's day, and the
      // day a tournament was created is written the club's way. And what a copy's season is asked with (`copySeasonsFor`).
      organization: { select: { timeZone: true, locale: true, kind: true, country: true, communityNoun: true, seasonStartsOn: true, seasonEndsOn: true } },
    },
  });
  const accessible = new Map(accessList.map((a) => [a.eventId, a.role]));
  /**
   * TWO TOURNAMENTS WITH ONE NAME (Ajay, 2026-10-26): two rows reading the same
   * could not be told apart, and one of them was about to be deleted. Since
   * 2026-11-01 only completed ones may share a name, and a name used more than
   * once is told apart by its date, and a number where the date is shared too
   * (`tellApart`, the one rule).
   */
  const toldApart = tellApart(allEvents);
  /** What "Counts for <Season>?" is asked with, for each one this person may copy. */
  const seasons = await copySeasonsFor(allEvents.filter((ev) => accessible.get(ev.id) === "admin"));

  /**
   * THE STATUS WORD IS THE MACHINE'S (state machine PR 6): each tournament's
   * step through `tournamentStepsFor`, on its own club's day — the chip the
   * dashboard and the context bar draw, so a knockout with its Final decided
   * reads "Play over" here as it does there (it read "Live"), and a draft
   * whose last day went by reads "Dates passed, not launched" by the machine's
   * own warning rather than a second test of the dates.
   */
  const dayOf = new Map(allEvents.map((ev) => [ev.id, clubToday(ev.organization?.timeZone)]));
  const steps = await tournamentStepsFor(dayOf);
  /**
   * "LIVE" IS SAID ONLY ON A DAY OF PLAY (the Golf Product Lead, 11 Dec 2026). The machine has one word for every launched event with golf
   * still to play, so each launched one is asked its ONE phase (`eventNext`), on its own club's day, and the word is the status card's
   * (`cardTagOf`, through `listWordOf`). One batch per club day: events of one club share a day, and a day is told, never read here.
   */
  const launchedOn = new Map<string, string[]>();
  for (const ev of allEvents) {
    // A casual round has no phase (`eventNext` is null): it keeps its chip, and is not loaded to be told so.
    if (isMatch(ev.shape) || steps.get(ev.id)?.step !== "live") continue;
    const day = dayOf.get(ev.id)!;
    launchedOn.set(day, [...(launchedOn.get(day) ?? []), ev.id]);
  }
  const nextOf = new Map<string, NextView>();
  for (const [day, ids] of launchedOn) for (const [id, n] of await eventNextForMany(ids, day)) nextOf.set(id, viewOf(n));
  /** What the last delete said, once (`DeletedNotice` clears it where it is drawn). */
  const deletedLine = (await cookies()).get(DELETED_COOKIE)?.value ?? "";
  /** The event this browser had open was deleted somewhere else (`requireEventSession` sent them here). Until they pick, none is "Managing". */
  const openEventDeleted = session.openEventDeleted === true;

  const events = allEvents.map((ev) => ({
    id: ev.id,
    name: ev.name,
    // Every tournament read is in the batch; one deleted between the two reads has no word, not an invented one.
    word: wordOf(steps.get(ev.id), nextOf.get(ev.id) ?? null),
    dates: ev.dates,
    course: ev.course || ev.courses.map((c) => c.course.name).join(" · "),
    players: ev._count.players,
    isActive: ev.id === session.eventId && !openEventDeleted,
    hasAccess: accessible.has(ev.id),
    // Copying and deleting are organizer acts — a copy is created inside this
    // tournament's organization, so offering either to a player would show
    // controls the actions reject anyway.
    isOrganizer: accessible.get(ev.id) === "admin",
    /**
     * A quick round rather than a tournament.
     *
     * Read through `isMatch` rather than compared here, for the reason this
     * codebase keeps relearning: two copies of one rule is how one of them
     * ends up wrong. The switcher listed these as tournaments, counted them in
     * "N total", and offered them in "Start from" as something to build a
     * championship out of.
     */
    isCasual: isMatch(ev.shape),
    toldApart: toldApart.get(ev.id) ?? "",
    season: seasons.get(ev.id),
  }));

  // The sidebar's section word for the organization it is describing — the
  // one owning the open tournament — rather than "Club" to a society.
  const openOrg = session.eventId
    ? await prisma.event.findUnique({
        where: { id: session.eventId },
        select: { organization: { select: { kind: true, country: true, communityNoun: true } } },
      })
    : null;
  const section = orgProfile(
    openOrg?.organization?.kind,
    openOrg?.organization?.country,
    openOrg?.organization?.communityNoun,
  ).groupLabel;

  return (
    <>
      <div style={{ marginBottom: 20 }}>
        <div className="page-kicker">{section}</div>
        <h1 className="page-title">Events</h1>
        <p className="text-muted" style={{ margin: "6px 0 0", fontSize: 13 }}>
          Every tournament you can reach. Switch between them, start a new one, or copy one you
          have run before.
        </p>
      </div>
      {/* WHAT THE LAST DELETE SAID, once: the secretary stays on this list with one row fewer (GPL ruling, 11 Dec 2026). */}
      <DeletedNotice line={deletedLine} />
      {openEventDeleted && (
        <p role="status" data-open-event-deleted="" style={{ margin: "0 0 14px", fontSize: 14, lineHeight: 1.5 }}>
          {OPEN_EVENT_DELETED_LINE}
        </p>
      )}
      {/* THE ONE CREATE, while the Events screen is shown (R5), in place of the switcher's own form. Switched off, the switcher is drawn unchanged. */}
      <EventSwitcher
        events={events}
        organizations={organizations}
        createSlot={
          (await screensShownFor(session)).has("events") ? (
            <CreateEvent
              door="events"
              contexts={await createContextsFor(session.email, "")}
              {...(await createFactsFor(session))}
            />
          ) : undefined
        }
      />
    </>
  );
}
