import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TeamStandingsTable } from "@/components/TeamLeaderboard";
import { tournamentTerms } from "@/lib/rules";
import { recommendedAllowance, parStrokesApply, playingHandicapInRound, matchPricing } from "@/lib/round-allowance";
import { describe, it, expect } from "vitest";
import { readSource } from "./source";
import {
  DEFAULT_INPUT,
  FORMAT_NAMES,
  declaredInput,
  entryModeFor,
  findFormat,
  inputChoices,
  isManualFormat,
  isPlayable,
  isStrokeScored,
  needsTeams,
  resolveScoreInput,
  sideSizeRange,
  GOLF_FORMATS,
} from "@/lib/formats";
import { sideHandicap, aggregateTeamCard, singleBallTeamCard, matchHolesOffTheLow } from "@/lib/domain/team";
import { matchSideBalls } from "@/lib/services/match-side-balls";
import { matchPlayCard } from "@/lib/services/course-resolution";
import { STAGE_TYPES, generatesPairings, isPlayingRound, stageTypeInfo, roundIsStroke, isHeadToHead, boardKindForRound } from "@/lib/stage-types";
import {
  LEADERBOARD_VISIBILITY,
  SCORE_ENTRY_BY,
  SCORE_ENTRY_WINDOW,
  SCORE_APPROVAL,
  ATTEST_BY,
  PLAYER_ACCESS,
  cleanSettings,
  DEFAULT_SETTINGS,
  canSeeLeaderboard,
  isLeaderboardPublic,
  canEnterScores,
  canPlayerSavePartial,
  allowsAutoConfirm,
  canApproveScores,
  usesAccessCodes,
  readTeePolicy,
  type TournamentSettings,
} from "@/lib/tournament-settings";
import type { Role } from "@/lib/roles";
import { bracketSizeFor, buildBracket, seedOrder, drawBrackets, knockoutProgress, plateField, bracketFinishOrderAll, flightKind, type DrawSeat } from "@/lib/domain/bracket";
import { planFlights, proposeShapes } from "@/lib/domain/bracket-flights";
import { laterTieHold, type Draws } from "@/lib/domain/knockout-ties";
import { drawAskedWords, drawStillHolds } from "@/lib/domain/bracket";
import { tieStillHolds } from "@/lib/domain/knockout-play-by";
import { drawnAsSeen } from "@/lib/domain/drawn-as-seen";
import { knockoutHasBeenPlayed, playedAtAll, reportedTies } from "@/lib/services/knockout-result";

/** The refusal in words, or null: what the server says where the press was. */
const laterTieRefusal = (...a: Parameters<typeof laterTieHold>) => laterTieHold(...a)?.said ?? null;
import { playsOffForThird, resolveThirdPlace } from "@/lib/domain/third-place";
import { flightCountFor, formGroups } from "@/lib/domain/grouping";
import { groupByStandings, positionLookup, shotgunOverWarning, startSlots } from "@/lib/domain/draw";
import { dealSeed, seededRandom } from "@/lib/domain/seeded-random";
import { aCutWasMadeBeforeTheKnockout, drawIsShortWords, flightsAsTheCutStands, whoMayBeDrawn } from "@/lib/domain/who-may-be-drawn";
import {
  survivorCount,
  survivors,
  nextRoundFlights,
  strokeCutOutcome,
  roundRobinCutOutcome,
  CUT_TIE_RULES,
  type CutLineRow,
  type CutCandidate,
  type CutRule,
  type NextRoundFlight,
} from "@/lib/domain/cut";
import { aggregateStats, rankPlayers, computeStandings } from "@/lib/domain/standings";
import { lowerIndexAfter } from "@/lib/domain/lower-index";
import { onBoard } from "@/lib/domain/board-hold";
import { cardRoundFeeding, resolveSingleMatch, standingHeldBy, type FeedingRound, type SingleMatchRule } from "@/lib/domain/single-match";
import { cutCannotBeMade, cutChangesCompetitors, cutFeederOf, cutAfterRound, cutHasBeenMade, tableCutWaits } from "@/lib/domain/cut-ready";
import { countbackCardsFor, cardForStage } from "@/lib/services/course-resolution";
import { entryModesFor, type MatchEntryMode } from "@/lib/domain/match-entry";
import { matchCardFinished, matchStrokeCards, type MatchForCards } from "@/lib/domain/match-cards";
import { aggregateStroke, isRanked, netOf, noReturnRound, type StrokeCard } from "@/lib/domain/stroke-agg";
import { closedRoundsNotReturned } from "@/lib/domain/rounds-returned";
import { holesToComplete } from "@/lib/domain/completed-round";
import { deriveNetHoles, matchIsOver, resolveMatch } from "@/lib/domain/match";
import { noResult } from "@/lib/domain/clear-scores";
import { holeStrokesReceived, stablefordPointsForHole, allocationHoles } from "@/lib/domain";
import { countbackBetween, countbackCardOn, countbackCompare, countbackOnBoard, type RankingBasis as RankingBasisForTest } from "@/lib/domain/stroke-countback";
import { placesOnCountback } from "@/lib/domain/round-competition";
import { settleFirstPlaces, settleSides, sideIdOf } from "@/lib/domain/first-place";
import {
  handicapToFreeze,
  isReturnedCard,
  resolveRoundHandicap,
  roundHandicapKey,
} from "@/lib/domain/round-handicap";
import { playingHandicapFrom, courseHandicapMap, teeIdFor, courseHandicapExact, courseHandicap, roundPlayingHandicap } from "@/lib/domain/handicap";
import { teeRatingsOf, type TeeWithCard } from "@/lib/services/handicaps";
import { TEE_POLICY } from "@/lib/tournament-settings";
import { teeAfterVenue } from "@/lib/domain/venue";
import {
  effectiveAllowance,
  snakeDraw,
  teamProblems,
  type TeamView,
} from "@/lib/services/teams";
import * as leagueMeeting from "@/lib/domain/league-meeting";
import { leagueHolesRuleFor, LEAGUE_POINTS_SYSTEMS, DEFAULT_MATCH_BONUS } from "@/lib/domain/league-meeting";
import { LEAGUE_POINTS_TO_CLOSEOUT_FROM, MATCH_ENDINGS_FROM, MATCH_PLAY_ORDER_FROM, MATCH_PRICING_FROM } from "@/lib/domain/rule-dates";
import { matchStartsIn } from "@/lib/domain/match-start";
import { pairingCard, pairingHolesWon, pairingPoints } from "./pairing-card";
import { orderClubs, type ClubRecord, type HeadToHead } from "@/lib/domain/league-order";
import { clubsUnderWay as lwUnderWay, leagueWeekMeetings as lwMeetings, meetingsToDraw as lwToDraw } from "@/lib/domain/league-draw";
import { placesByValue } from "@/lib/domain/flight-places";
import { DEFAULT_SCORING } from "@/lib/domain/types";
import type { HoleResult, Match, Player } from "@/lib/domain/types";
import type { BracketView } from "@/lib/domain/bracket";
import { tournamentStatus, drawFacts, addRoundLockOf, locksFor, lockFactsOf, type Family, type TournamentFacts } from "@/lib/domain/tournament-status";
import { FAMILY_FIXTURES as STATUS_FAMILIES, launched as launchedFacts } from "@/lib/domain/__tests__/tournament-facts-fixtures";
import { fieldChangeAllowed, fieldFactsOf, fieldStepOf, partOf, type FieldChange, type FieldStep, type FieldVerdict } from "@/lib/domain/field-change";
import { teeSheetChangeAllowed, teeSheetStepOf, toldCount, type TeeSheetChangeAsk, type TeeSheetStep } from "@/lib/domain/tee-sheet-change";
import type { TeeSheet } from "@/lib/domain/tee-sheet";
import { acrossRounds, handicapMoves, roundChangeAllowed, roundStepOf, teesFrozenWords, type RoundChangeAsk, type RoundChangeRound, type RoundStep, type RoundVerdict } from "@/lib/domain/round-change";
import { formatFitsRound } from "@/lib/domain/round-choices";
import { needsCommitteeFigure } from "@/lib/domain/committee-figure";
import { defaultTeeFor } from "@/lib/domain/venue";
import { teeForPlay, teeViewsOf, roundCourseHandicaps, rosterTeeId, teesForRoster } from "@/lib/services/handicaps";
import { divisionFiguresOf, type DivisionRound } from "@/lib/services/division-handicap";
import { divisionFigure } from "@/lib/domain/division-figure";
import { teesOwedFact } from "@/lib/domain/launch-check";
import { figureRefusal } from "@/lib/domain/committee-figure";
import { everyRoundCounts } from "@/lib/domain/league-of";
// Above its first use (the round robin cell): a lint rule refuses an imported name read above the line that imports it.
import { currentRoundIndex } from "@/lib/services/tournament";
import { holdsNoOverallTotal, rankedScore } from "@/lib/domain/ranked-score";
import { bestBallAllowance, bestBallSideAllowances } from "@/lib/round-allowance";
import { REWORK_GIVES_STROKES, reworkAsk, sideRework } from "@/lib/domain/best-ball-side-rework";
import { repricedSideFigure } from "@/lib/domain/best-ball-count-change";
import { hasCourseData, resolveCourse, type EventCourseFields } from "@/lib/courses";
import { AS_PLAYED } from "./match-endings";

/**
 * The combination sweep.
 *
 * The 2026-08-12 audit found ~80 defects against a suite of 1400 passing
 * tests, and almost none of them were in a function that was individually
 * wrong. They were in COMBINATIONS nobody had a test for — a nine-hole round
 * inside an eighteen-hole tournament, a format on a stage type that offers no
 * engine, a cut sized against a field that no longer exists, a bracket of
 * three. Individual unit tests cannot find that class of bug, because each
 * part behaves correctly on its own.
 *
 * So this file does not test features. It enumerates the cross product and
 * asserts INVARIANTS that must hold in every cell, whatever the cell is. When
 * a new format or stage type is added it is swept automatically — which is the
 * point, because the cells nobody thought about are exactly the ones that
 * broke.
 *
 * Field sizes deliberately start at ONE. A one-player tournament and a
 * three-player knockout are where off-by-one and divide-by-zero live, and
 * nothing in the suite went below a comfortable eight.
 */

const FIELD_SIZES = [1, 2, 3, 4, 5, 6, 7, 8, 16, 28];

const field = (n: number): Player[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `p${i + 1}`,
    name: `Player ${i + 1}`,
    handicap: i,
    seed: i + 1,
  }));

const finite = (v: number, what: string) => {
  expect(Number.isFinite(v), `${what} was ${v}`).toBe(true);
};

describe("every format, on every stage type", () => {
  for (const format of FORMAT_NAMES) {
    for (const type of STAGE_TYPES) {
      it(`${format} on a ${type} answers coherently`, () => {
        // Nothing here should throw, and every answer should be a real value.
        // A combination the picker refuses may still be reachable through the
        // database or an action, and it must not produce nonsense.
        const info = findFormat(format);
        expect(info.name).toBeTruthy();
        expect(typeof needsTeams(format)).toBe("boolean");
        expect(["stroke", "match", "team"]).toContain(entryModeFor(format));

        const stage = stageTypeInfo(type);
        expect(stage.key).toBe(type);

        // A side size range must be sane in every cell: at least one player,
        // and a maximum no smaller than the minimum.
        const { min, max } = sideSizeRange(format);
        expect(min).toBeGreaterThanOrEqual(1);
        expect(max).toBeGreaterThanOrEqual(min);

        // The hand-scored format must be flagged by isManualFormat on every
        // stage type — that flag is the ONLY thing standing between it and a
        // scoring engine.
        //
        // What this still cannot assert: `EntryMode` has no "manual" member, so
        // the manual format resolves to a normal entry mode like any other and
        // the app will happily offer it a card. That is deliberate — the round
        // IS played and the cards ARE kept; what must not happen is anything
        // ranking them.
        //
        // This note used to say a caller had to remember `isManualFormat` and
        // that one did not. Both halves are now closed, and neither could be
        // proven from a format name alone, so both are asserted against real
        // rows instead:
        //
        //   mixed rounds  - `strokeRounds` filters manual stages out of the
        //                   aggregate, so a hand-scored round sharing an event
        //                   with a scored one is not added into it.
        //   the sink      - `standingRows` refuses a manual active stage
        //                   itself, so a caller written later is correct
        //                   without knowing the rule exists. That was the one
        //                   that was forgotten: services/me.ts ranked a round
        //                   the leaderboard would not.
        //
        // See manual-round-standings.audit.test.ts.
        if (isManualFormat(format)) {
          expect(isManualFormat(format)).toBe(true);
          expect(findFormat(format).name).toBe(format);
          // Never scored, whatever stage type it is sitting on.
          expect(findFormat(format).scored).toBe(false);
        }
      });
    }
  }

  it("a format the picker refuses is still classifiable", () => {
    // setStageFormat accepts anything in FORMAT_NAMES, which is a wider gate
    // than the picker's `isPlayable`. Whatever gets stored must still resolve.
    for (const format of FORMAT_NAMES) {
      expect(() => findFormat(format)).not.toThrow();
      expect(typeof isPlayable(format)).toBe("boolean");
    }
  });

  it("only stage types that draw pairings claim to", () => {
    for (const type of STAGE_TYPES) {
      const pairs = generatesPairings(type);
      const playing = isPlayingRound(type);
      expect(typeof pairs).toBe("boolean");
      // A type that draws pairings must be a playing round; drawing matches
      // for a round nobody plays is meaningless.
      if (pairs) expect(playing).toBe(true);
    }
  });

  /**
   * HOW A ROUND IS SCORED IS A FACT ABOUT THE ROUND, NOT THE TOURNAMENT.
   *
   * The cell this file was missing, and the defect it would have caught. Every
   * board asked `event.format` — ONE value for a whole tournament — while each
   * round carries its own, so a match-play bracket inside an event whose
   * format said stroke tried to print strokes for a result that is "3&2".
   * That is the second half of an ordinary club championship, and it was found
   * by walking the player app rather than by any sweep.
   *
   * This file already enumerates format x stage type, which is the right axis
   * for "does anything throw". What it had no notion of is the EVENT around
   * them — so the assertion is that `roundIsStroke` answers from the ROUND,
   * which is the property whose absence was the bug.
   *
   * WHAT THIS BLOCK ITSELF GOT WRONG, recorded because the correction is the
   * more useful half. It used to assert that the answer depends on the type
   * and NOTHING ELSE, and it "proved" that by looping over every format and
   * calling `roundIsStroke(type)` — the same call, with no format in it, once
   * per format name. Every iteration was the first one. It could not have
   * failed, and the rule it claimed to pin was itself false: a Round Robin set
   * to Stroke Play is head-to-head by type and a MEDAL in fact, and judging it
   * on the type alone blanked every score on its board in production.
   */
  it("answers how a round is scored from the round alone", () => {
    for (const type of STAGE_TYPES) {
      const bare = roundIsStroke(type);
      expect(typeof bare, type).toBe("boolean");
      // With no format to go on, the type is the whole answer — a round where
      // somebody plays somebody has a match result; one where they do not has
      // strokes.
      expect(bare, type).toBe(!isHeadToHead(type));

      for (const format of FORMAT_NAMES) {
        const answer = roundIsStroke(type, format);
        expect(typeof answer, `${format} on a ${type}`).toBe("boolean");
        // A round that is not head-to-head is strokes whatever is set on it.
        // This is the half the TYPE has to decide: a Four-Ball is match play
        // in a bracket and stroke play in a medal, and no format string can
        // tell you which.
        if (!isHeadToHead(type)) {
          expect(answer, `${format} on a ${type}`).toBe(true);
        } else {
          // And this is the half the FORMAT has to decide, which is the one
          // that shipped wrong. Head-to-head by type, scored off cards in
          // fact.
          expect(answer, `${format} on a ${type}`).toBe(isStrokeScored(format));
        }
      }

      /**
       * AND THE FORMAT ACTUALLY MOVES IT, for the types where it should.
       *
       * The loop above computes its expectation with the same helper the
       * implementation calls, so on its own it would pass a `roundIsStroke`
       * that ignored the format entirely — which is precisely the code that
       * shipped. This line is what it cannot survive: on a head-to-head type,
       * the catalogue must contain a format that answers each way.
       */
      if (isHeadToHead(type)) {
        const answers = new Set(FORMAT_NAMES.map((f) => roundIsStroke(type, f)));
        expect(answers, `the format changes nothing on a ${type}`).toEqual(new Set([true, false]));
      }
    }
  });

  it("calls a head-to-head round set to a medal format a medal", () => {
    /**
     * THE SHAPE THAT SHIPPED BLANK, named rather than left to the sweep above,
     * because it is a real tournament and not a corner: `stage-types.ts` calls
     * a Round Robin set to Stroke Play "the only way to run one" before
     * `Stroke Play Round` existed. Those rows are still in the database.
     *
     * Judged on its type it is match play, the board printed a
     * win-loss-halved record for it, and a player who had just shot 72 saw an
     * empty cell.
     */
    expect(roundIsStroke("Round Robin", "Stroke Play")).toBe(true);
    expect(roundIsStroke("Round Robin", "Stableford")).toBe(true);
    // And the ordinary case is untouched, which is what keeps the line above
    // from being a regression wearing a bug report.
    expect(roundIsStroke("Round Robin", "Match Play")).toBe(false);
    expect(roundIsStroke("Bracket Stage", "Match Play")).toBe(false);
  });

  it("gives a definite answer for a type it has never heard of", () => {
    /**
     * A stage row written by an older build, or by a hand-edited database. It
     * must not crash a board, and the safe default is the milder wrong: a
     * score for a round with no opponent, rather than an invented
     * win-loss-halved record.
     */
    expect(roundIsStroke("Retired Stage Type")).toBe(true);
    expect(roundIsStroke("")).toBe(true);
  });
});

describe("brackets, at every field size", () => {
  for (const n of FIELD_SIZES) {
    it(`sizes and seeds a ${n}-player bracket`, () => {
      const size = bracketSizeFor(n);
      // A power of two, never smaller than the field.
      expect(size).toBeGreaterThanOrEqual(Math.max(1, n));
      expect(Number.isInteger(Math.log2(size))).toBe(true);

      const order = seedOrder(size);
      expect(order).toHaveLength(size);
      // Every seed exactly once — a duplicate would put one player in two
      // matches, and a gap would leave a slot nobody can fill.
      expect(new Set(order).size).toBe(size);
      expect(Math.min(...order)).toBe(1);
      expect(Math.max(...order)).toBe(size);

      /**
       * AND THEY ARE PAIRED THE WAY A SEEDED DRAW PAIRS THEM.
       *
       * Everything above is satisfied by `[1, 2, 3, 4, …]`, which is every
       * seed exactly once and is also the worst possible draw: the top two
       * meet in the first round. So the checks passed while saying nothing
       * about the one thing `seedOrder` exists to do.
       *
       * The defining property is that the first round pairs the best
       * remaining with the worst remaining — 1 v 8, 4 v 5, 3 v 6, 2 v 7 —
       * so every pair sums to `size + 1`. That is what keeps the top two
       * apart until the final, and it holds for the hardcoded eight and for
       * every size the reflection generates.
       */
      if (size >= 2) {
        for (let i = 0; i < order.length; i += 2) {
          expect(
            order[i] + order[i + 1],
            `seeds ${order[i]} v ${order[i + 1]} in a bracket of ${size}`,
          ).toBe(size + 1);
        }
      }
    });

    it(`builds a ${n}-player bracket without inventing players`, () => {
      const players = field(n);
      const view = buildBracket("winners", players, {});
      const ids = new Set(players.map((p) => p.id));
      for (const round of view.rounds) {
        for (const m of round.matches) {
          for (const slot of [m.a, m.b]) {
            if (slot.playerId) {
              expect(ids.has(slot.playerId), `unknown player ${slot.playerId}`).toBe(true);
            }
          }
          // A winner must be one of the two sides of its own match.
          if (m.winnerId) {
            expect([m.a.playerId, m.b.playerId]).toContain(m.winnerId);
          }
        }
      }
    });
  }
});

describe("cuts, at every field size", () => {
  const candidates = (n: number): CutCandidate[] =>
    field(n).map((p) => ({ id: p.id, groupId: null }));

  for (const n of FIELD_SIZES) {
    for (const mode of ["count", "percent"] as const) {
      it(`a ${mode} cut out of ${n} never advances more than the field`, () => {
        for (const value of [0, 1, 2, 16, 50, 66, 100, 150]) {
          const rule: CutRule = {
            scope: "overall",
            mode,
            count: value,
            percent: value,
          };
          const n2 = survivorCount(rule, n);
          // Never more than are playing, and never nobody: a cut that admits
          // nobody ends the tournament, which is never what was meant.
          expect(n2, `${mode} ${value} of ${n}`).toBeLessThanOrEqual(n);
          expect(n2).toBeGreaterThanOrEqual(1);

          /**
           * AND IT IS THE RIGHT PLAYERS, not merely the right number of them.
           *
           * `survivors` takes `slice(0, n)` of a list whose parameter is
           * called `rankedInOrder` — best first. Asserting only `.size` meant
           * a cut that advanced the BOTTOM n instead passed at every field
           * size and every rule, because the count is identical either way.
           * The one thing a cut decides is who carries on.
           */
          const through = survivors(candidates(n), rule);
          expect(through.size).toBe(n2);
          const expected = candidates(n).slice(0, n2).map((p) => p.id);
          expect([...through].sort(), `${mode} ${value} of ${n} advanced the wrong players`)
            .toEqual([...expected].sort());
        }
      });
    }
  }

  it("a cut out of an empty field advances nobody rather than throwing", () => {
    const rule: CutRule = { scope: "overall", mode: "count", count: 4, percent: 50 };
    expect(survivorCount(rule, 0)).toBe(0);
    expect(survivors([], rule).size).toBe(0);
    for (const tie of CUT_TIE_RULES) {
      const out = strokeCutOutcome([], rule, tie, []);
      expect(out.through.size + out.undecided.length, `${tie}: an empty field`).toBe(0);
    }
  });
});

/**
 * A TIE ON THE STROKE CUT LINE, at every field size (2026-10-23).
 *
 * Every field from one, a block of 2, 3 or the WHOLE field level on one score
 * placed at every position (inside the places, across the line, below it),
 * cuts of 0, 1, the whole field and more than the field, both readings of the
 * board's countback (it split the block, or it could not), and all three tie
 * rules. Invariants, not features:
 *
 *   - nobody is both through and waiting on the committee;
 *   - everybody strictly ahead of the line is through, and nobody strictly
 *     behind it is;
 *   - a play-off or a draw leaves exactly the places: through + owed = N;
 *     "ties" never owes anything and takes everybody level on the line;
 *   - once every owed tie is recorded, nothing is owed and exactly N go.
 */
describe("a tie on the stroke cut line, at every field size", () => {
  for (const n of FIELD_SIZES) {
    it(`a field of ${n}, every tie, every cut, every rule`, () => {
      const blocks = [...new Set([2, 3, n])].filter((t) => t >= 2 && t <= n);
      for (const t of blocks) {
        for (let start = 0; start + t <= n; start += 1) {
          for (const split of [false, true]) {
            // Scores rise down the field; the block shares one. Ranks are the
            // board's: shared where its countback could not split the block.
            const rows: CutLineRow[] = Array.from({ length: n }, (_, i) => {
              const inBlock = i >= start && i < start + t;
              const score = inBlock ? start : i;
              const rank = inBlock && !split ? start + 1 : i + 1;
              return { id: `p${i + 1}`, groupId: null, rank, score };
            });
            for (const count of [0, 1, n, n + 5]) {
              const rule: CutRule = { scope: "overall", mode: "count", count, percent: 50 };
              const k = survivorCount(rule, n);
              const lineScore = rows[k - 1].score;
              for (const tie of CUT_TIE_RULES) {
                const label = `n=${n} block ${t}@${start}${split ? " split" : " shared"} cut ${count} ${tie}`;
                const out = strokeCutOutcome(rows, rule, tie, []);
                const owed = out.undecided.flatMap((u) => u.playerIds);
                expect(owed.filter((id) => out.through.has(id)), `${label}: through AND owed`).toEqual([]);
                for (const r of rows) {
                  if (r.score < lineScore) expect(out.through.has(r.id), `${label}: ${r.id} is ahead of the line`).toBe(true);
                  if (r.score > lineScore) expect(out.through.has(r.id) || owed.includes(r.id), `${label}: ${r.id} is behind the line`).toBe(false);
                }
                const places = out.undecided.reduce((a, u) => a + u.places, 0);
                if (tie === "ties") {
                  expect(out.undecided, label).toEqual([]);
                  for (const r of rows) if (r.score === lineScore) expect(out.through.has(r.id), `${label}: ${r.id} is level`).toBe(true);
                } else {
                  expect(out.through.size + places, `${label}: through + owed`).toBe(k);
                  for (const u of out.undecided) expect(u.places, label).toBeLessThan(u.playerIds.length);
                }
                // Settle every owed tie with its first players: nothing is owed, N go.
                const decided = strokeCutOutcome(
                  rows,
                  rule,
                  tie,
                  out.undecided.map((u) => ({ tied: u.playerIds, through: u.playerIds.slice(0, u.places) })),
                );
                expect(decided.undecided, `${label}: settled`).toEqual([]);
                if (tie !== "ties") expect(decided.through.size, `${label}: settled, N go`).toBe(k);
              }
            }
          }
        }
      }
    });
  }
});

/**
 * A TIE EXACTLY AT A ROUND ROBIN'S CUT LINE, IN FLIGHTS (J31, 2026-11-06).
 *
 * A real table from real matches, ranked by `rankPlayers`: in each flight a
 * strict ladder — everybody beats everybody listed below them, 1 up — except
 * that the two players either side of the line HALVE their meeting. That
 * leaves them level on points and on every tie-break the round has (they
 * halved head-to-head; their holes won and lost are the same), so the line
 * falls exactly through a tie the table cannot split. How it is settled is
 * the committee's published method — Committee Procedures 5A(6) — never the
 * order the list happens to be in, which past the tie-breaks is entry order:
 *
 *   - everyone above the pair is through, everyone below it is not, under
 *     every rule, in every flight;
 *   - "ties": both go through and nothing is owed;
 *   - a play-off or a countback: neither goes through, one tie of exactly the
 *     pair is owed for one place — by play-off, or by lot (the tie-breaks ran
 *     out) — in that flight;
 *   - recorded, the draw's winner goes through, even the one listed lower, and
 *     the flight sends exactly N.
 *
 * Flights of one to three; a cut of N bigger than a flight takes all of it.
 */
describe("a tie exactly at a round robin's cut line, in flights, at every field size", () => {
  const oneUp: HoleResult[] = ["A", ...new Array<HoleResult>(17).fill("H")];
  const allSquare: HoleResult[] = new Array<HoleResult>(18).fill("H");
  for (const n of FIELD_SIZES) {
    it(`a field of ${n}, in one to three flights, every cut, every rule`, () => {
      for (const flights of [1, 2, 3].filter((f) => f <= n)) {
        for (const count of [1, 2, 3]) {
          const players = field(n).map((p, i) => ({ ...p, groupId: `f${i % flights}` }));
          const byFlight = new Map<string, string[]>();
          for (const p of players) byFlight.set(p.groupId, [...(byFlight.get(p.groupId) ?? []), p.id]);
          const matches: Match[] = [];
          for (const [g, ids] of byFlight) {
            for (let i = 0; i < ids.length; i += 1) {
              for (let j = i + 1; j < ids.length; j += 1) {
                const atLine = i === count - 1 && j === count;
                matches.push({ id: `${ids[i]}-${ids[j]}`, stageId: "r1", groupId: g, round: 1, playerAId: ids[i], playerBId: ids[j], holes: atLine ? allSquare : oneUp });
              }
            }
          }
          const table = rankPlayers(players, aggregateStats(players, matches, DEFAULT_SCORING), DEFAULT_SCORING, matches);
          for (const scope of flights === 1 ? (["perFlight", "overall"] as const) : (["perFlight"] as const)) {
            for (const tie of CUT_TIE_RULES) {
              const label = `n=${n} ${flights} flight(s) top ${count} ${scope} ${tie}`;
              const next = { cutScope: scope, cutMode: "count", cutCount: count, cutPercent: 50, cutTies: tie, cutTieDecisions: "[]" };
              const out = roundRobinCutOutcome(table, next);
              const owed = out.undecided.flatMap((u) => u.playerIds);
              expect(owed.filter((id) => out.through.has(id)), `${label}: through AND owed`).toEqual([]);
              expect(out.through.size + owed.length, `${label}: inside the field`).toBeLessThanOrEqual(n);
              for (const [g, ids] of byFlight) {
                const flightLabel = `${label}, flight ${g} of ${ids.length}`;
                if (count >= ids.length) {
                  for (const id of ids) expect(out.through.has(id), `${flightLabel}: ${id} — the cut takes the flight`).toBe(true);
                  continue;
                }
                const pair = [ids[count - 1], ids[count]];
                for (const id of ids.slice(0, count - 1)) expect(out.through.has(id), `${flightLabel}: ${id} is above the line`).toBe(true);
                for (const id of ids.slice(count + 1)) {
                  expect(out.through.has(id) || owed.includes(id), `${flightLabel}: ${id} is below the line`).toBe(false);
                }
                const theirs = out.undecided.filter((u) => u.playerIds.some((id) => pair.includes(id)));
                if (tie === "ties") {
                  for (const id of pair) expect(out.through.has(id), `${flightLabel}: ${id} is level, and ties go through`).toBe(true);
                  expect(theirs, flightLabel).toEqual([]);
                } else {
                  for (const id of pair) expect(out.through.has(id), `${flightLabel}: ${id} is in a tie nobody has settled`).toBe(false);
                  expect(theirs, flightLabel).toEqual([
                    { groupId: scope === "overall" ? null : g, playerIds: pair, places: 1, by: tie === "playoff" ? "playoff" : "draw" },
                  ]);
                }
              }
              // Every owed tie recorded for its LOWER-listed player: nothing owed,
              // and each flight sends exactly N — the draw's winner among them.
              const decisions = out.undecided.map((u) => ({ tied: u.playerIds, through: [u.playerIds[u.playerIds.length - 1]] }));
              const settled = roundRobinCutOutcome(table, { ...next, cutTieDecisions: JSON.stringify(decisions) });
              expect(settled.undecided, `${label}: settled`).toEqual([]);
              if (tie === "ties") continue;
              for (const [g, ids] of byFlight) {
                const went = ids.filter((id) => settled.through.has(id));
                expect(went.length, `${label}, flight ${g}: settled, N go`).toBe(Math.min(count, ids.length));
                if (count < ids.length) expect(went, `${label}, flight ${g}: the draw's winner`).toContain(ids[count]);
              }
            }
          }
        }
      }
    });
  }
});

/**
 * WHAT A CUT IS TAKEN OUT OF, IN EVERY SHAPE OF TOURNAMENT (J31 review, 2026-11-07).
 *
 * Written by hand from what the two engines do, not from `cutFeederOf`:
 * `applyStrokeCut` cuts a stroke round on the stroke round just before it
 * (the cards), and `generateCutRound` cuts anything else on the table of the
 * last round robin before it BY POSITION — a medal between them does not move
 * it. The tie card, the record of a play-off and the board ask this one
 * function; it once asked the round beside the cut, and for round robin →
 * medal → cut round named no feeder while the draw refused for a tie.
 */
describe("the round a cut is taken out of, for every shape of tournament", () => {
  const RR = { type: "Round Robin", format: "Match Play" };
  const RR_MEDAL = { type: "Round Robin", format: "Stroke Play" };
  const MEDAL = { type: "Stroke Play Round", format: "Stroke Play" };
  const SCRAMBLE = { type: "Stroke Play Round", format: "Scramble" };
  type Shape = { type: string; format: string };
  // [the rounds, in order — the last is the cut round], the round it is taken out of (index), on what.
  const cells: [string, Shape[], number | null, "card" | "table" | null][] = [
    ["round robin → round robin", [RR, RR], 0, "table"],
    ["round robin → medal", [RR, MEDAL], 0, "table"],
    ["round robin → medal → round robin", [RR, MEDAL, RR], 0, "table"],
    ["round robin → scramble → medal", [RR, SCRAMBLE, MEDAL], 0, "table"],
    ["round robin → round robin → medal → round robin", [RR, RR, MEDAL, RR], 1, "table"],
    ["round robin → medal → medal (the cards)", [RR, MEDAL, MEDAL], 1, "card"],
    ["medal → medal", [MEDAL, MEDAL], 0, "card"],
    ["round robin at stroke play → medal (the cards)", [RR_MEDAL, MEDAL], 0, "card"],
    // A card cut needs BOTH rounds individual stroke play (`applyStrokeCut`); the round after is head to head, so this is
    // `generateCutRound`'s cut, which is always taken on the last round robin's table — whatever that round robin was scored as.
    ["round robin at stroke play → round robin", [RR_MEDAL, RR], 0, "table"],
    ["medal → round robin: no table before it", [MEDAL, RR], null, null],
    ["scramble → medal: neither engine cuts it", [SCRAMBLE, MEDAL], null, null],
    ["one round: nothing before it", [RR], null, null],
  ];
  for (const [name, shapes, from, kind] of cells) {
    it(name, () => {
      const rounds = shapes.map((s, i) => ({ id: `r${i + 1}`, ...s }));
      const line = cutFeederOf(rounds, rounds[rounds.length - 1].id);
      expect(line ? [line.feeder.id, line.kind] : null).toEqual(from === null ? null : [`r${from + 1}`, kind]);
      // And the rules sheet prints that cut on exactly ONE round's sheet — the
      // round that decides it, the same one — and on none where nothing does.
      const withCut = rounds.map((r, i) => ({
        ...r, cutEnabled: i === rounds.length - 1, cutScope: "overall", cutMode: "count", cutCount: 2, cutPercent: 50, cutTies: "playoff",
      }));
      const printedOn = withCut.filter((r) => cutAfterRound(withCut, r.id) !== null).map((r) => r.id);
      expect(printedOn, `${name}: the sheets that print the cut`).toEqual(from === null ? [] : [`r${from + 1}`]);
    });
  }

  /**
   * AND ONCE IT IS MADE, WHOSE ROUND IS IT (12 Dec 2026). The Terms say who qualifies and how many (Committee Procedures,
   * 5A), so a medal cut into is played by its qualifiers and nobody else (Rule 3.3), whichever kind of round they
   * qualified in. By hand: [the shape, made with the round before it CLOSED, and with every round before it open].
   * A cut on cards is open again while that medal is open; nobody closes a round robin to make its cut. A round that draws
   * matches, or is played by sides, keeps its field in those, so the question is answered no.
   */
  const FOUR_BALL = { type: "Stroke Play Round", format: "Four-Ball" };
  const fields: [string, Shape[], boolean, boolean][] = [
    ["round robin → medal", [RR, MEDAL], true, true],
    ["round robin → scramble → medal", [RR, SCRAMBLE, MEDAL], true, true],
    ["round robin → round robin → medal", [RR, RR, MEDAL], true, true],
    ["round robin → medal → medal (the cards)", [RR, MEDAL, MEDAL], true, false],
    ["medal → medal", [MEDAL, MEDAL], true, false],
    ["round robin at stroke play → medal (the cards)", [RR_MEDAL, MEDAL], true, false],
    ["round robin → round robin: its field is its matches", [RR, RR], false, false],
    ["round robin → four-ball medal: its field is its sides", [RR, FOUR_BALL], false, false],
    ["scramble → medal: nothing makes that cut", [SCRAMBLE, MEDAL], false, false],
  ];
  for (const [name, shapes, whenClosed, whenOpen] of fields) {
    it(`once made, the qualifiers are the field: ${name}`, () => {
      const at = new Date("2026-03-01T10:00:00Z");
      const last = shapes.length - 1;
      const made = (closedAt: Date | null, recorded: Date | null) =>
        cutHasBeenMade(
          shapes.map((s, i) => ({ id: `r${i + 1}`, position: i, ...s, cutEnabled: i === last, cutMadeAt: i === last ? recorded : null, closedAt: i === last ? null : closedAt })),
          `r${last + 1}`,
        );
      expect([made(at, at), made(null, at)]).toEqual([whenClosed, whenOpen]);
      expect([made(at, null), made(null, null)], "and never before it is made").toEqual([false, false]);
    });
  }

  /**
   * PLAYERS INTO PLAYERS, SIDES INTO SIDES (ruling 7, 12 Dec 2026): a cut sends on the competitors of the round it is made
   * on. By hand: refused wherever one of the two rounds is played by sides and the other by single players.
   */
  const refused: [string, Shape[], boolean][] = [
    ["round robin of players → four-ball medal", [RR, FOUR_BALL], true],
    ["medal of players → scramble", [MEDAL, SCRAMBLE], true],
    ["scramble → medal of players", [SCRAMBLE, MEDAL], true],
    ["round robin of players → medal of players", [RR, MEDAL], false],
    ["medal → medal", [MEDAL, MEDAL], false],
    ["round robin → scramble → medal: made on the round robin's players", [RR, SCRAMBLE, MEDAL], false],
    ["scramble → four-ball medal", [SCRAMBLE, FOUR_BALL], false],
    ["the first round: nothing to cut", [FOUR_BALL], false],
    ["into a bracket: its field is its qualifiers", [FOUR_BALL, { type: "Bracket Stage", format: "Match Play" }], false],
  ];
  for (const [name, shapes, no] of refused) {
    it(`a cut between these competitors, ${name}: ${no ? "refused" : "open"}`, () => {
      const says = cutChangesCompetitors(shapes.map((s, i) => ({ id: `r${i + 1}`, ...s })), `r${shapes.length}`);
      expect(says !== null).toBe(no);
      if (says) expect(says).toMatch(/^Round 2 is played by (sides and Round 1 by single players|single players and Round 1 by sides)\./);
    });
  }

  /**
   * AND ONLY WHERE SOMETHING MAKES IT (H7, 13 Dec 2026). By hand, over every pair of neighbouring rounds: the app makes a cut
   * between two rounds of single players' cards, and out of a round robin's table into matches of the same kind or, for
   * single players, into cards. Everything else is refused where it is set; a bracket and the first round are asked none.
   */
  const FOUR_BALL_RR = { type: "Round Robin", format: "Four-Ball" };
  const made: [string, Shape, Shape, boolean][] = [
    ["medal, medal", MEDAL, MEDAL, true],
    ["medal, round robin", MEDAL, RR, false],
    ["medal, pairs' round robin", MEDAL, FOUR_BALL_RR, false],
    ["medal, pairs' medal", MEDAL, FOUR_BALL, false],
    ["round robin, medal", RR, MEDAL, true],
    ["round robin, round robin", RR, RR, true],
    ["round robin, pairs' round robin", RR, FOUR_BALL_RR, false],
    ["round robin, pairs' medal", RR, FOUR_BALL, false],
    ["pairs' round robin, medal", FOUR_BALL_RR, MEDAL, false],
    ["pairs' round robin, round robin", FOUR_BALL_RR, RR, false],
    ["pairs' round robin, pairs' round robin", FOUR_BALL_RR, FOUR_BALL_RR, true],
    ["pairs' round robin, pairs' medal", FOUR_BALL_RR, FOUR_BALL, false],
    ["pairs' medal, medal", FOUR_BALL, MEDAL, false],
    ["pairs' medal, pairs' round robin", FOUR_BALL, FOUR_BALL_RR, false],
    ["pairs' medal, pairs' medal", FOUR_BALL, FOUR_BALL, false],
    ["scramble, scramble", SCRAMBLE, SCRAMBLE, false],
  ];
  for (const [name, from, into, can] of made) {
    it(`a cut from one to the next, ${name}: ${can ? "made" : "refused in words"}`, () => {
      const stages = [from, into].map((s, i) => ({ id: `r${i + 1}`, ...s }));
      const says = cutCannotBeMade(stages, "r2");
      expect(says === null).toBe(can);
      // Sides into sides who return cards: the ruled sentence (2a, 13 Dec 2026). Every other refusal names Round 2 and the way out.
      const ruled = name.startsWith("pairs'") && name.endsWith(", pairs' medal") || name === "scramble, scramble";
      if (ruled) expect(says).toBe("A cut is made on players' own scores. This round is played in pairs, so there is no cut after it.");
      else if (says) expect(says).toMatch(/^Round 2 is .*(eave Round 2 without a cut)/);
      expect(cutCannotBeMade(stages, "r1"), "the first round is asked no cut").toBeNull();
    });
  }

  it("a cut on a table waits for the round: matches to play and not closed, for every count", () => {
    for (const toPlay of [0, 1, 2, 28]) for (const closed of [false, true]) for (const drawsPairings of [false, true]) {
      const says = tableCutWaits({ label: "Round 1", closed, toPlay }, { label: "Round 2", drawsPairings });
      expect(says !== null, `${toPlay} to play, closed ${closed}`).toBe(!closed && toPlay > 0);
      if (!says) continue;
      expect(says).toContain(toPlay === 1 ? "Round 1 has 1 match still to play" : `Round 1 has ${toPlay} matches still to play`);
      expect(says).toContain("mark Round 1 finished on Score entry");
      expect(says).toContain(drawsPairings ? "then draw Round 2." : "then give out Round 2's cards.");
    }
  });
});

describe("flights, at every field size", () => {
  for (const n of FIELD_SIZES) {
    it(`never leaves a lone player in a flight at n=${n}`, () => {
      // The default auto rule floored at TWO flights without checking there
      // were two players: a 2-player event became two flights of one and drew
      // ZERO matches, with nothing on screen to say so.
      for (const config of [
        { mode: "auto" as const },
        { mode: "count" as const, value: 1 },
        { mode: "count" as const, value: 4 },
        { mode: "count" as const, value: 99 },
        { mode: "perFlight" as const, value: 2 },
        { mode: "perFlight" as const, value: 4 },
      ]) {
        const flights = flightCountFor(n, config);
        expect(flights).toBeGreaterThanOrEqual(1);
        expect(flights).toBeLessThanOrEqual(n);
        // Every flight can hold at least two — except a one-player field,
        // where there is nowhere else to put them.
        if (n >= 2) {
          expect(Math.floor(n / flights), `${n} players in ${flights} flights`).toBeGreaterThanOrEqual(2);
        }
      }
    });
  }

  it("draws no flights for an empty field", () => {
    expect(flightCountFor(0)).toBe(0);
  });
});

/**
 * Every grouping rule x every group size x every field size.
 *
 * `FIELD_SIZES` skips the sizes this class of bug actually lives at. A group
 * of five appears only when the field is exactly ONE more than a multiple of
 * the group size — 9 in fours, 5 in fours, 13 in fours — and the curated list
 * holds none of those. So this sweeps a contiguous range instead: the point of
 * a combination sweep is that nobody has to have thought of the cell.
 *
 * The invariants are the Rules-of-Golf ones rather than the code's:
 *   - four is the maximum group in a competition, so there is no five-ball;
 *   - nobody plays alone while there is anyone else in the field;
 *   - everybody is drawn exactly once.
 * All five rules on the tee-sheet screen are held to them together, because
 * the bug was one of them answering differently from the other four.
 */
describe("who plays together, at every field size and every group size", () => {
  const RULES = ["random", "handicap", "balanced", "seeding", "manual"] as const;
  const straight = (n: number) =>
    positionLookup(Array.from({ length: n }, (_, i) => ({ playerId: `p${i + 1}`, position: i + 1 })));

  for (let n = 0; n <= 30; n += 1) {
    for (const per of [2, 3, 4]) {
      it(`a ${n}-player field in ${per}s draws no five-ball and no one-ball`, () => {
        const players = field(n);
        const drawn: Array<[string, string[][]]> = [
          [
            "standings",
            groupByStandings(players, straight(n), per).map((g) => g.playerIds),
          ],
          ...RULES.map(
            (rule) =>
              [rule, formGroups(players, rule, { mode: "perFlight", value: per }).map((g) => g.playerIds)] as [
                string,
                string[][],
              ],
          ),
        ];

        for (const [rule, groups] of drawn) {
          const sizes = groups.map((g) => g.length);
          const where = `${rule}: ${n} in ${per}s -> ${sizes.join("+")}`;

          // Everyone drawn, once.
          const placed = groups.flat();
          expect(placed.length, where).toBe(n);
          expect(new Set(placed).size, where).toBe(n);

          // No five-ball. Four is the maximum group in a competition, and this
          // is the assertion the old chunk-and-fold failed at n % per === 1.
          for (const size of sizes) expect(size, where).toBeLessThanOrEqual(4);

          // Never bigger than asked for, with one exception that is golf and
          // not a bug: an odd field in twos must contain a three-ball, because
          // the alternative is sending someone out on their own.
          const cap = per === 2 ? 3 : per;
          for (const size of sizes) expect(size, where).toBeLessThanOrEqual(cap);

          // Nobody plays alone unless they are the entire field.
          if (n >= 2) for (const size of sizes) expect(size, where).toBeGreaterThanOrEqual(2);
        }

        // And all five agree on the SHAPE of the sheet. An organizer switching
        // rules for one field gets the same sizes out of every one of them —
        // which is precisely what "By position" stopped doing.
        //
        // Compared as a multiset, not a sequence: the snake draft deals its
        // remainder into the LAST buckets and the others into the first, and
        // for lettered flights that order carries no meaning. It does carry
        // meaning off a leaderboard, where the groups are the board in order,
        // and `draw.test.ts` pins that sequence separately.
        const shapes = drawn.map(([, groups]) =>
          groups
            .map((g) => g.length)
            .sort((a, b) => b - a)
            .join("+"),
        );
        expect(new Set(shapes).size, shapes.join(" | ")).toBe(1);
      });
    }
  }
});

/**
 * F-TEESHEET-3 (18 Dec 2026). Twelve rounds of one unchanged field, each drawn at random. Every round used to be dealt from
 * the same number, so twelve rounds were ONE draw and everybody played the season with the same people. What is counted is
 * who plays with whom, not the order the groups stand in. A field of five in threes can only be split ten ways, so a few of
 * the twelve may come up again by chance: at least half of them must differ, at every size.
 */
describe("a random tee sheet is each round's own, at every field size and every group size", () => {
  for (const n of [5, 6, 7, 8, 9, 12, 16, 28]) {
    for (const per of [2, 3, 4]) {
      it(`${n} players in ${per}s, over twelve rounds`, () => {
        const deal = (round: number) =>
          formGroups(field(n), "random", { mode: "perFlight", value: per }, (i) => `g${i}`, seededRandom(dealSeed(`r${round}`, 1)))
            .map((g) => [...g.playerIds].sort().join(" "))
            .sort()
            .join(" | ");
        const rounds = Array.from({ length: 12 }, (_, i) => deal(i + 1));
        expect(new Set(rounds).size, rounds.join("\n")).toBeGreaterThanOrEqual(6);
        // And read again, each is the draw it was: a sheet looked at twice is one sheet.
        expect(Array.from({ length: 12 }, (_, i) => deal(i + 1))).toEqual(rounds);
      });
    }
  }
});

describe("standings, at every field size", () => {
  const roundRobin = (players: Player[]): Match[] => {
    const out: Match[] = [];
    for (let i = 0; i < players.length; i += 1) {
      for (let j = i + 1; j < players.length; j += 1) {
        out.push({
          id: `m${i}-${j}`,
          stageId: "s1",
          groupId: "g1",
          round: 1,
          playerAId: players[i].id,
          playerBId: players[j].id,
          // A halved eighteen: every field size gets a decided, legal card.
          holes: new Array(18).fill("H") as Match["holes"],
        });
      }
    }
    return out;
  };

  for (const n of FIELD_SIZES) {
    it(`ranks ${n} player(s) contiguously, with finite numbers`, () => {
      const players = field(n);
      const stats = aggregateStats(players, roundRobin(players), DEFAULT_SCORING);
      expect(stats.size).toBe(n);
      for (const s of stats.values()) {
        finite(s.points, "points");
        finite(s.totalPoints, "totalPoints");
        finite(s.holesWon, "holesWon");
        expect(s.played).toBeGreaterThanOrEqual(0);
      }

      const ranked = rankPlayers(players, stats, DEFAULT_SCORING, roundRobin(players));
      expect(ranked).toHaveLength(n);
      /**
       * EVERY MATCH IN THIS FIXTURE IS HALVED, so nobody has beaten anybody
       * and the whole field is level. The right answer is that they all share
       * first place.
       *
       * This asserted `1..n` — a distinct place for every player — and said so
       * in its own comment: "it cannot happen here because `DEFAULT_SCORING`'s
       * chain ends in `lower-handicap` and this field's handicaps are
       * distinct". That was true, and it was the DEFECT rather than the rule.
       * A handicap is not a result; it decides the order of a list and cannot
       * decide who won. With eight players and every match halved, this cell
       * was pinning a board that reads 1 through 8 in handicap order.
       *
       * Exactly the shape CLAUDE.md records for this file: "the whole
       * leaderboard inverted, loser first — every match in the fixture was
       * halved, so nobody ever won anything".
       */
      const ranks = ranked.map((r) => r.rank);
      expect(ranks, "every match was halved, so nobody is ahead of anybody").toEqual(
        Array.from({ length: n }, () => 1),
      );
      expect(new Set(ranked.map((r) => r.player.id)).size).toBe(n);

      /**
       * And the general rule, which holds whatever the chain does: competition
       * ranking. Places never go backwards, the first is 1, and a place is
       * either shared with the row above or is that row's 1-based position —
       * which is what makes two players on 2nd leave the next on 4th rather
       * than inventing a 3rd nobody earned.
       */
      ranks.forEach((rank, i) => {
        expect(rank, `rank ${i} is not a place`).toBeGreaterThanOrEqual(1);
        if (i === 0) expect(rank, "the board starts at 1").toBe(1);
        else expect([ranks[i - 1], i + 1], `rank ${i} skipped or went backwards`).toContain(rank);
      });
    });
  }

  /**
   * A round robin somebody actually WINS.
   *
   * The sweep above halves every match, so every player scores the same and
   * the order comes entirely from the handicap tiebreak. That makes the
   * contiguity assertion sound and leaves the sweep unable to tell a correct
   * ranking from an inverted one — nobody ever wins anything, so there is no
   * result for the order to disagree with. It is the same hole the season
   * block had: the fixture cannot express the fault.
   *
   * Here the lower index always wins, so player 1 wins every match, player 2
   * wins all but one, and so on down. Points are then strictly descending by
   * index with no ties at all, and the ranking has exactly one right answer.
   */
  const decisive = (players: Player[]): Match[] => {
    const out: Match[] = [];
    for (let i = 0; i < players.length; i += 1) {
      for (let j = i + 1; j < players.length; j += 1) {
        out.push({
          id: `d${i}-${j}`,
          stageId: "s1",
          groupId: "g1",
          round: 1,
          playerAId: players[i].id,
          playerBId: players[j].id,
          holes: new Array(18).fill("A") as Match["holes"],
        });
      }
    }
    return out;
  };

  for (const n of FIELD_SIZES.filter((s) => s >= 2)) {
    it(`puts the ${n} player(s) who won more above those who won less`, () => {
      const players = field(n);
      const matches = decisive(players);
      const stats = aggregateStats(players, matches, DEFAULT_SCORING);
      const ranked = rankPlayers(players, stats, DEFAULT_SCORING, matches);

      // Wins strictly decrease with index, so the board is the field in order.
      expect(ranked.map((r) => r.player.id)).toEqual(players.map((p) => p.id));
      expect(ranked.map((r) => r.rank)).toEqual(Array.from({ length: n }, (_, i) => i + 1));

      // And say it as the golf, not just as an array: nobody below has more
      // points than anybody above them.
      for (let i = 1; i < ranked.length; i += 1) {
        const above = ranked[i - 1].stats.totalPoints;
        const below = ranked[i].stats.totalPoints;
        expect(above, `${ranked[i - 1].player.id} above ${ranked[i].player.id}`).toBeGreaterThan(below);
      }
    });
  }

  it("ranks an empty field without throwing", () => {
    const stats = aggregateStats([], [], DEFAULT_SCORING);
    expect(rankPlayers([], stats, DEFAULT_SCORING, [])).toEqual([]);
  });

  /**
   * A HEAD-TO-HEAD CYCLE, at every field size it fits in (2026-11-07).
   *
   * The decisive round robin above, with ONE result turned round: the player
   * at window+2 beats the player at window. Worked by hand: in the decisive
   * table the three hold W, W-1 and W-2 wins; turning the one meeting round
   * gives each of them W-1 — level on points — and their meetings now go in a
   * circle (w b w+1, w+1 b w+2, w+2 b w). Every match is 10&8 (ten holes
   * won), and each of the three won and lost the same NUMBER of matches, so
   * hole difference and holes lost are level too. Nothing they did separates
   * them: Committee Procedures 5A(6) leaves the committee's chain to decide,
   * and the chain runs out — they SHARE place w+1. Everyone else keeps their
   * own position. Run in two entry orders, so a ranking that falls back on
   * the seed shows as two different boards.
   *
   * Under the pairwise rule this cell read w+1, w+2, w+3: each neighbouring
   * pair had a winner.
   */
  const flip = (matches: Match[], winner: string, loser: string): Match[] =>
    matches.map((m) =>
      m.playerAId === loser && m.playerBId === winner
        ? { ...m, holes: new Array(18).fill("B") as Match["holes"] }
        : m.playerAId === winner && m.playerBId === loser
          ? { ...m, holes: new Array(18).fill("A") as Match["holes"] }
          : m,
    );
  const reseeded = (players: Player[]) => players.map((p, i) => ({ ...p, seed: players.length - i }));
  const rankOf = (players: Player[], matches: Match[]) =>
    Object.fromEntries(
      rankPlayers(players, aggregateStats(players, matches, DEFAULT_SCORING), DEFAULT_SCORING, matches).map((r) => [
        r.player.id,
        r.rank,
      ]),
    );

  for (const n of FIELD_SIZES.filter((s) => s >= 3)) {
    it(`a three-way head-to-head cycle in a field of ${n} shares the place`, () => {
      const players = field(n);
      const w = Math.floor((n - 3) / 2);
      const [x, y, z] = [players[w].id, players[w + 1].id, players[w + 2].id];
      const matches = flip(decisive(players), z, x);
      const expected = Object.fromEntries(
        players.map((p, i) => [p.id, i >= w && i <= w + 2 ? w + 1 : i + 1]),
      );
      expect(rankOf(players, matches), `${x} b ${y}, ${y} b ${z}, ${z} b ${x}`).toEqual(expected);
      expect(rankOf(reseeded(players), matches), "entered the other way round").toEqual(expected);
    });
  }

  /**
   * A FOUR-PLAYER PARTIAL CYCLE: one of four level players beat the other
   * three, who go round in a circle among themselves. A window of six inside
   * the decisive table (everyone above beats all six, everyone below loses to
   * all six, so the window's own results decide it). Within the window, every
   * win 10&8:
   *   A  b B, C, D; lost E, F                   3 wins
   *   B  b C, E, F; lost A, D                   3 wins ┐
   *   C  b D, E, F; lost A, B                   3 wins ├ B b C, C b D, D b B
   *   D  b B, E, F; lost A, C                   3 wins ┘
   *   E  b A, F                                 2 wins
   *   F  b A                                    1 win
   * A, B, C, D level. Their mini-league: A +3, B, C, D -1 each — A first.
   * Asked again of B, C, D alone: 0, 0, 0, a cycle; each won 3 and lost 2
   * matches, so hole difference and holes lost are level: they share the next
   * place. Then E, then F.
   */
  for (const n of FIELD_SIZES.filter((s) => s >= 6)) {
    it(`a four-player partial cycle in a field of ${n}: one on top, three sharing the next place`, () => {
      const players = field(n);
      const w = Math.floor((n - 6) / 2);
      const [A, B, C, D, E, F] = players.slice(w, w + 6).map((p) => p.id);
      // Decisive already has A b B, C, D, E, F; B b C, D, E, F; C b D, E, F; D b E, F; E b F.
      let matches = decisive(players);
      for (const [winner, loser] of [[E, A], [F, A], [D, B]] as const) matches = flip(matches, winner, loser);
      const expected = Object.fromEntries(
        players.map((p, i) => {
          const at = i - w;
          if (at === 0) return [p.id, w + 1];
          if (at >= 1 && at <= 3) return [p.id, w + 2];
          return [p.id, i + 1];
        }),
      );
      expect(rankOf(players, matches), `${A} on top; ${B}, ${C}, ${D} in a circle`).toEqual(expected);
      expect(rankOf(reseeded(players), matches), "entered the other way round").toEqual(expected);
    });
  }
});

/**
 * A HALVED MATCH IS DECIDED ON THE CARD IT WAS PLAYED ON — at every field size,
 * on nine holes and eighteen, with the venue named at every level (J26,
 * 2026-11-06).
 *
 * Committee Procedures 5A(6): a tied match is decided as the Terms say, and a
 * "toughest holes" countback names holes by the stroke index of the course
 * PLAYED (Rules of Handicapping, Appendix E allocates an index per course).
 *
 * Eighteen holes: the tournament's own card holds the 1st hardest, the away
 * card is the same layout indexed the other way (the 18th hardest). NINE holes
 * are the BACK nine, on cards laid out as clubs lay them out — odd indexes out,
 * even home — so the nine is a real axis: the home back nine's hardest is the
 * 10th (its index 2), the away back nine's the 18th (also index 2). Read off the
 * FRONT nine's indexes instead, both cards would make the first hole of the nine
 * the hardest (index 1) and the away match would go to A — the narrowing to the
 * nine played is what tells them apart.
 *
 * Every match in the round robin is halved the same way: side A won the first
 * holes, side B the last ones — so on the HOME card every countback goes to A
 * and on the AWAY card every one goes to B. A board that read one card for every
 * match ranks the field exactly upside down from one that reads the right one,
 * and the wins are asserted as numbers, not as an order alone.
 */
describe("a halved match's countback, at every field size, hole count and venue level", () => {
  const ODDS = [1, 3, 5, 7, 9, 11, 13, 15, 17];
  const HOME_CARD = (holes: number) => (holes === 18 ? Array.from({ length: 18 }, (_, i) => i + 1) : [...ODDS, 2, 4, 6, 8, 10, 12, 14, 16, 18]);
  const AWAY_CARD = (holes: number) => (holes === 18 ? Array.from({ length: 18 }, (_, i) => 18 - i) : [...ODDS, 18, 16, 14, 12, 10, 8, 6, 4, 2]);
  const awayCourse = (holes: number) => ({
    id: "zz-away",
    name: "zz-away",
    city: "",
    pars: JSON.stringify(new Array(18).fill(4)),
    yards: "",
    strokeIndex: JSON.stringify(AWAY_CARD(holes)),
  });
  // A wins the first two holes, B the last two, the rest halved: all square.
  const halved = (holes: number): HoleResult[] =>
    Array.from({ length: holes }, (_, i) => (i < 2 ? "A" : i >= holes - 2 ? "B" : "H"));

  for (const holes of [9, 18]) {
    for (const level of ["match", "round", "event"] as const) {
      for (const n of FIELD_SIZES) {
        it(`${n} player(s), ${holes} holes, venue on the ${level}: every halve goes to the side that won the played card's hardest holes`, () => {
          const players = field(n);
          const rows: Array<{ id: string; stageId: string; courseId: string | null; scoredAt: null }> = [];
          const matches: Match[] = [];
          for (let i = 0; i < n; i += 1) {
            for (let j = i + 1; j < n; j += 1) {
              const id = `c${i}-${j}`;
              rows.push({ id, stageId: "wk", courseId: level === "match" ? "zz-away" : null, scoredAt: null });
              matches.push({ id, stageId: "wk", groupId: "g1", round: 1, playerAId: players[i].id, playerBId: players[j].id, holes: halved(holes) });
            }
          }
          const cards = countbackCardsFor(
            { course: "zz-home", city: "", customPars: JSON.stringify(new Array(18).fill(4)), customYards: "", customStrokeIndex: JSON.stringify(HOME_CARD(holes)) },
            [{ id: "wk", courseId: level === "round" ? "zz-away" : null, holes, nine: holes === 9 ? "back" : "full" }],
            rows,
            (id) => (id === "zz-away" ? awayCourse(holes) : null),
          );
          const ranked = computeStandings(players, matches, { ...DEFAULT_SCORING, tiebreakers: [] }, {}, cards, ["toughest-1"]);
          const away = level !== "event";
          // Player at index k is side A against everybody after them and side B
          // against everybody before them. Away, B takes every countback.
          for (let k = 0; k < n; k += 1) {
            const s = ranked.find((r) => r.player.id === players[k].id)!.stats;
            const wins = away ? k : n - 1 - k;
            expect({ wins: s.wins, losses: s.losses, ties: s.ties }, `${players[k].id}`).toEqual({ wins, losses: n - 1 - wins, ties: 0 });
            expect(s.totalPoints).toBe(wins * DEFAULT_SCORING.winPts);
          }
          // The board itself: away, the LAST entrant leads; at home, the first.
          if (n >= 2) expect(ranked[0].player.id).toBe(away ? players[n - 1].id : players[0].id);
        });
      }
    }
  }
});

/**
 * What every format asks to be RECORDED.
 *
 * The default is a real card, and a format may opt OUT of that — never opt in.
 * Swept across the whole catalog so a format added tomorrow is checked the day
 * it appears, which is the point of this file: the cells nobody thought about
 * are the ones that broke.
 */
describe("the input model, on every format", () => {
  /** Overrides a caller could actually send. Two are junk on purpose: a
   *  `"use server"` export is a public HTTP endpoint and its argument types are
   *  erased at runtime, so these ARE reachable. */
  const OVERRIDES = ["", "gross-cards", "hole-results", "match-result", "nonsense", "  "];

  for (const format of FORMAT_NAMES) {
    it(`${format} declares an input and never resolves outside it`, () => {
      const choices = inputChoices(format);
      expect(choices.length).toBeGreaterThanOrEqual(1);
      // No duplicates: a picker listing one shape twice is a picker nobody can
      // read an answer off.
      expect(new Set(choices).size).toBe(choices.length);
      // A full card is ALWAYS available. That is "opt out, not opt in" made
      // structural — a format may say a reduced shape is its natural one, and
      // may not say a club is forbidden to return cards. Under WHS a match
      // score counts for handicapping only when a full card comes back.
      expect(choices, `${format} must allow a card`).toContain(DEFAULT_INPUT);
      // The natural input is the first, and it is one of the choices.
      expect(choices).toContain(declaredInput(format));
      expect(declaredInput(format)).toBe(choices[0]);

      for (const override of OVERRIDES) {
        const got = resolveScoreInput(format, override);
        expect(choices, `${format} + "${override}"`).toContain(got);
      }
      // Null and undefined are the same "no opinion" as "".
      expect(resolveScoreInput(format, null)).toBe(declaredInput(format));
      expect(resolveScoreInput(format, undefined)).toBe(declaredInput(format));
      expect(resolveScoreInput(format, "nonsense")).toBe(declaredInput(format));

      // The entry screen and the catalog answer with the same list. They were
      // two places that both knew which formats produce no card, and they had
      // already drifted over Nassau.
      expect(entryModesFor(format)).toEqual(choices);
    });

    it(`${format} only offers a reduced input its engine can read`, () => {
      const choices = inputChoices(format);
      const reduced = choices.filter((c) => c !== DEFAULT_INPUT);
      if (reduced.length === 0) return;
      // Hole results and a final margin are match-play shapes: they say who
      // won the hole, and a stroke engine has no such concept. Offering one on
      // a stroke format would be offering a shape the scoring cannot read.
      expect(["match", "nassau"], `${format} offers ${reduced.join(", ")}`).toContain(
        findFormat(format).engine,
      );
      // Nassau slices one match into three bets. "3&2" cannot say who took the
      // front nine, so two of the three would have to be invented.
      if (findFormat(format).engine === "nassau") {
        expect(choices).not.toContain("match-result" as MatchEntryMode);
      }
    });
  }
});

/**
 * Match cards, joined and added up, at every field size.
 *
 * The combination this whole change lives in: a round-robin stage holds the
 * WHOLE round robin, so one player has several matches inside one round, and
 * at least one of those matches ends early. Field sizes start at ONE — a
 * one-player round has no matches at all, and a two-player round is a single
 * match that may itself be the one that stopped short.
 *
 * Asserted against the Rules of Golf: Rule 3.2a(3) ends a match when a side
 * leads by more holes than remain, and Rule 3.2b lets a hole be conceded. The
 * five-and-four card below is a legal card that stops on the 14th — not
 * "AAAAABBBB", which is A five up with four to play and therefore a match that
 * ended before B won anything.
 */
describe("match cards, at every field size and both hole counts", () => {
  /**
   * NINE AND EIGHTEEN, because a nine-hole round inside an eighteen-hole
   * tournament is the first combination CLAUDE.md names and this sweep did
   * not have it: every fixture here was `new Array(18)`, so nothing asserted
   * that holesOwed follows the ROUND rather than a constant.
   */
  const HOLE_COUNTS = [9, 18] as const;

  for (const holeCount of HOLE_COUNTS) {
    const CARD = {
      pars: new Array(holeCount).fill(4) as number[],
      holeDifficulty: Array.from({ length: holeCount }, (_, i) => i + 1),
    };
    const AGG_OPTS = {
      courseFor: () => CARD,
      handicapFor: () => 0,
      holeStrokesReceived,
      stablefordPointsForHole,
      allocationHoles,
    };

    /** Halved over the full round: a finished match with a complete card. */
    const HALVED: HoleResult[] = new Array(holeCount).fill("H");

    /**
     * A match that ended before the last hole, legal at THIS length.
     *
     * Rule 3.2a(3): a match ends when a side leads by more holes than remain.
     * Over eighteen that is A five up after fourteen — 5&4. Over nine it is A
     * four up after six — 4&3. Both are cards that can exist. A lead that
     * never exceeds what is left would be a match still in progress, and a
     * fixture asserting otherwise would be asserting an impossible round.
     */
    const EARLY: HoleResult[] =
      holeCount === 18
        ? [...new Array(5).fill("A"), ...new Array(9).fill("H"), ...new Array(4).fill(null)]
        : [...new Array(4).fill("A"), ...new Array(2).fill("H"), ...new Array(3).fill(null)];

    const cardFor = (holes: HoleResult[]) =>
      JSON.stringify(holes.map((h) => (h === null ? null : 4)));

    for (const n of FIELD_SIZES) {
      it(`joins and ranks a ${n}-player ${holeCount}-hole round robin honestly`, () => {
        const players = field(n);
        const matches: MatchForCards[] = [];
        for (let i = 0; i < players.length; i += 1) {
          for (let j = i + 1; j < players.length; j += 1) {
            // The FIRST match of the round ends early; everything else goes
            // the distance. Every match in the round is decided either way.
            const holes = matches.length === 0 ? EARLY : HALVED;
            matches.push({
              id: `m${i}-${j}`,
              stageId: "s1",
              playerAId: players[i].id,
              playerBId: players[j].id,
              holes: JSON.stringify(holes),
              forfeitedBy: "",
            });
          }
        }

        const rows = matches.flatMap((m) => {
          const holes = JSON.parse(m.holes) as HoleResult[];
          return [
            { matchId: m.id, slot: "A", strokes: cardFor(holes) },
            { matchId: m.id, slot: "B", strokes: cardFor(holes) },
          ];
        });

        const joined = matchStrokeCards(rows, matches);
        // Two cards per match, and never a player who is not in the field.
        expect(joined).toHaveLength(matches.length * 2);
        const ids = new Set(players.map((p) => p.id));
        for (const c of joined) {
          expect(ids.has(c.playerId), `unknown player ${c.playerId}`).toBe(true);
          expect(c.stageId).toBe("s1");
        }

        // Every match in this round is DECIDED — that is what settles the
        // bracket, the standings and the money, and it stays true of the one
        // that ended early. The card question is asked separately below, and
        // the two must not be merged.
        for (const m of matches) {
          const holes = JSON.parse(m.holes) as HoleResult[];
          expect(resolveMatch(holes).winner, `${m.id} has no winner`).not.toBeNull();
          expect(matchCardFinished(m)).toBe(true);
        }

        const cards: StrokeCard[] = joined.map((c) => ({
          playerId: c.playerId,
          stageId: c.stageId,
          strokes: JSON.parse(c.strokes) as (number | null)[],
          finished: c.finished,
        }));
        const agg = aggregateStroke(cards, AGG_OPTS);

        // Who was in the match that stopped short.
        const shortened = new Set(
          matches.length ? [matches[0].playerAId, matches[0].playerBId] : [],
        );

        for (const p of players) {
          const a = agg.get(p.id);
          if (!a) {
            // A one-player round has no matches and therefore no cards.
            // Nobody is ranked, and nothing throws.
            expect(n).toBe(1);
            continue;
          }
          finite(a.gross, "gross");
          finite(a.thru, "thru");
          finite(a.parThru, "parThru");
          finite(a.holesOwed, "holesOwed");
          // Never more holes played than the round asked for.
          expect(a.thru).toBeLessThanOrEqual(a.holesOwed);
          // One card per match played, and the holes owed follow THIS round's
          // length. A nine-hole round owing eighteen is the bug this asserts
          // against: it would mark a complete card as stopped short, drop the
          // player out of the standings, and take them out of the money.
          const played = matches.filter(
            (m) => m.playerAId === p.id || m.playerBId === p.id,
          ).length;
          expect(a.holesOwed).toBe(played * holeCount);

          if (shortened.has(p.id)) {
            // Holes conceded and never played. Shown on the board with the
            // holes actually played, and NOT ranked: fourteen against
            // somebody else's eighteen is not a comparison, and nothing may
            // invent a score for a hole nobody played.
            expect(a.stoppedShort, `${p.id} played ${a.thru} of ${a.holesOwed}`).toBe(true);
            expect(isRanked(a)).toBe(false);
            expect(a.thru).toBeLessThan(a.holesOwed);
          } else {
            expect(a.stoppedShort).toBe(false);
            expect(isRanked(a)).toBe(true);
            expect(a.thru).toBe(a.holesOwed);
          }
        }
      });
    }

    it(`joins nothing from an empty ${holeCount}-hole round without throwing`, () => {
      expect(matchStrokeCards([], [])).toEqual([]);
      expect(aggregateStroke([], AGG_OPTS).size).toBe(0);
    });
  }
});

describe("round handicaps, at every field size and every allowance", () => {
  /**
   * What a player plays off in one round, swept across the cross product that
   * actually occurs: three sources, every allowance a round can carry, and
   * fields from one.
   *
   * The invariants are the promises made to Ajay on 2026-08-22, not the current
   * behaviour — a frozen round cannot move, an override belongs to its own
   * round, and both are COURSE handicaps that the allowance is applied to
   * afterwards rather than instead of.
   */
  // 0 means "the organizer said nothing", which takes the format's own
  // allowance; the rest are the ones a committee actually sets.
  const ALLOWANCES = [0, 50, 85, 90, 95, 100];
  // A plus-handicap player is in here deliberately: the arithmetic runs through
  // Math.round on a negative number, and a field of scratch and better is the
  // one nobody sweeps.
  const MEMBER = [-3, 0, 1, 12, 28, 54];

  for (const n of FIELD_SIZES) {
    it(`resolves every source coherently for a field of ${n}`, () => {
      for (let i = 0; i < n; i += 1) {
        const member = MEMBER[i % MEMBER.length];

        const plain = resolveRoundHandicap({ member });
        expect(plain.handicap).toBe(member);
        expect(plain.source).toBe("member");
        expect(plain.editable).toBe(true);
        expect(plain.differsFromCurrent).toBeNull();

        const overridden = resolveRoundHandicap({ member, override: member + 4 });
        expect(overridden.handicap).toBe(member + 4);
        expect(overridden.source).toBe("override");
        // Before a card arrives an override is a decision that can be changed.
        // That is the whole reason it is not frozen at round creation.
        expect(overridden.editable).toBe(true);

        // The freeze takes whatever the round was already using, so freezing
        // re-scores nothing — including when an override is what it was using.
        expect(handicapToFreeze({ member })).toBe(member);
        expect(handicapToFreeze({ member, override: member + 4 })).toBe(member + 4);

        const frozen = handicapToFreeze({ member, override: member + 4 });
        for (const later of MEMBER) {
          // A roster edit AND a change of mind about the override, both after
          // the cards are in. Neither may move the round.
          const played = resolveRoundHandicap({ frozen, member: later, override: later - 2 });
          expect(played.handicap).toBe(frozen);
          expect(played.source).toBe("frozen");
          expect(played.editable).toBe(false);
          finite(played.handicap, "frozen handicap");
          expect(Number.isInteger(played.handicap)).toBe(true);

          // The explanation for "why is my net different in round one" — set
          // when, and only when, there is a difference to explain.
          const current = later - 2;
          expect(played.differsFromCurrent).toBe(frozen === current ? null : current);
        }
      }
    });

    it(`applies the round's allowance on top, not instead, for a field of ${n}`, () => {
      for (const format of FORMAT_NAMES) {
        for (const pct of ALLOWANCES) {
          const allowance = effectiveAllowance(format, pct, "Stroke Play Round");
          expect(allowance).toBeGreaterThan(0);

          for (let i = 0; i < n; i += 1) {
            const member = MEMBER[i % MEMBER.length];
            // Both directions: a committee cutting a scratch player to plus two
            // is what puts a negative through the rounding.
            for (const override of [member + 4, member - 4]) {
              // Same unit throughout. The override replaces the COURSE handicap
              // and the allowance then prices it, exactly as it prices the
              // roster number. One screen taking the override as a Playing
              // Handicap is the five-shot disagreement the 2026-08-12 audit
              // found, in a different disguise.
              const off = resolveRoundHandicap({ member, override }).handicap;
              const playing = playingHandicapFrom(off, allowance);
              expect(playing).toBe(playingHandicapFrom(override, allowance));
              finite(playing, "playing handicap");
              expect(Number.isInteger(playing)).toBe(true);
              // An allowance can only shrink a handicap, never grow one, and it
              // keeps its sign — a plus player stays a plus player.
              expect(Math.abs(playing)).toBeLessThanOrEqual(Math.abs(override));
              expect(Math.sign(playing) === Math.sign(override) || playing === 0).toBe(true);
            }
          }
        }
      }
    });
  }

  it("a card row is not a returned card", () => {
    // The cut writes an empty card for every survivor, and score entry saves a
    // partial one hole by hole. Freezing on the row would tell an organizer
    // that cards are in a fortnight before anyone tees off.
    expect(isReturnedCard(new Array(18).fill(null))).toBe(false);
    expect(isReturnedCard([])).toBe(false);
    expect(isReturnedCard(new Array(9).fill(null))).toBe(false);
    const one: (number | null)[] = new Array(18).fill(null);
    one[7] = 5;
    expect(isReturnedCard(one)).toBe(true);
  });

  it("keys a row the way the database's own constraint does", () => {
    // Two maps keyed differently is how one reader finds an override the other
    // misses.
    expect(roundHandicapKey("s1", "p1")).toBe(roundHandicapKey("s1", "p1"));
    expect(roundHandicapKey("s1", "p1")).not.toBe(roundHandicapKey("p1", "s1"));
  });
});

/**
 * A GUEST WITH NO FIGURE NEVER SITS IN A NET CELL AT NOUGHT (J39/J40 PR 3B, the Golf Pro's D1; PE review 20 Nov).
 * Every format × stage type × scoring basis, alone and beside a gross round in the same event: the gate that Replace
 * and the approval of a self-entered guest share (`figureRefusal`) refuses a guest with no figure exactly when some
 * round counts strokes (net, both or Stableford, worked from the basis by NAME, not through `isNetBasis`), and never
 * in a gross-only event. A figure typed is never refused, and the round plays that guest off more than nought.
 */
describe("a guest with no figure, at every format, round type and scoring basis (D1)", () => {
  const BASES = ["gross", "net", "both", "stableford"];
  const COUNTS_STROKES = new Set(["net", "both", "stableford"]);
  for (const format of FORMAT_NAMES) {
    it(`refuses the blank guest exactly where strokes count, in ${format}`, () => {
      for (const type of STAGE_TYPES) {
        for (const basis of BASES) {
          for (const companion of [null, "gross"]) {
            const bases = companion ? [basis, companion] : [basis];
            const at = `${format} / ${type} / ${bases.join("+")}`;
            const refused = figureRefusal(bases, "Wren Calloway", false);
            expect(refused !== null, at).toBe(bases.some((b) => COUNTS_STROKES.has(b)));
            // A figure typed (even 0) is never refused.
            expect(figureRefusal(bases, "Wren Calloway", true), at).toBeNull();
            if (COUNTS_STROKES.has(basis)) {
              const allowance = effectiveAllowance(format, 0, type);
              const playing = playingHandicapInRound({ format, type, scoringBasis: basis, handicapAllowance: 0 }, { override: 18, sideAllowance: null }, { whole: 0, exact: 0, parStrokes: 0 });
              expect(playing, `${at}: a given 18 at ${allowance}%`).toBeGreaterThan(0);
            }
          }
        }
      }
    });
  }
});

/**
 * A PLAYER WITH NO HANDICAP INDEX, swept (lane N, PR A; review of #1144). Every format × stage type ×
 * scoring basis × "in a net side game" × field size from ONE, with every other player holding no index:
 *
 *   1  who is asked: exactly the no-index players, in a round that counts their strokes (any basis but
 *      gross, or a net side game they are in — a net skins pot or low net on a gross round), and nobody in
 *      a gross round with no net game. Worked from the basis by name, not through `isNetBasis`.
 *   2  what a committee's figure prices to: a Course Handicap for the round (Rules of Golf 3.3b(4)), so the
 *      allowance is taken of it and rounded ONCE, a half up (Rules of Handicapping 6.2a, Appendix C), then
 *      the strokes for a higher par added (6.2b) — worked in integer hundredths here, a route the code
 *      does not take: floor((F × A + 50) / 100) + par strokes.
 */
describe("a player with no handicap index, at every format, round type, basis and field size", () => {
  const BASES = ["gross", "net", "both", "stableford"];
  const FIGURES = [0, 1, 9, 10, 14, 18, 27, 36, 54];
  for (const n of FIELD_SIZES) {
    it(`asks for exactly the no-index players, and prices a given figure by the Rule, in a field of ${n}`, () => {
      const players = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, handicapSource: i % 2 === 0 ? "none" : "manual" }));
      const noIndex = players.filter((p) => p.handicapSource === "none").length;
      for (const format of FORMAT_NAMES) {
        for (const type of STAGE_TYPES) {
          for (const scoringBasis of BASES) {
            for (const netGame of [false, true]) {
              const at = `${format} / ${type} / ${scoringBasis}${netGame ? " + net side game" : ""}`;
              const countsStrokes = scoringBasis !== "gross" || netGame;
              const asked = players.filter((p) => needsCommitteeFigure({ scoringBasis, netGame }, p, null)).length;
              expect(asked, at).toBe(countsStrokes ? noIndex : 0);
              // Once a figure is given (or frozen), nobody is asked, whatever the cell.
              expect(players.filter((p) => needsCommitteeFigure({ scoringBasis, netGame }, p, { override: 0, frozen: null })).length, at).toBe(0);
              expect(players.filter((p) => needsCommitteeFigure({ scoringBasis, netGame }, p, { override: null, frozen: 0 })).length, at).toBe(0);
            }
            const round = { format, type, scoringBasis, handicapAllowance: 0 };
            const allowance = effectiveAllowance(format, 0, type);
            const par = parStrokesApply(format, scoringBasis) ? 1 : 0;
            for (const f of FIGURES) {
              const byTheRule = Math.floor((f * allowance + 50) / 100) + par;
              expect(playingHandicapInRound(round, { override: f, sideAllowance: null }, { whole: 0, exact: 0, parStrokes: 1 }), `${format} / ${type} / ${scoringBasis}: given ${f} at ${allowance}%`).toBe(byTheRule);
            }
          }
        }
      }
    });
  }
});

/**
 * Team draws, swept.
 *
 * The sweep checked `needsTeams(format)` returned a BOOLEAN and stopped
 * there — no side was ever actually drawn. So the combination that matters
 * was untested: a team format with an ODD field, where somebody cannot be
 * paired. Three players into four-ball, five into a scramble of four.
 *
 * The invariant that matters most is not that the draw is balanced. It is
 * that nobody falls out of it. A player who entered, paid, and is on no side
 * is not scored, does not appear in the standings, and takes no part in the
 * money — and nothing on any screen says so.
 */
describe("team draws, at every field size and every team format", () => {
  const TEAM_FORMATS = FORMAT_NAMES.filter((f) => needsTeams(f));

  /** teamProblems reads the members who are PLAYING — the count and each
   *  one's `withdrawn` flag; the rest is shape it needs. */
  const asTeams = (sides: Player[][]): TeamView[] =>
    sides.map((members, i) => ({
      id: `t${i + 1}`,
      name: `Side ${i + 1}`,
      seed: i + 1,
      stageId: null,
      // Not read by teamProblems; present because the shape requires it.
      playingHandicap: 0,
      members: members.map((p, position) => ({
        playerId: p.id,
        name: p.name,
        handicap: p.handicap,
        handicapExact: p.handicap,
        parStrokes: 0,
        playing: null,
        position,
        // Everybody drawn here is playing. `teamProblems` now reads this as
        // well as the count — a side whose partner withdrew on the morning is
        // one short — and this sweep is about the DRAW, not the day.
        withdrawn: false,
      })),
    }));

  for (const format of TEAM_FORMATS) {
    const { min, max } = sideSizeRange(format);

    for (const n of FIELD_SIZES) {
      it(`${format}: a ${n}-player field draws into sides nobody falls out of`, () => {
        const players = field(n);
        const sides = snakeDraw(players, min);

        // NOBODY LOST, NOBODY DUPLICATED. Losing a player loses their score
        // and their share; duplicating one pays them twice.
        const placed = sides.flat().map((p) => p.id);
        expect(placed).toHaveLength(n);
        expect(new Set(placed).size).toBe(n);
        for (const p of players) {
          expect(placed, `${p.id} was drawn onto no side`).toContain(p.id);
        }

        // No side of nobody, and none above what the format allows. A side of
        // one is legal HERE — an odd field has to put the odd player
        // somewhere — but it must be reported, which is asserted below.
        for (const s of sides) {
          expect(s.length).toBeGreaterThan(0);
          expect(s.length).toBeLessThanOrEqual(Math.max(min, max));
        }

        // A one-player field cannot make a side of two, and must not pretend
        // it did. It draws one incomplete side rather than none.
        if (n === 1) expect(sides).toHaveLength(1);

        // THE SHORTFALL IS REPORTED, NOT SWALLOWED. Every side below the
        // format's minimum produces exactly one problem — so an organiser
        // with an odd field is told before the round is played rather than
        // discovering it in the standings afterwards.
        const short = sides.filter((s) => s.length < min).length;
        // Counting one: this sweep is about the DRAW's size, not the count.
        const problems = teamProblems(asTeams(sides), format, 1);
        expect(problems).toHaveLength(short);
        for (const p of problems) {
          expect(p.problem).toBeTruthy();
          expect(p.teamName).toBeTruthy();
        }
      });
    }
  }

  it("draws nothing from an empty field without throwing", () => {
    for (const format of TEAM_FORMATS) {
      const { min } = sideSizeRange(format);
      expect(snakeDraw([], min)).toEqual([]);
      expect(teamProblems([], format, 1)).toEqual([]);
    }
  });
});

/**
 * Forfeits, swept.
 *
 * Every match fixture in this file carried `forfeitedBy: ""`, so a forfeited
 * match was never swept at any field size — and a forfeit is not a cosmetic
 * state. It decides who advances in a bracket and who takes the money.
 *
 * The card here is deliberately one the CONCEDER WAS WINNING: A is three up
 * when A walks in. That is the case worth guarding, because the natural
 * implementation credits the holes already entered and thereby flatters the
 * player who quit — on hole differential, which is what a flight is ranked
 * on. Two players level on points would then be separated in favour of the
 * one who did not finish.
 *
 * A forfeit needs two players, so this starts at a field of two rather than
 * one — the one-player case is swept by the block above, which has no
 * matches at all.
 */
describe("forfeits, at every field size", () => {
  /** A is three up and then concedes: holes entered, match unfinished. */
  const CONCEDED_WHILE_AHEAD = [
    ...new Array(3).fill("A"),
    ...new Array(15).fill(null),
  ] as Match["holes"];

  const HALVED = new Array(18).fill("H") as Match["holes"];

  const roundRobinWithForfeit = (players: Player[]): Match[] => {
    const out: Match[] = [];
    for (let i = 0; i < players.length; i += 1) {
      for (let j = i + 1; j < players.length; j += 1) {
        const first = out.length === 0;
        out.push({
          id: `m${i}-${j}`,
          stageId: "s1",
          groupId: "g1",
          round: 1,
          playerAId: players[i].id,
          playerBId: players[j].id,
          holes: first ? CONCEDED_WHILE_AHEAD : HALVED,
          // The first match only: player A walks in while three up.
          ...(first ? { forfeitedBy: players[i].id } : {}),
        });
      }
    }
    return out;
  };

  /** A concession is a result of the match (Rule 3.2b), so a cleared match holds none: nobody has played it, won it or lost it. */
  for (const n of FIELD_SIZES.filter((n) => n >= 2)) {
    it(`cleared, the same ${n}-player round has no result left, the concession included`, () => {
      const players = field(n);
      const cleared = roundRobinWithForfeit(players).map((m) => {
        const blank = noResult(m.holes.length);
        return { ...m, ...blank, resultOnly: null, holes: JSON.parse(blank.holes) as Match["holes"] };
      });
      for (const s of aggregateStats(players, cleared, DEFAULT_SCORING).values()) {
        expect([s.played, s.wins, s.losses, s.ties, s.points, s.holesWon]).toEqual([0, 0, 0, 0, 0, 0]);
      }
      expect(cleared.some((m) => matchCardFinished({ holes: JSON.stringify(m.holes), forfeitedBy: m.forfeitedBy }))).toBe(false);
    });
  }

  for (const n of FIELD_SIZES.filter((n) => n >= 2)) {
    it(`settles a ${n}-player round in which somebody concedes while ahead`, () => {
      const players = field(n);
      const matches = roundRobinWithForfeit(players);
      const forfeited = matches[0];
      const quitter = players[0].id;
      const opponent = players[1].id;

      // A conceded match is FINISHED, however incomplete its card. A bracket
      // that waits for it to be completed waits forever.
      // matchCardFinished reads the STORED shape, where holes is JSON text.
      // The standings model holds them as an array. Two shapes of one thing,
      // so the conversion is done here rather than pretended away.
      expect(
        matchCardFinished({
          holes: JSON.stringify(forfeited.holes),
          forfeitedBy: forfeited.forfeitedBy,
        }),
      ).toBe(true);

      const stats = aggregateStats(players, matches, DEFAULT_SCORING);
      expect(stats.size).toBe(n);

      const q = stats.get(quitter);
      const o = stats.get(opponent);
      expect(q, "the conceder is missing from the standings").toBeTruthy();
      expect(o, "the opponent is missing from the standings").toBeTruthy();
      if (!q || !o) return;

      // The match is decided AGAINST the player who walked in, never for him.
      expect(q.losses).toBeGreaterThanOrEqual(1);
      expect(o.wins).toBeGreaterThanOrEqual(1);
      // Both are recorded as having played it: a forfeit is a result, not an
      // absence, and a round where one side played and the other did not
      // would put the two out of step for the rest of the standings.
      expect(q.played).toBe(o.played);

      // THE CONCEDED HOLES ARE DISCARDED. Every other match in this round is
      // halved and wins nobody a hole, so the conceder's hole count can only
      // be non-zero if the three he was up were credited to him.
      expect(q.holesWon, "the conceder was credited holes he walked away from").toBe(0);

      for (const s of stats.values()) {
        finite(s.points, "points");
        finite(s.totalPoints, "totalPoints");
        finite(s.holesWon, "holesWon");
        expect(s.played).toBeGreaterThanOrEqual(0);
      }

      // The board still ranks everybody, with the forfeit in it, and nobody
      // is dropped.
      const ranked = rankPlayers(players, stats, DEFAULT_SCORING, matches);
      expect(ranked).toHaveLength(n);
      expect(new Set(ranked.map((r) => r.player.id)).size).toBe(n);

      /**
       * COMPETITION RANKING, not one place each.
       *
       * This asserted `1..n`, which only held because the chain ended in
       * `lower-handicap` and this field's handicaps are distinct — so a
       * handicap, which is not a result, was quietly separating players the
       * forfeit had left level. A four-player round here settles as
       * `[1, 2, 2, 4]`: two players share second, and the next is fourth
       * rather than a third nobody earned.
       */
      const ranks = ranked.map((r) => r.rank);
      ranks.forEach((rank, i) => {
        if (i === 0) expect(rank, "the board starts at 1").toBe(1);
        else expect([ranks[i - 1], i + 1], `rank ${i} skipped or went backwards`).toContain(rank);
      });
    });
  }
});

/**
 * WHICH ROUND ROBIN OF A SERIES IS BEING PLAYED, at every field size (F-RR-NEXT). Two rounds, both drawn at the start. A
 * match is over when one side leads by more holes than remain (Rule 3.2a(3)), and not when its first hole is in: the round
 * stays Round 1 while any match of it is still out. One never finished holds nobody once those out on Round 2 outnumber
 * those who are not.
 */
describe("a round robin opens the next round only when it is over, at every field size", () => {
  const card = (won: number) => JSON.stringify([...new Array(won).fill("A"), ...new Array(18 - won).fill(null)]);
  const TODAY = "2027-01-04";
  /** Two rounds, the second on this day, or on none. */
  const series = (second = "") => [{ id: "r1", closedAt: null, playedOn: "" }, { id: "r2", closedAt: null, playedOn: second }];
  const ONE_HOLE = card(1);
  const TEN_AND_EIGHT = card(10);

  for (const n of FIELD_SIZES) {
    it(`${n} player(s)`, () => {
      const perRound = Math.floor(n / 2);
      /** Round 1 with this many matches over and the rest one hole old; Round 2 with this many begun and the rest blank. */
      const at = (over: number, out: number, day: string | null = null, second = "") =>
        currentRoundIndex(series(second), Array.from({ length: perRound }, (_, i) => [
          { stageId: "r1", holes: i < over ? TEN_AND_EIGHT : ONE_HOLE, startHole: 1 },
          { stageId: "r2", holes: i < out ? ONE_HOLE : card(0), startHole: 1 },
        ]).flat(), day, TODAY);
      if (perRound === 0) return expect(at(0, 0), "nobody to play").toBe(-1);
      for (let over = 0; over < perRound; over += 1) {
        for (let out = 0; out <= perRound; out += 1) {
          const cell = `${over} of ${perRound} over, ${out} out on Round 2`;
          expect(at(over, out), cell).toBe(out > perRound - out ? 1 : 0);
          // Round 2's own day has come (18 Dec 2026): league night is the calendar, whatever is still out on Round 1.
          expect(at(over, out, "r2"), `${cell}, on its own day`).toBe(1);
          // A day still to come on Round 2 changes nothing while a match of Round 1 is out.
          expect(at(over, out, null, "2027-01-05"), `${cell}, Round 2 tomorrow`).toBe(out > perRound - out ? 1 : 0);
        }
      }
      for (let out = 0; out <= perRound; out += 1) {
        const cell = `every match over, ${out} of ${perRound} out on Round 2`;
        expect(at(perRound, out), cell).toBe(1);
        // The night's table stays up until Round 2's own day, or until more than half of Round 2 is out (18 Dec 2026).
        expect(at(perRound, out, null, "2027-01-05"), `${cell}, Round 2 tomorrow`).toBe(out > perRound - out ? 1 : 0);
        expect(at(perRound, out, "r2", TODAY), `${cell}, Round 2 today`).toBe(1);
      }
    });
  }
});

/**
 * A result held in dispute, at every field size (2026-11-08, found by J49).
 *
 * The server holds a disputed match off the table by blanking its holes to
 * `"[]"` (`onBoard`), and `resolveMatch([])` is complete and halved — so the
 * table gave both players a match played and a halve while the Committee had
 * not ruled. Rule 3.2a(3): a match is decided when one side leads by more holes
 * than remain; with none played, nothing is decided.
 *
 * The invariant, in every cell: a held result moves NOTHING — the table with
 * it is the table without it — and once the hold is lifted it counts exactly
 * once, for both players. Every other match in the round is a played-out
 * halve, so a phantom halve is indistinguishable by shape and only the
 * counting can tell them apart.
 */
describe("a result held in dispute, at every field size", () => {
  const PLAYED_HALVE = [...new Array(9).fill("A"), ...new Array(9).fill("B")] as Match["holes"];
  /** What the disputed card says: A won 3&2. */
  const DISPUTED_CARD = [...new Array(3).fill("A"), ...new Array(13).fill("H"), null, null] as Match["holes"];
  const SCORING = { ...DEFAULT_SCORING, playPts: 1 };

  const asStored = (scoreStatus: string, holes: Match["holes"]): Match["holes"] =>
    JSON.parse(onBoard({ scoreStatus, holes: JSON.stringify(holes), forfeitedBy: "" }).holes) as Match["holes"];

  const roundRobin = (players: Player[], firstStatus: string): Match[] => {
    const out: Match[] = [];
    for (let i = 0; i < players.length; i += 1) {
      for (let j = i + 1; j < players.length; j += 1) {
        const first = out.length === 0;
        out.push({
          id: `m${i}-${j}`,
          stageId: "s1",
          groupId: "g1",
          round: 1,
          playerAId: players[i].id,
          playerBId: players[j].id,
          holes: first ? asStored(firstStatus, DISPUTED_CARD) : PLAYED_HALVE,
          forfeitedBy: "",
        });
      }
    }
    return out;
  };

  for (const n of FIELD_SIZES) {
    it(`a ${n}-player round robin with one result held: the table is the table without it`, () => {
      const players = field(n);
      const withHeld = roundRobin(players, "disputed");
      const withoutHeld = withHeld.slice(1);

      const held = aggregateStats(players, withHeld, SCORING);
      const absent = aggregateStats(players, withoutHeld, SCORING);
      expect(held.size).toBe(n);
      for (const p of players) {
        expect(held.get(p.id), `${p.id}'s line moved for a held result`).toEqual(absent.get(p.id));
      }

      // Counted from what SHOULD be there: every played-out match is one
      // halve for each of its two players, and the held one is none.
      const decided = withoutHeld.length;
      const sum = (f: (s: { played: number; ties: number }) => number) => [...held.values()].reduce((t, s) => t + f(s), 0);
      expect(sum((s) => s.played)).toBe(2 * decided);
      expect(sum((s) => s.ties)).toBe(2 * decided);

      const rankedHeld = rankPlayers(players, held, SCORING, withHeld);
      const rankedAbsent = rankPlayers(players, absent, SCORING, withoutHeld);
      expect(rankedHeld.map((r) => [r.player.id, r.rank])).toEqual(rankedAbsent.map((r) => [r.player.id, r.rank]));

      // Lifted: the Committee rules, the card comes back, and A's 3&2 counts
      // once for each of the two players and nobody else.
      if (n >= 2) {
        const settled = aggregateStats(players, roundRobin(players, "confirmed"), SCORING);
        const [a, b] = [withHeld[0].playerAId, withHeld[0].playerBId];
        for (const p of players) {
          const before = held.get(p.id)!;
          const after = settled.get(p.id)!;
          const inIt = p.id === a || p.id === b;
          expect(after.played - before.played, `${p.id} played`).toBe(inIt ? 1 : 0);
        }
        expect(settled.get(a)!.wins - held.get(a)!.wins).toBe(1);
        expect(settled.get(b)!.losses - held.get(b)!.losses).toBe(1);
      }
    });
  }
});

/**
 * The interclub league table, swept.
 *
 * This block used to sweep `domain/season.ts`, a team-season engine that no
 * screen ever called and that was retired on 2026-09-27. The table that
 * DOES rank sides across weeks is the interclub league: clubs are flights,
 * `leagueTable` totals their meeting points, `orderClubs` orders them, and
 * `LeagueTable` prints the places `placesByValue` gives. So the invariants
 * worth keeping from that sweep are pointed here.
 *
 * The combination that matters is still a club that MISSED a week. Points
 * count upward, so a raw total already costs an absentee the week it missed.
 * The fault to catch is somebody "fixing" that into an average, which would
 * hand the league to whoever played their best week and then stopped. So the
 * fixture's absentee has the BEST points per meeting and a LOWER total than
 * the club that turned up every week. Only an order on the total puts the
 * two the right way round.
 *
 * Week counts start at ZERO because a league's table is looked at before the
 * first meeting. Every club is listed then, all level on nothing.
 */
describe("interclub league table, at every club count and week count", () => {
  const WEEK_COUNTS = [0, 1, 2, 3, 6];
  // win-percentage divides by meetings played, and a club yet to play has
  // played none. Head-to-head over an empty record decides nothing. Both are
  // in the chain so that the sort is exercised on the rows that could break it.
  const CHAIN = ["win-percentage", "head-to-head"] as const;
  const NO_MEETINGS: HeadToHead = new Map();

  /**
   * Club 0 wins every meeting it plays (2 points each) and sits out the last
   * week. Club 1 plays every week and halves one of them, so it is BEHIND
   * club 0 per meeting and AHEAD of it on the total. The others score on
   * `i % 3`, so that real ties on points turn up at every size.
   */
  const clubsFor = (n: number, weeks: number): ClubRecord[] =>
    Array.from({ length: n }, (_, i) => {
      const played = i === 0 && weeks > 0 ? weeks - 1 : weeks;
      const perWeek = i === 0 ? 2 : i === 1 ? 2 : i % 3;
      const points = i === 1 && weeks > 0 ? perWeek * played - 1 : perWeek * played;
      const won = i <= 1 ? Math.max(0, played - (i === 1 ? 1 : 0)) : i % 3 === 2 ? played : 0;
      return {
        clubId: `c${i + 1}`,
        name: `Club ${i + 1}`,
        points,
        played,
        won,
        holesWon: 0,
        holesLost: 0,
      };
    });

  for (const weeks of WEEK_COUNTS) {
    for (const n of FIELD_SIZES) {
      it(`${n} club(s) over ${weeks} week(s)`, () => {
        const clubs = clubsFor(n, weeks);
        const table = orderClubs(clubs, [...CHAIN], NO_MEETINGS);

        // Every club appears exactly once. A league table with a club missing
        // reads as a bug on a clubhouse screen.
        expect(table).toHaveLength(n);
        expect(new Set(table.map((r) => r.clubId)).size).toBe(n);

        // The rows come through the sort unchanged, so a club that missed a
        // week still says so beside its total rather than being given a
        // meeting it never played.
        if (weeks > 1) {
          const sat = table.find((r) => r.clubId === "c1");
          expect(sat?.played, "the club that missed a week").toBe(weeks - 1);
        }

        // The order does not depend on the order the clubs were read in. A
        // comparator that returns NaN — a win-percentage over no meetings,
        // for one — gives an order that does.
        const reversed = orderClubs([...clubs].reverse(), [...CHAIN], NO_MEETINGS);
        expect(reversed.map((r) => r.clubId)).toEqual(table.map((r) => r.clubId));

        // THE ORDER IS RIGHT, not merely complete: most points first, and
        // never a club above one with more points.
        for (let i = 1; i < table.length; i += 1) {
          const above = table[i - 1];
          const below = table[i];
          expect(
            above.points,
            `${above.clubId} (${above.points} pts over ${above.played}) placed above ${below.clubId} (${below.points} over ${below.played})`,
          ).toBeGreaterThanOrEqual(below.points);
        }

        // Turning up counts. The club that played every week is ahead of the
        // one with the better rate that missed a week.
        if (n >= 2 && weeks > 1) {
          const at = (id: string) => table.findIndex((r) => r.clubId === id);
          expect(at("c2"), "the absentee was ranked on its rate, not its total").toBeLessThan(at("c1"));
        }

        // The places the screen prints. Everybody is placed, first is 1, a
        // tie on points shares a place, and the next place skips: T2, T2, 4.
        const places = placesByValue(table, (r) => r.points, () => true);
        expect(places.every((p) => p !== null)).toBe(true);
        if (n > 0) expect(places[0]).toBe(1);
        places.forEach((p, i) => {
          if (i === 0) return;
          const prev = places[i - 1] as number;
          if (table[i].points === table[i - 1].points) expect(p, `row ${i} did not share a tie`).toBe(prev);
          else expect(p, `row ${i} did not skip past the tie`).toBe(i + 1);
        });
      });
    }
  }

  it("gives an empty table for a league with no clubs", () => {
    expect(orderClubs([], [...CHAIN], NO_MEETINGS)).toEqual([]);
    expect(placesByValue([] as ClubRecord[], (r) => r.points, () => true)).toEqual([]);
  });

  /**
   * FD5: an unplaced row is invisible to the places around it.
   *
   * The invariant (Golf Pro's ruling, 8 Dec 2026: a place is one more than the
   * number of placed rows that did better): the place shown for a placed row
   * depends only on the placed rows above it and its level group, never on
   * unplaced rows. So the places a table gives with rows that hold none put
   * between its rows are exactly the places it gives without them, and every
   * unplaced row is null. Swept with one such row at every gap and two at
   * every pair of gaps, over the real league table at every field size.
   */
  for (const n of FIELD_SIZES) {
    it(`${n} club(s): places do not move when unplaced rows are put between them`, () => {
      const table = orderClubs(clubsFor(n, 3), [...CHAIN], NO_MEETINGS);
      type Cell = { club: ClubRecord | null };
      const valueOf = (c: Cell) => c.club?.points ?? 0;
      const placed = (c: Cell) => c.club !== null;
      const bare = placesByValue(table.map((club) => ({ club })), valueOf, placed);
      // The table has real ties at most sizes (points on i % 3), so the sweep
      // crosses level groups, not only rows that differ.
      if (n >= 6) expect(new Set(bare).size, "the fixture holds a tie").toBeLessThan(n);

      const gapSets: number[][] = [];
      for (let a = 0; a <= n; a += 1) {
        gapSets.push([a]);
        for (let b = a; b <= n; b += 1) gapSets.push([a, b]);
      }
      for (const gaps of gapSets) {
        const cells: Cell[] = [];
        table.forEach((club, i) => {
          for (const g of gaps) if (g === i) cells.push({ club: null });
          cells.push({ club });
        });
        for (const g of gaps) if (g === n) cells.push({ club: null });
        const got = placesByValue(cells, valueOf, placed);
        expect(got.filter((p) => p !== null), `unplaced rows at ${gaps.join(",")}`).toEqual(bare);
        cells.forEach((c, i) => {
          if (c.club === null) expect(got[i], `the unplaced row at ${i} holds a place`).toBeNull();
        });
      }
    });
  }
});

/**
 * The tee policy, swept.
 *
 * "one" is a CONDITION OF COMPETITION — everyone off the whites — and Rule
 * 6.1b makes departing from it a penalty. So the question this asks is not
 * whether the arithmetic is right but whether a player's stored preference
 * can override the committee. It could, everywhere, until the policy existed.
 *
 * The failure it guards is silent in the worst way: the field plays one set
 * of tees and the app scores some of them off another, so the strokes are
 * wrong for exactly the players who had a preference saved.
 */
describe("tee policy, on every field size", () => {
  const WHITE = { courseRating: 70, slopeRating: 113, par: 72 };
  // Deliberately a longer, higher-rated set: under WHS the (CR - par) term
  // gives it more strokes, so choosing the wrong one is VISIBLE in the number
  // rather than being a difference only a rating nerd would notice.
  const BLUE = { courseRating: 74, slopeRating: 113, par: 72 };
  const RATINGS = new Map([
    ["white", WHITE],
    ["blue", BLUE],
  ]);

  it("names the three policies and nothing else", () => {
    // A fourth value would need a decision everywhere the policy is read.
    // There WAS a fourth — `player`, "Players choose their own tees" — retired
    // on 2026-10-13: the organizer decides the tees. It was scored as `own`.
    expect([...TEE_POLICY].sort()).toEqual(["flight", "one", "own"]);
  });

  it("reads a tournament stored with the retired policy as the one it was scored as", () => {
    expect(readTeePolicy("player")).toBe("own");
    for (const policy of TEE_POLICY) expect(readTeePolicy(policy)).toBe(policy);
    // And the resolver itself, handed the old word raw, still lets a player's own set count.
    expect(teeIdFor("player", "blue", null, "white", () => true, null)).toBe("blue");
  });

  for (const n of FIELD_SIZES) {
    it(`holds a ${n}-player field to one set when the competition says so`, () => {
      // Half the field has a preference for the longer tee on their record.
      const players = field(n).map((p, i) => ({
        id: p.id,
        handicap: 18,
        teeId: i % 2 === 0 ? "blue" : null,
        flightTeeId: null,
      }));

      const one = courseHandicapMap(players, RATINGS, "white", 18, "one");
      const own = courseHandicapMap(players, RATINGS, "white", 18, "own");

      // UNDER "one", EVERYBODY GETS THE ROUND'S TEE. Not most of them: the
      // whole point is that a saved preference cannot quietly opt somebody
      // out of the condition the committee set.
      const off = (t: typeof WHITE) => Math.round(18 * (t.slopeRating / 113) + (t.courseRating - t.par));
      for (const p of players) {
        expect(one.get(p.id), `${p.id} was not held to the round's tee`).toBe(off(WHITE));
      }

      // And under "own" the preference is honoured, which is the behaviour
      // every tournament had before the setting existed. Asserted so that
      // "one" passing cannot be an accident of both branches being equal.
      for (const [i, p] of players.entries()) {
        expect(own.get(p.id)).toBe(off(i % 2 === 0 ? BLUE : WHITE));
      }
      if (n >= 2) expect(off(BLUE)).not.toBe(off(WHITE));
    });
  }

  it("falls back to the round's tee when a player has none, under either policy", () => {
    const players = [{ id: "p1", handicap: 10, teeId: null, flightTeeId: null }];
    for (const policy of TEE_POLICY) {
      const m = courseHandicapMap(players, RATINGS, "white", 18, policy);
      expect(m.get("p1")).toBe(Math.round(10 + (WHITE.courseRating - WHITE.par)));
    }
  });

  /**
   * The `flight` policy, through the MAP rather than the pure function.
   *
   * `teeIdFor("flight", …, here)` was asserted directly and was always right. What
   * nothing asserted was `courseHandicapMap` honouring it — and every fixture
   * in this file built players without a `flightTeeId`, so a map that ignored
   * the field passed the whole sweep. It did ignore it: the field's tee lives
   * on `Group.teeId` and not one of the eight call sites ever joined it, so a
   * club championship off three sets scored everybody off the default one.
   *
   * `IndexHolder.flightTeeId` is required now, which is what makes forgetting
   * it a compile error rather than a silent wrong answer.
   */
  for (const n of FIELD_SIZES) {
    it(`gives a ${n}-player field its own flight's tees under "flight"`, () => {
      // Two divisions: even seeds off the blues, odd off the whites, exactly
      // as a club championship sets it per flight rather than per player.
      const players = field(n).map((p, i) => ({
        id: p.id,
        handicap: 18,
        // Nobody has a personal preference — the flight is the only signal.
        teeId: null,
        flightTeeId: i % 2 === 0 ? "blue" : "white",
      }));

      const m = courseHandicapMap(players, RATINGS, "white", 18, "flight");
      const off = (t: { courseRating: number; par: number }) =>
        Math.round(18 * (113 / 113) + (t.courseRating - t.par));

      players.forEach((p, i) => {
        expect(m.get(p.id)).toBe(off(i % 2 === 0 ? BLUE : WHITE));
      });
      // And the two divisions really do differ, or the assertion above is
      // satisfied by any implementation at all.
      if (n >= 2) expect(off(BLUE)).not.toBe(off(WHITE));
    });
  }

  it("falls back to the round's tee for a flight that claims none", () => {
    const players = [{ id: "p1", handicap: 10, teeId: "blue", flightTeeId: null }];
    // Under "flight" the FLIGHT decides, and a player's own preference does
    // not get to override it — so a flight claiming nothing lands on the
    // round's set rather than on that player's blue.
    const m = courseHandicapMap(players, RATINGS, "white", 18, "flight");
    expect(m.get("p1")).toBe(Math.round(10 + (WHITE.courseRating - WHITE.par)));
  });

  /**
   * ONE COURSE, so every set named below is on it.
   *
   * `teeIdFor` takes a fifth argument now — whether a set is at the course
   * being played — because a stored `Player.teeId` names a row on ONE course
   * and a tournament can be played on several. These blocks are about
   * PRECEDENCE, which is a separate question, so they answer yes to all of it
   * and the cross-course behaviour is asserted on its own below.
   */
  const here = () => true;

  it("resolves the id itself the same way, so one reader answers for all", () => {
    // teeIdFor is what both the scoring path and the printed card go through.
    // Arguments are (policy, player, flight, round, is-it-on-this-course).
    expect(teeIdFor("one", "blue", null, "white", here, null)).toBe("white");
    expect(teeIdFor("own", "blue", null, "white", here, null)).toBe("blue");
    expect(teeIdFor("own", null, null, "white", here, null)).toBe("white");
    // No round tee and no player tee is "unrated", not a crash.
    expect(teeIdFor("one", "blue", null, null, here, null)).toBe("");
    // An unrecognised policy behaves as "own" — a bad stored value must not
    // silently impose a restriction nobody chose.
    expect(teeIdFor("nonsense", "blue", null, "white", here, null)).toBe("blue");
  });

  it("lets a FLIGHT claim its own tees, which is how a club championship works", () => {
    // Championship off the blues, seniors off the whites, ladies off the reds:
    // three decisions rather than one per player, which is the only version a
    // club would actually use on a field of 120.
    expect(teeIdFor("flight", null, "white", "blue", here, null)).toBe("white");
    // A flight claiming nothing falls through to the round's set.
    expect(teeIdFor("flight", null, null, "blue", here, null)).toBe("blue");

    // SPECIFICITY WINS ABOVE THE POLICY, AND THE POLICY IS THE FLOOR.
    // "By division" means the flight may differ and an individual may not —
    // otherwise one player quietly opting onto another set would break the
    // division the committee drew.
    expect(teeIdFor("flight", "red", "white", "blue", here, null)).toBe("white");
    // "One set for everyone" overrides both, which is what it says.
    expect(teeIdFor("one", "red", "white", "blue", here, null)).toBe("blue");
    // Where individuals may differ, a player beats their flight, and a flight
    // beats the round.
    expect(teeIdFor("own", "red", "white", "blue", here, null)).toBe("red");
    expect(teeIdFor("own", null, "white", "blue", here, null)).toBe("white");
    expect(teeIdFor("player", null, "white", "blue", here, null)).toBe("white");
  });

  it("steps past a set that is not at the course being played", () => {
    /**
     * A stored `Player.teeId` names a row on ONE course, and a tournament can
     * be played on several — a two-day member-guest, a league with no fixed
     * venue. Honouring it at another club does not give a stale answer; it
     * gives a slope and a course rating from somewhere else, while everybody
     * WITHOUT a stored tee is priced correctly beside them. Measured on a
     * two-venue fixture: 17 strokes where 7 is right.
     *
     * The round's own set is never filtered — `teeForPlay` resolved it against
     * this very course, so asking again would be asking the answer whether it
     * is the answer.
     */
    const atThisCourse = (id: string) => id === "home-white" || id === "home-blue";

    // The player's set is at another club: fall through to the round's.
    expect(teeIdFor("own", "away-red", null, "home-white", atThisCourse, null)).toBe("home-white");
    // So is the flight's — a division drawn at one venue does not travel.
    expect(teeIdFor("flight", null, "away-red", "home-white", atThisCourse, null)).toBe("home-white");
    // Both, falling all the way through.
    expect(teeIdFor("own", "away-red", "away-blue", "home-white", atThisCourse, null)).toBe("home-white");
    // A player's set that IS here still wins, which is the whole point of the
    // preference existing.
    expect(teeIdFor("own", "home-blue", null, "home-white", atThisCourse, null)).toBe("home-blue");
    // And the round's own set is taken whether or not the predicate likes it.
    expect(teeIdFor("one", "home-blue", null, "away-red", atThisCourse, null)).toBe("away-red");
  });
});

/**
 * THE PAR A COURSE HANDICAP IS WORKED FROM IS THE CARD'S, AT EVERY TYPED TEE PAR, ALLOWANCE AND HOLE
 * COUNT (GP-1a, 6 Dec 2026; the Golf Pro's check and follow-up (a)).
 *
 * The invariant, by the Golf Pro's route (Rules of Handicapping 6.1), which never builds a Course
 * Handicap the way the code does: for every player, whatever their tees,
 *
 *     net to-par (100%) = gross - Course Rating - Index x Slope / 113    (to within rounding)
 *
 * so the playing handicap must be the whole number nearest `allowance x (Index x Slope/113 + CR - P)`
 * where P is the par of the CARD the holes are scored on, not the par typed for the tee. Worked here in
 * WHOLE NUMBERS (index and rating in tenths, everything over 1130, or 113000 with the allowance in
 * per cent), half up, sharing neither formula nor floating point with `domain/handicap.ts`.
 *
 * Tees typed ABOVE, EQUAL TO and BELOW the card, on a card of 72 and on a par-71 card of 35 and 36, at
 * 100% and 95%, with decimal indexes, one of them (12.5) only ONE stroke out at 95% under the old par,
 * where 4.2 and 18.3 are two. With one card per round, Rule 6.2b gives nobody anything. A nine halves the
 * eighteen's Course Handicap (CR / 2, par / 2: a par-71 card is 35.5 a nine), and Stableford points with
 * no hole on the floor are 18 + the playing handicap for a round of bogeys.
 */
describe("a Course Handicap is worked from the par of the card being scored, at every typed par, allowance and hole count", () => {
  const halfUp = (num: number, den: number) => Math.floor((2 * num + den) / (2 * den));
  /** Rule 6.1b: a nine's index is half the 18-hole index, ROUNDED TO A TENTH (5.1c, .05 up), in tenths here. */
  const halfIndex10 = (i10: number) => Math.floor((i10 + 1) / 2);
  const CARD_72 = new Array(18).fill(4);
  const CARD_71 = [4, 4, 3, 4, 5, 4, 3, 4, 4, 4, 4, 3, 5, 4, 4, 4, 4, 4];
  const sumOf = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  /** Ratings in tenths: zz-White as in the ruling, typed at the par named; zz-Red a ladies' set. */
  const setsFor = (card: number[]) => [
    { id: "above", name: "zz-Above", cr10: 694, slope: 124, typed: sumOf(card) + 2 },
    { id: "equal", name: "zz-Equal", cr10: 694, slope: 124, typed: sumOf(card) },
    { id: "below", name: "zz-Below", cr10: 694, slope: 124, typed: sumOf(card) - 2 },
    { id: "red", name: "zz-Red", cr10: 731, slope: 130, typed: sumOf(card) - 1 },
  ];
  const INDEXES10 = [42, 125, 183];

  for (const card of [CARD_72, CARD_71]) {
    const P = sumOf(card);
    const sets = setsFor(card);
    const tees: TeeWithCard[] = sets.map((s, i) => ({
      id: s.id,
      courseId: "zz-course",
      name: s.name,
      courseRating: s.cr10 / 10,
      slopeRating: s.slope,
      par: s.typed,
      position: i,
      pars: "",
      course: { pars: JSON.stringify(card), strokeIndex: "" },
    }));
    const players = sets.flatMap((s) =>
      INDEXES10.map((i10) => ({ id: `${s.id}-${i10}`, handicap: i10 / 10, teeId: s.id, flightTeeId: null, set: s, i10 })),
    );
    /** The numerator over 1130 of `Index x Slope/113 + CR - P`, by the Rules, with the CARD's par. */
    const numer = (p: (typeof players)[number]) => p.i10 * p.set.slope + 113 * (p.set.cr10 - 10 * P);

    for (const allowance of [100, 95]) {
      it(`card of ${P}, ${allowance}%: every typed par plays off the card's, and 6.2b gives nothing`, () => {
        const map = courseHandicapMap(players, teeRatingsOf(tees), "equal", 18, "own", players);
        for (const p of players) {
          const want = halfUp(allowance * numer(p), 113000);
          const got = roundPlayingHandicap(map.exact(p.id)!, allowance, map.parStrokes(p.id));
          expect(got, `${p.set.name} typed ${p.set.typed}, index ${p.i10 / 10}`).toBe(want);
          expect(map.parStrokes(p.id)).toBe(0);
          // The invariant itself, for a round of 90: net to-par within half a stroke of gross - CR - I x S/113.
          if (allowance === 100) {
            const netToPar = 90 - got - P;
            const rules = (1130 * 90 - 113 * p.set.cr10 - p.i10 * p.set.slope) / 1130;
            expect(Math.abs(netToPar - rules)).toBeLessThanOrEqual(0.5);
          }
        }
      });
    }

    it(`card of ${P}, a nine: half the eighteen's Course Handicap, the par the card's halved`, () => {
      const map = courseHandicapMap(players, teeRatingsOf(tees), "equal", 9, "own", players);
      for (const p of players) {
        // Rule 6.1b: (I9 x S/113) + CR/2 - P/2, I9 the half index rounded to a tenth, over 2260 in whole numbers.
        const nine = 2 * halfIndex10(p.i10) * p.set.slope + 113 * (p.set.cr10 - 10 * P);
        expect(map.get(p.id), `${p.set.name}, index ${p.i10 / 10}`).toBe(halfUp(nine, 2260));
      }
    });

    it(`card of ${P}, Stableford at 95%: a round of bogeys scores 18 + the card's playing handicap`, () => {
      const map = courseHandicapMap(players, teeRatingsOf(tees), "equal", 18, "own", players);
      const si = Array.from({ length: 18 }, (_, h) => h + 1);
      for (const p of players) {
        const ph = playingHandicapFrom(map.exact(p.id)!, 95);
        // Every hole a bogey and at least one point, so no hole is on the floor (the Golf Pro's correction B).
        const points = card.reduce((sum, par, h) => sum + stablefordPointsForHole(par + 1, par, holeStrokesReceived(ph, si[h], 18)), 0);
        expect(points, `${p.set.name} typed ${p.set.typed}, index ${p.i10 / 10}`).toBe(18 + halfUp(95 * numer(p), 113000));
      }
    });
  }

  /**
   * RULE 6.2b STILL GIVES THE STROKE WHERE A SET HAS A CARD OF A HIGHER PAR. A ladies' set whose OWN card
   * (`Tee.pars`) is par 72 on a par-71 course: her Course Handicap is worked from 72, the allowance taken
   * of it and rounded once, and the difference from the field's lowest par (71) added whole. Counted
   * against the round's par-71 card, her net to-par is still gross - CR - Index x S/113.
   */
  for (const allowance of [100, 95, 85]) {
    it(`a ladies' set with its own par-72 card on a par-71 course, ${allowance}%: the allowance of a CH from 72, then 1 stroke (6.2b)`, () => {
      const LADIES_72 = [...CARD_71.slice(0, 4), 6, ...CARD_71.slice(5)];
      expect(LADIES_72.reduce((a, b) => a + b, 0)).toBe(72);
      const tees: TeeWithCard[] = [
        { id: "white", courseId: "zz-course", name: "zz-White", courseRating: 69.4, slopeRating: 124, par: 71, position: 0, pars: "", course: { pars: JSON.stringify(CARD_71), strokeIndex: "" } },
        { id: "red", courseId: "zz-course", name: "zz-Red", courseRating: 73.1, slopeRating: 130, par: 72, position: 1, pars: JSON.stringify(LADIES_72), course: { pars: JSON.stringify(CARD_71), strokeIndex: "" } },
      ];
      const players = [42, 125, 183].flatMap((i10) => [
        { id: `w-${i10}`, handicap: i10 / 10, teeId: "white", flightTeeId: null, i10, slope: 124, cr10: 694, par: 71 },
        { id: `r-${i10}`, handicap: i10 / 10, teeId: "red", flightTeeId: null, i10, slope: 130, cr10: 731, par: 72 },
      ]);
      const map = courseHandicapMap(players, teeRatingsOf(tees), "white", 18, "own", players);
      for (const p of players) {
        const extra = p.par - 71;
        const want = halfUp(allowance * (p.i10 * p.slope + 113 * (p.cr10 - 10 * p.par)), 113000) + extra;
        expect(map.parStrokes(p.id), p.id).toBe(extra);
        expect(roundPlayingHandicap(map.exact(p.id)!, allowance, map.parStrokes(p.id)), p.id).toBe(want);
        if (allowance === 100) {
          const rules = (1130 * 90 - 113 * p.cr10 - p.i10 * p.slope) / 1130;
          expect(Math.abs(90 - want - 71 - rules), p.id).toBeLessThanOrEqual(0.5);
        }
      }
    });
  }

  /**
   * THE STROKE FOR A HIGHER PAR IS INSIDE THE COUNTBACK'S FRACTION, AND HERE IT DECIDES SECOND PLACE (Golf Product
   * Lead, ruling 1, 27 Dec 2026, its field 2; Committee Procedures 5A(6): "one-half, one-third, one-sixth, etc. of
   * the handicaps should be deducted", and under Rule 6.2b the stroke is part of the Playing Handicap).
   *
   * By hand, White 70.6 / 125 / par 71, Red 72.4 / 122 on its own card of 72, 95%:
   *
   *   E, 6.2 off Red:   6.2 x 122 / 113 = 6.6938; + 0.4 = 7.0938; x 0.95 = 6.74, 7; + 1 = 8.  Gross 80 (40, 40), net 72.
   *   F, 7.0 off White: 7.0 x 125 / 113 = 7.7434; - 0.4 = 7.3434; x 0.95 = 6.98, 7.           Gross 79 (39, 40), net 72.
   *
   *   last nine:  E 40 - 8 / 2 = 36      F 40 - 7 / 2 = 36.5     E is ahead.
   *
   * CONTROL, the wrong reading: with 7 for E the last nines are level on 36.5 and the last six, E 27 - 2.33 = 24.67
   * against F 26 - 2.33 = 23.67, put F ahead. So the row goes red if the fraction is taken of the handicap less the
   * stroke, and it goes red if the stroke is not given at all.
   */
  it("ruling 1, field 2: a net tie between two sets of tees is counted back on the whole playing handicap, the par stroke included", () => {
    const RED_72 = [...CARD_71.slice(0, 8), 5, ...CARD_71.slice(9)];
    expect([sumOf(CARD_71), sumOf(RED_72)]).toEqual([71, 72]);
    const tees: TeeWithCard[] = [
      { id: "white", courseId: "zz-course", name: "zz-White", courseRating: 70.6, slopeRating: 125, par: 71, position: 0, pars: "", course: { pars: JSON.stringify(CARD_71), strokeIndex: "" } },
      { id: "red", courseId: "zz-course", name: "zz-Red", courseRating: 72.4, slopeRating: 122, par: 72, position: 1, pars: JSON.stringify(RED_72), course: { pars: JSON.stringify(CARD_71), strokeIndex: "" } },
    ];
    const E = { id: "zz-e", handicap: 6.2, teeId: "red", flightTeeId: null, gross: [5, 5, 3, 5, 6, 5, 3, 4, 4, 5, 5, 3, 5, 4, 4, 5, 5, 4] };
    const F = { id: "zz-f", handicap: 7.0, teeId: "white", flightTeeId: null, gross: [5, 5, 3, 5, 5, 5, 3, 4, 4, 5, 5, 4, 5, 4, 4, 4, 5, 4] };
    // The cards are the ruling's: 80 (40, 40) with a last six of 27, and 79 (39, 40) with a last six of 26.
    expect([sumOf(E.gross), sumOf(E.gross.slice(9)), sumOf(E.gross.slice(12))]).toEqual([80, 40, 27]);
    expect([sumOf(F.gross), sumOf(F.gross.slice(9)), sumOf(F.gross.slice(12))]).toEqual([79, 40, 26]);

    const map = courseHandicapMap([E, F], teeRatingsOf(tees), "white", 18, "own", [E, F]);
    const playing = (p: typeof E) => roundPlayingHandicap(map.exact(p.id)!, 95, map.parStrokes(p.id));
    expect([playing(E), map.parStrokes(E.id)], "E: 7 and the stroke for the higher par").toEqual([8, 1]);
    expect([playing(F), map.parStrokes(F.id)], "F: 7 and no stroke").toEqual([7, 0]);

    // The card the board hands the countback: net is gross less the strokes of the playing handicap, a hole at a time.
    const si = Array.from({ length: 18 }, (_, h) => ((h * 7) % 18) + 1);
    const cardWith = (p: typeof E, strokes: number) => {
      const net = p.gross.map((g, h) => g - holeStrokesReceived(strokes, si[h], 18));
      return countbackCardOn(p.id, { gross: p.gross, net, points: [] }, "net", "fractions");
    };
    const e = cardWith(E, playing(E));
    const f = cardWith(F, playing(F));
    expect([sumOf(E.gross) - playing(E), sumOf(F.gross) - playing(F)], "level on net 72").toEqual([72, 72]);
    expect([e.fractionOf, f.fractionOf], "the fraction is taken of the whole playing handicap").toEqual([8, 7]);
    expect(Math.sign(countbackBetween(e, f, 18, "one round", "strokes").order), "E, 36 on the last nine, is ahead of F on 36.5").toBe(-1);
    expect(Math.sign(countbackBetween(f, e, 18, "one round", "strokes").order), "antisymmetric").toBe(1);
    // CONTROL: counted back on 7, the stroke left out, the last six gives it to F. The row can tell the two readings apart.
    expect(Math.sign(countbackBetween(cardWith(E, 7), f, 18, "one round", "strokes").order), "CONTROL: without the par stroke F would be second").toBe(1);
  });

  it("12.5 at 95% is only one stroke out under a typed par two below the card, where 4.2 and 18.3 are two", () => {
    // The Golf Pro's correction A, worked on zz-White (CR 69.4, S124) against a card of 72 and a typed 70.
    const at = (i10: number, par: number) => halfUp(95 * (i10 * 124 + 113 * (694 - 10 * par)), 113000);
    expect(at(125, 70) - at(125, 72)).toBe(1);
    expect(at(42, 70) - at(42, 72)).toBe(2);
    expect(at(183, 70) - at(183, 72)).toBe(2);
  });
});

/**
 * A NINE-HOLE ROUND KEEPS THE COMMITTEE'S TEES WHEN ITS NINE CHANGES — every
 * field size from ONE × every nine move × every tee policy (QA Director, item 1,
 * 14 Nov).
 *
 * `setStageCourse` wrote `Stage.teeId = null` on every call that did not restate
 * the tees, so the rounds screen's **Which nine** (course and nine, no tees)
 * threw away the set chosen on Score entry and the round fell back to the
 * tournament's. `teeAfterVenue` is now the one rule the action and
 * `setMatchCourse` ask: a set is kept while the course is the same, cleared when
 * it changes, set or cleared only when the caller names it.
 *
 * The invariant, not the feature: after a nine change, every player plays off
 * the set the ORGANIZER decided — the round's, unless their flight or they
 * themselves were put elsewhere and the policy lets that count (`teeIdFor`) —
 * and their nine-hole Course Handicap is Rule 6.1b's, worked in WHOLE NUMBERS
 * (an index in tenths, a rating in tenths, everything over 2260: half the index
 * × slope ÷ 113 + (half the rating − half the par)), sharing neither formula
 * nor floating point with `domain/handicap.ts`. Front and back price alike: a
 * set stores its eighteen's rating and a nine is half of it (`nineHoleTee`).
 */
describe("a nine-hole round keeps the committee's tees when its nine changes, on every field size, nine and tee policy", () => {
  /** The round's set (Score entry), the tournament's, one flight's. Ratings in tenths. */
  const SETS = {
    blue: { rating10: 734, slope: 135, par: 72 },
    white: { rating10: 712, slope: 126, par: 72 },
    red: { rating10: 690, slope: 118, par: 72 },
  } as const;
  type SetId = keyof typeof SETS;
  const RATINGS = new Map(
    (Object.keys(SETS) as SetId[]).map((id) => [id, { courseRating: SETS[id].rating10 / 10, slopeRating: SETS[id].slope, par: SETS[id].par, courseId: "home" }]),
  );
  const ch2260 = (index10: number, id: SetId) => index10 * SETS[id].slope + (SETS[id].rating10 - 10 * SETS[id].par) * 113;
  /** Rounded once, a half upward (Rule 6.1), in whole numbers — plus handicaps included. */
  const halfUp = (num: number, den: number) => Math.floor((2 * num + den) / (2 * den));
  /** Decimal indexes, a plus handicap (+2.4) among them: the axis whole-number fixtures miss. */
  const index10s = (n: number) => Array.from({ length: n }, (_, i) => (i % 7 === 6 ? -24 : (i % 10) * 43 + 6));
  /** i % 4: on the round's set; in the red flight; moved to white; both. */
  const levels = (i: number) => ({ flight: i % 4 === 1 || i % 4 === 3 ? ("red" as const) : null, own: i % 4 >= 2 ? ("white" as const) : null });
  /** The set each player SHOULD be on, worked from the policy without `teeIdFor`. */
  const shouldBe = (policy: string, i: number, round: SetId): SetId => {
    const { flight, own } = levels(i);
    if (policy === "one") return round;
    if (policy === "flight") return flight ?? round;
    return own ?? flight ?? round;
  };
  const MOVES: Array<[string, string]> = [["front", "back"], ["back", "front"], ["full", "front"], ["back", "full"]];

  it("one row by hand: index 18.4 off Blue on a nine is 12, off the tournament's White 10", () => {
    // 9.2 × 135/113 + (36.7 − 36) = 11.69 → 12; 9.2 × 126/113 + (35.6 − 36) = 9.86 → 10.
    expect(halfUp(ch2260(184, "blue"), 2260)).toBe(12);
    expect(halfUp(ch2260(184, "white"), 2260)).toBe(10);
    const one = courseHandicapMap([{ id: "a", handicap: 18.4, teeId: null, flightTeeId: null }], RATINGS, "blue", 9, "own");
    expect(one.get("a")).toBe(12);
  });

  for (const n of FIELD_SIZES) {
    for (const policy of TEE_POLICY) {
      it(`${n} in the field · ${policy}: every nine move keeps the round on Blue and every player on the organizer's set`, () => {
        const players = index10s(n).map((index10, i) => ({
          id: `p${i}`,
          handicap: index10 / 10,
          teeId: levels(i).own,
          flightTeeId: levels(i).flight,
        }));
        for (const [from, to] of MOVES) {
          // Score entry put the round on Blue; the rounds screen now sends the course and the nine.
          const round = { courseId: "home", teeId: "blue", nine: from };
          const kept = teeAfterVenue(round, { courseId: "home" });
          expect(kept, `${from} → ${to} dropped the round's tees`).toBe("blue");
          const m = courseHandicapMap(players, RATINGS, kept, 9, policy);
          players.forEach((p, i) => {
            const want = halfUp(ch2260(index10s(n)[i], shouldBe(policy, i, "blue")), 2260);
            expect(m.get(p.id), `${p.id} (index ${p.handicap}) after ${from} → ${to}`).toBe(want);
          });
        }
      });
    }
  }

  it("the rule's other three answers: a new course clears, a named set sets, a named null clears", () => {
    expect(teeAfterVenue({ courseId: "home", teeId: "blue" }, { courseId: "away" })).toBeNull();
    expect(teeAfterVenue({ courseId: "home", teeId: "blue" }, { courseId: null })).toBeNull();
    expect(teeAfterVenue({ courseId: null, teeId: "blue" }, { courseId: null })).toBeNull();
    expect(teeAfterVenue({ courseId: "home", teeId: "blue" }, { courseId: "home", teeId: "white" })).toBe("white");
    expect(teeAfterVenue({ courseId: "home", teeId: "blue" }, { courseId: "home", teeId: null })).toBeNull();
    expect(teeAfterVenue({ courseId: "home", teeId: null }, { courseId: "home" })).toBeNull();
    // A set named with no course to be on is not stored.
    expect(teeAfterVenue({ courseId: "home", teeId: "blue" }, { courseId: null, teeId: "blue" })).toBeNull();
  });
});

/**
 * ONE VENUE, NO COURSE NAMED, AND AN UNRATED SET FIRST ON IT, on every field size (H13-14).
 *
 * Invariant: naming the only course there is cannot change a handicap. Both events are priced, and
 * each figure is Rule 6.1a's off the first RATED set, in whole 1/1130ths of a stroke. The fault was
 * the bare index (an unrated set converts nothing), which is asserted to be another number here.
 */
describe("one venue and no course named on the tournament, on every field size (H13-14)", () => {
  const sets = [
    { id: "gold", name: "Gold", position: 0, courseRating: 0, slopeRating: 0, par: 71 },
    { id: "white", name: "White", position: 1, courseRating: 70.1, slopeRating: 125, par: 71 },
    { id: "blue", name: "Blue", position: 2, courseRating: 72.4, slopeRating: 133, par: 71 },
  ];
  const onlyVenue = teeViewsOf({
    id: "only", name: "zz", pars: "[]", yards: "[]", strokeIndex: "[]",
    tees: sets.map((t) => ({ ...t, gender: "men", pars: "[]", yards: "[]", strokeIndex: "[]" })),
  });

  for (const n of FIELD_SIZES) {
    it(`${n}-player field: priced off White whether or not the course is named`, () => {
      const players = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, handicap: ((i * 23 + 206) % 360) / 10, teeId: null, gender: null }));
      for (const courseId of [null, "only"]) {
        const event = { defaultTeeId: null, courseId, teePolicy: "own", customPars: "", customStrokeIndex: "" };
        const m = roundCourseHandicaps({ tees: onlyVenue, players, field: players, flightTeeOf: new Map(), stage: { courseId: null }, event });
        for (const p of players) {
          const tenths = Math.round(p.handicap * 10);
          const byTheRule = (tenths * 125 + (701 - 710) * 113) / 1130;
          expect(m.exact(p.id)!, `${p.id} off ${p.handicap}, course ${courseId ?? "not named"}`).toBeCloseTo(byTheRule, 9);
          expect(byTheRule).not.toBeCloseTo(tenths / 10, 3);
        }
      }
    });
  }
});

/**
 * A TOURNAMENT THAT KEEPS NO SET, on every field size, every tee policy and both orders of the other course's sets
 * (D19-29-FOR-21; the Golf Product Lead, 23 Dec 2026, "Keeps no set"). Course A is the card the tournament is scored on,
 * par 71, with NO tees; course B has its own card, par 72, and White 72.9 / 131 and Blue 74.9 / 137. The mark is
 * `defaultTeeKept` with no `defaultTeeId`. Invariants, from the Rules of Handicapping 6.1 (a Course Handicap comes from the
 * tees of the round played, and there are none at A):
 *   - a round, or a match, that names no course is played at A: the Handicap Index as it is (20.6 is 21, never 29 or 26);
 *   - a round at B with Blue as its own tees: Blue on B's par 72 (20.6 is 27.8752, 28);
 *   - a round at B with no tees of its own: B's first set in its list, on B's par 72, never the index and never par 71.
 * Worked in 1/1130ths, by another route: CH x 1130 = Index10 x Slope + (CR10 - Par x 10) x 113.
 */
describe("matrix: a tournament that keeps no set, on every field size (D19-29-FOR-21)", () => {
  const RATED = { white: { courseRating: 72.9, slopeRating: 131 }, blue: { courseRating: 74.9, slopeRating: 137 } } as const;
  type SetAtB = keyof typeof RATED;
  const cardA = { pars: [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4], strokeIndex: [7, 15, 3, 11, 1, 17, 5, 13, 9, 8, 16, 4, 12, 2, 18, 6, 14, 10] };
  const courseB = {
    id: "second", name: "zz second", pars: JSON.stringify(new Array(18).fill(4)), yards: "[]",
    strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
  };
  const onB = (index10: number, set: SetAtB) =>
    (index10 * RATED[set].slopeRating + (Math.round(RATED[set].courseRating * 10) - 720) * 113) / 1130;
  const orders: SetAtB[][] = [["white", "blue"], ["blue", "white"]];

  it("the figures: A's card is par 71, B's 72; 20.6 is 21 at A and 27.8752 off Blue at B", () => {
    expect(cardA.pars.reduce((a, b) => a + b, 0)).toBe(71);
    expect((JSON.parse(courseB.pars) as number[]).reduce((a, b) => a + b, 0)).toBe(72);
    // 20.6 x 137 / 113 = 24.97522124, + (74.9 - 72) = 27.87522124 (31499 / 1130): Rule 6.1 rounds only the final whole stroke.
    expect(onB(206, "blue")).toBeCloseTo(27.8752212389, 9);
    expect(onB(206, "white")).toBeCloseTo(24.78141593, 6);
  });

  for (const order of orders) {
    const tees = teeViewsOf({
      ...courseB,
      tees: order.map((name, position) => ({ id: name, name, gender: "any", par: 72, position, pars: "[]", yards: "[]", strokeIndex: "[]", ...RATED[name] })),
    });
    for (const n of FIELD_SIZES) {
      it(`B lists ${order.join(", ")} · ${n} in the field: the no-tees rounds play the index, B's rounds play B's sets on B's card`, () => {
        const wrong: string[] = [];
        const players = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, handicap: ((i * 37 + 206) % 400) / 10, teeId: null, gender: null }));
        for (const policy of TEE_POLICY) {
          const event = {
            courseId: null, customPars: JSON.stringify(cardA.pars), customStrokeIndex: JSON.stringify(cardA.strokeIndex),
            defaultTeeId: null, defaultTeeKept: true, teePolicy: policy,
          };
          const rounds: Array<{ label: string; stage: { courseId: string | null; teeId: string | null }; match?: { courseId: null; teeId: null }; want: (index10: number) => number }> = [
            { label: "a round naming no course", stage: { courseId: null, teeId: null }, want: (i10) => i10 / 10 },
            { label: "a match naming no course", stage: { courseId: null, teeId: null }, match: { courseId: null, teeId: null }, want: (i10) => i10 / 10 },
            { label: "a round at B on its own Blue", stage: { courseId: "second", teeId: "blue" }, want: (i10) => onB(i10, "blue") },
            { label: "a round at B with no tees of its own", stage: { courseId: "second", teeId: null }, want: (i10) => onB(i10, order[0]) },
          ];
          for (const r of rounds) {
            const m = roundCourseHandicaps({ tees, players, field: players, flightTeeOf: new Map(), stage: r.stage, event, match: r.match });
            for (const p of players) {
              const want = r.want(Math.round(p.handicap * 10));
              const got = m.exact(p.id);
              if (got === undefined || Math.abs(got - want) > 1e-9) wrong.push(`${policy}, ${r.label}, ${p.id} ${p.handicap}: ${got}, by hand ${want}`);
            }
          }
          /**
           * THE ROSTER (flights, registration, flights made by handicap), with no round in hand, built as the event-wide map is
           * (`tournament.ts`): the Handicap Index as it is, never B's first set (20.6 was 26 there; "Keeps no set", 4).
           */
          const roster = courseHandicapMap(
            players.map((p) => ({ ...p, flightTeeId: null })),
            teeRatingsOf(teesForRoster(tees, event)),
            rosterTeeId(tees, event),
            18,
            policy,
            players.map((p) => ({ ...p, flightTeeId: null })),
          );
          for (const p of players) {
            const got = roster.exact(p.id);
            if (got === undefined || Math.abs(got - Math.round(p.handicap * 10) / 10) > 1e-9) wrong.push(`${policy}, the roster, ${p.id} ${p.handicap}: ${got}, by hand the index`);
          }
          /**
           * FLIGHTS MADE BY HANDICAP (`divisionFiguresOf`), whichever course the first round is at: the same figure, and one
           * player in three put on Blue is ordered on Blue, on B's par 72, though Round 1 names no course ("roster tees keeps no set").
           */
          const field = players.map((p, i) => ({ ...p, teeId: i % 3 === 0 ? "blue" : null }));
          for (const first of [rounds[0], rounds[2], rounds[3]]) {
            const stages: DivisionRound[] = [
              { type: "Stroke Play Round", position: 1, holes: 18, courseId: "second", teeId: null },
              { type: "Stroke Play Round", position: 0, holes: 18, ...first.stage },
            ];
            const figures = divisionFiguresOf({ tees, rounds: stages, event, field, flightTeeOf: new Map() });
            for (const p of field) {
              const i10 = Math.round(p.handicap * 10);
              const want = p.teeId && policy === "own" ? onB(i10, "blue") : i10 / 10;
              const got = divisionFigure(figures, p);
              if (Math.abs(got - want) > 1e-9) wrong.push(`${policy}, flights, first ${first.label}, ${p.id} ${p.handicap} ${p.teeId ?? "no set"}: ${got}, by hand ${want}`);
            }
          }
        }
        expect(wrong).toEqual([]);
      });
    }
  }
});

describe("the default tee, with no tournament tee chosen, on every field size (WA-3)", () => {
  // Position order (Open, Blue, Green) is NOT name order (Blue, Green, Open): the shape a directory import has.
  const SETS = [
    { id: "g", name: "Green", position: 2, courseRating: 69.4, slopeRating: 117, par: 70 },
    { id: "b", name: "Blue", position: 1, courseRating: 72.1, slopeRating: 125, par: 72 },
    { id: "o", name: "US Open", position: 0, courseRating: 76.5, slopeRating: 138, par: 70 },
  ];
  const card = { id: "c", name: "zz", pars: "[]", yards: "[]", strokeIndex: "[]" };
  const views = teeViewsOf({ ...card, tees: SETS.map((t) => ({ ...t, gender: "men", pars: "[]", yards: "[]", strokeIndex: "[]" })) });
  // Rules of Handicapping 6.1 in 1/1130ths of a stroke (index in tenths): (h x slope + (CR x 10 - par x 10) x 113) / 1130.
  const exactOf = (h: number, t: { courseRating: number; slopeRating: number; par: number }) =>
    (h * t.slopeRating + (Math.round(t.courseRating * 10) - t.par * 10) * 113) / 1130;

  for (const n of FIELD_SIZES) {
    it(`${n}-player field: the tee the card names is the tee every player is priced off`, () => {
      const players = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, handicap: (i * 17 + 4) / 10 % 36, teeId: null, gender: null }));
      const named = teeForPlay(views, {}, "c");
      // The first set by position, whatever the names say, and the same through the bare resolver.
      expect(views.find((t) => t.id === named)?.name).toBe("US Open");
      expect(defaultTeeFor("c", views)?.id).toBe(named);
      const m = roundCourseHandicaps({
        tees: views,
        players,
        field: players,
        flightTeeOf: new Map(),
        stage: { courseId: "c" },
        event: { defaultTeeId: null, courseId: "c", customPars: "", customStrokeIndex: "", teePolicy: "own" },
      });
      const open = SETS[2];
      for (const p of players) {
        const h = Math.round(p.handicap * 10);
        expect(m.exact(p.id)!, `${p.id} off ${p.handicap}`).toBeCloseTo(exactOf(h, open), 9);
        if (n > 1 && h > 0) expect(exactOf(h, open)).not.toBeCloseTo(exactOf(h, SETS[1]), 3);
      }
    });
  }
});

describe("a round is priced on the course and the card it is played on, on every field size (H13-1, H13-3, H13-4)", () => {
  // One card of par 71 and the same one corrected to par 73: the 8th and the 17th, fours, become fives.
  const PAR71 = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5, 4, 4, 3, 4, 4];
  const PAR73 = PAR71.map((p, i) => (i === 7 || i === 16 ? 5 : p));
  const INDEX = JSON.stringify(PAR71.map((_, i) => i + 1));
  const at = (id: string, pars: number[] | null) => ({
    id, name: `zz ${id}`, yards: "", pars: pars ? JSON.stringify(pars) : "", strokeIndex: pars ? INDEX : "",
    tees: [{ id: `${id}-white`, name: "White", gender: "any", courseRating: 70.1, slopeRating: 125, par: 0, position: 0, pars: "", yards: "", strokeIndex: "" }],
  });
  const own = { customPars: JSON.stringify(PAR71), customStrokeIndex: INDEX };
  const none = { customPars: "", customStrokeIndex: "" };
  // Rule 6.1a in 1/1130ths of a stroke, index and rating in tenths: (h x 125 + (701 - par x 10) x 113) / 1130.
  const rule = (h: number, par: number) => (h * 125 + (701 - par * 10) * 113) / 1130;
  const VENUES = [
    { what: "away, where no set of tees is on file: the index stands", course: at("home", PAR73), stage: "away", event: { courseId: "home", ...none }, want: (h: number) => h / 10 },
    { what: "the old card kept by the tournament, par 71, the club's now 73", course: at("home", PAR73), stage: null, event: { courseId: null, ...own }, want: (h: number) => rule(h, 71) },
    { what: "a card typed for the tournament, par 71, the club's course with none", course: at("home", null), stage: null, event: { courseId: "home", ...own }, want: (h: number) => rule(h, 71) },
    { what: "control: the club's own card, par 73, read before the tournament's", course: at("home", PAR73), stage: null, event: { courseId: "home", ...own }, want: (h: number) => rule(h, 73) },
  ];
  for (const n of FIELD_SIZES) {
    it.each(VENUES)(`${n}-player field: $what`, ({ course, stage, event, want }) => {
      const tenths = Array.from({ length: n }, (_, i) => (i * 17 + 4) % 360);
      const players = tenths.map((h, i) => ({ id: `p${i}`, handicap: h / 10, teeId: null, gender: null }));
      const m = roundCourseHandicaps({
        tees: teeViewsOf(course), players, field: players, flightTeeOf: new Map(),
        stage: { courseId: stage }, event: { defaultTeeId: null, teePolicy: "own", ...event },
      });
      tenths.forEach((h, i) => expect(m.exact(`p${i}`)!, `p${i} off ${h / 10}`).toBeCloseTo(want(h), 9));
    });
  }
});

/**
 * EVERY TOURNAMENT SETTING, AGAINST EVERY OTHER ONE.
 *
 * Seven independent choices a club makes — who sees the board, which tees,
 * who keeps the card, when, who approves, who attests, how players get in —
 * and until now the sweep touched none of them. They were each tested alone,
 * which is exactly the shape the 2026-08-12 audit warned about: ~80 defects
 * against 1400 passing tests, almost none in a function that was individually
 * wrong.
 *
 * 3 x 4 x 2 x 2 x 2 x 3 x 3 = 864 combinations, times three roles. Enumerated
 * rather than sampled, because the whole point is the corner nobody thought of.
 *
 * INVARIANTS, not features. What a particular combination should DO is a
 * product decision that will change; what must never happen is not:
 *
 *  - a player may never out-rank staff on any question;
 *  - a door that is shut for entering scores may not be open for saving half
 *    of one;
 *  - "public" must mean public to everybody, not merely to signed-in people;
 *  - and a setting nobody recognises must fail CLOSED.
 *
 * That last one is the security-shaped case. Settings arrive from a database
 * column and a form, so "staaf" or "" or a value from a future version will
 * reach these functions eventually. A guard that opens on an unknown value is
 * a guard that opens on a typo.
 */
describe("every tournament setting, against every other", () => {
  const ROLES: Role[] = ["admin", "assistant", "player"];

  /** Every combination of the seven choices, as the app stores them. */
  function* everySetting(): Generator<TournamentSettings> {
    for (const leaderboardVisibility of LEADERBOARD_VISIBILITY)
      for (const teePolicy of TEE_POLICY)
        for (const scoreEntryBy of SCORE_ENTRY_BY)
          for (const scoreEntryWindow of SCORE_ENTRY_WINDOW)
            for (const scoreApproval of SCORE_APPROVAL)
              for (const attestBy of ATTEST_BY)
                for (const playerAccess of PLAYER_ACCESS)
                  yield cleanSettings({
                    leaderboardVisibility,
                    teePolicy,
                    scoreEntryBy,
                    scoreEntryWindow,
                    scoreApproval,
                    attestBy,
                    playerAccess,
                  });
  }

  const ALL = [...everySetting()];

  it("enumerates the whole cross-product, so this is a sweep and not a sample", () => {
    const expected =
      LEADERBOARD_VISIBILITY.length *
      TEE_POLICY.length *
      SCORE_ENTRY_BY.length *
      SCORE_ENTRY_WINDOW.length *
      SCORE_APPROVAL.length *
      ATTEST_BY.length *
      PLAYER_ACCESS.length;
    expect(ALL).toHaveLength(expected);
  });

  it("answers every question, for every combination, without throwing", () => {
    for (const s of ALL) {
      for (const role of ROLES) {
        expect(typeof canSeeLeaderboard(s, role)).toBe("boolean");
        expect(typeof canEnterScores(s, role)).toBe("boolean");
        expect(typeof canApproveScores(s, role)).toBe("boolean");
      }
      expect(typeof isLeaderboardPublic(s)).toBe("boolean");
      expect(typeof canPlayerSavePartial(s)).toBe("boolean");
      expect(typeof allowsAutoConfirm(s)).toBe("boolean");
      expect(typeof usesAccessCodes(s)).toBe("boolean");
    }
  });

  it("never lets a player do something staff cannot", () => {
    /**
     * Authority is monotonic: an assistant can do everything a player can, an
     * admin everything an assistant can. A combination that inverted that
     * would be a privilege escalation reachable from a settings screen, and no
     * single-setting test would show it.
     */
    for (const s of ALL) {
      for (const staff of ["admin", "assistant"] as Role[]) {
        if (canSeeLeaderboard(s, "player")) expect(canSeeLeaderboard(s, staff)).toBe(true);
        if (canEnterScores(s, "player")) expect(canEnterScores(s, staff)).toBe(true);
        if (canApproveScores(s, "player")) expect(canApproveScores(s, staff)).toBe(true);
      }
    }
  });

  it("pins the pairing where saving half a card outlives the right to enter one", () => {
    /**
     * Saving a partial card is a WEAKER right than entering scores at all, and
     * the two functions do not know about each other: `canPlayerSavePartial`
     * reads only the WINDOW, `canEnterScores` only WHO MAY ENTER. So they
     * disagree across a whole slice of the cross product — every staff-entry
     * tournament scored during play.
     *
     * This assertion USED TO BE A TAUTOLOGY. It branched on
     * `!canEnterScores(s, "player")` and then expected exactly that to be
     * false, inside the branch that had just established it. It ran on
     * hundreds of combinations, could not fail on any of them, and counted as
     * coverage — the same fault as the six fixtures named further up this file,
     * sitting in the sweep itself.
     *
     * What is true, and can fail, is that the pairing OCCURS and occurs for
     * the reason claimed. If either function changed so that it no longer
     * arose, the note above would be describing an impossible case and should
     * go with it.
     *
     * Enforcement is NOT here and cannot be: it is at the actions, where every
     * write path checks `session.role === "player" && !canPlayerSavePartial`
     * alongside who may enter at all. See `audit-idor.test.ts`.
     */
    const conflicted = ALL.filter((s) => !canEnterScores(s, "player") && canPlayerSavePartial(s));
    expect(conflicted.length, "the pairing this note describes no longer occurs").toBeGreaterThan(0);
    for (const s of conflicted) {
      expect(s.scoreEntryBy).not.toBe("players");
      expect(s.scoreEntryWindow).toBe("during");
    }
  });

  it("means everybody when it says public", () => {
    // A public board that a signed-in player cannot open is a contradiction
    // the share link would expose to a stranger and hide from a member.
    for (const s of ALL) {
      if (isLeaderboardPublic(s)) {
        for (const role of ROLES) expect(canSeeLeaderboard(s, role)).toBe(true);
      }
    }
  });

  it("keeps a blind event blind from players and open to staff", () => {
    for (const s of ALL) {
      if (s.leaderboardVisibility === "staff") {
        expect(canSeeLeaderboard(s, "player")).toBe(false);
        expect(canSeeLeaderboard(s, "admin")).toBe(true);
        expect(isLeaderboardPublic(s)).toBe(false);
      }
    }
  });

  it("falls back per field on a value nobody recognises, and never past the field", () => {
    /**
     * Settings come out of a database column and a form, so a typo, an empty
     * string, or a value written by a newer version will reach here.
     *
     * The rule is NOT "fail closed" — this sweep asserted that first and the
     * app disagreed, correctly. `cleanSettings` falls back PER FIELD to
     * DEFAULT_SETTINGS, on purpose: a bad value in one column must not
     * invalidate the rest of the tournament. Defaulting `scoreEntryBy` to
     * `players` is the product's decision about club golf, not a hole.
     *
     * What has to hold is that the fallback is DETERMINISTIC and CONTAINED.
     */
    const junk = ["", "staaf", "PUBLIC", "everyone", "yes", "1", "null", "undefined"];
    for (const bad of junk) {
      // One bad column at a time, so containment is what is measured.
      for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof TournamentSettings)[]) {
        const s2 = cleanSettings({ ...DEFAULT_SETTINGS, [key]: bad });
        expect(s2, `"${bad}" in ${key} changed another field`).toEqual(DEFAULT_SETTINGS);
      }
    }
  });

  it("never DISCLOSES or LOCKS on a value nobody recognises", () => {
    /**
     * The two questions where a permissive default would actually cost
     * something: publishing a board to the internet, and locking a result
     * without a human looking at it. Both must land on the safe answer
     * whatever the column says — and both do, because their defaults were
     * chosen that way rather than by accident.
     */
    const junk = ["", "staaf", "PUBLIC", "everyone", "yes", "1"];
    for (const bad of junk) {
      const s2 = cleanSettings({
        leaderboardVisibility: bad,
        scoreApproval: bad,
      } as unknown as Partial<Record<keyof TournamentSettings, unknown>>);
      expect(isLeaderboardPublic(s2), `"${bad}" published the board`).toBe(false);
      expect(allowsAutoConfirm(s2), `"${bad}" auto-confirmed a card`).toBe(false);
      // And a broken column must never lock an organizer out of their own
      // tournament — the failure mode that turns a typo into a support call.
      expect(canSeeLeaderboard(s2, "admin")).toBe(true);
      expect(canEnterScores(s2, "admin")).toBe(true);
      expect(canApproveScores(s2, "admin")).toBe(true);
    }
  });

  it("only generates access codes when the club asked for them", () => {
    for (const s of ALL) {
      expect(usesAccessCodes(s)).toBe(s.playerAccess === "code" || s.playerAccess === "both");
    }
  });

  it("offers no tee policy under which a player picks their own tees", () => {
    // The organizer decides, at every level. A settings combination that named
    // the retired policy would be one this enumeration could not have built.
    for (const s of ALL) {
      expect(["one", "flight", "own"]).toContain(s.teePolicy);
    }
  });
});

/**
 * THE CUT AND THE FLIGHTS AFTER IT, TOGETHER.
 *
 * Both halves were already swept alone — `survivorCount` never exceeds the
 * field, and a freshly drawn flight is never left holding one player. What was
 * never swept is the COMPOSITION: rank a field, cut it, and arrange whoever is
 * left into the flights that play the next round.
 *
 * That composition is where two of the 2026-08-12 audit's own examples lived —
 * "a cut sized against a field that no longer exists" and "a two-player event
 * drawn into two flights of one". Neither is visible from either half.
 *
 * It also pins a real and currently SILENT behaviour, which is the reason this
 * belongs in a sweep rather than a bespoke test: under a PER-FLIGHT cut, a
 * flight whose only survivor is one player hands that player forward with
 * nobody to play. `regroup` drops them from the draw and tells nobody — not the
 * organizer, not the player. The number of players that can happen to is
 * asserted below so that it is a measured fact rather than an accident, and so
 * that changing it is a decision somebody makes on purpose.
 */
describe("a cut and the flights that follow it", () => {
  const CUT_RULES: CutRule[] = [
    { scope: "overall", mode: "count", count: 2, percent: 50 },
    { scope: "overall", mode: "count", count: 8, percent: 50 },
    { scope: "overall", mode: "percent", count: 8, percent: 50 },
    { scope: "overall", mode: "percent", count: 8, percent: 100 },
    { scope: "perFlight", mode: "count", count: 1, percent: 50 },
    { scope: "perFlight", mode: "count", count: 2, percent: 50 },
    { scope: "perFlight", mode: "percent", count: 8, percent: 50 },
  ];

  /** A ranked field already in finishing order, split across `flights`. */
  function rankedField(n: number, flights: number): Player[] {
    return Array.from({ length: n }, (_, i) => ({
      id: `p${i + 1}`,
      name: `P${i + 1}`,
      handicap: (i % 20) + 1,
      seed: i + 1,
      groupId: flights > 0 ? `F${(i % flights) + 1}` : null,
    }));
  }

  for (const n of FIELD_SIZES) {
    for (const flights of [1, 2, 3]) {
      it(`cuts ${n} across ${flights} flight(s) and hands on a playable field`, () => {
        const field = rankedField(n, flights);

        for (const rule of CUT_RULES) {
          const through = survivors(field, rule);
          const survivorPlayers = field.filter((p) => through.has(p.id));

          // The cut itself can never advance more than it was given.
          expect(through.size).toBeLessThanOrEqual(n);

          for (const targetPerFlight of [2, 4, 8]) {
            const next = nextRoundFlights(survivorPlayers, rule.scope, targetPerFlight);
            const placed = next.flatMap((f: NextRoundFlight) => f.playerIds);
            const label = `n=${n} flights=${flights} ${rule.scope}/${rule.mode} target=${targetPerFlight}`;

            // 1. Nobody is invented. Every player handed on survived the cut.
            for (const id of placed) {
              expect(through.has(id), `${label}: ${id} was placed but did not survive`).toBe(true);
            }

            // 2. Nobody is placed twice — a player in two flights plays two
            //    round robins and appears twice in the standings.
            expect(new Set(placed).size, `${label}: a player was placed twice`).toBe(placed.length);

            // 3. Nobody is placed who was already eliminated.
            expect(placed.length, `${label}: more placed than survived`).toBeLessThanOrEqual(
              through.size,
            );

            // 4. A REFORMED field never leaves anyone without an opponent. This
            //    is the whole reason an overall cut pools and redraws.
            if (rule.scope === "overall") {
              for (const f of next) {
                expect(
                  f.playerIds.length,
                  `${label}: a reformed flight of ${f.playerIds.length}`,
                ).toBeGreaterThanOrEqual(2);
                expect(f.keepGroupId, `${label}: a reform kept an old flight`).toBeNull();
              }
              // And with two or more survivors, everybody is placed.
              if (through.size >= 2) {
                expect(placed.length, `${label}: an overall cut stranded somebody`).toBe(
                  through.size,
                );
              }
            }

            /**
             * 5. A PER-FLIGHT cut keeps its flights — while they are still
             *    flights.
             *
             * This block used to assert the DEFECT, and said so: "it CAN hand
             * on a flight of one... the draw drops those players, and nobody is
             * told". A cut of "1 from each of 3 flights" is an ordinary thing
             * for a club to run, and it left three flights of one, drew no
             * matches at all, and rebuilt the round empty after wiping it.
             *
             * Asserted against the golf now, per CLAUDE.md: a round handed on
             * to players must be playable. When a per-flight cut would leave
             * somebody alone the survivors are pooled instead — flight winners
             * play each other — and a pooled field keeps no old flight rows.
             */
            if (rule.scope === "perFlight") {
              for (const f of next) {
                expect(
                  f.playerIds.length,
                  `${label}: handed on a flight of ${f.playerIds.length}`,
                ).toBeGreaterThanOrEqual(2);
              }
              const pooled = next.some((f: NextRoundFlight) => f.keepGroupId === null);
              if (!pooled) {
                // Nothing was stranded, so every flight is one that already
                // existed — a kept flight must never invent a new row.
                for (const f of next) {
                  expect(f.keepGroupId, `${label}: a kept flight lost its row`).not.toBeNull();
                }
              }
              // And with anyone left to pair, nobody is quietly dropped.
              if (through.size >= 2) {
                expect(placed.length, `${label}: a per-flight cut stranded somebody`).toBe(
                  through.size,
                );
              }
            }
          }
        }
      });
    }
  }

  it("hands on nothing rather than throwing when the cut leaves one player", () => {
    const field = rankedField(6, 1);
    const rule: CutRule = { scope: "overall", mode: "count", count: 1, percent: 50 };
    const through = survivors(field, rule);
    expect(through.size).toBe(1);
    const next = nextRoundFlights(
      field.filter((p) => through.has(p.id)),
      "overall",
      8,
    );
    // One player is not a round. An empty draw is the honest answer; a flight
    // of one is a round robin with no matches in it.
    expect(next).toEqual([]);
  });

  it("hands on nothing for an empty field", () => {
    expect(nextRoundFlights([], "overall", 8)).toEqual([]);
    expect(nextRoundFlights([], "perFlight", 8)).toEqual([]);
  });
});

/**
 * Nobody is crowned for a match they never played.
 *
 * `bracketSizeFor(1)` is 2, so a one-player bracket's only round IS the final:
 * the lone player was auto-advanced against nobody and declared champion. The
 * sweep above could not see it — it asserts a winner is one of its own two
 * slots, and a bye satisfies that.
 *
 * Two live paths hit it every time. A PLATE is built from the first round's
 * losers, so the instant the first result was recorded the plate held one
 * player and the screen printed the name of the man who had just been knocked
 * out, under a trophy. And SPLIT — the default mode — with two qualifiers puts
 * one player in each half, so both brackets crowned somebody before a single
 * knockout match was played.
 */
describe("a bracket never crowns a champion of a final nobody played", () => {
  for (const n of FIELD_SIZES) {
    it(`crowns nobody in a ${n}-player bracket before any result is recorded`, () => {
      const view = buildBracket("winners", field(n), {});
      expect(view.champion, `${n} players crowned ${view.champion?.name}`).toBeNull();
    });
  }

  it("still crowns somebody once the final is actually decided", () => {
    // The guard must not make a champion unreachable — that would be the same
    // bug pointing the other way.
    const players = field(2);
    const decided = buildBracket("winners", players, { "winners-0-0": players[0].id });
    expect(decided.champion?.playerId).toBe(players[0].id);
  });

  it("still advances a bye through an EARLIER round", () => {
    // A three-player bracket is a semi-final and a final: the third player has
    // no semi-final opponent and belongs in the final without playing one.
    const players = field(3);
    const view = buildBracket("winners", players, {});
    const finalMatch = view.rounds[view.rounds.length - 1].matches[0];
    const inFinal = [finalMatch.a.playerId, finalMatch.b.playerId].filter(Boolean);
    expect(inFinal.length, "the bye should reach the final").toBe(1);
    expect(view.champion).toBeNull();
  });

  it("does not crown the loser of the first match as plate champion", () => {
    /**
     * The reported path, in full. Four players; the first first-round match is
     * decided; the plate therefore holds exactly one name, and that name is
     * somebody who has just LOST. Asked of the two places as they are drawn and,
     * as it was until 12 Dec 2026, of the one name alone.
     */
    const players = field(4);
    const main = buildBracket("winners", players, {});
    const firstMatch = main.rounds[0].matches[0];
    const winnerId = firstMatch.a.playerId!;
    const settled = buildBracket("winners", players, { [firstMatch.key]: winnerId });
    const places = plateField(settled, new Map(players.map((p) => [p.id, p])));
    const losers = places.filter((s) => !("waitingOn" in s));

    expect(places.length, "two first-round ties, two places").toBe(2);
    expect(losers.length, "exactly one player has lost so far").toBe(1);
    for (const seats of [places, losers]) {
      expect(buildBracket("consolation", seats, {}).champion, "the plate crowned a player who has only lost").toBeNull();
    }
  });

  it("does not crown both halves of a two-qualifier split", () => {
    // The default mode, and the smallest field that reaches a knockout at all.
    const draw = drawBrackets(field(2), "split");
    expect(draw.main.length).toBe(1);
    expect(draw.second.length).toBe(1);
    expect(buildBracket("winners", draw.main, {}).champion).toBeNull();
    expect(buildBracket("consolation", draw.second, {}).champion).toBeNull();
  });

  it("does not crown a consolation champion from three qualifiers", () => {
    // main = 2, second = [q3] — an instant Consolation champion.
    const draw = drawBrackets(field(3), "split");
    expect(draw.second.length).toBe(1);
    expect(buildBracket("consolation", draw.second, {}).champion).toBeNull();
  });
});

/**
 * A FLIGHT THAT HOLDS ONE PLAYER HOLDS NOBODY ELSE BACK, AND KEEPS HER PLACE (the Golf Product Lead, 24 Dec 2026, section 6):
 * three flights of one, two and four, her flight first, in the middle and last, two of them of one, and in every order they
 * can be finished in. She has no match, so her flight is finished only when the club records her.
 *
 * AND ONE THAT HOLDS NOBODY HAS GONE (sheet of 24 Dec, section 8): it keeps no place, and where it was the first, the next flight
 * with somebody in it is the first now, whose own Final still to be played holds the list back.
 *
 * The place is counted, never offset: how many finished ahead of him, plus one. Ahead are everybody in the flights above and,
 * in his own flight, whoever won more ties. Nobody has a place while his own flight is unfinished, nor while the first flight
 * has a Final still to be played.
 */
describe("a flight of one player holds nobody else back, and her place is kept", () => {
  const SHAPES = [[1, 4, 4], [4, 1, 4], [4, 4, 1], [1, 1, 4], [1, 4, 1], [4, 1, 1], [1, 2, 4], [2, 1, 4], [1, 4], [4, 1], [1, 1], [0, 4], [0, 1, 4], [1, 0, 4], [0, 4, 4], [4, 0, 1]];
  const ORDERS = (n: number): number[][] => (n === 1 ? [[0]] : ORDERS(n - 1).flatMap((o) => Array.from({ length: n }, (_, at) => [...o.slice(0, at), n - 1, ...o.slice(at)])));
  /** The better seed wins every tie, so in a flight of four the seeds win 2, 1, 0 and 0; the one player of a flight of one, none. */
  const TIES_WON: Record<number, number[]> = { 0: [], 1: [0], 2: [1, 0], 4: [2, 1, 0, 0] };
  const playersOf = (flight: number, size: number): Player[] => Array.from({ length: size }, (_, i) => ({ id: `f${flight}s${i}`, name: `Flight ${flight} seed ${i + 1}`, handicap: i, seed: i + 1 }));
  const drawn = (flight: number, size: number, finished: boolean) => {
    const at = (round: number, tie: number) => `${flightKind(flight)}-${round}-${tie}`;
    const seed = (i: number) => `f${flight}s${i}`;
    const won: Record<string, string> = size === 4 ? { [at(0, 0)]: seed(0), [at(0, 1)]: seed(1), [at(1, 0)]: seed(0) } : { [at(0, 0)]: seed(0) };
    return buildBracket(flightKind(flight), playersOf(flight, size), finished && size > 0 ? won : {});
  };
  const byHand = (shape: number[], done: ReadonlySet<number>) => {
    const first = shape.findIndex((n) => n > 0);
    if (shape[first] > 1 && !done.has(first)) return [];
    return shape.flatMap((size, flight) => {
      if (!done.has(flight)) return [];
      const above = shape.slice(0, flight).reduce((all, n) => all + n, 0);
      return TIES_WON[size].map((won, i) => `f${flight}s${i} ${above + TIES_WON[size].filter((other) => other > won).length + 1}`);
    });
  };

  it.each(SHAPES.map((shape) => ({ shape, called: shape.join(", ") })))("flights of $called, finished in every order", ({ shape }) => {
    for (const order of ORDERS(shape.length)) {
      const done = new Set<number>();
      const given = new Map<string, number>();
      for (const flight of order) {
        done.add(flight);
        const places = bracketFinishOrderAll(shape.map((size, i) => drawn(i, size, done.has(i))));
        expect(places.map((p) => `${p.playerId} ${p.rank}`).sort(), `finished so far: ${[...done].join(", ")}`).toEqual(byHand(shape, done).sort());
        for (const p of places) {
          expect(given.get(p.playerId) ?? p.rank, `${p.playerId}'s place moved`).toBe(p.rank);
          given.set(p.playerId, p.rank);
        }
      }
      expect(given.size, "everybody ends with a place").toBe(shape.reduce((all, n) => all + n, 0));
    }
  });
});

/**
 * WHAT A SIDE ACTUALLY PLAYS OFF, on every team format and every legal size.
 *
 * FOUND BY MUTATION, 2026-09-15, and the number is the argument. Making
 * `allocatedStrokes` ignore the allowance entirely — every player off their
 * full course handicap in every team format — failed exactly ONE test in the
 * whole suite. The same mutation on `courseHandicap`'s slope term fails nine.
 *
 * One hand-written unit test stood between a wrong allowance and a real card,
 * and `aggregateTeamCard` is the scoring path: every four-ball, foursomes,
 * greensomes, Chapman and scramble card is built on it.
 *
 * This file's own "round handicaps" block does not cover it, and reading the
 * name suggests otherwise — it sweeps how a handicap is RESOLVED (member,
 * override, frozen, editable) and never what the side plays off once the
 * format's allowance is applied. Exactly the gap the allowance TABLE had,
 * closed a few hours earlier in `handicap-allowances.test.ts`.
 *
 * ASSERTED AGAINST THE FORMAT'S OWN DECLARATION rather than against a second
 * copy of the arithmetic: the expected number is computed here from
 * `allowance` and `weightsBySideSize`, which is what CLAUDE.md means by
 * asserting the rule rather than the behaviour.
 */
describe("what a side plays off, on every team format and size", () => {
  const TEAM_FORMATS = GOLF_FORMATS.filter((f) => f.sideSize > 1);
  // Distinct and spread, so a wrong weighting cannot land on the right answer
  // by accident — four equal handicaps make 25/20/15/10 and a flat 17.5% agree.
  const HANDICAPS = [4, 11, 19, 28];

  it("has team formats to sweep", () => {
    // The control. A filter that matched nothing would make every assertion
    // below vacuous while the block still reported green.
    expect(TEAM_FORMATS.length, "no team formats found").toBeGreaterThan(4);
  });

  for (const format of TEAM_FORMATS) {
    const { min, max } = sideSizeRange(format.name);
    for (let size = min; size <= max; size += 1) {
      it(`${format.name}, side of ${size}`, () => {
        const hcps = HANDICAPS.slice(0, size);
        const weights = format.weightsBySideSize?.[size];
        const got = sideHandicap(hcps, format.allowance, weights);

        /**
         * The expected number, worked from the format's declaration.
         *
         * A weighted format applies one percentage per player in ABILITY
         * order — best first — and a flat one takes a percentage of the
         * combined handicaps. Both are rounded once at the end, which is how
         * an allowance is applied in practice and not per player.
         */
        const best = [...hcps].sort((a, b) => a - b);
        const expected = weights
          ? Math.round(best.reduce((sum, h, i) => sum + (h * (weights[i] ?? 0)) / 100, 0))
          : Math.round((best.reduce((sum, h) => sum + h, 0) * format.allowance) / 100);

        expect(got, `${format.name} side of ${size} plays off the wrong number`).toBe(expected);
        expect(Number.isFinite(got)).toBe(true);
        expect(got, "a side cannot play off a negative allowance").toBeGreaterThanOrEqual(0);
      });
    }
  }

  it("a weighted format does NOT agree with a flat one on mixed handicaps", () => {
    /**
     * THE CELL THAT MAKES THE REST MEAN SOMETHING. Every assertion above
     * passes if `sideHandicap` ignores its weights and applies the flat
     * allowance — as long as the two happen to agree on the fixture. They
     * agree exactly when the partners are equal, which is why the handicaps
     * here are spread.
     *
     * Chapman is the format this was found on: 60/40 and a flat 50% of the
     * combined give the same answer on equal partners and diverge with the
     * gap between them, which is why a wrong allowance survived in production
     * until somebody checked a mismatched pair.
     */
    const pair = [6, 24];
    const weighted = sideHandicap(pair, 100, [60, 40]);
    const flat = sideHandicap(pair, 50);
    expect(weighted, "the weights are not being applied").not.toBe(flat);
  });
});

/**
 * LEAGUE POINTS COUNT ONLY UP TO THE CLOSEOUT (foundation audit S3, 6 Dec 2026).
 *
 * Rule 3.2a(3): a match is over when one side leads by more holes than remain,
 * and what is played after that is not part of it. `pairingPoints` summed every
 * hole on the card, so a four-ball closed out 4&3 whose four played on, B
 * winning 16-18, was given B three points it did not win. A Nassau nine earns
 * its point only once the nine is decided or all nine holes are played.
 *
 * Worked by hand, in whole holes, NOT by the code's own route. "A" is the side
 * that wins hole 1.
 *
 *   4&3 then play-on   A wins 1-4, 5-15 halved (11 halves), B wins 16-18.
 *                      Closed out on the 15th, so A 4, B 0, halved 11:
 *                      holes [4+5.5, 5.5] = [9.5, 5.5]; match [1, 0].
 *                      Nassau is THREE matches (Golf Pro, 6 Dec): front A 4-0 (A);
 *                      the eighteen closed out on the 15th (A); the back nine is
 *                      its own match, level after 15 with 3 to play, so the play-on
 *                      counts for it: B wins 16 and 17 and takes it 2&1 (B).
 *                      [2, 1].
 *   2&1                A wins 1-2, 3-17 halved, B wins 18: over on the 17th.
 *                      holes [2+7.5, 7.5] = [9.5, 7.5]; match [1, 0].
 *   to the 18th        A wins 1, 2-18 halved: 1 UP, nothing to cut.
 *                      holes [1+8.5, 8.5] = [9.5, 8.5]; match [1, 0].
 *   front nine early   A wins 1-5 (5 up, 4 to play: the nine is decided), then
 *                      nothing else played. Front nine A's point; the back nine
 *                      and the eighteen are not decided. [1, 0].
 *   a nine to its last A wins 1, 2-8 halved, 9th unplayed: 1 up, 1 to play,
 *                      NOT decided: no point. Halve the 9th and it is all
 *                      played and A's: one point.
 */
describe("league points count only up to the closeout", () => {
  const NOW = "to-the-closeout";
  const card = (s: string): HoleResult[] =>
    s.split("").map((c) => (c === "A" || c === "B" || c === "H" ? c : null)) as HoleResult[];
  const fill = (pre: string, to = 18) => card((pre + ".".repeat(to)).slice(0, to));

  const fourAndThree = fill("AAAA" + "H".repeat(11) + "BBB");
  const twoAndOne = fill("AA" + "H".repeat(15) + "B");
  const toTheEighteenth = fill("A" + "H".repeat(17));

  it("4&3 then play-on: the three holes B won after the closeout are not B's", () => {
    expect(pairingPoints(fourAndThree, "holes", NOW, false)).toEqual([9.5, 5.5]);
    expect(pairingPoints(fourAndThree, "holes-and-match", NOW, false)).toEqual([9.5 + DEFAULT_MATCH_BONUS, 5.5]);
    expect(pairingPoints(fourAndThree, "match", NOW, false)).toEqual([1, 0]);
    expect(pairingPoints(fourAndThree, "nassau", NOW, false)).toEqual([2, 1]);
  });

  it("2&1: the 18th is not counted", () => {
    expect(pairingPoints(twoAndOne, "holes", NOW, false)).toEqual([9.5, 7.5]);
    expect(pairingPoints(twoAndOne, "match", NOW, false)).toEqual([1, 0]);
  });

  it("a match to the 18th counts all eighteen", () => {
    expect(pairingPoints(toTheEighteenth, "holes", NOW, false)).toEqual([9.5, 8.5]);
    expect(pairingPoints(toTheEighteenth, "match", NOW, false)).toEqual([1, 0]);
  });

  it("a Nassau front nine decided early earns its point; the undecided rest earns none", () => {
    expect(pairingPoints(fill("AAAAA"), "nassau", NOW, false)).toEqual([1, 0]);
  });

  it("a nine is not decided until its last hole: no point until then", () => {
    expect(pairingPoints(fill("AHHHHHHH"), "nassau", NOW, false)).toEqual([0, 0]);
    expect(pairingPoints(fill("AHHHHHHHH"), "nassau", NOW, false)).toEqual([1, 0]);
  });

  // Golf Pro's worked rows. "." is a hole not played.
  it("Nassau, 2&1 on the 17th, back nine B 1 up after 17: hole 18 decides the back nine", () => {
    const head = "AAA" + "H".repeat(6) + "B" + "H".repeat(7);
    expect(pairingPoints(fill(head + "A"), "nassau", NOW, false)).toEqual([2.5, 0.5]);
    expect(pairingPoints(fill(head + "B"), "nassau", NOW, false)).toEqual([2, 1]);
    expect(pairingPoints(fill(head + "H"), "nassau", NOW, false)).toEqual([2, 1]);
    // Not played: the back nine is pending, not halved and not B's.
    expect(pairingPoints(fill(head), "nassau", NOW, false)).toEqual([2, 0]);
    // The holes systems stop at the 17th whatever hole 18 did: [3 + 6.5, 1 + 6.5].
    for (const last of ["A", "B", "H", ""]) {
      expect(pairingPoints(fill(head + last), "holes", NOW, false)).toEqual([9.5, 7.5]);
      expect(pairingPoints(fill(head + last), "match", NOW, false)).toEqual([1, 0]);
    }
  });

  it("Nassau, 4&3 on the 15th, back nine level: holes 16-18 are the back nine's", () => {
    const head = "AAAA" + "H".repeat(11);
    expect(pairingPoints(fill(head + "BBB"), "nassau", NOW, false)).toEqual([2, 1]);
    expect(pairingPoints(fill(head + "ABH"), "nassau", NOW, false)).toEqual([2.5, 0.5]);
    expect(pairingPoints(fill(head + "AAA"), "nassau", NOW, false)).toEqual([3, 0]);
    expect(pairingPoints(fill(head + "HB"), "nassau", NOW, false)).toEqual([2, 0]);
    expect(pairingPoints(fill(head), "nassau", NOW, false)).toEqual([2, 0]);
    for (const tail of ["BBB", "ABH", "AAA", "HB", ""]) {
      expect(pairingPoints(fill(head + tail), "holes", NOW, false)).toEqual([9.5, 5.5]);
    }
  });

  it("the league table's holes won and lost are the same holes: 4&3 is four won, none lost, eleven halved, three played on", () => {
    expect(pairingHolesWon(fourAndThree, NOW)).toEqual({ a: 4, b: 0, halved: 11, playedOn: 3 });
    expect(pairingHolesWon(toTheEighteenth, NOW)).toEqual({ a: 1, b: 0, halved: 17, playedOn: 0 });
    // Nobody played 16-18: the same holes count, and none was played on.
    expect(pairingHolesWon(fill("AAAA" + "H".repeat(11)), NOW)).toEqual({ a: 4, b: 0, halved: 11, playedOn: 0 });
    expect(pairingHolesWon([], NOW)).toEqual({ a: 0, b: 0, halved: 0, playedOn: 0 });
  });

  /**
   * THE ROUND IS CLOSED ON A NASSAU WHOSE PLAYERS WALKED IN (the Golf Pro, 8 Dec 2026). Once the overall match is
   * over, a nine still undecided is halved at the close; never given to the side that won the eighteen.
   *   (a) A wins 1-6, 7-13 halved: 6&5 on the 13th. Front A 5&4; back level after four, five left. [2.5, 0.5].
   *   (b) A wins 1-9, B the 10th, 11 halved: 8&7 on the 11th. Front A; back B 1 up, seven left. [2.5, 0.5].
   *   (c) A wins 1-3, 4-14 halved: 3 up, 4 to play: the overall match itself is not over, so the close settles
   *       nothing more: the front is A's and the rest waits for the committee. [1, 0].
   *   (d) all eighteen played: the close changes nothing.
   */
  it("a closed round halves the nine a Nassau's players walked in on, and settles nothing else", () => {
    const a = fill("AAAAAA" + "H".repeat(7));
    const b = fill("AAAAAAAAA" + "B" + "H");
    const c = fill("AAA" + "H".repeat(11));
    expect(pairingPoints(a, "nassau", NOW, false)).toEqual([2, 0]);
    expect(pairingPoints(a, "nassau", NOW, true)).toEqual([2.5, 0.5]);
    expect(pairingPoints(b, "nassau", NOW, false)).toEqual([2, 0]);
    expect(pairingPoints(b, "nassau", NOW, true)).toEqual([2.5, 0.5]);
    expect(pairingPoints(c, "nassau", NOW, true)).toEqual([1, 0]);
    expect(pairingPoints(fourAndThree, "nassau", NOW, true)).toEqual([2, 1]);
    expect(pairingPoints(card(""), "nassau", NOW, true)).toEqual([0, 0]);
    // The close is a Nassau's question only: no other system reads it.
    for (const system of LEAGUE_POINTS_SYSTEMS.filter((x) => x !== "nassau")) {
      for (const one of [a, b, c, fourAndThree]) {
        expect(pairingPoints(one, system, NOW, true), system).toEqual(pairingPoints(one, system, NOW, false));
      }
    }
  });

  /**
   * A TOURNAMENT FINISHED BEFORE 12 DEC 2026 KEEPS ITS TABLE (Golf Product Lead, 12 Dec): its prizes were given on it.
   * The old figures, by hand: every hole on the card.
   *   4&3 then play-on   holes A 4 + 11/2 = 9.5, B 3 + 5.5 = 8.5; the bonus A's; Nassau front A, back B 3-0, overall
   *                      A 4-3 on the whole card: [2, 1].
   *   a lead             A wins 1, 2-8 halved, no more: the nine and the eighteen both paid A. [2, 0], where now [0, 0].
   *   walked in          A wins 1-6, 7-13 halved: the back nine level on four holes paid a half each, closed or not.
   */
  it("the old rule, kept for a tournament finished under it, counts the whole card", () => {
    const THEN = "whole-card";
    expect(pairingPoints(fourAndThree, "holes", THEN, false)).toEqual([9.5, 8.5]);
    expect(pairingPoints(fourAndThree, "holes-and-match", THEN, false)).toEqual([9.5 + DEFAULT_MATCH_BONUS, 8.5]);
    expect(pairingPoints(fourAndThree, "match", THEN, false)).toEqual([1, 0]);
    expect(pairingPoints(fourAndThree, "nassau", THEN, false)).toEqual([2, 1]);
    expect(pairingPoints(fill("AHHHHHHH"), "nassau", THEN, false)).toEqual([2, 0]);
    const walkedIn = fill("AAAAAA" + "H".repeat(7));
    expect(pairingPoints(walkedIn, "nassau", THEN, false)).toEqual([2.5, 0.5]);
    expect(pairingPoints(walkedIn, "nassau", THEN, true)).toEqual([2.5, 0.5]);
    // Nine holes are one match, then as now.
    expect(pairingPoints(card("AAAHHHHHH"), "nassau", THEN, false)).toEqual([1, 0]);
    expect(pairingPoints([], "nassau", THEN, false)).toEqual([0, 0]);
    expect(pairingHolesWon(fourAndThree, THEN)).toEqual({ a: 4, b: 3, halved: 11, playedOn: 0 });
  });

  it("which rule: a tournament completed before the date keeps the old one, every other reads the new", () => {
    expect(LEAGUE_POINTS_TO_CLOSEOUT_FROM.toISOString()).toBe("2026-12-12T00:00:00.000Z");
    const at = (iso: string) => leagueHolesRuleFor({ status: "completed", completedAt: new Date(iso) });
    expect(at("2026-12-11T23:59:59.999Z")).toBe("whole-card");
    // To the closeout from here, and as it was read before `MATCH_ENDINGS_FROM`: a Final result's nines were waited for (25 Dec 2026).
    expect(at("2026-12-12T00:00:00.000Z")).toBe("nines-wait");
    expect(at(new Date(MATCH_ENDINGS_FROM.getTime() - 1).toISOString())).toBe("nines-wait");
    expect(at(MATCH_ENDINGS_FROM.toISOString())).toBe("to-the-closeout");
    // Completed before the app kept the day: finished long before the date.
    expect(leagueHolesRuleFor({ status: "completed", completedAt: null })).toBe("whole-card");
    // In play, or reopened (which clears the day): the Rules.
    expect(leagueHolesRuleFor({ status: "live", completedAt: null })).toBe("to-the-closeout");
    expect(leagueHolesRuleFor({ status: "setup", completedAt: null })).toBe("to-the-closeout");
  });

  /**
   * A LEAGUE WEEK GOES OFF IN A SHOTGUN, and Rule 3.2a(3) counts the holes LEFT TO PLAY, not the holes left on the card.
   *   off the 10th   A wins 10-15, 16-18 and 1-4 halved: 13 played, 6 up, five left: 6&5 on the 4th. Then B wins 5-9,
   *                  which are nobody's: holes A 6 + 7/2 = 9.5, B 3.5. Read from the 1st it is 1 UP on the 18th, 9.5-8.5.
   *                  Nassau: back A (5&4 on the 14th), overall A, front level after four and then B's: B 3 up with two
   *                  left on the 7th. [2, 1].
   *   the same, walked in on the 4th   the FRONT nine is the one undecided: [2, 0] as it stands, [2.5, 0.5] once closed.
   *   off the 14th   A wins 14-18, 1-9 halved: 14 played, 5 up, four left: 5&4 on the 9th. The back nine was 14-18 and
   *                  has 10-13 left: 5 up with four left, decided too. Front halved, all nine played. [2.5, 0.5], finished.
   *   off the 5th    A wins 10-15, 5-9 and 16-17 halved: 13 played, 6 up, five left (18 and 1-4): 6&5 on the 17th. Back A.
   *                  Front level with 1-4 to come: the front is the one undecided.
   */
  it("off any tee: the match, the holes and the three Nassau matches are read in the order they were played", () => {
    const { finishedPairingPoints, nineUnfinished, pairingFinished, pairingPoints: points } = leagueMeeting;
    const playedOn = card("HHHH" + "BBBBB" + "AAAAAA" + "HHH");
    const tenth = pairingCard(playedOn, { startHole: 10 });
    expect(points(tenth, "holes")).toEqual([9.5, 3.5]);
    expect(points(tenth, "holes-and-match")).toEqual([9.5 + DEFAULT_MATCH_BONUS, 3.5]);
    expect(points(tenth, "nassau")).toEqual([2, 1]);
    // CONTROL: the same card off the first is another match.
    expect(points(pairingCard(playedOn), "holes")).toEqual([9.5, 8.5]);

    const walkedIn = card("HHHH....." + "AAAAAA" + "HHH");
    const open = pairingCard(walkedIn, { startHole: 10 });
    expect(pairingFinished(open, "match")).toBe(true);
    expect(pairingFinished(pairingCard(walkedIn), "match"), "CONTROL: from the 1st it is a card with holes 5-9 missing, and nothing is decided").toBe(false);
    expect(pairingFinished(open, "nassau")).toBe(false);
    expect(nineUnfinished(open)).toBe("front");
    expect(finishedPairingPoints(open, "nassau")).toEqual([0, 0]);
    expect(finishedPairingPoints({ ...open, roundClosed: true }, "nassau")).toEqual([2.5, 0.5]);

    const fourteenth = pairingCard(card("HHHHHHHHH" + "...." + "AAAAA"), { startHole: 14 });
    expect(nineUnfinished(fourteenth)).toBeNull();
    expect(pairingFinished(fourteenth, "nassau")).toBe(true);
    expect(finishedPairingPoints(fourteenth, "nassau")).toEqual([2.5, 0.5]);

    const fifth = pairingCard(card("...." + "HHHHH" + "AAAAAA" + "HH" + "."), { startHole: 5 });
    expect(pairingFinished(fifth, "holes")).toBe(true);
    expect(nineUnfinished(fifth)).toBe("front");
  });

  it("the same holes in the same order are worth the same whichever tee they start from", () => {
    // The invariant that needs no table: turn the card so the first hole played sits on any tee of the eighteen. The
    // match, the holes and the bonus cannot move. A Nassau's nines are numbered, so only off the 10th is it the same
    // three matches, the two nines changing names.
    const inOrder = ["AAAA" + "H".repeat(11) + "BBB", "AA" + "H".repeat(15) + "B", "AAAAAA" + "H".repeat(7), "ABBBHA", "B".repeat(10), "H".repeat(18)];
    for (const s of inOrder) {
      const played = fill(s);
      for (let start = 1; start <= 18; start += 1) {
        const turned = new Array<HoleResult>(18).fill(null);
        played.forEach((h, i) => (turned[(start - 1 + i) % 18] = h));
        const p = pairingCard(turned, { startHole: start });
        for (const system of LEAGUE_POINTS_SYSTEMS) {
          if (system === "nassau" && start !== 1 && start !== 10) continue;
          const why = `${s}, off ${start}, ${system}`;
          expect(leagueMeeting.pairingPoints(p, system), why).toEqual(pairingPoints(played, system, NOW, false));
          expect(leagueMeeting.pairingFinished(p, system), why).toBe(leagueMeeting.pairingFinished(pairingCard(played), system));
        }
      }
    }
  });

  it("the original fixture: front A, 2&1 overall, back nine B 1 up with all nine played", () => {
    expect(pairingPoints(card("AAAABHHHH" + "ABBHHHHHH"), "nassau", NOW, false)).toEqual([2, 1]);
  });

  it("Nassau is the sum of its three segments, each scored alone as its own match", () => {
    const alone = (seg: HoleResult[]): [number, number] => {
      if (!matchIsOver(seg)) return [0, 0];
      const w = resolveMatch(seg).winner;
      return w === "A" ? [1, 0] : w === "B" ? [0, 1] : [0.5, 0.5];
    };
    // Every play-on after the eighteen's closeout, and unplayed tails, in every combination.
    const heads = ["AAAA" + "H".repeat(11), "AAA" + "H".repeat(6) + "B" + "H".repeat(7), "AAAAA" + "H".repeat(4) + "BBBB" + "H".repeat(3)];
    for (const head of heads) {
      for (const tail of ["", "A", "B", "H", "AA", "BB", "HH", "AB", "BA", "AAA", "BBB", "HHH", "ABH"]) {
        const c = fill(head + tail);
        const [f, b, o] = [alone(c.slice(0, 9)), alone(c.slice(9, 18)), alone(c)];
        const want = [f[0] + b[0] + o[0], f[1] + b[1] + o[1]];
        expect(pairingPoints(c, "nassau", NOW, false), head + "|" + tail).toEqual(want);
        // When all three are over, three points are shared out.
        if ([c.slice(0, 9), c.slice(9, 18), c].every(matchIsOver)) expect(want[0] + want[1]).toBe(3);
      }
    }
  });

  it("whatever is played after a closeout changes nothing, under every points-by-hole system", () => {
    for (const system of LEAGUE_POINTS_SYSTEMS.filter((x) => x !== "nassau")) {
      for (let upTo = 1; upTo <= 18; upTo += 1) {
        // A wins the first `upTo` holes' worth of lead, the rest halved.
        const lead = Array.from({ length: 18 }, (_, i) => (i < upTo ? "A" : "H")).join("");
        const base = card(lead);
        // Find where the match closed out; skip cards that never do.
        let closeAt = -1;
        let a = 0;
        for (let i = 0; i < 18; i += 1) {
          if (base[i] === "A") a += 1;
          if (a > 18 - (i + 1)) {
            closeAt = i;
            break;
          }
        }
        if (closeAt < 0 || closeAt === 17) continue;
        const cut = base.map((h, i) => (i > closeAt ? null : h));
        for (const after of ["A", "B", "H"] as const) {
          const playedOn = base.map((h, i) => (i > closeAt ? after : h));
          expect(pairingPoints(playedOn, system, NOW, false), `${system}, closed out on ${closeAt + 1}, then ${after}`).toEqual(
            pairingPoints(cut, system, NOW, false),
          );
        }
      }
    }
  });
});

/**
 * A LEAGUE WEEK ON A SHARED BALL, on every one-ball format and every side size
 * from ONE (backlog J22, 2026-11-03).
 *
 * `leagueMeetings` priced every card by its player, and a side's shared card
 * has none — so every foursomes, greensomes and scramble side in a league week
 * played off scratch, and the league table, its holes-won countback and the
 * play-off seeding were decided off nought. The block above sweeps what a side
 * plays off on the TEAMS screen and could not see it: the league never called
 * that path.
 *
 * Asserted against Appendix C, held HERE as its own table (not read from
 * `formats.ts`), in whole tenths so the rounding is the Rule's — .5 upwards,
 * once, at the end. A side of ONE is outside the appendix (a pair reduced by a
 * withdrawal the committee let play): it must still not be scratch, and must
 * not play off more than its one player.
 *
 * And the cell's MATCH invariant, which needs no table: two sides on level
 * gross, the low one priced however it is, the other wins exactly as many holes
 * as it receives strokes — the difference, off the low SIDE.
 */
describe("a league week on a shared ball, on every one-ball format and side size", () => {
  const SHARED = GOLF_FORMATS.filter((f) => f.ball === "single" && !f.manual);
  const FLAT_HALF = { 2: [50, 50] } as Record<number, number[]>;
  const SIXTY_FORTY = { 2: [60, 40] } as Record<number, number[]>;
  const SCRAMBLE = { 2: [35, 15], 3: [30, 20, 10], 4: [25, 20, 15, 10] } as Record<number, number[]>;
  // Rules of Handicapping, Appendix C (2024), lowest handicap first.
  const APPENDIX_C: Record<string, Record<number, number[]>> = {
    Foursomes: FLAT_HALF,
    "Alternate Shot": FLAT_HALF,
    Greensomes: SIXTY_FORTY,
    "Chapman / Pinehurst": SIXTY_FORTY,
    Scramble: SCRAMBLE,
    "Texas Scramble": SCRAMBLE,
  };
  // Exact Course Handicaps with a decimal, distinct and spread, NOT in order.
  const TENTHS = [227, 48, 315, 131];
  const SI = Array.from({ length: 18 }, (_, i) => i + 1);
  const LEVEL = JSON.stringify(new Array(18).fill(5));
  const noPlayer = (id: string): number => {
    throw new Error(`a shared ball was priced by a player ("${id}")`);
  };

  it("has one-ball formats to sweep, and Appendix C names every one of them", () => {
    // The control: a filter that matched nothing would make every cell vacuous.
    expect(SHARED.length, "no shared-ball formats found").toBeGreaterThanOrEqual(4);
    // A new one-ball format fails here until somebody reads the appendix for it.
    for (const f of SHARED) expect(APPENDIX_C[f.name], `${f.name} has no Appendix C row here`).toBeDefined();
  });

  for (const format of SHARED) {
    const { max } = sideSizeRange(format.name);
    for (let size = 1; size <= max; size += 1) {
      it(`${format.name}, side of ${size}`, () => {
        const tenths = TENTHS.slice(0, size);
        const partners = tenths.map((t) => ({ playerId: `p${t}`, exact: t / 10, withdrawn: false, parStrokes: 0 }));
        const round = { format: format.name, handicapAllowance: 0, allowanceWeights: [] as number[], scoreInput: "", scoringBasis: "net" };
        const balls = matchSideBalls(round, [{ playerId: "", strokes: LEVEL, pickedUp: "[]" }], partners, noPlayer);

        expect(balls, "a shared ball is ONE ball").toHaveLength(1);
        const got = balls[0].playingHandicap;
        expect(Number.isFinite(got)).toBe(true);
        // THE J22 INVARIANT: partners who all receive strokes are not scratch.
        expect(got, `${format.name} side of ${size} priced at scratch`).toBeGreaterThan(0);

        const shares = APPENDIX_C[format.name]?.[size];
        if (shares) {
          const best = [...tenths].sort((a, b) => a - b);
          const n = best.reduce((sum, t, i) => sum + t * (shares[i] ?? 0), 0); // in 1000ths
          const rule = Math.floor((2 * n + 1000) / 2000);
          expect(got, `${format.name} side of ${size} is not Appendix C's figure`).toBe(rule);
        } else {
          expect(size, "only a side of one is outside the appendix").toBe(1);
          expect(got, "a side of one plays off more than its one player").toBeLessThanOrEqual(Math.round(tenths[0] / 10));
        }

        // Against a scratch side on level gross: wins exactly the holes it
        // receives a stroke on — the hardest `got` of them, the rest halved.
        const scratch = matchSideBalls(
          round,
          [{ playerId: "", strokes: LEVEL, pickedUp: "[]" }],
          [{ playerId: "s0", exact: 0, withdrawn: false, parStrokes: 0 }],
          noPlayer,
        );
        const holes = matchHolesOffTheLow(scratch, balls, SI, 18);
        const strokes = Math.min(18, got);
        expect(holes.filter((h) => h === "B").length, "holes won off the low side").toBe(strokes);
        expect(holes.slice(0, strokes).every((h) => h === "B"), "on the hardest holes").toBe(true);
        expect(holes.filter((h) => h === "A").length).toBe(0);

        // THE SAME CARDS IN A GROSS ROUND: a scratch match gives no strokes, so level gross is eighteen halves (F1, 13 Dec 2026).
        const gross = { ...round, scoringBasis: "gross" };
        const level = (who: typeof partners) => matchSideBalls(gross, [{ playerId: "", strokes: LEVEL, pickedUp: "[]" }], who, noPlayer);
        const halves = matchHolesOffTheLow(level([{ playerId: "s0", exact: 0, withdrawn: false, parStrokes: 0 }]), level(partners), SI, 18);
        expect(halves).toEqual(new Array(18).fill("H"));
      });
    }
  }

  it("and where each partner plays a ball: a gross four-ball gives no strokes, a net one gives the difference off the low", () => {
    // Playing 3 and 24 against 9 and 14. Net, level gross: A's second ball gets 21 off the 3, so two on the three hardest and one
    // elsewhere; B's best ball gets 11. A wins 1 to 3 (two against one) and 12 to 18 (one against none), and halves the rest.
    const playing: Record<string, number> = { a1: 3, a2: 24, b1: 9, b2: 14 };
    const side = (scoringBasis: string, ids: string[]) =>
      matchSideBalls(
        { format: "Four-Ball", handicapAllowance: 0, allowanceWeights: [], scoreInput: "", scoringBasis },
        ids.map((playerId) => ({ playerId, strokes: LEVEL, pickedUp: "[]" })),
        ids.map((playerId) => ({ playerId, exact: playing[playerId], withdrawn: false, parStrokes: 0 })),
        (id) => playing[id],
      );
    const match = (basis: string) => matchHolesOffTheLow(side(basis, ["a1", "a2"]), side(basis, ["b1", "b2"]), SI, 18).map((h) => h ?? "-").join("");
    expect(match("gross")).toBe("H".repeat(18));
    expect(match("net")).toBe("AAA" + "H".repeat(8) + "A".repeat(7));
    // "both" and "stableford" are net rounds: only Gross is level.
    for (const basis of ["both", "stableford"]) expect(match(basis)).toBe(match("net"));
  });
});

/**
 * THE CARD A MATCH IS PLAYED ON, over who named the course, how many holes and which nine (F3, 13 Dec 2026).
 *
 * Worked by naming the holes, not by narrowing a card: three courses whose index tells them apart (the home card counts
 * 1 to 18 up, the round's down, the match's in odds then evens), and a foursomes side owed three strokes must get them on
 * the three holes written here for each cell.
 */
describe("a match's strokes fall on its own card", () => {
  const UP = Array.from({ length: 18 }, (_, i) => i + 1);
  const DOWN = [...UP].reverse();
  const ODDS = [1, 3, 5, 7, 9, 11, 13, 15, 17, 2, 4, 6, 8, 10, 12, 14, 16, 18];
  const club = (name: string, si: number[]) => ({ id: name, name, city: "", pars: JSON.stringify(new Array(18).fill(4)), yards: "[]", strokeIndex: JSON.stringify(si) });
  const [home, round, own] = [club("home", UP), club("round", DOWN), club("own", ODDS)];
  const event = { course: "home", city: "", customPars: "", customYards: "", customStrokeIndex: "", courseRef: home, courses: [] };
  // [who names a course, holes, the round's nine, the match's nine, the three holes by their number on the course]
  const CELLS: Array<["nobody" | "round" | "match" | "both", 18 | 9, string, string, number[]]> = [
    ["nobody", 18, "full", "full", [1, 2, 3]],
    ["round", 18, "full", "full", [16, 17, 18]],
    ["match", 18, "full", "full", [1, 2, 10]],
    ["both", 18, "full", "full", [1, 2, 10]],
    ["nobody", 9, "front", "back", [10, 11, 12]],
    ["round", 9, "front", "full", [7, 8, 9]],
    ["round", 9, "front", "back", [16, 17, 18]],
    ["round", 9, "back", "front", [7, 8, 9]],
    ["match", 9, "back", "full", [10, 11, 12]],
    ["both", 9, "back", "front", [1, 2, 3]],
  ];
  for (const [named, holes, roundNine, matchNine, want] of CELLS) {
    it(`course named by ${named}, ${holes} holes, round ${roundNine}, match ${matchNine}`, () => {
      const venue = { match: named === "match" || named === "both" ? own : null, round: named === "round" || named === "both" ? round : null };
      const card = matchPlayCard(venue, { nine: matchNine }, { holes, nine: roundNine }, event);
      const level = JSON.stringify(new Array(holes).fill(5));
      const side = (exact: number) =>
        matchSideBalls(
          { format: "Foursomes", handicapAllowance: 0, allowanceWeights: [], scoreInput: "", scoringBasis: "net" },
          [{ playerId: "", strokes: level, pickedUp: "[]" }],
          ["p", "q"].map((playerId) => ({ playerId, exact, withdrawn: false, parStrokes: 0 })),
          () => 0,
        );
      const won = matchHolesOffTheLow(side(0), side(3), card.strokeIndex, card.pars.length);
      const first = (matchNine === "full" ? roundNine : matchNine) === "back" ? 10 : 1;
      expect(won.flatMap((h, i) => (h === "B" ? [i + first] : []))).toEqual(want);
      expect(won.filter((h) => h === "H")).toHaveLength(holes - 3);
    });
  }
});

/**
 * A SIDE SHORT OF ITS COUNTING SCORES, IN A MATCH (FA1, 2026-12-08).
 *
 * `matchHolesOffTheLow` summed `nets.slice(0, countBest)` without asking that
 * the side HAD `countBest` nets, so counting two, a net 4 and a pick-up (4)
 * beat a net 4 and a 5 (9) and won the hole — and a blank, a partner not yet
 * entered, did the same live. It decides the stored match, the bracket and the
 * league points.
 *
 * WORKED FROM THE RULES, by hand, not by the function's arithmetic. Rules of
 * Golf 23 (a side's score for the hole) and 3.2 (match play), with the
 * committee's term that N scores count:
 *   - a side that cannot return N scores (its balls picked up) has NO SCORE;
 *     a side with no score loses the hole to a side with one, and two sides
 *     with none halve it; every ball picked up concedes the hole (3.2b(1));
 *   - a BLANK is not a pick-up: while a score the side needs is not entered,
 *     and could still change the result, the hole is undecided (null);
 *   - counting one (true Four-Ball) is unchanged: one partner is enough.
 * Every ball here plays off scratch, so a net is the gross, except the one
 * cell that says otherwise. `P` = picked up, `_` = blank.
 */
describe("a side short of its counting scores, in a match", () => {
  type Mark = number | "P" | "_";
  const P = "P" as const;
  const _ = "_" as const;
  const side = (marks: Mark[], playingHandicap = 0) =>
    marks.map((m) => ({
      strokes: [typeof m === "number" ? m : null],
      playingHandicap,
      pickedUp: [m === P],
    }));
  const hole = (a: Mark[], b: Mark[], countBest: number) => matchHolesOffTheLow(side(a), side(b), [1], 1, countBest)[0];

  const CELLS: { name: string; count: number; a: Mark[]; b: Mark[]; want: "A" | "B" | "H" | null }[] = [
    // Counting ONE — true Four-Ball, exactly as before.
    { name: "1 of 2: a 4 and a pick-up halves a 4 and a 5", count: 1, a: [4, P], b: [4, 5], want: "H" },
    { name: "1 of 2: one ball in is a score, partner still out", count: 1, a: [4, _], b: [5, 5], want: "A" },
    { name: "1 of 2: both picked up concedes to a side not yet in", count: 1, a: [P, P], b: [_, _], want: "B" },
    { name: "1 of 2: both sides picked up, halved", count: 1, a: [P, P], b: [P, P], want: "H" },
    { name: "1 of 2: a pick-up and a blank is undecided", count: 1, a: [P, _], b: [5, 5], want: null },
    // Counting TWO of two.
    { name: "2 of 2: full sides, 4+4 beats 4+5", count: 2, a: [4, 4], b: [4, 5], want: "A" },
    { name: "2 of 2: a 4 and a pick-up has no score and loses to 4+5", count: 2, a: [4, P], b: [4, 5], want: "B" },
    { name: "2 of 2: a 4 and a blank is undecided against 4+5", count: 2, a: [4, _], b: [4, 5], want: null },
    { name: "2 of 2: both sides short, halved", count: 2, a: [4, P], b: [3, P], want: "H" },
    { name: "2 of 2: short against a side with a blank is undecided", count: 2, a: [4, P], b: [4, _], want: null },
    { name: "2 of 2: both picked up concedes to a side not yet in", count: 2, a: [P, P], b: [4, _], want: "B" },
    // Counting TWO of four.
    { name: "2 of 4: one score and three pick-ups loses to 5+5", count: 2, a: [3, P, P, P], b: [5, 5, 6, 7], want: "B" },
    { name: "2 of 4: two pick-ups still returns two, 4+4 beats 4+5", count: 2, a: [4, 4, P, P], b: [4, 5, 5, 5], want: "A" },
    { name: "2 of 4: one score, one blank, two pick-ups is undecided", count: 2, a: [3, _, P, P], b: [5, 5, 6, 7], want: null },
    // Counting THREE of four.
    { name: "3 of 4: full sides, 4+4+4 beats 4+4+5", count: 3, a: [4, 4, 5, 6], b: [4, 4, 4, 7], want: "B" },
    { name: "3 of 4: two pick-ups has no score and loses to 4+5+5", count: 3, a: [3, 3, P, P], b: [4, 5, 5, 6], want: "B" },
    { name: "3 of 4: one pick-up still returns three, 3+4+5 beats 4+4+5", count: 3, a: [3, 4, 5, P], b: [4, 4, 5, 6], want: "A" },
    { name: "3 of 4: a pick-up and a blank is undecided", count: 3, a: [3, 3, P, _], b: [4, 5, 5, 6], want: null },
    { name: "3 of 4: both sides short, halved", count: 3, a: [3, 3, P, P], b: [4, 4, P, P], want: "H" },
    // The count is never more than the match's larger side has balls.
    { name: "a count of 2 stored on a one-card side still plays the one card", count: 2, a: [4], b: [5], want: "A" },
    { name: "2 to count, a side of one cannot return two and loses", count: 2, a: [3], b: [4, 5], want: "B" },
    { name: "a side with nobody drawn decides nothing", count: 2, a: [], b: [4, 5], want: null },
  ];

  for (const c of CELLS) {
    it(c.name, () => {
      expect(hole(c.a, c.b, c.count)).toBe(c.want);
      // The same hole seen from the other side: the answer is the mirror of it.
      const mirror = c.want === "A" ? "B" : c.want === "B" ? "A" : c.want;
      expect(hole(c.b, c.a, c.count), "mirrored").toBe(mirror);
    });
  }

  it("on nets: B receives a stroke each on S.I. 1, and A's pick-up still leaves A with no score", () => {
    // A off 0, B's balls off 1: B's 5s are net 4s. Counting two, B 4+4 = 8.
    const b = side([5, 5], 1);
    expect(matchHolesOffTheLow(side([4, P]), b, [1], 1, 2)[0]).toBe("B");
    // CONTROL: A holes out in 4 and 4 = 8 against B's net 8: halved, so the strokes are taken.
    expect(matchHolesOffTheLow(side([4, 4]), b, [1], 1, 2)[0]).toBe("H");
  });

  it("a league week counting two awards nothing on a partner not yet entered", () => {
    const round = { format: "Four-Ball", handicapAllowance: 0, allowanceWeights: [] as number[], scoreInput: "", scoringBasis: "net" };
    const off = () => 0;
    const drawn = (...ids: string[]) => ids.map((playerId) => ({ playerId, exact: 0, withdrawn: false, parStrokes: 0 }));
    const card = (playerId: string, strokes: string) => ({ playerId, strokes, pickedUp: "[]" });
    const b = matchSideBalls(round, [card("b1", "[4]"), card("b2", "[5]")], drawn("b1", "b2"), off);
    const blank = matchSideBalls(round, [card("a1", "[4]"), card("a2", "[null]")], drawn("a1", "a2"), off);
    const none = matchSideBalls(round, [card("a1", "[4]"), card("a2", "[]")], drawn("a1", "a2"), off);
    expect(matchHolesOffTheLow(blank, b, [1], 1, 2)).toEqual([null]);
    expect(matchHolesOffTheLow(none, b, [1], 1, 2)).toEqual([null]);
    // CONTROL: the partner's 4 entered, 4+4 = 8 beats 4+5 = 9.
    const full = matchSideBalls(round, [card("a1", "[4]"), card("a2", "[4]")], drawn("a1", "a2"), off);
    expect(matchHolesOffTheLow(full, b, [1], 1, 2)).toEqual(["A"]);
  });
});

/**
 * A PARTNER WHO HAS LEFT THE FIELD, IN A MATCH (FA1d, 2026-12-08).
 *
 * A withdrawn (or disqualified) partner's card is blank from where they left,
 * and a blank was read as a score still to come. Counting two of a pair, every
 * hole after they left waited on them, so the match could never end and its
 * bracket — or its league meeting — stood still.
 *
 * WORKED FROM THE RULES, by hand, hole by hole, not by the function's
 * arithmetic. For each side I list who PLAYS the hole: everybody still in the
 * field, and a partner who has left only on a hole they returned something on
 * (a hole already played stands, Rule 3.2). Then:
 *   - nobody plays it for the side: the side has conceded it;
 *   - fewer play it than the committee's count N, or too many of them picked
 *     up: the side cannot return N scores and has NO score (Rule 23, the
 *     committee's term) — the count is never lowered to the partners left,
 *     because a lone net 5 summed against a 4+4 is no comparison at all;
 *   - otherwise its N best scores, once N are in; a blank from a partner STILL
 *     PLAYING leaves the hole open;
 *   - no score loses to a score, two sides with none halve; a concession wins
 *     at once. Counting one, as Four-Ball is played, one partner represents the
 *     side (Rule 23.4).
 * Every ball plays off scratch. `W` marks a partner who has left the field.
 */
describe("a partner who has left the field, in a match", () => {
  type Mark = number | "P" | "_";
  const P = "P" as const;
  const _ = "_" as const;
  const ball = (marks: Mark[], left = false) => ({
    strokes: marks.map((m) => (typeof m === "number" ? m : null)),
    playingHandicap: 0,
    pickedUp: marks.map((m) => m === P),
    leftTheField: left,
  });
  type Side = ReturnType<typeof ball>[];
  const play = (a: Side, b: Side, count: number) =>
    matchHolesOffTheLow(a, b, Array.from({ length: a[0]?.strokes.length ?? 1 }, (_, i) => i + 1), a[0]?.strokes.length ?? 1, count);
  const mirror = (holes: ("A" | "B" | "H" | null)[]) => holes.map((h) => (h === "A" ? "B" : h === "B" ? "A" : h));

  const CELLS: { name: string; count: number; a: Side; b: Side; want: ("A" | "B" | "H" | null)[] }[] = [
    // A WITHDRAWN PARTNER, counting one (Four-Ball): the side plays on with one.
    { name: "1 of 2, W before a ball: A's 4 halves B's best 4", count: 1, a: [ball([4]), ball([_], true)], b: [ball([4]), ball([5])], want: ["H"] },
    { name: "1 of 2, W before a ball: A's 5 loses to B's 4", count: 1, a: [ball([5]), ball([_], true)], b: [ball([4]), ball([5])], want: ["B"] },
    { name: "1 of 2, W, and the partner left picks up: A has conceded", count: 1, a: [ball([P]), ball([_], true)], b: [ball([_]), ball([_])], want: ["B"] },
    { name: "1 of 2, W, the partner left not entered yet: open", count: 1, a: [ball([_]), ball([_], true)], b: [ball([4]), ball([5])], want: [null] },
    // A WITHDRAWN PARTNER, counting two of two: one left cannot return two.
    { name: "2 of 2, W: A has no score and loses to B's 4+5", count: 2, a: [ball([4]), ball([_], true)], b: [ball([4]), ball([5])], want: ["B"] },
    { name: "2 of 2, W: A has no score, B's own partner not in yet: open", count: 2, a: [ball([3]), ball([_], true)], b: [ball([4]), ball([_])], want: [null] },
    { name: "2 of 2, a W on each side: neither has a score, halved", count: 2, a: [ball([3]), ball([_], true)], b: [ball([5]), ball([_], true)], want: ["H"] },
    // BOTH PARTNERS WITHDRAWN: nobody plays the hole for the side.
    { name: "both W, counting two: A has conceded, B wins before it holes out", count: 2, a: [ball([_], true), ball([_], true)], b: [ball([_]), ball([_])], want: ["B"] },
    { name: "both W, counting one: A has conceded", count: 1, a: [ball([_], true), ball([_], true)], b: [ball([6]), ball([_])], want: ["B"] },
    { name: "both W on both sides: halved", count: 2, a: [ball([_], true), ball([_], true)], b: [ball([_], true), ball([_], true)], want: ["H"] },
    // A WITHDRAWAL MID-ROUND, over four holes. A2 played 1 and 2, then left.
    //   2 of 2:  h1 A 4+4=8 v B 4+5=9: A.  h2 A 4+5=9 v 9: H.  h3, h4 A cannot return two: B.
    { name: "2 of 2, W after hole 2: holes 1-2 stand, then A has no score", count: 2, a: [ball([4, 4, 4, 4]), ball([4, 5, _, _], true)], b: [ball([4, 4, 4, 4]), ball([5, 5, 5, 5])], want: ["A", "H", "B", "B"] },
    //   1 of 2:  h1 A2's 3 v 4: A (it stands).  h2 4 v 4: H.  h3 A1 alone, 5 v 4: B.  h4 4 v 4: H.
    { name: "1 of 2, W after hole 2: A2's 3 won hole 1 and it stands; A1 plays on", count: 1, a: [ball([4, 4, 5, 4]), ball([3, 5, _, _], true)], b: [ball([4, 4, 4, 4]), ball([5, 5, 5, 5])], want: ["A", "H", "B", "H"] },
    // A SIDE OF THREE COUNTING TWO, one withdrawn: the two left must return two.
    { name: "3 counting 2, W: the two left 4+5=9 lose to 4+4=8", count: 2, a: [ball([4]), ball([5]), ball([_], true)], b: [ball([4]), ball([4]), ball([6])], want: ["B"] },
    { name: "3 counting 2, W: the two left 3+4=7 beat 4+4=8", count: 2, a: [ball([3]), ball([4]), ball([_], true)], b: [ball([4]), ball([4]), ball([6])], want: ["A"] },
    { name: "3 counting 2, W, and one left picks up: A has no score, B wins", count: 2, a: [ball([3]), ball([P]), ball([_], true)], b: [ball([4]), ball([4]), ball([6])], want: ["B"] },
    { name: "3 counting 2, W, one left not entered yet: open", count: 2, a: [ball([3]), ball([_]), ball([_], true)], b: [ball([4]), ball([4]), ball([6])], want: [null] },
    // CONTROL: the same blank from a partner STILL PLAYING is waited on — the flag, not the blank, decides.
    { name: "CONTROL 2 of 2, the partner is still playing: their blank leaves the hole open", count: 2, a: [ball([4]), ball([_])], b: [ball([4]), ball([5])], want: [null] },
  ];

  for (const c of CELLS) {
    it(c.name, () => {
      expect(play(c.a, c.b, c.count)).toEqual(c.want);
      // The same holes seen from the other side.
      expect(play(c.b, c.a, c.count), "mirrored").toEqual(mirror(c.want));
    });
  }

  it("the match ENDS: counting two, a partner withdrawn before a ball, B is ten up with eight to play", () => {
    const a = [ball(new Array(18).fill(4)), ball(new Array(18).fill(_), true)];
    const b = [ball(new Array(18).fill(4)), ball(new Array(18).fill(5))];
    const holes = play(a, b, 2);
    expect(holes).toEqual(new Array(18).fill("B"));
    const after = (n: number) => [...holes.slice(0, n), ...new Array(18 - n).fill(null)];
    expect(matchIsOver(after(10)), "ten up with eight to play is over").toBe(true);
    // CONTROL: nine up with nine to play is dormie, not over.
    expect(matchIsOver(after(9))).toBe(false);
  });

  it("a withdrawn LOW handicap still sets the strokes: they are settled when the match starts (Rule 3.2c; the Golf Pro, Q4)", () => {
    // Four-Ball, one counts, eighteen holes, played on the hole of stroke index 7 only.
    // A1 off 4 WITHDRAWN, blank; A2 off 14, 5.  B1 off 9, 5; B2 off 12, 6.
    // Off the low of 4 — the absent partner's figure is not disregarded:
    //   A2 receives 10, a stroke on S.I. 7: net 4.  B1 receives 5, none on 7: net 5.
    //   B2 receives 8, a stroke on 7: net 5.  A's 4 against B's 5: A.
    // Taken off the balls still playing (low 9) it would be A2 5, B1 5, B2 6: halved.
    const SI = Array.from({ length: 18 }, (_, i) => i + 1);
    const on7 = (gross: number | null, playingHandicap: number, left = false) => ({
      strokes: SI.map((si) => (si === 7 ? gross : null)),
      playingHandicap,
      pickedUp: SI.map(() => false),
      leftTheField: left,
    });
    const a = [on7(null, 4, true), on7(5, 14)];
    const b = [on7(5, 9), on7(6, 12)];
    expect(matchHolesOffTheLow(a, b, SI, 18, 1)[6]).toBe("A");
    expect(matchHolesOffTheLow(b, a, SI, 18, 1)[6], "mirrored").toBe("B");
  });

  it("a league week: the withdrawn partner's card is not waited on, the same as the stored match", () => {
    const round = { format: "Best Ball", handicapAllowance: 0, allowanceWeights: [] as number[], scoreInput: "", scoringBasis: "net" };
    const off = () => 0;
    const bCards = [{ playerId: "b1", strokes: "[4,4]", pickedUp: "[]" }, { playerId: "b2", strokes: "[5,5]", pickedUp: "[]" }];
    const bPartners = [{ playerId: "b1", exact: 0, withdrawn: false, parStrokes: 0 }, { playerId: "b2", exact: 0, withdrawn: false, parStrokes: 0 }];
    const aCards = [{ playerId: "a1", strokes: "[4,4]", pickedUp: "[]" }, { playerId: "a2", strokes: "[4,null]", pickedUp: "[]" }];
    const b = matchSideBalls(round, bCards, bPartners, off);
    // a2 played hole 1 and withdrew: hole 1 A 8 v 9, hole 2 A cannot return two.
    const gone = matchSideBalls(round, aCards, [{ playerId: "a1", exact: 0, withdrawn: false, parStrokes: 0 }, { playerId: "a2", exact: 0, withdrawn: true, parStrokes: 0 }], off);
    expect(matchHolesOffTheLow(gone, b, [1, 2], 2, 2)).toEqual(["A", "B"]);
    // CONTROL: a2 still playing, the blank is waited on.
    const playing = matchSideBalls(round, aCards, [{ playerId: "a1", exact: 0, withdrawn: false, parStrokes: 0 }, { playerId: "a2", exact: 0, withdrawn: false, parStrokes: 0 }], off);
    expect(matchHolesOffTheLow(playing, b, [1, 2], 2, 2)).toEqual(["A", null]);
    // A shared ball whose every partner has left concedes; one partner left plays on.
    const foursomes = { format: "Foursomes", handicapAllowance: 0, allowanceWeights: [] as number[], scoreInput: "", scoringBasis: "net" };
    const blankShared = [{ playerId: "", strokes: "[null]", pickedUp: "[]" }];
    const theirs = matchSideBalls(foursomes, [{ playerId: "", strokes: "[5]", pickedUp: "[]" }], [{ playerId: "c1", exact: 0, withdrawn: false, parStrokes: 0 }, { playerId: "c2", exact: 0, withdrawn: false, parStrokes: 0 }], off);
    const allGone = matchSideBalls(foursomes, blankShared, [{ playerId: "d1", exact: 0, withdrawn: true, parStrokes: 0 }, { playerId: "d2", exact: 0, withdrawn: true, parStrokes: 0 }], off);
    expect(matchHolesOffTheLow(allGone, theirs, [1], 1, 1)).toEqual(["B"]);
    const oneGone = matchSideBalls(foursomes, blankShared, [{ playerId: "d1", exact: 0, withdrawn: true, parStrokes: 0 }, { playerId: "d2", exact: 0, withdrawn: false, parStrokes: 0 }], off);
    expect(matchHolesOffTheLow(oneGone, theirs, [1], 1, 1)).toEqual([null]);
  });

  /**
   * A PARTNER LEAVES, OR IS PUT BACK, WITH THE CARDS ALREADY IN (2 Jan 2027). Her match is worked again at that press, so what the
   * press can move is held here: every pair of marks on one hole, a pair against a pair, counting one and counting two, scratch.
   * A2 is the one who leaves. By hand, from who plays the hole:
   *   - she returned something on it (a score or a pick-up): the hole is the same with her in the field and out of it;
   *   - both sides returned their count with her in the field: it is the same once she has gone, so a match that was over as she
   *     left loses nothing by being left alone;
   *   - her hole is blank, her partner cannot return the count without her (counting two, or he picked up), and the other side
   *     has returned theirs: open while her side could still return it, and the other side's once she has gone.
   * Put back, each is what it was with her in the field: the two are the same cards read with and without her.
   */
  it("a partner leaving moves no hole that was played, and loses the one only her blank held open", () => {
    const MARKS: Mark[] = [3, 4, 5, P, _];
    const holed = (marks: Mark[]): number[] => marks.filter((m): m is number => typeof m === "number").sort((x, y) => x - y);
    let heldOpen = 0;
    for (const count of [1, 2]) {
      const sum = (scores: number[]) => scores.slice(0, count).reduce((total, n) => total + n, 0);
      for (const a1 of MARKS) {
        for (const a2 of MARKS) {
          for (const b1 of MARKS) {
            for (const b2 of MARKS) {
              const cell = `${count} to count, A ${a1} ${a2}, B ${b1} ${b2}`;
              const b = [ball([b1]), ball([b2])];
              const [inField] = play([ball([a1]), ball([a2])], b, count);
              const [gone] = play([ball([a1]), ball([a2], true)], b, count);
              const as = holed([a1, a2]);
              const bs = holed([b1, b2]);
              if (a2 !== _) expect(gone, cell).toBe(inField);
              if (as.length >= count && bs.length >= count) {
                const want = sum(as) < sum(bs) ? "A" : sum(as) > sum(bs) ? "B" : "H";
                expect([inField, gone], cell).toEqual([want, want]);
              }
              if (a2 === _ && (count === 2 || a1 === P) && bs.length >= count) {
                // With her in the field her side could still return its count unless too many of its two balls picked up.
                const couldStill = (a1 === P ? 1 : 2) >= count;
                expect([inField, gone], cell).toEqual([couldStill ? null : "B", "B"]);
                if (couldStill) heldOpen += 1;
              }
            }
          }
        }
      }
    }
    expect(heldOpen, "CONTROL: her blank held a hole open in some of them").toBeGreaterThan(0);
  });
});

/**
 * A LEAGUE WEEK IS THE SAME MATCH AS THE STORED MATCH (FA1b, 2026-12-08).
 *
 * The league table built its sides with its own copy of the balls, and the
 * copy differed from the stored match's (`recomputeTeamMatch`) in two ways:
 * it dropped `pickedUp`, so a pick-up read as a blank, and it made a ball only
 * of a card that EXISTED, so a partner with no card yet left the side a ball
 * short — counting two, the side LOST the hole to a partner who simply had not
 * entered a score — and a withdrawn low handicap with no card dropped out of
 * the low the strokes come off. Both now build through `matchSideBalls`.
 *
 * WORKED FROM THE RULES, by hand, by asking who plays the hole, not by the
 * function's arithmetic:
 *   - Rule 23.2a: a side's score is its partners' best N (the committee's
 *     count); a side that cannot return N because its balls picked up has no
 *     score and loses the hole to a side that has one; every ball picked up is
 *     the side conceding (3.2b(1)), even before the other side holes out;
 *   - a BLANK, or a partner whose card is not started, is a score not entered
 *     yet: the hole stays open while it could still change the result;
 *   - Rule 23.4: a partner who has left the field and returned nothing on the
 *     hole is not playing it; the count is NOT lowered for them;
 *   - Rule 3.2c, and the Golf Pro's ruling of 8 Dec (Q4): strokes are settled
 *     when the match starts, off the low of ALL drawn, an absent partner too.
 * And each cell's "stored match" is the balls `recomputeTeamMatch` is meant to
 * hand the decider, written out by hand — every drawn partner one ball, their
 * card or none, their pick-ups, whether they left — so the league's answer is
 * held to the stored match's by a second route, not by sharing its code.
 * `P` = picked up, `_` = blank, `null` card = no card filed at all.
 */
describe("a league week scores its pairing as the stored match does", () => {
  type Mark = number | "P" | "_";
  const P = "P" as const;
  const _ = "_" as const;
  type Partner = { id: string; card: Mark[] | null; off?: number; left?: boolean };
  type Want = ("A" | "B" | "H" | null)[];
  const pp = (id: string, card: Mark[] | null, off = 0, left = false): Partner => ({ id, card, off, left });
  const W = (id: string, card: Mark[] | null = null, off = 0) => pp(id, card, off, true);

  const round = (format: string, scoringBasis = "net", scoreInput = "") => ({
    format,
    handicapAllowance: 100,
    allowanceWeights: [] as number[],
    scoreInput,
    scoringBasis,
  });
  const BEST_BALL = round("Best Ball");
  const FOUR_BALL = round("Four-Ball");
  const FOURSOMES = round("Foursomes");
  const SIDE_CARD = round("Four-Ball", "gross", "side-only");

  const gross = (marks: Mark[]) => marks.map((m) => (typeof m === "number" ? m : null));
  const picks = (marks: Mark[]) => marks.map((m) => m === P);

  /** THE LEAGUE: the cards as `TeamScorecard` files them, through `leagueMeetings`'s builder. */
  const leagueSide = (r: typeof BEST_BALL, side: Partner[], shared: Mark[] | null = null) => {
    const filed = shared
      ? [{ playerId: "", strokes: JSON.stringify(gross(shared)), pickedUp: JSON.stringify(picks(shared)) }]
      : side.flatMap((p) => (p.card ? [{ playerId: p.id, strokes: JSON.stringify(gross(p.card)), pickedUp: JSON.stringify(picks(p.card)) }] : []));
    const off = new Map(side.map((p) => [p.id, p.off ?? 0]));
    return matchSideBalls(
      r,
      filed,
      side.map((p) => ({ playerId: p.id, exact: p.off ?? 0, withdrawn: p.left ?? false, parStrokes: 0 })),
      (id) => off.get(id) ?? 0,
    );
  };

  /** THE STORED MATCH, by hand: every drawn partner one ball (or the side's one card). */
  const storedSide = (side: Partner[], shared: Mark[] | null = null) =>
    shared
      ? [{ strokes: gross(shared), playingHandicap: 0, pickedUp: picks(shared), leftTheField: side.every((p) => p.left) }]
      : side.map((p) => ({
          strokes: p.card ? gross(p.card) : [],
          playingHandicap: p.off ?? 0,
          pickedUp: p.card ? picks(p.card) : [],
          leftTheField: p.left ?? false,
        }));

  const mirror = (holes: Want) => holes.map((h) => (h === "A" ? "B" : h === "B" ? "A" : h));

  const CELLS: {
    name: string;
    round: typeof BEST_BALL;
    count: number;
    a: Partner[];
    b: Partner[];
    shared?: { a: Mark[]; b: Mark[] };
    si?: number[];
    want: Want;
  }[] = [
    // A PICK-UP is out of the hole, never a blank.
    { name: "2 count: a partner picked up leaves A no score; B's 4+5 wins", round: BEST_BALL, count: 2, a: [pp("a1", [4]), pp("a2", [P])], b: [pp("b1", [4]), pp("b2", [5])], want: ["B"] },
    { name: "1 count: both of A picked up concedes before B holes out", round: FOUR_BALL, count: 1, a: [pp("a1", [P]), pp("a2", [P])], b: [pp("b1", [_]), pp("b2", [_])], want: ["B"] },
    { name: "1 count: a 4 and a pick-up is A's 4, halving B's best 4 (control)", round: FOUR_BALL, count: 1, a: [pp("a1", [4]), pp("a2", [P])], b: [pp("b1", [4]), pp("b2", [5])], want: ["H"] },
    { name: "Foursomes: the side's one ball picked up concedes to a 5", round: FOURSOMES, count: 1, a: [pp("a1", null), pp("a2", null)], b: [pp("b1", null), pp("b2", null)], shared: { a: [P], b: [5] }, want: ["B"] },
    { name: "one card for the side (gross): picked up concedes to a 5", round: SIDE_CARD, count: 1, a: [pp("a1", null), pp("a2", null)], b: [pp("b1", null), pp("b2", null)], shared: { a: [P], b: [5] }, want: ["B"] },
    // A BLANK, or no card yet, is a score not entered: open, never lost.
    { name: "2 count: a partner's blank leaves the hole open", round: BEST_BALL, count: 2, a: [pp("a1", [4]), pp("a2", [_])], b: [pp("b1", [4]), pp("b2", [5])], want: [null] },
    { name: "2 count: a partner with NO card yet leaves the hole open, never a loss", round: BEST_BALL, count: 2, a: [pp("a1", [4]), pp("a2", null)], b: [pp("b1", [4]), pp("b2", [5])], want: [null] },
    { name: "2 count: neither side's second partner started: open", round: BEST_BALL, count: 2, a: [pp("a1", [3]), pp("a2", null)], b: [pp("b1", [4]), pp("b2", null)], want: [null] },
    // A WITHDRAWN PARTNER (Rule 23.4): not waited on, and the count is not lowered.
    { name: "2 count: withdrawn with no card, A cannot return two and loses to 4+5", round: BEST_BALL, count: 2, a: [pp("a1", [3]), W("a2")], b: [pp("b1", [4]), pp("b2", [5])], want: ["B"] },
    { name: "1 count: withdrawn with no card, A's lone 4 halves B's 4", round: FOUR_BALL, count: 1, a: [pp("a1", [4]), W("a2")], b: [pp("b1", [4]), pp("b2", [5])], want: ["H"] },
    { name: "1 count: withdrawn with no card and the lone partner picks up: A conceded", round: FOUR_BALL, count: 1, a: [pp("a1", [P]), W("a2")], b: [pp("b1", [_]), pp("b2", [_])], want: ["B"] },
    {
      // Golf Pro, 8 Dec, Q4. Four-Ball, one counts, played on S.I. 7 only.
      // A1 off 4 WITHDRAWN, no card; A2 off 14, 5.  B1 off 9, 5; B2 off 12, 6.
      // Off the low of 4: A2 receives 10 (a stroke on 7: net 4); B1 receives 5
      // (none on 7: net 5); B2 receives 8 (a stroke on 7: net 5). A's 4 v 5: A.
      // Off the balls still playing (low 9) it would be 5, 5, 6: halved.
      name: "1 count: a withdrawn LOW handicap with no card still sets the strokes: A wins S.I. 7",
      round: FOUR_BALL,
      count: 1,
      a: [W("a1", null, 4), pp("a2", Array.from({ length: 18 }, (_x, i) => (i === 6 ? 5 : _)), 14)],
      b: [pp("b1", Array.from({ length: 18 }, (_x, i) => (i === 6 ? 5 : _)), 9), pp("b2", Array.from({ length: 18 }, (_x, i) => (i === 6 ? 6 : _)), 12)],
      si: Array.from({ length: 18 }, (_x, i) => i + 1),
      want: Array.from({ length: 18 }, (_x, i) => (i === 6 ? "A" : null)),
    },
    {
      // Eighteen holes, two count. A2 PICKED UP on 1 and BLANK on 2, else 4s; A1 4s; B1 4s, B2 5s.
      //   1: A cannot return two: B.   2: A2 not entered: open.   3-18: 4+4 = 8 v 9: A.
      name: "18 holes, 2 count: [B, open, A x16] — the stored match's own fixture (FA1)",
      round: BEST_BALL,
      count: 2,
      a: [pp("a1", new Array(18).fill(4)), pp("a2", [P, _, ...new Array(16).fill(4)])],
      b: [pp("b1", new Array(18).fill(4)), pp("b2", new Array(18).fill(5))],
      si: Array.from({ length: 18 }, (_x, i) => i + 1),
      want: ["B", null, ...new Array(16).fill("A")],
    },
  ];

  for (const c of CELLS) {
    it(c.name, () => {
      const si = c.si ?? [1];
      const holes = si.length;
      const leagueA = leagueSide(c.round, c.a, c.shared?.a ?? null);
      const leagueB = leagueSide(c.round, c.b, c.shared?.b ?? null);
      const league = matchHolesOffTheLow(leagueA, leagueB, si, holes, c.count);
      expect(league, "the league, against the Rule").toEqual(c.want);
      expect(matchHolesOffTheLow(leagueB, leagueA, si, holes, c.count), "mirrored").toEqual(mirror(c.want));
      // The same cards as a tournament match: the stored match's balls, by hand.
      const stored = matchHolesOffTheLow(storedSide(c.a, c.shared?.a ?? null), storedSide(c.b, c.shared?.b ?? null), si, holes, c.count);
      expect(league, "the league and the stored match differ on the same cards").toEqual(stored);
    });
  }

  it("both readers build a side through matchSideBalls, and neither builds a ball of its own", () => {
    // A ball is built where `playingHandicap:` is written; only match-side-balls.ts may.
    const buildsOwnBalls = (src: string) => /playingHandicap\s*:/.test(src);
    for (const file of ["src/lib/services/league.ts", "src/lib/services/match-from-cards.ts"]) {
      const src = readSource(file);
      expect(src, `${file} does not ask matchSideBalls`).toMatch(/\bmatchSideBalls\(/);
      expect(buildsOwnBalls(src), `${file} builds its own MatchBall`).toBe(false);
    }
    expect(buildsOwnBalls(readSource("src/lib/services/match-side-balls.ts")), "the one builder").toBe(true);
    // CONTROL: the league's copy before FA1b is refused.
    const before = "return cards.map((c) => ({ strokes: parse(c.strokes), playingHandicap: playsOff(c.playerId), leftTheField: left.has(c.playerId) }));";
    expect(buildsOwnBalls(before)).toBe(true);
  });
});

/**
 * A SIDE'S TO-PAR, AT EVERY STAGE OF A HOLE BEING PLAYED.
 *
 * The block above sweeps what a side plays OFF. This sweeps what its card then
 * SAYS, and the axis is the one nothing had ever varied: how many partners
 * have actually holed out, against how many the format counts.
 *
 * `aggregateTeamCard` added `candidates.slice(0, countBest)` to the gross, so
 * however many were in, and charged `par * countBest` regardless. Where the
 * two differ the side is credited a whole par per missing score: a
 * best-two-of-four with one partner's par in read FOUR UNDER on a hole
 * somebody had parred, and that number reaches `/leaderboard`, `/reports` and
 * the public board through `teamStandings`.
 *
 * It survived because `team.test.ts`'s own best-two cell has all four partners
 * holing out, which is the one column of this table where gross and par cover
 * the same number of scores and agree whatever the code does. Every other
 * column is a state a real side is in while the round is being played, and a
 * pick-up leaves one there for good.
 *
 * ASSERTED AGAINST THE RULE, not against a second copy of the arithmetic:
 * to-par is gross minus par over the scores that COUNTED. Since ruling 3 (12
 * Dec 2026) a hole counts only when as many balls are in as the round counts
 * (Rule 23.2b with the Committee's count): short of it the hole is begun and
 * adds nothing. An event completed before that counted whatever was in, charged
 * par for the same scores, and reads so still (`ballsAHoleNeeds`).
 */
describe("a side's to-par counts the scores it actually has", () => {
  const PAR = 4;
  const HOLES = 9;
  const pars = new Array(HOLES).fill(PAR);
  const si = Array.from({ length: HOLES }, (_, i) => i + 1);

  // Scratch, so the allowance cannot move a number this block is not about —
  // `sideHandicap` above is where the allowance is swept.
  const member = (id: string, first: number | null) => ({
    playerId: id,
    courseHandicap: 0,
    strokes: Array.from({ length: HOLES }, (_, i) => (i === 0 ? first : null)),
  });

  for (let countBest = 1; countBest <= 4; countBest += 1) {
    for (let holedOut = 1; holedOut <= 4; holedOut += 1) {
      it(`best ${countBest} of 4, ${holedOut} partner(s) in`, () => {
        const team = ["a", "b", "c", "d"].map((id, i) =>
          // Everybody who is in made par, so a miscount shows up as a whole
          // par of credit rather than as a plausible-looking small number.
          member(id, i < holedOut ? PAR : null),
        );
        const card = aggregateTeamCard(team, pars, si, 100, countBest);

        const counted = holedOut >= countBest ? countBest : 0;
        expect(card.grossTotal, "gross is not the scores that counted").toBe(PAR * counted);
        expect(card.counted, "holes in the total").toBe(counted === 0 ? 0 : 1);
        const published = aggregateTeamCard(team, pars, si, 100, countBest, "net", 1);
        expect([published.grossTotal, published.toPar], "completed before the line").toEqual([PAR * Math.min(holedOut, countBest), 0]);
        expect(
          card.toPar,
          `${counted} par(s) returned should be level, not ${card.toPar}`,
        ).toBe(0);
        expect(card.played, "the hole was played").toBe(1);
      });
    }
  }

  it("a side that is genuinely OVER par still reads over", () => {
    /**
     * THE CELL THAT MAKES THE REST MEAN SOMETHING.
     *
     * Every assertion above is satisfied by a `toPar` hardcoded to zero, and
     * the fix it guards is a change to how par is counted — so a sweep of
     * level-par fixtures alone could not tell the right rule from no rule at
     * all. A bogey and a par in, counting the best two: two scores, two pars
     * charged, one over.
     */
    const team = ["a", "b", "c", "d"].map((id, i) => member(id, i === 0 ? PAR + 1 : i === 1 ? PAR : null));
    const card = aggregateTeamCard(team, pars, si, 100, 2);
    expect(card.toPar).toBe(1);
  });
});

/**
 * A KNOCKOUT IN SEVERAL FLIGHTS, at every field size, in every shape offered
 * and by both criteria that need nothing but the field (2026-10-12).
 *
 * The arithmetic of dividing has its own file. This cell is the COMBINATION:
 * a division handed to the bracket builder, played to the end in every flight,
 * and read back as a finishing order — three modules that are each right on
 * their own. What must hold whatever the size and shape (Rule 3.2: a match is
 * won on the course; Committee Procedures 5F(1): the general numerical draw):
 *
 *  - every shape holds the whole field, in flights of two or more;
 *  - a flight of k players takes exactly k − 1 results, so the whole knockout
 *    takes n − (number of flights), and never crowns anybody before that;
 *  - no two flights file a tie under the same key;
 *  - once every flight is played, everybody is placed exactly once, the places
 *    are whole numbers from 1, and nobody in a lower flight is placed above
 *    anybody in a higher one.
 *
 * The sizes add the ones this feature lives at — one more than a flight, and
 * a hundred — to the sweep's own.
 */
describe("a knockout in flights, at every field size and every shape", () => {
  for (const n of [...FIELD_SIZES, 9, 17, 18, 33, 100]) {
    it(`divides, plays and places a field of ${n} in every shape it is offered`, () => {
      const players = field(n);
      const entrants = players.map((p) => ({ id: p.id, name: p.name, handicapIndex: p.handicap }));
      const byId = new Map(players.map((p) => [p.id, p]));
      const shapes = proposeShapes(n);
      if (n < 2) {
        expect(shapes, "one player is not a knockout").toEqual([]);
        expect(planFlights(entrants, "handicap", [n]).ok).toBe(false);
        return;
      }
      expect(shapes.length).toBeGreaterThan(0);
      expect(shapes.filter((s) => s.recommended).length, "exactly one shape is suggested").toBe(1);

      for (const shape of shapes) {
        expect(shape.counts.reduce((a, b) => a + b, 0), `${shape.label} does not hold the field`).toBe(n);
        expect(Math.min(...shape.counts), `${shape.label} has a flight of one`).toBeGreaterThanOrEqual(2);
        for (const criterion of ["handicap", "random"] as const) {
          const made = planFlights(entrants, criterion, shape.counts, `seed-${n}`);
          if (!made.ok) throw new Error(`${shape.label} by ${criterion}: ${made.error}`);
          const flights = made.plan.brackets.map((b) => b.playerIds.map((id, i) => ({ ...byId.get(id)!, seed: i + 1 })));
          const winners: Record<string, string> = {};
          const views = () => flights.map((f, i) => buildBracket(flightKind(i), f, winners));
          const where = `${n} players, ${shape.label}, by ${criterion}`;

          const keys = views().flatMap((v) => v.rounds.flatMap((r) => r.matches.map((m) => m.key)));
          expect(new Set(keys).size, `${where}: two flights share a key`).toBe(keys.length);

          let results = 0;
          for (let guard = 0; guard < 12; guard += 1) {
            const open = views().flatMap((v) => v.rounds.flatMap((r) => r.matches)).filter((m) => !m.winnerId && m.a.playerId && m.b.playerId);
            if (open.length === 0) break;
            // Until the last tie is in, at least one flight has no champion.
            expect(views().some((v) => v.champion === null), `${where}: every flight crowned with ties unplayed`).toBe(true);
            for (const m of open) {
              // The LOWER seed wins every tie: a finishing order that simply read the seeding back would be wrong.
              winners[m.key] = (m.a.seed ?? 0) > (m.b.seed ?? 0) ? m.a.playerId! : m.b.playerId!;
              results += 1;
            }
          }
          expect(results, `${where}: results it took`).toBe(n - flights.length);

          const done = views();
          for (const [i, v] of done.entries()) {
            expect(v.champion, `${where}: flight ${i + 1} has no champion`).not.toBeNull();
            expect(flights[i].some((p) => p.id === v.champion!.playerId), `${where}: flight ${i + 1} was won by somebody not in it`).toBe(true);
          }
          const order = bracketFinishOrderAll(done);
          expect(order.length, `${where}: placed`).toBe(n);
          expect(new Set(order.map((p) => p.playerId)).size, `${where}: somebody placed twice`).toBe(n);
          for (const p of order) expect(Number.isInteger(p.rank) && p.rank >= 1 && p.rank <= n, `${where}: ${p.name} is placed ${p.rank}`).toBe(true);
          expect(Math.min(...order.map((p) => p.rank))).toBe(1);
          const flightOf = new Map(flights.flatMap((f, i) => f.map((p) => [p.id, i] as const)));
          let above = 0;
          for (const [i, f] of flights.entries()) {
            const ranks = order.filter((p) => flightOf.get(p.playerId) === i).map((p) => p.rank);
            expect(Math.min(...ranks), `${where}: flight ${i + 1} starts at`).toBe(above + 1);
            expect(Math.max(...ranks), `${where}: flight ${i + 1} runs into the one below`).toBeLessThanOrEqual(above + f.length);
            above += f.length;
          }
        }
      }
    });
  }
});

/**
 * A KNOCKOUT'S PLAY IS OVER WHEN EVERY DRAW'S FINAL IS DECIDED — in every mode,
 * at every field size, with THREE draws where the mode has flights (CLAUDE.md:
 * "flights are separate knockouts; test with THREE").
 *
 * The state machine's knockout row (proposal 3 Nov, panel changes 2–3): play
 * over is every draw in `bracketDraws()` decided, plus the play-off for third
 * when it is on — never `playOverOf`, which a Bracket Stage cannot satisfy.
 *
 * THE EXPECTATION IS WORKED BY A ROUTE THE CODE DOES NOT TAKE. The code asks
 * the bracket for its champion. The Rules route counts ties: in a
 * single-elimination draw every tie (Rule 3.2) puts exactly one player out and
 * a bye puts out nobody, so a draw of n entrants has its Final decided exactly
 * when n − 1 ties have a winner. Each cell plays a draw out tie by tie, the
 * higher seed winning, and checks both.
 */
describe("a knockout is over when every draw's Final is decided, in every mode", () => {
  const winnersIn = (kind: string, winners: Record<string, string>) => Object.keys(winners).filter((k) => k.startsWith(`${kind}-`)).length;

  /** Decide ties in order, top seed through, leaving `stopShort` ties undecided. */
  const playOut = (kind: Parameters<typeof buildBracket>[0], players: DrawSeat[], winners: Record<string, string>, stopShort = 0) => {
    const total = Math.max(0, players.length - 1);
    for (let guard = 0; guard < 200 && winnersIn(kind, winners) < total - stopShort; guard++) {
      const view = buildBracket(kind, players, winners);
      const tie = view.rounds.flatMap((r) => r.matches).find((m) => m.a.playerId && m.b.playerId && !m.winnerId);
      if (!tie) break;
      winners[tie.key] = tie.a.playerId!;
    }
    return buildBracket(kind, players, winners);
  };

  type Mode = "single" | "split" | "plate" | "flights";
  /** The draws a mode makes of `n` players, each played out (or one tie short where `short(i)`). */
  const drawsFor = (mode: Mode, n: number, short: (i: number) => boolean) => {
    const players = field(n);
    const winners: Record<string, string> = {};
    const left = (i: number) => (short(i) ? 1 : 0);
    if (mode === "single") return [{ label: "", players, view: playOut("winners", players, winners, left(0)), results: winners }];
    if (mode === "split") {
      const d = drawBrackets(players, "split");
      return [
        { label: d.mainLabel, players: d.main, view: playOut("winners", d.main, winners, left(0)), results: winners },
        { label: d.secondLabel, players: d.second, view: playOut("consolation", d.second, winners, left(1)), results: winners },
      ];
    }
    if (mode === "plate") {
      const main = playOut("winners", players, winners, left(0));
      const losers = plateField(main, new Map(players.map((p) => [p.id, p]))).flatMap((s) => ("waitingOn" in s ? [] : [s]));
      return [
        { label: "Main draw", players, view: main, results: winners },
        { label: "Plate", players: losers, view: playOut("consolation", losers, winners, left(1)), results: winners },
      ];
    }
    // Three flights, top-down, each its own knockout.
    const size = Math.ceil(n / 3);
    return [0, 1, 2].map((i) => {
      const own = players.slice(i * size, (i + 1) * size);
      return { label: `Flight ${i + 1}`, players: own, view: playOut(flightKind(i), own, winners, left(i)), results: winners };
    });
  };

  const statusOf = (mode: Mode, draws: ReturnType<typeof drawsFor>, thirdPlace = { on: false, decided: false }) =>
    tournamentStatus({
      ...launchedFacts(STATUS_FAMILIES[mode === "flights" ? "flightedKnockout" : "knockout"]()),
      bracketMode: mode,
      knockout: { draws: draws.map((d) => drawFacts({ label: d.label, view: d.view })), thirdPlace },
    });

  // Recorded results only: a bye advances a player with no tie played.
  const decidedTies = (d: { view: BracketView; results: Record<string, string> }) => winnersIn(d.view.kind, d.results);

  for (const mode of ["single", "split", "plate", "flights"] as Mode[]) {
    for (const n of FIELD_SIZES) {
      it(`${mode}, ${n} players: a Final is decided exactly when n − 1 ties are, and play is over only then`, () => {
        const all = drawsFor(mode, n, () => false);
        for (const d of all) {
          const where = `${mode} ${n} ${d.label || "draw"}`;
          // The Rules route: a draw of e entrants is decided after e − 1 ties.
          expect(decidedTies(d), where).toBe(Math.max(0, d.players.length - 1));
          const own = drawFacts({ label: d.label, view: d.view });
          expect(own.entrants, where).toBe(d.players.length);
          if (d.players.length >= 2) expect(own.finalDecided, `${where}: every tie played and no champion`).toBe(true);
        }
        const real = all.filter((d) => d.players.length >= 2).length;
        expect(statusOf(mode, all).step, `${mode} ${n}: ${real} draws with a tie in them, all decided`).toBe(real > 0 ? "play-over" : "live");

        // One tie short in the LAST draw with a tie in it — the others decided — is not over.
        const lastReal = all.map((d, i) => (d.players.length >= 2 ? i : -1)).filter((i) => i >= 0).pop();
        if (lastReal !== undefined) {
          const short = drawsFor(mode, n, (i) => i === lastReal);
          expect(decidedTies(short[lastReal]), `${mode} ${n}`).toBe(short[lastReal].players.length - 2);
          expect(drawFacts({ label: "", view: short[lastReal].view }).finalDecided, `${mode} ${n}`).toBe(false);
          expect(statusOf(mode, short).step, `${mode} ${n}: draw ${lastReal + 1} one tie short`).toBe("live");
        }
      });
    }

    // Several flights play off for nothing: each flight's beaten two share third, so a switch left on from before the
    // division waits for a match nobody can make (T6, 11 Dec 2026). Every other mode waits for the play-off.
    it(`${mode}: with a play-off for third switched on, play is over ${mode === "flights" ? "without one" : "only once it is decided too"} (F3)`, () => {
      const all = drawsFor(mode, 8, () => false);
      const on = playsOffForThird(true, mode === "flights");
      expect(statusOf(mode, all, { on, decided: false }).step).toBe(mode === "flights" ? "play-over" : "live");
      expect(statusOf(mode, all, { on, decided: true }).step).toBe("play-over");
    });
  }

  it("CONTROL: the flights mode makes three draws, each its own bracket with players in it", () => {
    const three = drawsFor("flights", 28, () => false);
    expect(three.map((d) => d.players.length)).toEqual([10, 10, 8]);
    expect(new Set(three.map((d) => d.view.kind)).size).toBe(3);
  });
});

/**
 * WHAT A TEAM BOARD PRINTS FOR HANDICAP, ON EVERY TEAM FORMAT, SIDE SIZE AND KIND
 * OF ROUND (backlog J21, J23).
 *
 * Invariants, not features:
 *   - where every player plays their own ball the column holds one figure PER
 *     PLAYER and never the side's combined figure (nobody plays off it);
 *   - where the side shares a ball it holds the side's figure and no other;
 *   - the rules sheet states an allowance, and it is the resolver's
 *     (`recommendedAllowance`) unless the format is scored by a split.
 */
describe("what a team board and the rules sheet say about handicap, on every team format", () => {
  const TEAM_FORMATS = GOLF_FORMATS.filter((f) => f.sideSize > 1);
  const HANDICAPS = [4, 11, 19, 28];
  // Distinct from every player's own figure, so a board that printed the side's by mistake is seen.
  const SIDE = 777;

  it("has team formats to sweep", () => {
    expect(TEAM_FORMATS.length, "no team formats found").toBeGreaterThan(4);
  });

  const textOf = (s: string): string => {
    let out = "";
    let inTag = false;
    for (const ch of s) {
      if (ch === "<") inTag = true;
      else if (ch === ">") inTag = false;
      else if (!inTag) out += ch;
    }
    return out;
  };

  // Pinned to the RULES, not to the resolver the sweep below reads.
  // Rules of Handicapping, Appendix C: four-ball stroke play 85%, four-ball match play 90%.
  const stated = (format: string, type: string) =>
    tournamentTerms({
      format, type, holes: 18, scoringBasis: "net", handicapAllowance: 0, countBest: 0,
      tiebreakers: [], cutAfter: null, carryAfter: null, nine: "full", matchTie: [], cupHolder: "", netCountback: "fractions", countbackRounds: "one round",
    }).find((t) => t.label === "Handicap allowance")?.value;
  it("Appendix C: a four-ball stroke round states 85%", () => {
    expect(stated("Four-Ball", "Stroke Play Round")).toContain("85%");
  });
  it("Appendix C: a four-ball match round states 90%", () => {
    expect(stated("Four-Ball", "Round Robin")).toContain("90%");
  });

  for (const format of TEAM_FORMATS) {
    const { min, max } = sideSizeRange(format.name);
    for (let size = min; size <= max; size += 1) {
      for (const type of STAGE_TYPES) {
        it(`${format.name}, side of ${size}, ${type}`, () => {
          const ownBall = format.ball !== "single";
          const members = HANDICAPS.slice(0, size);
          const row = {
            teamId: "t1",
            name: "zz-side",
            members: members.map((_, i) => `zz-p${i}`),
            memberIds: members.map((_, i) => `p${i}`),
            memberPlaying: members.map((h) => (ownBall ? h : null)),
            playingHandicap: SIDE,
            gross: 70,
            net: 60,
            points: 0,
            played: 18,
            toPar: -2,
            place: 1,
          };
          if (isHeadToHead(type)) {
            // A round of MATCHES is not ranked on the team stroke table at all:
            // every board asks `boardKindForRound` and draws the matches
            // (`TeamMatchLeaderboard`), which has no handicap column. The
            // handicap-column invariant below belongs to the stroke board only.
            expect(boardKindForRound(format.name, type), "a head-to-head team round has the matches' board").toBe("team-match");
          } else {
            expect(boardKindForRound(format.name, type), "a stroke team round has the team stroke board").toBe("team");
            const html = renderToStaticMarkup(createElement(TeamStandingsTable, { basis: "net", rows: [row] }));
            const cell = [...html.match(/<tbody>.*?<\/tr>/s)![0].matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map((m) => textOf(m[1]))[2];
            if (ownBall) {
              expect(cell, "a two-ball board must list each player's own figure").toBe(members.join(" · "));
              expect(html).not.toContain(`>${SIDE}<`);
            } else {
              expect(cell, "a shared-ball board prints the side's figure").toBe(String(SIDE));
            }
          }

          const words = tournamentTerms({
            format: format.name,
            type,
            holes: 18,
            scoringBasis: "net",
            handicapAllowance: 0,
            countBest: 0,
            tiebreakers: [],
            cutAfter: null,
            carryAfter: null, nine: "full", matchTie: [], cupHolder: "", netCountback: "fractions", countbackRounds: "one round",
          }).find((t) => t.label === "Handicap allowance")?.value;
          expect(words, "the rules sheet states no allowance").toBeTruthy();
          if (!format.weightsBySideSize) expect(words).toContain(`${recommendedAllowance(format.name, type)}%`);
        });
      }
    }
  }
});

/**
 * AN UPSTREAM EDIT TO THE FIELD, EVERY FAMILY × EVERY STEP (J12, state machine
 * PR 7a; the proposal's test plan, "an upstream edit, every scope × every
 * step", for the field and flights rows).
 *
 * The expectation is worked HERE from the panel's table and its Q3, never read
 * off the function:
 *
 *   - before the draw anything goes (nothing is locked yet);
 *   - stroke play and Stableford take a late entrant after the draw with a
 *     WARNING — the unplaced flag where flights exist (J04) — and with a flight
 *     chosen, plainly; once Round 1 has a card in (no published sheet here),
 *     the competition has begun and a new name would have no score for it, so
 *     REFUSE;
 *   - a round robin in flights REFUSES a late entrant with no flight (no
 *     flight, no fixtures) and takes one with a flight as a RE-DRAW (their
 *     matches drawn against it); refused once begun;
 *   - a knockout REFUSES after its draw — launched, or a result recorded
 *     before launch (D2) — and the way out is a reserve; the reserve itself is
 *     never refused before the results are final;
 *   - a match or a cup: the draw is the field, REFUSE after launch;
 *   - a league or a casual round changes week to week: open;
 *   - completed: REFUSE, every family (Rule 20.2e, results final).
 *
 * Field sizes start at ONE (a knockout of one, a medal of one); a flighted
 * knockout has THREE flights (CLAUDE.md, knockouts). Invariants in every cell:
 * the step the facts stand in is the step meant; every refusal has words and a
 * screen; a refusal naming a correction is opened by it; a withdrawal is open
 * until completed; the scope returned is the change's part.
 */
describe("an upstream edit to the field, every family × every step (J12)", () => {
  type Want = "open" | "warn" | "redraw" | "refuse";
  const STEPS: FieldStep[] = ["before-draw", "after-draw", "after-scores", "completed"];
  const FAMILIES = Object.keys(STATUS_FAMILIES) as Family[];
  /** No published sheet: Round 1's first card closes a round robin's late entries (PR A); a medal's wait for a closed round (B152-b). */
  const CLOCK = { lastTee: null, now: { day: "2026-11-29", minutes: 8 * 60 } };
  const FLIGHTED: Family[] = ["stroke", "stableford", "roundRobinFlights"];

  /** A family at a step, n entered, with `flights` flights where the family has them — three draws for a flighted knockout. */
  function factsAt(family: Family, step: FieldStep, n: number, flights: number): TournamentFacts {
    const base = STATUS_FAMILIES[family]();
    const f: TournamentFacts = {
      ...base,
      confirmed: n,
      groups: FLIGHTED.includes(family) ? flights : base.groups,
      knockout:
        family === "flightedKnockout"
          ? {
              // Three flights, the field dealt between them as the division would (n = 1 leaves two empty).
              draws: ["Flight A", "Flight B", "Flight C"].map((label, i) => ({ label, entrants: Math.floor((n + 2 - i) / 3), finalDecided: false })),
              thirdPlace: { on: false, decided: false },
            }
          : base.knockout,
    };
    // Stroke play and Stableford leave the day-of window only when a round is CLOSED (B152-b, Golf Pro Q2): the first card closes nothing there.
    const prize = family === "stroke" || family === "stableford";
    const played = (x: TournamentFacts): TournamentFacts => ({ ...x, rounds: x.rounds.map((r, i) => (i === 0 ? { ...r, hasResult: true, closed: prize ? true : r.closed } : r)) });
    switch (step) {
      case "before-draw":
        // A casual round is created live, and never locked (8.2); everything else is still being set up.
        return family === "casual" ? f : { ...f, status: "draft" };
      case "after-draw":
        return launchedFacts(f);
      case "after-scores":
        return played(launchedFacts(f));
      case "completed":
        return { ...played(f), status: "completed" };
    }
  }

  /** "add" — a late entrant with no flight. */
  function wantAdd(family: Family, step: FieldStep, flights: number): Want {
    if (step === "completed") return "refuse";
    if (step === "before-draw") return "open";
    if (family === "league" || family === "casual") return "open";
    if (family === "stroke" || family === "stableford") return step === "after-draw" ? (flights > 0 ? "warn" : "open") : "refuse";
    // A round robin needs a flight; a knockout's draw, a match's draw and a cup's sides are the field.
    return "refuse";
  }

  /** "add-to-flight" — a late entrant with a flight, where the family has flights to give. */
  function wantAddWithFlight(family: "stroke" | "stableford" | "roundRobinFlights", step: FieldStep): Want {
    if (step === "completed" || step === "after-scores") return "refuse";
    if (step === "before-draw") return "open";
    return family === "roundRobinFlights" ? "redraw" : "open";
  }

  const kind = (v: FieldVerdict): Want => (!v.ok ? "refuse" : v.warn === "unplaced" ? "warn" : v.warn === "matches-drawn" ? "redraw" : "open");

  const invariants = (facts: ReturnType<typeof fieldFactsOf>, change: FieldChange, v: FieldVerdict, at: string) => {
    expect(v.scope, `${at}: the scope is the change's part`).toBe(partOf(change, facts.family));
    if (v.ok) return;
    expect(v.says.trim().length, `${at}: a refusal in words`).toBeGreaterThan(10);
    expect(v.wayOut.href, `${at}: a way out to a screen`).toMatch(/^\//);
    const named = /to the field|open the field/.test(v.says) ? "field" : /to the flights|open the flights/.test(v.says) ? "flights" : null;
    if (named && fieldStepOf(facts) !== "completed") {
      const opened = { ...facts, correction: { scope: named as "field" | "flights" } };
      expect(fieldChangeAllowed(opened, change).ok, `${at}: the correction its refusal names opens it`).toBe(true);
    }
  };

  /**
   * A CASUAL ROUND HAS NO LATER STEP (proposal 8.2, "Casual: locks none"; state machine PR 9b).
   * Launched and played, its field reads as before any draw, and a late entrant is taken. Until 9b
   * this held only for a row carrying the retired blanket flag; a casual row without it was locked.
   */
  it("casual · launched and played · its field never passes the draw", () => {
    for (const n of [1, 2, 8]) {
      for (const facts of [factsAt("casual", "after-draw", n, 0), factsAt("casual", "after-scores", n, 0)]) {
        const field = fieldFactsOf(facts, CLOCK);
        expect(fieldStepOf(field), `${n} entered`).toBe("before-draw");
        expect(kind(fieldChangeAllowed(field, "add")), `${n} entered`).toBe("open");
      }
    }
  });

  for (const family of FAMILIES) {
    for (const step of STEPS) {
      // Unreachable for a casual round since PR 9b — asserted just above.
      if (family === "casual" && (step === "after-draw" || step === "after-scores")) continue;
      for (const n of [1, 2, 3, 8, 28]) {
        const flightCounts = family === "stroke" || family === "stableford" ? [0, Math.min(3, n)] : [Math.min(3, n)];
        for (const flights of flightCounts) {
          it(`${family} · ${step} · ${n} entered · ${flights} flights`, () => {
            const facts = fieldFactsOf(factsAt(family, step, n, flights), CLOCK);
            expect(fieldStepOf(facts), "the fixture stands in the step meant").toBe(step);

            const add = fieldChangeAllowed(facts, "add");
            expect(kind(add), "a late entrant with no flight").toBe(wantAdd(family, step, flights));
            invariants(facts, "add", add, "add");

            if (family === "stroke" || family === "stableford" || family === "roundRobinFlights") {
              const withFlight = fieldChangeAllowed(facts, "add-to-flight");
              expect(kind(withFlight), "a late entrant with a flight").toBe(wantAddWithFlight(family, step));
              invariants(facts, "add-to-flight", withFlight, "add-to-flight");
            }

            if (family === "knockout" || family === "flightedKnockout") {
              // After the draw the way out is a reserve, and the reserve is taken.
              if (step === "after-draw" || step === "after-scores") {
                expect(add.ok ? null : add.wayOut, "the reserve is the way out").toEqual({ says: "Add them as a reserve on Entries", href: "/registration" });
              }
              expect(fieldChangeAllowed(facts, "reserve").ok, "a reserve, until the results are final").toBe(step !== "completed");
            }

            // A withdrawal never reopens anything: open until completed, every family, every size.
            expect(fieldChangeAllowed(facts, "withdraw").ok).toBe(step !== "completed");
          });
        }
      }
    }
  }

  it("a knockout whose draw was made before launch (D2) refuses a late entrant, a correction or not", () => {
    for (const family of ["knockout", "flightedKnockout"] as Family[]) {
      const base = STATUS_FAMILIES[family]();
      const drawn: TournamentFacts = { ...base, status: "draft", rounds: base.rounds.map((r) => ({ ...r, hasResult: true })) };
      const facts = fieldFactsOf(drawn, CLOCK);
      expect(fieldStepOf(facts)).toBe("after-scores");
      expect(fieldChangeAllowed(facts, "add").ok, family).toBe(false);
      expect(fieldChangeAllowed(facts, "reserve").ok, family).toBe(true);
      // A qualifying round's card is NOT the knockout's draw: before launch a knockout after a medal still takes entries.
      const qualifying: TournamentFacts = {
        ...base,
        status: "draft",
        rounds: [{ ...base.rounds[0], id: "q1", type: "Stroke Play Round", format: "Stroke Play", hasResult: true }, { ...base.rounds[0], id: "k1", position: 1 }],
      };
      expect(fieldChangeAllowed(fieldFactsOf(qualifying, CLOCK), "add").ok, `${family} after a medal`).toBe(true);
    }
  });

  /**
   * THE CONSTANT-OFFSET CHECK (combination sweep): two cells asserted whole,
   * against the panel's words, so a rule that shifted every cell the same way
   * cannot pass on the cells agreeing with each other.
   */
  it("two rows by hand: a medal's late entrant flagged, a knockout's refused with the reserve", () => {
    const medal = fieldFactsOf(factsAt("stroke", "after-draw", 28, 3), CLOCK);
    expect(fieldChangeAllowed(medal, "add")).toEqual({ ok: true, scope: "field", warn: "unplaced" });
    const knockout = fieldFactsOf(factsAt("knockout", "after-scores", 8, 0), CLOCK);
    expect(fieldChangeAllowed(knockout, "add")).toEqual({
      ok: false,
      scope: "field",
      says: "The draw is made, so nobody can join the knockout. Add them as a reserve: they wait on the waiting list. To let them in, clear its results on the Bracket first.",
      wayOut: { says: "Add them as a reserve on Entries", href: "/registration" },
    });
  });

  /**
   * B152-a, THE FIELD CELLS: a late entrant's PLACEMENT in a three-round medal or Stableford, at every field size, asked
   * of each state the three rounds can be in. Worked by hand from the Golf Pro's ruling (a counting round has finished
   * without him is the line; the first card is not), never from `placementWindow`: in play = placed; a closed round or
   * a made cut = refused; and the flights a correction cannot open after the cut.
   */
  it("a three-round event's placement, every size: open while Round 1 is in play, shut by a finished round or the cut", () => {
    const rounds = (states: { closed?: boolean; hasResult?: boolean; cutFed?: boolean; cutMadeFrom?: string }[]) =>
      states.map((s, i) => ({ id: `r${i + 1}`, position: i, ...s }));
    const SITUATIONS: { what: string; states: Parameters<typeof rounds>[0]; open: boolean }[] = [
      { what: "Round 1 in play, no cards", states: [{}, {}, {}], open: true },
      { what: "Round 1 in play, cards in", states: [{ hasResult: true }, {}, {}], open: true },
      { what: "Round 1 closed", states: [{ hasResult: true, closed: true }, {}, {}], open: false },
      { what: "Round 1 closed, cut made into Round 2", states: [{ hasResult: true, closed: true }, { cutFed: true, cutMadeFrom: "Round 1" }, {}], open: false },
      { what: "Round 2 has scores, Round 1 never closed", states: [{ hasResult: true }, { hasResult: true }, {}], open: false },
    ];
    for (const family of ["stroke", "stableford"] as const) {
      for (const n of [1, 2, 6, 28]) {
        for (const s of SITUATIONS) {
          const base = launchedFacts({ ...STATUS_FAMILIES[family](), confirmed: n, groups: Math.min(3, n) });
          const proto = base.rounds[0];
          const facts = fieldFactsOf({ ...base, rounds: rounds(s.states).map((r) => ({ ...proto, ...r, label: `Round ${r.position + 1}` })) }, CLOCK);
          const at = `${family} · ${n} entered · ${s.what}`;
          const placed = fieldChangeAllowed(facts, "place-in-flight");
          expect(placed.ok, at).toBe(s.open);
          // A late entry with a flight is an entry AND a placement: with no sheet and a card in, the entry window is shut anyway.
          if (!s.open) expect(fieldChangeAllowed(facts, "add-to-flight").ok, `${at} (with a flight)`).toBe(false);
          // Nobody else's flight is a placement's business: moving a placed player stays locked after launch.
          expect(fieldChangeAllowed(facts, "move-flight").ok, `${at} (a move)`).toBe(false);
          // After the cut, or a finished round, no correction gives a place (B152-b, F2); the committee's correction opens only
          // the case where Round 1 has not finished but a later round has begun (he can still be let out late).
          const withCorrection = { ...facts, correction: { scope: "field" as const } };
          expect(fieldChangeAllowed(withCorrection, "place-in-flight").ok, `${at} (a correction)`).toBe(s.open || /never closed/.test(s.what));
          // PLACE FOR THE REMAINING ROUNDS: only a finished round with another left, in stroke play and (B152-c) Stableford,
          // and a made cut or a round not yet finished never.
          const remainingOpen = s.what === "Round 1 closed";
          expect(fieldChangeAllowed(facts, "place-remaining").ok, `${at} (remaining rounds)`).toBe(remainingOpen);
          expect(fieldChangeAllowed(withCorrection, "place-remaining").ok, `${at} (remaining rounds, a correction)`).toBe(remainingOpen);
        }
      }
    }
  });
});

/**
 * B152-b, THE SINK CELL: a late entrant placed for the remaining rounds of a three-round medal, asked of the standings'
 * own decision (`aggregateStroke` → `noReturnRound` → `isRanked`). Held to "no total, no place, round places intact,
 * cut unaffected" (the Golf Pro's cell, 29 Nov 2026) and worked by ANOTHER ROUTE: the expected figures below are hand
 * arithmetic from decimal indexes (Rules of Golf, Rule 3.3a: the winner completes ALL rounds in the fewest strokes; the
 * allowance is taken of the EXACT course handicap and rounded once), never read off the code under test.
 *
 * Tees: Course Rating 71.4, Slope 128, par 72. Course handicap exact = index × 128/113 + (71.4 − 72); × 0.95; rounded once.
 *
 *   index   exact     × 0.95    strokes
 *   8.4     8.915     8.469     8
 *   11.9    12.880    12.236    12
 *   14.7    16.051    15.249    15
 *   17.6    19.336    18.369    18
 *   21.3    23.527    22.351    22
 *   28.9    32.136    30.529    31      (rounding the course handicap first would give 30: the control)
 *
 * Round 1 is CLOSED; P6 has no card for it (placed for the remaining rounds) and plays Round 2.
 */
describe("a late entrant placed for the remaining rounds holds no total and no place, at every cut size", () => {
  const INDEX = [8.4, 11.9, 14.7, 17.6, 21.3, 28.9];
  /** By hand, from the table above. */
  const STROKES = [8, 12, 15, 18, 22, 31];
  const GROSS_R1 = [81, 84, 90, 90, 99];
  const GROSS_R2 = [80, 88, 86, 95, 95, 100];
  /** Net by hand: gross − strokes. R1: 73 72 75 72 77. R2: 72 76 71 77 73 69. */
  const NET_TOTAL = [145, 148, 146, 149, 150];
  const CARD = { pars: new Array(18).fill(4) as number[], holeDifficulty: Array.from({ length: 18 }, (_, i) => i + 1) };
  /** Eighteen holes of four, with the strokes over par 72 spread from the first hole on. */
  const holes = (total: number): number[] => Array.from({ length: 18 }, (_, i) => 4 + Math.floor((total - 72) / 18) + (i < (total - 72) % 18 ? 1 : 0));
  const cardOf = (i: number, stageId: string, gross: number): StrokeCard => ({ playerId: `p${i + 1}`, stageId, strokes: holes(gross), finished: true });
  const optionsFor = (strokes: number[]) => ({
    courseFor: () => CARD,
    handicapFor: (playerId: string) => strokes[Number(playerId.slice(1)) - 1],
    holeStrokesReceived,
    stablefordPointsForHole,
    allocationHoles,
  });
  const CLOSED = [{ id: "r1", holesOwed: 18 }];

  it("the figures worked from the decimal indexes are the strokes the sink is given (the by-hand table)", () => {
    INDEX.forEach((idx, i) => {
      const exact = (idx * 128) / 113 + (71.4 - 72);
      expect(Math.round(exact * 0.95), `index ${idx}`).toBe(STROKES[i]);
    });
    // The control: rounding the course handicap first (32 × 0.95 = 30.4) would give the 28.9 player 30, not 31.
    expect(Math.round(Math.round((28.9 * 128) / 113 + (71.4 - 72)) * 0.95)).toBe(30);
  });

  it("P6 has no total and no place; the other five's order is the strokes summed by hand", () => {
    const cards = [
      ...GROSS_R1.map((g, i) => cardOf(i, "r1", g)),
      ...GROSS_R2.map((g, i) => cardOf(i, "r2", g)),
    ];
    const agg = aggregateStroke(cards, optionsFor(STROKES));
    const rows = [...agg.entries()].map(([id, a]) => ({ id, a, missed: noReturnRound(a, CLOSED, { stableford: false, everyRoundCounts: false }) }));
    const p6 = rows.find((r) => r.id === "p6")!;
    expect(p6.missed, "P6 missed Round 1").toBe("r1");
    for (const r of rows.filter((x) => x.id !== "p6")) expect(r.missed, `${r.id} played Round 1`).toBeNull();
    const ranked = rows.filter((r) => isRanked(r.a) && r.missed === null).sort((x, y) => netOf(x.a) - netOf(y.a));
    expect(ranked.map((r) => r.id)).toEqual(["p1", "p3", "p2", "p4", "p5"]);
    expect(ranked.map((r) => netOf(r.a))).toEqual([145, 146, 148, 149, 150]);
    expect(ranked.map((r) => netOf(r.a))).toEqual([...NET_TOTAL].sort((a, b) => a - b));
    // His own played round is a normal card: Round 2 net 69 by hand.
    expect(100 - STROKES[5]).toBe(69);
  });

  it("his Round 2 place among Round 2's own cards is the hand ranking (he wins the round)", () => {
    const r2 = aggregateStroke(GROSS_R2.map((g, i) => cardOf(i, "r2", g)), optionsFor(STROKES));
    const order = [...r2.entries()].sort((x, y) => netOf(x[1]) - netOf(y[1])).map(([id]) => id);
    // By hand: R2 nets p1 72, p2 76, p3 71, p4 77, p5 73, p6 69.
    expect(order).toEqual(["p6", "p3", "p1", "p5", "p2", "p4"]);
  });

  for (const size of [1, 2, 3, 5]) {
    it(`the cut line is the same with or without him: top ${size} out of the five who played Round 1`, () => {
      const cards = [...GROSS_R1.map((g, i) => cardOf(i, "r1", g)), ...GROSS_R2.map((g, i) => cardOf(i, "r2", g))];
      const agg = aggregateStroke(cards, optionsFor(STROKES));
      const order = (ids: string[]) => ids.filter((id) => isRanked(agg.get(id)!) && noReturnRound(agg.get(id)!, CLOSED, { stableford: false, everyRoundCounts: false }) === null).sort((x, y) => netOf(agg.get(x)!) - netOf(agg.get(y)!));
      const rule: CutRule = { scope: "overall", mode: "count", count: size, percent: 50 };
      const without = survivors(order(["p1", "p2", "p3", "p4", "p5"]).map((id) => ({ id })), rule);
      const withHim = survivors(order(["p1", "p2", "p3", "p4", "p5", "p6"]).map((id) => ({ id })), rule);
      expect([...withHim].sort(), `count ${size}`).toEqual([...without].sort());
      expect(withHim.has("p6")).toBe(false);
      // And a percentage cut is the same: the line is sized against ranked rows only.
      const pct: CutRule = { scope: "overall", mode: "percent", count: 0, percent: 40 };
      expect([...survivors(order(["p1", "p2", "p3", "p4", "p5", "p6"]).map((id) => ({ id })), pct)].sort()).toEqual([...survivors(order(["p1", "p2", "p3", "p4", "p5"]).map((id) => ({ id })), pct)].sort());
    });
  }

  it("CONTROL: a short card in the closed round is also no return (Rule 3.3c), and a Stableford board is not unranked here", () => {
    const short: StrokeCard = { playerId: "p6", stageId: "r1", strokes: [4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, null, null, null, null, null, null], finished: true };
    const a = aggregateStroke([short], optionsFor(STROKES)).get("p6")!;
    expect(noReturnRound(a, CLOSED, { stableford: false, everyRoundCounts: false })).toBe("r1");
    expect(noReturnRound(a, CLOSED, { stableford: true, everyRoundCounts: true })).toBeNull();
    // A full card is not a no-return.
    const full = aggregateStroke([cardOf(0, "r1", 81)], optionsFor(STROKES)).get("p1")!;
    expect(noReturnRound(full, CLOSED, { stableford: false, everyRoundCounts: false })).toBeNull();
  });

  /**
   * B161 F-h: THE QUESTION ON ENTRIES NAMES EXACTLY THE ROUNDS THE SINK UNRANKS. Every card a closed round can hold (none,
   * all pick-ups recorded as blanks, one hole, twelve, seventeen, eighteen, and nine of a nine-hole round) × stroke and a
   * one-competition Stableford: the Entries reader (`closedRoundsNotReturned`) and the sink (`noReturnRound` over
   * `aggregateStroke`) agree on every cell. By the Rules: stroke play returns a round only with every hole (Rule 3.3a, 3.3c),
   * Stableford with any hole (Rule 21.1); the hand column below is that, counted by hand.
   */
  it("B161 F-h: the rounds Entries names are the rounds the sink unranks, every card × stroke and Stableford", () => {
    const cardsBy: Record<string, { holes: 9 | 18; strokes: (number | null)[]; strokeReturns: boolean; sfReturns: boolean }> = {
      none: { holes: 18, strokes: [], strokeReturns: false, sfReturns: false },
      blank: { holes: 18, strokes: new Array(18).fill(null), strokeReturns: false, sfReturns: false },
      one: { holes: 18, strokes: [4, ...new Array(17).fill(null)], strokeReturns: false, sfReturns: true },
      twelve: { holes: 18, strokes: [...new Array(12).fill(4), ...new Array(6).fill(null)], strokeReturns: false, sfReturns: true },
      seventeen: { holes: 18, strokes: [...new Array(17).fill(5), null], strokeReturns: false, sfReturns: true },
      eighteen: { holes: 18, strokes: new Array(18).fill(5), strokeReturns: true, sfReturns: true },
      nineOfNine: { holes: 9, strokes: new Array(9).fill(4), strokeReturns: true, sfReturns: true },
    };
    for (const stableford of [false, true]) {
      for (const [kind, c] of Object.entries(cardsBy)) {
        const stage = { id: "r1", type: "Stroke Play Round", format: stableford ? "Stableford" : "Stroke Play", scoringBasis: "net", holes: c.holes, position: 0, closedAt: new Date("2026-06-01T12:00:00Z") };
        const stored = kind === "none" ? [] : [{ playerId: "p1", stageId: "r1", strokes: JSON.stringify(c.strokes) }];
        const named = closedRoundsNotReturned([stage], stored, ["p1"]).get("p1")!;
        const a = aggregateStroke(kind === "none" ? [] : [{ playerId: "p1", stageId: "r1", strokes: c.strokes, finished: true }], optionsFor(STROKES)).get("p1") ?? { holesPlayedByStage: new Map<string, number>() };
        const sink = noReturnRound(a, [{ id: "r1", holesOwed: holesToComplete(stage) }], { stableford, everyRoundCounts: true });
        const byHand = stableford ? c.sfReturns : c.strokeReturns;
        expect(named, `${kind}, ${stableford ? "Stableford" : "stroke"}: Entries`).toEqual(byHand ? [] : ["Round 1"]);
        expect(sink, `${kind}, ${stableford ? "Stableford" : "stroke"}: the sink`).toBe(byHand ? null : "r1");
      }
    }
  });
});

/**
 * B152-c, THE STABLEFORD CELL (Golf Pro Q1, 29 Nov 2026; the Rules: Rule 21.1, the Stableford winner completes ALL rounds
 * with the most points, as Rule 3.3a asks of strokes). A multi-round Stableford the Committee made ONE COMPETITION (`everyRoundCounts`): a player with NO card
 * for a closed round holds no total and no place, whoever he is; a SHORT card stays ranked; a SEASON, or an event never asked, keeps its table.
 *
 * Worked by ANOTHER ROUTE from decimal indexes (Course Rating 71.4, Slope 128, par 72, 95%: the strokes 8 12 15 18 22 31 of
 * the stroke cell above). Par 4 on every hole, stroke index 1 to 18. A card of all pars scores 36 + s points, of all bogeys
 * 18 + s, of all double bogeys s (each stroke received lifts one hole by a point, and a second stroke on a hole lifts it
 * by another, so the sum is the same for s up to 36). So by hand:
 *
 *   R1 (closed): p1 pars 44, p2 pars 48, p3 bogeys 33, p4 bogeys 36, p5 doubles 22; p6 NO CARD.
 *   R2:          p1 bogeys 26, p2 pars 48, p3 doubles 15, p4 pars 54, p5 bogeys 40 with eight holes taken back to par (+8) = 48,
 *                p6 pars 67.
 *   totals: p2 96, p4 90, p1 70 = p5 70 (a TIE at the line), p3 48. p6 holds none. Summing his 67 with a 0 would put him 5th
 *   above p3: a place he does not hold.
 */
describe("a one-competition Stableford: a player with no card for a closed round holds no total and no place (B152-c)", () => {
  const STROKES = [8, 12, 15, 18, 22, 31];
  const CARD = { pars: new Array(18).fill(4) as number[], holeDifficulty: Array.from({ length: 18 }, (_, i) => i + 1) };
  const all = (g: number): number[] => new Array(18).fill(g);
  const optionsFor = {
    courseFor: () => CARD,
    handicapFor: (playerId: string) => STROKES[Number(playerId.slice(1)) - 1],
    holeStrokesReceived,
    stablefordPointsForHole,
    allocationHoles,
  };
  const card = (n: number, stageId: string, strokes: (number | null)[]): StrokeCard => ({ playerId: `p${n}`, stageId, strokes, finished: true });
  const p5r2 = [...new Array(8).fill(4), ...new Array(10).fill(5)];
  const CARDS: StrokeCard[] = [
    card(1, "r1", all(4)), card(2, "r1", all(4)), card(3, "r1", all(5)), card(4, "r1", all(5)), card(5, "r1", all(6)),
    card(1, "r2", all(5)), card(2, "r2", all(4)), card(3, "r2", all(6)), card(4, "r2", all(4)), card(5, "r2", p5r2), card(6, "r2", all(4)),
  ];
  const CLOSED = [{ id: "r1", holesOwed: 18 }];
  const stableford = (league: boolean) => ({ stableford: true, everyRoundCounts: !league });
  const agg = aggregateStroke(CARDS, optionsFor);
  const total = (id: string) => agg.get(id)!.points;

  it("the points are the by-hand totals (par rounds 36 + s, bogey rounds 18 + s, double bogey rounds s)", () => {
    expect(["p1", "p2", "p3", "p4", "p5", "p6"].map(total)).toEqual([70, 96, 48, 90, 70, 67]);
  });

  /** The board's rows as the sink builds them: ranked only, in order, with shared places. */
  const rowsFor = (league: boolean): CutLineRow[] => {
    const ranked = [...agg.entries()]
      .filter(([, a]) => isRanked(a) && noReturnRound(a, CLOSED, stableford(league)) === null)
      .map(([id, a]) => ({ id, score: a.points }))
      .sort((x, y) => y.score - x.score);
    return ranked.map((r) => ({ id: r.id, groupId: null, score: r.score, rank: ranked.findIndex((o) => o.score === r.score) + 1 }));
  };

  it("p6 (no Round 1 card) is a no-return; a short card and a full card are not; a league has none", () => {
    expect(noReturnRound(agg.get("p6")!, CLOSED, stableford(false))).toBe("r1");
    for (const id of ["p1", "p2", "p3", "p4", "p5"]) expect(noReturnRound(agg.get(id)!, CLOSED, stableford(false)), id).toBeNull();
    // A short card: twelve pars, six holes of nothing. Holes not played score nothing and the card stays ranked.
    const short = aggregateStroke([card(6, "r1", [...all(4).slice(0, 12), ...new Array(6).fill(null)])], optionsFor).get("p6")!;
    expect(noReturnRound(short, CLOSED, stableford(false))).toBeNull();
    // CONTROL: a LEAGUE keeps its own rules: the same player with no card is not unranked.
    expect(noReturnRound(agg.get("p6")!, CLOSED, stableford(true))).toBeNull();
    // And a STROKE board is unchanged: a short card is still no return there.
    expect(noReturnRound(short, CLOSED, { stableford: false, everyRoundCounts: false })).toBe("r1");
  });

  it("the order of the five who played Round 1 is the hand totals; p6 is on none (summed with 0 he would be 5th)", () => {
    expect(rowsFor(false).map((r) => r.id)).toEqual(["p2", "p4", "p1", "p5", "p3"]);
    expect(rowsFor(false).map((r) => r.rank)).toEqual([1, 2, 3, 3, 5]);
    // The league control ranks him by his points, as a league does: 67 is between 70 and 48.
    expect(rowsFor(true).map((r) => r.id)).toEqual(["p2", "p4", "p1", "p5", "p6", "p3"]);
  });

  it("his Round 2 place among Round 2's own cards is the hand ranking (he leads it: 67 ahead of 54, 48, 48, 26 and 15)", () => {
    const r2 = aggregateStroke(CARDS.filter((c) => c.stageId === "r2"), optionsFor);
    // R2 points by hand: p1 26, p2 48, p3 15, p4 54, p5 48, p6 67.
    expect([...r2.entries()].sort((x, y) => y[1].points - x[1].points).map(([id]) => id)).toEqual(["p6", "p4", "p2", "p5", "p1", "p3"]);
  });

  it("the cut is the same with or without him, at a count, a percentage and a tie at the line", () => {
    const through = (rows: CutLineRow[], rule: CutRule) => [...strokeCutOutcome(rows, rule, "ties", []).through].sort();
    const naive = [...agg.entries()].filter(([, a]) => isRanked(a)).map(([id, a]) => ({ id, score: a.points })).sort((x, y) => y.score - x.score)
      .map((r, _i, all2) => ({ id: r.id, groupId: null, score: r.score, rank: all2.findIndex((o) => o.score === r.score) + 1 }) as CutLineRow);
    // Top 3 and ties: p1 and p5 are level for 3rd, so both go through (the tie at the line): four through, p6 not among them.
    expect(through(rowsFor(false), { scope: "overall", mode: "count", count: 3, percent: 50 })).toEqual(["p1", "p2", "p4", "p5"]);
    // Top 2: the line falls in a gap between 90 and 70.
    expect(through(rowsFor(false), { scope: "overall", mode: "count", count: 2, percent: 50 })).toEqual(["p2", "p4"]);
    // 40% of the five who completed the rounds is two. Counting him it would be three, the tie at the line comes in, and the answer changes.
    const pct: CutRule = { scope: "overall", mode: "percent", count: 0, percent: 40 };
    expect(through(rowsFor(false), pct)).toEqual(["p2", "p4"]);
    expect(through(naive, pct), "the control: the field with him counted is cut differently").toEqual(["p1", "p2", "p4", "p5"]);
  });
});

/**
 * B152-c, THE COMMITTEE'S ANSWER (QA ruling of 30 Nov 2026): ONE COMPETITION OR A SEASON, by what the event stored
 * (`Event.standingsOver`: "competition", "season" or "" never asked) × what card the player holds for a closed round (none,
 * short, full). Three rounds, rounds 1 and 2 closed, round 3 in play. Rule 21.1: the Stableford winner completes ALL rounds
 * with the most points; whether three Thursdays are ONE competition or a season is the Committee's Terms of the Competition,
 * so the board reads the answer and never the kind word (`play-kind.ts`).
 *
 * By hand, from the decimal indexes of the cells above (Rating 71.4, Slope 128, par 72, 95%: the strokes 8 12 15 18 22 31).
 * Par 4 on every hole, stroke index 1 to 18: a card of all pars is 36 + s points (s strokes received, up to 36), of all bogeys
 * 18 + s; holes with no score are zero points, and the strokes land on the holes by index, so TWELVE pars (holes 1 to 12)
 * are 24 + s when s is at most 12.
 *
 *   Subject (s = 12): R2 and R3 pars are 48 each; R1 is full pars 48, short (twelve pars) 24 + 12 = 36, or no card.
 *     full: 144   short: 132   none: 96, the sum of the two rounds he played.
 *   Other A (s = 22): pars in all three, 58 + 58 + 58 = 174.
 *   Other B (s = 15): pars R1 and R2 are 51 each, bogeys R3 are 18 + 15 = 33: 135.
 *
 * So the order is: full  A 174, subject 144, B 135.   short  A 174, B 135, subject 132.   none  A 174, B 135, subject 96
 * (a season, or never asked); and one competition with no card: A 174, B 135 and the subject on none, round named.
 */
describe("one competition or a season: the Committee's answer decides, never the word (B152-c)", () => {
  const STROKES: Record<string, number> = { sub: 12, a: 22, b: 15 };
  const CARD = { pars: new Array(18).fill(4) as number[], holeDifficulty: Array.from({ length: 18 }, (_, i) => i + 1) };
  const opts = {
    courseFor: () => CARD,
    handicapFor: (playerId: string) => STROKES[playerId],
    holeStrokesReceived,
    stablefordPointsForHole,
    allocationHoles,
  };
  const pars = new Array(18).fill(4) as (number | null)[];
  const bogeys = new Array(18).fill(5) as (number | null)[];
  const twelve: (number | null)[] = [...pars.slice(0, 12), ...new Array(6).fill(null)];
  const cardOf = (playerId: string, stageId: string, strokes: (number | null)[]): StrokeCard => ({ playerId, stageId, strokes, finished: true });
  const CLOSED = [{ id: "r1", holesOwed: 18 }, { id: "r2", holesOwed: 18 }];
  const subjectR1: Record<"none" | "short" | "full", (number | null)[] | null> = { none: null, short: twelve, full: pars };

  const run = (card: "none" | "short" | "full", standingsOver: string, word = "tournament") => {
    const cards: StrokeCard[] = [
      ...(subjectR1[card] ? [cardOf("sub", "r1", subjectR1[card]!)] : []),
      cardOf("sub", "r2", pars), cardOf("sub", "r3", pars),
      cardOf("a", "r1", pars), cardOf("a", "r2", pars), cardOf("a", "r3", pars),
      cardOf("b", "r1", pars), cardOf("b", "r2", pars), cardOf("b", "r3", bogeys),
    ];
    const agg = aggregateStroke(cards, opts);
    // The event as the sink reads it: its stored answer (and, for the word rows, a kind word that must change nothing).
    const event = { standingsOver, playKind: word, leaguePoints: "", attendanceMode: "everyone" };
    const rows = [...agg.entries()].map(([id, a]) => ({
      id,
      points: a.points,
      played: [...a.holesPlayedByStage.values()].filter((h) => h > 0).length,
      missed: noReturnRound(a, CLOSED, { stableford: true, everyRoundCounts: everyRoundCounts(event) }),
    }));
    const ranked = rows.filter((r) => r.missed === null).sort((x, y) => y.points - x.points).map((r) => r.id);
    return { rows, ranked, sub: rows.find((r) => r.id === "sub")! };
  };

  it("the figures are the by-hand totals (full 144, short 132, none 96; A 174, B 135)", () => {
    expect(Object.fromEntries(run("full", "season").rows.map((r) => [r.id, r.points]))).toEqual({ sub: 144, a: 174, b: 135 });
    expect(run("short", "season").sub.points).toBe(132);
    expect(run("none", "season").sub.points).toBe(96);
  });

  it("one competition, no card for a closed round: unranked, the round named, no total printed", () => {
    const r = run("none", "competition");
    expect(r.sub.missed).toBe("r1");
    expect(r.ranked).toEqual(["a", "b"]);
    // The board line: no place, no overall figure, the existing words kept elsewhere; his round results stand.
    const row = { pts: "", points: r.sub.points, thru: 36, holesOwed: 18, started: true, toPar: 0, ranked: false, missedRound: "Round 1" };
    expect(holdsNoOverallTotal(row)).toBe(true);
    expect(rankedScore(row, { isStroke: true, isStableford: true }).text).toBe("–");
    // CONTROL: the same row, ranked, prints its points; and a withdrawn row keeps the figure it returned.
    expect(rankedScore({ ...row, ranked: true, missedRound: "" }, { isStroke: true, isStableford: true }).text).toBe("96");
    expect(holdsNoOverallTotal({ ...row, withdrew: true })).toBe(false);
  });

  for (const answer of ["season", ""]) {
    it(`standingsOver "${answer}", no card: ranked on the sum of the rounds played (96), Played 2`, () => {
      const r = run("none", answer);
      expect(r.sub.missed).toBeNull();
      expect(r.ranked).toEqual(["a", "b", "sub"]);
      expect(r.sub.played).toBe(2);
    });
  }

  for (const answer of ["competition", "season", ""]) {
    it(`standingsOver "${answer}", a SHORT card (holes without a score are zero points): ranked, 132, below B`, () => {
      const r = run("short", answer);
      expect(r.sub.missed).toBeNull();
      expect(r.ranked).toEqual(["a", "b", "sub"]);
    });
    it(`standingsOver "${answer}", a full card: ranked second on 144`, () => {
      const r = run("full", answer);
      expect(r.sub.missed).toBeNull();
      expect(r.ranked).toEqual(["a", "sub", "b"]);
    });
  }

  it("THE WORD IS NOT THE RULE: kind 'league' with one competition is unranked; kind 'championship' with a season is ranked", () => {
    expect(run("none", "competition", "league").sub.missed).toBe("r1");
    expect(run("none", "season", "championship").sub.missed).toBeNull();
    // And the answer never asked is the old table whatever the word.
    expect(run("none", "", "league").sub.missed).toBeNull();
    expect(everyRoundCounts({ standingsOver: "" })).toBe(false);
  });

  it("a STROKE board is unchanged by the answer: no card is no return whatever it says", () => {
    for (const answer of ["competition", "season", ""]) {
      const a = aggregateStroke([cardOf("a", "r2", pars)], opts).get("a")!;
      expect(noReturnRound(a, CLOSED, { stableford: false, everyRoundCounts: everyRoundCounts({ standingsOver: answer }) }), answer).toBe("r1");
    }
  });
});

/**
 * AN UPSTREAM EDIT TO A ROUND, EVERY FORMAT × STAGE TYPE × STEP × FIELD SIZE
 * (J12, state machine PR 7b; the proposal's test plan, "an upstream edit,
 * every scope × every step", for the rounds-and-format rows).
 *
 * The expectation is worked HERE from section 3's table and the Golf Pro's
 * answers, never read off the function:
 *
 *   allowance / basis                     open · open · WARN (confirm, recompute, log) · refuse
 *     — except a round whose result is a MATCH: refused after scores, since a
 *       decided match stands (Rule 3.2a(5)) and is not worked out again;
 *   a round's tees or course (8 Nov, C)   open · open · REFUSE · refuse — its handicaps were
 *                                         frozen off its tees, and the index they were frozen
 *                                         with is not stored, so nothing is re-frozen;
 *   the tournament's / a flight's tees    refused after scores where a round of CARDS is reached;
 *                                         a round of matches keeps its frozen strokes, so open there;
 *   format                                open · RE-DRAW if it now draws differently · refuse
 *                                         both ways (Rule 21.1b vs 3.3b(3); Committee
 *                                         Procedures 5A) · refuse;
 *   holes (8 Nov, format-like)            open · open · refuse · refuse;
 *   a cut made OUT of the round (8 Nov)   its allowance, basis and tees (and the tournament's) refused after
 *                                         scores, the way out the cut's undo on Rounds & formats;
 *   delete                                open · WARN (its draw goes with it) · refuse · refuse;
 *   a round's day                         open · open · WARN (schedules) · refuse.
 *
 * Which rounds file MATCHES is written out by hand from the catalogue — a
 * head-to-head round in any format not scored on strokes or points — not by
 * the predicate the rule uses. Launch is not a step: every cell before
 * completion runs both unlaunched and launched. Field sizes start at ONE: a
 * head-to-head round of one has nobody to be drawn against, so it stays
 * before the draw whatever happens around it. Invariants in every cell: the
 * step meant; every refusal in words with a screen to go to; none offers a
 * committee correction (a correction never opens over recorded scores — TD,
 * panel 8.1); scores send to Score entry (a knockout's results to the Bracket), completion to the dashboard.
 */
describe("an upstream edit to a round, every format × stage type × step × field size (J12)", () => {
  type Want = "open" | "warn" | "redraw" | "refuse";
  const STEPS: RoundStep[] = ["before-draw", "after-draw", "after-scores", "completed"];
  const HEAD_TO_HEAD = ["Round Robin", "Single Match Stage", "Bracket Stage", "Team Session"];
  /** Scored on strokes or points, never hole by hole (the catalogue's stroke, Stableford and modified-Stableford games). */
  const ON_CARDS = ["Stroke Play", "Stableford", "Modified Stableford"];
  const matchesFiled = (type: string, format: string) => HEAD_TO_HEAD.includes(type) && !ON_CARDS.includes(format);

  /** `cut`: a cut has been made OUT of this round — the next round's field was decided on its figures (8 Nov). */
  function want(kind: RoundChangeAsk["kind"], step: RoundStep, matches: boolean, redraws: boolean, cut = false): Want {
    if (step === "completed") return "refuse";
    switch (kind) {
      case "allowance":
        return step === "after-scores" ? (matches || cut ? "refuse" : "warn") : "open";
      case "round-tees":
        // Option C (8 Nov): a scored round's handicaps were frozen off its tees, and the index is not stored.
        return step === "after-scores" ? "refuse" : "open";
      case "field-tees":
        // A scored round of cards refuses; a round of matches keeps the strokes it was frozen at.
        return step === "after-scores" && !matches ? "refuse" : "open";
      case "format":
        return step === "after-scores" ? "refuse" : step === "after-draw" && redraws ? "redraw" : "open";
      case "holes":
        // Format-like (8 Nov): another length makes the cards mean something else.
        return step === "after-scores" ? "refuse" : "open";
      case "delete":
        return step === "after-scores" ? "refuse" : step === "after-draw" ? "warn" : "open";
      case "day":
        return step === "after-scores" ? "warn" : "open";
    }
  }
  const kind = (v: RoundVerdict): Want => (!v.ok ? "refuse" : v.warn === null ? "open" : v.warn === "redraw" ? "redraw" : "warn");

  /** A round of `type` in `format` at `step`, for a field of `n`. Head to head, the pairings are the field halved — none for one. */
  function roundAt(type: string, format: string, step: RoundStep, n: number): { round: RoundChangeRound; meant: RoundStep } {
    const h2h = HEAD_TO_HEAD.includes(type);
    const pairings = h2h ? Math.floor(n / 2) : 0;
    // A head-to-head round with nobody to draw has no draw and no result.
    const undrawable = h2h && pairings === 0;
    const drawn = step !== "before-draw" && !undrawable;
    const played = (step === "after-scores" || step === "completed") && !undrawable;
    const meant: RoundStep = step === "completed" ? "completed" : undrawable ? "before-draw" : step;
    return {
      round: { id: "r1", label: "Round 1", type, format, playing: true, hasResult: played, matches: drawn ? pairings : 0, teeSheetSaved: h2h ? null : drawn, cutMadeAfter: false },
      meant,
    };
  }

  const invariants = (v: RoundVerdict, at: string, type: string) => {
    if (v.ok) return;
    expect(v.says.trim().length, `${at}: a refusal in words`).toBeGreaterThan(10);
    expect(v.wayOut.href, `${at}: a way out to a screen`).toMatch(/^\//);
    expect(v.says, `${at}: never a correction over scores`).not.toMatch(/committee correction/i);
    // A made cut is undone where it is made — reopening the round on Rounds & formats.
    const scoresWayOut = /^The cut after /.test(v.says) ? "/stages" : type === "Bracket Stage" ? "/bracket" : "/entry";
    expect(v.wayOut.href, `${at}: the way out of its step`).toBe(v.step === "completed" ? "/dashboard" : scoresWayOut);
  };

  const PAIRS = STAGE_TYPES.flatMap((type) => GOLF_FORMATS.filter((f) => formatFitsRound(type, f.name)).map((f) => ({ type, format: f.name })));

  it("CONTROL: the sweep has both kinds of round to judge — cards and matches, in more than one type", () => {
    expect(PAIRS.some((p) => matchesFiled(p.type, p.format))).toBe(true);
    expect(PAIRS.some((p) => !matchesFiled(p.type, p.format))).toBe(true);
    expect(new Set(PAIRS.map((p) => p.type)).size).toBeGreaterThan(2);
  });

  for (const { type, format } of PAIRS) {
    const matches = matchesFiled(type, format);
    const fitting = GOLF_FORMATS.filter((f) => f.name !== format && formatFitsRound(type, f.name)).map((f) => f.name);
    // The format it would become: one of the OTHER draw where the type allows it (a re-draw), else one of the same.
    const other = fitting.find((f) => matchesFiled(type, f) !== matches);
    const to = other ?? fitting[0];
    for (const step of STEPS) {
      for (const n of [1, 2, 3, 8, 28]) {
        it(`${type} · ${format} · ${step} · ${n} in the field`, () => {
          const { round: base, meant } = roundAt(type, format, step, n);
          // A cut can only have been made OUT of a played round of cards (`cutHasBeenMade`: individual stroke rounds, the feeder closed).
          const cuts = base.hasResult && !matches ? [false, true] : [false];
          for (const cut of cuts) {
            const round = { ...base, cutMadeAfter: cut };
            for (const status of step === "completed" ? ["completed"] : ["draft", "live"]) {
              const facts = { status, round };
              const at = `${status}${cut ? " · cut made after it" : ""}`;
              expect(roundStepOf(facts), `${at}: the round stands in the step meant`).toBe(meant);
              for (const k of ["allowance", "round-tees", "holes", "delete", "day"] as const) {
                const v = roundChangeAllowed(facts, { kind: k });
                expect(kind(v), `${at}: ${k}`).toBe(want(k, meant, matches, false, cut));
                invariants(v, `${at}: ${k}`, type);
              }
              if (to) {
                const v = roundChangeAllowed(facts, { kind: "format", to });
                expect(kind(v), `${at}: format → ${to}`).toBe(want("format", meant, matches, other !== undefined, cut));
                invariants(v, `${at}: format`, type);
              }
              // The tournament's tees, over a tournament of this one round.
              const across = acrossRounds({ status, rounds: [{ ...STATUS_FAMILIES.stroke().rounds[0], ...round }] }, { kind: "field-tees" }, new Set(cut ? ["r1"] : []));
              expect(kind(across), `${at}: field tees`).toBe(want("field-tees", meant, matches, false, cut));
              // Never re-frozen (option C): a refusal names the round and the way out, in the rule's words.
              if (!across.ok && meant === "after-scores") expect(across.says, `${at}: field tees refused in words`).toBe(teesFrozenWords("Round 1", type === "Bracket Stage" ? { what: "results", where: "on the Bracket" } : undefined));
              invariants(across, `${at}: field tees`, type);
            }
          }
        });
      }
    }
  }

  it("adding a round is refused only once completed, every family and step (section 3, 'Add a round')", () => {
    for (const family of Object.keys(STATUS_FAMILIES) as Family[]) {
      const base = STATUS_FAMILIES[family]();
      const played = { ...launchedFacts(base), rounds: base.rounds.map((r) => ({ ...r, hasResult: true })) };
      for (const [f, refused] of [
        [{ ...base, status: "draft" }, false],
        [launchedFacts(base), false],
        [played, false],
        [{ ...played, status: "completed" }, true],
      ] as const) {
        // A casual round locks none, completed too (8.2) — as its row's blanket flag kept it until state machine PR 9b.
        expect(addRoundLockOf(locksFor(lockFactsOf(f))) !== null, `${family} · ${f.status}`).toBe(refused && family !== "casual");
      }
    }
  });
});

/**
 * "RECOMPUTE" IS THE RESOLVER'S OWN ANSWER, AND THE RULES' (J12, PR 7b; the
 * Golf Pro's Q2: warn, recompute and log). After scores an allowance change
 * re-prices every player off the figure FROZEN at the first card — the exact
 * Course Handicap, the allowance taken of it, rounded ONCE (Rules of
 * Handicapping, Rule 6.1 and 6.2, Appendix C) — and the moves the audit line
 * names are exactly the players whose playing handicap changed.
 *
 * Worked by hand here from decimal indexes off one rated set (Slope 131,
 * Course Rating 72.4, Par 71): Course Handicap = Index × Slope ÷ 113 +
 * (Course Rating − Par), never rounded before the allowance. Every format that
 * takes an individual allowance, on every type that plays it on cards, field
 * sizes from one.
 */
describe("an allowance changed after play re-prices off the frozen figure, by the Rules (J12)", () => {
  const SLOPE = 131;
  const RATING = 72.4;
  const PAR = 71;
  const exactOf = (index: number) => (index * SLOPE) / 113 + (RATING - PAR);
  /** Rounded once, .5 up (Rule 6.1 — the figure is never negative in these fields). */
  const once = (x: number) => Math.floor(x + 0.5);
  const indexes = (n: number) => Array.from({ length: n }, (_, i) => Number(((i % 10) * 4.3 + 0.6).toFixed(1)));

  const CARDS = [
    { type: "Stroke Play Round", format: "Stroke Play" },
    { type: "Stroke Play Round", format: "Stableford" },
    { type: "Round Robin", format: "Stroke Play" },
  ];

  for (const { type, format } of CARDS) {
    for (const n of [1, 2, 3, 8, 28]) {
      it(`${type} · ${format} · ${n} in the field: 95% → 85% moves exactly the players the Rules move`, () => {
        // After scores, a round of cards: the rule asks and lets it through to be worked out again.
        const v = roundChangeAllowed({ status: "live", round: { id: "r1", label: "Round 1", type, format, playing: true, hasResult: true, matches: 0, teeSheetSaved: true, cutMadeAfter: false } }, { kind: "allowance" });
        expect(v).toEqual({ ok: true, scope: "rounds", step: "after-scores", warn: "rescore" });

        const field = indexes(n).map((index, i) => {
          const exact = exactOf(index);
          return { playerId: `p${i}`, row: { frozen: once(exact), frozenExact: exact, frozenParStrokes: 0, override: null, sideAllowance: null }, exact };
        });
        const priced = (allowance: number) =>
          field.map((p) => ({
            playerId: p.playerId,
            // The member's live figures are deliberately wrong: a frozen round must not read them.
            figure: playingHandicapInRound({ format, type, scoringBasis: "net", handicapAllowance: allowance }, p.row, { whole: 99, exact: 99, parStrokes: 7 }),
          }));
        const before = priced(95);
        const after = priced(85);
        expect(before.map((p) => p.figure)).toEqual(field.map((p) => once((p.exact * 95) / 100)));
        expect(after.map((p) => p.figure)).toEqual(field.map((p) => once((p.exact * 85) / 100)));
        const hand = field
          .map((p) => ({ playerId: p.playerId, from: once((p.exact * 95) / 100), to: once((p.exact * 85) / 100) }))
          .filter((m) => m.from !== m.to);
        expect(handicapMoves(before, after)).toEqual(hand);
      });
    }
  }

  /**
   * THE CONSTANT-OFFSET CHECK: one player whole, against the Rules by hand, so
   * a re-pricing that rounded the Course Handicap first (16 → 85% = 13.6 → 14)
   * or took the live figure instead of the frozen one cannot pass on the cells
   * agreeing with each other. Index 12.4: 12.4 × 131 ÷ 113 = 14.3752…; + 1.4 =
   * 15.7752…; 95% = 14.986… → 15; 85% = 13.408… → 13.
   */
  it("one row by hand: index 12.4 plays off 15 at 95% and 13 at 85%, and the move says 15 → 13", () => {
    const row = { frozen: 16, frozenExact: 15.775221238938052, frozenParStrokes: 0, override: null, sideAllowance: null };
    const at = (allowance: number) => playingHandicapInRound({ format: "Stroke Play", type: "Stroke Play Round", scoringBasis: "net", handicapAllowance: allowance }, row, { whole: 0, exact: 0, parStrokes: 0 });
    expect(at(95)).toBe(15);
    expect(at(85)).toBe(13);
    expect(handicapMoves([{ playerId: "p", figure: at(95) }], [{ playerId: "p", figure: at(85) }])).toEqual([{ playerId: "p", from: 15, to: 13 }]);
  });
});

/**
 * THE ALLOWANCE A ROUND PLAYS AT, ON EVERY FORMAT x EVERY STAGE TYPE x EVERY
 * FIELD SIZE, AGAINST APPENDIX C HELD HERE (the accuracy sweep, 2026-11-09).
 *
 * The first block of this file sweeps every format on every stage type for
 * COHERENCE and asserts no figure. `round-allowance.test.ts` pins Four-Ball's
 * two figures and reads the rest off the format table — the code's own route.
 * This cell holds the Rules of Handicapping, Appendix C (2024), as its OWN
 * table, and asks the one reader (`recommendedAllowance(format, stage.type)`)
 * for every cell: a four-ball is 85 in a medal and 90 in a match, and nothing
 * else in the catalogue moves with the round.
 *
 * Then a VALUE at every field size from ONE: each individual net format,
 * on every stage type, prices a field of decimal indexes (plus handicaps
 * included) through `playingHandicapInRound` — what the board prices a round
 * with — and every player must play off the Rule worked in WHOLE NUMBERS
 * (an index in tenths, everything over 1130 x 100), sharing neither formula
 * nor floating point with `domain/handicap.ts`.
 *
 * And which formats give the strokes for tees of a higher par (Rule 6.2b), by
 * format and by the basis a round is set to.
 */
describe("the allowance a round plays at, on every format, stage type and field size, against Appendix C", () => {
  /** Appendix C, held here. `match` is the figure where the round is head-to-head. */
  const APPENDIX_C: Record<string, { stroke: number; match: number; weights?: Record<number, number[]> }> = {
    "Match Play": { stroke: 100, match: 100 }, // individual match play
    "Stroke Play": { stroke: 95, match: 95 }, // individual stroke play (a medal, wherever it is held)
    Stableford: { stroke: 95, match: 95 }, // individual Stableford
    "Modified Stableford": { stroke: 95, match: 95 }, // individual Stableford, a committee's table
    Nassau: { stroke: 100, match: 100 }, // three individual matches
    "Four-Ball": { stroke: 85, match: 90 }, // four-ball stroke play / match play
    // A pair counting its better ball is a four-ball: 85 / 90 (moved here from the
    // departures on 2026-11-09). Best 1 of 4 (75%) and 3 of 4 (100%) at stroke play
    // still play 85 — `docs/deferred-register.md`, "Best Ball plays at 85%".
    "Best Ball": { stroke: 85, match: 90 },
    Foursomes: { stroke: 50, match: 50 }, // 50% of the combined
    "Alternate Shot": { stroke: 50, match: 50 }, // foursomes by another name
    Greensomes: { stroke: 100, match: 100, weights: { 2: [60, 40] } }, // 60% low + 40% high
    "Chapman / Pinehurst": { stroke: 100, match: 100, weights: { 2: [60, 40] } },
    Scramble: { stroke: 25, match: 25, weights: { 2: [35, 15], 3: [30, 20, 10], 4: [25, 20, 15, 10] } },
    "Texas Scramble": { stroke: 25, match: 25, weights: { 2: [35, 15], 3: [30, 20, 10], 4: [25, 20, 15, 10] } },
  };
  /**
   * Formats Appendix C does not name, at the figure the app states for them and
   * says is a convention or carries no allowance of its own. Held so that a
   * format added to the catalogue must be placed in one table or the other.
   */
  const NO_PUBLISHED_FIGURE: Record<string, number> = { Skins: 100, Shamble: 85, "Other (scored by hand)": 100 };
  /**
   * KNOWN DEPARTURES FROM APPENDIX C — asserted to be STILL THERE, so that the
   * day one is fixed this list goes red and the cell moves into the table.
   * Empty since 2026-11-09, when Best Ball in a match went to 90% (it held
   * `{ format: "Best Ball", headToHead: true, app: 85, rules: 90 }`).
   */
  const KNOWN_DEPARTURES: Array<{ format: string; headToHead: boolean; app: number; rules: number }> = [];

  it("CONTROL: every format in the catalogue is in exactly one table, and both kinds of round exist", () => {
    for (const f of FORMAT_NAMES) {
      const placed =
        Number(f in APPENDIX_C) + Number(f in NO_PUBLISHED_FIGURE) + Number(KNOWN_DEPARTURES.some((d) => d.format === f));
      expect(placed, `${f} is placed ${placed} times`).toBe(1);
    }
    expect(STAGE_TYPES.some((t) => isHeadToHead(t))).toBe(true);
    expect(STAGE_TYPES.some((t) => !isHeadToHead(t))).toBe(true);
  });

  for (const format of FORMAT_NAMES) {
    for (const type of STAGE_TYPES) {
      it(`${format} on a ${type}`, () => {
        const h2h = isHeadToHead(type);
        const got = recommendedAllowance(format, type);
        const rule = APPENDIX_C[format];
        if (rule) {
          expect(got, `${format} on a ${type}`).toBe(h2h ? rule.match : rule.stroke);
          expect(findFormat(format).weightsBySideSize, `${format}'s shares`).toEqual(rule.weights);
          return;
        }
        if (format in NO_PUBLISHED_FIGURE) {
          expect(got).toBe(NO_PUBLISHED_FIGURE[format]);
          return;
        }
        const d = KNOWN_DEPARTURES.find((k) => k.format === format && k.headToHead === h2h)!;
        expect(got, `${format} on a ${type}: if this now gives ${d.rules}, move it into APPENDIX_C`).toBe(d.app);
      });
    }
  }

  /** Round half up, in integers: floor((2 x num + den) / (2 x den)). */
  const roundHalfUp = (num: number, den: number) => Math.floor((2 * num + den) / (2 * den));
  /** Off 131 / 72.3 / par 72; indexes from plus 3.0, in tenths. */
  const SLOPE = 131;
  const CR10 = 723;
  const PAR = 72;
  const indexTenths = (i: number) => ((i * 137) % 420) - 30;
  const INDIVIDUAL_NET = GOLF_FORMATS.filter((f) => f.sideSize === 1 && !f.manual).map((f) => f.name);

  it("CONTROL: the field walks plus handicaps and decimals, and there are individual formats to price", () => {
    const sample = FIELD_SIZES.flatMap((n) => Array.from({ length: n }, (_, i) => indexTenths(i)));
    expect(sample.some((t) => t < 0)).toBe(true);
    expect(sample.some((t) => t % 10 !== 0)).toBe(true);
    expect(INDIVIDUAL_NET.length).toBeGreaterThanOrEqual(5);
  });

  for (const format of INDIVIDUAL_NET) {
    for (const type of STAGE_TYPES) {
      it(`${format} on a ${type}: every player at every field size plays off the Rule`, () => {
        const pct = recommendedAllowance(format, type);
        for (const n of FIELD_SIZES) {
          for (let i = 0; i < n; i += 1) {
            const t = indexTenths(i);
            const rated = { slopeRating: SLOPE, courseRating: CR10 / 10, par: PAR };
            const exact = courseHandicapExact(t / 10, rated);
            const playing = playingHandicapInRound(
              { format, type, scoringBasis: "net", handicapAllowance: 0 },
              null,
              { whole: courseHandicap(t / 10, rated), exact, parStrokes: 0 },
            );
            // Course Handicap x 1130 = t x Slope + (CR10 - 10 x Par) x 113; then x pct / 100.
            const num = (t * SLOPE + (CR10 - 10 * PAR) * 113) * pct;
            expect(playing, `${format}, ${type}, field of ${n}, index ${t / 10}`).toBe(roundHalfUp(num, 1130 * 100));
          }
        }
      });
    }
  }

  /**
   * ONE PLAYER AGAINST ANOTHER, on whatever format and basis its round was left (F6, 13 Dec 2026): Appendix C, individual match
   * play 100%, and 6.2b's strokes for the pars, since a hole is won in net strokes. Worked here as course handicap + 1, with
   * no percentage in it. The round's own board keeps the medal's 95% (the cells above). A team format is priced as itself.
   */
  it("a singles match plays off the whole course handicap and the strokes for the pars, whatever its round was left on", () => {
    for (const format of FORMAT_NAMES) {
      for (const type of STAGE_TYPES) {
        for (const scoringBasis of ["gross", "net", "both", "stableford"]) {
          const round = { format, type, scoringBasis, handicapAllowance: 0 };
          const at = `${format}, ${type}, ${scoringBasis}`;
          if (!INDIVIDUAL_NET.includes(format)) {
            // A side's own format stands; only a points basis, which no match is won on, is set aside where sides meet.
            const points = scoringBasis === "stableford" && needsTeams(format) && isHeadToHead(type);
            expect(matchPricing(round, null), at).toEqual(points ? { ...round, scoringBasis: "net" } : round);
            continue;
          }
          for (const exact of [-3.2, 0, 6.6, 12.4, 26.5, 31.5]) {
            const playing = playingHandicapInRound(matchPricing(round, null), null, { whole: Math.floor(exact + 0.5), exact, parStrokes: 1 });
            expect(playing, `${at}, ${exact}`).toBe(Math.floor(exact + 0.5) + 1);
          }
          // The committee's own figure still wins: 80% of 26.5 is 21.2, and one for the par.
          expect(playingHandicapInRound(matchPricing({ ...round, handicapAllowance: 80 }, null), null, { whole: 27, exact: 26.5, parStrokes: 1 }), at).toBe(22);
        }
      }
    }
  });

  it("the strokes for a higher par (6.2b): stroke and match play in strokes, never points, never a shared ball", () => {
    const GIVES: Record<string, boolean> = {
      "Match Play": true,
      "Stroke Play": true,
      Stableford: false,
      "Modified Stableford": false,
      Skins: true,
      Nassau: true,
      "Four-Ball": true,
      "Best Ball": true,
      Shamble: true,
      // A shared ball: the SIDE is given them, not its players (the cell "a side sharing one ball, off tees of a higher par").
      Foursomes: false,
      "Alternate Shot": false,
      "Chapman / Pinehurst": false,
      Greensomes: false,
      Scramble: false,
      "Texas Scramble": false,
      "Other (scored by hand)": false,
    };
    for (const format of FORMAT_NAMES) {
      expect(format in GIVES, `${format} is not in the table`).toBe(true);
      expect(parStrokesApply(format, "net"), `${format}, net`).toBe(GIVES[format]);
      expect(parStrokesApply(format, "gross"), `${format}, gross`).toBe(GIVES[format]);
      // Set to points, every round is counted against par and gives none (6.2b).
      expect(parStrokesApply(format, "stableford"), `${format}, Stableford`).toBe(false);
      expect(parStrokesApply(format, "modified-stableford"), `${format}, Modified Stableford`).toBe(false);
    }
  });
});

/**
 * A NET TIE COUNTED BACK BY FRACTIONS OF THE HANDICAP, AT EVERY FIELD SIZE AND
 * BOTH HOLE COUNTS (2026-11-09).
 *
 * Committee Procedures 5A(7): in a handicap stroke-play competition the last 9,
 * 6, 3 and 1 holes are compared after taking off ½, ⅓, ⅙ and 1/18 of the
 * handicap; a nine-hole round's last 6, 3 and 1 take ⅔, ⅓ and 1/9 — holes
 * counted over holes played. The FRACTIONS table below is written as the
 * guidance writes it, not derived from the code's `n / holes`.
 *
 * Every player in a field finishes on the SAME net total (gross = par +
 * playing handicap, the extra strokes spread differently per player), so every
 * pair is a tie the countback must break. Handicaps run from plus 2 up, and the
 * playing handicap is recovered from the card itself (gross less net), as the
 * board does. Invariants: the order is the table's, it is antisymmetric, and a
 * player is level with themselves. Control: somewhere in the sweep the
 * hole-by-hole method gives a different answer, or the cell could not tell the
 * two apart.
 */
describe("a net tie counted back by fractions of the handicap, at every field size and hole count", () => {
  const FRACTIONS: Record<9 | 18, Array<[number, number]>> = {
    18: [[9, 1 / 2], [6, 1 / 3], [3, 1 / 6], [1, 1 / 18]],
    9: [[6, 2 / 3], [3, 1 / 3], [1, 1 / 9]],
  };
  let disagreements = 0;

  for (const H of [18, 9] as const) {
    // Stroke index 1..H spread round the card, as a club prints it.
    const si = Array.from({ length: H }, (_, j) => ((j * 7) % H) + 1);
    for (const n of FIELD_SIZES) {
      it(`${n} level on net over ${H} holes`, () => {
        const field = Array.from({ length: n }, (_, i) => {
          const playing = ((i * 5) % (H + 2)) - 2;
          const extra = Math.abs(playing);
          const gross = Array.from({ length: H }, (_, j) =>
            4 + (((j * 5 + i * 3) % H) < extra ? Math.sign(playing) : 0),
          );
          const net = gross.map((g, j) => g - holeStrokesReceived(playing, si[j], H));
          return { id: `p${i}`, playing, gross, net };
        });
        const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
        for (const p of field) {
          expect(sum(p.net), `${p.id} is level on net`).toBe(4 * H);
          expect(countbackCardOn(p.id, { gross: p.gross, net: p.net, points: [] }, "net", "fractions").fractionOf).toBe(p.playing);
        }
        /** The guidance's order, negative when a is ahead: the first step whose figures differ. */
        const byTable = (a: (typeof field)[number], b: (typeof field)[number]) => {
          for (const [k, f] of FRACTIONS[H]) {
            const va = sum(a.gross.slice(H - k)) - a.playing * f;
            const vb = sum(b.gross.slice(H - k)) - b.playing * f;
            if (Math.abs(va - vb) > 1e-9) return Math.sign(va - vb);
          }
          return 0;
        };
        const card = (p: (typeof field)[number], how: "fractions" | "hole-by-hole") =>
          countbackCardOn(p.id, { gross: p.gross, net: p.net, points: [] }, "net", how);
        for (const a of field) {
          expect(countbackBetween(card(a, "fractions"), card(a, "fractions"), H, "one round", "strokes").order).toBe(0);
          for (const b of field) {
            const ab = Math.sign(countbackBetween(card(a, "fractions"), card(b, "fractions"), H, "one round", "strokes").order);
            const ba = Math.sign(countbackBetween(card(b, "fractions"), card(a, "fractions"), H, "one round", "strokes").order);
            expect(ab, `${a.id} (${a.playing}) v ${b.id} (${b.playing}) over ${H}`).toBe(byTable(a, b));
            expect(ab + ba, "antisymmetric").toBe(0);
            if (Math.sign(countbackBetween(card(a, "hole-by-hole"), card(b, "hole-by-hole"), H, "one round", "strokes").order) !== ab) disagreements += 1;
          }
        }
      });
    }
  }

  it("CONTROL: the sweep reaches ties the hole-by-hole countback decides differently", () => {
    expect(disagreements).toBeGreaterThan(0);
  });
});

/**
 * CELL: A NET TIE WHERE THE STROKE FOR TEES OF A HIGHER PAR DECIDES SECOND PLACE (Golf rulings of 27 Dec 2026, sheet c,
 * no. 1, field 2; owed by 15 Jan 2027).
 *
 * THE RULING: the half, third and sixth are taken of the WHOLE playing handicap, the stroke for a higher par included.
 * Committee Procedures 5A(6): "one-half, one-third, one-sixth, etc. of the handicaps should be deducted"; Rules of
 * Handicapping 6.2b: where tees have different pars the extra stroke is added to the Playing Handicap, so "the handicap"
 * of a player on the higher par is the figure with that stroke in it. The tie was made with 8; counting back with 7
 * would count back a net score the player never returned.
 *
 * BY HAND, off the ruling's sheet. zz-White 70.6 / 125 / par 71, zz-Red 72.4 / 122 / par 72, allowance 95%.
 *   zz-E, index 6.2, on Red:    6.2 x 122 / 113 = 6.6938; + (72.4 - 72) = 7.0938; x 0.95 = 6.74, 7; + 1 for the higher
 *                               par = 8. Gross 80 (40 out, 40 in), net 72.
 *   zz-F, index 7.0, on White:  7.0 x 125 / 113 = 7.7434; + (70.6 - 71) = 7.3434; x 0.95 = 6.98, 7. Gross 79 (39 out,
 *                               40 in), net 72.
 *   Last nine:  E 40 - 8/2 = 36;  F 40 - 7/2 = 36.5.  E is ahead, on the last nine.
 *   With 7 for E (the par stroke left out of the fraction): both 36.5 on the last nine; the last six, E 27 - 7/3 =
 *   24.67, F 26 - 7/3 = 23.67, and F would be ahead. That is the wrong answer, and the control below shows the cell
 *   tells the two apart.
 */
describe("cell: a net tie where the stroke for tees of a higher par decides second place", () => {
  const SI = [7, 11, 15, 3, 1, 9, 17, 13, 5, 8, 16, 12, 2, 6, 10, 18, 14, 4];
  const WHITE = { courseRating: 70.6, slopeRating: 125, par: 71 };
  const RED = { courseRating: 72.4, slopeRating: 122, par: 72 };
  // 40 out; in, 13 over the 10th to the 12th and 27 over the last six.
  const E_GROSS = [5, 4, 4, 5, 5, 4, 4, 5, 4, 4, 4, 5, 5, 4, 4, 5, 5, 4];
  // 39 out; in, 14 over the 10th to the 12th and 26 over the last six.
  const F_GROSS = [4, 4, 4, 5, 5, 4, 4, 5, 4, 5, 5, 4, 4, 4, 4, 5, 5, 4];
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const netCard = (id: string, gross: number[], playing: number) => {
    const net = gross.map((g, j) => g - holeStrokesReceived(playing, SI[j], 18));
    return { net, card: countbackCardOn(id, { gross, net, points: [] }, "net", "fractions") };
  };
  /** Red's par less the lowest par in the field (White's): Rule 6.2b. */
  const PAR_STROKE = RED.par - WHITE.par;

  it("zz-E plays off 8 with the par stroke and zz-F off 7, both net 72, and E is ahead on the last nine, 36 to 36.5", () => {
    const e = roundPlayingHandicap(courseHandicapExact(6.2, RED), 95, PAR_STROKE);
    const f = roundPlayingHandicap(courseHandicapExact(7.0, WHITE), 95, 0);
    expect([e, f], "the playing handicaps, by hand").toEqual([8, 7]);
    const E = netCard("zz-e", E_GROSS, e);
    const F = netCard("zz-f", F_GROSS, f);
    expect([sum(E_GROSS), sum(F_GROSS)]).toEqual([80, 79]);
    expect([sum(E.net), sum(F.net)], "the two are level on net 72").toEqual([72, 72]);
    // The fraction is taken of what the card was priced with: 8, the par stroke included.
    expect([E.card.fractionOf, F.card.fractionOf]).toEqual([8, 7]);
    // The Procedures' figures, from the hand constants: 40 - 8/2 and 40 - 7/2.
    expect([sum(E_GROSS.slice(9)) - 8 / 2, sum(F_GROSS.slice(9)) - 7 / 2]).toEqual([36, 36.5]);
    const decided = countbackBetween(E.card, F.card, 18, "one round", "strokes");
    expect(Math.sign(decided.order), "zz-E, on the higher par, lost the half stroke of his par stroke on the last nine").toBe(-1);
    expect(decided.decidedBy?.holes, "decided on the last nine").toBe(9);
    expect(decided.levelOn).toEqual([]);
    expect(Math.sign(countbackBetween(F.card, E.card, 18, "one round", "strokes").order), "antisymmetric").toBe(1);
  });

  it("CONTROL: priced with 7, the par stroke left out, the same gross cards are level on the last nine and zz-F is ahead on the last six", () => {
    // Not a tie anybody returned (E would be net 73): it is here to show the cell above can tell 8 from 7.
    const E = netCard("zz-e", E_GROSS, 7);
    const F = netCard("zz-f", F_GROSS, 7);
    const decided = countbackBetween(E.card, F.card, 18, "one round", "strokes");
    expect(Math.sign(decided.order)).toBe(1);
    expect(decided.decidedBy?.holes).toBe(6);
    expect(decided.levelOn).toEqual([9]);
  });
});

/**
 * AN UPSTREAM EDIT TO THE TEE SHEET, EVERY ROUND TYPE × STEP × PUBLISHED × FIELD
 * SIZE (J12, state machine PR 7c; the proposal's test plan, "an upstream edit,
 * every scope × every step", for the tee-sheet row).
 *
 * The expectation is worked HERE from section 3's row and the ruling of 12 Nov,
 * never read off the function:
 *
 *   before the draw  open · after the draw  open · after scores  open (the groups that
 *   have started are held by their own locks) · completed  REFUSE, every change;
 *   a PUBLISHED sheet is changed and SAID: a save that publishes, a move, a place and a
 *   replace tell players ("told"); taking the sheet back, or saving it unpublished, hides it.
 *
 * Launch is not a step: every cell before completion runs both unlaunched and launched. A
 * round robin, a bracket or a cup session files its results as matches and has no stroke
 * "saved sheet" fact (null); it still has a sheet to move. Field sizes start at ONE: a field
 * of one is one group, so a re-draw that moves nobody tells nobody. Invariants in every cell:
 * the step meant; a refusal in words with a screen to go to, completion to the dashboard,
 * never a committee correction; the count the screen says is the notice's own diff.
 */
describe("an upstream edit to the tee sheet, every round type × step × published × field size (J12)", () => {
  const STEPS_7C: TeeSheetStep[] = ["before-draw", "after-draw", "after-scores", "completed"];
  const ASKS_7C: { ask: TeeSheetChangeAsk; told: boolean; hides: boolean; touchesGroups: boolean }[] = [
    { ask: { kind: "save", publish: true }, told: true, hides: false, touchesGroups: true },
    { ask: { kind: "save", publish: false }, told: false, hides: true, touchesGroups: true },
    { ask: { kind: "publish" }, told: false, hides: false, touchesGroups: false },
    { ask: { kind: "unpublish" }, told: false, hides: true, touchesGroups: false },
    { ask: { kind: "place" }, told: true, hides: false, touchesGroups: true },
    { ask: { kind: "move" }, told: true, hides: false, touchesGroups: true },
    { ask: { kind: "replace" }, told: true, hides: false, touchesGroups: true },
  ];
  /** A sheet of `n` players in fours, ten minutes apart — the Rules do not say how a club sends its groups out. */
  const sheetOf = (n: number): TeeSheet => ({
    savedAt: "t",
    byHand: [],
    startType: "tee-times",
    groups: Array.from({ length: Math.ceil(n / 4) }, (_, g) => ({
      name: `Group ${g + 1}`,
      startHole: 1,
      time: `${8 + Math.floor((g * 10) / 60)}:${String((g * 10) % 60).padStart(2, "0")} AM`,
      playerIds: Array.from({ length: Math.min(4, n - g * 4) }, (_, i) => `p${g * 4 + i}`),
    })),
  });

  it("CONTROL: the sweep has every round type, and a field that has more than one group", () => {
    expect(STAGE_TYPES.length).toBeGreaterThan(3);
    expect(sheetOf(28).groups).toHaveLength(7);
    expect(sheetOf(1).groups).toHaveLength(1);
  });

  for (const type of STAGE_TYPES) {
    for (const step of STEPS_7C) {
      for (const published of [false, true]) {
        for (const n of [1, 2, 3, 8, 28]) {
          it(`${type} · ${step} · ${published ? "published" : "not published"} · ${n} in the field`, () => {
            const h2h = ["Round Robin", "Single Match Stage", "Bracket Stage", "Team Session"].includes(type);
            // A sheet that has been drawn, or played, has a saved sheet; a round that has not been drawn has none.
            const drawn = step !== "before-draw";
            const round = {
              id: "r1",
              label: "Round 1",
              hasResult: step === "after-scores" || step === "completed",
              teeSheetSaved: h2h ? null : drawn,
              teeSheetPublished: published && drawn,
            };
            for (const status of step === "completed" ? ["completed"] : ["draft", "live"]) {
              const facts = { status, round };
              const at = `${status} · ${type}`;
              expect(teeSheetStepOf(facts), `${at}: the step meant`).toBe(h2h && step === "after-draw" ? "before-draw" : step);
              for (const { ask, told, hides, touchesGroups } of ASKS_7C) {
                const k = `${at} · ${ask.kind}`;
                const v = teeSheetChangeAllowed(facts, ask);
                if (step === "completed") {
                  expect(v.ok, `${k}: refused`).toBe(false);
                  if (v.ok) continue;
                  expect(v.says.trim().length, `${k}: in words`).toBeGreaterThan(10);
                  expect(v.says, `${k}: never a correction`).not.toMatch(/committee correction/i);
                  expect(v.wayOut.href, `${k}: completion goes to the dashboard`).toBe("/dashboard");
                  continue;
                }
                const out = published && drawn;
                // A sheet the field is out playing from is corrected, never taken back (the Golf Product Lead, 9 Dec, point 6).
                if (step === "after-scores" && out && hides) {
                  expect(v.ok, `${k}: refused once the round has scores`).toBe(false);
                  if (!v.ok) expect(v.wayOut.href, `${k}: the way out is the sheet itself`).toBe("/foursomes");
                  continue;
                }
                expect(v.ok, `${k}: open`).toBe(true);
                if (!v.ok) continue;
                expect(v.warn, `${k}: said only over a sheet players were sent`).toBe(!out ? null : told ? "told" : hides ? "hidden" : null);
                expect(v.groupsDecide, `${k}: the groups decide in a round with scores`).toBe(step === "after-scores" && touchesGroups);
              }
              // The count the screen says is the notice's own: moving the last player into the first group tells exactly that player
              // (their group's time differs) — and nobody, where there is only the one group.
              const before = sheetOf(n);
              const moved = sheetOf(n);
              if (before.groups.length > 1) {
                const mover = moved.groups[moved.groups.length - 1].playerIds.pop()!;
                moved.groups[0].playerIds.push(mover);
                const lone = moved.groups[moved.groups.length - 1].playerIds.length === 0;
                if (lone) moved.groups.pop();
                expect(toldCount(before, moved), `${at}: one player moved, one player told`).toBe(1);
              } else {
                expect(toldCount(before, moved), `${at}: nobody moved, nobody told`).toBe(0);
              }
            }
          });
        }
      }
    }
  }
});

/**
 * A PLATE'S PLACES BELONG TO THE TIES OF THE MAIN DRAW (12 Dec 2026). It was seeded
 * from the losers known so far, so it was drawn again at every first-round result.
 */
describe("a plate's places belong to the ties of the main draw, at every field size and in any order", () => {
  // The Rules route: a first-round tie puts one player out and a bye nobody, so a draw of n on a
  // sheet of S sends n − S/2 into the plate, and main draw and plate are n − 1 and that less 1 ties.
  const sheet = (n: number) => 2 ** Math.max(1, Math.ceil(Math.log2(n)));
  for (const n of FIELD_SIZES.filter((x) => x >= 2)) {
    it(`${n} players: once two are drawn against each other in the plate, they stay so`, () => {
      const players = field(n);
      const byId = new Map(players.map((p) => [p.id, p]));
      const entrants = n - sheet(n) / 2;
      let seed = n;
      const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
      for (let order = 0; order < 6; order += 1) {
        const winners: Record<string, string> = {};
        const pairs = new Map<string, string>();
        for (;;) {
          const main = buildBracket("winners", players, winners);
          const places = plateField(main, byId);
          expect(places.length).toBe(entrants);
          const plate = buildBracket("consolation", places, winners);
          expect(knockoutProgress(main, plate).total, "every tie is counted from the start").toBe(n - 1 + Math.max(0, entrants - 1));
          for (const m of plate.rounds[0].matches) {
            if (!m.a.playerId || !m.b.playerId) continue;
            const pair = `${m.a.playerId} v ${m.b.playerId}`;
            expect(pairs.get(m.key) ?? pair, `${m.key} moved (n=${n}, order ${order})`).toBe(pair);
            pairs.set(m.key, pair);
          }
          const byes = plate.rounds[0].matches.filter((m) => m.a.bye || m.b.bye).length;
          expect(byes, "a short plate's gaps are byes, and nothing else is").toBe(sheet(entrants) - entrants);
          const open = [main, plate].flatMap((v) => v.rounds[0].matches).filter((m) => m.a.playerId && m.b.playerId && !m.winnerId);
          if (open.length === 0) break;
          const m = open[Math.floor(next() * open.length)];
          winners[m.key] = next() < 0.5 ? m.a.playerId! : m.b.playerId!;
        }
      }
    });
  }
});

/**
 * TAKING A KNOCKOUT RESULT BACK, AT EVERY FIELD SIZE AND IN ANY ORDER (cut 3,
 * 2026-11-14; Rules 3.2a(4) and 3.2b).
 *
 * A knockout's draw is rebuilt from its stored winners by POSITION
 * (`buildBracket`), and a stored winner whose opponent is no longer known is
 * dropped (`claimedWinner`). So taking back, or changing, a result its winner
 * has already played on from takes the LATER result off the draw without a
 * word. `laterTieRefusal` is the rule the server asks before either; this holds
 * it to what actually happens to the other results, both ways:
 *
 *   allowed  ⇒ every other recorded result is still on the rebuilt draw;
 *   refused  ⇒ at least one other recorded result would have left it
 *              (the rule refuses nothing it need not).
 *
 * For one draw at every field size from ONE, and for a main draw with its
 * plate (built as `loadEventState` builds it, from the first round's losers).
 * Results are played in random orders, because an order-dependent rule is the
 * one round-by-round play cannot reach (`a-tie-not-yet-played-is-not-a-bye`).
 */
describe("taking a knockout result back, at every field size and in any order", () => {
  /** A small, repeatable random: the same orders every run. */
  const rand = (seed: number) => () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };

  const build = (players: Player[], winners: Record<string, string>, plate: boolean): Draws => {
    const main = buildBracket("winners", players, winners);
    if (!plate) return [{ label: "", view: main }];
    return [
      { label: "Main draw", view: main },
      { label: "Plate", view: buildBracket("consolation", plateField(main, new Map(players.map((p) => [p.id, p]))), winners) },
    ];
  };

  /** The recorded results that are on the draw, by key. */
  const applied = (draws: Draws, winners: Record<string, string>) => {
    const on = new Map<string, string>();
    for (const { view } of draws) for (const rd of view.rounds) for (const m of rd.matches) {
      if (m.winnerId && winners[m.key] === m.winnerId) on.set(m.key, m.winnerId);
    }
    return on;
  };

  /** Plays `steps` results, one ready tie at a time, in a random order. */
  const play = (players: Player[], plate: boolean, next: () => number, steps: number) => {
    const winners: Record<string, string> = {};
    for (let s = 0; s < steps; s += 1) {
      const ready = build(players, winners, plate)
        .flatMap(({ view }) => view.rounds.flatMap((rd) => rd.matches))
        .filter((m) => m.a.playerId && m.b.playerId && !m.winnerId);
      if (ready.length === 0) break;
      const m = ready[Math.floor(next() * ready.length)];
      winners[m.key] = next() < 0.5 ? m.a.playerId! : m.b.playerId!;
    }
    return winners;
  };

  const cells: Array<{ n: number; plate: boolean }> = [
    ...FIELD_SIZES.map((n) => ({ n, plate: false })),
    ...[4, 5, 8, 12, 16].map((n) => ({ n, plate: true })),
  ];
  for (const { n, plate } of cells) {
    it(`a ${n}-player ${plate ? "draw with a plate" : "draw"}: a result is held exactly when another was built on it`, () => {
      const players = field(n);
      let refusedSeen = 0;
      let allowedSeen = 0;
      for (let order = 0; order < 8; order += 1) {
        const next = rand(order * 7919 + n * 31 + (plate ? 1 : 0));
        const winners = play(players, plate, next, Math.floor(next() * 2 * n) + 1);
        const draws = build(players, winners, plate);
        const before = applied(draws, winners);
        for (const [key, winnerId] of before) {
          const tie = draws.flatMap(({ view }) => view.rounds.flatMap((rd) => rd.matches)).find((m) => m.key === key)!;
          // A first-round bye goes through on its own and is no result to take back.
          if (!tie.a.playerId || !tie.b.playerId) continue;
          const refusal = laterTieRefusal(draws, key, { plate });
          const other = tie.a.playerId === winnerId ? tie.b.playerId : tie.a.playerId;
          for (const after of [
            Object.fromEntries(Object.entries(winners).filter(([k]) => k !== key)), // taken back
            { ...winners, [key]: other }, // changed
          ]) {
            const kept = applied(build(players, after, plate), after);
            const othersKept = [...before].every(([k, w]) => k === key || kept.get(k) === w);
            if (refusal === null) {
              expect(othersKept, `${key} was allowed, and another result left the draw (n=${n}, order ${order})`).toBe(true);
            }
          }
          // Refused only where taking it back WOULD move another result. (A plate is
          // held as a whole once it has a result: the conservative answer, since
          // its field is re-drawn from the losers; that side is not asserted.)
          if (refusal !== null && !plate) {
            const taken = Object.fromEntries(Object.entries(winners).filter(([k]) => k !== key));
            const kept = applied(build(players, taken, plate), taken);
            expect(
              [...before].every(([k, w]) => k === key || kept.get(k) === w),
              `${key} was refused, yet taking it back moves nothing (n=${n}, order ${order}): ${refusal}`,
            ).toBe(false);
          }
          if (refusal !== null) refusedSeen += 1;
          else allowedSeen += 1;
        }
      }
      // Each cell reaches both answers where the field can (a draw of two has one tie).
      if (n >= 4) expect(refusedSeen, "no result was ever held: the cell never reached the case").toBeGreaterThan(0);
      if (n >= 2) expect(allowedSeen).toBeGreaterThan(0);
    });
  }
});

/**
 * AND THE PLAY-OFF FOR THIRD, AT EVERY FIELD SIZE (cut 3 findings, 2026-11-14).
 *
 * The play-off is fed by the semi-finals' LOSERS and stored as a match outside
 * the draw, so the rebuild cannot drop it: changing a semi-final after it was
 * played leaves its result standing between the wrong players. With a play-off
 * made from the semi-finals and played:
 *
 *   allowed  ⇒ after taking the result back or changing it, the semi-finals'
 *              losers are still exactly the play-off's two players;
 *   refused because of the play-off ⇒ they would not be.
 *
 * And with the same play-off NOT played, nothing is refused because of it.
 */
describe("taking a knockout result back, with a play-off for third, at every field size", () => {
  const rand = (seed: number) => () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const losersOf = (players: Player[], winners: Record<string, string>) => {
    const p = resolveThirdPlace(buildBracket("winners", players, winners)).pairing;
    return p ? [p.a.playerId, p.b.playerId].sort().join("|") : "";
  };

  for (const n of FIELD_SIZES.filter((s) => s >= 3)) {
    it(`a ${n}-player draw: a semi-final is held exactly when the decided play-off was made from its loser`, () => {
      const players = field(n);
      let heldSeen = 0;
      for (let order = 0; order < 8; order += 1) {
        const next = rand(order * 104729 + n * 17);
        // Play until both semi-finals are in (or the draw runs out), in a random order.
        const winners: Record<string, string> = {};
        for (let s = 0; s < 4 * n; s += 1) {
          const view = buildBracket("winners", players, winners);
          if (resolveThirdPlace(view).pairing && next() < 0.3) break;
          const ready = view.rounds.flatMap((rd) => rd.matches).filter((m) => m.a.playerId && m.b.playerId && !m.winnerId);
          if (ready.length === 0) break;
          const m = ready[Math.floor(next() * ready.length)];
          winners[m.key] = next() < 0.5 ? m.a.playerId! : m.b.playerId!;
        }
        const view = buildBracket("winners", players, winners);
        const pairing = resolveThirdPlace(view).pairing;
        if (!pairing) continue;
        const playoff = [pairing.a.playerId!, pairing.b.playerId!];
        const draws: Draws = [{ label: "", view }];
        for (const m of view.rounds.flatMap((rd) => rd.matches)) {
          if (!m.winnerId || !m.a.playerId || !m.b.playerId || winners[m.key] !== m.winnerId) continue;
          // Undecided: the play-off holds nothing.
          const free = laterTieRefusal(draws, m.key, { plate: false, thirdPlace: { playerIds: playoff, played: false } });
          expect(free ?? "", `${m.key}: refused for a play-off with no result (n=${n})`).not.toMatch(/^Play-off for third/);

          const refusal = laterTieRefusal(draws, m.key, { plate: false, thirdPlace: { playerIds: playoff, played: true } });
          const other = m.winnerId === m.a.playerId ? m.b.playerId : m.a.playerId;
          const taken = Object.fromEntries(Object.entries(winners).filter(([k]) => k !== m.key));
          const changed = { ...winners, [m.key]: other };
          const same = [taken, changed].map((w) => losersOf(players, w) === [...playoff].sort().join("|"));
          if (refusal === null) {
            expect(same, `${m.key} was allowed, and the play-off no longer holds the semi-finals' losers (n=${n}, order ${order})`).toEqual([true, true]);
          } else if (refusal.startsWith("Play-off for third")) {
            heldSeen += 1;
            expect(same.includes(false), `${m.key} was held for the play-off, yet changing it moves neither loser (n=${n})`).toBe(true);
          }
        }
      }
      if (n >= 4) expect(heldSeen, "no semi-final was ever held for the play-off: the cell never reached the case").toBeGreaterThan(0);
    });
  }
});

/**
 * A SHOTGUN, AT EVERY FIELD SIZE, HOLE COUNT AND GROUP SIZE — INCLUDING THE FIELDS PAST WHAT ONE HOLDS (B103).
 *
 * `startSlots` doubled the groups on a hole as A and B and nothing more, so a field of 148 on eighteen holes (37
 * groups) put the 37th on "1B" with the 19th: two groups, one label, and a starter sending two foursomes to
 * the same tee as if they were one. The Golf Pro's ruling (22 Nov): past 144 is not normal play, so a further
 * group takes the next letter (C, D …) and the secretary is WARNED, never refused.
 *
 * Invariants, true in every cell (Rule 5.3a: a group starts at its own place and time, so a place that names two
 * groups names neither):
 *  - every label (hole + letter) is unique;
 *  - every player is in exactly one group;
 *  - holes used are 1..n, and a letter appears only where the field outgrows the course;
 *  - the warning is given exactly when the field is more than two groups of four a hole.
 */
describe("a shotgun, at every field size, hole count and group size", () => {
  const fields = [1, 2, 8, 18, 19, 36, 37, 72, 73, 144, 145, 148, 150, 288, 289];
  for (const holes of [9, 18] as const) {
    for (const size of [2, 3, 4]) {
      for (const n of fields) {
        it(`${n} players in groups of ${size} on ${holes} holes: every label is its own, every player in one group`, () => {
          const players = Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, name: `Zed ${i + 1}`, handicap: i % 30 })) as Player[];
          const groups = formGroups(players, "random", { mode: "perFlight", value: size });
          const slots = startSlots(groups, "shotgun", { holes });

          expect(slots.length).toBe(groups.length);
          const labels = slots.map((s) => `${s.startHole}${s.half ?? ""}`);
          expect(new Set(labels).size, `a start label appears twice with ${groups.length} groups on ${holes} holes`).toBe(labels.length);

          const placed = groups.flatMap((g) => g.playerIds);
          expect(placed.length).toBe(n);
          expect(new Set(placed).size, "a player is in two groups").toBe(n);

          for (const s of slots) {
            expect(s.startHole).toBeGreaterThanOrEqual(1);
            expect(s.startHole).toBeLessThanOrEqual(holes);
          }
          // A letter only where the course is outgrown, and then on every group (so "1" is never confused with "1A").
          expect(slots.some((s) => s.half !== undefined)).toBe(groups.length > holes);
          if (groups.length > holes) expect(slots.every((s) => s.half !== undefined)).toBe(true);
          // The third group on a hole is C: the label past two is never B again.
          if (groups.length > holes * 2) expect(slots.some((s) => s.half === "C")).toBe(true);

          // Even spread: no hole gets a letter until every hole has the one before it (no C before every hole has A and B).
          const countOf = (letter: string) => slots.filter((s) => s.half === letter).length;
          for (const [prev, next] of [["A", "B"], ["B", "C"], ["C", "D"]]) {
            if (countOf(next) > 0) expect(countOf(prev), `${next} before every hole had its ${prev}`).toBe(holes);
          }

          // The warning is measured from the groups the draw made: given when any hole gets a third group, and says how many.
          const warning = shotgunOverWarning(groups.length, holes, n);
          expect(warning !== "").toBe(groups.length > holes * 2);
          if (warning) {
            const thirds = Math.min(holes, groups.length - holes * 2);
            expect(warning).toContain(`${thirds} ${thirds === 1 ? "hole" : "holes"} will have a third group`);
            expect(countOf("C") + countOf("D") + countOf("E")).toBeGreaterThanOrEqual(thirds);
          }
        });
      }
    }
  }
});

describe("stroke allocation: every playing handicap on every valid card, and no card without an index", () => {
  // Rules of Handicapping 6.2, worked by hand: a playing handicap H on N holes gives floor(H/N) strokes on every hole
  // plus one more on the holes whose stroke index is <= H mod N; so the strokes dealt sum to H, and no hole differs
  // from another by more than one. A plus handicap gives strokes back on the easiest holes, summing to |H|.
  for (const holes of [9, 18] as const) {
    const index = Array.from({ length: holes }, (_, i) => i + 1);
    for (let ph = -5; ph <= 54; ph += 1) {
      it(`${holes} holes, playing handicap ${ph}: the allocation sums to ${ph}`, () => {
        const dealt = index.map((si) => holeStrokesReceived(ph, si, holes));
        expect(dealt.reduce((a, b) => a + b, 0)).toBe(ph);
        expect(Math.max(...dealt) - Math.min(...dealt)).toBeLessThanOrEqual(1);
        if (ph > 0) {
          // The hardest holes get the extra stroke first: the allocation never rises with the index.
          for (let i = 1; i < holes; i += 1) expect(dealt[i]).toBeLessThanOrEqual(dealt[i - 1]);
        }
      });
    }
    it(`${holes} holes: an all-zero (missing) index deals nothing to any handicap, and an index off the card is refused`, () => {
      for (let ph = -5; ph <= 54; ph += 1) {
        expect(index.map(() => holeStrokesReceived(ph, 0, holes)).reduce((a, b) => a + b, 0)).toBe(0);
      }
      expect(holeStrokesReceived(10, holes + 1, holes)).toBe(0);
      expect(holeStrokesReceived(10, -1, holes)).toBe(0);
    });
  }
});

describe("a nine-hole card played as eighteen, at every playing handicap, on every shape of nine's index (S6)", () => {
  // Rules of Handicapping, Appendix E, and the R&A / USGA stroke index guidance (Golf Pro, 6 Dec 2026): strokes are
  // spread evenly across the two nines, odd indexes on one and even on the other — a hole whose nine-hole index is k
  // is 2k - 1 on loop one and 2k on loop two. So the SAME hole on its two loops differs by at most one stroke, loop one
  // never has fewer, and the loops hold ceil(H/2) and floor(H/2) of a playing handicap H (a plus figure too: plus 1
  // gives its stroke back on loop two). The old `[k, k + 9]` put indexes 1-9 all on loop one: off 9, nine and none.
  const nines: { label: string; strokeIndex: number[] }[] = [
    { label: "index in hole order", strokeIndex: [1, 2, 3, 4, 5, 6, 7, 8, 9] },
    { label: "index out of hole order", strokeIndex: [5, 9, 1, 3, 7, 8, 2, 4, 6] },
    { label: "one half of an eighteen's numbers", strokeIndex: [2, 18, 10, 6, 14, 4, 16, 8, 12] },
  ];
  for (const nine of nines) {
    it(`${nine.label}: the two loops split every playing handicap from plus 5 to 54 evenly, hole by hole`, () => {
      const card = cardForStage({ name: "zz-s6", pars: new Array(9).fill(4), yards: [], strokeIndex: nine.strokeIndex }, { holes: 18, nine: "full" });
      expect([...card.strokeIndex].sort((a, b) => a - b)).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));
      for (let ph = -5; ph <= 54; ph += 1) {
        const dealt = card.strokeIndex.map((si) => holeStrokesReceived(ph, si, 18));
        const one = dealt.slice(0, 9);
        const two = dealt.slice(9, 18);
        expect(one.reduce((a, b) => a + b, 0), `PH ${ph}, loop one`).toBe(Math.ceil(ph / 2) || 0);
        expect(two.reduce((a, b) => a + b, 0), `PH ${ph}, loop two`).toBe(Math.floor(ph / 2));
        for (let h = 0; h < 9; h += 1) {
          expect(one[h] - two[h], `PH ${ph}, hole ${h + 1}`).toBeGreaterThanOrEqual(0);
          expect(one[h] - two[h], `PH ${ph}, hole ${h + 1}`).toBeLessThanOrEqual(1);
        }
      }
    });
  }
});

describe("stroke allocation through cardForStage: a missing index is never invented by the nine narrowing", () => {
  // A card with no index (all zeros) on every round shape: 18 holes, either nine of an 18-hole card, and a nine-hole
  // card played as 18. By the Rules (6.2) a stroke goes on a hole by its stroke index; no index, no strokes.
  const shapes: { label: string; length: 9 | 18; stage: { holes: number; nine: string } }[] = [
    { label: "18-hole card, 18 holes", length: 18, stage: { holes: 18, nine: "full" } },
    { label: "18-hole card, front nine", length: 18, stage: { holes: 9, nine: "front" } },
    { label: "18-hole card, back nine", length: 18, stage: { holes: 9, nine: "back" } },
    { label: "nine-hole card, 9 holes", length: 9, stage: { holes: 9, nine: "full" } },
    { label: "nine-hole card, played as 18", length: 9, stage: { holes: 18, nine: "full" } },
  ];
  for (const s of shapes) {
    it(`${s.label}: all-zero index deals nothing at any handicap`, () => {
      const card = cardForStage(
        { name: "zz", pars: new Array(s.length).fill(4), yards: [], strokeIndex: new Array(s.length).fill(0) },
        s.stage,
      );
      for (let ph = -5; ph <= 54; ph += 1) {
        const total = card.strokeIndex.reduce((sum, si) => sum + holeStrokesReceived(ph, si, s.stage.holes), 0);
        expect(total, `PH ${ph}`).toBe(0);
      }
    });
  }
});

/**
 * J20: A BEST BALL SIDE'S ALLOWANCE, FOR EVERY SHAPE A ROUND CAN HOLD (sides of 2 to 4, best 1 to 4,
 * stroke play and match), against the Rules of Handicapping, Appendix C (R&A current table, checked
 * 8 Dec 2026, with the 2020 text):
 *
 *   stroke play   best 1 of 4  75   best 2 of 4  85   best 3 of 4  100   all 4 of 4  100
 *                 four-ball (a pair's better ball)  85
 *   match play    four-ball  90
 *
 * Every other shape (a side of three, a pair counting both, any side but a better-ball pair in a match)
 * has NO row: the figure is a club convention and must be said as one (J20). Its FIGURE is the Golf
 * Product Lead's (9 Dec 2026):
 *
 *   every ball counting (2 of 2, 3 of 3; 4 of 4 in a match)   100   nothing is picked, so nothing is cut;
 *                                                                   both every-ball rows the table has ever
 *                                                                   carried say 100 ("All 4 of 4"; the 2020
 *                                                                   text's "Total score of 2" match play)
 *   a three counting 1 or 2 at stroke play                     85
 *   any side but a better-ball pair in a match, not all count  90
 *
 * The 2020 "total of 2, match play, 100" is still not CITED as the Rules' until the 2024 text is read
 * (deferred register, J20): the pair counting both in a match plays 100 as a convention.
 *
 * The worked example is the allowance check's (8 Dec 2026), by a route the code does not take: whole
 * numbers in 1,130ths. Tees Course Rating 71.2, Slope 125, par 72, one tee for all (no par strokes).
 * Course Handicap x 1130 = (index in tenths) x 125 + (712 - 720) x 113 = tenths x 125 - 904:
 *
 *   8.4   84 x 125 - 904 =  9,596   (8.4920)
 *   14.7 147 x 125 - 904 = 17,471  (15.4611)
 *   21.3 213 x 125 - 904 = 25,721  (22.7619)
 *   27.9 279 x 125 - 904 = 33,971  (30.0628)
 *
 * Playing handicap = nearest(n x pct / 113,000), a half up (6.2a: allowance of the exact figure, rounded once):
 *
 *   100%:  8.49 ->  8   15.46 -> 15   22.76 -> 23   30.06 -> 30     total 76
 *    85%:  7.22 ->  7   13.14 -> 13   19.35 -> 19   25.55 -> 26     total 65
 *    75%:  6.37 ->  6   11.60 -> 12   17.07 -> 17   22.55 -> 23
 *
 * Best 3 of 4 is 100%: 8, 15, 23, 30. The old one figure, 85%, gave 7, 13, 19, 26 — eleven strokes short
 * over the side when every ball counts. And rounded FIRST, 85% of 23 is 19.55 -> 20, not 19, so a cell
 * that rounded twice is told apart too.
 */
describe("J20: a Best Ball side's allowance, every side size x count x round kind, against Appendix C", () => {
  const ROWS: Record<string, number> = { "stroke 4/1": 75, "stroke 4/2": 85, "stroke 4/3": 100, "stroke 4/4": 100, "stroke 2/1": 85, "match 2/1": 90 };
  /** No row in the table: the club convention's figure, by the 9 Dec ruling. Every key not in ROWS is here. */
  const CONVENTION: Record<string, number> = {
    "stroke 2/2": 100, "stroke 3/3": 100, "match 2/2": 100, "match 3/3": 100, "match 4/4": 100,
    "stroke 3/1": 85, "stroke 3/2": 85,
    "match 3/1": 90, "match 3/2": 90, "match 4/1": 90, "match 4/2": 90, "match 4/3": 90,
  };
  const nearest = (n: number, d: number) => Math.floor((2 * n + d) / (2 * d));
  const n1130 = (index: number) => Math.round(index * 10) * 125 - 904;
  const INDEXES = [8.4, 14.7, 21.3, 27.9];
  const TEE = { courseRating: 71.2, slopeRating: 125, par: 72 };

  for (const kind of ["stroke", "match"] as const) {
    for (const size of [2, 3, 4]) {
      for (let count = 1; count <= 4; count += 1) {
        const counting = Math.min(count, size);
        const key = `${kind} ${size}/${counting}`;
        it(`${key}${count > size ? ` (asked ${count})` : ""}: ${key in ROWS ? `${ROWS[key]}%, the Rules'` : `no row: ${CONVENTION[key]}%, club convention`}`, () => {
          const got = bestBallAllowance(size, count, kind === "match");
          if (key in ROWS) {
            expect(got).toEqual({ pct: ROWS[key], rules: true });
          } else {
            // No row: never claimed as the Rules'; the figure is the ruling's convention.
            expect(key in CONVENTION, `${key} has no expected figure`).toBe(true);
            expect(got).toEqual({ pct: CONVENTION[key], rules: false });
          }
        });
      }
    }
  }

  it("CONTROL: the exact course handicaps in 1,130ths agree with the app's decimal figure", () => {
    for (const index of INDEXES) expect(courseHandicapExact(index, TEE) * 1130).toBeCloseTo(n1130(index), 6);
  });

  const playsOffEach = (countBest: number) => {
    const ids = INDEXES.map((_, i) => `zz-p${i + 1}`);
    const figures = bestBallSideAllowances(
      { format: "Best Ball", type: "Stroke Play Round", countBest },
      [ids.map((playerId) => ({ playerId, withdrawn: false }))],
      false,
    );
    return INDEXES.map((index, i) => {
      const exact = courseHandicapExact(index, TEE);
      return playingHandicapInRound(
        { format: "Best Ball", type: "Stroke Play Round", scoringBasis: "net", handicapAllowance: 0 },
        { sideAllowance: figures.get(ids[i]) ?? null },
        { whole: Math.round(exact), exact, parStrokes: 0 },
      );
    });
  };
  const byHand = (pct: number) => INDEXES.map((index) => nearest(n1130(index) * pct, 113_000));

  it("the check's example, best 3 of 4: 8, 15, 23, 30 at 100%, not 85%'s 7, 13, 19, 26", () => {
    expect(byHand(100)).toEqual([8, 15, 23, 30]);
    expect(byHand(85)).toEqual([7, 13, 19, 26]);
    expect(playsOffEach(3)).toEqual([8, 15, 23, 30]);
    // When every ball counts the side's whole difference is 76 - 65 = 11 strokes.
    expect(playsOffEach(4).reduce((a, b) => a + b, 0) - byHand(85).reduce((a, b) => a + b, 0)).toBe(11);
  });

  it("the same side at best 1 of 4 is 75%: 6, 12, 17, 23; at best 2 of 4, 85%: 7, 13, 19, 26", () => {
    expect(byHand(75)).toEqual([6, 12, 17, 23]);
    expect(playsOffEach(1)).toEqual([6, 12, 17, 23]);
    expect(playsOffEach(2)).toEqual([7, 13, 19, 26]);
  });

  it("CONTROL: rounded first, the 21.3 player is 20 at 85%, so a figure rounded twice would be seen", () => {
    expect(nearest(nearest(n1130(21.3), 1130) * 85, 100)).toBe(20);
    expect(byHand(85)[2]).toBe(19);
  });

  it("INVARIANT: at stroke play a side of four never plays at less as more of its balls count", () => {
    const figures = [1, 2, 3, 4].map((n) => bestBallAllowance(4, n, false).pct);
    for (let i = 1; i < figures.length; i += 1) expect(figures[i]).toBeGreaterThanOrEqual(figures[i - 1]);
  });

  it("INVARIANT: in one round a smaller side never plays at less than a bigger one (fewer balls, never fewer strokes)", () => {
    for (const match of [false, true]) {
      for (let count = 1; count <= 4; count += 1) {
        for (const [small, big] of [[2, 3], [2, 4], [3, 4]]) {
          expect(
            bestBallAllowance(small, count, match).pct,
            `${match ? "match" : "stroke"}, best ${count}: a side of ${small} against a side of ${big}`,
          ).toBeGreaterThanOrEqual(bestBallAllowance(big, count, match).pct);
        }
      }
    }
  });

  it("INVARIANT: a side counting every ball plays 100, whatever its size and whatever the round", () => {
    for (const match of [false, true]) for (const size of [2, 3, 4]) expect(bestBallAllowance(size, size, match).pct).toBe(100);
  });

  /**
   * THE RULING'S WORKED CELL, BY HAND: a best-3 round drawn 4 / 4 / 3, and the 21.3 player on each side.
   * 21.3 is 213 tenths; 213 x 125 - 904 = 25,721 1,130ths (22.7619).
   *   the fours count 3 of 4: Appendix C's best 3 of 4, 100%  -> nearest(25,721 x 100 / 113,000) = 22.76 -> 23
   *   the three counts 3 of 3, every ball: convention 100%    -> 23
   * At J20's 85 the three's 21.3 would have played 19.35 -> 19: four strokes fewer than the same player on a
   * four, in the same round, for a side with fewer balls.
   */
  it("the ruling's worked cell: best 3, sides 4 / 4 / 3, index 21.3 plays 23 on every side", () => {
    const sides = [4, 4, 3].map((n, s) => Array.from({ length: n }, (_, i) => ({ playerId: `zz-s${s}p${i}`, withdrawn: false })));
    const figures = bestBallSideAllowances({ format: "Best Ball", type: "Stroke Play Round", countBest: 3 }, sides, false);
    const exact = courseHandicapExact(21.3, TEE);
    expect(nearest(n1130(21.3) * 100, 113_000)).toBe(23);
    expect(nearest(n1130(21.3) * 85, 113_000)).toBe(19);
    for (const side of sides) {
      const playsOff = playingHandicapInRound(
        { format: "Best Ball", type: "Stroke Play Round", scoringBasis: "net", handicapAllowance: 0 },
        { sideAllowance: figures.get(side[0].playerId) ?? null },
        { whole: Math.round(exact), exact, parStrokes: 0 },
      );
      expect(playsOff, `a side of ${side.length}`).toBe(23);
    }
  });

  /**
   * A PAIR COUNTING BOTH, by hand, off the same tees: 100% of each exact figure, 8, 15, 23, 30 (above). At
   * J20's 85 they would have been 7, 13, 19, 26. In a match the same: the pair counting both plays 100.
   */
  it("a pair counting both plays 100 at stroke play and in a match: 8.4 -> 8 and 27.9 -> 30", () => {
    for (const type of ["Stroke Play Round", "Match Play Round"]) {
      const ids = ["zz-a", "zz-b"];
      const figures = bestBallSideAllowances({ format: "Best Ball", type, countBest: 2 }, [ids.map((playerId) => ({ playerId, withdrawn: false }))], false);
      const got = [8.4, 27.9].map((index, i) => {
        const exact = courseHandicapExact(index, TEE);
        return playingHandicapInRound(
          { format: "Best Ball", type, scoringBasis: "net", handicapAllowance: 0 },
          { sideAllowance: figures.get(ids[i]) ?? null },
          { whole: Math.round(exact), exact, parStrokes: 0 },
        );
      });
      expect(got, type).toEqual([nearest(n1130(8.4) * 100, 113_000), nearest(n1130(27.9) * 100, 113_000)]);
      expect(got, type).toEqual([8, 30]);
    }
  });
});

describe("nine-hole rounds: the half index is rounded to a tenth before the slope (Rule 6.1b)", () => {
  // Rules of Handicapping 6.1b: over nine holes the Course Handicap is (Handicap Index / 2, rounded to the nearest
  // tenth) x Slope / 113 + (9-hole rating - 9-hole par), rounded to a whole number as the final step (6.2a). Worked in
  // whole numbers: an index is t tenths; its half is t / 2 when t is even and (t + 1) / 2 when odd (.05 towards the
  // larger number, as 5.1c rounds a plus figure); the course handicap is then an exact count of 2,260ths of a stroke.
  // Only an ODD-tenth index can tell this from a plain half, so the sweep walks odd tenths only, and the Golf Pro's
  // four rulings (6 Dec 2026, C2) are pinned by name: each is a stroke below the Rule with the half left unrounded.
  const nineRule = (t: number, tee: { courseRating: number; slopeRating: number; par: number }, pct: number) => {
    const half = t % 2 === 0 ? t / 2 : (t + 1) / 2;
    const n = (2 * half * tee.slopeRating + (Math.round(tee.courseRating * 10) - 10 * tee.par) * 113) * pct;
    return Math.floor((2 * n + 226_000) / 452_000);
  };
  const SETS = {
    short: { courseRating: 69.4, slopeRating: 124, par: 72 },
    standard: { courseRating: 71.0, slopeRating: 113, par: 72 },
  };
  const ninePlays = (index: number, set: keyof typeof SETS, pct: number) => {
    const tees = new Map([["t", { ...SETS[set], courseId: "c" }]]);
    const map = courseHandicapMap([{ id: "p", handicap: index, flightTeeId: null }], tees, "t", 9, "one");
    return playingHandicapFrom(map.exact("p")!, pct);
  };

  it("the four rulings: 10.5 plays 5, 9.9 plays 5, 12.5 at 95% plays 6, plus 2.1 plays plus 1", () => {
    expect(ninePlays(10.5, "short", 100)).toBe(5);
    expect(ninePlays(9.9, "standard", 100)).toBe(5);
    expect(ninePlays(12.5, "standard", 95)).toBe(6);
    expect(ninePlays(-2.1, "standard", 100)).toBe(-1);
  });

  for (const set of Object.keys(SETS) as (keyof typeof SETS)[]) {
    for (const pct of [100, 95]) {
      it(`${set} tees at ${pct}%: every odd-tenth index from plus 4.9 to 53.9 plays what the Rule says`, () => {
        const wrong: string[] = [];
        for (let t = -49; t <= 539; t += 2) {
          const got = ninePlays(t / 10, set, pct);
          const want = nineRule(t, SETS[set], pct);
          if (got !== want) wrong.push(`${t / 10}: ${got}, Rule ${want}`);
        }
        expect(wrong.slice(0, 10)).toEqual([]);
      });
    }
  }
});

describe("a course the entry gate calls a card is a card the scorer reads (C2, F-1463-1)", () => {
  // By the Rules, a card for scoring is a par for every hole AND a stroke index for every hole: par alone gives a gross
  // total and nothing to allocate strokes on (Rules of Handicapping 6.2). Worked here by an oracle that does not call
  // the code: a card is two JSON lists of 9 or 18 numbers, and the entry screen may say "known" only when one exists.
  const full18 = (n: number) => JSON.stringify(Array.from({ length: 18 }, (_, i) => i + n));
  const parsOnly = { pars: JSON.stringify(new Array(18).fill(4)), strokeIndex: "", yards: "" };
  const fullCard = { pars: JSON.stringify(new Array(18).fill(4)), strokeIndex: full18(1), yards: "" };
  const nothing = { pars: "", strokeIndex: "", yards: "" };
  const indexOnly = { pars: "", strokeIndex: full18(1), yards: "" };
  const refs = { none: null, fullCard, parsOnly, nothing, indexOnly };
  const customs = {
    full: { customPars: fullCard.pars, customStrokeIndex: fullCard.strokeIndex },
    parsOnly: { customPars: parsOnly.pars, customStrokeIndex: "" },
    empty: { customPars: "", customStrokeIndex: "" },
  };
  const holesOf = (json: string) => {
    try {
      const a = JSON.parse(json);
      return Array.isArray(a) && (a.length === 9 || a.length === 18) ? a.length : 0;
    } catch {
      return 0;
    }
  };
  let cells = 0;
  for (const [refName, ref] of Object.entries(refs)) {
    for (const [cName, custom] of Object.entries(customs)) {
      it(`courseRef ${refName}, own card ${cName}: "known" only when a full card exists, and then it scores on real pars`, () => {
        cells += 1;
        const event = {
          course: "zz-cell",
          city: "",
          customYards: "",
          ...custom,
          courseRef: ref ? { id: "zz", name: "zz-ref", city: "", ...ref } : null,
        } as unknown as EventCourseFields;
        const refCard = !!ref && holesOf(ref.pars) > 0 && holesOf(ref.strokeIndex) > 0;
        const ownCard = holesOf(custom.customPars) > 0 && holesOf(custom.customStrokeIndex) > 0;
        const known = hasCourseData(event);
        expect(known).toBe(refCard || ownCard);
        const course = resolveCourse(event);
        // The gate and the scorer agree: never "known" with par 0 / stroke index 18 behind it, never "unknown" with a card.
        expect(course.pars.length > 0 && course.strokeIndex.length === course.pars.length).toBe(known);
      });
    }
  }
  it("CONTROL: the cell reaches the pars-only courseRef that used to say yes and every combination", () => {
    expect(Object.keys(refs).length * Object.keys(customs).length).toBe(15);
    expect(cells).toBe(15);
  });
});

describe("cell: a team side on a damaged card (P44-B1b)", () => {
  // Par 4 throughout, index 1..18 in order, the 16th hole's index stored as 0 (none); gross 5 a hole.
  const PARS = new Array(18).fill(4);
  const SI_BLANK = Array.from({ length: 18 }, (_, i) => (i === 15 ? 0 : i + 1));
  const SI_FULL = Array.from({ length: 18 }, (_, i) => i + 1);
  const FIVES = new Array(18).fill(5);
  let cells = 0;
  for (let ph = -5; ph <= 54; ph += 1) {
    it(`single ball off ${ph}: a finished round nets gross less the handicap; part-way, the net is unknown iff a returned hole cannot be priced`, () => {
      cells += 1;
      // By hand: over the whole ring the strokes dealt add up to the playing handicap wherever they fall.
      const done = singleBallTeamCard(FIVES, PARS, ph, SI_BLANK);
      expect(done.netTotal).toBe(90 - ph);
      expect(done.netKnown).toBe(true);
      // Part-way through the 15th: the blank hole (the 16th) is not in, so the net is known.
      expect(singleBallTeamCard(FIVES.slice(0, 15), PARS, ph, SI_BLANK).netKnown).toBe(true);
      // Part-way through the 17th: the blank hole is in. Unknown unless nobody is dealt a stroke.
      const part = singleBallTeamCard(FIVES.slice(0, 17), PARS, ph, SI_BLANK);
      expect(part.netKnown).toBe(ph === 0);
      // The hole with no index adds nothing to the points, and the whole card says it cannot count them.
      expect(part.holes[15].points).toBe(ph === 0 ? 2 - (5 - 4) : 0);
      expect(part.pointsKnown).toBe(ph === 0);
      // The same round on a whole card is known throughout.
      const whole = singleBallTeamCard(FIVES.slice(0, 17), PARS, ph, SI_FULL);
      expect(whole.netKnown && whole.pointsKnown && whole.parKnown).toBe(true);
    });
  }
  for (const ch of [-4.6, 0, 3.4, 12.5, 26.7, 41.2]) {
    it(`four-ball, course handicap ${ch}: a gross round's order and countback ignore a missing index; a net round never counts an unscored hole`, () => {
      cells += 1;
      const members = [
        { playerId: "a", strokes: FIVES, courseHandicap: ch },
        { playerId: "b", strokes: FIVES.map((g, i) => g + (i % 3)), courseHandicap: 0 },
      ];
      const whole = aggregateTeamCard(members, PARS, SI_FULL, 85, 1, "gross");
      const damaged = aggregateTeamCard(members, PARS, SI_BLANK, 85, 1, "gross");
      // The gross is nobody's strokes: hole by hole and in total, a missing index changes none of it.
      expect(damaged.holes.map((h) => h.gross)).toEqual(whole.holes.map((h) => h.gross));
      expect(damaged.grossTotal).toBe(whole.grossTotal);
      expect(damaged.toPar).toBe(whole.toPar);
      expect(damaged.parKnown).toBe(true);
      // A net round: the unscored hole adds nothing and the side's net is unknown (unless nobody is dealt a stroke there).
      const net = aggregateTeamCard(members, PARS, SI_BLANK, 85, 1, "net");
      // By hand: a ball off a non-zero figure is dealt strokes that cannot be placed on the blank hole, so on a
      // NET round the best ball cannot be chosen there and the hole is not scored; off scratch both are known.
      const priced = Math.round(ch * 0.85) === 0; // the partner is off scratch, so is always priced
      expect(net.holes[15].net === null).toBe(!priced);
      expect(net.netKnown).toBe(priced);
      expect(net.holes[15].points === 0 || net.holes[15].net !== null).toBe(true);
    });
  }
  it("CONTROL: the cell reached every handicap and every course handicap", () => {
    expect(cells).toBe(60 + 6);
  });
});

// ── Skins and a pick-up (S4, Golf Pro 6 Dec 2026) ───────────────────────────
// A skin goes to the low score among the players who HOLE OUT. A blank is "not
// yet" while the round is open and "no score" once it is closed. Worked by hand,
// not by the code: three players, gross skins, 4 holes, a 1000-cent stake each.
//   H1  A4 B5 C6            A wins 1.
//   H2  A -  B -  C4        C holes out alone: C wins 1.
//   H3  nobody holes out    carries; worth 2 at H4.
//   H4  A4 B -  C -         A wins the hole and the carry: 2.
//   A 1+2 = 3 skins, B 0, C 1: weights 3:0:1 over a 3000 pot = 2250 / 0 / 750.
// Live, a hole with one score is "in progress" and nothing carries: A holds H1 only.
import { playSkins } from "@/lib/domain/skins";
import { potsOnNewHoles, scopeRange, skinsPot, holesUnplayedIn } from "@/lib/domain/skins-pot";
import { cardPoints, pickedUpHoles } from "@/lib/domain/card-points";
import { cardGrossTotal } from "@/lib/domain/card-gross";

describe("matrix: skins with a pick-up", () => {
  const cards = {
    A: [4, null, null, 4],
    B: [5, null, null, null],
    C: [6, 4, null, null],
  } as Record<string, (number | null)[]>;
  const field = Object.entries(cards).map(([playerId, strokes]) => ({ playerId, strokes, courseHandicap: 0 }));
  const ids = ["A", "B", "C"];
  const skinsOf = (o: ReturnType<typeof playSkins>, id: string) => o.standings.find((s) => s.playerId === id)!.skins;

  it("a lone finisher wins the hole, with the carry, once the round is closed", () => {
    const o = playSkins(field, 4, { net: false, settled: true });
    expect(skinsOf(o, "A")).toBe(3);
    expect(skinsOf(o, "B")).toBe(0);
    expect(skinsOf(o, "C")).toBe(1);
    expect(o.holes.map((h) => [h.hole, h.playerId, h.value])).toEqual([[1, "A", 1], [2, "C", 1], [3, null, 1], [4, "A", 2]]);
    expect(o.unclaimed).toBe(0);
  });

  it("everyone picking up carries the hole; holes after the last anybody played are not holes", () => {
    const o = playSkins(
      [{ playerId: "A", strokes: [4, null, null, null], courseHandicap: 0 }, { playerId: "B", strokes: [5, null, null, null], courseHandicap: 0 }],
      4,
      { net: false, settled: true },
    );
    expect(o.holes.map((h) => h.hole)).toEqual([1]);
    expect(o.unclaimed).toBe(0);
  });

  it("a blank on a closed round settles; on a live round it does not", () => {
    const closed = skinsPot(playSkins(field, 4, { net: false, settled: true }), 1000, ids, 0);
    expect(closed.provisional).toBe(false);
    expect(closed.shares.map((s) => s.wonCents)).toEqual([2250, 0, 750]);
    const live = playSkins(field, 4, { net: false });
    expect(skinsOf(live, "A")).toBe(1);
    expect(skinsOf(live, "C")).toBe(0);
    expect(skinsPot(live, 1000, ids, holesUnplayedIn(Object.values(cards), 4)).provisional).toBe(true);
  });

  it("a Stableford pick-up is no score: it neither beats a worse score nor halves a skin", () => {
    // Par 4, playing handicap 0: net double bogey is 6. B picked up (6), A holed out in 7.
    const pars = [4];
    const up = (s: number | null) => pickedUpHoles([s], pars, [1], 0, 1, [null], "standard")[0];
    expect(up(6)).toBe(true);
    expect(up(7)).toBe(false);
    const asPlayed = (s: number | null) => (up(s) ? null : s);
    const o = playSkins(
      [{ playerId: "A", strokes: [asPlayed(7)], courseHandicap: 0 }, { playerId: "B", strokes: [asPlayed(6)], courseHandicap: 0 }],
      1,
      { net: false, settled: true },
    );
    expect(skinsOf(o, "A")).toBe(1);
    expect(skinsOf(o, "B")).toBe(0);
    // The pick-up left in is the fault: B's 6 would have taken the skin off A's 7.
    const left = playSkins(
      [{ playerId: "A", strokes: [7], courseHandicap: 0 }, { playerId: "B", strokes: [6], courseHandicap: 0 }],
      1,
      { net: false, settled: true },
    );
    expect(skinsOf(left, "B")).toBe(1);
  });

  // A063. One par 4, playing handicap 0, gross, round closed; the three cards read 6, 6, 7. The pick-up figure is 6.
  // The skin goes to the low score among the players who HOLE OUT, so which 6 was holed decides it. Every way the
  // two 6s can be said, worked by hand (H holed, P picked up, - nothing said, which reads from the figure as P):
  //   A H, B H: 6 and 6 halve, it carries.    A H, B P or -: A's 6 is alone and lowest, A wins.
  //   A P or -, B H: B wins.                  neither holed: C's 7 is the only score, C wins.
  const SAID = { H: false, P: true, "-": null } as const;
  type Word = keyof typeof SAID;
  const byHand = (a: Word, b: Word): string | null => (a === "H" && b === "H" ? null : a === "H" ? "A" : b === "H" ? "B" : "C");
  for (const a of ["H", "P", "-"] as const) {
    for (const b of ["H", "P", "-"] as const) {
      it(`two 6s and a 7 with A ${a} and B ${b}: the skin goes to ${byHand(a, b) ?? "nobody, it carries"}`, () => {
        const card = (playerId: string, figure: number, word: Word) => {
          const picked = pickedUpHoles([figure], [4], [1], 0, 1, [SAID[word]], "standard")[0];
          return { playerId, strokes: [picked ? null : figure], courseHandicap: 0 };
        };
        const o = playSkins([card("A", 6, a), card("B", 6, b), card("C", 7, "H")], 1, { net: false, settled: true });
        expect(o.holes).toHaveLength(1);
        expect(o.holes[0].playerId).toBe(byHand(a, b));
        expect(o.holes[0].carried).toBe(byHand(a, b) === null);
      });
    }
  }

  // N-PK2: the same three words on both Stableford tables, for a 5, a 6 and a 7 on that par 4. By hand (Rule 21.1b):
  //   picked up: 0 on the standard table, -3 on the Modified one, whatever the figure.
  //   holed: 5 is 1 and -1; 6 and 7 are 0 and -3. Nothing said: as holed, but standard's 6, its pick-up figure, is 0 too.
  const POINTS = { standard: { 5: 1, 6: 0, 7: 0 }, modified: { 5: -1, 6: -3, 7: -3 } } as const;
  for (const table of ["standard", "modified"] as const) {
    for (const figure of [5, 6, 7] as const) {
      for (const word of ["H", "P", "-"] as const) {
        const want = word === "P" ? (table === "standard" ? 0 : -3) : POINTS[table][figure];
        it(`${table} Stableford, a ${figure} on the par 4 said ${word}: ${want}`, () => {
          const picked = pickedUpHoles([figure], [4], [1], 0, 1, [SAID[word]], table);
          expect(cardPoints([figure], [4], [1], [0], 0, 1, table, { pickedUp: picked, over: false })).toBe(want);
        });
      }
    }
  }

  // Golf ruling 6. The same 5, 6 and 7, said each way, as a card's gross total. By hand: a stroke play score needs the ball
  // holed (Rule 3.3c), so only P has none; "-" is read from the figure, and only the standard table's 6 is its pick-up
  // figure. On a round won on strokes nobody picks up (table null): the figure stands whatever was said.
  for (const table of ["standard", "modified", null] as const) {
    for (const figure of [5, 6, 7] as const) {
      for (const word of ["H", "P", "-"] as const) {
        const up = table !== null && (word === "P" || (word === "-" && table === "standard" && figure === 6));
        it(`${table ?? "stroke play"}: a 3 and a ${figure} said ${word} is ${up ? "no gross total" : 3 + figure} gross`, () => {
          const pickedUp = pickedUpHoles([3, figure], [4, 4], [1, 2], 0, 2, [false, SAID[word]], table);
          expect(cardGrossTotal({ strokes: [3, figure], pickedUp, holes: 2 })).toEqual(up ? null : { total: 3 + figure, holed: 2 });
        });
      }
    }
  }
});

/**
 * A SEEDED FINAL NEVER TAKES A PLAYER FROM AN UNSETTLED TIE, AND NEVER FILLS
 * BEFORE EVERY CARD FEEDING IT IS FINAL (#1641, #1650).
 *
 * Worked from the Rules, not from the code:
 *   - Rule 3.3b: a score does not exist for the competition until the card is
 *     returned; Rule 20.2e(2): once the final's first hole is played the
 *     qualifying is closed. A final drawn off a player "thru 3" cannot be
 *     taken back, so a standing with a card still out seats nobody.
 *   - Committee Procedures 5A: a tie the tie rule leaves level goes to a
 *     play-off or the committee, never to the order a list happens to hold.
 *
 * The oracle is a different route from the code's: a player's SEATS are the
 * places from theirs for as many as share it (competition ranking 1, 2, 2, 4).
 * A "v" pairing exists exactly when the players whose seats touch the rule's
 * two seats are two, and every one of them sits wholly inside those two seats.
 *
 * Three draws (flights), each its own feeding round, because the final reads
 * the whole field: one open card in ANY flight's round holds it, and closing
 * that round releases it.
 */
describe("a seeded final, at every field size, in three flights", () => {
  type Shape = { name: string; places: (n: number) => number[] };
  // Competition ranking from a list of "points" (equal points share the place).
  const placesOf = (pts: number[]) => pts.map((p) => 1 + pts.filter((q) => q < p).length);
  const SHAPES: Shape[] = [
    { name: "no tie", places: (n) => placesOf(Array.from({ length: n }, (_, i) => i)) },
    { name: "tie at 2nd (two)", places: (n) => placesOf(Array.from({ length: n }, (_, i) => (i === 2 ? 1 : i))) },
    { name: "tie at the top (two)", places: (n) => placesOf(Array.from({ length: n }, (_, i) => (i === 1 ? 0 : i))) },
    { name: "three level at 1st", places: (n) => placesOf(Array.from({ length: n }, (_, i) => (i < 3 ? 0 : i))) },
    { name: "tie at 3rd and 4th", places: (n) => placesOf(Array.from({ length: n }, (_, i) => (i === 3 ? 2 : i))) },
    { name: "everybody level", places: (n) => placesOf(Array.from({ length: n }, () => 0)) },
  ];
  const RULES: Array<[number, number]> = [[1, 2], [2, 3], [1, 4]];

  const seatsOfPlace = (places: number[], place: number) => {
    const sharing = places.filter((p) => p === place).length;
    return Array.from({ length: sharing }, (_, i) => place + i);
  };
  const expectedPair = (places: number[], a: number, b: number): number[] | null => {
    const touching = places.map((p, i) => ({ i, seats: seatsOfPlace(places, p) })).filter((x) => x.seats.some((s) => s === a || s === b));
    if (touching.length !== 2) return null;
    if (!touching.every((x) => x.seats.every((s) => s === a || s === b))) return null;
    return touching.map((x) => x.i).sort((x, y) => x - y);
  };
  const standingOf = (places: number[], order: number[]) =>
    order.map((i) => ({ id: `p${i + 1}`, name: `Player ${i + 1}`, place: places[i] }));
  const idxOf = (id: string) => Number(id.slice(1)) - 1;

  for (const n of FIELD_SIZES) {
    it(`a field of ${n}: ties never seat anybody and the answer ignores list order`, () => {
      for (const shape of SHAPES) {
        const places = shape.places(n);
        const natural = Array.from({ length: n }, (_, i) => i);
        const orders = [natural, [...natural].reverse(), [...natural.slice(1), ...natural.slice(0, 1)]];
        for (const [a, b] of RULES) {
          const label = `n=${n} ${shape.name} ${a}v${b}`;
          const want = expectedPair(places, a, b);
          const rule: SingleMatchRule = { kind: "seeds", a, b };
          const ids = natural.map((i) => `p${i + 1}`);
          const answers = orders.map((order) =>
            resolveSingleMatch(rule, { standing: standingOf(places, order), standingHeld: "", winnerOfStage: () => null, fieldIds: ids }),
          );
          for (const r of answers) {
            if (want === null) {
              expect(r.pairing, `${label}: an unsettled place seats nobody`).toBeNull();
            } else {
              expect(r.pairing, `${label}: settled, so it pairs`).not.toBeNull();
              const got = [idxOf(r.pairing!.playerAId), idxOf(r.pairing!.playerBId)].sort((x, y) => x - y);
              expect(got, label).toEqual(want);
              expect(r.pairing!.playerAId, `${label}: two distinct players`).not.toBe(r.pairing!.playerBId);
              expect(ids, `${label}: in the field`).toContain(r.pairing!.playerAId);
            }
          }
          // The same answer under any permutation of the list.
          expect(new Set(answers.map((r) => JSON.stringify(r.pairing && [r.pairing.playerAId, r.pairing.playerBId].sort()))).size, `${label}: list order`).toBe(1);
          // Held while a card is out: never a pairing, whatever the standing.
          const held = resolveSingleMatch(rule, { standing: standingOf(places, natural), standingHeld: "1 card is still out", winnerOfStage: () => null, fieldIds: ids });
          expect(held.pairing, `${label}: held never pairs`).toBeNull();
        }
      }
    });

    it(`a field of ${n} in three flights: one open card in any flight's round holds the final`, () => {
      const ids = Array.from({ length: n }, (_, i) => `p${i + 1}`);
      const flights = [0, 1, 2].map((f) => ids.filter((_, i) => i % 3 === f));
      const card = (playerId: string, status: string) => ({ playerId, status, strokes: JSON.stringify([4, 5, 4]) });
      const roundOf = (f: number, open: string | null, noCard: string | null, closed = false): FeedingRound => ({
        label: `Round ${f + 1}`,
        closed,
        kind: "cards",
        fieldIds: flights[f],
        onMatches: { playerIds: [], matches: [] },
        cards: flights[f].filter((id) => id !== noCard).map((id) => card(id, id === open ? "submitted" : "approved")),
      });
      const allIn = () => [0, 1, 2].map((f) => roundOf(f, null, null));
      // Flights that hold nobody (a field of one or two) feed nothing: leave them out.
      const live = (rounds: FeedingRound[]) => rounds.filter((r) => r.kind === "cards" && r.fieldIds.length > 0);
      expect(standingHeldBy(live(allIn()), true), `n=${n}: every card final, so released`).toBe("");
      for (let f = 0; f < 3; f += 1) {
        if (flights[f].length === 0) continue;
        const open = (i: number) => live([0, 1, 2].map((g) => (g === f ? roundOf(g, flights[f][i], null) : roundOf(g, null, null))));
        expect(standingHeldBy(open(0), true), `n=${n} flight ${f + 1}: an unapproved card holds it`).not.toBe("");
        const noCard = live([0, 1, 2].map((g) => (g === f ? roundOf(g, null, flights[f][0]) : roundOf(g, null, null))));
        // A flight of one with its only player carded nothing has no result at all: still held.
        expect(standingHeldBy(noCard, true), `n=${n} flight ${f + 1}: a missing card holds it`).not.toBe("");
        // The committee closing that round is the only release.
        const closed = live([0, 1, 2].map((g) => (g === f ? roundOf(g, flights[f][0], null, true) : roundOf(g, null, null))));
        expect(standingHeldBy(closed, true), `n=${n} flight ${f + 1}: closing releases it`).toBe("");
      }
    });

    /**
     * N-SEEDREL: THE SAME FIELD PLAYING MATCHES KEPT ON STROKE CARDS, every player ALSO holding an approved card typed
     * at Score entry. The standing ranks the match's cards (Rule 3.3b: the score is the one it counts), so one match
     * still on the course holds the final whatever was typed; a match is over when a side leads by more than the holes
     * left (Rule 3.2a(3)) or one of the two does not play on (Rule 3.2b). One flight and three.
     */
    it(`a field of ${n} on matches kept on stroke cards: one match not over holds the final, whatever is typed beside it`, () => {
      const ids = Array.from({ length: n }, (_, i) => `p${i + 1}`);
      const eighteen = JSON.stringify(new Array(18).fill(4));
      const nine = JSON.stringify([...new Array(9).fill(4), ...new Array(9).fill(null)]);
      const over = JSON.stringify([...new Array(10).fill("A"), ...new Array(8).fill(null)]);
      const live = JSON.stringify(["A", ...new Array(8).fill("H"), ...new Array(9).fill(null)]);
      for (const flightCount of [1, 3]) {
        const flights = Array.from({ length: flightCount }, (_, f) => ids.filter((_, i) => i % flightCount === f));
        // Drawn in pairs inside each flight; an odd player out plays a medal card only.
        const pairs = flights.flatMap((fl) => Array.from({ length: Math.floor(fl.length / 2) }, (_, k) => [fl[2 * k], fl[2 * k + 1]]));
        const round = (open: number, o: { forfeitedBy?: string; closed?: boolean; gone?: string } = {}) => {
          const field = new Set(ids.filter((id) => id !== o.gone));
          return standingHeldBy(
            [
              cardRoundFeeding({
                stageId: "r1",
                label: "Round 1",
                closed: !!o.closed,
                fieldIds: [...field],
                field,
                cards: ids.map((playerId) => ({ stageId: "r1", playerId, status: "approved", strokes: eighteen })),
                matchCards: pairs.flatMap((_, i) => ["A", "B"].map((slot) => ({ matchId: `m${i}`, slot, strokes: i === open ? nine : eighteen }))),
                matches: pairs.map(([a, b], i) => ({
                  id: `m${i}`, stageId: "r1", playerAId: a, playerBId: b, scoreStatus: "pending",
                  holes: i === open ? live : over, forfeitedBy: i === open ? (o.forfeitedBy ?? "") : "",
                })),
              }),
            ],
            true,
          );
        };
        const cell = `n=${n}, ${flightCount} flight(s)`;
        expect(round(-1), `${cell}: every match over, so released`).toBe("");
        for (let i = 0; i < pairs.length; i += Math.max(1, Math.floor(pairs.length / 5))) {
          expect(round(i), `${cell}: match ${i} thru 9 holds it`).toMatch(/^1 match isn't over yet in Round 1\./);
          expect(round(i, { gone: pairs[i][1] }), `${cell}: a withdrawal alone does not finish the match`).not.toBe("");
          expect(round(i, { gone: pairs[i][1], forfeitedBy: pairs[i][1] }), `${cell}: the walkover does`).toBe("");
          expect(round(i, { closed: true }), `${cell}: the round marked finished releases it`).toBe("");
        }
      }
    });
  }
});

/**
 * F-1515-2: "RE-WORK THIS SIDE'S ALLOWANCE", EVERY SHAPE A BEST BALL SIDE CAN HOLD x EVERY MIX OF FIGURES ITS
 * FROZEN MEMBERS CAN CARRY (`domain/best-ball-side-rework.ts`; PE design and Golf Pro check, 10 Dec 2026).
 *
 * The figure each shape plays is typed out here from Appendix C (2024) and the Golf Product Lead's club conventions
 * of 9 Dec — never asked of `bestBallAllowance` — and the playing handicaps are worked by the Golf Pro's own route
 * (Course Handicap = Index x Slope / 113 + (Course Rating - Par), the allowance of the UNROUNDED figure, rounded
 * once, the par stroke added whole after), with his table typed in as the answer:
 *
 *     tee 71.6 / 131, par 72     exact CH    75%   85%
 *       6.4                       7.0195      5     6
 *       13.7                     15.4823     12    13
 *       19.8                     22.5540     17    19
 *       25.1                     28.6982     22    24
 *     par-73 tee 73.9 / 128, 19.8: 23.3283, at 75% 17 + 1 = 18, at 85% 20 + 1 = 21
 *
 * Invariants, for every cell: a side whose frozen members all hold their shape's figure has nothing to re-work; any
 * other mix is re-worked to the shape's figure; once applied there is nothing left (idempotent); a round kept at the
 * figure it began at or a committee's flat figure gives no plan; and the figure named is the one the count change and
 * the freeze write for that shape (`repricedSideFigure`), so the confirm cannot name a figure the rows are not given;
 * and the confirm says the side gains strokes exactly where somebody goes up and nobody comes down (GPL, 11 Dec 2026).
 */
describe("F-1515-2: re-working a Best Ball side's allowance, every shape x held figures, against Appendix C", () => {
  // Appendix C (2024) stroke play / Stableford, and the club conventions where it has no row (GPL, 9 Dec 2026).
  const STROKE: Record<number, Record<number, number>> = { 2: { 1: 85, 2: 100 }, 3: { 1: 85, 2: 85, 3: 100 }, 4: { 1: 75, 2: 85, 3: 100, 4: 100 } };
  // Appendix C four-ball match play 90; every other side in a match 90, every ball counting 100 (conventions).
  const MATCH: Record<number, Record<number, number>> = { 2: { 1: 90, 2: 100 }, 3: { 1: 90, 2: 90, 3: 100 }, 4: { 1: 90, 2: 90, 3: 90, 4: 100 } };
  const FIGURES = [75, 85, 90, 100];
  /** Every multiset of `k` figures from FIGURES, as a sorted list. */
  const multisets = (k: number, from = 0): number[][] =>
    k === 0 ? [[]] : FIGURES.slice(from).flatMap((f, i) => multisets(k - 1, from + i).map((rest) => [f, ...rest]));

  for (const [kind, table, type] of [
    ["stroke", STROKE, "Stroke Play Round"],
    ["match", MATCH, "Round Robin"],
  ] as const) {
    for (const size of [2, 3, 4]) {
      for (let count = 1; count <= size; count += 1) {
        it(`${kind}: a side of ${size} counting ${count}, every mix of 1 to ${size} frozen members' figures`, () => {
          const want = table[size][count];
          const round = { format: "Best Ball", type, scoringBasis: "net", countBest: count, handicapAllowance: 0 };
          const side = { name: "Zz Side", size };
          expect(repricedSideFigure(round, size, false), "the hand table and the freeze disagree about this shape").toBe(want);
          for (let frozen = 1; frozen <= size; frozen += 1) {
            for (const held of multisets(frozen)) {
              const plan = sideRework(round, side, held, false);
              const cell = `${kind} ${size}x${count} held [${held.join(",")}]`;
              if (held.every((f) => f === want)) {
                expect(plan, `${cell}: a side at its shape's figure was offered a re-work`).toBeNull();
                continue;
              }
              expect(plan, `${cell}: a side holding another figure has nothing to re-work`).not.toBeNull();
              expect(plan!.to, `${cell}: re-worked to a figure that is not its shape's`).toBe(want);
              expect(plan!.from, cell).toEqual([...new Set(held)].sort((a, b) => a - b));
              const ask = (cards: number, lowNet: boolean, netSkins: boolean) => reworkAsk(round, plan!, cards, { lowNet, netSkins }).says;
              expect(ask(1, true, false).endsWith(REWORK_GIVES_STROKES), `${cell}: the confirm is wrong about the strokes`).toBe(held.every((f) => f <= want));
              // A pot worked on net scores is named when it has money in it, and not otherwise (T5).
              expect(
                [ask(1, true, false), ask(1, false, true), ask(1, true, true), ask(1, false, false)].map((s) => /The (low net|net skins|low net and net skins) pots? with a stake on this round/.exec(s)?.[1] ?? ""),
                `${cell}: the confirm is wrong about the pots`,
              ).toEqual(["low net", "net skins", "low net and net skins", ""]);
              // Applied: every frozen member holds the shape's figure, and a second press finds nothing.
              expect(sideRework(round, side, held.map(() => plan!.to), false), `${cell}: not idempotent`).toBeNull();
              // A round kept at the figure it began at, or a committee's flat figure, has no side figure to re-work.
              expect(sideRework(round, side, held, true), `${cell}: a pinned round was offered a re-work`).toBeNull();
              expect(sideRework({ ...round, handicapAllowance: 80 }, side, held, false), `${cell}: a flat figure was offered a re-work`).toBeNull();
            }
          }
          // No frozen member: nothing has been fixed, so nothing to re-work.
          expect(sideRework(round, side, [], false)).toBeNull();
        });
      }
    }
  }

  it("any other format has no side figure to re-work", () => {
    for (const format of ["Four-Ball", "Foursomes", "Scramble", "Stroke Play"]) {
      expect(sideRework({ format, type: "Stroke Play Round", scoringBasis: "net", countBest: 1, handicapAllowance: 0 }, { name: "Zz", size: 4 }, [85, 85, 85, 85], false), format).toBeNull();
    }
  });

  it("the Golf Pro's table: a four held at 85 re-worked to 75 plays 5 12 17 22 for 6 13 19 24, off the EXACT course handicap", () => {
    const round = { format: "Best Ball", type: "Stroke Play Round", scoringBasis: "net", handicapAllowance: 0 };
    // His route: Index x Slope / 113 + (Rating - Par), unrounded.
    const exact = (index: number, rating: number, slope: number, par: number) => (index * slope) / 113 + (rating - par);
    const indexes = [6.4, 13.7, 19.8, 25.1];
    const priced = (pct: number) =>
      indexes.map((i) => {
        const e = exact(i, 71.6, 131, 72);
        return playingHandicapInRound(round, { frozen: Math.round(e), frozenExact: e, frozenParStrokes: 0, sideAllowance: pct }, { whole: Math.round(e), exact: e, parStrokes: 0 });
      });
    const plan = sideRework({ ...round, countBest: 1 }, { name: "Zz Team 7", size: 4 }, [85, 85, 85, 85], false);
    expect(plan?.to).toBe(75);
    expect(priced(85), "held at 85").toEqual([6, 13, 19, 24]);
    expect(priced(plan!.to), "re-worked to 75").toEqual([5, 12, 17, 22]);
    // Rounding first would give 13.7 a course handicap of 15 and 75% of it 11: the re-work must never be priced so.
    expect(Math.round(Math.round(exact(13.7, 71.6, 131, 72)) * 0.75)).toBe(11);
    // The par-73 member (73.9 / 128, field's lowest par 72): the par stroke is the same 1 at either figure, added after.
    const e73 = exact(19.8, 73.9, 128, 73);
    const member = (pct: number) =>
      playingHandicapInRound(round, { frozen: Math.round(e73), frozenExact: e73, frozenParStrokes: 1, sideAllowance: pct }, { whole: Math.round(e73), exact: e73, parStrokes: 1 });
    expect(member(85)).toBe(21);
    expect(member(75)).toBe(18);
  });
});

/**
 * A MULTI-ROUND TIE IS COUNTED BACK ON THE LAST ROUND'S SCORE FIRST, EVERY BASIS AND BOTH HOLE COUNTS
 * (row 12, 8 Dec 2026).
 *
 * Committee Procedures, section 5A, Matching Scorecards: the best score for the LAST ROUND, then (level there,
 * or a one-round competition) its last 9, 6, 3 and last hole. On net, all of the handicap comes off the round
 * and 1/2, 1/3, 1/6, 1/18 off the steps (2/3, 1/3, 1/9 on nine holes); points count back most-wins. The table
 * is written as the guidance writes it, never derived from the code's `n / holes`.
 *
 * The board hands in the last round's card only, so a field of last-round cards with DIFFERENT totals is the
 * multi-round case (their earlier rounds level them). Invariants: the order is the table's, antisymmetric, and
 * a player is level with themselves. CONTROL: the sweep holds pairs whose round and whose last nine name
 * different players, so a ladder that skipped the round would be caught.
 *
 * AND A ONE-ROUND COMPARISON HAS NO ROUND STEP (9 Dec 2026, the QA gate on #1653): the round's score is the
 * competition's, already level, so the table starts at the last 9 (6 on nine holes).
 *
 * AND A BLANK IS READ AS THE BOARD SAYS (9 Dec 2026, the second reads of #1653, `CountbackOn`). On Stableford a
 * quarter of the field PICKED UP at the 1st and another quarter at the next-to-last hole (the 17th, the 8th of a
 * nine): blank card holes. With the cards RETURNED a blank is zero points (Rule 21.1b) on every step, the round and
 * the steps inside it. With the cards OPEN the same blank may be a hole not yet played, so any step holding one
 * cannot be read and the pair is shared for now. Both readings are swept; CONTROLS: the readings give different
 * answers on some pairs, and the returned reading decides some late pick-ups inside the round (the Golf Pro's case 2).
 */
describe("a multi-round tie counted back on the last round first, every basis and hole count", () => {
  const STEPS: Record<9 | 18, Array<[number, number]>> = {
    18: [[18, 1], [9, 1 / 2], [6, 1 / 3], [3, 1 / 6], [1, 1 / 18]],
    9: [[9, 1], [6, 2 / 3], [3, 1 / 3], [1, 1 / 9]],
  };
  let roundAgainstNine = 0;
  let pickUpsTheNineSeparates = 0;
  let readingsDiffer = 0;
  let latePickUpsDecidedInside = 0;
  for (const H of [18, 9] as const) {
    for (const basis of ["gross", "net", "stableford"] as const) {
      for (const rounds of ["several rounds", "one round"] as const) {
        const readings = basis === "stableford" ? (["points, cards open", "points, cards returned"] as const) : (["strokes"] as const);
        for (const on of readings) {
        it(`${basis} over ${H} holes, ${rounds}, ${on}`, () => {
          const sum = (xs: (number | null)[]) => xs.reduce<number>((s, x) => s + (x ?? 0), 0);
          const field = Array.from({ length: 8 }, (_, i) => {
            const playing = (i * 3) % H;
            const gross = Array.from({ length: H }, (_, j) => 4 + (((j * 5 + i * 7) % H) < i % 4 ? 1 : 0) - (((j * 3 + i) % H) < i % 3 ? 1 : 0));
            // Stroke index = hole number: one stroke on each of the first `playing` holes.
            const net = gross.map((g, j) => g - (j < playing ? 1 : 0));
            const pickedUp = basis === "stableford" && i % 4 === 3;
            const pickedUpLate = basis === "stableford" && i % 4 === 1;
            const points: (number | null)[] = net.map((n, j) =>
              (pickedUp && j === 0) || (pickedUpLate && j === H - 2) ? null : Math.max(0, 2 + 4 - n),
            );
            return { id: `zz-r12-${i}`, playing, gross, net, points, pickedUp, pickedUpLate };
          });
          /**
           * The guidance's figure for a step, worked from the card: lower strokes or more points. Returned, a
           * Stableford blank adds as the zero it scored on every step; open, a step with a blank in it cannot be
           * read (null).
           */
          const figureOn = (reading: "open" | "returned") => (p: (typeof field)[number], k: number, f: number): number | null => {
            if (basis !== "stableford") return sum(p.gross.slice(H - k)) - (basis === "net" ? p.playing * f : 0);
            const tail = p.points.slice(H - k);
            return reading === "open" && tail.includes(null) ? null : sum(tail);
          };
          const table = rounds === "several rounds" ? STEPS[H] : STEPS[H].slice(1);
          const byTableOn = (reading: "open" | "returned") => (a: (typeof field)[number], b: (typeof field)[number]) => {
            const figure = figureOn(reading);
            for (const [k, f] of table) {
              const fa = figure(a, k, f);
              const fb = figure(b, k, f);
              if (fa === null || fb === null) return 0;
              const d = fa - fb;
              if (Math.abs(d) > 1e-9) return basis === "stableford" ? -Math.sign(d) : Math.sign(d);
            }
            return 0;
          };
          const byTable = byTableOn(on === "points, cards open" ? "open" : "returned");
          const card = (p: (typeof field)[number]) => countbackCardOn(p.id, { gross: p.gross, net: p.net, points: p.points }, basis, "fractions");
          // The controls are counted off the cards alone, before anything is asserted, so a failing cell cannot hide them.
          const whole = figureOn("returned");
          const [k2, f2] = STEPS[H][1];
          for (const a of field) {
            for (const b of field) {
              const round = Math.sign(whole(a, H, 1)! - whole(b, H, 1)!);
              const next = Math.sign(whole(a, k2, f2)! - whole(b, k2, f2)!);
              if (round !== 0 && next !== 0 && round !== next) roundAgainstNine += 1;
              if (a.pickedUp && next !== 0) pickUpsTheNineSeparates += 1;
              if (basis === "stableford" && byTableOn("open")(a, b) !== byTableOn("returned")(a, b)) readingsDiffer += 1;
              if (a.pickedUpLate && round === 0 && byTableOn("returned")(a, b) !== 0) latePickUpsDecidedInside += 1;
            }
          }
          for (const a of field) {
            expect(countbackBetween(card(a), card(a), H, rounds, on).order).toBe(0);
            for (const b of field) {
              const ab = Math.sign(countbackBetween(card(a), card(b), H, rounds, on).order);
              const ba = Math.sign(countbackBetween(card(b), card(a), H, rounds, on).order);
              expect(ab, `${a.id} v ${b.id}, ${basis} over ${H}, ${rounds}, ${on}`).toBe(byTable(a, b));
              expect(ab + ba, "antisymmetric").toBe(0);
              // countbackCompare is the one-round comparison, read the same way.
              if (rounds === "one round") expect(Math.sign(countbackCompare(card(a), card(b), H, on))).toBe(ab);
            }
          }
        });
        }
      }
    }
  }

  it("CONTROL: the sweep holds pairs whose last round and last nine name different players", () => {
    expect(roundAgainstNine).toBeGreaterThan(0);
  });

  it("CONTROL: the Stableford field holds picked-up cards the steps inside the round separate", () => {
    expect(pickUpsTheNineSeparates).toBeGreaterThan(0);
  });

  it("CONTROL: the open and returned readings of a blank give different answers on some pairs", () => {
    expect(readingsDiffer).toBeGreaterThan(0);
  });

  it("CONTROL: a late pick-up level on the round is decided inside it once the cards are returned", () => {
    expect(latePickUpsDecidedInside).toBeGreaterThan(0);
  });
});

/**
 * THE BOARD'S READING OF A BLANK (9 Dec 2026, the second reads of #1653): `countbackOnBoard`, the one answer
 * `services/tournament.ts` asks for every countback on a board. Worked from the Rules, not from the function:
 *   strokes (gross, net)     a blank is never a score (Rule 3.3c), whatever the round's state;
 *   standard Stableford      a blank is 0 points (Rule 21.1b) once the cards are in, and not before, because an open
 *                            round's blank may be a hole not yet played;
 *   Modified Stableford      its table has no floor, so a blank is never read as 0 (that would equal a par).
 * Every combination of the three facts is listed by hand.
 */
describe("the board's reading of a blank: zero points only on a returned standard Stableford card", () => {
  const CASES: Array<[RankingBasisForTest, boolean, boolean, string]> = [
    ["gross", false, false, "strokes"],
    ["gross", false, true, "strokes"],
    ["gross", true, true, "strokes"],
    ["net", false, false, "strokes"],
    ["net", false, true, "strokes"],
    ["net", true, true, "strokes"],
    ["stableford", false, false, "points, cards open"],
    ["stableford", false, true, "points, cards returned"],
    ["stableford", true, false, "points, cards open"],
    ["stableford", true, true, "points, cards open"],
  ];
  for (const [basis, modified, cardsReturned, want] of CASES) {
    it(`${basis}${modified ? " (modified)" : ""}, cards ${cardsReturned ? "returned" : "open"}: ${want}`, () => {
      expect(countbackOnBoard({ basis, modified, cardsReturned, rules: "corrected" })).toBe(want);
    });
  }

  it("a live two-round Stableford tie (one player through 9) is shared; the same cards returned are decided", () => {
    // Round 2 only (round 1 levels the totals). Pat: 2 points a hole through the 9th, holes 10-18 not played = 18.
    // Quinn: finished, 2 a hole = 36. Open: Pat's round cannot be read, so nothing decides. Had the cards been
    // returned with those blanks, Pat's round is 18 points to 36 and Quinn is ahead on it.
    const pat = Array.from({ length: 18 }, (_, i) => (i < 9 ? 2 : null));
    const quinn = Array.from({ length: 18 }, () => 2);
    const c = (id: string, pts: (number | null)[]) => countbackCardOn(id, { gross: [], net: [], points: pts }, "stableford", "fractions");
    const open = countbackBetween(c("zz-pat", pat), c("zz-quinn", quinn), 18, "several rounds", countbackOnBoard({ basis: "stableford", modified: false, cardsReturned: false, rules: "corrected" }));
    expect(open).toEqual({ order: 0, decidedBy: null, levelOn: [], incomplete: true });
    const returned = countbackBetween(c("zz-pat", pat), c("zz-quinn", quinn), 18, "several rounds", countbackOnBoard({ basis: "stableford", modified: false, cardsReturned: true, rules: "corrected" }));
    expect(returned.decidedBy).toEqual({ holes: 18, a: 18, b: 36 });
    expect(returned.order).toBeGreaterThan(0);
  });
});

/**
 * THE PLACES OF A LEVEL FIELD DO NOT DEPEND ON WHO ENTERED FIRST (11 Dec 2026).
 *
 * Every board that breaks a tie on countback numbers it with `placesOnCountback`. The oracle is the results sheet's own
 * rule, worked by another route: among the FINISHED cards on one score a player's place is one more than the number the
 * guidance puts ahead of them, and a card that cannot be read yet (a hole with no score) shares the best place on its
 * score. The next place counts everybody before it. Swept over every basis, both hole counts, one round and the last of
 * several, fields of 1, 2, 3, 5 and 8, with and without a card still out, forwards, backwards and rotated.
 */
describe("places after a countback: the same for every entry order, with a card that cannot be read in the tie", () => {
  for (const H of [18, 9] as const) {
    for (const basis of ["gross", "net", "stableford"] as const) {
      for (const rounds of ["one round", "several rounds"] as const) {
        for (const size of [1, 2, 3, 5, 8]) {
          for (const out of [0, 1, 2]) {
            if (out >= size) continue;
            it(`${basis} over ${H}, ${rounds}, ${size} level, ${out} still out`, () => {
              const on = basis === "stableford" ? ("points, cards open" as const) : ("strokes" as const);
              const field = Array.from({ length: size }, (_, i) => {
                const playing = (i * 4) % H;
                const gross: (number | null)[] = Array.from({ length: H }, (_, j) => 4 + ((j + i * 2) % 5 === 0 ? 1 : 0) - ((j * 2 + i) % 7 === 0 ? 1 : 0));
                // The last `out` of them are still on the course: the closing two holes have no score.
                if (i >= size - out) gross[H - 1] = gross[H - 2] = null;
                const net = gross.map((g, j) => (g === null ? null : g - (j < playing ? 1 : 0)));
                return { id: `zz-pl-${i}`, playing, gross, net, points: net.map((n) => (n === null ? null : Math.max(0, 6 - n))), done: i < size - out };
              });
              type P = (typeof field)[number];
              const tail = (xs: (number | null)[], k: number) => xs.slice(H - k).reduce<number>((s, x) => s + (x ?? 0), 0);
              const ladder: Array<[number, number]> = H === 18 ? [[18, 1], [9, 1 / 2], [6, 1 / 3], [3, 1 / 6], [1, 1 / 18]] : [[9, 1], [6, 2 / 3], [3, 1 / 3], [1, 1 / 9]];
              const steps = rounds === "several rounds" ? ladder : ladder.slice(1);
              /** The guidance: the first step the two differ on, fewer strokes or more points. */
              const ahead = (a: P, b: P) => {
                for (const [k, f] of steps) {
                  const d = basis === "stableford" ? tail(b.points, k) - tail(a.points, k) : tail(a.gross, k) - tail(b.gross, k) - (basis === "net" ? (a.playing - b.playing) * f : 0);
                  if (Math.abs(d) > 1e-9) return d < 0;
                }
                return false;
              };
              const done = field.filter((p) => p.done);
              const want = Object.fromEntries(
                field.map((p) => {
                  const beatenBy = p.done ? done.filter((q) => ahead(q, p)).length : 0;
                  // Anybody behind somebody finished is also behind everybody still out, who share the best place.
                  return [p.id, beatenBy === 0 ? 1 : beatenBy + (size - done.length) + 1];
                }),
              );
              const card = (p: P) => ({
                ...countbackCardOn(p.id, p, basis, "fractions"),
                // A card still out has fewer strokes received on it; its countback is not read, whatever it holds.
              });
              const got = (order: P[]) =>
                Object.fromEntries(
                  placesOnCountback(order, () => true, (a, b) => countbackBetween(card(a), card(b), H, rounds, on).order, "corrected").map((x) => [x.row.id, x.place]),
                );
              for (let turn = 0; turn < size; turn += 1) {
                const order = [...field.slice(turn), ...field.slice(0, turn)];
                expect(got(order), `entered from ${turn}`).toEqual(want);
                expect(got([...order].reverse()), `entered from ${turn}, backwards`).toEqual(want);
              }
            });
          }
        }
      }
    }
  }
});

/**
 * A SIDE'S CARD, AT EVERY TEAM FORMAT, LENGTH, COUNT AND BASIS (12 Dec 2026, N-TEAMSHORT).
 *
 * What nothing had swept: how many balls a side has at a hole against how many the round counts, with the round open
 * or closed. The board placed a side with seventeen holes 1st while the round line named the side that holed out.
 *
 * Worked from the Rules by a route the code does not take. The paper: for every ball still missing that could yet go
 * in, try 1 to 8, and add the side's score hole by hole. From it, for one side X against Q on all fours:
 *   STROKES     X has a SCORE when every hole holds the balls that make it (Rules 3.3c, 22.2, 23.2b): the shared ball,
 *               or the count the committee set, never more than the side is. Closed without one: no score at all.
 *   STABLEFORD  a missing ball is no points and the card stands (Rule 21.1b): never without a score once begun.
 *   IN          nothing can still change the order: so while some fill gives a different order on strokes, X is not in.
 */
import { ballsAHoleNeeds, sideCardState, sideHasNoScore } from "@/lib/domain/side-card";
import { sideCountbackCard } from "@/lib/domain/week-basis";

/**
 * A TIE BETWEEN TWO SIDES THAT PLAY ONE BALL (H2 A, 12 Dec 2026): by hand from Committee Procedures 5A(6), a half, a third,
 * a sixth and an eighteenth of the side's handicap off its gross for the last nine, six, three and the last hole; over
 * nine holes two thirds, a third and a ninth. Worked here in whole numbers, each side multiplied up by the holes.
 */
describe("matrix: foursomes, greensomes and scramble sides counted back on net", () => {
  for (const H of [9, 18]) {
    it(`${H} holes, side handicaps 0 to 18, level on the round: the first stretch that differs decides it`, () => {
      const wrong: string[] = [];
      let decided = 0;
      let shared = 0;
      const back = H === 18 ? [9, 6, 3, 1] : [6, 3, 1];
      // Deals the strokes over fours in a fixed pattern, so the same card is worked every run.
      const cardOf = (extra: number, step: number) => {
        const holes = new Array<number>(H).fill(4);
        for (let i = 0; i < extra; i += 1) holes[(i * step + step) % H] += 1;
        return holes;
      };
      for (let a = 0; a <= 18; a += 1) for (let b = 0; b <= a; b += 1) for (const [sa, sb] of [[1, 5], [5, 7], [7, 1], [1, 1]]) {
        const [ga, gb] = [cardOf(a, sa), cardOf(b, sb)];
        const tail = (g: number[], n: number) => g.slice(H - n).reduce((x, y) => x + y, 0);
        let want = 0;
        for (const n of back) {
          want = Math.sign(tail(ga, n) * H - a * n - (tail(gb, n) * H - b * n));
          if (want !== 0) break;
        }
        const holesOf = (g: number[]) => g.map((gross) => ({ gross, net: gross, points: 0 }));
        const got = countbackCompare(sideCountbackCard("net", "a", holesOf(ga), a), sideCountbackCard("net", "b", holesOf(gb), b), H, "strokes");
        if (Math.sign(got) !== want) wrong.push(`${a} v ${b}, dealt ${sa} and ${sb}: ${Math.sign(got)}, by hand ${want}`);
        if (want === 0) shared += 1; else decided += 1;
      }
      expect(wrong).toEqual([]);
      expect([decided > 100, shared > 10], "CONTROL: ties the countback settles, and ties it cannot").toEqual([true, true]);
    });
  }
});

describe("matrix: whether a side's card is in, and is a score", () => {
  const TEAM_FORMATS = GOLF_FORMATS.filter((f) => f.sideSize > 1).map((f) => f.name);
  let refused = 0;
  let couldStillChange = 0;
  let stood = 0;
  for (const format of TEAM_FORMATS) {
    for (const basis of ["gross", "net", "stableford"] as const) {
      it(`${format}, ${basis}: 9 and 18 holes, best one to three, sides of two and three, zero to three balls missing`, () => {
        const shared = GOLF_FORMATS.find((f) => f.name === format)!.ball === "single";
        const points = basis === "stableford";
        const wrong: string[] = [];
        for (const H of [9, 18]) for (const size of [2, 3]) for (const count of [0, 1, 2, 3]) {
          // The most a side of this format may be made to count, off the format's own sizes.
          const most = format === "Four-Ball" ? 2 : 3;
          const k = shared || points ? 1 : Math.min(count || 1, most, size);
          const cards = shared ? 1 : size;
          for (let missing = 0; missing <= cards; missing += 1) for (const at of [0, H - 1]) for (const first of [2, 4, 9]) {
            const strokes = Array.from({ length: cards }, (_, i) =>
              Array.from({ length: H }, (_, h) => (h === at && i >= cards - missing ? null : h === 1 ? first : 4)));
            const filed = strokes.map((s, i) => ({ playerId: shared ? "" : `zz-${i}`, strokes: s }));
            const members = Array.from({ length: size }, (_, i) => ({ playerId: `zz-${i}`, left: false }));
            const round = { type: "Stroke Play Round", format, scoringBasis: basis, scoreInput: "per-player", countBest: count, holes: H };
            const state = sideCardState(round, members, filed);
            const where = `${H} holes, side of ${size}, count ${count}, ${missing} missing at ${at + 1}, ${first}s at the 2nd`;
            const here = cards - missing;
            const hasAScore = points ? true : here >= k;
            const closed = sideHasNoScore(round, state, { cardsReturned: true, missedARoundPlayed: true, rules: "corrected" });
            if (closed !== !hasAScore) wrong.push(`${where}: closed, no score ${closed}`);
            if (hasAScore) stood += 1; else refused += 1;
            // Open: every way the balls that still count at that hole may go in, against Q on fours throughout.
            const owed = Math.max(0, k - here);
            if (!points && owed > 0) {
              const others = k * ((H - 2) * 4 + first);
              const q = k * H * 4;
              const signs = new Set<number>();
              for (let n = 0; n < 8 ** owed; n += 1) {
                let hole = here * 4;
                for (let j = 0; j < owed; j += 1) hole += 1 + (Math.floor(n / 8 ** j) % 8);
                signs.add(Math.sign(others + hole - q));
              }
              if (signs.size > 1) {
                couldStillChange += 1;
                if (state.cardIn) wrong.push(`${where}: said to be in while a ball owed can change the order`);
              }
              if (sideHasNoScore(round, state, { cardsReturned: false, missedARoundPlayed: false, rules: "corrected" })) wrong.push(`${where}: refused while still out`);
            }
            if (missing === 0 && !(state.cardIn && state.holdsAScore)) wrong.push(`${where}: every ball in is not in`);
            // The total is the holes the side has a score on and no others (ruling 3): its best k there, nothing for a hole short.
            if (!shared && !points) {
              const own = filed.map((c) => ({ playerId: c.playerId, strokes: c.strokes, courseHandicap: 0 }));
              const card = aggregateTeamCard(own, new Array(H).fill(4), Array.from({ length: H }, (_, h) => h + 1), 100, k, "gross", ballsAHoleNeeds(round, size, "corrected"));
              const total = k * ((H - 2) * 4 + first) + (here >= k ? k * 4 : 0);
              if (card.grossTotal !== total || card.counted !== state.complete) wrong.push(`${where}: ${card.grossTotal} over ${card.counted}, by hand ${total} over ${state.complete}`);
            }
            if (state.complete > state.begun) wrong.push(`${where}: ${state.complete} complete of ${state.begun} begun`);
            // A partner who leaves is never waited for, and never turns a hole short into a score.
            if (!shared && missing > 0 && missing < size) {
              const left = members.map((m, i) => ({ ...m, left: i >= size - missing }));
              const after = sideCardState(round, left, filed);
              if (!after.cardIn) wrong.push(`${where}: a partner who has left is waited for`);
              if (after.holdsAScore !== hasAScore) wrong.push(`${where}: leaving changed what the card is`);
            }
          }
        }
        expect(wrong).toEqual([]);
      });
    }
  }
  it("CONTROL: the sweep held sides with no score, sides with one, and balls that could change the order", () => {
    expect(TEAM_FORMATS.length).toBeGreaterThanOrEqual(8);
    expect(refused).toBeGreaterThan(100);
    expect(stood).toBeGreaterThan(100);
    expect(couldStillChange).toBeGreaterThan(50);
  });
});

import { marginRefusal as qsMarginRefusal, marginToHoles as qsMarginToHoles, resolveMatch as qsResolve } from "@/lib/domain/match";
import { nassauNets as qsNassauNets } from "@/lib/domain/derived-games";
import { pairingPoints as qsPairingPoints } from "@/lib/domain/league-meeting";
import { breakMatchTie as qsBreakMatchTie, STANDARD_COUNTBACK as QS_COUNTBACK } from "@/lib/domain/match-tiebreak";
import { holesDiffOf as qsHolesDiffOf } from "@/lib/domain/holes-diff";
import {
  ninesRefusal as qsNinesRefusal,
  ninesToKeep as qsNinesToKeep,
  readResultOnly as qsReadResultOnly,
  resultOnlyColumn as qsResultOnlyColumn,
  type NineResult as QsNine,
} from "@/lib/domain/result-only";

/**
 * A PHONED-IN RESULT HAS NO HOLES (QS2, QS3, QG2), over every result a match can
 * finish on (Rule 3.2a: won by a lead greater than the holes left, or after the
 * last hole), at 9 and 18 holes, with every set of nines the form can send.
 *
 * Invariants, from the Rules and the Golf Pro's ruling of 8 Dec 2026:
 *   - a Nassau pays EXACTLY what was declared: the overall to the match's
 *     winner, each nine given to its winner, a nine not given nothing, unless the
 *     one given was not the match winner's: whoever wins the match has won a nine, so
 *     the other is his (the Golf Pro, 25 Dec 2026); over
 *     nine holes the match is the whole Nassau; a halve with no nines is level;
 *     every Nassau sums to nought;
 *   - league Nassau points are the same declared segments;
 *   - a Final result contributes no hole to holes won or holes lost, and its
 *     margin to won less lost; no countback ever finds a winner in it;
 *   - the same card TAPPED (no mark) is read exactly as before: holes from the card.
 */
describe("matrix: a phoned-in result never contributes holes; a tapped card is unchanged", () => {
  const results = (total: number): Array<{ winner: QsNine; margin: string }> => {
    const out: Array<{ winner: QsNine; margin: string }> = [{ winner: "H", margin: "" }];
    const margins = ["1 UP", "2 UP"];
    for (let lead = 1; lead <= total; lead += 1) for (let toPlay = 1; toPlay < total; toPlay += 1) margins.push(`${lead}&${toPlay}`);
    for (const winner of ["A", "B"] as const) {
      for (const margin of margins) if (qsMarginRefusal(winner, margin, total) === null) out.push({ winner, margin });
    }
    return out;
  };
  const NINES: Array<QsNine | null> = [null, "A", "B", "H"];
  const sign = (w: QsNine | null): number => (w === "A" ? 1 : w === "B" ? -1 : 0);
  const STAKE = 1000;

  for (const total of [9, 18]) {
    it(`${total} holes: every result and every set of nines pays only what was declared`, () => {
      let cells = 0;
      for (const { winner, margin } of results(total)) {
        const holes = qsMarginToHoles(winner, margin, total);
        expect(qsResolve(holes).winner).toBe(winner);
        for (const front of NINES) {
          for (const back of NINES) {
            const nines = qsNinesToKeep(winner, total, { front, back });
            if (qsNinesRefusal(winner, nines, { a: "zz-Ann", b: "zz-Bea" }, margin, "players")) continue;
            const ro = qsReadResultOnly({ holes, resultOnly: qsResultOnlyColumn(holes, nines) });
            expect(ro).toEqual(nines);
            cells += 1;
            const nets = qsNassauNets({ matchId: "m", sideA: ["ann"], sideB: ["bea"], holes, resultOnly: ro, startHole: 1, ending: AS_PLAYED, stakeCents: STAKE });
            const ann = nets.find((n) => n.playerId === "ann")?.netCents ?? 0;
            expect(nets.reduce((s, n) => s + n.netCents, 0)).toBe(0);
            const notHis = (given: QsNine | null) => winner !== "H" && given !== null && given !== winner;
            const front9 = nines.front ?? (notHis(nines.back) ? winner : null);
            const back9 = nines.back ?? (notHis(nines.front) ? winner : null);
            const declared = total <= 9 ? sign(winner) : sign(winner) + sign(front9) + sign(back9);
            expect(ann).toBe(declared * STAKE);
            const [pa, pb] = qsPairingPoints(pairingCard(holes, { resultOnly: ro }), "nassau");
            const half = (w: QsNine | null) => (w === null ? [0, 0] : w === "A" ? [1, 0] : w === "B" ? [0, 1] : [0.5, 0.5]);
            const segs: Array<QsNine | null> =
              total <= 9 ? [winner] : winner === "H" && nines.front === null && nines.back === null ? ["H", "H", "H"] : [front9, back9, winner];
            const want = segs.map(half).reduce((s, x) => [s[0] + x[0], s[1] + x[1]], [0, 0]);
            expect([pa, pb]).toEqual(want);
          }
        }
        // Standings: no hole in, the margin in won less lost; no countback winner.
        const ro = qsReadResultOnly({ holes, resultOnly: qsResultOnlyColumn(holes, { front: null, back: null }) });
        const players = [
          { id: "ann", name: "zz-Ann", handicap: 0, seed: 1 },
          { id: "bea", name: "zz-Bea", handicap: 0, seed: 2 },
        ];
        const match = { id: "m", stageId: "s", groupId: "g", round: 1, playerAId: "ann", playerBId: "bea", holes, resultOnly: ro };
        const stats = aggregateStats(players, [match], DEFAULT_SCORING);
        expect(stats.get("ann")).toMatchObject({ holesWon: 0, holesLost: 0, resultOnlyMatches: 1 });
        expect(qsHolesDiffOf(stats.get("ann")!)).toBe(qsResolve(holes).lead);
        expect(qsBreakMatchTie(holes, Array.from({ length: total }, (_, i) => i + 1), QS_COUNTBACK, true).winner).toBeNull();
        // The same card tapped: holes from the card, exactly as before the mark.
        const tapped = aggregateStats(players, [{ ...match, resultOnly: null }], DEFAULT_SCORING);
        expect(tapped.get("ann")).toMatchObject({ holesWon: qsResolve(holes).holesWonA, holesLost: qsResolve(holes).holesWonB });
        const tappedNets = qsNassauNets({ matchId: "m", sideA: ["ann"], sideB: ["bea"], holes, startHole: 1, ending: AS_PLAYED, stakeCents: STAKE });
        const onCard = (slice: typeof holes) => (slice.some((h) => h !== null) && qsResolve(slice).complete ? sign(qsResolve(slice).winner) : 0);
        const cardSegs = total > 9 ? [holes.slice(0, 9), holes.slice(9, 18), holes] : [holes];
        expect(tappedNets.find((n) => n.playerId === "ann")?.netCents ?? 0).toBe(cardSegs.map(onCard).reduce((s, x) => s + x, 0) * STAKE);
      }
      expect(cells).toBeGreaterThan(total === 18 ? 300 : 20);
    });
  }
});

// ── A side match's tap card: the SIDE's shots where the side plays one ball (8 Dec 2026) ──
// Rules of Handicapping, Appendix C, match play: foursomes 50% of the partners' COMBINED course
// handicaps; greensomes and Chapman 60% of the lower and 40% of the higher; a scramble of two 35/15;
// each of the unrounded figures, rounded ONCE, and the higher SIDE receives the difference off the
// lower side, dealt hardest hole first. A four-ball is each ball at 90%, off the lowest of the four.
// Worked here in whole numbers (a course handicap x 11,300 is exact), dealt by a loop over the holes
// sorted by index: a route `sideHandicapFromPartners` and `matchStrokesPerHole` do not take.
import { sideMatchShots } from "@/lib/domain/side-match-shots";
import { sideHandicapFromPartners } from "@/lib/services/teams";

describe("cell: a side match's tap card prices a one-ball side as the SIDE (foursomes found 8 Dec 2026)", () => {
  // The whites: CR 72.3, slope 136, par 72. Indexes have a decimal place.
  const WHITES = { courseRating: 72.3, slopeRating: 136, par: 72 };
  const times11300 = (index: number) => Math.round(index * 10) * 136 * 10 + (7230 - 7200) * 113;
  /** n / d to the nearest whole, a half upwards, for d > 0. */
  const halfUp = (n: number, d: number) => {
    const q = Math.floor((2 * n + d) / (2 * d));
    return q === 0 ? 0 : q;
  };
  /** The shares Appendix C gives a side of two, lower handicap first. */
  const SHARES: Record<string, [number, number]> = {
    Foursomes: [50, 50],
    "Alternate Shot": [50, 50],
    Greensomes: [60, 40],
    "Chapman / Pinehurst": [60, 40],
    Scramble: [35, 15],
  };
  const sideOnPaper = (pair: [number, number], shares: [number, number]) => {
    const [lo, hi] = [...pair].sort((a, b) => a - b);
    return halfUp(times11300(lo) * shares[0] + times11300(hi) * shares[1], 1_130_000);
  };
  /** Strokes dealt one at a time, hardest (lowest index) first, round again past the last hole. */
  const dealt = (strokes: number, indexes: number[]) => {
    const out = indexes.map(() => 0);
    const order = indexes.map((s, h) => ({ s, h })).sort((x, y) => x.s - y.s).map((x) => x.h);
    for (let k = 0; k < strokes; k += 1) out[order[k % indexes.length]] += 1;
    return out;
  };
  const CARDS: Record<string, number[]> = {
    eighteen: [7, 3, 15, 1, 11, 5, 17, 9, 13, 8, 14, 18, 2, 12, 16, 4, 10, 6],
    "a nine, re-ranked": [4, 2, 8, 1, 6, 3, 9, 5, 7],
  };
  // [side A's indexes, side B's indexes]: sides far apart, near level, a plus partner, the higher side drawn first.
  const DRAWS: Array<[[number, number], [number, number]]> = [
    [[7.6, 12.4], [18.5, 23.3]],
    [[0.0, 3.7], [28.9, 36.0]],
    [[-2.4, 9.1], [14.8, 15.2]],
    [[11.0, 11.0], [10.9, 11.2]],
    [[23.3, 18.5], [12.4, 7.6]],
  ];
  let cells = 0;
  for (const [format, shares] of Object.entries(SHARES)) {
    for (const [cardName, index] of Object.entries(CARDS)) {
      for (const [a, b] of DRAWS) {
        it(`${format}, ${cardName}: ${a.join(" & ")} v ${b.join(" & ")}`, () => {
          cells += 1;
          const exact = (i: number) => courseHandicapExact(i, WHITES);
          const priced = (pair: [number, number]) =>
            sideHandicapFromPartners(pair.map((i) => ({ exact: exact(i), withdrawn: false, parStrokes: 0 })), { format, handicapAllowance: 0, allowanceWeights: null, scoringBasis: "net" });
          const [pa, pb] = [sideOnPaper(a, shares), sideOnPaper(b, shares)];
          expect([priced(a), priced(b)], "each side plays off").toEqual([pa, pb]);
          const rows = sideMatchShots({
            ball: "side",
            sides: [
              { playing: priced(a), members: a.map((_, k) => ({ playerId: `a${k}`, name: `A${k}` })) },
              { playing: priced(b), members: b.map((_, k) => ({ playerId: `b${k}`, name: `B${k}` })) },
            ],
            strokeIndex: index,
          });
          const low = Math.min(pa, pb);
          const want = [pa, pa, pb, pb].map((p) => dealt(p - low, index));
          expect(rows.map((r) => r.perHole), "every partner's row is the side's").toEqual(want);
          // Invariants: partners carry one row between them; the lower side receives nothing; the higher, the difference.
          expect(rows[0].perHole).toEqual(rows[1].perHole);
          expect(rows[2].perHole).toEqual(rows[3].perHole);
          const total = (r: { perHole: number[] }) => r.perHole.reduce((s, n) => s + n, 0);
          expect(Math.min(total(rows[0]), total(rows[2]))).toBe(0);
          expect(Math.max(total(rows[0]), total(rows[2]))).toBe(Math.abs(pa - pb));
        });
      }
    }
  }

  it("four-ball on the same card: each ball 90% of its own figure, rounded once, off the lowest of the four", () => {
    cells += 1;
    const four = [7.6, 12.4, 18.5, 23.3];
    // 9.4469, 15.2239, 22.5655, 28.3425 at 90%: 8.50 -> 9 (8.5022), 13.70 -> 14, 20.31 -> 20, 25.51 -> 26.
    const playing = four.map((i) => halfUp(times11300(i) * 90, 1_130_000));
    expect(playing).toEqual([9, 14, 20, 26]);
    const rows = sideMatchShots({
      ball: "own",
      players: four.map((_, k) => ({ playerId: `p${k}`, name: `P${k}`, playing: playing[k] })),
      strokeIndex: CARDS.eighteen,
    });
    expect(rows.map((r) => r.perHole)).toEqual(playing.map((p) => dealt(p - 9, CARDS.eighteen)));
  });

  it("CONTROL: pricing each foursomes partner alone (the old card) gives a different card, and rounding first a different side", () => {
    // Each partner at 50% of their own figure, off the lowest single player: 5, 8, 11, 14 -> 0, 3, 6, 9 strokes.
    const own = [7.6, 12.4, 18.5, 23.3].map((i) => halfUp(times11300(i) * 50, 1_130_000));
    expect(own).toEqual([5, 8, 11, 14]);
    const old = sideMatchShots({
      ball: "own",
      players: own.map((p, k) => ({ playerId: `p${k}`, name: `P${k}`, playing: p })),
      strokeIndex: CARDS.eighteen,
    });
    const side = [12, 12, 25, 25].map((p) => dealt(p - 12, CARDS.eighteen));
    // The low player receives nothing either way; every other partner's row is wrong on the old card.
    expect(old[0].perHole).toEqual(side[0]);
    for (const k of [1, 2, 3]) expect(old[k].perHole, `partner ${k}`).not.toEqual(side[k]);
    // Rounding each partner first: 23 + 28 = 51, half 25.5 -> 26, where the Rule gives 25.
    expect(halfUp((23 + 28) * 50, 100)).toBe(26);
    expect(sideOnPaper([18.5, 23.3], SHARES.Foursomes)).toBe(25);
    expect(cells).toBe(Object.keys(SHARES).length * Object.keys(CARDS).length * DRAWS.length + 1);
  });
});

// ── A side match played from its OWN tees is priced off them (Fable's finding A on #1644, 8 Dec 2026) ──
// Rules of Handicapping 6.1: a Course Handicap is worked from the tees PLAYED. A pair that names where it
// played (`nameMatchVenue`) names a fact about that match, so its sides are priced off the match's set,
// then the round's, then the tournament's, on the match's course where it names one: the chain
// `roundCourseHandicaps` walks for the stored result and, since `teamsForStage` takes the match as a
// REQUIRED argument, for the tap card and Score entry too. Worked here in whole numbers (a course
// handicap x 11,300 is exact; ratings in hundredths), by a route the code does not take.
describe("cell: a side match on its own tees is priced off the match's set, not the round's", () => {
  const SET = {
    white: { id: "white", courseId: "home", name: "White", courseRating: 72.3, slopeRating: 136, par: 72, position: 0 },
    blue: { id: "blue", courseId: "home", name: "Blue", courseRating: 70.1, slopeRating: 120, par: 72, position: 1 },
    gold: { id: "gold", courseId: "away", name: "Gold", courseRating: 71.4, slopeRating: 131, par: 72, position: 0 },
    silver: { id: "silver", courseId: "away", name: "Silver", courseRating: 68.8, slopeRating: 114, par: 72, position: 1 },
  } as const;
  type TeeSet = (typeof SET)[keyof typeof SET];
  const viewsOf = (courseId: string, sets: TeeSet[]) =>
    teeViewsOf({
      id: courseId,
      name: `zz-${courseId}`,
      pars: "[]",
      yards: "[]",
      strokeIndex: "[]",
      tees: sets.map((t) => ({ ...t, gender: "any", pars: "[]", yards: "[]", strokeIndex: "[]" })),
    });
  const tees = [...viewsOf("home", [SET.white, SET.blue]), ...viewsOf("away", [SET.gold, SET.silver])];
  const times11300 = (index: number, t: TeeSet) =>
    Math.round(index * 10) * t.slopeRating * 10 + (Math.round(t.courseRating * 100) - t.par * 100) * 113;
  const halfUp = (n: number, d: number) => {
    const q = Math.floor((2 * n + d) / (2 * d));
    return q === 0 ? 0 : q;
  };
  const SHARES: Record<string, [number, number]> = { Foursomes: [50, 50], Greensomes: [60, 40], Scramble: [35, 15] };
  const sideOnPaper = (pair: [number, number], shares: [number, number], t: TeeSet) => {
    const [lo, hi] = [...pair].sort((a, b) => a - b);
    return halfUp(times11300(lo, t) * shares[0] + times11300(hi, t) * shares[1], 1_130_000);
  };
  // Where the match says it played, and the set the Rules then price it off. The round is at home, tees unnamed: the Whites.
  const VENUES: Array<{ label: string; match: { teeId: string | null; courseId: string | null } | null; set: TeeSet }> = [
    { label: "the match names the Blues at home", match: { teeId: "blue", courseId: "home" }, set: SET.blue },
    { label: "the match moves away and names the Silvers", match: { teeId: "silver", courseId: "away" }, set: SET.silver },
    { label: "the match moves away, no set named: the away course's first set", match: { teeId: null, courseId: "away" }, set: SET.gold },
    { label: "the match names the round's own Whites", match: { teeId: "white", courseId: "home" }, set: SET.white },
    { label: "the match names nothing: the round's", match: { teeId: null, courseId: null }, set: SET.white },
    { label: "no match (a medal's sides): the round's", match: null, set: SET.white },
  ];
  const DRAWS: Array<[[number, number], [number, number]]> = [
    [[7.6, 12.4], [18.5, 23.3]],
    [[0.0, 3.7], [28.9, 36.0]],
    [[-2.4, 9.1], [14.8, 15.2]],
    [[23.3, 18.5], [12.4, 7.6]],
  ];
  const SI = [7, 3, 15, 1, 11, 5, 17, 9, 13, 8, 14, 18, 2, 12, 16, 4, 10, 6];
  const dealt = (strokes: number) => {
    const out = SI.map(() => 0);
    const order = SI.map((s, h) => ({ s, h })).sort((x, y) => x.s - y.s).map((x) => x.h);
    for (let k = 0; k < strokes; k += 1) out[order[k % SI.length]] += 1;
    return out;
  };
  const playerOf = (side: string, k: number, index: number) => ({ id: `${side}${k}`, handicap: index, teeId: null, gender: null });
  /** The side figure the app gives, through the chain `teamsForStage` hands the match to. */
  const priced = (pair: [number, number], side: string, format: string, match: (typeof VENUES)[number]["match"], field: ReturnType<typeof playerOf>[]) => {
    const hcp = roundCourseHandicaps({
      tees,
      players: pair.map((i, k) => playerOf(side, k, i)),
      field,
      flightTeeOf: new Map(),
      match,
      stage: { courseId: "home", teeId: null },
      event: { defaultTeeId: null, courseId: "home", customPars: "", customStrokeIndex: "", teePolicy: "own" },
      holes: 18,
    });
    return sideHandicapFromPartners(
      pair.map((_, k) => ({ exact: hcp.exact(`${side}${k}`)!, withdrawn: false, parStrokes: 0 })),
      { format, handicapAllowance: 0, allowanceWeights: null, scoringBasis: "net" },
    );
  };
  let cells = 0;
  for (const [format, shares] of Object.entries(SHARES)) {
    for (const venue of VENUES) {
      for (const [a, b] of DRAWS) {
        it(`${format}, ${venue.label}: ${a.join(" & ")} v ${b.join(" & ")}`, () => {
          cells += 1;
          const field = [...a.map((i, k) => playerOf("a", k, i)), ...b.map((i, k) => playerOf("b", k, i))];
          const [pa, pb] = [sideOnPaper(a, shares, venue.set), sideOnPaper(b, shares, venue.set)];
          const [ga, gb] = [priced(a, "a", format, venue.match, field), priced(b, "b", format, venue.match, field)];
          expect([ga, gb], `each side plays off (${venue.set.name})`).toEqual([pa, pb]);
          const rows = sideMatchShots({
            ball: "side",
            sides: [
              { playing: ga, members: a.map((_, k) => ({ playerId: `a${k}`, name: `A${k}` })) },
              { playing: gb, members: b.map((_, k) => ({ playerId: `b${k}`, name: `B${k}` })) },
            ],
            strokeIndex: SI,
          });
          const low = Math.min(pa, pb);
          expect(rows.map((r) => r.perHole), "the dots: the higher side receives the difference").toEqual([pa, pa, pb, pb].map((p) => dealt(p - low)));
        });
      }
    }
  }

  it("CONTROL: off the round's Whites the first draw is a different match (13 strokes, not 11), and rounding first a third (12)", () => {
    const draw = DRAWS[0];
    const blue = draw.map((p) => sideOnPaper(p, SHARES.Foursomes, SET.blue));
    const white = draw.map((p) => sideOnPaper(p, SHARES.Foursomes, SET.white));
    // Off the Blues: (6.1708 + 11.2681) / 2 = 8.7195 -> 9; (17.7460 + 22.8434) / 2 = 20.2947 -> 20.
    expect(blue).toEqual([9, 20]);
    // Off the Whites: 12.3354 -> 12; 25.4540 -> 25.
    expect(white).toEqual([12, 25]);
    expect(blue[1] - blue[0]).not.toBe(white[1] - white[0]);
    // Rounding each partner first off the Blues: (6 + 11) / 2 = 8.5 -> 9, (18 + 23) / 2 = 20.5 -> 21: 12.
    const whole = (i: number) => halfUp(times11300(i, SET.blue), 11_300);
    expect(halfUp((whole(18.5) + whole(23.3)) * 50, 100) - halfUp((whole(7.6) + whole(12.4)) * 50, 100)).toBe(12);
    // Every venue that names another set gives at least one draw a different side figure from the round's.
    for (const v of VENUES.filter((x) => x.set.id !== "white")) {
      const differs = DRAWS.some(([a, b]) =>
        [a, b].some((p) => sideOnPaper(p, SHARES.Foursomes, v.set) !== sideOnPaper(p, SHARES.Foursomes, SET.white)),
      );
      expect(differs, v.label).toBe(true);
    }
    expect(cells).toBe(Object.keys(SHARES).length * VENUES.length * DRAWS.length);
  });
});

/**
 * A SIDE SHARING ONE BALL, OFF TEES OF A HIGHER PAR (Golf Product Lead, ruling 5, 13 Dec 2026; Rule 6.2b(i) for the strokes,
 * CONGU's guidance v1.7 for a side's share of them). The side gets the average of its partners' strokes for the pars, added whole
 * after the shares, and is rounded once. Worked here in whole numbers: a course handicap x 1,130 is exact, the shares are in
 * hundredths and the pars are divided by the size of the side only at the end.
 */
describe("cell: a side sharing one ball, off tees of a higher par", () => {
  // Home par 71, forward par 73; a middle set of par 72 rated so that 15.2 is the same 14.47257 as off the forward set.
  const SET = {
    home: { courseRating: 70.3, slopeRating: 124, par: 71 },
    forward: { courseRating: 71.6, slopeRating: 118, par: 73 },
    middle: { courseRating: 70.6, slopeRating: 118, par: 72 },
  } as const;
  type Tee = keyof typeof SET;
  type Partner = readonly [index: number, tee: Tee, withdrawn?: boolean];
  const tees = teeViewsOf({
    id: "zz", name: "zz", pars: "[]", yards: "[]", strokeIndex: "[]",
    tees: (Object.keys(SET) as Tee[]).map((id, position) => ({ id, courseId: "zz", name: id, position, gender: "any", pars: "[]", yards: "[]", strokeIndex: "[]", ...SET[id] })),
  });
  const SHARES: Record<string, number[]> = {
    Foursomes: [50, 50], "Alternate Shot": [50, 50], Greensomes: [60, 40], "Chapman / Pinehurst": [60, 40],
    "Scramble of two": [35, 15], "Scramble of four": [25, 20, 15, 10],
  };
  const x1130 = ([index, t]: Partner) => Math.round(index * 10) * SET[t].slopeRating + (Math.round(SET[t].courseRating * 10) - SET[t].par * 10) * 113;
  const halfUp = (n: number, d: number) => Math.floor((2 * n + d) / (2 * d)) + 0;
  /** The Rules' figure. `lowest` is the lowest par anybody in the field plays. */
  const onPaper = (game: string, side: readonly Partner[], lowest: number, given = true) => {
    const shares = [...side].map(x1130).sort((a, b) => a - b).reduce((sum, c, i) => sum + c * SHARES[game][i], 0);
    const pars = given ? side.reduce((sum, [, t]) => sum + SET[t].par - lowest, 0) : 0;
    return halfUp(shares * side.length + pars * 113_000, 113_000 * side.length);
  };
  /** The app's figure, through the round's own handicaps: somebody else in the field is on the home set. */
  const inTheApp = (game: string, side: readonly Partner[], round: { scoringBasis?: string; holes?: number; handicapAllowance?: number } = {}) => {
    const players = side.map(([handicap, teeId], k) => ({ id: `p${k}`, handicap, teeId, gender: null }));
    const hcp = roundCourseHandicaps({
      tees, players, field: [...players, { id: "zz-other", handicap: 9.6, teeId: "home", gender: null }], flightTeeOf: new Map(), match: null,
      stage: { courseId: "zz", teeId: null }, event: { defaultTeeId: "home", courseId: "zz", customPars: "", customStrokeIndex: "", teePolicy: "own" }, holes: round.holes ?? 18,
    });
    return sideHandicapFromPartners(
      side.map(([, , gone], k) => ({ exact: hcp.exact(`p${k}`)!, withdrawn: gone ?? false, parStrokes: hcp.parStrokes(`p${k}`) })),
      { format: game.startsWith("Scramble") ? "Scramble" : game, handicapAllowance: round.handicapAllowance ?? 0, allowanceWeights: null, scoringBasis: round.scoringBasis ?? "net" },
    );
  };
  const HOME: Partner[] = [[9.6, "home"], [15.2, "home"]];
  const FORWARD: Partner[] = [[9.6, "forward"], [15.2, "forward"]];
  const MIXED: Partner[] = [[9.6, "home"], [15.2, "forward"]];

  // The ruling's own cells, by hand. Home 9.83451 and 15.97965; forward 8.62478 and 14.47257.
  for (const [cell, game, side, plays, opponents, theyPlay] of [
    ["5-a: both forward, 11.54867 + 2", "Foursomes", FORWARD, 14, HOME, 13],
    ["5-b: one forward, 12.15354 + 1, and the match is level", "Foursomes", MIXED, 13, HOME, 13],
    ["5-c: both forward, 10.96390 + 2", "Greensomes", FORWARD, 13, HOME, 12],
    ["5-d: both forward, 5.18956 + 2", "Scramble of two", FORWARD, 7, HOME, 6],
    ["5-e: pars of 71 and 72, 12.15354 + a half, rounded once", "Foursomes", [[9.6, "home"], [15.2, "middle"]], 13, HOME, 13],
  ] as const) {
    it(`${cell}: ${game}`, () => {
      expect([inTheApp(game, side), inTheApp(game, opponents)]).toEqual([plays, theyPlay]);
      expect([onPaper(game, side, 71), onPaper(game, opponents, 71)]).toEqual([plays, theyPlay]);
    });
  }

  it("5-f: counted against par there are none, and none over nine holes, whose pars no tee says", () => {
    for (const scoringBasis of ["stableford", "modified-stableford"]) expect(inTheApp("Foursomes", FORWARD, { scoringBasis })).toBe(12);
    // Half of 8.62478 and of 14.47257, then half of the two together: 5.774.
    expect(inTheApp("Foursomes", FORWARD, { holes: 9 })).toBe(6);
  });

  it("a partner who has left the field is in neither the shares nor the average, and a committee's own percentage keeps the strokes whole", () => {
    // 35% and 15% of the two who play, 3.44208 + 2.17089, and the average of 0 and 2.
    expect(inTheApp("Scramble of two", [[9.6, "home"], [15.2, "forward"], [26.7, "forward", true]])).toBe(7);
    // 40% of 23.09735 is 9.23894; two for the pars, not 40% of two.
    expect(inTheApp("Foursomes", FORWARD, { handicapAllowance: 40 })).toBe(11);
  });

  it("every game, every pair of sets, every index: the paper's figure", () => {
    let moved = 0, halves = 0, cells = 0;
    const indexes = [-2.4, 0, 3.7, 9.6, 12.1, 15.2, 18.5, 24.8, 36];
    const sets = Object.keys(SET) as Tee[];
    for (const game of Object.keys(SHARES)) {
      const four = SHARES[game].length === 4;
      for (const a of indexes) for (const b of indexes) for (const ta of sets) for (const tb of sets) {
        const side: Partner[] = four ? [[a, ta], [b, tb], [11.3, "home"], [20.6, "middle"]] : [[a, ta], [b, tb]];
        const want = onPaper(game, side, 71);
        expect(inTheApp(game, side), `${game}: ${JSON.stringify(side)}`).toBe(want);
        cells += 1;
        if (want !== onPaper(game, side, 71, false)) moved += 1;
        const none = onPaper(game, side, 71, false);
        // Rounded first and the average rounded after it, a half becomes a whole stroke.
        const sum = side.reduce((n, [, t]) => n + SET[t].par - 71, 0);
        if (sum % side.length !== 0 && want !== none + halfUp(sum, side.length)) halves += 1;
      }
    }
    expect(cells).toBe(6 * 81 * 9);
    // The sweep can tell: most sides move, and many would be a stroke out if rounded twice.
    expect(moved).toBeGreaterThan(cells / 2);
    expect(halves).toBeGreaterThan(200);
  });
});

/**
 * OFF WHATEVER TEE THEY WENT, THE MATCH IS THE ONE THEY PLAYED (12 Dec 2026). Rule 3.2a(3): over when one side leads by
 * more holes than are LEFT TO PLAY.
 *
 * Each story is written in the order it was PLAYED and worked by hand once; the hole a group started on may not change a
 * figure of it. The card is then laid out by hole NUMBER, as it is stored, and the round's tee sheet says where they went.
 *
 *   18 holes   A wins five, nine halved     after 14: 5 up, 4 left. 5&4, holes 5 and 0.
 *              and B wins the last four     nobody's: still 5&4, 5 and 0.
 *              A wins five, eight halved    after 13: 5 up, 5 left. Dormie, not over.
 *              A wins one, 17 halved        1 UP, 1 and 0.      Eighteen halved   AS.
 *    9 holes   A wins three, four halved    after 7: 3 up, 2 left. 3&2, 3 and 0. And B wins the last two: the same.
 *              A wins three, three halved   after 6: 3 up, 3 left. Not over.
 */
describe("a match off any tee, through the sheet, the table and the words", () => {
  const STORIES: Array<{ played: string; over: boolean; text: string; a: number; b: number }> = [
    { played: "AAAAA" + "H".repeat(9) + "....", over: true, text: "5&4", a: 5, b: 0 },
    { played: "AAAAA" + "H".repeat(9) + "BBBB", over: true, text: "5&4", a: 5, b: 0 },
    { played: "AAAAA" + "H".repeat(8) + ".....", over: false, text: "", a: 5, b: 0 },
    { played: "A" + "H".repeat(17), over: true, text: "1 UP", a: 1, b: 0 },
    { played: "H".repeat(18), over: true, text: "AS", a: 0, b: 0 },
    { played: "AAAHHHH..", over: true, text: "3&2", a: 3, b: 0 },
    { played: "AAAHHHHBB", over: true, text: "3&2", a: 3, b: 0 },
    { played: "AAAHHH...", over: false, text: "", a: 3, b: 0 },
  ];
  /** Played from `start`, laid out by hole number. */
  const laidOut = (played: string, start: number): HoleResult[] => {
    const card: HoleResult[] = new Array(played.length).fill(null);
    [...played].forEach((c, i) => {
      card[(start - 1 + i) % played.length] = c === "." ? null : (c as "A" | "B" | "H");
    });
    return card;
  };
  const sheet = (start: number, playerIds: string[]) =>
    JSON.stringify({ savedAt: "", startType: "shotgun", groups: [{ name: "zz", startHole: start, time: "9:00", playerIds }] });
  const IN_PLAY = { status: "live", completedAt: null };
  const FINISHED = { status: "completed", completedAt: new Date(MATCH_PLAY_ORDER_FROM.getTime() - 1) };
  const [ann, bea] = field(2);
  let cells = 0;

  for (const s of STORIES) {
    for (let start = 1; start <= s.played.length; start += 1) {
      it(`${s.played} off the ${start}: ${s.text || "not over"}`, () => {
        const holes = laidOut(s.played, start);
        const row = { stageId: "r", holes: JSON.stringify(holes), playerAId: ann.id, playerBId: bea.id, teamAId: "", teamBId: "" };
        const rounds = [{ id: "r", teeSheet: sheet(start, [ann.id, bea.id]) }];
        const { startHole } = matchStartsIn(IN_PLAY, rounds, () => [])(row);
        const r = resolveMatch(holes, startHole);
        expect([matchIsOver(holes, startHole), r.resultText, r.holesWonA, r.holesWonB]).toEqual([s.over, s.text, s.a, s.b]);

        const match: Match = { id: "m", stageId: "r", groupId: "g", round: 1, playerAId: ann.id, playerBId: bea.id, holes, startHole };
        const stats = aggregateStats([ann, bea], [match], DEFAULT_SCORING).get(ann.id)!;
        expect(stats).toMatchObject({ played: s.over ? 1 : 0, wins: s.over && s.text !== "AS" ? 1 : 0, holesWon: s.a, holesLost: s.b });

        // A tournament finished before the rule began reads its card from the 1st, as its table was published.
        expect(matchStartsIn(FINISHED, rounds, () => [])(row)).toEqual({ startHole: 1, wentOff: 1 });
        cells += 1;
      });
    }
  }

  it("covered every tee of both lengths", () => {
    expect(cells).toBe(5 * 18 + 3 * 9);
  });

  /**
   * AND WITH STROKES, from two tees of different par. Ann 10.4 off 72.0/125, par 72; Bea 3.7 off 70.1/118, par 71.
   *   Ann  10.4 x 125 / 113 + (72.0 - 72) = 11.5044 -> 12, and 1 for the par she gives away (Rule 6.2b): 13.
   *   Bea   3.7 x 118 / 113 + (70.1 - 71) =  2.9637 ->  3.
   *   Ann receives 10: stroke index 1 to 10, which here are holes 1, 2, 4, 6, 8, 10, 13, 16, 17 and 18.
   * Both take four at every hole, so Ann wins those ten and the rest are halved. Off the 10th: 10, 13, 16, 17, 18 and
   * 1, 2 make her 7 up after eleven with 7 left; the 3rd is halved: 7 up, 6 left. 7&6 on the 3rd green, seven holes won.
   * Read from the 1st it would be 7&5 on the 13th. Without the stroke for the pars, 7&5 on the 4th.
   */
  it("off the 10th, with strokes from two tees of different par: 7&6", () => {
    const si = [7, 3, 15, 1, 11, 5, 17, 9, 13, 8, 14, 18, 2, 12, 16, 4, 10, 6];
    const playing = (index: number, rating: number, slope: number, par: number, parStrokes: number) =>
      roundPlayingHandicap(courseHandicapExact(index, { courseRating: rating, slopeRating: slope, par }), 100, parStrokes);
    const fours = new Array(18).fill(4);
    const read = (parStrokes: number, start: number) =>
      resolveMatch(deriveNetHoles(fours, fours, playing(10.4, 72, 125, 72, parStrokes), playing(3.7, 70.1, 118, 71, 0), si, 18), start);
    expect([playing(10.4, 72, 125, 72, 1), playing(3.7, 70.1, 118, 71, 0)]).toEqual([13, 3]);
    expect(read(1, 10)).toMatchObject({ resultText: "7&6", holesWonA: 7, holesWonB: 0 });
    expect(read(1, 1).resultText).toBe("7&5");
    expect(read(0, 10).resultText).toBe("7&5");
  });
});

/**
 * HOW MANY STROKES A MATCH GIVES: THE DIFFERENCE OF THE WHOLE PLAYING HANDICAPS (Golf Product Lead, ruling 1, 13 Dec 2026).
 *
 * Rule 6.2a makes each player's, or each side's, Playing Handicap a whole number, and Appendix C has the lowest play off
 * nought and the others receive their own less his. The USGA's committee guidance (US pages only) takes the allowance of the
 * UNROUNDED difference instead, and the two can be a stroke apart. R1 to R4 are four such pairings; R5 is the USGA's own
 * foursomes example, where they agree, so a test that cannot tell the two apart is seen. Worked in whole numbers: a course
 * handicap x 11,300 is exact, and the shares are whole per cent.
 */
describe("cell: a match's strokes are the difference of the two whole playing handicaps", () => {
  const HOME = { courseRating: 70.3, slopeRating: 124, par: 71 };
  const RULE = { courseRating: 71.0, slopeRating: 125, par: 71 };
  const USGA = { courseRating: 72.3, slopeRating: 135, par: 72 };
  type Set = typeof HOME;
  const SI = [7, 11, 3, 15, 1, 17, 9, 5, 13, 8, 12, 4, 16, 2, 18, 10, 6, 14];
  const halfUp = (n: number, d: number) => Math.floor((2 * n + d) / (2 * d));
  const x1130 = (index: number, t: Set) => Math.round(index * 10) * t.slopeRating + (Math.round(t.courseRating * 10) - t.par * 10) * 113;
  /** A side's share x 113,000, lowest handicap first. */
  const share = (side: number[], shares: number[], t: Set) => [...side].sort((a, b) => a - b).reduce((sum, i, k) => sum + x1130(i, t) * shares[k], 0);

  const CELLS = [
    { r: "R1", format: "Match Play", shares: [100], t: RULE, low: [8.6], high: [10.3], plays: [10, 11], receives: 1, otherWay: 2 },
    { r: "R2", format: "Four-Ball", shares: [90], t: HOME, low: [9.6], high: [15.2], plays: [9, 14], receives: 5, otherWay: 6 },
    { r: "R3", format: "Foursomes", shares: [50, 50], t: HOME, low: [4.2, 7.3], high: [9.6, 14.3], plays: [6, 12], receives: 6, otherWay: 7 },
    { r: "R4", format: "Greensomes", shares: [60, 40], t: HOME, low: [4.2, 7.9], high: [9.6, 15.2], plays: [6, 12], receives: 6, otherWay: 7 },
    { r: "R5", format: "Foursomes", shares: [50, 50], t: USGA, low: [8.4, 12.6], high: [11.4, 15.2], plays: [13, 16], receives: 3, otherWay: 3 },
  ];
  /** The app's figure for a ball: one player's own, or the side's where it is shared. */
  const inTheApp = (c: (typeof CELLS)[number], side: number[]) => {
    const round = { format: c.format, type: "Round Robin", scoringBasis: "net", handicapAllowance: 0 };
    const exact = side.map((i) => courseHandicapExact(i, c.t));
    if (side.length === 1) return playingHandicapInRound(matchPricing(round, null), null, { whole: Math.round(exact[0]), exact: exact[0], parStrokes: 0 });
    return sideHandicapFromPartners(exact.map((e) => ({ exact: e, withdrawn: false, parStrokes: 0 })), { ...round, allowanceWeights: null });
  };

  for (const c of CELLS) {
    it(`${c.r}: ${c.format}, ${c.low.join(" & ")} v ${c.high.join(" & ")}: ${c.plays.join(" v ")}, ${c.receives} received`, () => {
      const [low, high] = [share(c.low, c.shares, c.t), share(c.high, c.shares, c.t)];
      expect([halfUp(low, 113_000), halfUp(high, 113_000)], "by the Rules, on paper").toEqual(c.plays);
      expect(halfUp(high - low, 113_000), "the other way, on paper").toBe(c.otherWay);

      const [a, b] = [inTheApp(c, c.low), inTheApp(c, c.high)];
      const fives = new Array(18).fill(5);
      // Level cards: the side off the higher figure wins exactly the holes it is given a stroke on.
      const won = matchHolesOffTheLow([{ strokes: fives, playingHandicap: a }], [{ strokes: fives, playingHandicap: b }], SI, 18);
      expect(won).toEqual(SI.map((s) => (s <= c.receives ? "B" : "H")));
      const dots = sideMatchShots({ ball: "own", players: [{ playerId: "a", name: "a", playing: a }, { playerId: "b", name: "b", playing: b }], strokeIndex: SI });
      expect(dots.map((r) => r.perHole.reduce((n, x) => n + x, 0))).toEqual([0, c.receives]);
    });
  }

  it("and each playing handicap is a whole number before any difference is taken", () => {
    for (const c of CELLS) expect([inTheApp(c, c.low), inTheApp(c, c.high)], c.r).toEqual(c.plays);
  });

  it("CONTROL: the first four tell the two ways apart, and the fifth does not", () => {
    expect(CELLS.map((c) => c.otherWay - c.receives)).toEqual([1, 1, 1, 1, 0]);
  });
});

/**
 * A MATCH IN A ROUND LEFT ON POINTS (Golf Product Lead, ruling 3, 13 Dec 2026). Every hole is won on the lower net score, so a
 * ball off tees of a higher par takes the difference (Rule 6.2b(i)); a round whose RESULT is points does not give it (6.2b(ii)).
 * 15.2 off the forward set of par 73 is 14.47257, 9.6 off the home set of par 71 is 9.83451.
 */
describe("cell: strokes for tees of a higher par, in a match and in a medal left on points", () => {
  const plays = (type: string, scoringBasis: string, exact: number, parStrokes: number, handicapAllowance = 0, event: { status: string; completedAt: Date | null } | null = null) =>
    playingHandicapInRound(matchPricing({ format: "Four-Ball", type, scoringBasis, handicapAllowance }, event), null, { whole: Math.round(exact), exact, parStrokes });
  const FORWARD = 14.47257;
  const LOW = 9.83451;

  it("P1 and P2: every head-to-head round, on points or net: 13.02531 + 2 = 15 against 9", () => {
    const matches = STAGE_TYPES.map((t) => (typeof t === "string" ? t : (t as { key: string }).key)).filter((t) => isHeadToHead(t));
    expect(matches.length).toBeGreaterThan(2);
    for (const type of matches) for (const basis of ["stableford", "modified-stableford", "net", "both"]) {
      expect([plays(type, basis, FORWARD, 2), plays(type, basis, LOW, 0)], `${type}, ${basis}`).toEqual([15, 9]);
    }
  });

  it("P3: foursomes, 9.6 and 15.2 off the forward set against the same two off the home set: 14 v 13", () => {
    for (const scoringBasis of ["stableford", "net"]) {
      const round = matchPricing({ format: "Foursomes", type: "Round Robin", scoringBasis, handicapAllowance: 0 }, null);
      const side = (exacts: number[], pars: number) => sideHandicapFromPartners(exacts.map((exact) => ({ exact, withdrawn: false, parStrokes: pars })), { ...round, allowanceWeights: null });
      expect([side([8.62478, 14.47257], 2), side([9.83451, 15.97965], 0)], scoringBasis).toEqual([14, 13]);
    }
  });

  it("P4, CONTROL: a four-ball Stableford medal gives none: 13 and 9 at 90%", () => {
    expect([plays("Stroke Play Round", "stableford", FORWARD, 2, 90), plays("Stroke Play Round", "stableford", LOW, 0, 90)]).toEqual([13, 9]);
    expect(plays("Stroke Play Round", "net", FORWARD, 2, 90), "the same medal on net gives them").toBe(15);
  });

  it("a tournament completed before the rule was corrected keeps the strokes it published; reopened, it has the Rules'", () => {
    const before = new Date(MATCH_PRICING_FROM.getTime() - 1);
    expect(plays("Round Robin", "stableford", FORWARD, 2, 0, { status: "completed", completedAt: before })).toBe(13);
    expect(plays("Round Robin", "stableford", FORWARD, 2, 0, { status: "completed", completedAt: MATCH_PRICING_FROM })).toBe(15);
    expect(plays("Round Robin", "stableford", FORWARD, 2, 0, { status: "live", completedAt: null })).toBe(15);
  });
});

import { overallRounds, roundNotices, totalNote } from "@/lib/domain/overall-rounds";
import { pairTotals, type PairRoundRow } from "@/lib/domain/pair-totals";
/**
 * WHICH ROUNDS MAKE A TOTAL, over every order of five ways to score a round, two to four rounds long (rulings 1, 2 and 4 of
 * 13 Dec 2026). The expected rounds are counted here, round by round, off a hand-written table of what each way is worth:
 * strokes, points, or neither. `overallRounds` is never asked what a way is.
 *   Points and strokes have no joint total; a scramble ranks sides, so it is nobody's own round.
 *   The way of MOST rounds makes the total; level, the earliest.
 */
describe("matrix: which rounds make the overall, every mix of two to four rounds", () => {
  const WAYS = {
    net: { format: "Stroke Play", scoringBasis: "net", adds: "strokes", on: "net" },
    gross: { format: "Stroke Play", scoringBasis: "gross", adds: "strokes", on: "gross" },
    points: { format: "Stableford", scoringBasis: "net", adds: "points", on: null },
    modified: { format: "Modified Stableford", scoringBasis: "net", adds: "modified", on: null },
    scramble: { format: "Scramble", scoringBasis: "gross", adds: null, on: null },
  } as const;
  type Way = keyof typeof WAYS;
  const names = Object.keys(WAYS) as Way[];
  const mixes = (n: number): Way[][] => (n === 0 ? [[]] : mixes(n - 1).flatMap((m) => names.map((w) => [...m, w])));
  const stagesOf = (mix: Way[]) =>
    mix.map((w, i) => ({ id: `r${i + 1}`, type: "Stroke Play Round", position: i + 1, format: WAYS[w].format, scoringBasis: WAYS[w].scoringBasis }));
  /** The earliest of the values held by most. */
  const most = (values: readonly (string | null)[]) => {
    const real = values.filter((v): v is string => v !== null);
    const top = Math.max(0, ...real.map((v) => real.filter((x) => x === v).length));
    return real.find((v) => real.filter((x) => x === v).length === top) ?? null;
  };
  const all = [2, 3, 4].flatMap(mixes);
  const toPlay = () => ({ over: false, played: false });

  it("counts the rounds of the way most rounds are, on the basis most of those are", () => {
    expect(all).toHaveLength(25 + 125 + 625);
    for (const mix of all) {
      const said = overallRounds(stagesOf(mix), "corrected", toPlay);
      const way = most(mix.map((w) => WAYS[w].adds));
      const inIt = mix.flatMap((w, i) => (way !== null && WAYS[w].adds === way ? [`r${i + 1}`] : []));
      expect(said.counting.map((s) => s.id), mix.join(" ")).toEqual(inIt);
      expect(said.basis, mix.join(" ")).toBe(way === "strokes" ? most(mix.map((w) => WAYS[w].on)) : null);
      if (inIt.length > 0) expect(said.alone.map((s) => s.id), mix.join(" ")).toEqual(mix.map((_, i) => `r${i + 1}`).filter((id) => !inIt.includes(id)));
    }
  });

  it("says so for every round left out, and nothing where they are all scored one way", () => {
    for (const mix of all) {
      const stages = stagesOf(mix);
      const said = overallRounds(stages, "corrected", toPlay);
      const note = totalNote(stages, said, false);
      const oneWay = new Set(mix).size === 1;
      expect(note === "", mix.join(" ")).toBe(oneWay || mix.every((w) => w === "scramble"));
      if (!said.lead) continue;
      for (const s of said.alone) expect(note, mix.join(" ")).toContain(`Round ${s.position} (`);
      const told = roundNotices(stages, said);
      expect([...told.keys()].sort(), mix.join(" ")).toEqual([...said.alone, ...said.onOtherBasis].map((s) => s.id).sort());
    }
  });

  it("a round that stands alone moves nothing: without it the total is of the same rounds", () => {
    for (const mix of all) {
      const stages = stagesOf(mix);
      const said = overallRounds(stages, "corrected", toPlay);
      for (const odd of said.alone)
        expect(overallRounds(stages.filter((s) => s.id !== odd.id), "corrected", toPlay).counting.map((s) => s.id), `${mix.join(" ")} less ${odd.id}`).toEqual(said.counting.map((s) => s.id));
    }
  });
});

/**
 * WHICH ROUNDS, WITH ONE RAINED OFF AND WITH A CUT (13 Dec 2026): every mix of two to four rounds again, reached another way.
 *
 *   A round closed with no card on it is no round of the competition: the answer is the answer of the same event set up
 *   without it, whichever round it was.
 *   A cut taken on cards, into rounds of which most are scored another way than the round it was taken out of: the event is
 *   the event of the rounds from the cut on, as if the ones before had never been in it. Scored the same way, the cut
 *   changes nothing about what is added.
 */
describe("matrix: a round rained off, and a cut into a final", () => {
  const WAYS = { medal: ["Stroke Play", "strokes"], points: ["Stableford", "points"], modified: ["Modified Stableford", "modified"] } as const;
  type Way = keyof typeof WAYS;
  const names = Object.keys(WAYS) as Way[];
  const mixes = (n: number): Way[][] => (n === 0 ? [[]] : mixes(n - 1).flatMap((m) => names.map((w) => [...m, w])));
  const all = [2, 3, 4].flatMap(mixes);
  const stagesOf = (mix: Way[], cutAt = -1) =>
    mix.map((w, i) => ({ id: `r${i + 1}`, type: "Stroke Play Round", position: i + 1, format: WAYS[w][0], scoringBasis: "net", cutEnabled: i === cutAt }));
  const ids = (xs: readonly { id: string }[]) => xs.map((x) => x.id);
  const toPlay = () => ({ over: false, played: false });

  it("a rained-off round neither decides the event nor is named beside it", () => {
    let moved = 0;
    for (const mix of all)
      mix.forEach((_, off) => {
        const stages = stagesOf(mix);
        const facts = (s: { id: string }) => (s.id === `r${off + 1}` ? { over: true, played: false } : { over: true, played: true });
        const said = overallRounds(stages, "corrected", facts);
        const without = overallRounds(stages.filter((_, i) => i !== off), "corrected", facts);
        const key = `${mix.join(" ")}, round ${off + 1} rained off`;
        expect(ids(said.counting).filter((id) => id !== `r${off + 1}`), key).toEqual(ids(without.counting));
        expect([said.unit, ids(said.alone), said.differ, said.soFar], key).toEqual([without.unit, ids(without.alone), without.differ, null]);
        expect(totalNote(stages, said, false), key).not.toMatch(new RegExp(`(^|\\D)${off + 1}(\\D|$)`));
        if (overallRounds(stages, "corrected", toPlay).unit !== said.unit) moved += 1;
      });
    // The sweep holds mixes where leaving it out is what decides: a medal rained off before one Stableford.
    expect(moved).toBeGreaterThan(20);
  });

  it("the final decides where it is scored another way, and the totals carry where it is not", () => {
    let finals = 0;
    for (const mix of all)
      for (let cut = 1; cut < mix.length; cut += 1) {
        const stages = stagesOf(mix, cut);
        const said = overallRounds(stages, "corrected", toPlay);
        const after = mix.slice(cut);
        const top = Math.max(...after.map((w) => after.filter((x) => x === w).length));
        const way = after.find((w) => after.filter((x) => x === w).length === top)!;
        const another = mix[cut - 1] !== way;
        const key = `${mix.join(" ")}, cut into round ${cut + 1}`;
        expect(ids(said.counting), key).toEqual(mix.flatMap((w, i) => (w === way && (!another || i >= cut) ? [`r${i + 1}`] : [])));
        expect(ids(said.qualifying), key).toEqual(another ? mix.flatMap((w, i) => (i < cut && w === mix[cut - 1] ? [`r${i + 1}`] : [])) : []);
        // Every round is said once: it makes the total, it leads to the cut, or it has its own result.
        expect([...ids(said.counting), ...ids(said.qualifying), ...ids(said.alone)].sort(), key).toEqual(ids(stages));
        expect(/who makes the cut/.test(totalNote(stages, said, false)), key).toBe(another);
        if (another) finals += 1;
      }
    expect(finals).toBeGreaterThan(50);
  });

  it("two cuts: every cut from the final's on is kept, in order, and none where no final is scored another way", () => {
    let two = 0;
    for (const mix of all)
      for (let one = 1; one < mix.length; one += 1)
        for (let next = one + 1; next < mix.length; next += 1) {
          const stages = stagesOf(mix, one).map((s, i) => ({ ...s, cutEnabled: i === one || i === next }));
          const said = overallRounds(stages, "corrected", toPlay);
          // The final starts at the last cut the scoring changes over, to the way most of what follows the last cut is scored.
          const after = mix.slice(next);
          const top = Math.max(...after.map((w) => after.filter((x) => x === w).length));
          const way = after.find((w) => after.filter((x) => x === w).length === top)!;
          const at = [next, one].find((c) => mix[c - 1] !== way);
          const want = at === undefined ? [] : [one, next].filter((c) => c >= at);
          expect(said.cuts.map((c) => [c.feeder.id, c.into.id]), `${mix.join(" ")}, cuts into ${one + 1} and ${next + 1}`).toEqual(want.map((c) => [`r${c}`, `r${c + 1}`]));
          if (want.length === 2) two += 1;
        }
    expect(two).toBeGreaterThan(20);
  });
});

/**
 * A LEAGUE MATCH ONE PAIR WAS NOT THERE FOR (ruling 10(a), 14 Dec 2026; Rule 5.3a): the pair with nobody put up against it
 * wins what a pair conceded to before play wins, whatever the league counts and however long the week. By hand over n
 * holes: a match is 1; every hole is won, so n; the bonus goes on top; a Nassau is three matches over eighteen holes and
 * one over nine.
 */
describe("matrix: an unopposed win is a match conceded before play, in every system and at both lengths", () => {
  for (const n of [9, 18])
    for (const system of LEAGUE_POINTS_SYSTEMS)
      for (const bonus of [0, DEFAULT_MATCH_BONUS, 5])
        it(`${system}, ${n} holes, a bonus of ${bonus}`, () => {
          const byHand = { match: 1, holes: n, "holes-and-match": n + bonus, nassau: n === 18 ? 3 : 1 }[system];
          const conceded = pairingCard(new Array<HoleResult>(n).fill(null), { forfeitedBy: "B" });
          expect(leagueMeeting.unopposedPoints(n, system, bonus)).toBe(byHand);
          expect(leagueMeeting.finishedPairingPoints(conceded, system, bonus)).toEqual([byHand, 0]);
        });
});

/**
 * A PAIRS TOTAL, PAIR BY PAIR: one to eight pairs over two rounds, with none, one, or all of them changed on the second
 * day. Pair k returns 70 + k and then 80 - 2k, so its total is 150 - k and the order of the totals is the reverse of round
 * one's. The pairs that stayed together are placed as if the others had never entered; the changed ones have a score in
 * each round, no total and no place. With half of them or more changed the pairs were drawn again, and nobody has a total.
 */
describe("matrix: a pairs total is per pair, at every field size", () => {
  const sideOf = (name: string, memberIds: string[], gross: number): PairRoundRow => ({
    teamId: name, name, members: memberIds, memberIds, playingHandicap: 0, gross, net: gross, points: 0, played: 18, toPar: gross - 72,
    holes: Array.from({ length: 18 }, (_, i) => ({ gross: 4 + (i < gross - 72 ? 1 : 0), net: 4, points: 2 })),
  });
  for (const n of [1, 2, 3, 4, 5, 8])
    for (const changed of [0, 1, n])
      it(`${n} pairs, ${changed} changed`, () => {
        const pairs = Array.from({ length: n }, (_, k) => k);
        const rounds = [
          { rows: pairs.map((k) => sideOf(`P${k}`, [`a${k}`, `b${k}`], 70 + k)), holes: 18, number: 1, returned: true },
          { rows: pairs.map((k) => sideOf(`P${k}`, [`a${k}`, k < changed ? `sub${k}` : `b${k}`], 80 - 2 * k)), holes: 18, number: 2, returned: true },
        ];
        const out = pairTotals(rounds, "gross", { modified: false, rules: "corrected" });
        const again = changed * 2 >= n && changed > 0;
        const kept = again ? [] : pairs.slice(Math.min(changed, n)).reverse();
        expect(out.filter((r) => r.place !== null).map((r) => [r.name, r.place, r.gross])).toEqual(kept.map((k, i) => [`P${k}`, i + 1, 150 - k]));
        expect(out.filter((r) => r.noTotal === "No total: the pair changed after Round 1.")).toHaveLength(2 * Math.min(changed, n));
        expect(out.filter((r) => r.noTotal === "No total: the pairs were drawn again.")).toHaveLength(again ? n - Math.min(changed, n) : 0);
      });
});

/**
 * A PLAY-OFF FOR FIRST (ruling 1, 14 Dec 2026; Committee Procedures, Section 5A(6)), over every size of tie, every way the
 * countback can have left it, and every winner. Two to four level at the top of a field of six, the level ones placed
 * apart or together by the countback. Whoever won it is first and alone there; the others stand in the order they had, at
 * the places below him; nobody who was not level moves; and the places still add up, a shared one skipping what it fills.
 */
describe("matrix: a play-off for first, for every tie and every winner", () => {
  /** The places a countback can leave `n` level players in: each is with the one before him, or apart. */
  const ways = (n: number): number[][] =>
    Array.from({ length: 2 ** (n - 1) }, (_, mask) => {
      const at = [1];
      for (let i = 1; i < n; i += 1) at.push(mask & (1 << (i - 1)) ? i + 1 : at[i - 1]);
      return at;
    });
  for (const n of [2, 3, 4])
    it(`${n} level`, () => {
      for (const way of ways(n))
        for (let w = 0; w < n; w += 1) {
          const rows = Array.from({ length: 6 }, (_, i) => ({ id: `p${i}`, rank: i < n ? way[i] : i + 1, score: i < n ? 70 : 70 + i }));
          const level = rows.slice(0, n).map((r) => r.id);
          const out = settleFirstPlaces({
            rows, who: (r) => ({ id: r.id, name: r.id, groupId: null }), holds: () => true, level: (a, b) => a.score === b.score, score: (r) => `${r.score}`,
            flights: [], roundIds: ["s"], facts: [{ groupId: "", winnerId: `p${w}`, levelIds: [...level].reverse(), roundIds: ["s"], endedAt: "" }],
          }).rows;
          const said = `${way.join(" ")}, p${w} won`;
          expect(out[0], said).toMatchObject({ id: `p${w}`, rank: 1 });
          expect(out.filter((r) => r.rank === 1), said).toHaveLength(1);
          const beaten = rows.slice(0, n).filter((r) => r.id !== `p${w}`);
          expect(out.slice(1, n).map((r) => r.id), said).toEqual(beaten.map((r) => r.id));
          // Second place is one behind the winner; each after him has ahead of him the winner and everybody the countback had ahead.
          expect(out.slice(1, n).map((r) => r.rank), said).toEqual(beaten.map((r) => 2 + beaten.filter((o) => o.rank < r.rank).length));
          expect(out.slice(n).map((r) => [r.id, r.rank]), said).toEqual(rows.slice(n).map((r) => [r.id, r.rank]));

          // The same field as six pairs, each named by its two players in either order: the same places, and one with none stays below.
          const ids = (id: string) => [`${id}y`, `${id}x`];
          const pairs = [...rows, { id: "p6", rank: null, score: 70 }].map((r) => ({ name: r.id, members: [`${r.id} x`, `${r.id} y`], ids: ids(r.id), place: r.rank, score: r.score }));
          const ofSides = settleSides({
            rows: pairs, idOf: (r) => sideIdOf(r.ids), level: (a, b) => a.score === b.score, score: (r) => `${r.score}`,
            roundIds: ["s"], facts: [{ groupId: "", winnerId: `p${w}x|p${w}y`, levelIds: level.map((id) => `${id}x|${id}y`), roundIds: ["s"], endedAt: "" }],
          }).rows;
          expect(ofSides.map((r) => [r.name, r.place]), `pairs: ${said}`).toEqual([...out.map((r) => [r.id, r.rank]), ["p6", null]]);
        }
    });
});

import { finishingPositions } from "@/lib/services/finish-order";
import { flightPlacesOf, resultView, tableAfterIsCards } from "@/lib/services/tournament";
/**
 * WHO IS FIRST WHERE A TOURNAMENT HOLDS CARDS AND MATCHES (14 Dec 2026): every order of six kinds of round, one to three
 * rounds long, stored either way, as a tournament and as a season. On cards p1 is first and the last player last; on match
 * points it is the other way about, so the order says which table it was read off.
 *
 *   The last round that places players decides: a medal on cards, singles on match points. A round of sides or pairs' matches
 *   places nobody in the event, so what stood before it stands; and a final between its first two names the winner. The second
 *   of them wins every one here, so he is first, the leader second and the rest as they were. With nothing behind it, nobody is.
 *   A season is its weeks added up, the way most of its nights are scored, level to the first night's: a total of cards or its
 *   match points, and whichever of the two it has where it has only one.
 *   How the event is STORED, as strokes or as matches, says nothing: the rounds are the same competition. Match points are the
 *   last round robin's: a night of pairs' matches after singles has no player in it.
 * Every medal here has the same order, so this cannot tell two medals, or two ways of scoring cards, apart:
 * `the-last-round-decides-on-every-reader.test.tsx` and the overall's own sweep above do.
 */
describe("matrix: who is first where a tournament holds cards and matches", () => {
  const KINDS = {
    medal: { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "net", cards: true },
    singles: { type: "Round Robin", format: "Match Play", scoringBasis: "net", cards: false },
    pairs: { type: "Round Robin", format: "Four-Ball", scoringBasis: "net", cards: false },
    single: { type: "Single Match Stage", format: "Match Play", scoringBasis: "net", singleMatchRule: JSON.stringify({ kind: "seeds", a: 1, b: 2 }), cards: false },
    scramble: { type: "Stroke Play Round", format: "Scramble", scoringBasis: "gross", cards: true },
    fourBall: { type: "Stroke Play Round", format: "Four-Ball", scoringBasis: "net", cards: true },
  } as const;
  type Kind = keyof typeof KINDS;
  type Stored = "stroke" | "match";
  type Input = Parameters<typeof finishingPositions>[0];
  const names = Object.keys(KINDS) as Kind[];
  const mixes = (n: number): Kind[][] => (n === 0 ? [[]] : mixes(n - 1).flatMap((m) => names.map((k) => [...m, k])));
  const all = [1, 2, 3].flatMap(mixes);
  const lastOf = (mix: Kind[]) => mix[mix.length - 1];
  const onPoints = (mix: Kind[]) => lastOf(mix.filter((k) => k === "singles" || k === "pairs")) === "singles";

  const stateOf = (mix: Kind[], stored: Stored, season: boolean, n: number): Input => {
    // Each final is between the first two on the table of the last round before it that places players.
    const firstTwo = (at: number) => (mix.slice(0, at).filter((k) => k === "medal" || k === "singles").pop() === "singles" ? [`p${n}`, `p${n - 1}`] : ["p1", "p2"]);
    const matches = mix.flatMap((k, i) => (k === "single" ? [{ id: `m${i}`, stageId: `r${i + 1}`, groupId: "", round: 1, playerAId: firstTwo(i)[0], playerBId: firstTwo(i)[1], holes: JSON.stringify([...Array(10).fill("B"), ...Array(8).fill(null)]), forfeitedBy: "", scoreStatus: "approved", startHole: 1 }] : []));
    const stages = mix.map((k, i) => ({ id: `r${i + 1}`, position: i + 1, singleMatchRule: k === "single" ? KINDS.single.singleMatchRule : "", cutEnabled: false, closedAt: null, type: KINDS[k].type, format: KINDS[k].format, scoringBasis: KINDS[k].scoringBasis }));
    const board = stages[stages.length - 1];
    const total = overallRounds(stages, "corrected", () => ({ over: true, played: true }));
    const field = Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, name: `p${i + 1}` }));
    const cards = { strokeStandings: mix.includes("medal") ? field.map((player, i) => ({ player, rank: i + 1, ranked: true })) : [] };
    const noDraw = { kind: "winners", rounds: [], champion: null };
    return {
      event: { status: "completed", completedAt: new Date("2026-12-20T20:00:00Z"), leaguePoints: "", attendanceMode: "everyone", standingsOver: season ? "season" : "" },
      isStroke: stored === "stroke", stages, matches, players: field, brackets: { winners: noDraw, consolation: noDraw },
      roundsWithResults: new Set(stages.map((s) => s.id)), roundsPlayed: new Set(stages.filter((_, i) => KINDS[mix[i]].cards).map((s) => s.id)),
      activeStage: board, boardStage: board, boardIsStroke: KINDS[lastOf(mix)].cards, tableIs: "board", progressOf: () => null,
      overallRounds: total,
      overallTable: () => (total.lead ? { table: cards, tableIs: "overall", firstPlaces: [] } : null),
      ...cards,
      overall: [...field].reverse().map((player, i) => ({ player, rank: i + 1, stats: { played: onPoints(mix) ? 1 : 0 } })),
    } as unknown as Input;
  };
  const decides = (mix: Kind[], season: boolean): "cards" | "points" | "cards, then the final" | "points, then the final" | "nobody" => {
    const total = mix.includes("medal");
    const placed = mix.filter((k) => k === "medal" || k === "singles");
    if (season) {
      const nights = placed.filter((k) => k === "singles").length;
      const medals = placed.length - nights;
      if (onPoints(mix) && (!total || nights > medals || (nights === medals && placed[0] === "singles"))) return "points";
      return total ? "cards" : "nobody";
    }
    if (placed.length > 0 && mix.lastIndexOf("single") > Math.max(mix.lastIndexOf("medal"), mix.lastIndexOf("singles"))) {
      // Pairs' matches after the singles leave no player a place on match points, the winner of the final among them.
      if (lastOf(placed) === "singles") return onPoints(mix) ? "points, then the final" : "nobody";
      return "cards, then the final";
    }
    if (onPoints(mix) && lastOf(placed) === "singles") return "points";
    return total ? "cards" : "nobody";
  };
  const orderOf = (s: Input) => finishingPositions(s).map((p) => `${p.rank} ${p.playerId}`);

  for (const n of [2, 5, 28])
    it(`${n} players: the places are the table's that decides it, and the same read off the result`, () => {
      const wrong: string[] = [];
      for (const mix of all)
        for (const stored of ["stroke", "match"] as const)
          for (const season of [false, true]) {
            const by = decides(mix, season);
            const from = Array.from({ length: n }, (_, i) => (by.startsWith("cards") ? i + 1 : n - i));
            const order = by.endsWith("final") ? [from[1], from[0], ...from.slice(2)] : from;
            const want = by === "nobody" ? [] : order.map((p, i) => `${i + 1} p${p}`);
            const state = stateOf(mix, stored, season, n);
            const got = [orderOf(state), orderOf(resultView(state))].map((o) => o.join());
            if (got.some((o) => o !== want.join())) wrong.push(`${mix.join(" ")}, stored ${stored}${season ? ", a season" : ""}: ${by}, got ${got.map((o) => o || "nobody").join(" and ")}`);
          }
      expect(wrong).toEqual([]);
    });

  it("a final halved is shared by the two in it; a match the committee named moves nobody, and names nobody once the leader has lost it", () => {
    const halved = JSON.stringify(Array(18).fill("H"));
    const wonByA = JSON.stringify([...Array(10).fill("A"), ...Array(8).fill(null)]);
    for (const kind of ["medal", "singles"] as const)
      for (const stored of ["stroke", "match"] as const)
        for (const n of [3, 5, 28]) {
          // The player at each place of the table before it: p1 leads on cards, the last player on match points.
          const at = (place: number) => (kind === "medal" ? `p${place}` : `p${n + 1 - place}`);
          const after = (a: string, b: string, holes: string, named: boolean, playoffWonBy = "") => {
            const state = stateOf([kind, "single"], stored, false, n);
            if (playoffWonBy) state.event.firstPlacePlayoffs = JSON.stringify([{ group: "", winner: playoffWonBy, level: [a, b], rounds: ["r2"], ended: "" }]);
            if (named) state.stages[1].singleMatchRule = JSON.stringify({ kind: "named", a, b });
            Object.assign(state.matches[0], { playerAId: a, playerBId: b, holes });
            return orderOf(state);
          };
          const asTheyWere = Array.from({ length: n }, (_, i) => `${i + 1} ${at(i + 1)}`);
          const said = `${kind}, stored ${stored}, ${n} players`;
          expect(after(at(1), at(2), halved, false), `halved: ${said}`).toEqual([`1 ${at(1)}`, `1 ${at(2)}`, ...asTheyWere.slice(2)]);
          // Halved and played off: whoever won that is first and the other second, the rest as they were.
          expect(after(at(1), at(2), halved, false, at(2)), `the second won the play-off: ${said}`).toEqual([`1 ${at(2)}`, `2 ${at(1)}`, ...asTheyWere.slice(2)]);
          expect(after(at(1), at(2), halved, false, at(1)), `the leader won the play-off: ${said}`).toEqual(asTheyWere);
          expect(after(at(3), at(1), wonByA, true), `the leader lost it: ${said}`).toEqual([]);
          // A match that is for nothing moves nobody, so the rounds before it have their winner.
          expect(after(at(1), at(3), wonByA, true), `the leader won it: ${said}`).toEqual(asTheyWere);
          expect(after(at(3), at(2), wonByA, true), `the leader was not in it: ${said}`).toEqual(asTheyWere);
          expect(after(at(2), at(1), wonByA, true), `the first two, named: ${said}`).toEqual([`1 ${at(2)}`, `2 ${at(1)}`, ...asTheyWere.slice(2)]);
        }
  });

  it("two level for second play for second, and the leader is first whatever they do; three level for first, and the two who play have the final", () => {
    const HOLES = { A: [...Array(10).fill("A"), ...Array(8).fill(null)], B: [...Array(10).fill("B"), ...Array(8).fill(null)], H: Array(18).fill("H") };
    for (const [kind, stored] of [["medal", "stroke"], ["medal", "match"], ["singles", "stroke"], ["singles", "match"]] as const)
      for (const n of [4, 5, 28])
        for (const went of ["A", "B", "H"] as const) {
          const at = (place: number) => (kind === "medal" ? `p${place}` : `p${n + 1 - place}`);
          // The second and the third of the table play each other, the first three of it placed as `ranks` has them.
          const after = (ranks: [number, number, number]) => {
            const state = stateOf([kind, "single"], stored, false, n);
            ranks.forEach((rank, i) => {
              if (kind === "medal") state.strokeStandings[i].rank = rank;
              else state.overall[i].rank = rank;
            });
            state.stages[1].singleMatchRule = JSON.stringify({ kind: "named", a: at(2), b: at(3) });
            Object.assign(state.matches[0], { playerAId: at(2), playerBId: at(3), holes: JSON.stringify(HOLES[went]) });
            return orderOf(state);
          };
          const rest = Array.from({ length: n - 3 }, (_, i) => `${i + 4} ${at(i + 4)}`);
          const said = `${kind}, stored ${stored}, ${n} players, ${went}`;
          expect(after([1, 2, 2]), `1, 2, 2: ${said}`).toEqual([`1 ${at(1)}`, `2 ${at(2)}`, `2 ${at(3)}`, ...rest]);
          const top = went === "A" ? [`1 ${at(2)}`, `2 ${at(3)}`] : went === "B" ? [`1 ${at(3)}`, `2 ${at(2)}`] : [`1 ${at(2)}`, `1 ${at(3)}`];
          expect(after([1, 1, 1]), `1, 1, 1: ${said}`).toEqual([...top, `3 ${at(1)}`, ...rest]);
        }
  });

  it("each flight's own final places its first two, moves nobody in the other, and the tournament's leader who lost his leaves nobody first", () => {
    // A medal, then a match in each of two flights: the odd numbers in A and the even in B, so p1 and p3 play, and p2 and p4.
    // First or second wins it, 10 and 8; or it is halved; or it was never played.
    const HOLES = { first: [...Array(10).fill("A"), ...Array(8).fill(null)], second: [...Array(10).fill("B"), ...Array(8).fill(null)], halved: Array(18).fill("H"), none: Array(18).fill(null) };
    type Went = keyof typeof HOLES;
    const every = Object.keys(HOLES) as Went[];
    for (const [n, stored] of [4, 5, 28].flatMap((size) => [[size, "stroke"], [size, "match"]] as const))
      for (const a of every)
        for (const b of every.filter((w) => w !== "none" || a !== "none")) {
          const state = stateOf(["medal", "single", "single"], stored, false, n);
          Object.assign(state, { groups: [{ id: "A", name: "A" }, { id: "B", name: "B" }] });
          state.players.forEach((p, i) => Object.assign(p, { groupId: i % 2 === 0 ? "A" : "B" }));
          [a, b].forEach((went, i) => {
            const [one, two] = [`p${i + 1}`, `p${i + 3}`];
            state.stages[i + 1].singleMatchRule = JSON.stringify({ kind: "named", a: one, b: two });
            Object.assign(state.matches[i], { playerAId: one, playerBId: two, holes: JSON.stringify(HOLES[went]), scoreStatus: went === "none" ? "pending" : "approved" });
          });
          const said = `${n} players, stored ${stored}, A ${a}, B ${b}`;
          const flight = (from: number, went: Went) => {
            const ids = Array.from({ length: n }, (_, i) => i + 1).filter((p) => p % 2 === from % 2).map((p) => `p${p}`);
            const [one, two, ...rest] = ids;
            const top = went === "second" ? [`1 ${two}`, `2 ${one}`] : went === "halved" ? [`1 ${one}`, `1 ${two}`] : [`1 ${one}`, `2 ${two}`];
            return [...top, ...rest.map((id, i) => `${i + 3} ${id}`)];
          };
          const placed = (g: string) => flightPlacesOf(state, g).map((r) => `${r.rank} ${r.id}`);
          expect([placed("A"), placed("B")], said).toEqual([flight(1, a), flight(2, b)]);
          expect(orderOf(state), said).toEqual(a === "second" ? [] : Array.from({ length: n }, (_, i) => `${i + 1} p${i + 1}`));
        }
  });

  it("how the event is stored changes nothing: the whole order is the same either way, as a tournament and as a season", () => {
    const differs: string[] = [];
    let placed = 0;
    for (const mix of all)
      for (const season of [false, true])
        for (const n of [2, 5, 28]) {
          const [asStrokes, asMatches] = (["stroke", "match"] as const).map((stored) => orderOf(stateOf(mix, stored, season, n)).join());
          if (asStrokes !== asMatches) differs.push(`${mix.join(" ")}${season ? ", a season" : ""}, ${n} players`);
          if (asStrokes) placed += 1;
        }
    expect(differs).toEqual([]);
    expect(placed, "CONTROL: most mixes do place somebody").toBeGreaterThan(all.length);
  });

  it("every run of two to seven medals and nights of matches, at every point in it: the table that leads is the one that will decide", { timeout: 30_000 }, () => {
    // Worked off the list and no further: a tournament is decided by the last round played. A season is decided the way most of
    // the nights SET UP are scored, level the first one's, and until a night of that kind is played the other kind's table is
    // all there is. Ended early, the nights never played are no part of it. Before a ball is struck the table under a round is the
    // one it will be played for: the season's, or in a tournament the round's own.
    type Night = "medal" | "singles";
    const runs = (n: number): Night[][] => (n === 0 ? [[]] : runs(n - 1).flatMap((m) => [[...m, "medal" as const], [...m, "singles" as const]]));
    const most = (nights: readonly Night[]): Night => {
      const edge = nights.reduce((sum, k) => sum + (k === "medal" ? 1 : -1), 0);
      return edge === 0 ? nights[0] : edge > 0 ? "medal" : "singles";
    };
    const leads = (setUp: readonly Night[], after: number, season: boolean, played = after): Night => {
      const done = setUp.slice(0, Math.min(after, played));
      if (!season) return done[done.length - 1] ?? setUp[after - 1];
      const way = most(setUp);
      return done.length === 0 || done.includes(way) ? way : way === "medal" ? "singles" : "medal";
    };
    const wrong: string[] = [];
    let asked = 0;
    for (const setUp of [2, 3, 4, 5, 6, 7].flatMap(runs))
      for (const season of [false, true])
        for (const stored of ["stroke", "match"] as const)
          for (let k = 0; k <= setUp.length; k += 1) {
            // Everything set up, and the first `k` of it played.
            const state = stateOf(setUp, stored, season, 2);
            const played = new Set(state.stages.slice(0, k).map((s) => s.id));
            const medals = new Set(state.stages.filter((s, i) => played.has(s.id) && setUp[i] === "medal").map((s) => s.id));
            const total = overallRounds(state.stages, "corrected", (s) => ({ over: false, played: medals.has(s.id) }));
            const now = state.stages[Math.max(k - 1, 0)];
            Object.assign(state, {
              matches: setUp.slice(0, k).flatMap((kind, i) => (kind === "singles" ? [{ id: `m${i}`, stageId: `r${i + 1}`, groupId: "", round: 1, playerAId: "p2", playerBId: "p1", holes: JSON.stringify([...Array(10).fill("A"), ...Array(8).fill(null)]), forfeitedBy: "", scoreStatus: "approved", startHole: 1 }] : [])),
              roundsWithResults: played, roundsPlayed: medals, activeStage: now, boardStage: now, boardIsStroke: setUp[Math.max(k - 1, 0)] === "medal", overallRounds: total,
              overallTable: () => (total.lead && medals.size > 0 ? { table: { strokeStandings: state.strokeStandings }, tableIs: "overall", firstPlaces: [] } : null),
              overall: state.overall.map((row) => ({ ...row, stats: { ...row.stats, played: setUp.slice(0, k).includes("singles") ? 1 : 0 } })),
            });
            const say = (what: string, cards: boolean, want: Night) => {
              asked += 1;
              if (cards !== (want === "medal")) wrong.push(`${what}: ${setUp.join(" ")}, ${k} played, stored ${stored}${season ? ", a season" : ""}`);
            };
            Object.assign(state.event, { status: "live", completedAt: null });
            for (let j = 1; j <= (k || setUp.length); j += 1) say(`the table after round ${j}`, tableAfterIsCards(state, state.stages[j - 1]), leads(setUp, j, season, k));
            if (k === 0) continue;
            say("the result so far", resultView(state).boardIsStroke, leads(setUp, k, season));
            Object.assign(state.event, { status: "completed", completedAt: new Date("2026-12-20T20:00:00Z") });
            say("ended there", resultView(state).boardIsStroke, leads(setUp.slice(0, k), k, season));
          }
    expect(wrong).toEqual([]);
    expect(asked, "CONTROL: every run was asked").toBeGreaterThan(10_000);
  });
});

describe("RD-39: nobody is published on tees nobody chose, and the tees chosen are the tees priced (Rule 6.1)", () => {
  // Rules of Handicapping 6.1: Course Handicap = Index x Slope / 113 + (Course Rating - Par), OF THE TEES PLAYED.
  // Worked in whole numbers (1/1130ths of a stroke, the index in tenths), a route the code does not take. Blue is
  // first by POSITION, so it is the set an unnamed round is priced off; the men here play White.
  const SETS = [
    { id: "blue", name: "Blue", gender: "men", position: 0, courseRating: 73.5, slopeRating: 135, par: 72 },
    { id: "white", name: "White", gender: "men", position: 1, courseRating: 71.0, slopeRating: 128, par: 72 },
    { id: "red", name: "Red", gender: "women", position: 2, courseRating: 70.2, slopeRating: 121, par: 72 },
  ];
  const card = { id: "c", name: "zz", pars: "[]", yards: "[]", strokeIndex: "[]" };
  const views = teeViewsOf({ ...card, tees: SETS.map((t) => ({ ...t, pars: "[]", yards: "[]", strokeIndex: "[]" })) });
  const rule1130 = (tenths: number, t: { courseRating: number; slopeRating: number; par: number }) =>
    tenths * t.slopeRating + (Math.round(t.courseRating * 10) - t.par * 10) * 113;
  // Whole strokes from 1130ths: a half rounds up, done once.
  const wholeOf = (n1130: number) => Math.floor((2 * n1130 + 1130) / 2260);
  const set = (id: string) => SETS.find((s) => s.id === id)!;
  const fieldOf = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      id: `p${i}`,
      // Decimal indexes, never whole numbers alone: 2.3 to 35.9.
      handicap: (((i * 37 + 3) % 340) + 20) / 10,
      teeId: null as string | null,
      gender: i % 3 === 2 ? "F" : "M",
    }));
  const NET = { scoringBasis: "net", netGame: false };
  const owed = (players: ReturnType<typeof fieldOf>, eventTeeId: string | null, teePolicy = "own", flightTee = new Map<string, string>(), basis = NET) =>
    teesOwedFact({
      teePolicy,
      keepsNoSet: false,
      eventTeeId,
      eventCourseId: "c",
      typedCard: false,
      open: false,
      eventShut: false,
      rounds: [{ id: "r1", label: "Round 1", format: "Stroke Play", ...basis, teeId: null, courseId: null, settled: false }],
      field: players.map((p) => ({ teeId: p.teeId, flightTeeId: flightTee.get(p.id) ?? null, gender: p.gender })),
      sets: views,
    });
  const ROUND_1 = { rounds: [{ id: "r1", label: "Round 1" }], on: "event" };

  it("the Golf Pro's two figures: 2.0 and 18.0 play 1 and 19 off White, where Blue by position gave 4 and 23", () => {
    expect([wholeOf(rule1130(20, set("white"))), wholeOf(rule1130(20, set("blue")))]).toEqual([1, 4]);
    expect([wholeOf(rule1130(180, set("white"))), wholeOf(rule1130(180, set("blue")))]).toEqual([19, 23]);
  });

  for (const n of FIELD_SIZES) {
    it(`${n}-player field: nothing chosen owes the tees; White chosen prices every man off White, by the Rule`, () => {
      const players = fieldOf(n);
      // Every field here has a man in it, and only the women have a set of their own on this card.
      expect(owed(players, null)).toEqual(ROUND_1);
      expect(owed(players, "white")).toBeNull();
      // A gross round uses no handicap until a net side game is played on it (GP-2).
      expect(owed(players, null, "own", undefined, { scoringBasis: "gross", netGame: false })).toBeNull();
      expect(owed(players, null, "own", undefined, { scoringBasis: "gross", netGame: true })).toEqual(ROUND_1);
      const m = roundCourseHandicaps({
        tees: views,
        players,
        field: players,
        flightTeeOf: new Map(),
        stage: { courseId: "c" },
        event: { defaultTeeId: "white", courseId: "c", customPars: "", customStrokeIndex: "", teePolicy: "own" },
      });
      const wrong: string[] = [];
      for (const p of players) {
        const played = p.gender === "F" ? set("red") : set("white");
        const want = wholeOf(rule1130(Math.round(p.handicap * 10), played));
        if (m.get(p.id) !== want) wrong.push(`${p.id} ${p.handicap} on ${played.name}: ${m.get(p.id)}, Rule ${want}`);
      }
      expect(wrong).toEqual([]);
    });

    it(`${n}-player field by flight: owed while one man is in no flight with tees, and not once every man is`, () => {
      const players = fieldOf(n);
      const some = new Map(players.filter((_, i) => i % 2 === 0).map((p) => [p.id, "blue"]));
      const menLeft = players.some((p, i) => i % 2 !== 0 && p.gender === "M");
      expect(owed(players, null, "flight", some)).toEqual(menLeft ? ROUND_1 : null);
      const all = new Map(players.map((p) => [p.id, "blue"]));
      expect(owed(players, null, "flight", all)).toBeNull();
      // Under one set for everyone neither a flight's set nor the women's is read: with none named, it is owed.
      expect(owed(players, null, "one", all)).toEqual(ROUND_1);
      expect(owed(players, "white", "one", all)).toBeNull();
    });
  }
});

/**
 * Ruling 9 (14 Dec 2026). A field level on everything, parted on the lower handicap index. The places are counted here in whole
 * tenths of a stroke, by how many are lower, where the code keeps decimals, doubles a nine-hole figure, rounds and sorts.
 */
describe("matrix: players level on everything, on the lower handicap index, at every field size", () => {
  const R1 = { id: "r1", position: 1, holes: 18 };
  // Five kinds in turn: an index; a nine-hole one, the half; a plus; none, with strokes typed; none, with none typed.
  const tenthsOf = (i: number) => (i * 23 + 17) % 120;
  const entryOf = (i: number) => {
    const t = tenthsOf(i);
    const of = (handicap: number, more: object = {}) => ({ id: `p${i + 1}`, handicap, handicapType: "18", handicapSource: "manual", ...more });
    switch (i % 5) {
      case 1: return { row: of(t / 10, { handicapType: "9" }), typed: null, tenths: t * 2 };
      case 2: return { row: of(-t / 10), typed: null, tenths: -t };
      case 3: return { row: of(0, { handicapSource: "none" }), typed: t, tenths: t * 10 };
      case 4: return { row: of(0, { handicapSource: "none" }), typed: null, tenths: 100_000 };
      default: return { row: of(t / 10), typed: null, tenths: t };
    }
  };

  for (const n of FIELD_SIZES) {
    it(`${n} player(s): each place is one more than the number who are lower`, () => {
      const all = field(n).map((p, i) => ({ p, ...entryOf(i) }));
      const says = all.map(({ row, typed }) => ({ stageId: "r1", playerId: row.id, override: typed, frozenIndex: null }));
      const figure = lowerIndexAfter([R1], says, all.map((x) => x.row));
      const players = all.map(({ p, row }) => ({ ...p, id: row.id, handicap: figure(row.id, R1) }));
      const places = (list: Player[]) =>
        Object.fromEntries(computeStandings(list, [], { ...DEFAULT_SCORING, tiebreakers: ["lower-handicap"] }).map((r) => [r.player.id, r.rank]));
      const byHand = Object.fromEntries(all.map((x) => [x.row.id, 1 + all.filter((o) => o.tenths < x.tenths).length]));
      expect(places(players)).toEqual(byHand);
      expect(places([...players].reverse()), "whatever order they were entered in").toEqual(byHand);
      // On the chain nobody has touched it orders the list and parts nobody.
      expect(computeStandings(players, [], DEFAULT_SCORING).every((r) => r.rank === 1)).toBe(true);
      const listed = computeStandings(players, [], DEFAULT_SCORING).map((r) => byHand[r.player.id]);
      expect(listed).toEqual([...listed].sort((a, b) => a - b));
    });
  }

  it("CONTROL: the field holds players who tie and players parted by less than a whole stroke", () => {
    const all = Array.from({ length: 28 }, (_, i) => entryOf(i).tenths).sort((a, b) => a - b);
    const gaps = all.slice(1).map((t, i) => t - all[i]);
    expect(gaps.filter((g) => g === 0).length).toBeGreaterThan(0);
    expect(gaps.filter((g) => g > 0 && g < 10).length).toBeGreaterThan(5);
  });
});

/**
 * Ruling 10 (14 Dec 2026). A round's skins pot and its holes, cut and lengthened at every field size. Every hole is won outright,
 * by the players in turn, so a player's skins are counted here by the holes he won among those the game is owed: 1 to 18 once
 * nine holes are made eighteen, and the club's own nine where it named one on eighteen.
 */
describe("matrix: a skins pot follows its round's holes, at every field size", () => {
  const PARS = new Array(18).fill(4);
  const holesOwed = (scope: string, kept: boolean) => (kept && scope === "front" ? [1, 9] : kept && scope === "back" ? [10, 18] : [1, 18]);
  for (const n of FIELD_SIZES.filter((s) => s > 1)) {
    it(`${n} in the pot: the holes it is owed are the holes it pays, and the money adds up`, () => {
      const wrong: string[] = [];
      for (const nine of ["front", "back"]) {
        for (const scope of ["full", "front", "back"] as const) {
          for (const keepsItsNine of [false, true]) {
            const row = { id: "p", net: false, scope, groupKey: "", live: true, keepsItsNine };
            const answer = potsOnNewHoles([row], { holes: 18, nine });
            const now = answer.overAll.length > 0 ? "full" : scope;
            const { from, to } = scopeRange(now, 18);
            const players = Array.from({ length: n }, (_, p) => ({ playerId: `p${p}`, strokes: PARS.map((s, h): number => (h % n === p ? s - 1 : s)).slice(from, to), courseHandicap: 0 }));
            const pot = skinsPot(playSkins(players, to - from, { net: false, settled: true }), 1000, players.map((p) => p.playerId), 0);
            const [first, last] = holesOwed(scope, keepsItsNine);
            for (const [p, share] of pot.shares.entries()) {
              let want = 0;
              for (let hole = first; hole <= last; hole++) if ((hole - 1) % n === p) want += 1;
              if (share.skins !== want) wrong.push(`${nine} ${scope} ${keepsItsNine} ${share.playerId}: ${share.skins}, owed ${want}`);
            }
            if (pot.shares.reduce((sum, s) => sum + s.netCents, 0) !== 0) wrong.push(`${nine} ${scope} ${keepsItsNine}: the pot does not add up`);
            // Cut again: the nine it was, or a game left with no holes on it, which is refused and never paid on.
            const cut = potsOnNewHoles([{ ...row, scope: now }], { holes: 9, nine });
            if ((cut.refused !== null) !== (now !== "full" && now !== nine)) wrong.push(`${nine} ${now}: cut ${cut.refused}`);
          }
        }
      }
      expect(wrong).toEqual([]);
    });
  }
});

/**
 * Ruling 8 (14 Dec 2026). A league week drawn again with some of its meetings scored, at every club count, every number of
 * pairs and every number of meetings played so far. What should happen is counted here by the meeting's place in the week:
 * the first `played` stand, and each of the others is drawn from the pairs its two clubs have up now.
 */
describe("matrix: a league week is drawn again one meeting at a time", () => {
  for (let clubs = 2; clubs <= 13; clubs += 1) {
    it(`${clubs} clubs: a scored meeting stands, and every other is drawn from the pairs now named`, () => {
      const wrong: string[] = [];
      const ids = Array.from({ length: clubs }, (_, i) => `c${i}`);
      const meetings = lwMeetings(ids, clubs + 1).meetings;
      for (const pairs of [1, 2, 3, 6]) {
        const clubOf = new Map(ids.flatMap((c) => Array.from({ length: pairs }, (_, k) => [`${c}-${k}`, c] as const)));
        const all = meetings.flatMap(([a, b], i) => Array.from({ length: pairs }, (_, k) => ({ id: `m${i}-${k}`, teamAId: `${a}-${k}`, teamBId: `${b}-${k}`, round: i + 1 })));
        for (let played = 0; played <= meetings.length; played += 1) {
          // The last pair of the second club scored: one score, of any pair on either side, is the meeting's.
          const scored = meetings.slice(0, played).map(([, b]) => `${b}-${pairs - 1}`);
          // And as drawn, or with the week's last meeting in no match yet, as one named late is.
          for (const late of [false, true]) {
            const drawn = late && played < meetings.length ? all.filter((m) => m.round < meetings.length) : all;
            if (drawn.length === 0) continue;
            const why = `${pairs} pairs, ${played} played${late ? ", the last not drawn" : ""}`;
            const underWay = lwUnderWay(drawn, clubOf, scored);
            if (underWay.size !== played * 2) wrong.push(`${why}: ${underWay.size} clubs under way`);
            const plan = lwToDraw({ meetings, drawn, clubOf, underWay });
            const open = plan.open.map((o) => [...o.clubs].sort().join(" v ")).sort();
            const owed = meetings.slice(played).map((m) => [...m].sort().join(" v ")).sort();
            if (open.join() !== owed.join()) wrong.push(`${why}: draws ${open.join()}, owed ${owed.join()}`);
            if (plan.kept !== played * pairs) wrong.push(`${why}: kept ${plan.kept}`);
            if (plan.kept + plan.discard.length !== drawn.length) wrong.push(`${why}: a match neither kept nor discarded`);
            if (plan.discard.some((id) => Number(id.slice(1).split("-")[0]) < played)) wrong.push(`${why}: a scored match goes`);
            // No two meetings of the week share a number, kept or drawn.
            const numbers = [...meetings.slice(0, played).map((_, i) => i + 1), ...plan.open.map((o) => o.round)];
            if (new Set(numbers).size !== meetings.length) wrong.push(`${why}: two meetings have one number`);
          }
        }
      }
      expect(wrong).toEqual([]);
    });
  }
});

import { ninesNobodyGave, ninesTheCloseHalves, type MatchOfTheRound } from "@/lib/domain/nines-the-close-halves";

/**
 * P-NASSAU-ASK (Golf Product Lead, Q2 of 18 Dec 2026). Closing a round, or Make results final, halves a Nassau nine nobody
 * finished, so it asks first; this is the count it says, over every combination of what rides on the round and how each
 * match ended. The expectation is worked by hand from Rule 3.2a and the Nassau's three legs, card by card, never asked of
 * the code: a match is counted when league Nassau points or a game with something staked ride on it, nobody conceded,
 * it was not a Final result, and its overall match was won with a nine still undecided.
 *
 * Beside it, the matches Make results final leaves with a nine nobody gave (the Golf Pro, 25 Dec 2026): over the same games, each Final
 * result somebody won, with both its nines missing here. One halved has none missing. No match is ever in both counts.
 */
describe("matrix: how many Nassau nines a close halves", () => {
  // Holes 1-18 as played, A Ann's side, H halved, . not played; and whether a nine is left undecided, by hand.
  const CARDS: ReadonlyArray<{ name: string; holes: string; start: number; open: boolean }> = [
    { name: "5&4, back level with 4 to play", holes: "AAAAAHHHHHHHHH....", start: 1, open: true },
    { name: "off the 10th, 5&4, front left", holes: "HHHHH....AAAAAHHHH", start: 10, open: true },
    { name: "3&2, the back won 3&2 too", holes: "HHHHHHHHHAAAHHHH..", start: 1, open: false },
    { name: "1 up on the last", holes: "AHHHHHHHHHHHHHHHHH", start: 1, open: false },
    { name: "level after 14, not over", holes: "HHHHHHHHHHHHHH....", start: 1, open: false },
  ];
  const ENDINGS = ["played", "conceded", "final result"] as const;
  const SHEET = JSON.stringify({ savedAt: "", startType: "tee", groups: [{ name: "Group 1", startHole: 1, time: "8:00", playerIds: ["a1", "b1"] }, { name: "Group 2", startHole: 1, time: "8:10", playerIds: ["a2", "b2"] }] });
  const GAMES = {
    none: [],
    "field, staked": [{ groupKey: "", agreedWith: [], buyInCents: 500, stakeNote: "" }],
    "field, for a pint": [{ groupKey: "", agreedWith: [], buyInCents: 0, stakeNote: "a pint" }],
    "field, nothing staked": [{ groupKey: "", agreedWith: [], buyInCents: 0, stakeNote: "" }],
    "Group 1's, staked": [{ groupKey: "Group 1", agreedWith: [], buyInCents: 500, stakeNote: "" }],
    "Group 1's, agreed with group 2's people": [{ groupKey: "Group 1", agreedWith: ["a2", "b2"], buyInCents: 500, stakeNote: "" }],
  } as const;
  /** Which of the two matches (Group 1's, Group 2's) a game rides on, by hand. */
  const RIDES: Record<keyof typeof GAMES, readonly [boolean, boolean]> = {
    none: [false, false],
    "field, staked": [true, true],
    "field, for a pint": [true, true],
    "field, nothing staked": [false, false],
    "Group 1's, staked": [true, false],
    "Group 1's, agreed with group 2's people": [false, true],
  };
  type M = MatchOfTheRound & { start: number };
  for (const league of [false, true]) {
    for (const [games, nassaus] of Object.entries(GAMES) as [keyof typeof GAMES, (typeof GAMES)[keyof typeof GAMES]][]) {
      it(`${league ? "league Nassau points" : "no league points"}, ${games}: every card and ending, singles and sides`, () => {
        const wrong: string[] = [];
        for (const sides of [false, true]) {
          for (const c1 of CARDS) for (const e1 of ENDINGS) for (const c2 of CARDS) for (const e2 of ENDINGS) {
            const match = (n: 1 | 2, c: (typeof CARDS)[number], e: (typeof ENDINGS)[number]): M => {
              const card = [...c.holes].map((h) => (h === "." ? null : h));
              return {
              playerAId: sides ? "" : `a${n}`,
              playerBId: sides ? "" : `b${n}`,
              teamAId: sides ? `ta${n}` : "",
              teamBId: sides ? `tb${n}` : "",
              holes: JSON.stringify(card),
              // A Final result is its card as entered, with no nine given (`readResultOnly`): its nines wait, and no close halves them.
              resultOnly: e === "final result" ? JSON.stringify({ card, front: null, back: null }) : "",
              forfeitedBy: e === "conceded" ? (sides ? `tb${n}` : `b${n}`) : "",
              start: c.start,
              };
            };
            const members: Record<string, string[]> = { ta1: ["a1"], tb1: ["b1"], ta2: ["a2"], tb2: ["b2"] };
            const read = {
              leagueNassau: league,
              nassaus,
              teeSheetJson: SHEET,
              matches: [match(1, c1, e1), match(2, c2, e2)],
              playersOf: (m: M) => (m.teamAId ? [...members[m.teamAId], ...members[m.teamBId]] : [m.playerAId, m.playerBId]),
            };
            const got = ninesTheCloseHalves({ ...read, startOf: (m: M) => m.start });
            const counts = (rides: boolean, c: (typeof CARDS)[number], e: (typeof ENDINGS)[number]) => (league || rides) && e === "played" && c.open;
            const want = Number(counts(RIDES[games][0], c1, e1)) + Number(counts(RIDES[games][1], c2, e2));
            if (got !== want) wrong.push(`${sides ? "sides" : "singles"} ${c1.name}/${e1} + ${c2.name}/${e2}: ${got}, want ${want}`);
            // A result is written out from the 1st, so only the two cards that say who won from there are somebody's Final result.
            const missing = (rides: boolean, c: (typeof CARDS)[number], e: (typeof ENDINGS)[number]) => (league || rides) && e === "final result" && c.start === 1 && c.name !== "level after 14, not over";
            const short = Number(missing(RIDES[games][0], c1, e1)) + Number(missing(RIDES[games][1], c2, e2));
            const gave = ninesNobodyGave(read);
            if (gave.matches !== short || gave.nines !== short * 2) wrong.push(`nobody gave: ${c1.name}/${e1} + ${c2.name}/${e2}: ${gave.matches} and ${gave.nines}, want ${short}`);
          }
        }
        expect(wrong).toEqual([]);
      });
    }
  }
});

import { roundMoneyFinality } from "@/lib/services/expenses";

/**
 * D19-MONEY-RETURNED (Golf Pro WA-2b, 6 Dec; Golf Product Lead, Q2 of 22 Dec 2026). Before the close a stroke round's money is
 * final only when every hole is in on every card AND every card is returned (signed, or approved); a casual round nobody
 * signs is final once every hole is in; closing the round or completing the tournament makes it final whatever is left.
 * Worked by hand over every mix of four cards' statuses and fill, never asked of the code.
 */
describe("matrix: a round's money waits for returned cards", () => {
  const FULL = JSON.stringify(new Array(18).fill(4));
  const SHORT = JSON.stringify([...new Array(17).fill(4), null]);
  for (const cardsSigned of [true, false]) {
    for (const closing of ["open", "closed", "completed"] as const) {
      it(`${cardsSigned ? "cards are signed" : "a casual round"}, the round ${closing}: every mix of four cards`, () => {
        const wrong: string[] = [];
        for (let mix = 0; mix < 4 ** 4; mix += 1) {
          // Each card: 0 full and returned, 1 full and only entered, 2 a hole short and returned, 3 a hole short and entered.
          const kinds = [0, 1, 2, 3].map((i) => Math.floor(mix / 4 ** i) % 4);
          const cards = kinds.map((k, i) => ({ stageId: "r1", playerId: `p${i}`, strokes: k < 2 ? FULL : SHORT, returned: k % 2 === 0, bySide: false }));
          const got = roundMoneyFinality({
            stageId: "r1",
            holeCount: 18,
            cards,
            cardsSigned,
            matches: [],
            eventCompleted: closing === "completed",
            roundClosed: closing === "closed",
          });
          const everyHoleIn = kinds.every((k) => k < 2);
          const everyCardReturned = kinds.every((k) => k % 2 === 0);
          const want = closing !== "open" || (everyHoleIn && (!cardsSigned || everyCardReturned));
          if (got.final !== want) wrong.push(`${kinds.join("")}: final ${got.final}, want ${want}`);
          const toReturn = cardsSigned ? kinds.filter((k) => k % 2 === 1).length : 0;
          if (got.cardsToReturn !== toReturn) wrong.push(`${kinds.join("")}: ${got.cardsToReturn} to return, want ${toReturn}`);
          // A single player's card can be returned before the close, so his round never says it waits for the close.
          if (got.waitsForTheClose) wrong.push(`${kinds.join("")}: said to wait for the close`);
        }
        expect(wrong).toEqual([]);
      });
    }
  }

  /**
   * A SIDE'S STROKE-PLAY CARD (Golf Product Lead, 24 Dec 2026): returned by the close or the completion and by nothing else,
   * so an open signed round of them is never final, however full. The words follow: "final when the round is closed" is true
   * only once every hole of every card the round is owed is in. Every mix of four cards full or a hole short, with the
   * field in and with two more players still to come.
   */
  for (const cardsSigned of [true, false]) {
    for (const closing of ["open", "closed", "completed"] as const) {
      for (const owed of [4, 6]) {
        it(`a side's four cards, ${cardsSigned ? "signed" : "casual"}, ${closing}, ${owed} players in the round: every mix`, () => {
          const wrong: string[] = [];
          for (let mix = 0; mix < 2 ** 4; mix += 1) {
            const full = [0, 1, 2, 3].map((i) => Math.floor(mix / 2 ** i) % 2 === 0);
            const got = roundMoneyFinality({
              stageId: "r1",
              holeCount: 18,
              cards: full.map((f, i) => ({ stageId: "r1", playerId: `p${i}`, strokes: f ? FULL : SHORT, returned: false, bySide: true })),
              cardsSigned,
              matches: [],
              eventCompleted: closing === "completed",
              expectedCards: owed,
              roundClosed: closing === "closed",
            });
            const everyHoleIn = full.every(Boolean) && owed === 4;
            const want = closing !== "open" || (!cardsSigned && everyHoleIn);
            if (got.final !== want) wrong.push(`${full.join()}: final ${got.final}, want ${want}`);
            const wait = closing === "open" && cardsSigned && everyHoleIn;
            if (got.waitsForTheClose !== wait) wrong.push(`${full.join()}: waits for the close ${got.waitsForTheClose}, want ${wait}`);
          }
          expect(wrong).toEqual([]);
        });
      }
    }
  }
});

/**
 * Round E, the tees (H13-10, H13-13, 22 Dec 2026). Every order the club's card lists its sets in, every choice the committee
 * makes (none, the men's set, either women's set), a man, a woman and somebody with no gender recorded, at two indexes. The
 * invariants, from the Rules of Handicapping 6.1a and the committee's tees (Rule 6.2 says the committee sets them):
 *   - nobody chose: a man, and anybody with no gender recorded, plays the men's White, whatever its place in the list (H13-13);
 *     a woman plays the course's ladies' set, the lowest-rated women's set (Gold);
 *   - a women's set chosen for the tournament: everybody plays it, the women too, never the other women's set (H13-10);
 *   - the men's set chosen: the men play it, a woman plays the ladies' set.
 * Worked in tenths, by another route: CH x 1130 = Index10 x Slope + (CR10 - Par x 10) x 113, rounded once, a half up.
 */
describe("matrix: the tees a field plays when nobody chose, or a women's set was chosen", () => {
  const SETS = {
    white: { courseRating: 70.1, slopeRating: 125, gender: "men" },
    red: { courseRating: 75.6, slopeRating: 134, gender: "women" },
    gold: { courseRating: 73.0, slopeRating: 128, gender: "women" },
  } as const;
  type SetName = keyof typeof SETS;
  const byHand = (index10: number, set: SetName) =>
    Math.floor((2 * (index10 * SETS[set].slopeRating + (Math.round(SETS[set].courseRating * 10) - 710) * 113) + 1130) / 2260);
  const orders: SetName[][] = [
    ["white", "red", "gold"], ["white", "gold", "red"], ["red", "white", "gold"],
    ["red", "gold", "white"], ["gold", "white", "red"], ["gold", "red", "white"],
  ];
  for (const order of orders) {
    it(`listed ${order.join(", ")}`, () => {
      const wrong: string[] = [];
      const tees = order.map((name, position) => ({ id: name, courseId: "c", name, par: 71, position, ...SETS[name] }));
      const byId = new Map(tees.map((t) => [t.id, t]));
      for (const chosen of [null, "white", "red", "gold"] as (SetName | null)[]) {
        const dflt = chosen ?? defaultTeeFor("c", tees)?.id ?? null;
        for (const index10 of [124, 206]) {
          const field = [
            { id: "man", handicap: index10 / 10, gender: "M", flightTeeId: null },
            { id: "woman", handicap: index10 / 10, gender: "F", flightTeeId: null },
            { id: "unknown", handicap: index10 / 10, gender: "", flightTeeId: null },
          ];
          const map = courseHandicapMap(field, byId, dflt, 18, "own", field, chosen);
          const forWomen = chosen === "red" || chosen === "gold" ? chosen : "gold";
          const want: Record<string, SetName> = { man: chosen ?? "white", woman: forWomen, unknown: chosen ?? "white" };
          for (const p of field) {
            const got = map.get(p.id);
            const expected = byHand(index10, want[p.id]);
            if (got !== expected) wrong.push(`${chosen ?? "none chosen"}, ${p.id} ${index10 / 10}: ${got}, by hand ${expected} off ${want[p.id]}`);
          }
        }
      }
      expect(wrong).toEqual([]);
    });
  }
});

/**
 * Fault H (22 Dec 2026), the Golf Pro's ruling 3: a field is put in flights by each player's EXACT Course Handicap off the
 * tees they play in the FIRST PLAYING ROUND. Every way a tournament can say where that round is and off what: one course
 * ticked or two (either listed first), the round's course or the tournament's, the tournament's tees named here or at the
 * other course, the round's own tees, and a first round that is not first in the list nor first by position.
 *
 * Rule 6.1 worked in whole numbers, a route the code does not take: the index in tenths, ratings in tenths, so
 * n = Index10 x Slope + (CR10 - Par10) x 113 is the Course Handicap in 1130ths. An unrated set converts nothing: n = Index10 x 113.
 * The par is the CARD's: A's holes add to 71, B's to 72.
 *
 *   A White 70.1 / 125   n = 125 i - 1017      A Red 67.0 / 113   n = 113 i - 4520      B White 72.4 / 130   n = 130 i + 452
 *
 * Off A White, A Red for the two with their own: 2.0 1483 | 5.0 5233 | 9.6 10983 | 10.0 11483 | 20.6 24733 | 29.0R 28250 |
 * 24.0 28983 | 35.0R 35030 | 30.0 36483. 9.6 and 10.0 are both 10 in whole strokes and 10.0 entered first, so a draw on the
 * whole number puts them the other way round across the first band's edge.
 */
describe("matrix: the flights are made off the first playing round's tees, wherever it is said", () => {
  const PARS_A = [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4];
  const PARS_B = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5];
  const SI = JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1));
  const set = (id: string, position: number, courseRating: number, slopeRating: number, par: number) => ({
    id, name: `zz ${id}`, gender: "", position, courseRating, slopeRating, par, pars: "[]", yards: "[]", strokeIndex: "[]",
  });
  const courseOf = (id: string, pars: number[], tees: ReturnType<typeof set>[]) =>
    teeViewsOf({ id, name: `zz ${id}`, pars: JSON.stringify(pars), yards: "[]", strokeIndex: SI, tees });
  const A = courseOf("A", PARS_A, [set("Agold", 0, 0, 0, 71), set("Awhite", 1, 70.1, 125, 71), set("Ared", 2, 67.0, 113, 71)]);
  const B = courseOf("B", PARS_B, [set("Bgold", 0, 0, 0, 72), set("Bwhite", 1, 72.4, 130, 72)]);
  /** In tenths, per set; an unrated set is the index itself. */
  const RULE: Record<string, (i: number) => number> = {
    Awhite: (i) => 125 * i + (701 - 710) * 113,
    Ared: (i) => 113 * i + (670 - 710) * 113,
    Bwhite: (i) => 130 * i + (724 - 720) * 113,
    bare: (i) => 113 * i,
  };
  /** In the order they entered, which is their seed: not the order they come out in. */
  const FIELD = [
    { id: "p30.0", i: 300, own: null },
    { id: "p35.0", i: 350, own: "Ared" },
    { id: "p20.6", i: 206, own: null },
    { id: "p10.0", i: 100, own: null },
    { id: "p29.0", i: 290, own: "Ared" },
    { id: "p24.0", i: 240, own: null },
    { id: "p9.6", i: 96, own: null },
    { id: "p5.0", i: 50, own: null },
    { id: "p2.0", i: 20, own: null },
  ];
  const field = FIELD.map((p) => ({ id: p.id, handicap: p.i / 10, teeId: p.own, gender: "M" }));
  const seedOf = (id: string) => FIELD.findIndex((p) => p.id === id) + 1;
  const round = (position: number, courseId: string | null, teeId: string | null = null, type = "Stroke Play Round"): DivisionRound =>
    ({ type, position, holes: 18, teeId, courseId });
  const eventAt = (courseId: string | null, defaultTeeId: string | null) =>
    ({ courseId, defaultTeeId, teePolicy: "own", customPars: "", customStrokeIndex: "" });
  /** Three flights of three by hand: lowest first, level figures in the order they entered. */
  const flightsBy = (n: (p: (typeof FIELD)[number]) => number) => {
    const order = [...FIELD].sort((x, y) => n(x) - n(y) || seedOf(x.id) - seedOf(y.id)).map((p) => p.id);
    return [order.slice(0, 3), order.slice(3, 6), order.slice(6)].map((g) => [...g].sort());
  };
  /** The set each player plays by hand: their own where it is at the round's course, else the round's. */
  const onTheRound = (theRounds: string, own: string | null) => (own && own[0] === theRounds[0] ? own : theRounds);
  const CASES: { name: string; tees: typeof A; rounds: DivisionRound[]; event: ReturnType<typeof eventAt>; plays: string }[] = [
    { name: "one course ticked, nothing named anywhere", tees: A, rounds: [round(0, null)], event: eventAt(null, null), plays: "Awhite" },
    { name: "two ticked, the away course listed first, Round 1 at A", tees: [...B, ...A], rounds: [round(0, "A")], event: eventAt(null, null), plays: "Awhite" },
    { name: "two ticked, A listed first, Round 1 at A", tees: [...A, ...B], rounds: [round(0, "A")], event: eventAt(null, null), plays: "Awhite" },
    { name: "two ticked, the tournament at A, Round 1 names none", tees: [...B, ...A], rounds: [round(0, null)], event: eventAt("A", null), plays: "Awhite" },
    { name: "two ticked, White named as the tournament's tees", tees: [...B, ...A], rounds: [round(0, "A")], event: eventAt(null, "Awhite"), plays: "Awhite" },
    { name: "two ticked, the tournament's tees named at the other course", tees: [...B, ...A], rounds: [round(0, "A")], event: eventAt(null, "Bwhite"), plays: "Awhite" },
    { name: "Round 1 is played off A Red", tees: [...B, ...A], rounds: [round(0, "A", "Ared")], event: eventAt(null, "Awhite"), plays: "Ared" },
    {
      name: "the first round is at B: second by position, listed after a later round at A and behind a stage nobody plays",
      tees: [...A, ...B],
      rounds: [round(2, "A"), round(1, "B"), round(0, "A", null, "Qualification Stage")],
      event: eventAt(null, null),
      plays: "Bwhite",
    },
  ];
  const expectedN = (c: (typeof CASES)[number], p: (typeof FIELD)[number]) => RULE[onTheRound(c.plays, p.own)](p.i);

  for (const c of CASES) {
    it(`${c.name}: every figure is the Rule's off ${c.plays}, and the flights are the ones they make`, () => {
      const figures = divisionFiguresOf({ tees: c.tees, rounds: c.rounds, event: c.event, field, flightTeeOf: new Map() });
      const wrong: string[] = [];
      for (const p of FIELD) {
        const want = expectedN(c, p) / 1130;
        const got = divisionFigure(figures, field.find((f) => f.id === p.id)!);
        if (Math.abs(got - want) > 1e-9) wrong.push(`${p.id}: ${got}, the Rule ${want.toFixed(4)}`);
      }
      expect(wrong).toEqual([]);
      const players = field.map((p) => ({ id: p.id, name: `zz ${p.id}`, handicap: divisionFigure(figures, p), seed: seedOf(p.id) }));
      const made = formGroups(players, "divisions", { mode: "count", value: 3 }).map((g) => [...g.playerIds].sort());
      expect(made).toEqual(flightsBy((p) => expectedN(c, p)));
    });
  }

  it("CONTROL: the first set in the list, and whole strokes, each make other flights from the same field", () => {
    const right = flightsBy((p) => RULE[onTheRound("Awhite", p.own)](p.i));
    expect(right).toEqual([["p2.0", "p5.0", "p9.6"], ["p10.0", "p20.6", "p29.0"], ["p24.0", "p35.0", "p30.0"].sort()]);
    // What the flights were made off before: the first set listed, unrated, so the field's bare indexes beside Red's own.
    const firstListed = flightsBy((p) => (p.own ? RULE.Ared(p.i) : RULE.bare(p.i)));
    expect(firstListed).not.toEqual(right);
    // The same Course Handicaps in whole strokes, level ones in the order they entered.
    const whole = flightsBy((p) => Math.floor((2 * RULE[onTheRound("Awhite", p.own)](p.i) + 1130) / 2260) * 1130);
    expect(whole).not.toEqual(right);
  });
});

/**
 * n14 and n13 (23 Dec 2026; design-redraw-race-final, row 37): who qualified changes under a published draw, at every field
 * size. By hand, a knockout of S places draws seed s against seed S + 1 - s, so a tie's two players are read off the seeding
 * and never off the draw the code made. Two seeds change places, every way round.
 *
 *   - A WAITING REPORT KEEPS THE PUBLISHED DRAW (Golf Product Lead, Q3, 22 Dec): a tie reported is a tie played. Nothing
 *     reported and nothing recorded: the draw may move. The sentence names the reported tie, and no other.
 *   - A RESULT IS RECORDED ONLY ON THE TIE ITS PRESS SAW: a press made on the old draw is taken in the new one only where the
 *     same two players still hold that place, whichever way round; a match, whose holes are written by side, only where they
 *     also stand on the same sides.
 */
describe("matrix: a draw that changes under a report, or under a press", () => {
  const sizeOf = (n: number) => {
    let size = 2;
    while (size < n) size *= 2;
    return size;
  };
  /** The field with the seeds i and j changed over (counted from 1). */
  const swapped = (n: number, i: number, j: number) => {
    const order = field(n);
    [order[i - 1], order[j - 1]] = [order[j - 1], order[i - 1]];
    return order;
  };
  /** Every pair of seeds that can change over; in a big field, each with the next one down and with the last. */
  const swaps = (n: number) => {
    const out: [number, number][] = [];
    for (let i = 1; i <= n; i += 1) for (let j = i + 1; j <= n; j += 1) if (n <= 8 || j === i + 1 || j === n) out.push([i, j]);
    return out;
  };
  /** First-round places that hold two players, each with the two seeds that meet there, checked against S + 1 - s. */
  const places = (n: number) =>
    buildBracket("winners", field(n), {}).rounds[0].matches
      .filter((m) => m.a.playerId && m.b.playerId)
      .map((m) => {
        expect((m.a.seed ?? 0) + (m.b.seed ?? 0), `${n} players: ${m.key} is not seed s against seed S + 1 - s`).toBe(sizeOf(n) + 1);
        return { key: m.key, a: m.a.seed!, b: m.b.seed! };
      });
  const club = (results: number, reports: string[]) =>
    ({ bracketWinner: { count: async () => results }, bracketReport: { findMany: async () => reports.map((key) => ({ key })) } }) as unknown as Parameters<typeof knockoutHasBeenPlayed>[0];

  for (const n of FIELD_SIZES.filter((size) => size >= 2)) {
    it(`${n} players: a waiting report keeps the published draw, and is named`, async () => {
      expect(playedAtAll(await knockoutHasBeenPlayed(club(0, []), "e")), "nothing recorded and nothing reported: the draw may move").toBe(false);
      expect(playedAtAll(await knockoutHasBeenPlayed(club(1, []), "e")), "a result keeps the draw").toBe(true);
      const drawn = field(n).map((p) => p.id);
      for (const [i, j] of swaps(n)) expect(drawStillHolds(drawn, swapped(n, i, j).map((p) => p.id), new Set()), `seeds ${i} and ${j} changed over: who qualified has not changed?`).toBe(false);
      const view = buildBracket("winners", field(n), {});
      const state = { brackets: { winners: view, consolation: { kind: "consolation", rounds: [], champion: null }, draws: undefined } } as unknown as Parameters<typeof reportedTies>[0];
      for (const place of places(n)) {
        const played = await knockoutHasBeenPlayed(club(0, [place.key]), "e");
        expect(playedAtAll(played), `${place.key} is reported and waiting, and the draw may move under it`).toBe(true);
        const ties = reportedTies(state, played.reportKeys);
        expect(ties.map((t) => [t.a, t.b].sort()), `${place.key}: not the tie reported`).toEqual([[`Player ${place.a}`, `Player ${place.b}`].sort()]);
        expect(drawAskedWords("reported", [], ties)).toBe(`The draw was kept: a result has been reported for ${ties[0].a} v ${ties[0].b}. Approve or set aside the report first if the draw should change.`);
      }
    });

    it(`${n} players: a result is recorded only on the tie its press saw`, () => {
      const wrong: string[] = [];
      let taken = 0;
      let refused = 0;
      const old = field(n);
      for (const [i, j] of swaps(n)) {
        const now = swapped(n, i, j);
        const after = new Map(buildBracket("winners", now, {}).rounds[0].matches.map((m) => [m.key, m]));
        for (const { key, a, b } of places(n)) {
          const seen: [string, string] = [old[a - 1].id, old[b - 1].id];
          const here: [string, string] = [now[a - 1].id, now[b - 1].id];
          const same = seen.every((id) => here.includes(id));
          const asOne = here[0] === seen[0] && here[1] === seen[1];
          const tie = after.get(key)!;
          const why = `seeds ${i} and ${j} changed over, ${key}: ${seen.join(" v ")} pressed, ${here.join(" v ")} drawn`;
          if (tieStillHolds(tie, seen) !== same) wrong.push(`${why}: a knockout press ${same ? "refused" : "TAKEN"}`);
          if (tieStillHolds(tie, [seen[1], seen[0]]) !== same) wrong.push(`${why}: a knockout press sent the other way round ${same ? "refused" : "TAKEN"}`);
          if (drawnAsSeen({ now: here, seen, slotted: true, drawnAgain: true }) !== asOne) wrong.push(`${why}: a match's hole ${asOne ? "refused" : "TAKEN"}`);
          if (drawnAsSeen({ now: here, seen: null, slotted: true, drawnAgain: true })) wrong.push(`${why}: a match drawn again took a hole that names no pair`);
          if (same) taken += 1;
          else refused += 1;
        }
      }
      expect(wrong).toEqual([]);
      // CONTROL: the cell met both answers. Two players: the only change is which side each is on, so the tie always holds.
      expect(n === 2 ? refused === 0 && taken > 0 : refused > 0, `${n} players: taken ${taken}, refused ${refused}`).toBe(true);
    });
  }
});

/**
 * NOBODY WHO MISSED A CUT THAT WAS MADE IS DRAWN (the Golf Professional's rulings of 20 Dec 2026, section 2, and 22 Dec, G2
 * to G4; `whoMayBeDrawn`, the one answer). Every field size, a cut made or only set into each round before the knockout, in
 * every combination, and one into a round after it. Worked here by another route than the code's: each player's count of
 * the cuts made before the knockout that left him in, against the count of those cuts. Invariants, against the ruling:
 *  - a player left out by any cut made before the knockout is never drawable, and the draw is never made up with him;
 *  - a player in every such cut is drawable, whether or not he has played (a walkover is not a reason to drop him);
 *  - a cut set and never made, and a cut into a round after the knockout, put nobody out;
 *  - the words say the draw is short exactly where fewer can be drawn than the number, with the figures that are so;
 *  - a flight with a result keeps everybody; any other only ever loses players, and loses exactly the ones a cut left out.
 */
describe("matrix: a player who missed a cut that was made is never drawn", () => {
  const ROUNDS = [
    { id: "r1", position: 0, type: "Stroke Play Round" },
    { id: "r2", position: 1, type: "Stroke Play Round" },
    { id: "r3", position: 2, type: "Round Robin" },
    { id: "ko", position: 3, type: "Bracket Stage" },
    { id: "after", position: 4, type: "Stroke Play Round" },
  ];
  const INTO = ["r2", "r3", "after"];
  for (const n of FIELD_SIZES) {
    it(`${n} players: drawable is exactly who made every cut made before the knockout`, () => {
      const wrong: string[] = [];
      const ids = field(n).map((p) => p.id);
      const random = seededRandom(dealSeed(`cut-drawn-${n}`, 1));
      // 0 no cut, 1 set and never made, 2 made: into r2, r3 and the round after the knockout.
      for (let shape = 0; shape < 27; shape += 1) {
        const kinds = [shape % 3, Math.floor(shape / 3) % 3, Math.floor(shape / 9) % 3];
        const fields = new Map<string, Set<string> | null>();
        for (const [i, round] of INTO.entries()) fields.set(round, kinds[i] === 2 ? new Set(ids.filter(() => random() < 0.6)) : null);
        const cutMadeInto = (id: string) => fields.get(id) ?? null;
        const madeBefore = INTO.slice(0, 2).filter((r) => fields.get(r));
        const shown = `${n} players, cuts ${kinds.join("")}`;
        const drawable = whoMayBeDrawn(ids, [...ROUNDS].reverse(), cutMadeInto);
        for (const id of ids) {
          const leftIn = madeBefore.filter((r) => fields.get(r)!.has(id)).length;
          if ((leftIn === madeBefore.length) !== drawable.has(id)) wrong.push(`${shown}: ${id} drawable ${drawable.has(id)}, in ${leftIn} of ${madeBefore.length} cuts`);
        }
        if ([...drawable].some((id) => !ids.includes(id))) wrong.push(`${shown}: somebody drawn who is not in the field`);
        if (aCutWasMadeBeforeTheKnockout(ROUNDS, cutMadeInto) !== madeBefore.length > 0) wrong.push(`${shown}: a cut was made before the knockout, or not`);
        // With no knockout nobody is out, whatever was cut.
        if (whoMayBeDrawn(ids, ROUNDS.filter((r) => r.id !== "ko"), cutMadeInto).size !== n) wrong.push(`${shown}: no knockout, and somebody is out`);

        // The words, overall and in two flights: short exactly where fewer are left than the number.
        const half = Math.ceil(n / 2);
        for (const places of [1, 2, 4, 6, 8]) {
          const left = drawable.size;
          const [said] = drawIsShortWords([{ flight: null, places, left }]);
          if ((said !== undefined) !== left < places) wrong.push(`${shown}, top ${places}: short words ${said ?? "none"} with ${left} left`);
          if (said && left > 0 && !said.includes(`the draw has ${left} and not ${places}.`)) wrong.push(`${shown}, top ${places}: ${said}`);
          const lines = [ids.slice(0, half), ids.slice(half)].map((f, i) => ({ flight: `F${i}`, places, left: f.filter((id) => drawable.has(id)).length }));
          const flightWords = drawIsShortWords(lines);
          if (flightWords.length !== lines.filter((l) => l.left < l.places).length) wrong.push(`${shown}, top ${places} of each: ${flightWords.length} flight sentences`);
          if (flightWords.some((w) => !/can still be drawn/.test(w))) wrong.push(`${shown}: a flight sentence without "can still be drawn"`);
        }

        // A division into two flights, the first with a result in it.
        const brackets = [{ playerIds: ids.slice(0, half) }, { playerIds: ids.slice(half) }];
        const withResults: string[][] = [[], ["winners-0-0"]];
        for (const resultKeys of withResults) {
          const now = flightsAsTheCutStands(brackets, resultKeys, ROUNDS, cutMadeInto);
          now.forEach((kept, i) => {
            const was = brackets[i].playerIds;
            const want = resultKeys.length > 0 && i === 0 ? was : was.filter((id) => drawable.has(id));
            if (kept.join() !== want.join()) wrong.push(`${shown}, flight ${i}${resultKeys.length ? " (a result in flight 0)" : ""}: ${kept.join()} not ${want.join()}`);
          });
        }
      }
      expect(wrong).toEqual([]);
    });
  }
});
