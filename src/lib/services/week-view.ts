import "server-only";
import { prisma } from "../db";
import { holeStrokesReceived, stablefordPointsForHole, modifiedStablefordForHole, allocationHoles } from "../domain";
import { aggregateStroke, emptyAgg, netOf } from "../domain/stroke-agg";
import { holesToWinRound } from "../domain/round-unit";
import { skinsPotFor, type SkinsPotView } from "./skins-pot";
import { isSkinsScope, skinsGameLabel, type SkinsScope } from "../domain/skins-pot";
import { boardKindForRound, roundIsStroke } from "../stage-types";
import {
  loadEventState,
  playingStages,
  parseStrokeCards,
  chainRoundStandings,
  parseMatchTiebreakers,
  roundWaitsFor,
  matchSettled,
  settingsOf,
  cardsMakeTheResult,
  tableAfterIsCards,
  type EventState,
} from "./tournament";
import { movementBetween, type WeekRow } from "../domain/week-movement";
import { resolveAttendance, tracksPerRound, type AttendanceMode } from "../domain/attendance";
import { isManualFormat, needsTeams, boardKind, stablefordTableFor } from "../formats";
import { skinsBoard, nassauBoard, type SkinsBoard, type NassauMatchRow } from "./points-standings";
import { teamMatchBoard, teamStandings, type TeamStanding } from "./teams";
import { holesPlayed } from "../domain/handicap";
import {
  weekBasis,
  directionOnBasis,
  compareNight,
  nightFigureOf,
  type WeekBasis,
} from "../domain/week-basis";
import { roundOrWeekLabel } from "../domain/round-label";
import { placesOnCountback } from "../domain/round-competition";
import { boardRulesFor } from "../domain/board-rules";
import { standingsUnit } from "../format-chain";
import { cleanIsoDate, shortDate } from "../domain/round-dates";
import { formattingForEvent } from "./organization";
import { standingsThroughRound } from "./standings-through";
import { cardsOnBoard } from "../domain/board-hold";
import { countbackCardOn, netCountbackMethodFor } from "../domain/stroke-countback";
import { skinsRoundClosed } from "../domain/skins";
import { pointsTableOf } from "../domain/points-table";

/**
 * One week of a league, gathered in the order a member reads it.
 *
 * A league is not a tournament that happens to have several rounds. Nobody
 * asks "how am I doing across the season" first — they ask "what happened
 * last night", then "what did that do to me", then "did I win any money".
 * Those three answers currently live on three screens, and an organizer
 * standing in the bar reads them out from three tabs.
 *
 * So this assembles the week: the night's results, what it moved in the
 * standings, and the money. The movement column is the part the incumbents
 * don't show — a position is a fact, but a position CHANGE is the thing
 * everybody actually argues about.
 */

export interface WeekResult {
  playerId: string;
  name: string;
  gross: number;
  net: number;
  points: number;
  thru: number;
  /** A Stableford card with a pick-up has points and no gross (`hasAStrokeTotal`). */
  noStrokeTotal?: boolean;
  /**
   * Position on the night, ties sharing a place. Null for a card with holes
   * missing in a week of stroke play the committee has closed: listed beneath
   * the field, without a place (Rule 3.3c; `holesToComplete`).
   */
  position: number | null;
}

/**
 * A side's night, with its place on it.
 *
 * `position` is null for a side that has returned nothing. A side yet to hand
 * a card in is not last — it is out on the course or it did not play, the same
 * distinction the player table draws by dropping the absent, and printing
 * "8th" against a side with no score is a result the club never played for.
 */
export type WeekSide = TeamStanding & {
  position: number | null;
  /**
   * The side's matches, on a night of matches: what its place is made of. Null on a night decided on the cards, where
   * the figures above decide it.
   */
  matches: {
    played: number;
    wins: number;
    halved: number;
    losses: number;
    points: number;
    /** Whether its match is done with, as Home counts it; null for a side the night waits for nothing from (no opponents). */
    in: boolean | null;
  } | null;
};

/** One skins game on one round: which game it is, and how it finished. */
export interface SkinsGame {
  net: boolean;
  scope: SkinsScope;
  /** Named once, in `skinsGameLabel`, so every screen calls it the same. */
  label: string;
  view: SkinsPotView;
}

export interface WeekView {
  weeks: Array<{ stageId: string; label: string; date: string; format: string; holes: number; played: boolean }>;
  stageId: string;
  label: string;
  /** "Tue 19 May", or "" when the round has no fixed day. */
  date: string;
  format: string;
  holes: number;
  /** Ranked by the round's own basis: Stableford by points, otherwise by net. */
  results: WeekResult[];
  /** What stands in place of the night's tables where its scores cannot be worked out (`roundWaitsFor`), or null. None of them has a row then. */
  waits: string | null;
  /**
   * The SIDES, on a night played in teams — empty on every other night.
   *
   * Not an alternative presentation of `results`: on a foursomes there is no
   * individual score to present, and on a four-ball an individual score is
   * half of what the side scored. Both are ranked by side on the leaderboard
   * and were ranked nowhere at all here.
   */
  sides: WeekSide[];
  /**
   * The night's own board, for a round the gross-and-net table cannot show.
   *
   * Null on every ordinary night. A skins round pays holes and a Nassau is
   * three bets — neither has a place to print — so this sheet showed the wrong
   * kind of answer for both until it carried theirs.
   */
  nightBoard:
    | { kind: "skins"; net: boolean; board: SkinsBoard; closed: boolean }
    | { kind: "nassau"; rows: NassauMatchRow[]; closed: boolean }
    | null;
  /**
   * What the night is decided on — see `week-basis.ts`.
   *
   * This was a boolean, `stableford`, and everything that was not Stableford
   * was ranked and labelled as NET. A round set to gross was therefore ranked
   * by net on the one screen a league reads every week, while the ordinary
   * leaderboard ranked the same round by gross.
   */
  basis: WeekBasis;
  /** Standings after this week, with movement since the week before. */
  standings: WeekRow[];
  /**
   * Whether THIS week's result is in the table above, or the table is the
   * season as it stood walking into it.
   *
   * `standingsWithMovement` has known the difference since it was corrected on
   * 2026-09-12 and says so in its own words — a medal night in a match league
   * "earns no match points, so it shows the season as it stands going INTO
   * that night". The heading over it did not know, and read "Standings after
   * this week" regardless.
   *
   * Read off the demo league's Week 2, a Stroke Play Round in a match-play
   * season: seven gross scores on the night, and beneath them a points table
   * with a movement column reading "—" for all thirty-three. The numbers are
   * right; the heading says the night has been counted and the dashes say it
   * has not, and the natural reading is that the app lost a week.
   */
  standingsIncludeThisWeek: boolean;
  /** This week is scored in a way the season's total cannot add (`overallRounds`): its sheet is its own result. */
  ownResult: boolean;
  /** Which weeks the season table is the total of, or "" where every week is scored one way. */
  totalNote: string;
  /**
   * The skins games this round actually ran, in the order they are read.
   *
   * A list rather than a gross/net pair, because a league night runs four —
   * front and back, each gross and net. The old pair asked for two whole-round
   * pots; the other two held real money and appeared on no screen.
   */
  skins: SkinsGame[];
  /** True when no score has been entered for this week yet. */
  empty: boolean;
  /**
   * Who was expected, and how many of them have handed a card in.
   *
   * Null outside a weekly league — a tournament has no "in for this round" and
   * the whole field is expected every time.
   *
   * The sheet drops anybody who did not play, deliberately: "somebody who did
   * not play this week is not last, they are absent". Correct for the RANKING
   * and silent about the question an organizer actually has at nine o'clock,
   * which is whether the night is finished. Sixteen rows on a week eighteen
   * were in for is two cards outstanding and somebody to ring; sixteen rows on
   * a week sixteen were in for is done. The sheet looked identical either way.
   */
  attendance: {
    expected: number;
    returned: number;
    out: number;
    /**
     * WHO IS PLAYING, by name — for a week not yet played (Ajay, 2026-09-28,
     * left to my recommendation). The tee sheet knew and the week screen did
     * not, so a member checking whether their usual four were going had to
     * ask the organizer. Only the names of those IN: who has said they cannot
     * play is theirs to say, not a list for the whole league to read.
     */
    playing: string[];
  } | null;
  /**
   * Whether the night's gross/net results table has rows.
   *
   * A played MATCH week has none — its result is match points, which the
   * season table carries — so this is not the same question as `empty`.
   */
  hasScoreTable: boolean;
  /**
   * This week's round is scored by hand, so there is no ranking to show.
   *
   * The leaderboard has refused to rank these since the format was added; this
   * screen had to be taught the same thing, because it aggregates cards
   * directly and would otherwise have ranked a Flag day on net strokes.
   */
  manual: boolean;
}

export async function weekViewFor(eventId: string, wantedStageId?: string): Promise<WeekView | null> {
  const state = await loadEventState(eventId);
  if (!state) return null;

  const weeks = playingStages(state.stages);
  /**
   * THE NIGHT JUST PLAYED, which is this file's own opening premise.
   *
   * The header above says a league member "asks 'what happened last night'"
   * first — and the default here was `activeStage`, the match-points chain's
   * position, which for any league holding a Round Robin is a Round Robin. On
   * the Demo Cup the sheet opened on Week 1 with Week 2 played and its cards
   * in.
   *
   * Only the DEFAULT. An explicit `wantedStageId` still wins, which is the
   * whole of the week strip.
   */
  const stage = weeks.find((s) => s.id === wantedStageId) ?? state.boardStage ?? weeks[0] ?? null;
  if (!stage) return null;

  const cards = await prisma.scorecard.findMany({ where: { eventId } });
  // The other card table. A side's round is filed here and nowhere else, so
  // every question this file asks of `cards` has a team-round answer only if
  // it also asks this one. `stageId` alone: what is wanted is which nights
  // have a card on them, not what is on it.
  const teamCards = await prisma.teamScorecard.findMany({
    where: { eventId },
    select: { stageId: true },
  });
  // No card is resolved at the tournament's level here any more. The MATCH
  // tiebreaks across a season's chain were (J26, 2026-11-06): "event level on
  // purpose", which decided an away week's halved match on the home club's
  // toughest holes. Each match now ranks its own card (`state.countbackCardFor`,
  // in `standingsWithMovement`); anything that scores a card goes through
  // `state.strokeCourseFor`.

  // The resolvers loadEventState built, not copies of them. Rebuilding either
  // here is exactly the drift handicap-wiring.test.ts exists to stop: both
  // screens would look right and quietly disagree about a net score.
  //
  // The handicap has been read from the state since that comment was written.
  // The COURSE was rebuilt from `resolveCourse(event)` directly underneath it
  // for just as long, under the heading "one week is one round at one venue,
  // so every card here shares a course" — true of the venue, and silent about
  // the NINE. A league playing the back nine got a handicap for nine holes and
  // a card for eighteen, so a player owed 9 strokes drew 5.
  const handicapFor = state.strokeHandicapFor;
  const courseFor = state.strokeCourseFor;

  // Checked before anything is aggregated. A hand-scored round has cards, and
  // adding them up would produce a ranking the club never played for.
  const manual = isManualFormat(stage.format);
  // The board's own answer for this night, so the sheet cannot rank what the board will not.
  const waits = roundWaitsFor(state, stage);

  // A card held in dispute is not ranked (`cardsOnBoard`, domain/board-hold.ts).
  const thisWeek = manual ? [] : parseStrokeCards(cardsOnBoard(cards.filter((c) => c.stageId === stage.id)));
  const agg = aggregateStroke(thisWeek, {
    courseFor,
    handicapFor,
    holeStrokesReceived,
    // Modified Stableford is a different table, and this week's board ranks on
    // whatever these points are — so scoring them on the standard one puts a
    // league night in a different order from the round's own leaderboard.
    stablefordPointsForHole: stablefordTableFor(
      () => stage.format,
      stablefordPointsForHole,
      modifiedStablefordForHole,
    ),
    allocationHoles,
    // A pick-up, and a blank on a closed Modified night, score as a hole not holed out (Golf Pro, 8 Dec 2026).
    unholed: () => ({ table: pointsTableOf(stage.scoringBasis, stage.format), closed: skinsRoundClosed(stage, state.event) }),
  });

  /**
   * A TEAM NIGHT RANKS SIDES, and the table it ranks them in is this one.
   *
   * `teamStandings` is the reader the organizer's own leaderboard and the
   * public board both use, so the sides named here are the sides named there.
   *
   * A four-ball comes through here too. It is a team format that files a card
   * per player, so a per-player table would be half of each side's story, and
   * the leaderboard has ranked it by side since the format was added.
   */
  const team = !manual && needsTeams(stage.format);
  const stageCard = courseFor(stage.id);
  const sideRows: TeamStanding[] = team
    ? await teamStandings(
        eventId,
        stage.id,
        stage.format,
        stageCard.pars,
        stageCard.holeDifficulty,
        stage.scoringBasis ?? "net",
        stage.handicapAllowance,
        stage.allowanceWeights,
        stage.countBest,
      )
    : [];
  /**
   * PLACED AS THE TEAM LEADERBOARD PLACES THEM: the place `teamStandings`
   * decided (`TeamStanding.place`), countback and all.
   *
   * The comparison a club actually makes is this table against the
   * leaderboard's table of THE SAME SIDES ON THE SAME NIGHT. Read off the
   * seeded club's foursomes once: three sides on net 60, a three-way tie on the
   * leaderboard and 1st, 2nd and 3rd here — two numberings of one night. This
   * table then numbered the sides itself, on the figure alone, as the board did.
   *
   * Since 2026-10-14 neither numbers them: the place is decided once, where the
   * sides are sorted, and it breaks a tie by countback on the side's card as
   * the individual board does (Ajay's ruling of 2026-09-26, boards print the
   * countback place). Sides level on that as well still share.
   *
   * A NIGHT OF MATCHES IS PLACED ON THE MATCHES (H8, F5), as the leaderboard
   * has placed it since 2026-09-22: this table read the cards whatever the
   * round was, so a pair that lost 1 down stood first on the better net while
   * the pair that beat it stood fifth. `teamMatchBoard` is that board's answer.
   */
  const matchRows =
    team && boardKindForRound(stage.format, stage.type) === "team-match"
      ? await teamMatchBoard(eventId, stage.id, stage.format, stage.handicapAllowance, holesPlayed(stage.holes), stage.allowanceWeights)
      : null;
  // Counted as Home counts them: a match neither pair came to is done with, and a pair nobody was put up against owes nothing.
  const sideIn = new Map(matchRows ? state.sidesOwed(stage).map((s) => [s.teamId, s.cardIn] as const) : []);
  const sides: WeekSide[] = waits
    ? []
    : matchRows
    ? matchRows.flatMap((r) => {
        const side = sideRows.find((s) => s.teamId === r.teamId);
        const { played, wins, halved, losses, points } = r;
        const matches = { played, wins, halved, losses, points, in: sideIn.get(r.teamId) ?? null };
        return side ? [{ ...side, position: played > 0 ? r.rank : null, matches }] : [];
      })
    : sideRows.map((s) => ({ ...s, position: s.place, matches: null }));

  /**
   * WHETHER A NIGHT HAS BEEN PLAYED, ASKED THE WAY THAT NIGHT IS SCORED.
   *
   * `results` below is built from CARDS, and a match-play week keeps its
   * results on the matches — so on a weekly match-play league every player's
   * `thru` is nought, `results` is empty, and the screen declared the night
   * unplayed. Demo Cup showed "No scores are in for week 1 yet" over
   * forty-seven completed matches.
   *
   * That blanked the whole screen, including the season table underneath it,
   * which HAS a match branch (`chainRoundStandings`) and had the points all
   * along. The one section that could answer the question was hidden by the
   * one that could not.
   *
   * The same fault as `PlayerLeaderboard` reading `thru > 0` for a match
   * board, fixed earlier in this file's history and never carried across.
   *
   * `matchSettled` is one hole or a forfeit — deliberately loose. This decides
   * whether to SHOW a screen, not whether to release money, and the round card
   * uses the same looseness for "which round are we on".
   */
  /**
   * THE WEEK'S OWN TYPE, not the tournament's format.
   *
   * `WEEKLY_ROUND_TYPES` is Round Robin AND Stroke Play Round, so a league's
   * weeks can genuinely be of both kinds — and this asked how the event is
   * stored, one value for the whole season. A match-play league that plays
   * one medal week therefore looked for MATCHES on it and found none, however
   * many cards were in.
   *
   * Seen on the Demo Cup on 2026-09-12: week 2 is a Stroke Play Round with
   * seven cards returned, and the strip wore the "no scores yet" dot.
   */
  /**
   * AND THE THIRD KIND, WHICH NEITHER BRANCH ABOVE CAN SEE.
   *
   * Both of them read the individual table or the matches, and a side files
   * `TeamScorecard` — one row per side for a shared ball, one per player for a
   * four-ball. So a foursomes league night found no cards and no matches and
   * declared itself unplayed for ever.
   *
   * Measured on the seeded club 2026-09-20: the leaderboard read "Foursomes ·
   * 8 sides · lowest net wins" with all eight round in eighteen, and the week
   * sheet for that same night read "No scores are in for week 2 yet."
   *
   * Asked as "a card has been filed", which is exactly what the stroke branch
   * beside it asks of the individual table — and asked of the same list the
   * week STRIP uses below, so a night cannot be played in the header and
   * undotted in the strip.
   */
  /**
   * AND ASKED IN ONE PLACE, because there were two and they drifted.
   *
   * The sheet's own `empty` and the week strip's dot are the same question,
   * and this file's history is three corrections applied to one of them and
   * then to the other: the match branch, the per-week type, the team table.
   * The fourth arrived the same way — a Nassau is recorded as MATCHES on a
   * stroke-type stage, so both readings looked for scorecards, found none and
   * called a night of eight settled matches unplayed.
   *
   * Four kinds of night, one function, both callers.
   */
  const wasPlayed = (s: { id: string; type: string; format: string }): boolean => {
    // A side's night is a card filed, or a match with a result: a week kept by tapping, or one conceded, files no card (H8, F2).
    if (needsTeams(s.format)) {
      return teamCards.some((c) => c.stageId === s.id) || state.matches.some((m) => m.stageId === s.id && matchSettled(m));
    }
    // A Nassau's three bets live on the match, whatever the stage type says.
    if (boardKind(s.format) === "nassau") {
      return state.matches.some((m) => m.stageId === s.id && matchSettled(m));
    }
    if (roundIsStroke(s.type, s.format)) return cards.some((c) => c.stageId === s.id);
    return state.matches.some((m) => m.stageId === s.id && matchSettled(m));
  };
  const played = wasPlayed(stage);

  const basis = weekBasis(stage.scoringBasis, stage.format);
  // The night's cards are read as the board reads them (`compareNight`'s `cards`, 9 Dec 2026): a standard Stableford
  // pick-up is 0 points once the night is closed or the event completed, and a blank waits while it is open.
  const nightCards = {
    modified: standingsUnit(stage.format, stage.scoringBasis ?? "") === "modified Stableford points",
    returned: stage.closedAt != null || state.event.status === "completed",
    rules: boardRulesFor(state.event),
  };
  // A level night is broken by the SAME countback the leaderboard and `/live`
  // use — see `compareNight`. Each row carries this round's per-hole card on the
  // night's basis so the tiebreak has something to count back over — built by
  // the board's own `countbackCardOn`, net by fractions of the playing handicap
  // in an event created from 2026-11-09 (Committee Procedures 5A(6)).
  const netCountback = netCountbackMethodFor(state.event.createdAt);
  const scored = state.confirmed
    .map((p) => {
      const a = agg.get(p.id) ?? emptyAgg();
      const h = a.holesByStage.get(stage.id);
      return {
        playerId: p.id,
        name: p.name,
        gross: a.gross,
        net: netOf(a),
        points: a.points,
        countback: countbackCardOn(p.id, h, basis, netCountback),
        thru: a.thru,
        /**
         * The card is IN — not merely started.
         *
         * `thru > 0` is the right filter for the ranking below (somebody who
         * played is on the sheet) and the wrong one for "have they handed it
         * in". A player on the 10th tee has a card with nine holes on it.
         *
         * `stoppedShort` counts as in: a card that is finished with holes
         * never played — a conceded match — is not coming back.
         */
        complete: a.stoppedShort || a.thru >= stage.holes,
      };
    })
    // Somebody who did not play this week is not last — they are absent, and
    // a league where missing a Tuesday puts you bottom of the sheet is a
    // league nobody comes back to.
    .filter((r) => r.thru > 0)
    .sort((x, y) => compareNight(basis, stage.holes, x, y, nightCards));

  /**
   * A NIGHT THIS TABLE CANNOT SHOW IS NOT RANKED IN IT.
   *
   * `positionsExist` in `formats.ts` says it plainly — "a skins round pays
   * holes, not places; a Nassau is three bets, not a position" — and the
   * leaderboard has rendered those two on their own boards since they were
   * added. This sheet ranked them on NET STROKES anyway, so a skins league
   * night read "1st · 57 net" here and "3 skins" on the board, for different
   * players. Seen on the seeded festival's skins round, 2026-09-20.
   *
   * `scored` above is left alone: those cards are real, and the attendance
   * line counting who has handed one in is right whatever decides the night.
   */
  const nightKind = boardKind(stage.format);
  const ranksPlayers = !waits && (nightKind === "standard" || nightKind === "modified-stableford");
  /**
   * AND A WEEK OF STROKE PLAY PLACES ONLY THE CARDS THAT COMPLETED IT, closed
   * (15 Nov 2026) or open (2 Jan 2027). This table ranks on the raw figure, so
   * 25 thru 6 read "1st" above a level 72 thru 18. Open, that is a card still in
   * play, placed when it is in; closed, it is a round not completed, which
   * holds no place (Rule 3.3c) — asked of `holesToComplete`, the leaderboard's
   * own answer, so the sheet and the board agree. Listed beneath, not dropped:
   * the card is real and the committee may need to see it. Standard Stableford
   * is left alone: a hole not played scores none and the card counts (Rule
   * 21.1b(1)). Modified Stableford owes every hole: its table has no floor, so
   * a blank (0) would beat a bogey. One answer, `holesToWinRound` (B65), which
   * the round's winner asks too.
   */
  // A league completed before the line asked it of a closed week of strokes alone, and keeps the places it was published on.
  const asPublished = nightCards.rules === "as-published" && (basis === "stableford" || stage.closedAt == null);
  const owed = asPublished ? 1 : holesToWinRound(stage);
  const ranked: Array<(typeof scored)[number] & { position: number | null }> = ranksPlayers
    ? [
        // Ties share a place, numbered as every board numbers them: two players second, the next fourth.
        ...placesOnCountback(
          scored.filter((r) => r.thru >= owed),
          (a, b) => nightFigureOf(basis, a) === nightFigureOf(basis, b),
          (a, b) => compareNight(basis, stage.holes, a, b, nightCards),
          nightCards.rules,
        ).map(({ row, place }) => ({ ...row, position: place })),
        ...scored.filter((r) => r.thru < owed).map((r) => ({ ...r, position: null })),
      ]
    : [];
  // Exactly `WeekResult` — the countback card (`countback`) is a ranking input, not
  // something the client needs, so it does not ride along in the payload.
  const results: WeekResult[] = ranked.map((r) => ({
    playerId: r.playerId,
    name: r.name,
    gross: r.gross,
    net: r.net,
    points: r.points,
    thru: r.thru,
    position: r.position,
    // Asked of the week's own table: the board's holds no card of a round that is not in it.
    ...((state.tableOfRound(stage.id) ?? state).noStrokeTotalIn(r.playerId, stage.id) ? { noStrokeTotal: true } : {}),
  }));

  /**
   * And the board that DOES decide it, read from the same service the
   * organizer's leaderboard reads — not a second opinion about who won.
   */
  let nightBoard: WeekView["nightBoard"] = null;
  if (nightKind === "skins" && !waits) {
    const net = stage.scoringBasis !== "gross";
    nightBoard = {
      kind: "skins",
      net,
      board: await skinsBoard(eventId, stage.id, stage.holes, net, stageCard.holeDifficulty),
      closed: stage.closedAt != null,
    };
  } else if (nightKind === "nassau") {
    nightBoard = { kind: "nassau", rows: await nassauBoard(eventId, stage.id), closed: stage.closedAt != null };
  }

  /**
   * Who was expected, and how many have handed a card in.
   *
   * `scored` above drops anybody who did not play, which is right for the
   * ranking and silent about whether the night is FINISHED. Counted here,
   * against the week's own field rather than the season roster, so the number
   * is "cards still to come" and not "members who were never coming".
   *
   * A card counts as returned when it is COMPLETE, not when it has been
   * started. This used to be `thru > 0`, matching the filter the ranking uses,
   * and the sentence justifying it described the bug it had: "counting it
   * would tell an organizer the night was done while a scorer was still
   * walking up 18." That is precisely what it did — a player on the 10th tee
   * has a card with nine holes on it, and the sheet read "4 of 4 in have
   * returned a card" with one still out on the course.
   *
   * Seen on the fixture 2026-09-18, beside a table that printed "thru 9" for
   * that same player two lines below the sentence claiming everybody was in.
   */
  const attendanceMode = settingsOf(state.event).attendanceMode as AttendanceMode;
  let attendance: WeekView["attendance"] = null;
  if (tracksPerRound(attendanceMode)) {
    const explicit = await prisma.roundAttendance.findMany({
      where: { eventId, stageId: stage.id },
    });
    const resolved = resolveAttendance(
      attendanceMode,
      state.confirmed.map((p) => p.id),
      explicit.map((e) => ({ playerId: e.playerId, status: e.status, decidedBy: e.decidedBy })),
    );
    const inIds = new Set(resolved.rows.filter((r) => r.status === "in").map((r) => r.playerId));
    attendance = {
      expected: resolved.in,
      returned: scored.filter((r) => inIds.has(r.playerId) && r.complete).length,
      out: resolved.out,
      playing: state.confirmed
        .filter((p) => inIds.has(p.id))
        .map((p) => p.name)
        .sort((a, b) => a.localeCompare(b)),
    };
  }

  // Standings after this week against standings after the one before, so the
  // movement column means "because of last night" and nothing else.
  const idx = weeks.findIndex((s) => s.id === stage.id);
  // A hand-scored week has no table of its own to show either: the standings
  // "after this week" would be the standings after the week before, presented
  // as though this one had been counted.
  //
  // WHICH TABLE THAT IS, the cards' or the match points', is asked of the rounds (`tableAfterIsCards`), never of how the event
  // is stored.
  const onCards = tableAfterIsCards(state, stage);
  const standings = manual
    ? []
    : await standingsWithMovement(state, weeks, idx, onCards);
  /**
   * Does this week's result reach the season table?
   *
   * Asked of the LIST THAT BUILDS THE TABLE rather than of the stage's type.
   * A match league's table comes from `chainRoundStandings(state.rrStages, …)`,
   * so membership of `rrStages` is the question exactly — and a second reading
   * of it, phrased as `type === "Round Robin"`, is how the heading would come
   * to disagree with the rows underneath it the next time either changes.
   *
   * A stroke season is the board through each week, so all of them feed it.
   */
  //
  // AND A TEAM NIGHT REACHES NEITHER. The stroke board ranks individual
  // cards, which a side's round does not file, so a foursomes week contributes
  // nothing to the table however the league is scored — and the heading would
  // have said "after this week" over a column of dashes, which is the fault
  // the comment above was written for, arriving by a different door.
  //
  // AND A STROKE SEASON'S TABLE IS THE OVERALL'S ROUNDS (`overallRounds`): a medal week among Stableford weeks is not one.
  const overall = state.overallRounds;
  const standingsIncludeThisWeek =
    !team &&
    (onCards
      ? !overall.lead || overall.counting.some((s) => s.id === stage.id)
      : state.rrStages.some((s) => s.id === stage.id));
  const ownResult = onCards && !!overall.lead && overall.alone.some((s) => s.id === stage.id);

  /**
   * Every skins game this round actually ran, not a fixed gross-and-net pair.
   *
   * A league night runs four — front and back, each gross and net — and this
   * used to ask for exactly two, over the whole round. The other two existed,
   * held money, and appeared on no screen.
   *
   * Enumerated from the rows rather than assumed, so a medal with one pot
   * shows one and a league with four shows four, with no setting deciding it.
   */
  const potRows = await prisma.skinsPot.findMany({
    // The club's own pots. A fourball's private game is theirs and lives on
    // Side games; without this filter the week sheet rendered the FIELD's
    // pot once per group pot on the round — the same card twice — and showed
    // no group pot at all.
    where: { stageId: stage.id, groupKey: "" },
    select: { net: true, scope: true },
    orderBy: [{ scope: "asc" }, { net: "asc" }],
  });
  const skins = (
    await Promise.all(
      potRows.map(async (p) => {
        const scope = isSkinsScope(p.scope) ? p.scope : "full";
        const view = await skinsPotFor(eventId, stage.id, p.net, scope, "");
        return view
          ? { net: p.net, scope, label: skinsGameLabel(p.net, scope, stage.holes), view }
          : null;
      }),
    )
  ).filter((g): g is NonNullable<typeof g> => g !== null);

  // The club's own date order — "Sun 20 Sep" in Britain, "Sun, Sep 20" in the US.
  const { locale } = await formattingForEvent(eventId);

  return {
    weeks: weeks.map((s) => ({
      stageId: s.id,
      label: roundOrWeekLabel(weeks, s.id, true),
      // The date a member recognises the night by. A league is "Tuesday the
      // 19th" long before it is "week 4".
      date: shortDate(cleanIsoDate(s.playedOn), locale),
      format: s.format,
      holes: s.holes,
      // Asked the way THAT WEEK is scored, same as `played` above — and the
      // emphasis is the correction. This already said "the way that week is
      // scored" and then asked how the event is STORED: one value for every
      // week in it. A league with a medal week
      // among its match nights wore the "no scores yet" dot on that week for
      // ever, because it went looking for matches on it.
      // The same function the sheet's own `empty` uses, so the dot and the
      // page cannot disagree about whether a night happened.
      played: wasPlayed(s),
    })),
    stageId: stage.id,
    label: roundOrWeekLabel(weeks, stage.id, true),
    date: shortDate(cleanIsoDate(stage.playedOn), locale),
    format: stage.format,
    holes: stage.holes,
    results,
    waits,
    nightBoard,
    sides,
    basis,
    standings,
    standingsIncludeThisWeek,
    ownResult,
    // Not before the matches that will decide it either: "the overall result is Round 1's" would be untrue (`cardsMakeTheResult`).
    totalNote: onCards && cardsMakeTheResult(state) ? state.totalNote : "",
    skins,
    // A manual week is not "empty" — it has a result, just not one this app
    // knows. The screen says which, and they read differently.
    empty: !manual && !played,
    /**
     * Whether the night's own RESULTS table has anything to put in it.
     *
     * Separate from `empty` on purpose. That table is gross and net, which a
     * match night does not have — its result is the points already in the
     * table below. So a played match week is not empty AND has no scores
     * table, and the screen needs to tell those apart rather than blanking.
     */
    hasScoreTable: results.length > 0,
    manual,
    attendance,
  };
}

/**
 * THE TABLE OF MATCH POINTS AFTER A ROUND, and how it moved: the week sheet's in an event its matches decide, and the final
 * report's round by round.
 */
export function matchTableAfter(state: EventState, stageId: string): WeekRow[] {
  const nameOf = new Map(state.confirmed.map((p) => [p.id, p.name]));
  // A match-play league carries points week to week; chainRoundStandings is
  // the same math the leaderboard uses, so the two cannot disagree.
  const chained = chainRoundStandings(
    state.rrStages,
    state.matches,
    state.domainPlayers,
    state.scoring,
    // Each match decided on its OWN venue's toughest holes — an away week
    // on the away card (J26), exactly as the leaderboard decides it.
    state.countbackCardFor,
    parseMatchTiebreakers(state.event.matchTiebreakers),
    state.lowerIndexAfter,
  );
  /**
   * TWO LISTS, AND THEY ARE NOT THE SAME LIST.
   *
   * `chained` is parallel to `state.rrStages` — Round Robins only — and a week
   * is any playing round: Round Robin AND Stroke Play Round. They line up only
   * in a league whose every week is a round robin, and silently slip by one the
   * moment a medal night appears before a match night.
   *
   * Measured on 2026-09-12 on a two-week league, medal first:
   *
   *   week 1 (the MEDAL)  -> standings 2.5/0   <- week 2's match points
   *   week 2 (the MATCH)  -> standings (none)  <- its own, missing
   *
   * A league's season table shown against the wrong night, and absent from
   * the right one. Same family as `ranking-then-renumbering`: an answer that
   * knows which row it belongs to, handed to a reader that re-derives it from
   * a position.
   *
   * Counted by STAGE now. A medal week earns no match points, so it shows the
   * season as it stands going INTO that night — which is the honest answer
   * and the one a member reading the sheet wants — and a week before any
   * round robin at all shows nothing, because nothing has been won yet.
   */
  const weeks = playingStages(state.stages);
  const idx = weeks.findIndex((w) => w.id === stageId);
  const rrThroughHere = state.rrStages.filter((s) => {
    const at = weeks.findIndex((w) => w.id === s.id);
    return at >= 0 && at <= idx;
  }).length;
  const after = rrThroughHere > 0 ? chained[rrThroughHere - 1] ?? [] : [];
  const before = rrThroughHere > 1 ? chained[rrThroughHere - 2] ?? [] : [];
  /**
   * THE RANK COMES WITH THE ROW, not from the points column.
   *
   * The comment above is right that this is the leaderboard's math — and
   * then only `totalPoints` was handed on, so the place was worked out
   * again downstream from that one number and the tiebreak was thrown
   * away. Demo Cup, 2026-09-11: four players level on 10.5 were 3/4/5/6 on
   * the leaderboard and 3/3/3/3 here, in that order, on the same night.
   *
   * `rankPlayers` shares a place when nothing separates two players and
   * splits them when the club's chain does. Carrying its answer is the only
   * way the two screens can keep the promise this function already made.
   *
   * Both weeks, because movement is the difference between two positions
   * and one of them derived a different way would invent an arrow.
   */
  return movementBetween(
    after.map((r) => ({
      playerId: r.player.id,
      name: nameOf.get(r.player.id) ?? r.player.name,
      value: r.stats.totalPoints,
      rank: r.rank,
    })),
    before.map((r) => ({ playerId: r.player.id, value: r.stats.totalPoints, rank: r.rank })),
    "desc",
  );
}

/**
 * Cumulative standings through a given week, and the same through the week
 * before it, reduced to a position and a change.
 *
 * Match points are already chained week by week (`matchTableAfter`); a season
 * of cards is the board's own table through each week (`standingsThroughRound`).
 */
async function standingsWithMovement(
  state: EventState,
  weeks: Array<{ id: string }>,
  idx: number,
  onCards: boolean,
): Promise<WeekRow[]> {
  if (!onCards) return matchTableAfter(state, weeks[idx].id);

  /**
   * A STROKE SEASON'S TABLE IS THE BOARD, RANKED THROUGH THAT WEEK.
   *
   * This added up whatever cards each player held through the week and ranked
   * the totals. On a stroke basis that ranked anybody with FEWER rounds above
   * everybody with more: the seeded Club Championship's "standings after round
   * 2" were led by the twelve who missed the cut, on one round's gross, and a
   * stroke league member who skipped a week went top for it. The board never
   * did — it ranks against par for the holes played, unranks a missed cut and
   * a missed closed round, and breaks a tie by countback — so the sheet and the
   * board named different leaders of one tournament.
   *
   * Now it asks the board (`standingsThroughRound`) for both weeks, so the
   * places, the countback and who holds a place at all are the board's, and the
   * movement is the difference between two of the board's own tables. The
   * figure is the board's too (`strokeRankingBasis`): the night's basis was
   * used here, and in a season where the two differ the totals would not have
   * run in the order of the places beside them.
   */
  const at = (n: number) => (n >= 0 && weeks[n] ? standingsThroughRound(state.event.id, weeks[n].id) : null);
  const [after, before] = await Promise.all([at(idx), at(idx - 1)]);
  if (!after) return [];
  // Stableford totals rank high-to-low; strokes low-to-high.
  return movementBetween(after.rows, before?.rows ?? [], directionOnBasis(after.basis));
}
