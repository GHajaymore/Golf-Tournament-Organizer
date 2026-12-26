import "server-only";
import { courseIdPlayed, roundCourseHandicaps, flightTeeByPlayer, confirmedField, EVENT_CARD, TEE_CARD } from "./handicaps";
import { playedOnBy } from "./courses";
import { prisma } from "../db";
import { findFormat, sideSizeRange } from "../formats";
import { committeeSplitInForce, effectiveAllowance, matchPricing, playingHandicapPartsInRound, recommendedAllowance, sideParStrokes } from "../round-allowance";
import { holesPlayed, NO_PAR_STROKES } from "../domain/handicap";
import { playersInMatch, roundParStrokesOf } from "../domain/round-handicap";
import { completedBefore, SIDE_PAR_STROKES_FROM } from "../domain/rule-dates";
import { hasLeftTheField } from "../domain/left-the-field";
import { roundHandicapRows } from "./round-handicap";
import { weekBasis, compareTeamRows, figureOnBasis, rankedFigureKnown, sideCountbackCard } from "../domain/week-basis";
import { readPlayoffs, settleSides, sideIdOf, type FirstPlace } from "../domain/first-place";
import { toParOnBasis } from "../domain/ranked-score";
import { countbackCompare, countbackOnBoard } from "../domain/stroke-countback";
import { placesOnCountback } from "../domain/round-competition";
import { standingsUnit } from "../format-chain";
import { oneCardPerSide } from "../domain/team-entry";
import { pairsTableChain, teamMatchPairingFromRow, teamMatchStandings, type TeamMatchStanding } from "../domain/team-match-standings";
import { tiebreakersFrom } from "../domain/types";
import { isLeaguePointsSystem, leagueHolesRuleFor } from "../domain/league-meeting";
import { parseTeeSheet, startHoleOfMatch } from "../domain/tee-sheet";
import { onBoard } from "../domain/board-hold";
import { unopposedThisWeek } from "./league-unopposed";
import {
  sideHandicap,
  aggregateTeamCard,
  singleBallTeamCard,
  SCRAMBLE_WEIGHTS_2,
  SCRAMBLE_WEIGHTS_3,
  SCRAMBLE_WEIGHTS_4,
  type TeamHole,
} from "../domain/team";
import { effectiveCountBest, sidesOfRound } from "../round-allowance";
import { ballsAHoleNeeds, netCountbackMethodOn, sideCardState, sideHasNoScore } from "../domain/side-card";
import { boardRulesFor } from "../domain/board-rules";

export interface TeamMemberView {
  playerId: string;
  name: string;
  /** The whole-number course handicap this player is on for the round — what a screen prints. */
  handicap: number;
  /**
   * THE SAME HANDICAP BEFORE IT WAS ROUNDED — what an allowance is taken of.
   *
   * Required, so that nothing can build a side without saying it. A four-ball's
   * 85% or 90% and a foursome's 50% of the combined figure are taken of the
   * UNROUNDED course handicaps and rounded once (Rule 6.2a); taking them of
   * `handicap` is a stroke out for about one player in five. Equal to
   * `handicap` where a whole number is all there is — a committee's figure for
   * the round, or a round frozen before the exact one was kept.
   */
  handicapExact: number;
  /**
   * The strokes this player is given for playing tees of a higher par than the
   * lowest in the field (Rule 6.2b). Nought where the round's format does not
   * give them — a shared ball, or a round counted in points — and for a field
   * all off one par. Already inside `playing`.
   */
  parStrokes: number;
  /**
   * WHAT THIS PLAYER'S OWN BALL PLAYS OFF in this round: the round's allowance
   * of `handicapExact`, rounded once, and then `parStrokes`. Null where the side shares one ball —
   * nobody there has a playing handicap of their own, only the side does
   * (`TeamView.playingHandicap`).
   *
   * Here so that no screen works it out. The entry screen did, by hand, off the
   * rounded figure, in a line a guard banning a second pipeline on that screen
   * could not see because it was spelled as arithmetic.
   */
  playing: number | null;
  position: number;
  /**
   * WITHDRAWN AFTER THE SIDES WERE DRAWN — the ordinary Sunday morning.
   *
   * `removeSignup` keeps a player with playing history as `withdrawn` rather
   * than deleting them, and deliberately does NOT touch `TeamMember`: pulling
   * somebody out of a pair would destroy the draw a committee made, and the
   * committee is who decides whether to substitute or play short.
   *
   * But this reader did not carry the status at all, so nothing downstream
   * could see it. `teeSheetAsPlayed` drops a departed player so "a withdrawn
   * name never appears in a group", while their SIDE still listed them, still
   * counted them towards its size, and still priced its handicap off them.
   * Two readers of "who is playing", disagreeing — on the morning of the
   * competition, which is when a club can least afford it.
   */
  withdrawn: boolean;
  /**
   * …and it was by the committee's ruling. `withdrawn` above is "no longer
   * playing", by either route, because that is what every sum here needs;
   * this is only for saying which, since "has withdrawn" is the wrong thing
   * to tell a committee about a player it disqualified.
   */
  disqualified?: boolean;
}

export interface TeamView {
  id: string;
  name: string;
  seed: number;
  /** Null when the team plays the whole tournament rather than one round. */
  stageId: string | null;
  members: TeamMemberView[];
  /** The side's playing handicap under this round's format. */
  playingHandicap: number;
}

/** A side as `teamsForStage` prices it for one round. */
export interface PricedTeamView extends TeamView {
  /**
   * WHAT EACH PARTNER'S OWN BALL IS PRICED AT, in per cent: the committee's figure,
   * else this side's own (a Best Ball side by its shape, S7), else the round's
   * recommendation. What `aggregateTeamCard` is handed, so the board, the card's
   * dots and `members[].playing` are one figure.
   */
  allowance: number;
}

/** Where ONE match was played, as the `Match` row carries it: its own set and its own course, either null, and `courseKept`. */
export type MatchVenue = { teeId: string | null; courseId: string | null; courseKept: boolean };

/**
 * Teams available to a round.
 *
 * Returns round-specific teams where they exist, and event-wide teams
 * otherwise — a member-guest draws its pairings once for the whole
 * tournament, a society redraws every week, and neither should have to know
 * which model the other uses.
 *
 * `match` is REQUIRED, and null where no one match is being priced (the
 * Teams screen, a medal's sides, the tee sheet's pairs). A pair in a league
 * with no fixed venue, or an away tie, names where it played and off which
 * set (`nameMatchVenue`), and the stored result prices the match off that
 * (`recomputeTeamMatch`). The tap card and Score entry read this function
 * WITHOUT it until 8 Dec 2026 and dealt the round's strokes beside a result
 * worked from the match's: 13 against 11 on a foursomes off slopes 136 and
 * 120 (`a-match-on-its-own-tees.audit.test.ts`). A reader of several matches
 * asks `teamsByMatch`, which asks this once per venue.
 */
export async function teamsForStage(
  eventId: string,
  stageId: string,
  format: string,
  allowanceOverride = 0,
  holes = 18,
  weightsOverride: number[] | null | undefined,
  match: MatchVenue | null,
): Promise<PricedTeamView[]> {
  return pricedSides(eventId, stageId, format, allowanceOverride, holes, weightsOverride, match, "as-played");
}

/**
 * `teamsForStage`, saying what the sides are priced FOR. "as-played": sides that play each other are priced as a match
 * (`matchPricing`). "points-board": `teamStandings` counts each side's own card against par, so a round left on points gives
 * no strokes for tees of a higher par there (Rule 6.2b(ii)), whatever its matches are given. The two differ nowhere else.
 */
async function pricedSides(
  eventId: string,
  stageId: string,
  format: string,
  allowanceOverride: number,
  holes: number,
  weightsOverride: number[] | null | undefined,
  match: MatchVenue | null,
  priceFor: "as-played" | "points-board",
): Promise<PricedTeamView[]> {
  // Side handicaps are built from Course Handicaps, not roster Indexes — a
  // foursomes pair off the blues receives different strokes to the same pair
  // off the reds, which is the whole reason tees are rated.
  const [tees, stage, event] = await Promise.all([
    prisma.tee.findMany({
      where: { course: playedOnBy(eventId) },
      include: TEE_CARD,
      orderBy: [{ position: "asc" }],
    }),
    /**
     * THE ROUND, because a side handicap is read out on the tee and has to
     * match the card the round is scored on.
     *
     * This resolved the set through `teeSetupFor` — one `Event.defaultTeeId`
     * for the whole tournament — so the seeded club's evening nine at Ardmore
     * had its pairings priced off Braid Hollow's championship whites, 129/70.8
     * against 96/58.6. A shared ball makes it worse rather than better: one
     * side handicap is the only number the pair receives all round.
     */
    prisma.stage.findUnique({
      where: { id: stageId },
      // `type`, because what a four-ball's own ball plays off depends on whether
      // the round is stroke play or a match — see `round-allowance.ts`.
      select: { holes: true, teeId: true, courseId: true, type: true, scoringBasis: true },
    }),
    prisma.event.findUnique({
      where: { id: eventId },
      select: { defaultTeeId: true, teePolicy: true, ...EVENT_CARD, status: true, completedAt: true },
    }),
  ]);
  // A tournament completed before a shared ball was given these keeps the figures it published.
  const givesThePars = !event || !completedBefore(event, SIDE_PAR_STROKES_FROM);

  const rows = await prisma.team.findMany({
    where: { eventId, OR: [{ stageId }, { stageId: null }] },
    include: {
      members: {
        orderBy: { position: "asc" },
        include: {
          player: {
            select: {
              id: true,
              name: true,
              handicap: true,
              handicapType: true,
              teeId: true,
              // For the ladies' default set — see `teeIdFor`.
              gender: true,
              // Who is actually playing. See `TeamMemberView.withdrawn`.
              status: true,
            },
          },
        },
      },
    },
    orderBy: [{ seed: "asc" }, { createdAt: "asc" }],
  });

  // A round that has its own teams uses only those; falling through to the
  // event-wide set as well would field every pairing twice.
  const use = sidesOfRound(rows, stageId);

  // What this round says its players play off, on top of the tee conversion.
  // The side handicap shown here is the one an organizer reads out on the tee,
  // so it has to answer the same way the round is scored. For ONE MATCH at its own course or tees, as that match is: from
  // the index the round froze, not the figure it froze at its own course (`playersInMatch`).
  const frozen = await roundHandicapRows(eventId, stageId);
  const { players: allMembers, rowOf } = playersInMatch(
    use.flatMap((t) => t.members.map((m) => m.player)),
    (id) => frozen.get(id),
    match,
    courseIdPlayed({ stage: stage ?? null, event: event ?? null }),
  );
  // A side's handicap is read out on the tee, so it has to be the one the
  // player's own flight plays off.
  const flightTee = await flightTeeByPlayer(eventId);
  const courseHcp = roundCourseHandicaps({
    tees,
    players: allMembers,
    // The whole field's, since a round's sides need not hold everybody in it.
    field: await confirmedField(eventId),
    flightTeeOf: flightTee,
    // Match, then round, then event, on the match's course where it names one: the stored result's chain.
    match,
    stage,
    event,
    /**
     * THE CALLER'S hole count, not the stage's, and that is deliberate. Every
     * caller of `teamsForStage` passes one, and some of them know about the
     * nine-hole wrap in a way this function does not. Changing which of the two
     * wins is a separate question from which TEES are read, and this commit
     * answers only the second.
     */
    holes,
  });
  const ownBall = findFormat(format).ball !== "single";
  // The caller's format and allowance, which are the round's or what a screen
  // is previewing; the round's own kind and basis. Sides that play each other are priced as a match, so one left on points
  // still gives the strokes for the pars; a points medal comes back as it is.
  const asStored = { format, type: stage?.type, scoringBasis: stage?.scoringBasis, handicapAllowance: allowanceOverride };
  const pricing = priceFor === "as-played" ? matchPricing(asStored, event) : asStored;

  return use.map((t) => {
    // What each member's ball is priced at — one figure for the side (S7).
    const allowances: number[] = [];
    const members = t.members.map((m) => {
      // The parts and the figure from one calculation: the round's handicap,
      // its allowance, and the strokes for tees of a higher par (Rule 6.2b),
      // where every player plays their own ball.
      const priced = playingHandicapPartsInRound(pricing, rowOf(m.playerId), {
        whole: courseHcp.get(m.playerId) ?? m.player.handicap,
        exact: courseHcp.exact(m.playerId) ?? m.player.handicap,
        parStrokes: courseHcp.parStrokes(m.playerId),
      });
      if (!hasLeftTheField(m.player.status)) allowances.push(priced.allowance);
      return {
      playerId: m.playerId,
      name: m.player.name,
      handicap: priced.resolved.handicap,
      handicapExact: priced.resolved.exact,
      parStrokes: priced.parStrokes,
      playing: ownBall ? priced.playing : null,
      position: m.position,
      // Left the field by EITHER route. This asked for "withdrawn" alone, so a
      // partner the committee had disqualified still priced the side's
      // handicap and still made up its numbers, with no warning beside it.
      withdrawn: hasLeftTheField(m.player.status),
      disqualified: m.player.status === "disqualified",
      };
    });
    // Priced off the players who ACTUALLY PLAY, at their UNROUNDED figures —
    // see `sideHandicapFromPartners`, the one place a side is priced.
    return {
      id: t.id,
      name: t.name,
      seed: t.seed,
      stageId: t.stageId,
      members,
      allowance: allowances[0] ?? effectiveAllowance(format, allowanceOverride, stage?.type),
      playingHandicap: sideHandicapFromPartners(
        members.map((m) => ({
          exact: m.handicapExact,
          withdrawn: m.withdrawn,
          parStrokes: givesThePars ? roundParStrokesOf(rowOf(m.playerId), courseHcp.parStrokes(m.playerId)) : NO_PAR_STROKES,
        })),
        { format, handicapAllowance: allowanceOverride, allowanceWeights: weightsOverride, scoringBasis: pricing.scoringBasis },
      ),
    };
  });
}

/**
 * EACH MATCH'S SIDES, PRICED OFF THE TEES THAT MATCH WAS PLAYED FROM — for a
 * reader of several matches in one round (Score entry's side cards, a cup's
 * card lines).
 *
 * Keyed by the match and not by the side, because a side plays more than one
 * match in a round-robin round (`roundRobinSchedule`), each possibly at its
 * own venue. `teamsForStage` is asked once for the round's own tees and once
 * per other venue named, so the common round costs one call. A match id it
 * was not given reads the round's tees.
 */
export async function teamsByMatch(
  eventId: string,
  stageId: string,
  format: string,
  allowanceOverride: number,
  holes: number,
  weightsOverride: number[] | null | undefined,
  matches: readonly ({ id: string } & MatchVenue)[],
): Promise<(matchId: string) => Map<string, PricedTeamView>> {
  // A match that only KEPT a course and one given it by name read two different rows there, so they are two venues.
  const keyOf = (v: MatchVenue) => (v.teeId || v.courseId ? `${v.teeId ?? ""}|${v.courseId ?? ""}|${v.courseKept ? "kept" : ""}` : "");
  const venues = new Map<string, MatchVenue | null>([["", null]]);
  for (const m of matches) if (keyOf(m) && !venues.has(keyOf(m))) venues.set(keyOf(m), { teeId: m.teeId, courseId: m.courseId, courseKept: m.courseKept });
  const priced = new Map(
    await Promise.all(
      [...venues].map(async ([key, venue]) => {
        const sides = await teamsForStage(eventId, stageId, format, allowanceOverride, holes, weightsOverride, venue);
        return [key, new Map(sides.map((t) => [t.id, t]))] as const;
      }),
    ),
  );
  const venueOf = new Map(matches.map((m) => [m.id, keyOf(m)]));
  return (matchId) => priced.get(venueOf.get(matchId) ?? "")!;
}

/**
 * WHO A SIDE'S HANDICAP IS TAKEN FROM: the partners who actually play — the
 * same set `teamProblems` sizes the side by.
 *
 * Including a withdrawn player anchors a single-ball side (scramble,
 * foursomes, greensomes) to strokes from somebody who never hit a shot, so the
 * net on the board disagreed with the "X has withdrawn" warning beside it. If
 * the whole side withdrew there is no card to score anyway, so it falls back
 * to the full set rather than handicap off nobody.
 *
 * Asked through `sideHandicapFromPartners`, so the Teams screen, the league
 * table and the stored match cannot price one side two ways.
 */
export function partnersWhoPlay<T extends { withdrawn: boolean }>(members: readonly T[]): T[] {
  const playing = members.filter((m) => !m.withdrawn);
  return playing.length > 0 ? playing : [...members];
}

/**
 * A SIDE'S PLAYING HANDICAP FROM ITS PARTNERS — the one place a side is priced.
 *
 * Rules of Handicapping, Appendix C (through `sidePlayingHandicap`), taken of
 * the partners who ACTUALLY PLAY (`partnersWhoPlay`), each at the figure BEFORE
 * any allowance (Rule 6.2a: the allowance is the last step, rounded once).
 *
 * AND THE STROKES FOR TEES OF A HIGHER PAR where the side shares a ball: the
 * average of those same partners', added after the shares (`sideParStrokes`).
 * `parStrokes` is REQUIRED of every partner, as `CourseHandicaps.parStrokes`
 * or what the round froze gives it, and `scoringBasis` says whether the round
 * takes them.
 *
 * `withdrawn` is REQUIRED of every partner, so a caller cannot hand over a list
 * that forgot who left. That is how the stored match came to disagree with the
 * Teams screen and the league table until 2026-11-04: `recomputeTeamMatch`
 * passed every member's figure straight to `sidePlayingHandicap`, so a scramble
 * of three with one partner withdrawn was priced as a three (30/20/10) on the
 * match and as a two (35/15) on the screen beside it.
 *
 * Callers: `teamsForStage` (the Teams screen and the board), `matchSideBalls`
 * (the league table), `recomputeTeamMatch` (the stored match). A sweep in
 * `a-withdrawn-partner-is-not-in-the-stored-match.test.ts` refuses any other
 * call of `sidePlayingHandicap` in the app.
 */
export function sideHandicapFromPartners(
  partners: readonly { exact: number; withdrawn: boolean; parStrokes: number }[],
  round: { format: string; handicapAllowance: number; allowanceWeights?: number[] | null; scoringBasis: string | null | undefined },
): number {
  const playing = partnersWhoPlay(partners);
  return sidePlayingHandicap(
    playing.map((p) => p.exact),
    round.format,
    round.handicapAllowance,
    round.allowanceWeights,
    sideParStrokes(round, playing.map((p) => p.parStrokes)),
  );
}

/**
 * The side's playing handicap for a format.
 *
 * Scrambles use a descending share of each player's handicap rather than a
 * flat percentage of the combined total — a four whose handicaps sum to 72
 * would otherwise be given a wildly different allowance depending on how the
 * percentage was applied. Everything else takes the format's allowance against
 * the combined handicaps, which is how foursomes' 50% is meant to work.
 */
export function sidePlayingHandicap(
  /** Each partner's course handicap, UNROUNDED where there is one — `TeamMemberView.handicapExact`. */
  courseHandicaps: number[],
  format: string,
  allowanceOverride = 0,
  weightsOverride?: number[] | null,
  /** What `sideHandicapFromPartners`, the one caller, adds after the shares. */
  forThePars = NO_PAR_STROKES,
): number {
  const f = findFormat(format);
  // A committee's own split is the most specific thing they can say, so it
  // wins: it is only ever settable on formats that use one, and a club that
  // has typed "55 / 45" has said something a single percentage cannot.
  const committee = committeeSplitInForce(format, weightsOverride, courseHandicaps.length);
  if (committee) return sideHandicap(courseHandicaps, 0, committee, forThePars);
  // A flat override replaces the whole scheme, including the scramble
  // weights: a committee that says "40%" means 40% of the combined handicaps,
  // not 40% layered on top of a descending table they never mentioned.
  if (allowanceOverride > 0) return sideHandicap(courseHandicaps, allowanceOverride, undefined, forThePars);
  // A format that declares per-player shares (greensomes' 60/40) is scored by
  // that split, not by a flat percentage of the combined handicaps — applying
  // `allowance` here instead would hand the side far too many shots.
  const declared = f.weightsBySideSize?.[courseHandicaps.length];
  if (declared) return sideHandicap(courseHandicaps, 0, declared, forThePars);
  if (/scramble/i.test(f.name)) {
    const weights =
      courseHandicaps.length >= 4 ? SCRAMBLE_WEIGHTS_4 : courseHandicaps.length === 3 ? SCRAMBLE_WEIGHTS_3 : SCRAMBLE_WEIGHTS_2;
    return sideHandicap(courseHandicaps, 0, weights, forThePars);
  }
  return sideHandicap(courseHandicaps, f.allowance, undefined, forThePars);
}

/**
 * The allowance actually in force for a round, and the one recommended for it.
 * They live in `round-allowance.ts`; exported from here as they always were,
 * because a dozen readers ask here.
 */
export { effectiveAllowance, recommendedAllowance };

/**
 * How many partners' scores count on each hole — in `round-allowance.ts` since
 * S7, because a Best Ball side's allowance is worked from it, and exported from
 * here as it always was.
 */
export { effectiveCountBest };

export interface TeamProblem {
  teamId: string;
  teamName: string;
  problem: string;
}

/**
 * Sides that can't play the round as configured.
 *
 * Surfaced before a round starts rather than at scoring time, because a
 * three-player scramble discovered on the first tee is an organizer's problem
 * and a three-player scramble discovered on Saturday morning is a crisis.
 *
 * `countBest` is the round's count as it is played (`effectiveCountBest`), and
 * REQUIRED, so the screen cannot forget to ask it: a side whose players still
 * playing are fewer than the scores that count on each hole has no score for
 * any hole (`matchHolesOffTheLow`, FA1 and FA1d) and loses every hole of a
 * match — which "has 2 players" alone, on a side of three counting three, never
 * said.
 */
export function teamProblems(teams: TeamView[], format: string, countBest: number): TeamProblem[] {
  const { min, max } = sideSizeRange(format);
  const problems: TeamProblem[] = [];
  for (const t of teams) {
    /**
     * A WITHDRAWN PLAYER IS NOT A PLAYER, and this counted them.
     *
     * The ordinary last-minute change: somebody pulls out on the morning and
     * the committee substitutes from the reserves or sends the side out short.
     * `removeSignup` marks them `withdrawn` and leaves the draw alone, which is
     * right — but this function is the one that exists to tell a committee a
     * side is not right, and it could not see it. A pair reduced to one read
     * as a complete pair, so nothing on the Teams screen said anything and the
     * side went out unnoticed.
     *
     * Reported SEPARATELY from being short, because they are different jobs
     * for the committee: "has 1 of 2 players" is a draw that was never
     * finished, and this is a draw that was finished and has since changed.
     */
    // Said separately for each way out: the committee did one of these
    // itself, and is owed the right word for it.
    for (const ruled of [false, true]) {
      const gone = t.members.filter((m) => m.withdrawn && !!m.disqualified === ruled);
      if (gone.length === 0) continue;
      const names = gone.map((m) => m.name).join(" and ");
      const what = ruled
        ? gone.length === 1 ? "has been disqualified" : "have been disqualified"
        : gone.length === 1 ? "has withdrawn" : "have withdrawn";
      problems.push({ teamId: t.id, teamName: t.name, problem: `${names} ${what} — substitute or play short` });
    }

    // Size is judged on who is actually playing: a pair whose partner has
    // withdrawn IS one short, and saying so is the point of this function.
    const n = t.members.filter((m) => !m.withdrawn).length;
    if (n < min) {
      problems.push({
        teamId: t.id,
        teamName: t.name,
        problem: n === 0 ? "has no players" : `has ${n} of ${min} players`,
      });
    } else if (n > max) {
      problems.push({ teamId: t.id, teamName: t.name, problem: `has ${n} players, more than ${max}` });
    }
    // Fewer playing than the scores that count: in a match, no score for any hole without a
    // substitute. Nobody left is said above ("has no players").
    if (n > 0 && n < countBest) {
      problems.push({
        teamId: t.id,
        teamName: t.name,
        problem: `has ${n === 1 ? "1 player" : `${n} players`} for the ${countBest} scores that count on each hole — substitute, or in a match it has no score for any hole`,
      });
    }
  }
  return problems;
}

/** Players entered in the tournament who aren't on any side for this round. */
export async function unassignedPlayers(
  eventId: string,
  teams: TeamView[],
): Promise<{ id: string; name: string; handicap: number }[]> {
  const taken = new Set(teams.flatMap((t) => t.members.map((m) => m.playerId)));
  const players = await prisma.player.findMany({
    where: { eventId, status: "confirmed" },
    select: { id: true, name: true, handicap: true },
    orderBy: { seed: "asc" },
  });
  return players.filter((p) => !taken.has(p.id));
}

export interface TeamStanding {
  teamId: string;
  name: string;
  members: string[];
  /**
   * The same members, by id — so a screen can ask "is this side mine?".
   *
   * Names are for reading and ids are for deciding: two members of a club can
   * share a name, and every score guard in this app links a person by id or by
   * registration email for exactly that reason. A player's own Today screen
   * needs to find their side, and finding it by name would put somebody else's
   * result on their phone.
   */
  memberIds: string[];
  /**
   * WHAT EACH MEMBER PLAYS OFF, in `members` order, where every player plays
   * their own ball (four-ball, best ball, a shamble): `TeamMemberView.playing`,
   * the round's allowance of the exact course handicap, rounded once. Null for a
   * member of a side that shares one ball, and empty when the side has nobody.
   * The board prints these and not `playingHandicap` for such a round, because
   * no side plays off a combined figure there (backlog J23).
   */
  memberPlaying: (number | null)[];
  /** The side's own handicap. A real figure only for a SHARED ball; on a two-ball round nobody plays off it. */
  playingHandicap: number;
  /** What a net tie is counted back by fractions of, for a side playing one ball (`netCountbackMethodOn`); null reads its net hole by hole. */
  countbackHandicap?: number | null;
  gross: number;
  net: number;
  points: number;
  /** Holes BEGUN, any ball holed: the live "thru", and "has this side started". Never "is it done" (`cardIn`). */
  played: number;
  /** Holes with every ball the side's score is made of (`sideCardState`); below `played` on a best-two round part-way. */
  complete?: number;
  /** Holes the side has no score on yet, in no total (`sideCardState`). Said beside the figures (`holesNotCountedWords`). */
  notCounted?: number[];
  /** Nothing more is coming on this card (`sideCardState`). `teamStandings` always sets it; absent claims nothing. */
  cardIn?: boolean;
  /**
   * THE SIDE HAS NO SCORE FOR THE ROUND (`sideHasNoScore`, 12 Dec 2026): strokes, no more to come, and a hole it has
   * no score on (Rule 3.3c; Rule 23.2b). It holds no place and no total, so `grossKnown`, `netKnown` and `parKnown`
   * are all false with it and every screen prints its dash; a total of seventeen holes is not a score beside eighteen.
   */
  noScore?: boolean;
  toPar: number;
  /**
   * WHAT THE CARD COULD NOT SAY (P44-B1b; `TeamCard`). `parKnown`: `toPar` is a true figure on the round's
   * basis (every returned hole has a par and, on a net basis, a net) and a screen shows "–" when false.
   * `netKnown`: `net` covers every returned hole. `pointsKnown`: `points` does. A gross round does not
   * need `netKnown`; a pars-only card legitimately has it false there.
   */
  parKnown?: boolean;
  netKnown?: boolean;
  pointsKnown?: boolean;
  /** `gross` covers every returned hole; absent is known. */
  grossKnown?: boolean;
  /**
   * The figure this round is RANKED on is complete: points on a Stableford round, to-par on the others (on a
   * net basis, only with `netKnown`). A side with `ranked` false is never ordered or placed on its partial
   * total: it follows the sides that are known, with no place (uncarded-course ruling, 5 Dec 2026, B1: "fail
   * CLOSED ... Never a default"; the sinks "treat cardIncomplete as not final").
   */
  ranked?: boolean;
  /**
   * THE SIDE'S PLACE, decided here and printed as it is: level on the round's
   * figure AND level on countback (last nine, six, three, then the last hole,
   * on the side's own card and the round's basis) shares it; anything else
   * does not. Null for a side with no card. Every board, sheet and Today screen
   * reads this rather than numbering the sides itself — six of them did, off
   * the figure alone, so a team board shared a place the individual board
   * would have separated (Ajay's ruling of 2026-09-26: boards print the
   * countback place). `a-side-is-placed-by-countback.audit.test.ts`.
   */
  place: number | null;
}

/**
 * Standings for a team round.
 *
 * Ranks sides rather than players, which is the whole point — in a scramble
 * nobody has an individual score to rank, and in a four-ball an individual
 * score is only half the story.
 *
 * Sides that haven't returned anything sort last rather than tying for first
 * on a gross of zero, which is what a naive ascending sort would do.
 */
export async function teamStandings(
  eventId: string,
  stageId: string,
  format: string,
  pars: number[],
  strokeIndex: number[],
  basis: string,
  allowanceOverride = 0,
  weightsOverride?: number[] | null,
  countBestOverride = 0,
): Promise<TeamStanding[]> {
  const rows = await teamStandingsWithCards(eventId, stageId, format, pars, strokeIndex, basis, allowanceOverride, weightsOverride, countBestOverride);
  return rows.map(({ holes: _holes, ...r }) => r);
}

/**
 * `teamStandings`, with each side's card as it was COUNTED, hole by hole —
 * the side's score and whose ball it was (`TeamHole.playerId`). The final
 * report draws the winning side's card from it (2026-10-23), so the picture
 * is the board's own counting, not a second one.
 */
export async function teamStandingsWithCards(...round: SideRoundArgs): Promise<Array<TeamStanding & { holes: TeamHole[] }>> {
  return (await sidesPlaced(...round)).rows;
}

type SideRoundArgs = Parameters<typeof sidesPlaced>;

/**
 * The same, with the first place any sides are level for: what the Make results final box asks about where this one round
 * is the tournament (`sidesFinish`). A play-off recorded over this round is already in the places (`settleSides`), so every
 * board, phone and sheet that reads them follows it.
 */
export async function sidesPlaced(
  eventId: string,
  stageId: string,
  format: string,
  pars: number[],
  strokeIndex: number[],
  basis: string,
  allowanceOverride = 0,
  weightsOverride?: number[] | null,
  countBestOverride = 0,
): Promise<{ rows: Array<TeamStanding & { holes: TeamHole[] }>; firstPlace: FirstPlace | null }> {
  const f = findFormat(format);
  const [teams, cards, stageRow] = await Promise.all([
    // The card's own length. This passed a hard 18 until 2026-08-09, which
    // priced a nine-hole team round off eighteen-hole handicaps.
    // A medal's sides: no one match is priced here.
    pricedSides(eventId, stageId, format, allowanceOverride, holesPlayed(pars.length), weightsOverride, null, "points-board"),
    prisma.teamScorecard.findMany({ where: { eventId, stageId } }),
    // How the committee said this round is written down — read HERE, at the
    // sink, so none of the eight callers can forget it (`oneCardPerSide`).
    // And the round's TYPE, for the allowance: a four-ball is 85% at stroke
    // play and 90% in a match.
    // Its length, and whether the cards are RETURNED (the round closed, or the
    // tournament completed): for who has a score at all (`sideHasNoScore`) and
    // for the countback's reading of a blank.
    prisma.stage.findFirst({
      where: { id: stageId, eventId },
      select: { scoreInput: true, type: true, holes: true, closedAt: true, event: { select: { status: true, completedAt: true, createdAt: true, firstPlacePlayoffs: true } } },
    }),
  ]);
  // An event completed before the line keeps the places it was published on (`boardRulesFor`, ruling 1).
  const rules = stageRow ? boardRulesFor(stageRow.event) : "corrected";
  /**
   * ONE CARD FOR THE SIDE ON A TWO-BALL ROUND (2026-10-10): the committee's
   * choice on a gross four-ball. The card holds the side's counted score per
   * hole, so it is read as one ball off no handicap — the option exists only
   * on gross — against par for every ball that counts.
   */
  const sideCardOnTwoBalls = f.ball !== "single" && oneCardPerSide(format, stageRow?.scoreInput, basis);
  const countBest = effectiveCountBest(format, countBestOverride);

  const parse = (s: string): (number | null)[] => {
    try {
      return JSON.parse(s) as (number | null)[];
    } catch {
      return [];
    }
  };

  /**
   * WHO HAS A SCORE FOR THE ROUND, decided here once for every reader (12 Dec 2026). A CLOSED gross scramble put a
   * side with seventeen holes 1st on 65 while the round line named the 71; a best-two side with one ball at a hole
   * was added up a ball short and could win. `side-card.ts` holds the rule and its Rules of Golf.
   */
  const sideRound = {
    type: stageRow?.type ?? "",
    format,
    scoringBasis: basis,
    scoreInput: stageRow?.scoreInput,
    countBest: countBestOverride,
    holes: stageRow?.holes ?? pars.length,
  };
  const stateOf = new Map(
    teams.map((t) => [
      t.id,
      sideCardState(
        sideRound,
        t.members.map((m) => ({ playerId: m.playerId, left: m.withdrawn })),
        cards.filter((c) => c.teamId === t.id).map((c) => ({ playerId: c.playerId, strokes: parse(c.strokes) })),
      ),
    ]),
  );
  const cardsReturned = stageRow?.closedAt != null || stageRow?.event.status === "completed";
  const missedARoundPlayed = stageRow?.closedAt != null && [...stateOf.values()].some((s) => s.begun > 0);

  const rows = teams.map((t) => {
    const own = cards.filter((c) => c.teamId === t.id);
    const state = stateOf.get(t.id)!;
    const roundWithoutAScore = sideHasNoScore(sideRound, state, { cardsReturned, missedARoundPlayed, rules });
    const card =
      f.ball === "single"
        ? singleBallTeamCard(
            parse(own.find((c) => c.playerId === "")?.strokes ?? "[]"),
            pars,
            t.playingHandicap,
            strokeIndex,
          )
        : sideCardOnTwoBalls
          ? singleBallTeamCard(
              parse(own.find((c) => c.playerId === "")?.strokes ?? "[]"),
              pars.map((p) => p * Math.max(1, countBest)),
              0,
              strokeIndex,
            )
          : aggregateTeamCard(
              t.members.map((m) => ({
                playerId: m.playerId,
                strokes: parse(own.find((c) => c.playerId === m.playerId)?.strokes ?? "[]"),
                courseHandicap: m.handicapExact,
                parStrokes: m.parStrokes,
              })),
              pars,
              strokeIndex,
              // The side's own figure (a Best Ball side by its shape, S7).
              t.allowance,
              countBest,
              basis.trim().toLowerCase() === "gross" ? "gross" : "net",
              ballsAHoleNeeds(sideRound, t.members.length, rules),
            );
    // Holes begun and none of them a score for the side yet: its figures are of no holes, not level par.
    const noScore = roundWithoutAScore || (card.played > 0 && card.counted === 0);
    // The to-par is a true figure on a net basis only if the net was worked on every returned hole.
    const toParKnown = card.parKnown && (basis.trim().toLowerCase() === "gross" || card.netKnown);
    return {
      teamId: t.id,
      name: t.name,
      members: t.members.map((m) => m.name),
      memberIds: t.members.map((m) => m.playerId),
      // A partner who has left the field (withdrawn, or disqualified) plays off
      // nothing: the board lists the figures of who actually plays.
      memberPlaying: t.members.map((m) => (m.withdrawn ? null : m.playing)),
      playingHandicap: t.playingHandicap,
      countbackHandicap: stageRow && netCountbackMethodOn(stageRow.event, format) === "fractions" ? t.playingHandicap : null,
      gross: card.grossTotal,
      net: card.netTotal,
      points: card.pointsTotal,
      played: card.played,
      complete: state.complete,
      cardIn: state.cardIn,
      notCounted: rules === "corrected" ? state.notCounted : [],
      noScore: roundWithoutAScore,
      parKnown: toParKnown && !noScore,
      netKnown: card.netKnown && !noScore,
      pointsKnown: card.pointsKnown,
      grossKnown: card.grossKnown && !noScore,
      /**
       * THE TO-PAR OF THE FIGURE THIS BOARD IS RANKED ON.
       *
       * `aggregateTeamCard` and `singleBallTeamCard` both return
       * `grossTotal - parPlayed`, so this column was the GROSS to-par on a
       * board sorted by NET — which means the column cannot be read downward,
       * and two sides level on net print different numbers. Measured on the
       * seeded club's Invitational foursomes, 2026-09-22:
       *
       *     Nkechi & Rafe    gross 31   net 28   shown -1
       *     Kwame & Greta          32       28   shown  E
       *     Toby & Dilip           36       35   shown +4
       *     Hattie & Gordon        37       35   shown +5
       *
       * It is the same defect `ranked-score.ts` records for the individual
       * board (#557) and fixed there; the team board never went through it.
       *
       * FIXED IN THE ENGINE RATHER THAN IN THE TABLE, because `teamStandings`
       * has EIGHT callers — the console board, `/live`, Reports, the week
       * sheet, the tournament result and three player screens — and a rule
       * applied in one of them is a rule the other seven disagree with. It is
       * also the only place that knows the basis, since it is the thing that
       * sorted the rows.
       *
       * The NEGATIVE test is deliberate: `scoringBasis` accepts more values
       * than gross/net, and every one of the others is scored off handicap
       * strokes, so an unknown value takes the net branch. CLAUDE.md records
       * the afternoon a tidier `isNetBasis` silenced the stableford rounds.
       */
      toPar: toParOnBasis(
        { toPar: card.toPar, gross: card.grossTotal, net: card.netTotal, parKnown: toParKnown },
        // The NEGATIVE test is deliberate: `scoringBasis` accepts more values
        // than gross/net and every other one is scored off handicap strokes,
        // so an unknown value takes the net branch. CLAUDE.md records the
        // afternoon a tidier `isNetBasis` silenced the stableford rounds.
        basis.trim().toLowerCase() !== "gross",
      ),
      holes: card.holes,
    };
  });

  /**
   * RANKED ON WHAT THE ROUND IS ACTUALLY DECIDED ON, which for a year meant
   * "points if Stableford, otherwise net" — with no gross branch at all.
   *
   * A gross team round is an ordinary thing: a scratch Am-Am, a club's gross
   * scramble. Every one of them was ordered by NET while its own screens said
   * "gross strokes" at the top, so the side with the lowest gross was not the
   * side printed first. Read off the seeded festival's gross scramble on
   * 2026-09-20: 69, 71, 70, 72 down the page, in net order.
   *
   * `compareTeamRows` reads the round's basis the way the individual boards
   * do — relative to par while the round is on — so a gross team round and a
   * gross medal agree about which way is winning, at every hole.
   */
  const order = weekBasis(basis, format);
  // The side's card on the round's basis, hole by hole, for the countback: a
  // hole nobody holed out on is null, so a card cut short cannot be counted back.
  const cb = (r: (typeof rows)[number]) => sideCountbackCard(order, r.teamId, r.holes, r.countbackHandicap);
  // The cards read as every other board reads them (`countbackOnBoard`, 9 Dec 2026, #1653), from the same facts as
  // the round's winner line and the league night: on a STANDARD Stableford round whose cards are in (the round
  // closed, or the event completed) a hole nobody on the side holed out is 0 points at every step (Rule 21.1b);
  // while the round is live the same blank may be a hole not yet played, so it reads open; Modified Stableford
  // reads open, as its board does. Read open whatever the round, a closed team Stableford tie with a back-nine
  // blank was shared here and decided on the round line beside it.
  const cbOn = countbackOnBoard({
    basis: order,
    modified: standingsUnit(format, basis) === "modified Stableford points",
    cardsReturned,
    rules,
  });
  const countback = (a: (typeof rows)[number], b: (typeof rows)[number]) =>
    countbackCompare(cb(a), cb(b), pars.length, cbOn);
  // A SIDE IS NEVER RANKED ON A PARTIAL FIGURE (P44-B1b): one whose ranked figure cannot be worked (a net
  // round with a returned hole the strokes cannot be placed on, a Stableford round with a hole scoring
  // nothing for want of a par) follows the sides that are known, with no place, rather than topping the
  // board on fewer holes' strokes. So does a side with no score for the round (`noScore`), by the same flag.
  const rankedOn = (r: (typeof rows)[number]) => rankedFigureKnown(order, r);
  const sorted = rows.sort((a, b) => {
    // A side with no card yet has nothing to rank, and a gross of zero would
    // otherwise put it top.
    if (a.played === 0 !== (b.played === 0)) return a.played === 0 ? 1 : -1;
    if (rankedOn(a) !== rankedOn(b)) return rankedOn(a) ? -1 : 1;
    if (!rankedOn(a)) return a.name.localeCompare(b.name);
    return compareTeamRows(order, a, b, rules) || a.name.localeCompare(b.name);
  });
  // Level on the figure: the countback, placed as the individual board places it.
  const holdsPlace = (r: (typeof rows)[number]) => r.played > 0 && rankedOn(r);
  const placed = [
    ...placesOnCountback(sorted.filter(holdsPlace), (a, b) => compareTeamRows(order, a, b, rules) === 0, countback, rules),
    ...sorted.filter((r) => !holdsPlace(r)).map((row) => ({ row, place: null })),
  ].map(({ row, place }) => ({ ...row, ranked: rankedOn(row), place }));
  return settleSides({
    rows: placed,
    idOf: (r) => sideIdOf(r.memberIds),
    level: (a, b) => compareTeamRows(order, a, b, rules) === 0,
    score: (r) => figureOnBasis(order, r),
    roundIds: [stageId],
    facts: readPlayoffs(stageRow?.event.firstPlacePlayoffs),
  });
}

/**
 * A ROUND ROBIN OF TEAM MATCHES, RANKED ON THE MATCHES.
 *
 * The sibling of `teamStandings` and the one a HEAD-TO-HEAD team round wants:
 * that function ranks sides on their cards, which is right for a better-ball
 * medal and throws away every result in a round of matches. Measured on a
 * four-ball round robin — the side that won 10&8 placed second, behind the
 * side with the lower stroke total.
 *
 * All the golf is borrowed. `teamMatchStandings` aggregates, `pairingPoints`
 * decides what a match is worth, and both were already in the app. What this
 * adds is the reading of rows and the names.
 *
 * THE SYSTEM IS THE CLUB'S WHERE THEY HAVE CHOSEN ONE. Ajay's ruling: "go with
 * what other golf club do and what is the standard (plus customization)". The
 * standard is one point a win and a half each for a half — what
 * `league-meeting.ts` calls the simplest — and a club that has set
 * `leaguePoints` has already said how it counts match points, so that answer
 * is honoured rather than a second setting being invented for it.
 */
export interface TeamMatchRow extends TeamMatchStanding {
  name: string;
  members: string[];
  /** Who is on the side, by id, in `members` order — a screen finds its own side by id, never by name. */
  memberIds: string[];
}

export async function teamMatchBoard(
  eventId: string,
  stageId: string,
  format: string,
  allowanceOverride = 0,
  holes = 18,
  weightsOverride?: number[] | null,
): Promise<TeamMatchRow[]> {
  const [teams, matches, event, stage] = await Promise.all([
    // Names and members for the standings, from results already stored: no strokes are dealt here.
    teamsForStage(eventId, stageId, format, allowanceOverride, holes, weightsOverride, null),
    prisma.match.findMany({
      where: { eventId, stageId, NOT: { teamAId: "" } },
      select: { teamAId: true, teamBId: true, holes: true, scoreStatus: true, forfeitedBy: true, absentSide: true, resultOnly: true },
    }),
    prisma.event.findUnique({
      where: { id: eventId },
      select: { leaguePoints: true, leagueMatchBonus: true, leaguePairs: true, status: true, completedAt: true, tiebreakers: true },
    }),
    prisma.stage.findFirst({ where: { id: stageId, eventId }, select: { id: true, holes: true, closedAt: true, teeSheet: true } }),
  ]);
  const roundClosed = stage?.closedAt != null;
  const completion = event ?? { status: "", completedAt: null };
  const rule = leagueHolesRuleFor(completion);
  const sheet = parseTeeSheet(stage?.teeSheet ?? "");
  const onSide = new Map(teams.map((t) => [t.id, t.members.map((m) => m.playerId)]));

  // A result in dispute is held off the board (`onBoard`, domain/board-hold.ts).
  const pairings = matches.map((m) =>
    teamMatchPairingFromRow(onBoard(m), {
      wentOff: startHoleOfMatch(sheet, [...(onSide.get(m.teamAId) ?? []), ...(onSide.get(m.teamBId) ?? [])]),
      roundClosed,
      rule,
      weekHoles: holes,
      event: completion,
    }),
  );

  const system = isLeaguePointsSystem(event?.leaguePoints) ? event.leaguePoints : "match";
  // A league pair with nobody put up against it wins, here as in the clubs' table.
  const unopposed =
    event && stage && isLeaguePointsSystem(event.leaguePoints)
      ? await unopposedThisWeek(eventId, stage, event, { system, matchBonus: event.leagueMatchBonus })
      : [];
  const rows = teamMatchStandings(
    teams.map((t) => t.id),
    pairings,
    // The committee's own steps, as its players' and its clubs' tables follow them.
    event ? pairsTableChain(event, tiebreakersFrom(event.tiebreakers)) : [],
    system,
    // The club's own bonus, as the league table pays it: this table read the standard two whatever the club had set.
    rule === "whole-card" ? undefined : event?.leagueMatchBonus,
    unopposed.filter((u) => u.counts),
  );
  const byId = new Map(teams.map((t) => [t.id, t]));
  return rows.map((r) => ({
    ...r,
    name: byId.get(r.teamId)?.name ?? "",
    members: byId.get(r.teamId)?.members.map((m) => m.name) ?? [],
    memberIds: byId.get(r.teamId)?.members.map((m) => m.playerId) ?? [],
  }));
}

/**
 * Draw sides automatically, pairing strongest with weakest.
 *
 * A snake draw keeps sides comparable, which is what a charity day or a
 * member-guest actually wants — random sides in a field with a 25-shot spread
 * produce a winner decided at registration rather than on the course.
 */
export function snakeDraw<T extends { id: string; handicap: number }>(
  players: T[],
  sideSize: number,
  /**
   * What sizes this format will actually accept, when it accepts a range.
   *
   * Defaults to exactly `sideSize`, which is what every caller meant before
   * this existed and leaves their behaviour unchanged.
   *
   * WHY THE DRAW NEEDS IT. Sides are filled round-robin, so they end up within
   * one of each other and the smallest is `floor(n / sideCount)`. With
   * `sideCount = ceil(n / sideSize)` that lands BELOW the format's minimum
   * whenever the remainder is small — and the app then reports the side it
   * just drew as broken:
   *
   *     Best Ball, 3 players -> [1, 2]   "Team 1 has 1 of 2 players"
   *     Best Ball, 5 players -> [1, 2, 2]
   *
   * Best ball is playable 2 to 4, so three players are one perfectly ordinary
   * side of three. The draw had no way to know that, because it was only ever
   * told one number.
   *
   * It is NOT always avoidable, and must not pretend otherwise: four-ball and
   * foursomes are exactly two a side, so an odd field has no legal shape at
   * all and somebody genuinely has no partner. Where no side count works, this
   * falls back to the old answer and leaves `teamProblems` to say so — which
   * is the app being right rather than the app being quiet.
   */
  range?: { min: number; max: number },
): T[][] {
  const ordered = [...players].sort((a, b) => a.handicap - b.handicap);
  const min = range?.min ?? sideSize;
  const max = range?.max ?? sideSize;

  /**
   * The most sides that keeps every one of them inside the range.
   *
   * Counting DOWN from the ideal rather than up, so a format that fits its
   * preferred size exactly keeps it: 16 players at 4 a side still draws four
   * fours, because that is the first count tried and it is already legal.
   */
  let sideCount = Math.ceil(ordered.length / sideSize) || 0;
  for (let k = sideCount; k >= 1; k -= 1) {
    const smallest = Math.floor(ordered.length / k);
    const largest = Math.ceil(ordered.length / k);
    if (smallest >= min && largest <= max) {
      sideCount = k;
      break;
    }
  }
  if (sideCount === 0) return [];
  const sides: T[][] = Array.from({ length: sideCount }, () => []);
  ordered.forEach((p, i) => {
    const row = Math.floor(i / sideCount);
    const col = i % sideCount;
    // Alternate direction each pass, so the best player and the weakest end up
    // together rather than all the low handicaps landing on side one.
    sides[row % 2 === 0 ? col : sideCount - 1 - col].push(p);
  });
  return sides;
}
