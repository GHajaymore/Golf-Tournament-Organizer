import "server-only";
import { playedOnBy } from "./courses";
import { unstable_cache } from "next/cache";
import { prisma } from "../db";
import { organizationAllows } from "./entitlements";
import { COURSE_REF, soleVenueCourse } from "./course-resolution";
import { roundNameFor, roundKicker } from "../domain/round-label";
import type { EventPhase } from "../domain/event-next";
import { eventNextFor } from "./event-next";
import { todayForEvent } from "./club-clock";
import { boardPhaseOf } from "../domain/board-word";
import { boardIsStableford, boardKindOf, boardWaitsFor, decidedBy, loadEventState, ownResultHeading, overallIsMatchPoints, shownRoundOf, standingRows, cutLineNote, settingsOf, titleMatch, withBoardRound } from "./tournament";
import { OVERALL_VIEW } from "../domain/overall-rounds";
import { cupRounds, leaderboardRounds } from "../domain/leaderboard-rounds";
import { boardFactsOf, type BoardViewFacts } from "../domain/default-board-is";
import { teamMatchBoard } from "./teams";
import { isKnockoutRound } from "../stage-types";
import { drawnDraws } from "../domain/my-tie";
import { seededDraws } from "../domain/draw-seeding";
import type { FlightDrawn } from "../domain/flight-of-one";
import { parsePlayBy, roundPlayBy, toPlay, latestResults, resultLine, type PlayBy } from "../domain/knockout-play-by";
import { marginWords } from "../domain/my-tie";
import { stillInTheDraw, TITLE_VACANT_WORDS } from "../domain/bracket";
import { formattingForEvent } from "./organization";
import { bracketResults } from "./bracket-results";
import type { BracketView } from "../domain/bracket";
import { isLeaguePointsSystem, type LeaguePointsSystem } from "../domain/league-meeting";
import { resolveAttendance, tracksPerRound, type AttendanceMode } from "../domain/attendance";
import type { StandingRow } from "@/components/LeaderboardTable";
import { teamStandings } from "./teams";
import { weekBasis, type WeekBasis } from "../domain/week-basis";
import { skinsBoard, nassauBoard, modifiedStablefordOn, type ModStablefordRow } from "./points-standings";
import { brandForEvent, themeForEvent } from "./organization";
import { themeCss, playerColorScheme } from "../themes";
import { holesPlayed } from "../domain/handicap";
import { storedMatchIsOver } from "../domain/match";
import { totalNoteOf } from "./side-finish";
import { eventPairTotals, type EventPairTotals } from "./pair-totals";

/**
 * Everything the public board shows, computed once and shared by the crowd.
 *
 * The board is the only page in this app a crowd looks at simultaneously — a
 * club's players, their families, and whoever has the link — and since it
 * started refreshing itself every thirty seconds, each of those people is a
 * standing request every thirty seconds for five hours.
 *
 * Measured before this existed: **20.7 database queries per request**, every
 * one of them computing an answer identical to the one already computed for
 * the viewer beside them. Three hundred spectators polling one event is over
 * two hundred queries a second, all to produce the same table.
 *
 * That is the textbook case for a cache and not for a bigger database: demand
 * is high, the underlying data is not. A fourball completes a hole about every
 * twelve minutes. Nothing here needs to be recomputed per viewer.
 *
 * WHAT IS DELIBERATELY NOT CACHED is the token. The share token is a
 * CREDENTIAL, and whether this tournament is published is a permission — so
 * the page checks both on every request, uncached, and only then asks for the
 * board. A club that unpublishes its leaderboard is not asking to be
 * unpublished within a minute; it is asking now. One query is the right price
 * for that, and it is the query this file must never absorb.
 */

/** The tag every writer touches to say the standings moved. */
export function boardTag(eventId: string): string {
  return `board:${eventId}`;
}

export interface LiveBoardView {
  name: string;
  dates: string;
  venue: string;
  /** The team format, for the team board heading. */
  teamFormat: string;
  rows: ReturnType<typeof standingRows>;
  teamRows: Awaited<ReturnType<typeof teamStandings>>;
  /** The pairs' total over every team round, when there is one — see `eventPairTotals`. */
  pairTotals: EventPairTotals | null;
  /** Sides ranked on their MATCHES, for a head-to-head team round. Empty
   *  otherwise — the board branches on `kind`, not on this being non-empty. */
  teamMatchRows: Awaited<ReturnType<typeof teamMatchBoard>>;
  /** How match points are counted here: the club's, or the standard. */
  pointsSystem: LeaguePointsSystem;
  skins: Awaited<ReturnType<typeof skinsBoard>> | null;
  nassau: Awaited<ReturnType<typeof nassauBoard>> | null;
  modStableford: ModStablefordRow[] | null;
  skinsNet: boolean;
  kind: string;
  teamRound: boolean;
  isStroke: boolean;
  isStableford: boolean;
  /** What a TEAM round here is decided on — see `week-basis.ts`. `isStableford`
   *  above answers a narrower question and a gross team round needs the third
   *  value, not the absence of the first. */
  teamBasis: WeekBasis;
  holeCount: number;
  /** What stands in place of the table where its scores cannot be worked out (`boardWaitsFor`), or "" where the table is drawn. */
  waits: string;
  /** One sentence explaining where the cut line falls, or "" for none. */
  cutNote: string;
  /** Which rounds the total is over and which have a result of their own, or "" where every round is scored one way. */
  totalNote: string;
  /** Nobody has a place in the tournament (`decidedBy`): its rounds make no total and each has its own result, or `awaitsFinal`. */
  noResult: boolean;
  /** …because its final has not been won yet (`titleMatch`). The table is the one the final is played from, and nobody is first on it. */
  awaitsFinal: boolean;
  /**
   * What the score column MEASURES: "strokes", "Stableford points", "match
   * points".
   *
   * The player's own Board tab has said so all along and the public link did
   * not, which is backwards — a spectator following a share link is the reader
   * least able to infer from the shape of the digits whether 10.5 is a score,
   * a points total or a handicap. Same component, same prop, passed on one of
   * its two call sites.
   */
  unit: string;
  manualFormat: boolean;
  /**
   * The knockout draw, where the tournament has one and somebody is in it —
   * the same list and names `/me/board` shows. Empty otherwise. The club's
   * share link is the page a knockout's members and families actually follow,
   * and it printed the qualifying table and nothing about who was still in.
   */
  draws: { label: string; view: BracketView; seeded: boolean; flight?: FlightDrawn; playBy: Record<number, PlayBy> }[];
  bracketResults: Record<string, string>;
  /**
   * What the public board opens on for a knockout (the panel, 2026-10-23):
   * the latest results, how many are still in, what is still to play with its
   * play-by dates, and the champion of each draw once there is one. Null with
   * no draw.
   */
  knockoutNews: {
    latest: Array<{ key: string; line: string }>;
    stillIn: number;
    toPlay: Array<{ round: string; playBy: PlayBy | null; ties: Array<{ key: string; pair: string }> }>;
    waiting: number;
    champions: Array<{ draw: string; name: string }>;
  } | null;
  /** The knockout IS the first round: the draw replaces the table. */
  straightKnockout: boolean;
  allIn: boolean;
  /**
   * The result is OFFICIAL: the committee has closed the round on screen, or
   * completed the tournament (2026-10-08).
   *
   * Under the Rules a stroke-play result becomes official when the committee
   * closes the competition — cards are returned, checked and accepted first.
   * `allIn` (every card complete) printed "Final · these scores no longer
   * change" while Today, for the same round, said the tournament had not been
   * closed yet: one fact, two answers. So there are three states now — Live,
   * All in (unofficial until the committee closes the round), Final — and
   * only this one says Final.
   */
  official: boolean;
  /**
   * THE EVENT'S ONE PHASE (`eventNext(...).phase`), which the board's word is chosen from (`boardWordOf`, GPL ruling 11 Dec 2026): "Live"
   * only on a day of play. Null for a casual round, which has no event answer. Cached with the board, whose key holds the club's day, so an entry
   * is never read on another day.
   */
  phase: EventPhase | null;
  /**
   * The round on screen is the knockout (2026-10-08). Its results are the
   * draw, and there is no round to close: a decided final is official when the
   * committee completes the TOURNAMENT, so the board says that instead.
   */
  knockoutRound: boolean;
  roundLabel: string;
  /**
   * The rounds a viewer may switch the board to, and the one on screen — the
   * console leaderboard's picker (Ajay, 2026-09-26), on the public board too
   * (2026-09-27). Empty when choosing would not change the board.
   */
  rounds: { stageId: string; label: string }[];
  shownStageId: string;
  /** "Round 4, Medal (net). Own result, not in the total." over a round that stands alone; "" over every other board. */
  ownResult: string;
  /** What `defaultBoardIs` asks of this board, for the page to ask it with: `cupReady` is the page's to say, as it reads the cup. */
  boardFacts: BoardViewFacts;
  /** The picker's choices where the cup answers: the cup and each round beside it (`cupRounds`). */
  cupRounds: { stageId: string; label: string }[];
  brand: Awaited<ReturnType<typeof brandForEvent>>;
  themeStyleSheet: string;
  colorScheme: string;
}

/**
 * Whether a fixture on this round is OVER — decided, not merely begun.
 *
 * `matchSettled` used to be what `allIn` asked, and it is satisfied by a match
 * with ONE HOLE on it. So the chip on `/live` read "Final" while every pairing
 * was still on the 2nd tee, to a club's spectators — the widest audience
 * anything in this app has. The card branch beside it demands `thru >=
 * holeCount` from every player who is in, so the two halves of one question
 * were held to completely different standards.
 *
 * `matchIsOver` is the strict reading and the distinction is already written
 * down on both functions. Its own doc block records the PREVIOUS instance of
 * this exact confusion, in `roundMoneyFor`, which is why the wording there is
 * so emphatic. A closeout counts, so 5&4 is over with four holes unplayed, and
 * the empty card — `resolveMatch([])` is complete, because nothing is left to
 * play — is guarded explicitly, which is what stops a drawn round nobody has
 * touched announcing Final before the first tee shot.
 *
 * `matchSettled` stays right where it is used for PROGRESS: "which round is
 * the tournament on" wants the loose reading, and this is a claim about a
 * result.
 */
const roundMatchIsOver = (m: { holes: string; forfeitedBy?: string | null; startHole: number }) => storedMatchIsOver(m, m.startHole);

/**
 * Mark the rows a weekly league says are not playing this round.
 *
 * Returns the rows UNCHANGED for every tournament, which is what keeps this
 * invisible to the ninety per cent of events that have no weekly question:
 * `tracksPerRound` is false, no query runs, and `absent` stays undefined on
 * every row so that any reader which does not know about it is right.
 *
 * Resolved through `resolveAttendance` rather than read off the stored rows,
 * because "out" is mostly the ABSENCE of a row — under opt-in and captains a
 * player is out by saying nothing — and a reader that only knew about explicit
 * rows would mark nobody in exactly the leagues where this matters most.
 */
async function withAttendance(
  eventId: string,
  state: {
    event: { attendanceMode?: string };
    confirmed: { id: string }[];
    roundThru: (playerId: string, stageId: string) => number;
  },
  stageId: string,
  rows: StandingRow[],
): Promise<StandingRow[]> {
  const mode = settingsOf(state.event as Parameters<typeof settingsOf>[0]).attendanceMode as AttendanceMode;
  if (!tracksPerRound(mode) || !stageId) return rows;

  const explicit = await prisma.roundAttendance.findMany({ where: { eventId, stageId } });
  const resolved = resolveAttendance(
    mode,
    state.confirmed.map((p) => p.id),
    explicit.map((e) => ({ playerId: e.playerId, status: e.status, decidedBy: e.decidedBy })),
  );
  const out = new Set(resolved.rows.filter((r) => r.status === "out").map((r) => r.playerId));
  /**
   * A CARD IS PROOF OF PLAYING (2026-10-08). Under captains and opt-in a
   * player nobody answered for resolves OUT, and a captain's list is often
   * sent late or not at all — so walked as grid cell L3, a captains league
   * whose three players had all returned week 2's cards read "not playing
   * this week" on every row of this board and stayed LIVE, while Reports and
   * the dashboard said all in. The rule `standingRows` uses: absent only with
   * nothing on this round's card.
   */
  return rows.map((r) => ({ ...r, absent: out.has(r.id) && state.roundThru(r.id, stageId) === 0 }));
}

async function gather(eventId: string, roundId: string): Promise<LiveBoardView | null> {
  const event = await prisma.event.findUnique({ where: { id: eventId }, include: COURSE_REF });
  if (!event) return null;

  /**
   * THE TIER, BEFORE ANY OF IT IS BUILT.
   *
   * `docs/pricing-proposal.md` puts the public link on the paid tiers and the
   * code gave it to everybody, with nowhere to even express the rule. On for
   * every plan today — the ladder is undecided — so this changes nothing now
   * and makes the change a boolean later.
   *
   * NULL, which this page already means something by: `/live/[token]` answers
   * 404 identically for a wrong token and for a board the organizer has
   * unpublished, so that switching a link off never confirms the tournament
   * exists. A tier that does not include the public board lands in exactly
   * that answer, and says nothing to a stranger about why.
   *
   * INSIDE the cached gather, deliberately. It costs one query rather than one
   * per spectator — the whole point of the cache, measured at 20.7 queries per
   * request before it existed — and the cost is that a plan change takes up to
   * sixty seconds to reach the board, which is the same window every score on
   * it already has.
   */
  if (!(await organizationAllows(event.organizationId, "publicBoard"))) return null;

  const loaded = await loadEventState(eventId);
  if (!loaded) return null;
  /**
   * THE ROUND A VIEWER PICKED, or the board's own — the same `withBoardRound`
   * the console leaderboard uses, so both boards show a round the same way. A
   * finished festival whose last round was hand-scored showed its members
   * nothing here, with ten scored rounds behind it (Ajay, 2026-09-27).
   */
  const state = withBoardRound(loaded, roundId || undefined);
  const rounds = leaderboardRounds(loaded.stages, loaded.overallRounds, overallIsMatchPoints(loaded));

  const activeStage = state.boardStage;
  /**
   * WHERE THE ROUND ON THIS BOARD IS ACTUALLY PLAYED.
   *
   * The line under the heading is `roundLabel · dates · venue`, so the venue
   * reads as a fact about the ROUND named beside it — and it was the event's
   * own course every time. Read off the seeded club on 2026-09-20:
   *
   *   Evening nine at Ardmore · 2026-09-17 · Braid Hollow — Championship Course
   *
   * Ardmore in the round's name and Braid Hollow as the venue, in one line, on
   * the board a club puts on a screen in the clubhouse. The same defect the
   * "Rounds & formats" screen had (#507) on the one surface where a stranger
   * cannot ask anybody.
   *
   * Only asked when the round names a course of its own, so a one-venue
   * tournament costs nothing and reads exactly as before. Scoped to courses
   * attached to THIS event, the same guard the scoring paths use: a `courseId`
   * is an id, and an id from somewhere else must not resolve.
   */
  const roundVenue = activeStage?.courseId
    ? await prisma.course.findFirst({
        where: { id: activeStage.courseId, ...playedOnBy(eventId) },
        select: { name: true, city: true },
      })
    : null;
  /**
   * THE ROUND, not only the format — the same reading the console board makes.
   * A team format on a Round Robin was landing on the team STROKE board here
   * too, so the share link a club sends its members threw away every match
   * result in the round. Every board asks `boardKindOf` now, so they cannot
   * answer this differently again, and the unit is the TABLE's: a points season
   * on its medal night is still a table of points.
   */
  const kind = boardKindOf(state);
  const teamRound = kind === "team" && !!activeStage;
  // Asked once: where it speaks, no table is read, so none can reach the page, the picture or the report.
  const waits = boardWaitsFor(state) ?? "";
  const holeCount = holesPlayed(activeStage?.holes);
  /**
   * THE CARD THIS ROUND IS PLAYED ON — the round's own course, then the
   * event's, narrowed to the nine actually played and re-ranked.
   *
   * It resolved the EVENT's course and narrowed that, which is the venue line
   * above answered a second time and answered differently: the board named
   * Ardmore in its heading and scored Ardmore's nine against Braid Hollow's
   * front nine. Par 32 against par 36, so every side on the public board read
   * four better than it was, in the right order — see CLAUDE.md on an error
   * that shifts every row by the same amount.
   *
   * `strokeCourseFor` is the resolver the individual stroke board on this same
   * screen has always used, which is why the two halves of one board disagreed.
   */
  const liveCourse = state.strokeCourseFor(activeStage?.id ?? "");

  const teamRows = teamRound && !waits
    ? await teamStandings(
        eventId,
        activeStage!.id,
        activeStage!.format,
        liveCourse.pars,
        liveCourse.holeDifficulty,
        activeStage!.scoringBasis,
        activeStage!.handicapAllowance,
        activeStage!.allowanceWeights,
        activeStage!.countBest,
      )
    : [];

  /** A round robin of team matches, ranked on the matches. */
  const teamMatchRows =
    kind === "team-match" && activeStage
      ? await teamMatchBoard(
          eventId,
          activeStage.id,
          activeStage.format,
          activeStage.handicapAllowance,
          holeCount,
          activeStage.allowanceWeights,
        )
      : [];

  // The club's answer where they have given one, the standard otherwise.
  const pointsSystem: LeaguePointsSystem = isLeaguePointsSystem(state.event.leaguePoints)
    ? state.event.leaguePoints
    : "match";

  const skinsNet = activeStage ? activeStage.scoringBasis !== "gross" : true;
  const skins =
    kind === "skins" && activeStage && !waits
      ? await skinsBoard(eventId, activeStage.id, holeCount, skinsNet, liveCourse.holeDifficulty)
      : null;
  const nassau = kind === "nassau" && activeStage ? await nassauBoard(eventId, activeStage.id) : null;
  const modStableford = kind === "modified-stableford" && !waits ? await modifiedStablefordOn(state) : null;

  /**
   * The board's rows, marked with who a weekly league says is not coming.
   *
   * `standingRows` is pure over `EventState` and stays that way — attendance
   * is a query, and pushing it in there would put a database read behind every
   * caller of a function the exporter, the dashboard and the reports all use.
   * Decorated here instead, on the one surface that needs it.
   *
   * The rows themselves are NOT filtered. "The leaderboard shows the whole
   * field, not just who has scored" is a rule with a test of its own, and a
   * member who opted out of Tuesday is still in the league — dropping their
   * row would be the board disagreeing with the season table beside it.
   */
  const rows = await withAttendance(eventId, state, activeStage?.id ?? "", standingRows(state));
  const brand = await brandForEvent(eventId);
  const theme = await themeForEvent(eventId);

  /**
   * How far the field has actually got — two readings, because the question
   * differs by round type. A round of returned cards is in when the cards are
   * in; a round of MATCHES is over when its matches are settled, and a match
   * won 5&4 returns fourteen holes and is finished. Counting holes there would
   * leave the board reading "Live" for a round that ended hours ago.
   */
  const roundMatches = activeStage ? state.matches.filter((m) => m.stageId === activeStage.id) : [];

  /**
   * AND THE COMMITTEE'S OWN WORD, which outranks both readings.
   *
   * A club that marks a tournament Completed has said the result is final —
   * the console shows "Completed", locks the configuration, and starts the
   * retention clock on it. The public board went on saying LIVE, because it
   * only ever asked whether every card was in, and a card can legitimately
   * stop short: a withdrawal, a match won 5&4, somebody who walked in at the
   * turn.
   *
   * So the one screen the club actually SENDS to members contradicted the
   * committee that sent it. Two readers of one fact, and the authoritative one
   * was not being asked.
   */
  const declaredFinal = event.status === "completed";
  /**
   * AND NOBODY IS STILL TO TEE OFF.
   *
   * The card reading was `started.every(...)` — every player who has BEGUN has
   * finished — and that is true of a morning tee time at one o'clock while the
   * afternoon groups are in the car park. Measured on 2026-09-10 on a charity
   * day: four complete cards, two players with none, and the board carrying a
   * grey FINAL chip directly above two rows it had itself rendered as "not
   * started". The screen contradicted itself, to the audience least able to
   * know otherwise.
   *
   * `thru === 0` is NOT the "short card" the paragraph above is about. A
   * withdrawal at the turn, a match won 5&4, somebody who walked in — those
   * return SOME holes, and they are why the rule cannot ask for a full card
   * from everybody. A player with nothing at all has either not begun or is
   * not coming, and the board cannot tell which. "Live" is the honest reading
   * of a board that has no result for somebody, and it is the safe one: a
   * finished day still labelled Live is stale, while a live day labelled Final
   * announces a winner over players who are on the 4th.
   *
   * The committee's word still outranks it, which is what resolves a no-show:
   * marking the tournament Completed is the act that says the result stands,
   * and it already locks configuration and starts the retention clock.
   */
  /**
   * AND SOMEBODY WHO IS NOT COMING IS NOT SOMEBODY STILL TO TEE OFF.
   *
   * The rule above is right and, on a weekly league, unsatisfiable. It asks
   * that every confirmed player has begun; six members who opted out of
   * Tuesday never will, so a league night's public board read LIVE for the
   * rest of the season. The committee's word could not resolve it either — a
   * league is not marked Completed until the season ends, months later.
   *
   * What changed is not the rule, it is what the app knows. "A player with
   * nothing at all has either not begun or is not coming, and the board cannot
   * tell which" was true when it was written and is not any more: a league
   * records the answer, and `absent` carries it onto the row.
   *
   * So the field this asks about is the players who are IN. Everything the
   * paragraph above protects still holds — a short card still counts, a player
   * who is in and has nothing still holds the board Live, and a tournament
   * (where `absent` is undefined on every row) is judged exactly as before.
   */
  /**
   * AND THE ROUND ON SCREEN, NOT THE WHOLE TOURNAMENT (2026-10-08).
   *
   * A row's `thru` is the aggregate — 27 for a player nine holes into round
   * 2 — so `thru >= holeCount` was true of everybody once they had played ONE
   * round, and a 36-hole championship read "Final · these scores no longer
   * change" over a player on the 10th. Asked of this round's card instead; on
   * a one-round event the two are the same number. And a player an applied
   * cut left out owes this round nothing, so they are not waited for.
   */
  const thruHere = (r: StandingRow): number => (activeStage ? state.roundThru(r.id, activeStage.id) : r.thru);
  // Nor on a player who withdrew: their card is as far as it will ever get.
  const expected = rows.filter((r) => !r.absent && !r.missedCut && !r.withdrew && !r.disqualified);
  const expectedStarted = expected.filter((r) => thruHere(r) > 0);
  /**
   * A ROUND COUNTED IN SIDES OR TIES IS ASKED IN SIDES OR TIES (2026-10-08).
   *
   * The card reading below asks each PLAYER's row how far it got, and a side
   * round files its cards on the side (`TeamScorecard`) and a knockout its
   * results on the draw — so every player row read thru 0 for ever and a
   * finished best-ball read "LIVE · updated just now" over a dashboard saying
   * "Sides in 2/2 · 100% returned". `boardProgress` already counts the round
   * in its own unit for every other screen; this asks it the same question.
   */
  const progress = state.boardProgress;
  const unitDone =
    progress.unit === "sides" || progress.unit === "ties"
      ? progress.total > 0 && progress.certified >= progress.total
      : null;
  const allIn =
    declaredFinal ||
    (unitDone !== null
      ? unitDone
      : roundMatches.length > 0
        ? roundMatches.every(roundMatchIsOver)
        : expected.length > 0 &&
          expectedStarted.length === expected.length &&
          expectedStarted.every((r) => thruHere(r) >= holeCount));

  const knockoutAt = state.stages.findIndex((s) => isKnockoutRound(s.type));
  const playByDates = parsePlayBy(knockoutAt >= 0 ? state.stages[knockoutAt].knockoutPlayBy : "");
  const { locale } = knockoutAt >= 0 ? await formattingForEvent(event.id) : { locale: "" };
  const draws = (knockoutAt >= 0 ? seededDraws(state, drawnDraws(state.brackets)) : []).map((d) => ({
    ...d,
    playBy: roundPlayBy(d.view, playByDates, state.today, locale),
  }));
  const knockoutMargins = draws.length > 0 ? await bracketResults(event.id) : {};
  /*
   * WHAT THE PUBLIC BOARD OPENS ON for a knockout (the panel, 2026-10-23): the
   * latest results, then what is still to play and how many are still in —
   * then the drawing. Worked out here, with the draw, so it is cached with it.
   */
  const ready = toPlay(draws, playByDates, state.today, locale);
  const knockoutNews =
    draws.length > 0
      ? {
          latest: latestResults(draws).map(({ draw, round, match }) => ({
            key: match.key,
            line: `${resultLine(draws.length > 1 ? `${draw} · ${round}` : round, match)}${marginWords(knockoutMargins[match.key])}`,
          })),
          stillIn: stillInTheDraw(...draws.map((d) => d.view)).stillIn,
          toPlay: ready.rounds.map((g) => ({
            round: draws.length > 1 ? `${g.draw} · ${g.round}` : g.round,
            playBy: g.playBy,
            ties: g.ties.map((m) => ({ key: m.key, pair: `${m.a.name} v ${m.b.name}` })),
          })),
          waiting: ready.waiting,
          champions: draws
            .filter((d) => d.view.champion?.playerId || d.view.titleVacant)
            .map((d) => ({ draw: d.label, name: d.view.champion?.name ?? TITLE_VACANT_WORDS })),
        }
      : null;

  return {
    name: event.name,
    dates: event.dates,
    teamFormat: activeStage?.format ?? "",
    venue: roundVenue
      ? [roundVenue.name, roundVenue.city].filter(Boolean).join(", ")
      : event.course
        ? [event.course, event.city].filter(Boolean).join(", ")
        : /* A tournament holding its home course as a venue only — see
             `soleVenueCourse`, which the card this board scores on already
             reads. Named here too, or the line printed no venue at all. */
          [soleVenueCourse(event)?.name, soleVenueCourse(event)?.city].filter(Boolean).join(", "),
    rows,
    teamRows,
    pairTotals: teamRound && !waits ? await eventPairTotals(state) : null,
    teamMatchRows,
    pointsSystem,
    skins,
    nassau,
    modStableford,
    skinsNet,
    kind,
    teamRound,
    isStroke: state.boardIsStroke,
    isStableford: boardIsStableford(state),
    teamBasis: weekBasis(activeStage?.scoringBasis, activeStage?.format),
    holeCount,
    // Cached WITH the rows, deliberately: it describes this exact standing,
    // and a note cached apart from the board it explains would eventually be
    // describing a different one.
    waits,
    cutNote: cutLineNote(state) ?? "",
    totalNote: await totalNoteOf(state),
    noResult: decidedBy(loaded) === "nothing",
    awaitsFinal: decidedBy(loaded) === "nothing" && titleMatch(loaded) !== null,
    // The same expression `(player)/me/board` uses, so the two boards built
    // from one component cannot label the same column differently.
    unit: state.boardIsStroke ? state.strokeUnitLabel : "match points",
    manualFormat: kind === "manual",
    draws,
    bracketResults: knockoutMargins,
    knockoutNews,
    straightKnockout: knockoutAt === 0 && !!activeStage && isKnockoutRound(activeStage.type),
    allIn,
    official: declaredFinal || activeStage?.closedAt != null,
    // Told the club's day (`state.today`, `clubToday(zone)`), never the server's.
    phase: boardPhaseOf(await eventNextFor(eventId, state.today), state.playRounds.some((r) => state.roundsWithResults.has(r.id))),
    knockoutRound: !!activeStage && isKnockoutRound(activeStage.type),
    /* The organizer's own name for the round where they gave one, then the
       console heading's words (`roundNameFor`). This fell back to the TYPE
       alone, so a club's Scramble went out to its members as "Stroke Play
       Round · 18 Oct 2026". */
    // …and only where that name IS a name (`roundKicker`): every round is added
    // carrying its type's blurb, which went to members as the round's label.
    // The total, where a round has a table of its own beside it, is headed as the total and not as its last round.
    roundLabel:
      shownRoundOf(state) === OVERALL_VIEW
        ? "Overall"
        : roundKicker(activeStage?.description, activeStage ? roundNameFor(state.playRounds, activeStage) : ""),
    rounds,
    shownStageId: shownRoundOf(state),
    ownResult: ownResultHeading(state),
    boardFacts: boardFactsOf({
      stages: loaded.stages,
      viewedStageType: activeStage?.type,
      roundPicked: state.roundPicked === true,
      weekReady: false,
      cupReady: false,
    }),
    cupRounds: cupRounds(loaded.stages),
    brand,
    themeStyleSheet: themeCss(theme, "#player-theme"),
    colorScheme: playerColorScheme(theme),
  };
}

/**
 * The board, from cache when somebody has already asked for it.
 *
 * Keyed on the event, so two clubs playing at once never share an entry, and
 * tagged so a score write can retire it the moment the standings move —
 * `revalidateTag(boardTag(eventId))`.
 *
 * `revalidate` is a BACKSTOP, not the mechanism. Tag invalidation is what
 * makes a birdie appear; this is what bounds the damage if some future write
 * path forgets to fire the tag. Sixty seconds is chosen to be survivable
 * rather than ideal: a board that is a minute behind is a nuisance, and one
 * that is permanently wrong because somebody forgot a line is a product that
 * cannot be trusted.
 */
/**
 * WHICH SHAPE OF BOARD A CACHED ENTRY WAS BUILT AS — bump when `LiveBoardView`
 * changes.
 *
 * The data cache outlives the code that filled it: on Vercel it persists
 * across deployments, and `revalidate` serves a stale entry once while it
 * refreshes. So the first spectator after a deploy that added a field was
 * handed an entry without it, and the page read it — measured 2026-09-26 on
 * the seeded April Medal's public link, a 500 ("Cannot read properties of
 * undefined (reading 'length')", `board.draws`) followed by a clean 200 a
 * moment later. The widest-audience page in the app, failing once per
 * tournament per deploy.
 *
 * Keyed on the deployment as well, so a new deploy never reads the last one's
 * entries — the shape number is the backstop for a local server, which has
 * no deployment id and keeps its cache across restarts.
 */
export const LIVE_BOARD_SHAPE = 20; // 20: `teamMatchRows[].notGiven` (2026-12-26). 19: `waits` (2026-12-24). 18: `draws[].flight`, the flight a draw is, for the line said where it holds one player (2026-12-24). 17: `boardFacts` and `cupRounds`, what the board opens on beside a team cup (2026-12-14). 16: `rows[].flightPlace`, and no places while nobody is first (2026-12-14). 15: `awaitsFinal` (2026-12-14). 14: `noResult`, and `pairTotals.firstPlace` (2026-12-14). 13: `ownResult`, and `rows[].cutScore` (2026-12-13). 12: `totalNote`, and `shownStageId` may be "overall" (2026-12-13). 11: `teamRows[].noScore` and `cardIn`, `pairTotals` known flags, `teamRows[].notCounted`, `rows[].noStrokeTotal` (2026-12-12) and `pairTotals.rows[].place`, a pairs total placed by countback (2026-12-11). 10: `phase`, the event's one phase, for the board's word (2026-12-11); 9: `knockoutNews`, and each draw's `playBy` (2026-10-24); 8: `draws[].seeded`
const deployment = process.env.VERCEL_DEPLOYMENT_ID ?? process.env.VERCEL_GIT_COMMIT_SHA ?? "local";

/**
 * `roundId` is the round a viewer picked, or "" for the board's own. It is part
 * of the cache key, so it must already be one of THIS tournament's rounds —
 * the page checks that before asking, or every made-up `?round=` would be a
 * cache entry of its own. The tag is the event's, so a score retires every
 * round's entry at once.
 */
export async function liveBoard(eventId: string, roundId = ""): Promise<LiveBoardView | null> {
  // THE CLUB'S DAY IS PART OF THE KEY: the word depends on the day (`phase`, and each draw's play-by), and a stale entry is served once
  // whatever its age, so a board last opened on Saturday would say "Live" to Wednesday's first visitor.
  const day = await todayForEvent(eventId);
  return unstable_cache(
    () => gather(eventId, roundId),
    ["live-board", `v${LIVE_BOARD_SHAPE}`, deployment, eventId, roundId, day],
    {
      tags: [boardTag(eventId)],
      revalidate: 60,
    },
  )();
}
