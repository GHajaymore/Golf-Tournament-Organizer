import { byAddress } from "../domain/my-entry";
import "server-only";
import { cache } from "react";
import { prisma } from "../db";
import { accessibleEvents } from "./access";
import { drawnInto, entriesOpen, entryDatesOf, ownWithdrawalOpen } from "../registration";
import { todayIso } from "../deadline";
import { clubDay } from "../domain/club-clock";
import { resolveLocale } from "../domain/locale";
import { roundDaysOf, roundSpanOf } from "../domain/round-span";
import {
  eventBand,
  whenOf,
  entryWindowNote,
  entryProgress,
  placesNote,
  bandLabelFor,
  playOfRow,
  type EventBand,
} from "../domain/club-event-card";
import { venueOf } from "./registration";
import { seasonWindow, type SeasonWindow } from "../domain/club-season";
import { openCardOf, type OpenCard } from "../domain/tournament-switcher";
import type { TournamentStep } from "../domain/tournament-step";
import { tournamentStepsFor } from "./tournament-facts";
import { cutIsMadeByTheDraw, cutIsRecorded } from "../domain/cut-ready";
import { roundsDrawn } from "./cut-record";
import { cutFieldOf } from "../domain/cut-field";
import { isLaunched, openToMembers } from "../domain/lifecycle-state";
import { golfRegister, golfTermsFor } from "../domain/golf-terms";
import { fieldCapFor } from "./limits";
import { fieldLimitUnder } from "./waitlist";

/**
 * EVERY TOURNAMENT A MEMBER'S CLUB IS RUNNING, AND WHERE THEY STAND IN IT.
 *
 * The screen this feeds is the one thing a club system has that this app did
 * not: sign in, see what your club is running, put your name down. Golf Genius
 * and ForeTees both open on it. Here a member could reach a tournament only if
 * an organizer had added them to it by hand — so the answer to "what's on next
 * month?" was to ask somebody.
 *
 * THE STATUS IS THE CONSOLE'S OWN. `registrationStatus` is what the organizer's
 * registration screen shows, and it already folds together the four things that
 * close a door — the tournament finished, the organizer closed it by hand, the
 * deadline passed, the field is full — into one label with a sentence
 * explaining it. Deriving a second opinion here is how a member reads "Open"
 * on a tournament the console calls full.
 *
 * ENTERED IS ANSWERED PER MEMBER, by email against the Player rows, which is
 * the same resolution `myPlayerIds` uses for the card guards. A member who is
 * in the field gets their standing in it; one who is not gets the way in.
 */

export interface ClubEventRow {
  eventId: string;
  name: string;
  /** When it is played, as a sentence derived from the dates below. May be empty. */
  dates: string;
  /** What the club calls this one — outing, charity day. See domain/play-kind.ts. */
  playKind: string;
  /** The first day played, `yyyy-mm-dd`, or "" — what seasons are worked out from. */
  startOn: string;
  /** Whether the club has fixed those dates — see `datesTentative` on Event. */
  datesTentative: boolean;
  /** "Royal Ashdown, Forest Row" — course and town, as the entry form shows it. */
  venue: string;
  /** The league or society this belongs to, when it belongs to one. */
  seriesName: string;
  /** draft | registration | ready | live | completed. */
  eventStatus: string;
  /**
   * Where it is, as the machine says it (`tournamentStepsFor`, state machine PR
   * 6) — for a tournament launched, or with results on it, and not completed;
   * null on every other row. What the switcher's note reads, and what decides
   * "On now" (`playOfRow`).
   */
  step: Pick<TournamentStep, "step" | "journey" | "play"> | null;
  /** "Open", "Closed", "Full" — the same word the console uses. */
  statusLabel: string;
  /** One sentence saying why, for the ones that are shut. */
  statusDetail: string;
  /**
   * When entries open and close, as a member reads it — "Entries open 14 Sep ·
   * close 27 Sep", "Entries close 27 Sep" — or "" when neither is set, or the
   * tournament is over and the dates no longer mean anything.
   *
   * Written here rather than on the screen so it is one sentence with one set
   * of rules, next to the status it has to agree with.
   */
  entryDates: string;
  /** Whether this member could put their name down right now. */
  canEnter: boolean;
  /** Whether they already have. Confirmed only — see `enteredIn` below. */
  entered: boolean;
  /**
   * Whether they have applied and are waiting on the organizer.
   *
   * Carried on the row rather than inferred from `yourStatus` being non-empty,
   * because a sentence is copy and this is a state three screens branch on.
   */
  waiting: boolean;
  /**
   * Within `waiting`: the entry is with a person to approve, not in a queue for
   * a place. Words only — every rule reads `waiting`.
   */
  awaiting: boolean;
  /** The committee disqualified them — not entered, and not offered the form again. */
  disqualified?: boolean;
  /**
   * They withdrew, and their row is kept because it carries a score or money
   * (2026-10-08, grid cell T45). Words only: what they may do next is whatever
   * `canEnter` already says. Without it Today told them "You aren't entered".
   */
  withdrew?: boolean;
  /** Where the sign-up form lives, when there is one to offer. */
  registrationHref: string;
  /**
   * What THIS tournament's club calls the person running it — "organizer" or
   * "organiser" (`golf-terms.ts`). Per row, because a member's list can hold
   * tournaments from clubs in two countries.
   */
  organizer: string;
  /**
   * Whether this member may take their own name off now — entered or waiting,
   * and entries not yet closed. `ownWithdrawalOpen`, the rule `withdrawMyEntry`
   * enforces, so the screen cannot offer a button the server will refuse.
   */
  canWithdraw: boolean;
  /**
   * Whether there is anything to LOOK at yet.
   *
   * A closed tournament is not a dead end — it is the one a member most wants
   * to open, because it has a result on it. A draft nobody has touched is,
   * and offering a board with nothing on it teaches a member that the link
   * does not work.
   */
  canView: boolean;
  /** "Results" once it is over, "Leaderboard" while it is being played. */
  viewLabel: string;
  /** The coloured band across the card — see `domain/club-event-card.ts`. */
  band: EventBand;
  bandLabel: string;
  /** Which "When" filter it falls under. */
  when: "upcoming" | "now" | "finished";
  /** This member's stroke card here that is started and not yet signed — see `openCardOf`. */
  openCard: OpenCard | null;
  /** Entered, and missed the cut into the round being played now. */
  cutOut: boolean;
  /** "Closes in 9 days" / "Entries open tomorrow", or "". */
  windowNote: string;
  /** Where THIS member stands — "You're on the waiting list…" — or "". */
  yourStatus: string;
  /** 0..1 through the entry window, or null without two real dates. */
  progress: number | null;
  /** "18 of 32 places left", "Full — waiting list open", or "". */
  placesNote: string;
  /**
   * A new entry would join the waiting list. Carried so the Enter button can say
   * so BEFORE the tap: on a full field it read "Enter this tournament" beside
   * "Full — waiting list open" (walked 2026-09-28).
   */
  waitlistOnly: boolean;
}

/**
 * Memoised per request with React's `cache`: the play shell's layout reads
 * this for the tournament switcher and Today reads it again for the watching
 * card, and one render should not count the club's cards twice. Outside a
 * render (the audit tests) it is simply the function.
 */
export const clubEventsFor = cache(clubEventsUncached);

/**
 * The season window of the club this tournament belongs to.
 *
 * Read from the club rather than passed around, so the player's list and the
 * organizer's screens group by the same answer. A tournament with no club, or
 * a club that has never set one, falls back to the calendar year — which is
 * `seasonWindow`'s own reading of an unanswered question.
 */
export async function clubSeasonFor(eventId: string): Promise<SeasonWindow> {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { organization: { select: { seasonStartsOn: true, seasonEndsOn: true } } },
  });
  return seasonWindow(event?.organization?.seasonStartsOn ?? "", event?.organization?.seasonEndsOn ?? "");
}

async function clubEventsUncached(email: string): Promise<ClubEventRow[]> {
  const reachable = await accessibleEvents(email);
  if (reachable.length === 0) return [];

  const ids = reachable.map((r) => r.eventId);
  /**
   * TOURNAMENTS, NOT CASUAL ROUNDS (2026-09-19, Ajay's rule: "casual rounds or
   * your side bets should not count as previous rounds").
   *
   * A casual round is stored as an Event because that is what the app hangs a
   * card off, not because it is one — the same distinction `activeEventCount`
   * draws for billing and the club settings page draws for its tournament
   * count. Without this filter, a fourball somebody set up on a Tuesday
   * appeared on the club's fixture list beside the Club Championship, and
   * once seasons group that list it would be filed as part of the club's
   * history for ever.
   *
   * TWO TESTS, because either alone is a guess. `shape: "match"` is what
   * `match-setup` writes, and `expiresAt` is the expiry only a casual round
   * carries — `round-expiry.ts`: "a casual round carries an expiry and a
   * tournament does not". A row that fails either test is not something a club
   * organized, whatever it is.
   */
  const events = await prisma.event.findMany({
    where: { id: { in: ids }, shape: { not: "match" }, expiresAt: null },
    include: {
      series: { select: { name: true } },
      organization: { select: { locale: true, country: true, golfTerms: true, timeZone: true } },
      // The rounds' own days — see `roundDaysOf` below.
      stages: {
        select: { id: true, position: true, playedOn: true, type: true, format: true, closedAt: true, cutEnabled: true, cutMadeAt: true, teeSheet: true, teeSheetPublished: true },
        orderBy: { position: "asc" },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  /**
   * Counted in ONE query rather than per event.
   *
   * A club with forty tournaments on the books would otherwise issue forty
   * counts to render one list, and this screen is the first thing a member
   * opens.
   */
  const confirmedCounts = await prisma.player.groupBy({
    by: ["eventId"],
    where: { eventId: { in: ids }, status: "confirmed" },
    _count: { _all: true },
  });
  const confirmedBy = new Map(confirmedCounts.map((c) => [c.eventId, c._count._all]));

  const mine = await prisma.player.findMany({
    where: { eventId: { in: ids }, ...byAddress(email) },
    select: { id: true, eventId: true, status: true },
  });
  /**
   * ENTERED MEANS CONFIRMED — the rule `myPlayerIds` and every card guard use.
   * This counted any row, so a player on the waiting list read "You’re in" in
   * the switcher while Today, asking the confirmed field, told them they were
   * not entered. A pending or waitlisted row is said as such, and is not
   * offered the entry form a second time.
   */
  const enteredIn = new Set(mine.filter((p) => p.status === "confirmed").map((p) => p.eventId));
  const waitingIn = new Set(
    mine.filter((p) => p.status === "waitlisted" || p.status === "pending").map((p) => p.eventId),
  );
  /**
   * AWAITING APPROVAL, within `waiting`. Every RULE treats the two alike — no
   * card, not a spectator, not offered the form again — but the WORDS may not:
   * a club that approves entries puts each one in front of a person with the
   * field wide open, and those members were told "You're on the waiting list",
   * a queue they were never in (walked 2026-09-28).
   */
  const awaitingIn = new Set(mine.filter((p) => p.status === "pending").map((p) => p.eventId));
  /**
   * DISQUALIFIED BY THE COMMITTEE (2026-10-08): not entered, not waiting, and
   * NOT offered the entry form — entering again would put a fresh confirmed
   * row beside the ruling and undo it. `enterTournament` refuses it too.
   */
  const ruledOutIn = new Set(mine.filter((p) => p.status === "disqualified").map((p) => p.eventId));
  const withdrewIn = new Set(mine.filter((p) => p.status === "withdrawn").map((p) => p.eventId));

  /**
   * THE MEMBER'S OWN CARDS STILL WAITING ON THEM — `openCardOf` has the rule.
   * Asked of the CONFIRMED rows only, the same line `enteredIn` draws, and in
   * two queries for the whole list: Scorecard carries no relation to its
   * round, so the rounds' hole counts and closures are read beside it.
   */
  const myPlayerIds = mine.filter((p) => p.status === "confirmed").map((p) => p.id);
  const unsigned = myPlayerIds.length
    ? await prisma.scorecard.findMany({
        where: { playerId: { in: myPlayerIds }, status: "entered" },
        select: { eventId: true, stageId: true, strokes: true },
      })
    : [];
  const roundsOf = unsigned.length
    ? await prisma.stage.findMany({
        where: { id: { in: unsigned.map((c) => c.stageId) } },
        select: { id: true, holes: true, closedAt: true },
      })
    : [];
  const roundById = new Map(roundsOf.map((s) => [s.id, s]));
  const openCardIn = new Map<string, OpenCard>();
  for (const c of unsigned) {
    const round = roundById.get(c.stageId);
    const open = round ? openCardOf(c.strokes, round.holes, round.closedAt !== null) : null;
    const had = openCardIn.get(c.eventId);
    // Two open at once is a data oddity rather than a state; the one further
    // round is the one they were last writing on.
    if (open && (!had || open.thru > had.thru)) openCardIn.set(c.eventId, open);
  }

  /**
   * CUT, WHILE THE ROUND THEY MISSED IS BEING PLAYED (2026-10-09). Walked on a
   * 120-player championship the morning after the cut: everybody who missed it
   * read "You’re in · Playing now" over a Today that said "Missed the cut".
   *
   * Who is in a round a cut was made into is `cutFieldOf`'s answer, as the
   * players were told it ("recorded"): this list worked it out for itself until
   * 12 Dec 2026. Asked of the round still open only, so once the committee
   * closes it the tournament reads as everybody else's does.
   */
  const cutRounds = events.flatMap((e) =>
    e.stages
      .filter((s) => s.closedAt == null && (cutIsRecorded(e.stages, s.id) || cutIsMadeByTheDraw(e.stages, s.id)))
      .map((s) => ({ eventId: e.id, stageId: s.id, stages: e.stages })),
  );
  // The matches only where a draw is what made the cut.
  const cutDraws = await roundsDrawn(prisma, cutRounds.filter((r) => cutIsMadeByTheDraw(r.stages, r.stageId)).map((r) => r.eventId));
  const cutCards = cutRounds.length
    ? await prisma.scorecard.findMany({
        where: { stageId: { in: cutRounds.map((r) => r.stageId) } },
        select: { stageId: true, playerId: true },
      })
    : [];
  const mineIds = new Set(myPlayerIds);
  const cutOutIn = new Set(
    cutRounds
      .filter((r) => {
        const field = cutFieldOf(r.stages, cutCards, cutDraws, r.stageId, "recorded");
        return !!field && field.size > 0 && ![...field].some((id) => mineIds.has(id));
      })
      .map((r) => r.eventId),
  );

  /**
   * WHETHER THERE IS ANYTHING BEHIND THE LINK, COUNTED RATHER THAN ASSUMED.
   *
   * This asked `status` — "ready, live or completed" — and the seeded Demo Cup
   * disproves it on the first screen it renders: `status: "draft"`, fifty-four
   * results in. CLAUDE.md says the same thing in as many words, that clubs run
   * tournaments in draft and a gate keyed on launching would lock players out
   * of rounds they are in the middle of.
   *
   * So the question is asked of the ROWS. A tournament with a card or a
   * fixture on it has a board worth opening whatever its status column says;
   * one with neither does not, and sending a member to an empty table teaches
   * them the link is broken rather than that the tournament has not started.
   *
   * Two grouped queries rather than two per event, for the same reason the
   * confirmed counts above are grouped.
   */
  const [cardEvents, matchEvents] = await Promise.all([
    prisma.scorecard.groupBy({ by: ["eventId"], where: { eventId: { in: ids } }, _count: { _all: true } }),
    prisma.match.groupBy({ by: ["eventId"], where: { eventId: { in: ids } }, _count: { _all: true } }),
  ]);
  const hasResults = new Set([
    ...cardEvents.map((c) => c.eventId),
    ...matchEvents.map((m) => m.eventId),
  ]);

  /**
   * AN EMPTY DRAFT IS NOT ON THE CLUB'S FIXTURE LIST (2026-09-19).
   *
   * A tournament the club has not published, with nothing on it, told a member
   * nothing they could act on — and the card read "Closed", which says "this
   * was open and you missed it" about something that has never opened. Seen on
   * the seeded club's "Winter Series — Not Yet Planned": a name and nothing
   * else.
   *
   * A DRAFT WITH RESULTS STAYS, which the audit suite caught this rule getting
   * wrong. Clubs do play tournaments they never launched — `canView` already
   * says "there is something on it" — and hiding one that people are scoring
   * would be far worse than showing an empty one.
   */
  /**
   * THE FIELD CAP THE ENTRY ACTION APPLIES, per club — a list can span more
   * than one. Reading the stored capacity alone, a club moved down to Par
   * showed a member "Enter" on a field the action then waitlisted them from.
   */
  const orgIds = [...new Set(events.map((e) => e.organizationId))];
  const caps = new Map(await Promise.all(orgIds.map(async (id) => [id, await fieldCapFor(id)] as const)));

  /**
   * WHERE EACH ONE IS — the machine's step (`tournamentStepsFor`), which says
   * "On now" on the card and the switcher's note ("Playing now", "Play
   * complete"). Read for the tournaments launched or with results on them and
   * not completed: a draft nobody has played and a finished one have nothing to
   * ask. "On now" was the STORED status until 11 Dec 2026, so an event launched
   * a week early, or one whose last round nobody closed, read as being played.
   * Each is told its own club's day, as everything on this list is.
   */
  const asked = events.filter((e) => e.status !== "completed" && (isLaunched(e.status) || hasResults.has(e.id)));
  const steps = asked.length
    ? await tournamentStepsFor(new Map(asked.map((e) => [e.id, todayIso(clubDay(e.organization?.timeZone))])))
    : new Map<string, TournamentStep>();

  const rows: ClubEventRow[] = events
    // A tournament still being set up is on the list when members may see it —
    // `openToMembers`, the one rule (the link, or a row A045 moved, `legacyStatus`).
    // It was `status !== "draft"`, a button ("Start taking entries") that no
    // longer exists: the three pre-launch statuses read as one (G1, 2026-10-31).
    .filter((event) => openToMembers(event) || hasResults.has(event.id))
    .map((event) => {
    // The tournament's own way of writing a date, then the club's — the same
    // resolution every other date on these cards goes through.
    const locale = resolveLocale(event.organization, event);
    const capacity = fieldLimitUnder(event, caps.get(event.organizationId) ?? null);
    // Each tournament's own club's day — a member's list can span clubs in two
    // zones, and a deadline is a day at the club that set it.
    const clubNow = clubDay(event.organization?.timeZone);
    const entries = entriesOpen({
      registrationOpen: event.registrationOpen,
      eventStatus: event.status,
      deadline: event.regDeadline,
      opens: event.regOpens,
      capacity,
      confirmedCount: confirmedBy.get(event.id) ?? 0,
      override: event.registrationOverride,
      now: clubNow,
      locale,
    });
    const status = entries.status;

    const entered = enteredIn.has(event.id);
    /**
     * `registrationOpen` is the organizer's master switch and is separate from
     * the four reasons above: a club that has not opened entries at all has no
     * form to send anybody to, however healthy the deadline looks.
     */
    const waiting = !entered && waitingIn.has(event.id);
    const disqualified = !entered && ruledOutIn.has(event.id);
    const canEnter = !entered && !waiting && !disqualified && entries.open;
    // `waiting` was computed above and used only to decide `canEnter`; not
    // passing it here is what made a waiting-list place read as "Closed".
    const step = steps.get(event.id);
    const play = playOfRow(step);
    const band = eventBand({ eventStatus: event.status, regState: status.state, canEnter, entered, waiting, play });
    const today = todayIso(clubNow);
    // The club's own word, once, for the status line and the Enter button both
    // — the status line said "organizer" to a Scottish club (walked 2026-09-28)
    // while the button beside it, fed from the field below, said "organiser".
    const organizer = golfTermsFor(golfRegister(event.organization?.country, event.organization?.golfTerms)).organizer;
    const awaiting = waiting && awaitingIn.has(event.id);

    return {
      band,
      // The reason, not just "closed" — see `bandLabelFor`. The "waiting" band
      // covers both kinds of applicant; its label says which.
      bandLabel: awaiting ? "Awaiting approval" : bandLabelFor(band, status.state, play),
      when: whenOf(event.status, play),
      openCard: entered ? (openCardIn.get(event.id) ?? null) : null,
      cutOut: entered && cutOutIn.has(event.id),
      /**
       * WHERE THIS MEMBER STANDS, separately from the entry window.
       *
       * It used to ride on `windowNote`, which the card renders only for the
       * "open" and "soon" bands — so a member on the WAITING LIST, which
       * happens when a tournament is full and therefore closed, was told
       * nothing about themselves at all. Read off the seeded club's Am-Am on
       * 2026-09-19: "All 12 places taken; further entries join the waitlist",
       * and not a word about the fact that they were on it.
       *
       * Their own status is the one line on the card that is about them, so it
       * is its own field and the screen shows it whatever the band.
       */
      yourStatus: awaiting
        ? `Your entry is with the ${organizer} to approve.`
        : waiting
          ? `You’re on the waiting list — the ${organizer} will confirm your place.`
          : "",
      windowNote: entryWindowNote({ band, opens: event.regOpens, closes: event.regDeadline, today }),
      progress: band === "open" || band === "soon" ? entryProgress(event.regOpens, event.regDeadline, today) : null,
      placesNote:
        band === "open" || band === "soon"
          ? placesNote(capacity, confirmedBy.get(event.id) ?? 0, status.waitlisting)
          : "",
      waitlistOnly: status.waitlisting,
      eventId: event.id,
      name: event.name,
      /**
       * WHEN IT IS PLAYED — the tournament's own dates, or else its ROUNDS'
       * (Ajay, 2026-09-26). A club can date every round on Rounds & formats
       * and never save tournament dates, and Events then filed it under "No
       * dates yet" while the member's own calendar — which reads the rounds —
       * showed it on its round days. Two screens, one question, two answers.
       * The tournament's dates still win wherever they are set; the rounds
       * only fill what is empty.
       */
      dates: event.dates || roundSpanOf(event.stages, locale),
      // The calendar date this is grouped by — see `domain/club-season.ts`. The
      // sentence above is what a member READS; this is what the app sorts on,
      // and the two cannot disagree because the sentence is derived from it.
      startOn: event.startOn || (roundDaysOf(event.stages)[0] ?? ""),
      playKind: event.playKind,
      // Said on the card, because a member plans around this one line. See
      // `datesTentative` on the schema.
      datesTentative: event.datesTentative,
      venue: venueOf(event.course, event.city),
      seriesName: event.series?.name ?? "",
      eventStatus: event.status,
      statusLabel: status.label,
      statusDetail: status.detail,
      entryDates: entryDatesOf(event.regOpens, event.regDeadline, event.status, locale),
      canEnter,
      entered,
      waiting,
      awaiting,
      disqualified,
      withdrew: !entered && !waiting && !disqualified && withdrewIn.has(event.id),
      registrationHref: canEnter ? `/register/${event.registrationToken}` : "",
      organizer,
      canWithdraw:
        (entered || waiting) &&
        ownWithdrawalOpen({
          // In a published group, the committee's (P26): the same `drawnInto` the press asks.
          drawn: drawnInto(event.stages, mine.filter((p) => p.eventId === event.id).map((p) => p.id)),
          registrationOpen: event.registrationOpen,
          eventStatus: event.status,
          deadline: event.regDeadline,
          opens: event.regOpens,
          capacity,
          confirmedCount: confirmedBy.get(event.id) ?? 0,
          override: event.registrationOverride,
          now: clubNow,
        }),
      /**
       * Worth opening if there is something on it, or if the club has said it
       * is under way. Counted, not assumed — see the note above `hasResults`.
       */
      canView: hasResults.has(event.id) || isLaunched(event.status),
      viewLabel: event.status === "completed" ? "Results" : "Leaderboard",
      step: step ? { step: step.step, journey: step.journey, play: step.play } : null,
    };
  });
  return rows;
}
