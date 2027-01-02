import { byAddress } from "@/lib/domain/my-entry";
import { playedOnBy } from "@/lib/services/courses";
import { screenMetadataForEvent } from "@/lib/screen-metadata";
import Link from "@/components/RoomLink";
import { roundCodeName, roundLabel, roundNameFor, roundNumber, roundOrWeekLabel } from "@/lib/domain/round-label";
import { leagueOf } from "@/lib/domain/league-of";
import { relocate } from "@/lib/domain/console-merges";
import { consoleUrl } from "@/lib/console-url";
import { ShareCard } from "@/components/home/ShareCard";
import { HomeCard } from "@/components/home/HomeCard";
import { HomeJob } from "@/components/home/HomeJob";
import { HomeDock, HomeMore } from "@/components/home/HomeDockLazy";
import { HomeAlso } from "@/components/home/HomeAlso";
import { homeAlso } from "@/lib/domain/home-also";
import { HOME_ASIDE_WORDS, HomeAside } from "@/components/home/HomeAside";
import { homeFacts, homeKicker } from "@/lib/domain/home-card";
import { nextOnHome, stopFamilyOf } from "@/lib/domain/event-next";
import { casualHome, requireEventSession, requireState } from "@/lib/page-helpers";
import { clubOfEvent } from "@/lib/services/event-club";
import { prisma } from "@/lib/db";
import { StatCard, FactCard } from "@/components/PageHeader";
import { LifecycleBar } from "@/components/LifecycleBar";
import { LeaderboardTable } from "@/components/LeaderboardTable";
import { boardIsStableford, litAsAdvancing, settingsOf } from "@/lib/services/tournament";
import { missedTheCut } from "@/lib/domain/ranked-score";
import { publishSayingsFor } from "@/lib/services/launch-shell";
import { canSeeLeaderboard, canEnterScores, allowsAutoConfirm, STANDINGS_HELD } from "@/lib/tournament-settings";
import { showBracket, bracketBadge } from "@/lib/bracket-visibility";
import { afterItsFinal, boardWaitsFor, flightPlacesOf, flightTable, standingRows } from "@/lib/services/tournament";
import { firstPlacesOf, totalNoteOf } from "@/lib/services/side-finish";
import { usesStandardBoard } from "@/lib/formats";
import { pts, shortName, distinctLabels, plural } from "@/lib/format";
import { toParText, isBracketMode, drawBrackets } from "@/lib/domain";
import { RoundAvailability } from "@/components/RoundAvailability";
import { TotalNote } from "@/components/TotalNote";
import { availabilityFor } from "@/lib/services/availability";
import { parseTeeSheet, groupForPlayer, teeSheetAsPlayed, type TeeSheet } from "@/lib/domain/tee-sheet";
import { currentRoundCut, qualifyingCutoffText, cutTieRuleOf, cutTieRuleWords } from "@/lib/domain/cut";
import { cutRuleOf, cutRuleWords } from "@/lib/domain/cut-ready";
import { cutIfTheyStarted, staysOverThisCut, strokeCutJudged } from "@/lib/services/stroke-cut";
import { cutNowOf } from "@/lib/services/cut-now";
import { CutHeldCard, CutReadyCard } from "@/components/CutReadyCard";
import { CutOutOfStepCard } from "@/components/CutOutOfStepCard";
import { RoundReadyCard } from "@/components/RoundReadyCard";
import { missingFromRound, roundReadyToClose, roundReadyWord } from "@/lib/domain/round-ready";
import { NeedsYouNow, WhatsNext } from "@/components/NeedsYouNow";
import { screensShownFor, previewModeNow } from "@/lib/services/screens-shown";
import { CopyLastEvent } from "@/components/CopyLastEvent";
import { CreateEvent } from "@/components/create/CreateEventLazy";
import { createContextsFor } from "@/lib/services/create-contexts";
import { secretaryHomeFor } from "@/lib/services/whats-next";
import { eventNextFor } from "@/lib/services/event-next";
import { endEarlyOf } from "@/lib/domain/lifecycle-track";
import { isLaunched } from "@/lib/domain/lifecycle-state";
import { legacyJobShape, viewOf } from "@/lib/domain/next-press";
import { CupScoreboard } from "@/components/CupScoreboard";
import { cupBoard, TEAM_SESSION } from "@/lib/services/cup";
import { needsYouNow } from "@/lib/domain/needs-you-now";
import { roundsStillToGetACourse, roundsToPutRight } from "@/lib/services/course-not-chosen";
import { bracketScreenName } from "@/lib/domain/bracket-name";
import { lonePlayerIn, type BracketView } from "@/lib/domain/bracket";
import { navForRole, screenName } from "@/lib/nav";
import { hasKnockoutStage, isKnockoutRound, isPlayingRound, isStraightKnockout } from "@/lib/stage-types";
import { navFlagsOf } from "@/lib/domain/default-board-is";
import { overallResultLabel } from "@/lib/domain/overall-result";
import { TEAM_FORMAT_NAMES } from "@/lib/formats";
import { SetupChecklist } from "@/components/SetupChecklist";
import { statusChecklist, clubBrandingState } from "@/lib/services/checklist";
import { doorsShutTo } from "@/lib/domain/shut-doors";
import { ARCHIVED_SAYS, jobRefused, nowOn, publishHandedTo } from "@/lib/domain/now-press";
import { finalHeld, homeDock, homeDockAt, homeMore } from "@/lib/domain/home-dock";
import { consoleOffersResume } from "@/lib/domain/play-status";
import { LAUNCH_WORDS } from "@/lib/domain/launch-words";
import { archiveRefusalFor } from "@/lib/services/club-archive";
import { tournamentStatusFor } from "@/lib/services/tournament-status";
import { statusCardOf, lockFactsOf, locksFor, scopeLockOf, LOCK_SCOPES } from "@/lib/domain/tournament-status";
import { nothingDrawnWords } from "@/lib/domain/nothing-drawn";
import { isMatch, reviewsScores } from "@/lib/tournament-shape";
import { OrgSetupChecklist } from "@/components/OrgSetupChecklist";
import { golfTermsForEvent, orgSetupFactsFor } from "@/lib/services/organization";
import { sharedRanks, placeText, holdsPosition } from "@/lib/domain/shared-position";
import { announcementsFor } from "@/lib/services/announcements";
import { AnnouncementList } from "@/components/AnnouncementList";
import { createFactsOf, orgSetupState } from "@/lib/domain/org-setup";
import { Icon } from "@/components/Icon";
import { PaceOfPlay } from "@/components/PaceOfPlay";
import { firstHoleForRound, startHoleNumber } from "@/lib/domain/hole-number";
import { paceRoundsFor } from "@/lib/services/pace";
import { wipesOnCloseFor, keepItOffer } from "@/lib/services/close-terms";
import { dayAtClubForEvent, zoneOfEvent } from "@/lib/services/club-clock";
import { parDeletionBegins } from "@/lib/domain/close-terms";
import { flightLabel } from "@/lib/domain/flight-label";

/**
 * Shortcuts into the sidebar, with the dashboard's own shorter labels.
 *
 * Which of these actually appear is decided by the sidebar (see below), never
 * here. This list used to gate itself, and drifted twice as a result: it kept
 * offering Scorecards after that screen was retired into the tee sheet, and
 * kept offering Qualification and Bracket to tournaments with no knockout to
 * qualify for — the exact doors-to-empty-rooms the sidebar had already closed.
 */
/**
 * NO LABELS HERE. The name of a screen comes from the sidebar, once.
 *
 * These carried their own: "Players", "Rounds", "Prizes", "Reports" — for
 * screens the sidebar calls Entries, Rounds & formats, Prizes &
 * payouts and Reports & export. Four screens with two names each, and both
 * names appear on THIS page at the same time: the setup checklist above says
 * "Entries" and a tile a few inches below says "Players", and
 * they are the same link.
 *
 * `nav.ts` already states the rule and grants exactly one exception — the
 * phone's tab bar, whose "Board" and "Scores" exist because a tab is 80px
 * wide — and says of it: "confined to this list so it cannot spread". This is
 * where it had spread to.
 *
 * `/qualification` is gone with them. It is a redirect to `/bracket` now, not
 * a screen, so it is not in the sidebar — which meant `navHrefs.has()` had
 * already filtered this tile out, and it had rendered for nobody since the
 * two screens were merged.
 */
const QUICK_ACTIONS = [
  { href: "/registration", icon: "ph ph-user-plus", staff: true },
  // A team cup's own screen — its teams, its lineups. Only in a cup: the
  // sidebar offers it only there, and this list is filtered by the sidebar.
  { href: "/cup", icon: "ph ph-flag-pennant", staff: true },
  { href: "/grouping", icon: "ph ph-squares-four", staff: true },
  { href: "/stages", icon: "ph ph-stack", staff: true },
  { href: "/foursomes", icon: "ph ph-users-four", staff: true },
  { href: "/bracket", icon: "ph ph-tree-structure", staff: true },
  { href: "/announcements", icon: "ph ph-megaphone", staff: true },
  { href: "/prizes", icon: "ph ph-trophy", staff: true },
  { href: "/reports", icon: "ph ph-export", staff: true },
];

export const generateMetadata = () => screenMetadataForEvent("/dashboard");

export default async function DashboardPage({ searchParams }: { searchParams?: Promise<{ job?: string | string[] }> }) {
  // A casual round is one screen, and it is not this one (`casualHome`). Asked before anything of the tournament is worked out.
  await casualHome("/dashboard", (await clubOfEvent((await requireEventSession()).eventId))?.shape);
  const { session, state } = await requireState();
  /** A press door's dialog to open on arrival: What's next enters this event with `?job=publish` or `?job=final` (S3). Anything else is ignored. */
  const askedJob = (await searchParams)?.job;
  const openJob = askedJob === "publish" || askedJob === "final" ? askedJob : null;
  const { event, groupStandings, brackets } = state;
  // Both places that print it sit under the knockout's rule ("Top 8 overall"),
  // so they count the knockout's line — not the board's lit rows, which show a
  // pending cut first (J31 review, 2026-11-07).
  const advancingCount = state.qualifierIds.size;

  /**
   * The venues attached to this tournament, for the line under the title.
   *
   * That line read `event.course` and nothing else, so a tournament whose
   * venue was set through the COURSE LIBRARY — the checkbox list on
   * Tournament details, which is how a club picks from its own courses and
   * the only way a league that rotates them can say anything at all — was
   * greeted every time with "No dates or venue set yet".
   *
   * The app disagreed with itself about the same tournament: setup counted it
   * as venued (`venued` is `event.course || venues > 0`, and generously so on
   * purpose), the dashboard said there was no venue, and both were reading the
   * same event. Read off one on 2026-09-09 after ticking a course.
   *
   * Only asked when the free-text field is empty, so nothing changes for a
   * tournament that names its course the ordinary way.
   */
  const attachedVenues = event.course.trim()
    ? []
    : (
        await prisma.course.findMany({
          where: { ...playedOnBy(event.id) },
          select: { name: true },
          orderBy: { name: "asc" },
        })
      ).map((c) => c.name);

  /**
   * Flight-standings labels, decided across the whole card.
   *
   * `shortName` gives "Dave S." to Dave Sherman and Dave Salt alike, and this
   * card highlights the rows that are advancing — so two identical names, one
   * highlighted and one not, say nothing about which Dave is through.
   */
  const rankedAll = groupStandings.flatMap((gs) => gs.ranked);
  const standingLabels = new Map(
    distinctLabels(rankedAll.map((r) => r.player.name), shortName).map(
      (label, i) => [rankedAll[i].player.id, label] as const,
    ),
  );

  /**
   * The flight columns, ON THE MEASURE THE TOURNAMENT IS ACTUALLY RANKED BY.
   *
   * This card read `groupStandings`, which ranks by MATCH POINTS. On a medal
   * nobody has any, so every figure printed 0 and the order fell through to
   * the tiebreak chain — while the highlighting beside it came from
   * `advancingIds`, which the engine correctly derives from the stroke
   * standings. One card, two measures, disagreeing about the same flight.
   *
   * Measured on 2026-09-09, on a four-player medal with every card in: the
   * board above this said -1, E, +2, +4, and this card said 0, 0, 0, 0. The
   * ORDER happened to agree that day, which is the part worth being careful
   * about — with every total equal, the sequence is whatever the match
   * tiebreak chain settles on, and agreeing with the leaderboard is a
   * coincidence rather than a property. It is a wrong answer waiting for a
   * different field, printed under a heading that says standings.
   *
   * `strokeStandings` is already sorted and ranked, so filtering it per flight
   * keeps the engine's order rather than inventing a second one — the same
   * reason qualification reads it too.
   *
   * IT KEPT THE ORDER AND THEN REINVENTED THE NUMBER. This mapped
   * `rank: s.ranked ? i + 1 : 0`, so two players in a flight that the engine
   * had ranked level were printed 1 and 2 — the paragraph above being right
   * about the order and silent about the place.
   *
   * The match branch below never had it: `groupStandings` runs
   * `computeStandings` over the group alone, so `r.rank` is already the flight
   * place with its ties intact. The two halves of one card answered "what
   * place in this flight" differently.
   *
   * `placesWithin` is the same rule the board's by-flight view and the flight
   * results CSV use. Unranked rows still report 0 — a player with no card has
   * no place, and that is a different statement from being last. `flightPlacesOf`
   * asks it, for this card, the prize list and the report alike.
   */
  // Once a final is over, the table it decided, its winner first, as the leaderboard opens (`afterItsFinal`).
  const leaders = afterItsFinal(state);
  // The flights are the rounds' before it, or their own finals', in the order and the places the prize list has them.
  const flightsOn = flightTable(leaders);
  const inFlightOrder = <R extends { player: { id: string } }>(groupId: string, rows: readonly R[]): { row: R; rank: number }[] => {
    const byId = new Map(rows.map((row) => [row.player.id, row] as const));
    return flightPlacesOf(leaders, groupId).flatMap(({ id, rank }) => {
      const row = byId.get(id);
      return row ? [{ row, rank }] : [];
    });
  };
  /**
   * A STABLEFORD BOARD PRINTS POINTS, on this card as on the board above it.
   *
   * The card printed a to-par whatever the round was ranked on, so a
   * Stableford flight came out sorted by points and printing strokes: found
   * 2026-09-26 on a newcomer's club Stableford, Flight 1 read "+18, +18, E,
   * +18" — the level-par round third, behind two players eighteen over, in
   * points order that nothing on the card printed. The rule every board
   * follows: the figure printed is the figure the rows are ordered by. Same
   * test (`boardIsStableford`) the leaderboard card above uses.
   */
  const stablefordBoard = boardIsStableford(flightsOn);
  const flightColumns = flightsOn.boardIsStroke
    ? state.groups.map((group) => ({
        group,
        ranked: inFlightOrder(group.id, flightsOn.strokeStandings)
          .map(({ row: s, rank }) => ({
            player: s.player,
            rank,
            ranked: s.ranked,
            started: s.thru > 0 || !!s.cutScore,
            // To-par where there is a par, net where there is not — never the
            // gross wearing a plus sign. `toParShown` follows the board's basis
            // (net to-par on a net board); reading `toPar` here printed the
            // gross, so this card disagreed with the leaderboard above it.
            figure: s.cutScore
              ? missedTheCut(s.cutScore)
              : s.thru > 0 && !flightsOn.boardWaits
                ? stablefordBoard
                  ? `${s.points} pts`
                  : s.parKnown
                    ? toParText(s.toParShown)
                    : `${s.net}`
                : "—",
          })),
      }))
    : groupStandings.map((gs) => ({
        group: gs.group,
        // Nobody who met nobody holds a place (`matchPlaces`).
        ranked: inFlightOrder(gs.group.id, gs.ranked).map(({ row: r, rank }) => ({
          player: r.player,
          rank,
          ranked: true,
          started: rank > 0,
          figure: pts(r.stats.totalPoints),
        })),
      }));

  /**
   * Whether the round ON THE BOARD is scored by SIDES rather than players.
   *
   * `boardStage`, because its one reader is the empty note under
   * `LeaderboardTable` — which is showing the board's rows. Asked of
   * `activeStage` it explained the absence of rows by describing a different
   * round's format.
   */
  const teamRound = TEAM_FORMAT_NAMES.includes(state.boardStage?.format ?? "");

  /* `matchProgress` is gone from this screen. Its one reader here was the
     lifecycle bar's result count, and it was the wrong number for that
     question twice over — the active stage's matches only, so it ignored every
     scorecard and reported a round the rest of the card was not about. The
     bar reads `state.resultsIn` now. The progress BAR below still counts, and
     counts `boardProgress`, which knows which round it is describing. */
  /**
   * THE ROUND THE "CURRENT ROUND" CARD IS ABOUT, and it has to be the one the
   * progress bar under it counts.
   *
   * This was `state.activeStage ?? state.stages[0]` — the expression
   * `boardStage` exists to replace — while the bar and the caption beneath it
   * read `boardIsStroke` and `cardsIn`. On the Demo Cup that printed
   *
   *     Current round
   *     Round 1 · Round Robin
   *     Every player meets everyone in their flight.
   *     7/33 scorecards in
   *
   * — the NAME of the group phase over the CARD COUNT of the medal round, in
   * one card, with the leaderboard directly above it ranking the medal. A
   * round robin has no scorecards at all.
   *
   * Half of that is mine: before the boards were moved onto `boardIsStroke`
   * the bar said "matches complete", which was coherent about the wrong round
   * rather than incoherent about two. Found by reading the rendered dashboard
   * on 2026-09-12 rather than by any test.
   */
  const currentStage = state.boardStage ?? state.stages[0];

  // Counted over the rounds the field plays, not over the Round Robins: those
  // two lists are the same only in a tournament that is nothing but round
  // robins, and this screen sits beside others that always counted rounds.
  const currentRoundLabel = currentStage
      ? /* THE HEADING'S WORDS, from the heading's function. This printed the
           type alone, so a one-round Scramble read "Stroke Play Round" here
           under a heading saying "Round 1 · Scramble". See `roundNameFor`. */
        roundNameFor(state.playRounds, currentStage)
      : // "—" is what a tournament with no rounds read, over an empty progress
        // bar and "0/0 scorecards certified". A dash is a missing VALUE; this
        // is a state, and the line under it now says what to do about it.
        "No rounds yet";
  const currentRoundDesc = currentStage?.type === "Round Robin"
      ? "Every player meets everyone in their flight."
      : currentStage?.description ?? "";
  const isStaff = session.viewRole === "admin" || session.viewRole === "assistant";

  /**
   * THE CUT, READY FOR THE ORGANIZER TO APPROVE (Ajay, 2026-10-05). Previewed
   * with exactly what `applyStrokeCut` will do — the field ranked as of the round
   * the cut is taken out of, `strokeCutOutcome` on the next round's rule — so
   * the card's "3 go through" is the number the button then makes.
   */
  const cutPreview = await (async () => {
    if (!isStaff || !state.cutReady) return null;
    // `strokeCutJudged` — the very answer the button makes the cut with,
    // ties and the committee's recorded play-offs included (2026-10-23).
    const { made, refusal, tied, finishFirst, ask } = await strokeCutJudged(event.id, state.cutReady.feederId);
    // Held by a card, or by an earlier round still open (H7 F2, F6): what holds it, and no figures, which it would change.
    if (refusal && !tied) return { ...state.cutReady, held: { says: refusal, at: finishFirst ?? { id: state.cutReady.feederId, name: state.cutReady.feederName } } };
    if (!made) return null;
    const rule = cutRuleOf(made.next);
    const tieRule = cutTieRuleOf(made.next.cutTies);
    const through = made.outcome.through.size;
    // Who a percentage cut leaves out of its count, and what it would be if they had teed off (`cutIfTheyStarted`).
    const notStarted = cutIfTheyStarted(made, state.cutReady.noCardIds);
    const waiting = made.outcome.undecided.reduce((n, t) => n + t.playerIds.length, 0);
    const name = (id: string) => made.names.get(id) ?? "A player";
    const asTie = (t: (typeof made.outcome.undecided)[number], chosen: string[]) => ({
      tied: t.playerIds,
      names: t.playerIds.map(name),
      places: t.places,
      by: t.by,
      chosen,
    });
    // Made before and about to be made again: who stays in though the cut does not send them on (H7 F7).
    const stays = await staysOverThisCut(event.id, made);
    return {
      ...state.cutReady,
      held: null,
      stays,
      ask,
      rule: cutRuleWords(rule, tieRule === "ties"),
      tieRule: cutTieRuleWords(tieRule, "card"),
      through,
      notStarted,
      missed: Math.max(0, made.state.strokeStandings.length - through - waiting),
      ties: [
        ...made.outcome.undecided.map((t) => asTie(t, [])),
        ...made.outcome.decided.map((t) => asTie(t, t.through)),
      ],
    };
  })();
  // A score corrected since a cut was made (`cutNowOf`): asked only while a cut round is still being played.
  const cutNow =
    isStaff && !cutPreview && state.event.status !== "completed" && state.playRounds.some((r) => !r.closedAt && state.cutMade(r.id))
      ? await cutNowOf(event.id)
      : null;

  /**
   * THE ROUND ON THE BOARD, READY FOR THE COMMITTEE TO CLOSE (2026-10-08).
   * Closing is what makes a result official, so once there is nothing left to
   * wait for the dashboard says so — see `roundReadyToClose`. Not when the cut
   * card is up: closing a round a cut is taken out of IS approving the cut,
   * and that card says so in its own words.
   */
  // Whether the committee has moved on to the next round — its draw out or
  // cards in — which is what lets a round with no-shows be called over
  // (`missingFromRound`).
  const nextRoundReady = await (async () => {
    const stage = state.boardStage;
    if (!isStaff || !stage) return false;
    const at = state.playRounds.findIndex((s) => s.id === stage.id);
    const next = at >= 0 ? state.playRounds.slice(at + 1).find((s) => s.closedAt == null) : undefined;
    if (!next) return false;
    return next.teeSheetPublished || (await prisma.scorecard.count({ where: { stageId: next.id } })) > 0;
  })();
  const readyToClose = (() => {
    const stage = state.boardStage;
    if (!isStaff || cutPreview || !stage || event.status === "completed") return null;
    const needsApproval = reviewsScores(event.shape) && !allowsAutoConfirm(settingsOf(event));
    const input = { ...state.boardProgress, needsApproval, closed: stage.closedAt != null, nextRoundReady };
    const ready = roundReadyToClose(input);
    const missing = missingFromRound(input);
    return ready
      ? {
          stageId: stage.id,
          roundName: roundOrWeekLabel(state.stages, stage.id, leagueOf(event)) || "the round",
          allInWords:
            missing > 0
              ? `Every card that was started is in, and ${missing} ${missing === 1 ? "player has" : "players have"} no card`
              : roundReadyWord(state.boardProgress.unit),
          missing,
        }
      : null;
  })();

  /**
   * Null for anybody who runs no organization of their own. (A casual round
   * never reaches here — it is sent to its one screen at the top.)
   */
  const orgFacts = isStaff ? await orgSetupFactsFor(session.email, session.name, session.eventId) : null;
  // Not on a completed tournament: nothing there can be chosen until it is reopened, and Rounds & formats says so.
  // Scored with no course, and, once published, still to be scored with none: the second is said while there is time to choose it.
  const noCourse =
    isStaff && event.status !== "completed" ? [...(await roundsToPutRight(state)), ...(isLaunched(event.status) ? await roundsStillToGetACourse(state) : [])] : [];
  // The secretary's home — the club's jobs and the tournaments a copy may start from.
  const home = isStaff ? await secretaryHomeFor(session) : null;
  const orgSetup = orgFacts ? orgSetupState(orgFacts) : null;
  const isAdmin = session.viewRole === "admin";

  // The dashboard mirrors the leaderboard and links into score entry, so it
  // has to respect the same settings the dedicated screens do — otherwise a
  // blind event leaks its standings on the page every player lands on first.
  const settings = settingsOf(event);
  const showStandings = canSeeLeaderboard(settings, session.viewRole);
  const showEntry = canEnterScores(settings, session.viewRole);

  /**
   * THE SIXTH BOARD, and it was found by a guard rather than by a person.
   *
   * This screen renders `LeaderboardTable` off `standingRows` — the same pair
   * the console leaderboard and Reports do — and passed it `state.isStroke`,
   * the EVENT's format, while `standingRows` itself now answers for the round
   * on the board. In a mixed tournament that is a table ordered one way and
   * headed the other.
   *
   * The four boards were fixed on 2026-09-11, Reports on 2026-09-12, and this
   * one was still wrong after both — which is why the rule is now swept from
   * the filesystem in `board-follows-the-round.audit.test.ts` instead of kept
   * as a list. It went red on this file the first time it ran.
   */
  const isStroke = leaders.boardIsStroke;

  /**
   * What decides the bracket differs by tournament: a round robin decides it
   * by matches, a stroke qualifier by cards returned, a straight knockout by
   * nothing at all.
   *
   * This screen used to work that out, and the comment here said to "measure
   * whichever this tournament actually uses rather than assuming one shape"
   * — above a line that asked `state.isStroke`, which is one value for a whole
   * tournament and so assumes exactly one shape. With a round robin inside a
   * stroke-format event it counted cards, found none however many matches were
   * decided, and hid the draw for good.
   *
   * `bracketFeederProgress` asks each feeder in its own unit, beside the data.
   */
  const bracketProgress = {
    // `hasKnockoutStage` now that the feeder slice has moved, which is the
    // question this line was always really asking — and one fewer place
    // comparing the type to a literal.
    hasBracketStage: hasKnockoutStage(state.stages),
    feederProgress: state.bracketFeederProgress,
    // In ANY draw: a knockout in flights has started when a tie in any flight is decided, not only
    // in the Championship flight (`flightDraws` is one entry for one bracket, so nothing else changes).
    bracketStarted: (brackets.draws ?? [{ label: "", view: brackets.winners }]).some(
      (d) => !!d.view.champion || d.view.rounds.some((r) => r.matches.some((m) => !!m.winnerId)),
    ),
    /**
     * FALSE, since the "Qualification Stage" type was removed on 2026-09-11.
     *
     * It used to be the one thing that could settle a bracket's field outright
     * — a stage the field never played, whose only control wrote the event's
     * own `qualifyPerGroup`. With it gone, what feeds a bracket is the round
     * the field actually plays, and that is measured by `feederProgress` two
     * lines up.
     *
     * Passed explicitly rather than dropped from `BracketProgress`: the
     * question it asks is still a real one — a field CAN be decided outright
     * rather than progressively — and leaving the input there means whoever
     * adds that back has somewhere to say so, instead of re-deriving the rule.
     */
    qualificationDecided: false,
  };
  const showBracketTile = showStandings && showBracket(bracketProgress);
  const bracketTileBadge = bracketBadge(bracketProgress);
  /**
   * WHICH DRAWS THERE ARE, AND WHAT THEY ARE CALLED — asked of `drawBrackets`,
   * the same function `/bracket` asks (2026-10-04).
   *
   * This card printed "Winners" and "Consolation" whatever the arrangement, so
   * a single knockout ("One bracket — lose and you're out") read "Consolation ·
   * 1 match" under its champion: a match in a draw that does not exist. The
   * bracket screen dropped its own hard-coded Consolation tab for exactly this
   * on 2026-09-23; this card was the other reader. Found by the knockout e2e
   * spec, `e2e/organizer-knockout.spec.ts`.
   */
  const { mainLabel: bracketMainLabel, secondLabel: bracketSecondLabel } = drawBrackets(
    [],
    isBracketMode(event.bracketMode) ? event.bracketMode : "split",
  );
  /**
   * HOW MANY FLIGHTS, ASKED ONCE (2026-10-12). A knockout divided into flights
   * is in the flights its organizer made on the bracket screen, which are not
   * the tournament's own `Group` rows — so the Players tile read "0 flights"
   * over a club match play in three, with the bracket card below it naming all
   * three. Where the knockout is divided, that division is the answer.
   */
  // A flight of one has no match, whatever its draw is made of (24 Dec 2026).
  const matchesIn = (view: BracketView) => (lonePlayerIn(view) ? "no match" : plural(view.rounds[0].matches.length, "match", "matches"));
  const knockoutInFlights = event.bracketMode === "flights";
  const flightCount = brackets.draws ? brackets.draws.length : state.groups.length;

  // One source of truth for which screens exist in this tournament: the same
  // sidebar the layout renders. A shortcut to a door the sidebar has closed is
  // still a door to an empty room, so the quick actions are an intersection
  // rather than a second opinion.
  // Whether the field advances into a knockout at all. The "Advancing" stat and
  // the "Qualification cutoff" card read event-level qualifyPerGroup/advancing,
  // which only mean something when there is a Bracket/Qualification stage to
  // qualify into — a tournament that instead cuts round to round has neither.
  const hasKnockout = hasKnockoutStage(state.stages);
  /**
   * A knockout with nothing before it: the whole field is drawn, nobody
   * qualifies, and there is no standings table — the draw is the standings.
   * Found 2026-09-26: this dashboard showed "Qualification cutoff · Top
   * 2/flight · cutoff ≈ 0 pts", "8 of 8 advancing" and a table of 0-0-0 rows
   * with a semi-final already decided on the bracket.
   */
  const straightKnockout = isStraightKnockout(state.stages);

  /**
   * WHERE THIS TOURNAMENT IS, WHAT IS NEXT, AND WHY NOT YET — asked of the
   * state machine once (`tournamentStatus(facts)`, PR 3), on the club's day.
   *
   * This screen used to hold its own answers: the button from
   * `nextLifecycleAction`, the launch refusal from `launchCheckFor`, the
   * complete refusal from `finishRefusal` and `completingCheckFor`, the
   * checklist from `setupChecklist` over `setupFlowFor`, the suspend control
   * from `playOverOf`. Each was right about its own question, and between them
   * a medal with no flights got a working Launch button under a checklist and
   * a journey card saying setup was not done (D1). One answer now; the actions
   * still refuse for themselves, a `"use server"` export being a public
   * endpoint.
   *
   * The machine is always at least as strict as the launch action (its launch
   * refusal is the action's gate first, then the panel's holds), so the button
   * is never live where the action would refuse.
   */
  const told = await tournamentStatusFor(session.eventId, state.today);
  const status = told?.status ?? null;
  /**
   * THE ONE NEXT JOB (S3): `eventNext`, the answer the head, the status card and What's next all read, so they cannot
   * disagree (`one-answer-in-every-state.test.ts`). The card never offers "Make results final" while golf is being
   * played (B03): the job of a live event is its cards or its close, and ending early waits behind the card's More.
   */
  const next = await eventNextFor(session.eventId, state.today);
  /** What the card ends early from: the same rule as ever (`endEarlyOf`), asked of the event's one job. */
  const jobForEndEarly = next ? legacyJobShape(next.job) : null;
  /** The redesigned screens this request shows, and the preview it is in: the card's and What's next's links follow their room (`relocate`), the preview kept (B106). */
  const shown = await screensShownFor(session);
  const previewMode = await previewModeNow();
  const step = status?.step ?? "setting-up";
  const nextAction = status?.nextAction ?? null;
  // The publish dialog's words, for the card that draws the press; an Organizer alone may press it.
  const sayings = told && nextAction?.kind === "launch" && isAdmin ? await publishSayingsFor({ eventId: event.id, told, settings }) : null;
  /**
   * J06: a round robin on the board with nothing drawn — why, and the way
   * forward (`nothingDrawnWords`), for the Matches tile and the Current round
   * card, which both printed "0/0" over it. Asked of the machine's flights
   * (`facts.groups`: flights, never a play-off's match carrier).
   */
  const nothingDrawn =
    // Staff only: the way forward is theirs to take. A player keeps the plain tile.
    isStaff && state.boardStage?.type === "Round Robin" && state.boardProgress.total === 0
      ? nothingDrawnWords({
          groups: told?.facts.groups ?? state.groups.length,
          roundLabel: roundLabel(state.stages, state.boardStage.id),
          cutFed: state.boardStage.cutEnabled,
          flightsScreen: screenName("/grouping"),
          roundsScreen: screenName("/stages"),
        })
      : null;
  const navItems = navForRole(session.viewRole, settings, {
    hasTeamRound: state.stages.some((s) => TEAM_FORMAT_NAMES.includes(s.format)),
    // The menu's three questions (a knockout, a cup, a league), asked once (`navFlagsOf`), so the shortcut is
    // offered exactly where the menu offers the screen.
    ...navFlagsOf(state.stages.map((s) => s.type)),
  }).flatMap((section) => section.items);
  const navHrefs = new Set(navItems.map((item) => item.href));
  /** The screens this person may open here (`navForRole`'s keys): a tile never moves into a room whose screen is withheld (`relocate`). */
  const navScreens = new Set(navItems.map((item) => item.key));
  /**
   * A TEAM CUP'S DASHBOARD IS THE CUP (2026-10-06). Walked as a new organizer,
   * this screen gave a cup "0 flights · Sides in 0/0", a Flights shortcut and
   * a leaderboard summary of one session — and not the score, or the next
   * lineup to pick. Staff read the board with its drafts, as on Team cup.
   */
  const cupResult = state.stages.some((s) => s.type === TEAM_SESSION)
    ? await cupBoard(event.id, { staff: isStaff })
    : null;
  const cupDash = cupResult?.ok ? cupResult.board : null;
  const quickActions = QUICK_ACTIONS.filter(
    // In a cup the two flights ARE the teams, made on Team cup.
    (a) => !(a.staff && !isStaff) && navHrefs.has(a.href) && !(cupDash && a.href === "/grouping"),
  );

  /**
   * THE TILES FOLLOW THEIR ROOMS (R10a, B154 K2). Each shortcut opens the room that holds its job now: `relocate` answers
   * from the screens shown (the identity while none is, so the old page is unchanged), and while previewing the address
   * stays inside the preview. The label is still the sidebar's, from the tile's own `href`.
   */
  const tileHref = (href: string) => {
    const to = relocate({ href, role: session.viewRole, screens: navScreens }, shown);
    return previewMode ? consoleUrl(to, previewMode) : to;
  };

  // A tournament with no field yet has nothing to report: every stat reads
  // zero, the leaderboard is an empty table, and "0/0 matches complete" is
  // true but useless. Someone who just created a tournament lands here, so
  // this is the one place the next step has to be spelled out.
  const unstarted = (told ? told.facts.confirmed === 0 : state.confirmed.length === 0) && isStaff;
  /**
   * THE CHECKLIST OUTLIVES THE FIRST ENTRANT (2026-10-31, gap G2 of the workflow review).
   *
   * It used to show only while the field was empty, so importing 28 players took the setup
   * guidance off the dashboard while the rounds, flights and tee sheet were still to do — exactly
   * when a new organizer needs it. It now shows to staff until the tournament is launched; the
   * rest of the dashboard renders beside it as soon as there is a field to report on.
   */
  const settingUp = isStaff && step === "setting-up";
  // The club's branding, loaded only for the setup checklist, so it can
  // nudge (never gate) an organizer to add a logo and colours before they've
  // set either.
  const brandingOrg = settingUp
    ? await prisma.organization.findUnique({
        where: { id: event.organizationId },
        // `kind` so the nudge below calls the outfit by its own name — a
        // society is not a club. See ChecklistState.orgKind.
        // `country` and `communityNoun` with it: the kind alone cannot know
        // what the outfit CALLS itself, so a US league read "society".
        select: { logoUrl: true, themeSetAt: true, kind: true, country: true, communityNoun: true },
      })
    : null;
  /**
   * THE MACHINE'S SETUP STEPS, for every row they have an answer for.
   *
   * The dashboard is where a new organizer lands straight after creating a
   * tournament. EVERY step's own answer, not two of them: the state machine
   * decides what is finished and what is optional, and a second copy of any
   * of those tests here is how the rail and the dashboard come to disagree —
   * which two of the five rows already did once, and the flights row did
   * again against the Launch button (D1).
   */
  const checklist = settingUp
    ? statusChecklist(status?.setup.steps ?? [], {
        ...state,
        branding: clubBrandingState(brandingOrg),
        orgKind: brandingOrg?.kind,
        orgCountry: brandingOrg?.country,
        orgNoun: brandingOrg?.communityNoun,
      })
    : [];
  // An assistant is shown both set-up lists and may not open every row's screen: those rows are words (`SCREEN_ACCESS`, as everywhere).
  const shut = doorsShutTo([...checklist, ...(orgSetup?.steps ?? [])].map((row) => row.href), session.viewRole);

  // Empty for a round the ordinary board does not cover (D8) — a team round
  // would list the field at gross 0, a manual round a ranking the app has no
  // basis for. The dashboard's leaderboard card hides itself when there are no
  // rows, which is the honest thing here: the real board is one click away and
  // knows how to read this format.
  // `boardStage`, because the rows beside it are the board's. Asking
  // `activeStage` in a mixed tournament gates one round's rows on a different
  // round's format. Same correction as `/entry`'s spoken position.
  // No rows for a straight knockout: its standings are its draw, and the table
  // printed every player on 0-0-0 (see `straightKnockout`).
  const rows =
    usesStandardBoard(leaders.boardStage?.format) && !straightKnockout ? standingRows(leaders).slice(0, 8) : [];
  /** Why there are none where the round's scores cannot be worked out: more holes would not fill the card in. */
  const waits = boardWaitsFor(leaders);
  const advancingIds = litAsAdvancing(state);

  // With no knockout to qualify into, the field advances by a per-round cut
  // instead — the cut out of the current round is the next round's, if it has
  // one. This replaces the qualification card, which would otherwise show an
  // event-level "top N/flight" that doesn't match how this tournament cuts.
  const activeRoundIdx = state.activeStage
    ? state.playRounds.findIndex((s) => s.id === state.activeStage!.id)
    : -1;
  /**
   * How far the FIELD has actually got, which is a different question from
   * which round the cut chain is on — see the note on `RoundCutLine.note`.
   * `boardStage` is the board's own answer, so the card and the leaderboard
   * beside it cannot disagree about what has been returned.
   */
  const playedThroughRound = state.boardStage
    ? roundNumber(state.playRounds, state.boardStage.id)
    : 0;
  const roundCut = hasKnockout
    ? null
    : currentRoundCut(state.playRounds, activeRoundIdx, playedThroughRound);

  // ── Published tee sheet ─────────────────────────────────────────────────
  // The player's answer to the only question that matters on the morning:
  // when do I go, and with whom. Their own group first, the whole sheet
  // under it — and nothing at all until the organizer publishes, because a
  // draft draw is the organizer's.
  const nameOf = new Map(state.confirmed.map((pl) => [pl.id, pl.name]));
  const myPlayerRows = await prisma.player.findMany({
    where: { eventId: session.eventId, ...byAddress(session.email), status: "confirmed" },
    select: { id: true },
  });
  const myIds = new Set(myPlayerRows.map((r) => r.id));
  let publishedSheet: { roundLabel: string; sheet: TeeSheet; mine: string | null; firstHole: number } | null = null;
  {
    const rounds = state.playRounds;
    for (let i = rounds.length - 1; i >= 0; i -= 1) {
      const r = rounds[i];
      if (!r.teeSheetPublished) continue;
      const stored = parseTeeSheet(r.teeSheet);
      if (!stored) continue;
      // Nobody who missed the cut is listed with a tee time, on a sheet published before it was made.
      const made = state.cutField(r.id, "recorded");
      const sheet = made ? { ...stored, groups: teeSheetAsPlayed(stored, made).groups.filter((g) => g.playerIds.length > 0) } : stored;
      let mine: string | null = null;
      for (const id of myIds) {
        const g = groupForPlayer(sheet, id);
        if (g) { mine = g.name; break; }
      }
      // `firstHole`: the 12th rather than "Hole 3" on a back-nine shotgun.
      publishedSheet = { roundLabel: roundLabel(rounds, r.id), sheet, mine, firstHole: firstHoleForRound(r) };
      break;
    }
  }

  // ── Weekly sign-up ──────────────────────────────────────────────────────
  // Only when the league asks the question, and only for a session that maps
  // to a player. Captains additionally see their own flight's list — theirs,
  // and nobody else's; staff see everything on the Flights and Tee sheet
  // screens instead of here.
  // Assembled by the availability service, which the player shell at /me also
  // calls. It used to be built inline here — and only here, which is why the
  // one screen players actually land on never showed it.
  const availability = await availabilityFor(state, session.email);

  // Through the service the player screen also calls, so the organizer
  // previewing a notice here sees what the field sees. See `announcementsFor`.
  const announcements = await announcementsFor(session.eventId);

  /**
   * A NEW TOURNAMENT, WHERE THE SECRETARY LOOKS FOR IT (the journey map, 18 Dec 2026). With nothing on at the club, making the next
   * one is her next job, so Home draws the one create itself (its four answers given, one press). With a tournament on, or at the
   * plan's limit, or while the new create is not shown, it is a quiet way to the same form on Events, which says why when it refuses.
   * For whoever may make one here (`mayAct`), in THIS club only: somebody who runs two is never asked which on one club's home.
   */
  const mayCreate = !!home?.mayAct && doorsShutTo(["/tournaments"], session.viewRole).length === 0;
  const createHere =
    mayCreate && home?.nothingOn && (await screensShownFor(session)).has("events")
      ? (await createContextsFor(session.email, "")).filter((c) => c.organizationId === home.organizationId && !c.limit)
      : [];

  /** The overall result in words, for the publish box's summary and for a league's fourth fact: one name for one thing, asked once. */
  const overallWords = overallResultLabel(
    event.format,
    state.stages.filter((s) => isPlayingRound(s.type)).map((s) => s.format),
  );
  /**
   * HOME'S CARD (K7, piece H1), only while `home` is shown: the band, four facts, the three totals and the foot, in place of the
   * head below. Everything it says is `eventNext`'s (`home-card.ts`); the facts are the event's own, written as this page writes
   * them elsewhere. A member reads it too, with no time from a tee sheet the organizer has not published. The par and a knockout's
   * play-by day are not handed yet (a dash stands in their cells): the day body's piece reads both where the board does.
   */
  const homeFamily = told ? stopFamilyOf(told.status.family) : null;
  const homeClub = shown.has("home") ? ((await clubOfEvent(event.id))?.organization?.name ?? "") : "";
  const homeCard = (() => {
    if (!shown.has("home") || !next || !homeFamily) return null;
    const first = state.playRounds[0];
    const sheet = first && (isStaff || first.teeSheetPublished) ? parseTeeSheet(first.teeSheet) : null;
    const progress = state.boardProgress;
    return {
      club: homeKicker(homeClub, event.course || attachedVenues.join(" · ")),
      facts: homeFacts({
        next,
        family: homeFamily,
        dates: event.dates,
        firstTee: sheet?.groups[0]?.time ?? null,
        field: told ? told.facts.confirmed : state.confirmed.length,
        par: null,
        cards: progress.unit === "cards" ? { inNow: progress.certified, of: progress.total } : null,
        format: overallWords,
        playBy: null,
        teams: cupDash ? ([cupDash.teams[0].name, cupDash.teams[1].name] as const) : null,
        matches: cupDash ? cupDash.sessions.reduce((n, s) => n + s.matches.length, 0) : null,
      }),
    };
  })();
  /**
   * HOME'S JOB (K7, piece H2, block D), under the same switch: the one job said once, in the card. Everything it says is
   * `eventNext`'s. Whether Publish is offered beside it is the frame's own answer (`nowOn`), asked with what the layout asks it
   * with: an Organizer is handed the box while the machine's next action is Launch and the event is not archived.
   */
  const homeJob = await (async () => {
    if (!homeCard || !next) return null;
    const archived = (await archiveRefusalFor(event.id, "organizer")) ?? (event.archivedAt ? ARCHIVED_SAYS : null);
    // Whether the box is handed is the layout's own answer, asked of the one function (`publishHandedTo`).
    const launch = publishHandedTo({ launchOffered: next.launchOffered, organizer: isAdmin, archived }) && status?.nextAction?.kind === "launch" ? { enabled: status.nextAction.enabled } : null;
    const wayOut = next.job.wayOut ? [next.job.wayOut.href] : [];
    return {
      // While play is suspended the card says so, as the track does (`nextOnHome`); the Dock and the status card keep the job.
      next: nextOnHome(next),
      archived,
      launch,
      refused: jobRefused(next.job),
      // The job is not refused, and the machine refuses its move: the kicker says "Needs you" over the Dock's reason (`finalHeld`).
      held: finalHeld(next.job, status?.nextAction ?? null, !!status && !!endEarlyOf(status, jobForEndEarly)),
      on: nowOn("/dashboard", { now: next.now, job: next.job }, { mayPress: isStaff, archived, homeShown: true, publish: launch, shut: doorsShutTo(wayOut, session.viewRole) }),
    };
  })();

  /**
   * HOME'S DOCK (K7, H2 step 5), under the same switch: the one filled press on Home. Which press it is, is the rule's answer
   * (`homeDock`), worked from what this page already holds: the job, the machine's next action, whether More offers the end, and
   * the frame's own answer to "is Publish offered". No read is added but the club's word for an organizer, asked only here.
   * Every link of the status card's press follows its room as the card's own does (`homeDockAt`).
   */
  const homeDockSays = await (async () => {
    if (!homeJob || !next) return null;
    const machine = status?.nextAction ?? null;
    const doors = [next.job.door.kind === "go" ? next.job.door.href : null, next.job.wayOut?.href, machine?.href, machine?.wayOut?.href].filter((h): h is string => !!h);
    const says = homeDock({
      job: next.job,
      machine,
      endEarly: !!status && !!endEarlyOf(status, jobForEndEarly),
      on: homeJob.on,
      archived: homeJob.archived,
      staff: isStaff,
      organizer: isAdmin,
      shut: doorsShutTo(doors, session.viewRole),
      createDrawn: createHere.length > 0,
      // Resume play stands above the page while play is suspended, filled: what this Dock presses is outlined then.
      resumeDrawn: consoleOffersResume({ viewRole: session.viewRole, suspended: !!told?.facts.playSuspended, casualRound: isMatch(event.shape) }),
      words: { publish: LAUNCH_WORDS.act, organizer: (await golfTermsForEvent(event.id)).organizer },
    });
    return says ? homeDockAt(says, { job: next.job, role: session.viewRole, shown, previewMode }) : null;
  })();

  /**
   * COMPLETING AND REOPENING, AS EVERY PLACE THAT PRESSES THEM IS HANDED IT (K7 piece H4): the status card, and on the new Home
   * its Dock (Make results final) and More at the card's foot (Reopen, ending early). Read once, for the staff, as the status
   * card always read it: the free plan's terms for an Organizer only, the first places only from play over.
   */
  const closing = await (async () => {
    if (!isStaff || !told || !status) return null;
    const wipes = isAdmin && (await wipesOnCloseFor(event.id));
    return {
      // Said in the Make results final box, from play over: who won a play-off for a first place somebody was level for.
      firstPlaces: step === "play-over" ? await firstPlacesOf(state) : [],
      terms: wipes
        ? {
            deletesOnComplete: true,
            keepOffer: await keepItOffer(event.organizationId),
            // The club's day in the club's words: it was the server's day, written the American way for every club.
            // The day it is DELETED, read as the sweep reads it (`parDeletionBegins`, P1 22 Dec 2026).
            closesOn: event.closesAt ? (await dayAtClubForEvent(event.id))(parDeletionBegins(event.closesAt, await zoneOfEvent(event.id))) : undefined,
          }
        : null,
    };
  })();
  /** What the new Home's two late parts press a status move with (`useStatusMoves`): the tournament on this screen, never the cookie's. */
  const moveFacts = closing
    ? { eventId: event.id, name: event.name, completed: step === "completed", deletesOnComplete: !!closing.terms, keepOffer: closing.terms?.keepOffer, firstPlaces: closing.firstPlaces, canSettle: isAdmin }
    : null;
  /** More, at the foot of Home's card (`homeMore`): Reopen on a finished event, ending early while golf remains. An Organizer's. */
  const homeMoreSays = homeJob && next && status ? homeMore({ job: next.job, machine: status.nextAction, endEarly: endEarlyOf(status, jobForEndEarly), organizer: isAdmin }) : null;
  /** The machine's completion while an Organizer may press it: what the Dock's "Make results final" presses. */
  const finalMove = isAdmin && status?.nextAction?.kind === "complete" && status.nextAction.enabled ? status.nextAction : null;

  /**
   * WHAT WAITS ON THE ORGANIZER (`needsYouNow`), worked once: today's Home draws it as the "Needs you now" card, and the new Home
   * as the ruled rows under the job (`homeAlso`, piece H4), with results waiting to be signed off counted by kind.
   */
  // A casual round has no committee (`reviewsScores`), so there is nothing to approve: the old tile was hidden there for the
  // same reason. A dispute still needs settling, so it stays.
  const reviewing = reviewsScores(state.event.shape) ? state.reviewing : { ...state.reviewing, cards: 0, matches: 0, knockouts: 0, total: 0 };
  const waitingOnHer = isStaff
    ? needsYouNow({
        reviewing,
        // A round scored with no course: nobody else will ever say so, and its strokes may be wrong.
        noCourse,
        // The knockout's one round, so its line opens Score entry at that round while that is shown.
        ...(state.stages.filter((s) => isKnockoutRound(s.type)).length === 1 ? { knockoutRoundId: state.stages.find((s) => isKnockoutRound(s.type))!.id } : {}),
        // A cup's next lineup: drafted and waiting, or not picked yet.
        ...(cupDash ? { cup: { sessions: cupDash.sessions.map((s) => ({ id: s.id, name: s.name, published: s.published, matches: s.matches.length })) } } : {}),
      })
    : [];
  const homeAlsoHere = !!homeJob && !!next && isStaff;
  const homeAlsoSays = homeJob && next && isStaff ? homeAlso({ items: waitingOnHer, job: next.job, reviewing, finalHeld: homeJob.refused || homeJob.held }) : null;

  /**
   * HOME'S ASIDE (K7, piece H6), beside Home's card or under it: the share card, the club's other events and the club's own
   * setup, each made ONCE here and drawn in one of two places: in the aside while the card is drawn for somebody on the staff,
   * and where it always was otherwise. A member has no aside: the three are the staff's.
   */
  const asideOn = !!homeCard && isStaff;
  const clubSetup = isStaff && orgSetup ? <OrgSetupChecklist state={orgSetup} shut={shut} currentPath="/dashboard" /> : null;
  /* The list draws nothing once the club is set up, and a part that draws nothing must not hold the aside open. */
  const clubInAside = orgSetup && !orgSetup.ready ? clubSetup : null;
  const othersList = home ? (
    <WhatsNext jobs={home.jobs} mayAct={home.mayAct} openEventId={session.eventId} named={asideOn ? HOME_ASIDE_WORDS.others : undefined} />
  ) : null;
  /* THE SHARE CARD (R10a): who can see the board, its links and the round codes, drawn here only while Home is shown;
     the Event card stops drawing them by the same key (`shareHere`, event/page.tsx). One folded line on a phone. */
  const shareCard =
    isStaff && shown.has("home") ? (
      <div data-home-screen style={{ minWidth: 0 }}>
        <ShareCard
          settings={settings}
          shareToken={event.shareToken}
          rounds={state.stages.map((s) => ({ stageId: s.id, label: roundCodeName(state.stages, s), code: s.accessCode }))}
          eventName={event.name}
          canEdit={isAdmin}
        />
      </div>
    ) : null;

  return (
    <>
      {/* The ORGANIZATION checklist, above the per-tournament one below it.
          Two different things and deliberately two components: this one is
          about the club or society that OWNS the tournaments — its name, its
          course, its roster — and is answered once rather than per event.
          Merging them would put "add your members" inside a list about one
          tournament.

          Staff only, and it renders nothing once everything that applies is
          done, so an established club never sees it. A player never sees it
          either — they run no organization, so the facts come back null. */}
      {clubSetup && !asideOn && (
        <div style={{ marginBottom: 16 }}>
          {/* No step points at /dashboard today, so this changes nothing now.
              Passed anyway: it is a fact about where the component is mounted,
              and it means a future step pointing here cannot become the same
              link-to-the-page-you-are-on that /choose carried for weeks. */}
          {clubSetup}
        </div>
      )}

      {/* A member's tee sheet: every group, their own first. The organizer's
          is one line, under "Needs you now" — see below. */}
      {publishedSheet && !isStaff && (
        <div className="card elev-sm" style={{ marginBottom: 16, gap: 10 }}>
          <div>
            <span className="card-title" style={{ fontSize: 15 }}>
              Tee sheet — {publishedSheet.roundLabel}
            </span>
            {publishedSheet.mine && (
              <p style={{ fontSize: 13, margin: "4px 0 0", fontWeight: 600 }}>
                {(() => {
                  const g = publishedSheet!.sheet.groups.find((x) => x.name === publishedSheet!.mine)!;
                  return `You're in ${g.name} — hole ${startHoleNumber(g.startHole, publishedSheet!.firstHole)}${g.half ?? ""} at ${g.time}.`;
                })()}
              </p>
            )}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 10 }}>
            {publishedSheet.sheet.groups.map((g) => (
              <div
                key={g.name}
                style={{
                  padding: "8px 10px",
                  borderRadius: "var(--radius-md)",
                  boxShadow: `inset 0 0 0 1px ${g.name === publishedSheet!.mine ? "var(--color-accent)" : "var(--color-divider)"}`,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 4 }}>
                  <span style={{ fontWeight: 600 }}>{g.name}</span>
                  <span className="text-muted">Hole {startHoleNumber(g.startHole, publishedSheet!.firstHole)}{g.half ?? ""} · {g.time}</span>
                </div>
                {g.playerIds.map((id) => (
                  <div key={id} style={{ fontSize: 13, padding: "1px 0" }}>
                    {nameOf.get(id) ?? "—"}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}

      {availability.playerId && (
        <div style={{ marginBottom: 16 }}>
          <RoundAvailability
            playerId={availability.playerId}
            next={availability.next}
            future={availability.future}
            past={availability.past}
            captainOf={availability.captainOf}
            asksPlayer={availability.asksPlayer}
            today={state.today}
          />
        </div>
      )}
      {/* HOME'S CARD (K7, piece H1), only while `home` is shown. It holds the page's h1, so the head below draws none then. */}
      {homeCard && next && (
        <div style={{ marginBottom: 16, minWidth: 0 }}>
          <HomeCard
            club={homeCard.club}
            name={event.name}
            next={next}
            facts={homeCard.facts}
            staff={isStaff}
            archived={!!event.archivedAt}
            season={
              home?.mayAct && home.season ? (
                <>
                  {home.season} <Link href="/series">Seasons &amp; honours</Link>
                </>
              ) : null
            }
            aside={asideOn ? <HomeAside share={shareCard} others={othersList} club={clubInAside} /> : null}
            more={homeMoreSays && moveFacts ? <HomeMore more={homeMoreSays} facts={moveFacts} /> : null}
            dock={homeDockSays && moveFacts ? <HomeDock dock={homeDockSays} open={openJob} final={finalMove} moves={moveFacts} /> : null}
          >
            {/* THE JOB (K7, piece H2): said once, in the card. A member has none, and is handed no empty body. */}
            {homeJob && isStaff ? (
              <>
                <HomeJob next={homeJob.next} on={homeJob.on} staff={isStaff} refused={homeJob.refused} held={homeJob.held} launch={homeJob.launch} alsoWaiting={homeAlsoSays !== null} archived={homeJob.archived} />
                {/* ALSO WAITING (piece H4): what else waits, as ruled rows. It replaces the "Needs you now" card below. */}
                {homeAlsoSays && <HomeAlso also={homeAlsoSays} role={session.viewRole} shown={shown} previewMode={previewMode} />}
              </>
            ) : null}
          </HomeCard>
        </div>
      )}
      <div
        style={{
          display: "flex",
          alignItems: "flex-end",
          justifyContent: "space-between",
          gap: 16,
          marginBottom: 20,
          flexWrap: "wrap",
        }}
      >
        <div>
          {/* NAMED ONCE (Ajay, 2026-10-05). The tournament's name, dates and
              venue were printed here under the event bar that already shows
              all three on every console screen — the same two lines twice
              at the top of a phone. A casual round never reaches here: it is
              one screen of its own, `CasualRoundScreen`. */}
          {/* THE HEAD SAYS WHERE THE EVENT IS (S3): its name and its phase, the same word the card, the track and What's next use. */}
          {!homeCard && <h1 className="page-title">{next ? `${event.name.trim() || "Untitled tournament"} · ${next.phaseWord}` : event.name}</h1>}
        </div>
        {/**
         * ONE PRIMARY ON THE SCREEN, and the lifecycle wins it when it has
         * something to say.
         *
         * "Enter scores", "Leaderboard", "Start taking entries" and "Launch
         * tournament" were all on this screen at once, three of them
         * primary-weighted, and nothing said which an organizer in this state
         * should press. Two of those are the same button now
         * (`nextLifecycleAction`); these two are the rest of the problem.
         *
         * They are NAVIGATION — go and look at the golf — and they stay, at
         * secondary weight, whenever the lifecycle card is offering an action
         * to the person looking. When it is not (a player, an assistant, or a
         * completed tournament with nothing left to move) the screen would
         * otherwise have no primary at all, and for a player the leaderboard
         * genuinely is the thing they came for — so it takes the weight back.
         *
         * Asked of the machine's `nextAction` rather than re-derived, so this
         * cannot come to disagree with the button it is deferring to.
         */}
        {(() => {
          // Not a Reopen: on a finished tournament the result leads, and reopening is a remedy.
          const lifecycleLeads = isAdmin && !!nextAction && nextAction.kind !== "reopen";
          // On the new Home the one filled press is the Dock's, where a Dock is drawn for this person. A member has none, so the
          // Leaderboard is her filled press when there are standings to show (the UI/UX Lead's ruling 7, 28 Dec 2026).
          const dockLeads = shown.has("home") && !!homeDockSays;
          return (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {mayCreate && createHere.length === 0 && (
                <Link className="btn btn-secondary" href="/tournaments#new-tournament">
                  <Icon name="plus" /> Create tournament
                </Link>
              )}
              {showEntry && (
                <Link className="btn btn-secondary" href="/entry">
                  <Icon name="pencil-simple" /> Enter scores
                </Link>
              )}
              {showStandings && (
                <Link className={lifecycleLeads || createHere.length > 0 || dockLeads ? "btn btn-secondary" : "btn btn-primary"} href="/leaderboard">
                  <Icon name="ranking" /> Leaderboard
                </Link>
              )}
            </div>
          );
        })()}
      </div>

      {/* WHAT NEEDS THE ORGANIZER, IN ONE PLACE, FIRST (Ajay, 2026-10-05).
          Disputes, cards and results to approve, a reported knockout result,
          and the cut once every card is in — each with the button that does
          it. Staff only: none of it is a player's to do. */}
      {isStaff && (
        <NeedsYouNow
          // On the new Home the lines are the card's own rows, under the job ("Also waiting", `HomeAlso`): this card then holds only
          // the ready cards below, until the day body takes them (piece H5).
          items={homeAlsoHere ? [] : waitingOnHer}
          shown={shown}
          previewMode={previewMode}
        >
          {/* ONE expression, so nothing to show is `null` and not `[null, null]`
              — NeedsYouNow hides itself only when its children are empty. */}
          {cutPreview?.held ? (
            <CutHeldCard feederName={cutPreview.feederName} nextName={cutPreview.nextName} owed={cutPreview.owed} says={cutPreview.held.says} at={cutPreview.held.at} filled={!shown.has("home")} />
          ) : cutPreview ? (
            <CutReadyCard
              filled={!shown.has("home")}
              owed={cutPreview.owed}
              stays={cutPreview.stays}
              ask={cutPreview.ask}
              feederId={cutPreview.feederId}
              feederName={cutPreview.feederName}
              nextName={cutPreview.nextName}
              rule={cutPreview.rule}
              through={cutPreview.through}
              missed={cutPreview.missed}
              noCard={cutPreview.noCard}
              tieRule={cutPreview.tieRule}
              ties={cutPreview.ties}
              notStarted={cutPreview.notStarted}
              shown={shown}
              previewMode={previewMode}
            />
          ) : cutNow ? (
            <CutOutOfStepCard cut={cutNow} filled={!shown.has("home")} />
          ) : readyToClose ? (
            <RoundReadyCard
              filled={!shown.has("home")}
              stageId={readyToClose.stageId}
              roundName={readyToClose.roundName}
              allInWords={readyToClose.allInWords}
              missing={readyToClose.missing}
              shown={shown}
              previewMode={previewMode}
            />
          ) : null}
        </NeedsYouNow>
      )}

      {/* WHAT'S NEXT, ACROSS THE CLUB (the secretary's home, 2026-10-24): the
          next job in every tournament this person runs at the club, in the
          order they fall due, each with the button that does it — buttons only
          for somebody who may (`canEdit`). */}
      {!asideOn && othersList}

      {/* WHAT IT COUNTS FOR (journey decision 10a): a medal in no season is missing from the table and nothing said so. */}
      {home?.mayAct && home.season && !homeCard && (
        <p className="text-muted" data-counts-for="" style={{ fontSize: 13, margin: "0 0 16px", lineHeight: 1.5, overflowWrap: "anywhere" }}>
          {home.season} <Link href="/series">Seasons &amp; honours</Link>
        </p>
      )}

      {/* It MAKES a tournament and never changes this one, so it stays usable on an archived tournament's home (`archive-read-only.ts`). */}
      {createHere.length > 0 && (
        <section aria-label="Create tournament" data-new-tournament="" style={{ marginBottom: 16 }}>
          <CreateEvent door="home" contexts={createHere} {...createFactsOf(orgFacts)} />
        </section>
      )}

      {/* THE ORGANIZER GETS THE SHEET IN ONE LINE (Ajay, 2026-10-05). Every
          group and every name was drawn above the heading — one group on the
          demo, thirty on a club medal of 120, several phone screens before
          anything an organizer acts on. Their own group still shows when they
          are playing; the whole sheet is one tap away on its own screen. A
          member keeps the full card — it is their answer to "when do I go,
          and with whom". */}
      {publishedSheet && isStaff && (
        <div className="card elev-sm" style={{ marginBottom: 16, gap: 6 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
            <span style={{ fontSize: 15, fontWeight: 600 }}>
              {publishedSheet.roundLabel} tee sheet · {plural(publishedSheet.sheet.groups.length, "group")}
              {publishedSheet.sheet.groups[0]?.time ? ` · first group ${publishedSheet.sheet.groups[0].time}` : ""}
            </span>
            <Link href="/foursomes" className="btn btn-secondary" style={{ minHeight: 44 }}>
              See the tee sheet <Icon name="arrow-right" />
            </Link>
          </div>
          {publishedSheet.mine && (
            <p style={{ fontSize: 14, margin: 0, fontWeight: 600 }}>
              {(() => {
                const g = publishedSheet!.sheet.groups.find((x) => x.name === publishedSheet!.mine)!;
                return `You're in ${g.name} — hole ${startHoleNumber(g.startHole, publishedSheet!.firstHole)}${g.half ?? ""} at ${g.time}.`;
              })()}
            </p>
          )}
        </div>
      )}

      {/* SUSPEND PLAY (Rule 5.7) is not drawn here: the console's shell draws
          it above every screen, this one included (`ConsolePlayStatus`,
          simplicity cut 2) — one mount, so the dashboard cannot show it twice. */}

      {/* PACE OF PLAY — a round played today, with timed groups on its sheet.
          The panel itself decides "today" on the committee's own clock. */}
      {isStaff && (step === "live" || step === "play-over") && (
        <PaceOfPlay rounds={await paceRoundsFor(event.id)} />
      )}

      {/* STAFF FURNITURE, AND IT WAS ON EVERY PLAYER'S DASHBOARD.
          The card is titled "Tournament status" and reports where the
          ORGANIZER is in their workflow: draft or live, whether configuration
          is locked, and the nudge when the stored status disagrees with the
          golf. `isAdmin` already gates the button, the re-open control and the
          refusal — but not the sentence, so the field read

            "The tournament is being played and the app is calling it a draft.
             Scoring works either way, so nothing is stuck — but the 33 in the
             field can already open the board and their card, on a tournament
             that still calls itself a draft."

          Which is a nudge, addressed to somebody who can act on it, describing
          the reader to themselves in the third person — thirty-three people
          told the competition they are playing in is not quite real, about an
          admin task none of them can do. Read off the demo as a player on
          2026-09-16.

          `isStaff` rather than `isAdmin`: an assistant runs the event and
          should see the state. Only an admin can change it, which is what the
          gates inside the component already say. */}
      {isStaff && told && status && closing && (
        <LifecycleBar
          // The tournament this card shows: Complete and Reopen send it, so a stale tab moves nothing else (F2).
          eventId={event.id}
          status={statusCardOf(told.facts, status)}
          next={next ? viewOf(next) : null}
          openJob={openJob}
          shown={shown}
          previewMode={previewMode}
          // Launch is pressed in the shell on every set-up screen while Home is shown, so the card draws none then (R10b).
          launchHere={!shown.has("home")}
          // Said in the Make results final box, from play over: who won a play-off for a first place somebody was level for.
          firstPlaces={closing.firstPlaces}
          // Ending early, behind the card's "More" — never a Complete beside the job (the PM, 10 Nov).
          endEarly={endEarlyOf(status, jobForEndEarly)}
          isAdmin={isAdmin}
          // The committee correction (PR 5b): which locked scopes it may open, and the one open now.
          correctableScopes={LOCK_SCOPES.filter((s) => scopeLockOf(locksFor(lockFactsOf(told.facts)), s)?.correctable)}
          correction={told.facts.correction}
          archived={!!event.archivedAt}
          // What the launch dialog says is still open — the machine's warnings.
          launchOpen={sayings?.launchOpen}
          // …and what players see the moment it is pressed: which tee sheets go out (the one publish rule).
          players={sayings?.lists.players}
          // The free plan's terms, an Organizer's: completing starts the days after which it is deleted (`closing`).
          {...(closing.terms ?? {})}
          summary={{
            name: event.name,
            dates: event.dates,
            // The header's answer, from the same two sources: the launch
            // confirmation read "Course —" under a header naming the course,
            // for any tournament that holds its course as a venue only.
            course: event.course || attachedVenues.join(" · "),
            format: event.format,
            overall: overallWords,
            players: state.confirmed.length,
            flights: flightCount,
            rounds: state.stages.length,
          }}
        />
      )}

      <AnnouncementList items={announcements} />

      {/* A SOCIETY TAKING ENTRIES FIRST (2026-10-16; the tournament director on the
          review panel). Two things it was not told: that players cannot sign up
          until the sign-up link is published; and once the first entry lands, the
          getting-started list goes, so nothing said the format was still to choose.
          One line each, only while true. Since G1 (2026-10-31) there is no "Start
          taking entries" status to key the first on: it is any tournament still
          being set up that takes entries and has not published its link. */}
      {isStaff && step === "setting-up" && event.playerCountMode !== "manual" && !event.registrationOpen && (
        <p className="text-muted" style={{ fontSize: 13, margin: "0 0 12px" }}>
          Entries are not open yet, so players can&rsquo;t sign themselves up —{" "}
          <Link href="/registration" style={{ color: "var(--color-accent-200)" }}>open them on Entries</Link>.
        </p>
      )}
      {isStaff && state.stages.length === 0 && state.confirmed.length > 0 && (
        <p className="text-muted" style={{ fontSize: 13, margin: "0 0 12px" }}>
          {state.confirmed.length} entered, no format yet —{" "}
          <Link href="/stages" style={{ color: "var(--color-accent-200)" }}>choose one on Rounds &amp; formats</Link>.
        </p>
      )}

      {/* Ahead of the shortcuts, because "what next" outranks "where to". */}
      {/* HOME SHOWN: THE STEPPER IS THE ONLY PROGRESS (R10a). The shell's stepper answers "what is still to set up", so
          this card is not drawn beside it. `OrgSetupChecklist` (the club's) and the Launch button stay. */}
      {settingUp && !shown.has("home") && checklist.some((i) => !i.done && !i.optional) && (
        <div className="card elev-sm" style={{ marginBottom: 16, gap: 10 }}>
          <div>
            <span className="card-kicker">{unstarted ? "Getting started" : "Still to set up"}</span>
            <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0", lineHeight: 1.5 }}>
              {unstarted
                ? "This tournament doesn’t have a field yet, so there’s nothing to score or rank. Work down the list and the dashboard fills in as you go."
                : "The field is in. Finish the steps still open before you publish."}
            </p>
          </div>
          <SetupChecklist items={checklist} shut={shut} />
        </div>
      )}

      {isStaff && (
        <div className="card elev-sm" style={{ marginBottom: 16 }}>
          <span className="card-kicker">Quick actions</span>
          {/* `auto-fit` rather than a fixed five, because the labels are the
              sidebar's now and some of them are three words. Five hard columns
              put "Entries" into a 64px tile on a 320px phone. The
              same fix, for the same reason, as the flights grid in
              QualificationPanel. */}
          {/* `keep-grid`, so a phone keeps the tiles side by side. Without
              it the phone rule in globals.css stacked all seven one per row —
              over a screen of shortcuts to doors the Menu already holds
              (2026-10-05). */}
          <div
            className="keep-grid"
            style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(104px, 1fr))", gap: 8, marginTop: 6 }}
          >
            {quickActions.map((a) => (
              <Link
                key={a.href}
                href={tileHref(a.href)}
                className="link-reset"
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: 6,
                  padding: "12px 6px",
                  border: "1px solid var(--color-divider)",
                  borderRadius: "var(--radius-md)",
                  fontSize: 13,
                  textAlign: "center",
                }}
              >
                <Icon name={a.icon} style={{ fontSize: 20, color: "var(--color-accent-200)" }} />
                {/* The sidebar renames three of these on a casual round; this tile
                    has to agree with it or the reader hunts for a screen that is
                    not in the list. */}
                {screenName(a.href)}
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* THE SHARE CARD (R10a): who can see the board, its links and the round codes, drawn here only while Home is shown;
          the Event card stops drawing them by the same key (`shareHere`, event/page.tsx). Under What's next and the
          shortcuts, because what is waiting outranks sharing; one folded line on a phone. */}
      {!asideOn && shareCard}

      {/* COPY LAST EVENT (the secretary's home, 2026-10-24). Below the shortcuts:
          what is waiting today outranks the next tournament. Only for somebody
          who may copy one (`canEdit`); `cloneEvent` asks again. */}
      {home?.mayAct && home.copyable.length > 0 && <CopyLastEvent copyable={home.copyable} today={home.today} filled={!shown.has("home")} />}

      {/* Every number in here is derived from the field, so with no field
          they all read zero. The checklist above says what to do instead.

          A cup has one number everybody is watching, and it is not any of
          these — the board below replaces them. */}
      {!unstarted && cupDash && showStandings ? (
        <CupScoreboard board={cupDash} />
      ) : !unstarted && (
        <>
        <div className="stat-grid" style={{ marginBottom: 16 }}>
          {/* "1 flights" was on this card for every one-flight tournament, so
              the plural is fixed here. */}
          <StatCard
            label="Players"
            value={state.confirmed.length}
            sub={`${flightCount} flight${flightCount === 1 ? "" : "s"}`}
            icon="ph ph-users-three"
          />
          {/* Every tile counts `boardProgress`, which knows both the number
              and what it is counting. */}
          {state.boardProgress.unit === "manual" ? (
            /* A ROUND THE APP DOES NOT SCORE HAS NO CARDS COMING IN. The
               format's own entry says "no engine computes this. That is the
               point" — the committee works the result out — so "Cards in 0/16
               · 0% submitted" counted a field that owes nothing, and would
               have read zero for ever. */
            <StatCard
              label="Scored by hand"
              value="—"
              sub="the committee works this round out"
              icon="ph ph-clipboard-text"
            />
          ) : !state.boardStage ? (
            /* A TOURNAMENT WITH NO ROUND HAS NOTHING TO BE A FRACTION OF.
               "Cards in 0/0 · 0% submitted" is the shape of an answer to a
               question nobody has asked yet, on the screen a club sees for its
               first ten minutes — which CLAUDE.md names as the state the demo
               fixture never covers and `verify-lifecycle` exists for.

               It says what is missing instead, in the words the setup
               checklist on this same screen already uses. */
            <StatCard
              label="Rounds"
              value="None yet"
              sub="add one to start scoring"
              icon="ph ph-stack"
            />
          ) : state.boardProgress.unit === "cards" ? (
            <StatCard
              label="Cards in"
              value={`${state.boardProgress.certified}/${state.boardProgress.total}`}
              sub={`${state.boardProgress.pct}% submitted`}
              icon="ph ph-cards"
            />
          ) : state.boardProgress.unit === "sides" ? (
            /* A TEAM DAY IS COUNTED IN SIDES. Eight sides in a four-ball file
               sixteen team cards between them, so "16 cards in" would be true
               about the rows and wrong about the round — and until this counter
               learned where a team round files its cards it said 0 of 16, with
               the round finished. */
            <StatCard
              label="Sides in"
              value={`${state.boardProgress.certified}/${state.boardProgress.total}`}
              sub={`${state.boardProgress.pct}% returned`}
              icon="ph ph-users-three"
            />
          ) : state.boardProgress.unit === "ties" ? (
            /* A KNOCKOUT KEEPS ITS RESULTS SOMEWHERE ELSE, so counting
               fixtures answers zero for one however far through it is. This
               said "Matches complete 0/0 · 0% of round robin" over a bracket
               with five ties decided and its final drawn — two inches above the
               Bracket status card, which had the same bracket right.

               THE ARITHMETIC IS NO LONGER HERE. It shipped in this screen
               first (#512) and moved into `boardProgress`, so `/reports` and
               the printed snapshot get it too — a rule living in one screen is
               a rule the next screen does not inherit. */
            <StatCard
              label="Ties decided"
              value={`${state.boardProgress.certified}/${state.boardProgress.total}`}
              sub={state.boardProgress.total > 0 ? `${state.boardProgress.pct}% of the draw` : "nothing drawn yet"}
              icon="ph ph-tree-structure"
            />
          ) : nothingDrawn ? (
            /* J06 (state machine PR 3): A ROUND ROBIN WITH NOTHING DRAWN SAYS WHY.
               It read "Matches complete 0/0 · 0% of this round" over a round
               robin with no flights — true, and no use: nothing said why
               nothing was drawn or what to press. The cause and the way
               forward, in plain words (`nothingDrawnWords`). */
            (() => {
              const nothing = nothingDrawn;
              return (
                <div className="card elev-sm nothing-drawn" style={{ gap: 4 }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <span className="card-kicker">Matches</span>
                    <Icon name="ph ph-check-circle" style={{ color: "var(--color-accent-200)", fontSize: 16 }} />
                  </div>
                  <div style={{ fontFamily: "var(--font-heading)", fontWeight: 500, fontSize: 22, lineHeight: 1.1 }}>
                    {nothing.value}
                  </div>
                  <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
                    {nothing.why}{" "}
                    <Link href={nothing.wayOut.href} style={{ color: "var(--color-accent-200)", fontWeight: 600 }}>
                      {nothing.wayOut.says}
                    </Link>
                  </p>
                </div>
              );
            })()
          ) : (
            <StatCard
              label="Matches complete"
              value={`${state.boardProgress.certified}/${state.boardProgress.total}`}
              /* NOT "of round robin". This tile shows for every round scored as
                 fixtures, and a Single Match Stage is not a round robin — the
                 phrase was true of the only shape that existed when it was
                 written. */
              sub={`${state.boardProgress.pct}% of this round`}
              icon="ph ph-check-circle"
            />
          )}
          {/* THE REVIEW QUEUE IS ON "NEEDS YOU NOW" (2026-10-05), not in a tile
              here. It was both — "1 card to approve" at the top and "Awaiting
              review 1 · 1 card to confirm" down here — and the lessons the tile
              carried (name cards and match results apart, never call a match
              result a score) live in `needsYouNow` and its tests. */}
          {/* Who's advancing is a live read on the standings, so it follows them
              — and only counts when there's a knockout to advance into; a
              round-to-round cut has no single event-level "advancing" number. */}
          {hasKnockout && !straightKnockout && showStandings && (
            <StatCard label="Advancing" value={advancingCount} sub={`of ${state.confirmed.length} players`} icon="ph ph-flag-checkered" />
          )}
        </div>

        <div className="page-split" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.5fr) minmax(0, 1fr)", gap: 16, alignItems: "start" }}>
          <div className="card elev-sm">
            {showStandings ? (
              <>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 2 }}>
                  <span className="card-title">Leaderboard</span>
                  {/* A casual round's version of this card — "Where the match
                      stands", "Holes won" — is on its own screen now, read
                      through `casual-round.ts`. */}
                  <span className="text-muted" style={{ fontSize: 13 }}>Overall · all flights</span>
                </div>
                <LeaderboardTable
                  isStroke={isStroke}
                  /* The TABLE's own unit and basis, like the rows: asking a
                     round for them headed one round's scores with another
                     round's basis. */
                  isStableford={boardIsStableford(leaders)}
                  rows={rows}
                  compact
                  /* Compact has room for ONE of the two stroke scores, and it
                     must be the one the round is decided on. Same round these
                     rows came from, like the props either side. */
                  rankedOn={leaders.strokeRankingBasis === "gross" ? "gross" : "net"}
                  /* `standingRows` is per PLAYER, and a team round's result
                     belongs to the SIDE — so this card had five column names
                     and no rows under them on a four-ball that had finished.
                     Name where the answer actually is.

                     BOTH places, since 2026-09-26. This said "they're on
                     Reports & export" only, which sent a newcomer running a
                     scramble away from the Leaderboard — the screen built
                     for it, which ranks the sides ("Scramble · 2 sides · lowest
                     net wins"). Checked on the seeded club: both screens show
                     them. */
                  emptyNote={
                    straightKnockout
                      ? `This is a knockout, so the standings are the draw — who is still in and who plays whom is on the ${screenName("/bracket")}.`
                      : waits
                      ? waits
                      : teamRound
                      ? `This round is played in sides, so the standings rank the sides — they're on the ${screenName("/leaderboard")} and in ${screenName("/reports")}.`
                      : /* A HAND-SCORED ROUND'S BOARD NEVER FILLS IN. "The
                           board fills in as scores come back" is a promise
                           about cards that this format does not have — the
                           committee works the result out and posts it. The
                           same sentence was on this card while the tile beside
                           it already said "Scored by hand". */
                        state.boardProgress.unit === "manual"
                        ? "This round is scored by hand, so there is no board — post the result as an announcement and the field sees it."
                        : "Nothing to rank here yet — the board fills in as scores come back."
                  }
                />
                <TotalNote note={await totalNoteOf(state)} />
              </>
            ) : (
              <>
                <span className="card-title">Standings</span>
                <p className="text-muted" style={{ fontSize: 13, margin: "8px 0 0" }}>
                  <Icon name="eye-slash" /> {STANDINGS_HELD}
                </p>
              </>
            )}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <div className="card elev-sm">
              <span className="card-title">Current round</span>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 2 }}>
                <div
                  style={{
                    width: 40, height: 40, borderRadius: 8,
                    background: "var(--color-accent-900)", display: "grid", placeItems: "center",
                    color: "var(--color-accent-200)",
                  }}
                >
                  <Icon name="arrows-clockwise" style={{ fontSize: 20 }} />
                </div>
                <div>
                  <div style={{ fontWeight: 500 }}>{currentRoundLabel}</div>
                  <div className="text-muted" style={{ fontSize: 13 }}>{currentRoundDesc}</div>
                </div>
              </div>
              {/* NO ROUND, NO BAR. An empty progress bar under a round named
                  "—", over the words "0/0 scorecards certified", is three
                  pieces of furniture describing a question this tournament has
                  not reached. What an organizer needs here is the next step,
                  which the setup checklist at the top of this same screen is
                  already telling them. */}
              {!state.boardStage ? (
                <p className="text-muted" style={{ fontSize: 13, margin: "10px 0 0", lineHeight: 1.6 }}>
                  Add a round and the field&rsquo;s progress shows here.
                </p>
              ) : nothingDrawn ? (
                /* J06: no bar over "0/0 matches complete" either — the same
                   reason as the Matches tile, said once more where the round is
                   named. */
                <p className="text-muted" style={{ fontSize: 13, margin: "10px 0 0", lineHeight: 1.6 }}>
                  {nothingDrawn.why}
                </p>
              ) : state.boardProgress.unit === "manual" ? (
                /* Same reason, different absence: there is no progress to draw
                   because no card is owed. Said once, here, rather than drawn
                   as an empty bar over a count of nothing. */
                <p className="text-muted" style={{ fontSize: 13, margin: "10px 0 0", lineHeight: 1.6 }}>
                  This round is scored by hand, so no cards come in — the result is whatever the
                  committee records.
                </p>
              ) : (
                <>
              {/* The bar and the caption are one fact, and `boardProgress`
                  already holds it — counted for the round this card NAMES,
                  which is the whole of what went wrong here. */}
              <div style={{ marginTop: 12, height: 8, borderRadius: 6, background: "var(--color-neutral-800)", overflow: "hidden" }}>
                <div style={{ height: "100%", background: "var(--color-accent)", width: `${state.boardProgress.pct}%` }} />
              </div>
              {/* CERTIFIED, AND THE ONES STILL OUT THERE.
                  This read `done` — which was `hasAnyHole`, "somebody typed a
                  digit" — under the words "scorecards in", so a round where
                  every player had written one hole down said 33/33 in. It now
                  counts cards RETURNED, in the sense Rule 3.3b and
                  `Scorecard.status` both mean by it.
                  The second line is the number that count no longer carries.
                  An organizer wants both: how many are in, and how many are
                  still on the course. Shown only while they differ, because
                  "21 still out" under "33 of 33 certified" is noise. */}
              <div className="text-muted" style={{ fontSize: 13, marginTop: 6 }}>
                {state.boardProgress.certified}/{state.boardProgress.total}{" "}
                {state.boardProgress.unit === "cards"
                  ? "scorecards certified"
                  : state.boardProgress.unit === "sides"
                    ? /* NOT "certified": a side's card has no marker's signature to
                         read, so the word would describe a step this round does not
                         have. "In" is the whole of what is known about it. */
                      "sides in"
                    : "matches complete"}
              </div>
              {/* Out on the course EXCLUDES a dispute: a player disputing a
                  finished card is not playing, and counting them as if they
                  were hid the one card the committee has to act on. */}
              {/* FINISHED IS NOT ON THE COURSE. A card with every hole on it and
                  no signature is waiting on a certification, not on golf — see
                  `unreturned`. Said separately, with where it is dealt with. */}
              {state.boardProgress.started - state.boardProgress.certified - state.boardProgress.disputed - (state.boardProgress.unreturned ?? 0) > 0 && (
                <div className="text-muted" style={{ fontSize: 13, marginTop: 2 }}>
                  {state.boardProgress.started - state.boardProgress.certified - state.boardProgress.disputed - (state.boardProgress.unreturned ?? 0)}{" "}
                  {state.boardProgress.unit === "matches" ? "still being played" : "still out on the course"}
                </div>
              )}
              {(state.boardProgress.unreturned ?? 0) > 0 && (
                <div className="text-muted" style={{ fontSize: 13, marginTop: 2 }}>
                  {state.boardProgress.unreturned} finished, not yet certified
                  {isStaff && (
                    <>
                      {" · "}
                      <Link href="/entry" style={{ color: "var(--color-accent-200)" }}>accept on {screenName("/entry")}</Link>
                    </>
                  )}
                </div>
              )}
              {state.boardProgress.disputed > 0 && (
                <div style={{ fontSize: 13, marginTop: 2, color: "var(--color-danger)" }}>
                  {state.boardProgress.disputed} disputed
                </div>
              )}
                </>
              )}
            </div>

            {showBracketTile && (
            <div className="card elev-sm">
              <div className="card-head">
                <span className="card-title">Bracket status</span>
                <span className="tag tag-neutral">{bracketTileBadge}</span>
              </div>
              <div className="text-muted" style={{ fontSize: 13, marginTop: -2 }}>
                {/* Off the qualifier's CARDS when it was a medal (2026-10-10):
                    "group standings" described a draw that no group decided. */}
                {brackets.draws
                  ? brackets.draws.length === 1
                    ? "One bracket, seeded in order"
                    : `${brackets.draws.length} flights, each its own knockout`
                  : knockoutInFlights
                    ? "The field is not divided into flights yet"
                    : straightKnockout
                  ? "The whole field, seeded in order"
                  : state.qualifiesOnCards
                    ? "Seeded from the qualifying round"
                    : "Seeded from live group standings"}
              </div>
              {/* Arranged in flights and not yet divided, there is no draw to list: the sentence above
                  says so, and a row reading "Main draw · 1 match" under it would be a draw nobody made. */}
              {!(knockoutInFlights && !brackets.draws) && (
              <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 13 }}>
                  <span><Icon name="trophy" style={{ color: "var(--color-accent-200)", marginRight: 6 }} />{brackets.draws?.[0]?.label ?? bracketMainLabel}</span>
                  {/* `plural`, because this card printed "1 matches" on the
                      demo tournament's consolation bracket — read off the
                      rendered screen on 2026-09-14. The stat card at the top
                      of this same page had "1 flights" fixed for exactly this
                      reason; the helper exists so the next one does not have
                      to be spotted by eye. */}
                  <span className="text-muted">{brackets.winners.champion?.name ?? matchesIn(brackets.winners)}</span>
                </div>
                {/* Every flight after the first where the knockout is divided into flights; otherwise
                    the one second draw the arrangement has, if it has one. */}
                {(brackets.draws
                  ? brackets.draws.slice(1)
                  : bracketSecondLabel !== ""
                    ? [{ label: bracketSecondLabel, view: brackets.consolation }]
                    : []
                ).map((d) => (
                  <div key={d.label} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 13 }}>
                    <span><Icon name="medal" style={{ color: "var(--color-accent-200)", marginRight: 6 }} />{d.label}</span>
                    <span className="text-muted">{d.view.champion?.name ?? matchesIn(d.view)}</span>
                  </div>
                ))}
              </div>
              )}
              <Link className="btn btn-ghost" href="/bracket" style={{ alignSelf: "flex-start", marginTop: 6 }}>
                Open the {bracketScreenName(!isStaff).toLowerCase()} <Icon name="arrow-right" />
              </Link>
            </div>
            )}

            {/* Only when the field qualifies into a knockout: this card reads
                event-level qualifyPerGroup/advancing, which mean nothing when a
                tournament cuts round to round instead. The cutoff line is also a
                live read on the standings — in a blind event it would give away
                exactly what the leaderboard hides, hence the showStandings gate. */}
            {hasKnockout && !straightKnockout && showStandings && (
              <FactCard
                title="Qualification cutoff"
                /*
                  THE RULE THIS TOURNAMENT ACTUALLY USES. This printed
                  "Top {qualifyPerGroup}/flight" whatever `qualifyMode` said, so
                  an event qualifying OVERALL was badged with a per-flight rule
                  it does not apply — and the count beside it contradicted the
                  badge in the same card. On the Demo Cup, which takes the top
                  four overall across eight flights: "Top 2/flight" over "4 of
                  33 advancing".

                  The same sentence `/bracket` has always built from the same
                  two fields; it is only this card that had one hard-coded.
                */
                badge={
                  event.qualifyMode === "overall"
                    ? `Top ${event.qualifyOverall} overall`
                    : `Top ${event.qualifyPerGroup}/flight`
                }
                figure={
                  <>
                    {advancingCount}{" "}
                    <span className="text-muted" style={{ fontSize: 14 }}>
                      of {state.confirmed.length} advancing
                    </span>
                  </>
                }
                /* THE CLAUSE IS A PROMISE, SO IT IS ONLY MADE WHILE IT IS TRUE.
                   "updates live with scores" was printed whatever the state,
                   and on a knockout at the semi-finals that cutoff cannot move
                   however many scores come in — a statement about FUTURE
                   behaviour, and a false one. The figure itself is true in
                   every state and stays. `qualifyingSettled` is decided in
                   `loadEventState` so this and the Qualification watch cannot
                   disagree about whether the race is live. */
                note={`Cutoff line ≈ ${qualifyingCutoffText(state.qualifyingCutoff, pts)}${
                  state.qualifyingSettled ? "" : " · updates live with scores"
                }`}
              />
            )}

            {/* No knockout, but the current round cuts into the next: show that
                round's own cut instead of the generic qualification card. This
                is a configured "top N advance", not a standings read, so it
                needs no showStandings gate — it reveals nothing about who leads. */}
            {!hasKnockout && roundCut && (
              <FactCard
                title="Round cut"
                badge={`Round ${roundCut.fromRound} → ${roundCut.toRound}`}
                // `roundCut.advance` is stored lower-case ("top 8 advance"), so
                // the capital comes from CSS rather than from the data.
                figure={<span style={{ textTransform: "capitalize" }}>{roundCut.advance}</span>}
                note={roundCut.note}
              />
            )}
          </div>
        </div>
        </>
      )}

      {/* Flight standings are standings — same rule as the leaderboard card.
          Not rendered at all rather than hidden with CSS: display:none still
          ships every name and score in the HTML for anyone reading source.

          And never for a match: its one flight holds both players, so this
          card is the leaderboard directly above it printed a second time
          under a heading about flights.

          Nor for a round played in SIDES. The rows are per PLAYER, and a team
          round's result belongs to the side — the standings card above says so
          in words. This one printed all eight players of a finished scramble
          with "—" against every name, which reads as a round nobody has
          scored. Found 2026-09-26 running a scramble from scratch. */}
      {/* AND ONLY WHERE THERE IS A STANDING TO SHOW (2026-09-26). The card
          rendered its heading over nothing on a tournament with no flights and
          on a round scored by hand, and promised "Advancing rows highlighted"
          on tournaments where nobody advances — the seeded medal, the nine-hole
          Stableford and a finished championship among them. The caption is now
          there only when a row is lit, and a shared flight place reads "T2",
          as it does on every board since #621. */}
      {showStandings && !unstarted && !teamRound && flightColumns.some((gs) => gs.ranked.length > 0) && (
      <div className="card elev-sm" style={{ marginTop: 16 }}>
        <div className="card-head">
          <span className="card-title">Flight standings</span>
          {flightColumns.some((gs) => gs.ranked.some((r) => advancingIds.has(r.player.id))) && (
            <span className="text-muted" style={{ fontSize: 13 }}>Advancing rows highlighted</span>
          )}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 14, marginTop: 6 }}>
          {flightColumns.map((gs, gi) => {
            const shared = sharedRanks(gs.ranked);
            return (
            <div key={gs.group.id}>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>{flightLabel(gs.group.name, gi)}</div>
              {gs.ranked.map((r) => {
                /* Labelled across every flight, not within one — the flights
                   are four columns of one card, so a "Dave S." repeated in the
                   next column reads exactly as badly as one repeated here, and
                   advancing rows are highlighted. See standingLabels. */
                const advancing = advancingIds.has(r.player.id);
                return (
                  <div
                    key={r.player.id}
                    className="mini-row"
                    style={{
                      background: advancing ? "var(--color-accent-900)" : "transparent",
                      borderRadius: 4,
                      padding: advancing ? "3px 6px" : "3px 0",
                    }}
                  >
                    {/* NO POSITION WHERE NONE WAS EARNED. `rank` is 0 for a
                        player who holds no position — nobody has returned a
                        card, or theirs stopped short — and 0 is not a
                        finishing place. The board directly above this has
                        always printed "—" for exactly that; this card printed
                        a zero against every name before a ball was struck. */}
                    <span style={{ minWidth: 14, color: "var(--color-neutral-500)" }}>
                      {r.rank > 0 && holdsPosition(r) ? placeText(r, shared) : "—"}
                    </span>
                    <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {standingLabels.get(r.player.id) ?? shortName(r.player.name)}
                    </span>
                    <span style={{ fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{r.figure}</span>
                  </div>
                );
              })}
            </div>
            );
          })}
        </div>
      </div>
      )}
    </>
  );
}
