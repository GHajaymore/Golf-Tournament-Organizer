import { playedOnBy } from "@/lib/services/courses";
// The timeline's own styles, sent with this route alone, never in the sheet every page downloads.
import "./rounds-timeline.css";
import { screenMetadata } from "@/lib/screen-metadata";
import Link from "@/components/RoomLink";
import { requireScreen } from "@/lib/page-helpers";
import { scoringMismatch } from "@/lib/domain/scoring-mismatch";
import { isHeadToHead, isPlayingRound, hasKnockoutStage, isKnockoutRound, isStraightKnockout } from "@/lib/stage-types";
import { cardsMakeTheResult, loadEventState, parseMatchTiebreakers, playingStages, settingsOf } from "@/lib/services/tournament";
import { bestBallSheetFacts, roundHandicapsFor, type RoundHandicapView } from "@/lib/services/round-handicap";
import { playersNeedingFigure } from "@/lib/services/committee-figure";
import type { BandRound } from "@/components/NeedsStrokesBand";
import { playersAnswer, resolveAttendance, tracksPerRound, type AttendanceMode } from "@/lib/domain/attendance";
import { prisma } from "@/lib/db";
import { redirect } from "next/navigation";
import { entitlementForEvent } from "@/lib/services/entitlements";
import type { ComponentProps } from "react";
import { StagesClient } from "@/components/StagesClient";
import { RoundsCard, type CupSettingsView, type RoundsCardExtras } from "@/components/rounds/RoundsCard";
import { ChoosePlayedCourse } from "@/components/rounds/ChoosePlayedCourse";
import { RemovedSaid } from "@/components/rounds/RemovedSaid";
import { roundsToPutRight } from "@/lib/services/course-not-chosen";
import { coursesToChoose } from "@/lib/services/round-course-put-right";
import { screensShownFor, keepingPreview } from "@/lib/services/screens-shown";
import { roundDrawHref } from "@/lib/domain/round-draw-door";
import { relocate } from "@/lib/domain/console-merges";
import { doorsShutTo, shutTo } from "@/lib/domain/shut-doors";
import { cupSettingsPlace } from "@/lib/domain/draw-sections";
import { cupBoard } from "@/lib/services/cup";

import { inheritedRoundTee } from "@/lib/domain/inherited-tee";
import { COURSE_OWED_TITLE, courseOwedLine, courseRefusal } from "@/lib/domain/phase-gate";
import { roundLabel, roundOrWeekLabel, roundWordFor } from "@/lib/domain/round-label";
import { FINAL_SAYS, closingRound, held, roundOwesDay, roundsBand, roundsDock, rowAskedFor, type CardRound } from "@/lib/domain/rounds-rows";
import { eventBand } from "@/lib/domain/event-rows";
import { parsePlayBy, playByFormRounds } from "@/lib/domain/knockout-play-by";
import { bracketDraws } from "@/lib/domain/my-tie";
import { qualifyingPlayed } from "@/lib/domain/draw-seeding";
import { chainIssues, issuesForRound } from "@/lib/format-chain";
import { enteredCardCount } from "@/lib/services/round-cards";
import { termsFor } from "@/lib/services/round-terms";
import { SeasonDates } from "@/components/SeasonDates";
import { SetupNotices } from "@/components/SetupNotices";
import { cleanIsoDate, datedSaid, proposedDayWords, proposedRoundDays } from "@/lib/domain/round-dates";
import { formatDay } from "@/lib/domain/locale";
import { formattingForEvent } from "@/lib/services/organization";
import { singleMatchFor, type SingleMatchView } from "@/lib/services/single-match";
import { thirdPlaceViewFor } from "@/lib/services/third-place-view";
import { drawMadeOn } from "@/lib/services/bracket-view";
import type { ThirdPlaceView } from "@/components/StagesClient";
import type { CutTieOnCard } from "@/components/CutReadyCard";
import { roundRobinCutOf } from "@/lib/services/regroup";
import { shapeOf, effectiveCapabilities, signsCards } from "@/lib/tournament-shape";
import { TEE_CARD, cardParOf, teesForEvent, unratedWarning, frozenParNotice } from "@/lib/services/handicaps";
import { roundTeesView } from "@/lib/domain/round-tees-view";
import { chosenEventTee } from "@/lib/domain/venue";
import { roundCardLines, roundsMissingCards } from "@/lib/services/round-card-lines";
import { toughestHolesUnknownIn } from "@/lib/services/course-resolution";
import { matchesAndCards, roundNotices } from "@/lib/domain/overall-rounds";
import { standingsOverMatters } from "@/lib/domain/standings-over";
import { missingCardsNotice } from "@/lib/domain/round-card-status";
import { cantTakeScoresYet } from "@/lib/domain/round-without-a-course";
import { CardTrustNote } from "@/components/CardTrustNote";
import { cardTrustNote, parseIndex } from "@/lib/domain/card-trust";
import { pickedCardNote } from "@/lib/domain/picked-card";
import { ScopeLockBanner } from "@/components/ScopeLockBanner";
import { underWayHeading } from "@/components/scope-lock-rules";
import { ROUNDS_UNDER_WAY, roundChangeFactsOf, roundDoors } from "@/lib/domain/round-change";
import { cutsMadeAfter } from "@/lib/domain/cut-ready";
import { DescribeTournament } from "@/components/DescribeTournament";
import { SetupFlowFooter } from "@/components/SetupFlowRail";
import { setupRailFor, tournamentStatusFor, screenLocksFor } from "@/lib/services/tournament-status";
import { findFormat, needsTeams, sideSizeRange } from "@/lib/formats";
import { teamEntryChoices, resolveTeamEntry, sideOnlyCost, teamEntryFixedReason } from "@/lib/domain/team-entry";
import { effectiveAllowance, effectiveCountBest, recommendedAllowance, snakeDraw } from "@/lib/services/teams";
import type { RoundScoringInfo } from "@/components/RoundTeamScoring";
import { bestBallAllowanceSaid, individualAllowanceFor, isSinglesMatchRound, roundListPricing, type BestBallSheetPriced } from "@/lib/round-allowance";
import { teamAllowanceSet } from "@/lib/team-allowance-set";
import { roundSplitShares } from "@/lib/round-allowance-words";
import { drawBrackets, isBracketMode } from "@/lib/domain/bracket";
import { dayAtClubForEvent } from "@/lib/services/club-clock";
import { TimelineHero, TimelineStep } from "@/components/RoundsTimeline";
import { parsPlayed, sheetFacts, type RoundFacts } from "@/lib/rounds-timeline";
import { courseDayOf, roundPlayStep } from "@/lib/domain/timeline-step";
import { viewOf } from "@/lib/domain/next-press";
import { eventNextFor } from "@/lib/services/event-next";
import { parseTeeSheet } from "@/lib/domain/tee-sheet";
import { shortDate } from "@/lib/domain/round-dates";
import { holesPlayed } from "@/lib/domain/handicap";
import { groupsArePublished } from "@/lib/domain/group-keeping";
import { keepsASeason } from "@/lib/domain/league-of";
import { isLeaguePointsSystem } from "@/lib/domain/league-meeting";
import { StandingsOverCard } from "@/components/rounds/StandingsOverCard";

/**
 * What a team round costs its sides in strokes, or null where the question
 * doesn't arise — an individual round has no side to price.
 *
 * Each control appears only for a format that actually uses it: the split for
 * formats scored by per-player shares, the count only where separate balls
 * are aggregated. Offering either to a format that ignores it would be a
 * control with nothing behind it.
 */
function teamScoringFor(s: {
  format: string;
  /** The round's type: a four-ball's recommended allowance depends on it. */
  type: string;
  handicapAllowance: number;
  allowanceWeights: number[];
  countBest: number;
  scoreInput: string;
  scoringBasis: string;
}, bestBallSheet: BestBallSheetPriced | null): RoundScoringInfo | null {
  const set = teamAllowanceSet(s);
  if (!set) return null;
  const f = findFormat(s.format);
  const declared = f.weightsBySideSize?.[f.sideSize] ?? null;
  return {
    // Whose card this round is written on. Derived from the format's `ball`
    // rather than stored, so a shared-ball round can never be offered
    // per-player entry — there was no individual ball to record.
    entryChoices: teamEntryChoices(s.format, s.scoringBasis),
    entryMode: resolveTeamEntry(s.format, s.scoreInput, s.scoringBasis) ?? "side-only",
    sideOnlyCost: sideOnlyCost(s.format, s.scoringBasis),
    // Why there is no choice, where there is none — a net four-ball has no
    // choice for a different reason than a foursomes does.
    fixedReason: teamEntryFixedReason(s.format, s.scoringBasis),
    name: f.name,
    allowance: effectiveAllowance(s.format, s.handicapAllowance, s.type),
    recommendedAllowance: recommendedAllowance(s.format, s.type),
    allowanceOverridden: set.allowanceOverridden,
    allowanceIsConvention: !!f.allowanceIsConvention,
    bestBall: bestBallAllowanceSaid(s, bestBallSheet),
    recommendedShares: declared,
    shares: roundSplitShares(s),
    sharesOverridden: set.sharesOverridden,
    countBest: f.engine === "team-aggregate" ? effectiveCountBest(s.format, s.countBest) : null,
    countBestOverridden: s.countBest > 0,
    maxSide: sideSizeRange(s.format).max,
  };
}

/** How the flights were made, after their number: "3, by handicap". */
const FLIGHTS_BY: Readonly<Record<string, string>> = { balanced: "by handicap", handicap: "by handicap", divisions: "by handicap", seeding: "by seeding", random: "by lot", manual: "by hand" };

export const metadata = screenMetadata("/stages");

export default async function StagesPage({ searchParams }: { searchParams: Promise<{ dated?: string; first?: string; view?: string; round?: string; open?: string }> }) {
  const session = await requireScreen("stages");
  // CardTrustNote is shared with the player's card (no preview there), so its fix link is made here, the preview kept (WA-36).
  const eventRoom = await keepingPreview("/event");
  const fixHref = (courseId: string) => `${eventRoom}${eventRoom.includes("?") ? "&" : "?"}course=${courseId}`;
  const state = await loadEventState(session.eventId);
  if (!state) redirect("/");
  // "N rounds dated" — said in the notice the form sat in, which dating would otherwise remove
  // (`SeasonDates`). Words by the UI/UX designer and the golf professional, 2026-10-21.
  const sp = await searchParams;
  const datedCount = Number(sp?.dated);
  const datedFirst = cleanIsoDate(sp?.first ?? "");
  const dated =
    Number.isInteger(datedCount) && datedCount > 0 && datedFirst
      ? datedSaid(datedCount, formatDay(datedFirst, (await formattingForEvent(session.eventId)).locale))
      : "";
  // The machine's lock on the rounds (PR 5b) — the one every round setting here asks (`refuseIfLocked(…, "rounds")`).
  const rounds = await screenLocksFor(session.eventId, ["rounds"]);
  const locked = rounds.locks.length > 0;
  // For "date the season": playing rounds, and how many of them have no day.
  const playingRounds = playingStages(state.stages);
  const playingCount = playingRounds.length;
  const seasonUndated = playingRounds.filter((s) => !cleanIsoDate(s.playedOn)).length;
  // ONE COMPETITION OR A SEASON (B152-c): what the form asks from, and whether Rounds shows the saved answer (a tournament
  // of several rounds whose result changes with it: `standingsOverMatters`).
  const standingsAsk = {
    rounds: playingRounds.map(({ type, format, scoringBasis }) => ({ type, format, scoringBasis })),
    saved: state.event.standingsOver,
    seasonOnly: keepsASeason(state.event),
    lastDay: cleanIsoDate([...playingRounds].reverse().find((s) => cleanIsoDate(s.playedOn))?.playedOn ?? ""),
  };
  const standingsShown = standingsOverMatters(playingRounds);
  /**
   * Whether the event's Scoring can rank what these rounds produce.
   *
   * Playing rounds only. Every stage type is one now — the "Qualification
   * Stage", a cut rather than a round, was removed on 2026-09-11 — but the
   * filter stays: a type that is not played must never be scored against, and
   * that rule should outlive any one type.
   */
  const scoring = scoringMismatch(
    state.event.format,
    state.stages
      .filter((s) => isPlayingRound(s.type))
      .map((s) => ({ type: s.type, headToHead: isHeadToHead(s.type) })),
  );
  // Where this screen sits in setting the tournament up. Null for a match.
  const flow = await setupRailFor(session.eventId);
  /**
   * HAS IT BEEN LAUNCHED — the state machine's step (J16, PR 3), never the
   * stored status read against `PRE_LAUNCH_STATUSES` here. The timeline's
   * "launched", the missing-cards note and the "so far" in the subtitle all
   * ask this one answer.
   */
  const told = await tournamentStatusFor(session.eventId, state.today);
  const settingUp = told?.status.step === "setting-up";

  // Every set on the event's courses, and the rounds publishing waits on for theirs (RD-39): which rounds ask their own tees.
  const eventSets = await teesForEvent(session.eventId);
  const teesOwed = told?.facts.teesOwed ?? null;
  // The rounds owed their course (`courseOwedFact`): each says so under its Course, before and after publishing.
  const courseOwed = told?.facts.courseOwed ?? null;

  // League sign-up, resolved per round for the counts on each card. Declared
  // before the map that reads them — they used to sit below it, so every
  // render of this page threw "Cannot access 'attendanceMode' before
  // initialization". Because saving a score revalidates the whole layout,
  // that turned every score entry into a 500 and nothing could be entered.
  const attendanceMode = settingsOf(state.event).attendanceMode;
  const attendanceRows = tracksPerRound(attendanceMode as AttendanceMode)
    ? await prisma.roundAttendance.findMany({ where: { eventId: session.eventId } })
    : [];

  /**
   * A resolved view per Single Match Stage.
   *
   * Only those stages — every other kind has no entry, so the picker is
   * rendered by the presence of a view rather than by a second type check
   * that could drift from this one.
   */
  const singleMatches: Record<string, SingleMatchView> = {};
  for (const s of state.stages.filter((x) => x.type === "Single Match Stage")) {
    const view = await singleMatchFor(session.eventId, s.id);
    if (view) singleMatches[s.id] = view;
  }

  /**
   * The third-place view per Bracket Stage.
   *
   * Resolved from the winners bracket as it stands, so a corrected semi-final
   * changes who would play it — the same late reading the Single Match Stage
   * uses, and for the same reason.
   */
  const thirdPlaces: Record<string, ThirdPlaceView> = {};
  /**
   * WHICH ROUNDS' DRAW (AND PLAY-OFF FOR THIRD) HAVE MOVED TO TEE TIMES & DRAW (R9c), asked of the one door
   * (`roundDrawHref`), whichever of the two Rounds screens is drawn: Tee times can be shown while the new Rounds is
   * not, and the old column must not draw a second copy. A moved round gets no play-off view and no DrawRound here.
   */
  const shown = await screensShownFor(session);
  const drawMoved: Record<string, boolean> = {};
  for (const s of state.stages) drawMoved[s.id] = !!told && roundDrawHref(s, told.status.family, session.viewRole, shown) !== "/stages";
  for (const s of state.stages.filter((x) => isKnockoutRound(x.type) && !drawMoved[x.id])) {
    // `thirdPlaceViewFor` is the one reader (Tee times & draw hands the same control the same answer).
    thirdPlaces[s.id] = await thirdPlaceViewFor(session.eventId, s, state.brackets);
  }

  /**
   * What each player plays off, per round.
   *
   * Only for rounds the field actually plays — a handicap is something a card
   * is priced with, and a cut or a bracket seeding round has no card. Resolved
   * on the server through the same reader the board uses, so the number an
   * organizer is shown is the number their scores are being worked out from.
   */
  const roundHandicaps: Record<string, RoundHandicapView[]> = {};
  const bestBallSheets: Record<string, BestBallSheetPriced | null> = {};
  for (const s of playingStages(state.stages)) {
    roundHandicaps[s.id] = await roundHandicapsFor(session.eventId, s.id);
    // A Best Ball round's card says each side's figure as its rows carry it; any other round asks nothing.
    bestBallSheets[s.id] = await bestBallSheetFacts(session.eventId, s);
  }

  /**
   * PLAYERS WITH NO HANDICAP INDEX IN A ROUND SCORED NET (lane N): the band at the top. Who is on it is
   * `playersNeedingFigure` (the one rule); each row's figures are the round's own handicap list above, so
   * the "plays off" line is priced as the board prices it. Only for somebody who may give strokes — the
   * actions behind Give ask the same (organizer or assistant organizer).
   */
  const mayGiveStrokes = session.viewRole === "admin" || session.viewRole === "assistant";
  const strokesBand: BandRound[] = mayGiveStrokes
    ? (await playersNeedingFigure(session.eventId)).flatMap((r) => {
        const s = state.stages.find((x) => x.id === r.stageId);
        if (!s) return [];
        const rows = new Map((roundHandicaps[r.stageId] ?? []).map((v) => [v.playerId, v]));
        return [
          {
            stageId: r.stageId,
            label: r.label,
            pricing: roundListPricing({ format: s.format, type: s.type, scoringBasis: s.scoringBasis, handicapAllowance: s.handicapAllowance }, state.event),
            sideGame: r.sideGame,
            // Before the round's first card, Give; after it (frozen at the scratch figure, or a late
            // entrant the next card will freeze), the staff correction with a reason.
            players: [...r.players.map((p) => ({ p, scratch: false })), ...r.scratch.map((p) => ({ p, scratch: true }))].map(({ p, scratch }) => {
              const v = rows.get(p.id);
              const mode: "give" | "correct" = !scratch && (v?.editable ?? true) ? "give" : "correct";
              return { id: p.id, name: p.name, mode, member: v?.member ?? 0, memberExact: v?.exact ?? v?.member ?? 0, parStrokes: v?.parStrokes ?? 0, allowance: v?.allowance ?? null };
            }),
          },
        ];
      })
    : [];

  /**
   * A TIE AT A ROUND ROBIN'S CUT LINE, FOR THE ROUND IT DECIDES THE FIELD OF
   * (J31): `roundRobinCutOf`, the answer the round is drawn with, so the tie
   * card and the draw cannot disagree. Once the tournament is live — a round
   * is drawn from results, and before launch there are none.
   */
  const cutTieOf = new Map<string, { feederId: string; ties: CutTieOnCard[] }>();
  if (!settingUp) {
    for (const s of playingStages(state.stages)) {
      if (!s.cutEnabled) continue;
      const made = await roundRobinCutOf(session.eventId, s.id);
      if (!made) continue;
      const name = (id: string) => made.names.get(id) ?? "A player";
      const ties = [
        ...made.outcome.undecided.map((t) => ({ t, chosen: [] as string[] })),
        ...made.outcome.decided.map((t) => ({ t, chosen: t.through })),
      ].map(({ t, chosen }) => ({ tied: t.playerIds, names: t.playerIds.map(name), places: t.places, by: t.by, chosen }));
      if (ties.length > 0) cutTieOf.set(s.id, { feederId: made.feeder.id, ties });
    }
  }

  // The rounds a cut has been made out of (`cutsMadeAfter`, the one answer) — the rounds rule refuses re-pricing them.
  const cutsMade = cutsMadeAfter(state.stages);
  const stages = state.stages.map((s) => ({
    id: s.id,
    position: s.position,
    type: s.type,
    description: s.description,
    format: s.format,
    holes: s.holes,
    playedOn: s.playedOn,
    deadline: s.deadline,
    scoringBasis: s.scoringBasis,
    // How scores are RECORDED, as opposed to how they are scored. "" means
    // the round takes whatever its format declares.
    scoreInput: s.scoreInput,
    // How players keep the round's matches — read through `matchKeptBy`.
    matchKeptBy: s.matchKeptBy,
    // Who enters the round's scores and the end-of-round check — read through `roundScoring`.
    scoreKeeping: s.scoreKeeping,
    endCheck: s.endCheck,
    // Whether one scorer per group has groups to keep yet: they come from THIS round's published tee sheet.
    groupsPublished: groupsArePublished(s),
    // Whether the organizer has declared the round over. A boolean across the
    // wire because the screen only asks whether, not when — the timestamp is
    // kept for the record and read where that matters.
    closed: s.closedAt !== null,
    carryEnabled: s.carryForwardEnabled,
    carryPct: s.carryForwardPct,
    carryAsked: s.carryForwardAsked,
    cutEnabled: s.cutEnabled,
    cutMode: s.cutMode,
    cutCount: s.cutCount,
    cutPercent: s.cutPercent,
    cutScope: s.cutScope,
    cutTies: s.cutTies,
    cutTie: cutTieOf.get(s.id) ?? null,
    deadlineOverride: s.deadlineOverride,
    optDeadline: s.optDeadline,
    // What a team round costs its sides in strokes. Computed here, on the
    // round, because these are settings *of the round* — they used to sit on
    // the Teams screen behind a second round selector, so a format was chosen
    // in one place and priced in another.
    teamScoring: teamScoringFor(s, bestBallSheets[s.id] ?? null),
    // And what an INDIVIDUAL net round plays at, with the control to change it.
    allowance: individualAllowanceFor(s),
    handicaps: roundHandicaps[s.id] ?? [],
    attendance: !tracksPerRound(attendanceMode as AttendanceMode)
      ? null
      : (() => {
            const resolved = resolveAttendance(
              attendanceMode,
              state.confirmed.map((p) => p.id),
              attendanceRows
                .filter((r) => r.stageId === s.id)
                .map((r) => ({ playerId: r.playerId, status: r.status, decidedBy: r.decidedBy })),
            );
            return {
              in: resolved.in,
              out: resolved.out,
              inByDefault: resolved.inByDefault,
              playersAnswer: playersAnswer(attendanceMode as AttendanceMode),
            };
          })(),
    matchCount: state.matches.filter((m) => m.stageId === s.id).length,
    leagueWeek: needsTeams(s.format) && isLeaguePointsSystem(state.event.leaguePoints),
    courseId: s.courseId,
    nine: s.nine,
    tees: roundTeesView({
      round: s,
      event: { courseId: state.event.courseId, teeId: chosenEventTee(state.event) },
      sets: eventSets,
      owed: teesOwed?.on === "round" && teesOwed.rounds.some((r) => r.id === s.id),
    }),
    courseOwed: (() => {
      const owes = courseOwed?.rounds.find((r) => r.id === s.id);
      return owes ? courseOwedLine(owes.label) : null;
    })(),
    // What the rounds rule says of this round (J12, PR 7b) — the machine's own facts, so the
    // controls and the actions behind them answer alike.
    doors: (() => {
      const one = told ? roundChangeFactsOf(told.facts, s.id, cutsMade) : null;
      return one ? roundDoors(one) : null;
    })(),
  }));

  // Venues this tournament may be played on — more than one turns on the
  // per-round course picker.
  /**
   * ROUNDS THE FORMAT CANNOT SCORE, said while they are being built (Ajay,
   * 2026-09-28). The same reader and the same sentence launch refuses with —
   * `roundsMissingCards` and `missingCardsNotice` — so this screen cannot
   * pass a round the Launch button then stops on.
   */
  // Before launch only: the sentence is about launching, and once a
  // tournament is live score entry's own prompt says the same thing where
  // the card is needed.
  const missingCardsNote = settingUp
    ? missingCardsNotice(await roundsMissingCards(session.eventId))
    : null;
  /**
   * A ROUND OWED ITS COURSE, said at the top before publishing only (23 Dec 2026), in the gate's sentence. Never beside the card
   * notice: where a card is also missing that notice shows, and the round's own line under its Course still says it.
   */
  const courseNote = settingUp && courseOwed && !missingCardsNote ? { title: COURSE_OWED_TITLE, words: courseRefusal(courseOwed) ?? "" } : null;
  /**
   * AND ONCE PUBLISHED, A ROUND STILL TO PLAY THAT CANNOT TAKE SCORES (24o-6, 27 Dec 2026). The card notice above is launch's refusal
   * and stops at publishing; a round added afterwards at a course whose card cannot score it said nothing here until its first score
   * was refused. The machine's own card fact (`missingCards`, read for this draw already), for as long as it is so. A round with no
   * course chosen, and matches at courses of their own, have their own words where they are put right.
   */
  const stillToPlay = (id: string) => state.stages.some((s) => s.id === id && s.closedAt === null) && !state.roundsWithResults.has(id);
  const cantScoreNote =
    told && !settingUp && told.status.step !== "completed"
      ? cantTakeScoresYet(told.facts.missingCards.filter((c) => !c.unchosen && !c.matches && stillToPlay(c.stageId)).map((c) => c.label))
      : null;
  const venueRows = await prisma.course.findMany({
    where: { ...playedOnBy(session.eventId) },
    // Provenance with the name: this is the screen that decides which card a
    // round is scored against, so it is the screen that should say whether
    // anybody has ever checked that card. See domain/card-trust.ts.
    // `strokeIndex` with the rest: since 2026-09-19 the directory importer
    // keeps a card whose index is missing rather than throwing the pars away,
    // so "this course has no stroke index" is a state a club can be in — and
    // it is the one that makes every net score wrong rather than doubtful.
    select: { id: true, name: true, source: true, verifiedAt: true, verifiedBy: true, strokeIndex: true, pars: true },
    orderBy: { name: "asc" },
  });
  // And the round's course picker says it again the moment one is chosen.
  // The day a card was checked, as the club writes a day — see `dayAtClubForEvent`.
  const dayAtClub = await dayAtClubForEvent(session.eventId);
  const venues = venueRows.map((v) => ({ ...v, cardNote: pickedCardNote(v, undefined, dayAtClub) }));
  // A card nobody has checked, or with a stroke index that cannot be right: said on either Rounds screen, a refusal on neither.
  const cardsToCheck = venues
    .map((venue) => ({ venue, title: `${venue.name}: check its card`, si: parseIndex(venue.strokeIndex) }))
    .filter(({ venue, si }) => cardTrustNote(venue, new Date(), undefined, si)?.warn);
  // A tie step on the toughest holes is warned about HERE, where it is chosen, not at the tie (Golf Pro, 9 Dec).
  const venueOf = new Map(venueRows.map((v) => [v.id, { ...v, city: "", yards: "" }]));
  const toughestUnknown = Object.fromEntries(
    state.stages.map((s) => [s.id, toughestHolesUnknownIn(s, state.event, s.courseId ? venueOf.get(s.courseId) ?? null : null)]),
  );
  /**
   * Net scoring on unrated tees, asked of EVERY round: this asked the first Round
   * Robin round and fell back to "gross", so a net MEDAL — which has no Round
   * Robin at all — was never told its handicaps were approximate, and neither was
   * a mixed tournament whose round robin happened to be gross. One line in
   * `SetupNotices` now; it was a card of its own inside the round list.
   */
  const handicapWarning = await unratedWarning(session.eventId, state.stages);
  // Rounds frozen off a typed tee par that is not the card's: said, never re-scored (GP-1a).
  const parNotice = await frozenParNotice(session.eventId);

  // Matches per player in a round robin = (largest flight size − 1).
  const flightSizes = state.groups.map(
    (g) => state.confirmed.filter((p) => p.groupId === g.id).length,
  );
  const rrMatchesPerPlayer = Math.max(0, (flightSizes.length ? Math.max(...flightSizes) : 0) - 1);

  /**
   * Built once, placed once.
   *
   * The entitlement behind it is a query, so writing the element into both
   * branches below would run that query twice to render it in one place.
   */
  /**
   * ONLY WHERE THE CLUB HAS IT (2026-10-16). Drafting is off on every plan, so
   * every club saw a "Coming soon" panel in the middle of setting up its rounds —
   * walked as a new organizer, clutter at the moment of most confusion, offering
   * nothing to do. Ajay asked for this screen to be simple. Other locked features
   * still show themselves; this one has no plan to point to yet.
   */
  const describeTournament =
    locked || !(await entitlementForEvent(session.eventId, "aiAssist")).allowed ? null : <DescribeTournament available />;

  // ── STEP 2, "COURSE DAY" (behind `?view=timeline`; Ajay, 2 Nov: "Yes, go") ──
  // Worked out only when the switch is on, so today's screen reads nothing new.
  const timeline = sp.view === "timeline";
  const step2 = timeline ? await courseDayFor(session.eventId, state, venueRows) : null;
  /**
   * WHERE THE TOURNAMENT IS, ON THE TIMELINE — the chip, the "Needs you" strip and each round's
   * chip — is the state machine's answer drawn (`courseDayOf`; PR 5c, J16; owner ruling 3 Nov:
   * no switch goes on until the screen reads the machine). The same `tournamentStatusFor` the
   * context bar and the dashboard ask in this request, so the three cannot disagree.
   */
  const courseDay = timeline && told ? courseDayOf(told.status) : null;
  // The chip says the status card's word (`cardTagOf`): the event's one phase, request-cached with the layout's own ask, so "Live" is only a day of play.
  const timelineNext = courseDay ? ((n) => (n ? viewOf(n) : null))(await eventNextFor(session.eventId, state.today)) : null;

  /**
   * ROUNDS & FORMATS IN THE NEW LOOK (RD-08), drawn only while its key is shown (`screensShownFor`; "building", so only a
   * `?stepper=1&build=1` preview off production). Everything it draws that is a machine answer is read here, once, and
   * handed down: each round's terms (`termsFor`), what is next (`eventNextFor`), the day a round owes (`roundOwesDay`), the proposed
   * day, the inherited tee, and where a draw goes when Tee times & draw is shown (`relocate`). The screen computes none.
   */
  const newScreen = shown.has("rounds") && told !== null;
  /**
   * THE CUP'S SETTINGS, ON ROUNDS (R4d; phase 1 Q5): a team cup's two teams are `cupBoard`'s (the one answer to "which two
   * flights"), its points to win and holder the event's own. Staff only, as `setCupSettings` is; null for every other event.
   */
  const mayRunCup = session.viewRole === "admin" || session.viewRole === "assistant";
  let cup: CupSettingsView | null = null;
  if (newScreen && told && cupSettingsPlace(told.status.family, true) === "rounds" && mayRunCup) {
    const board = await cupBoard(session.eventId);
    if (board.ok) {
      const settings = await prisma.event.findUnique({ where: { id: session.eventId }, select: { cupPointsToWin: true, cupHolderGroupId: true } });
      cup = {
        teams: [
          { id: board.board.teams[0].id, name: board.board.teams[0].name },
          { id: board.board.teams[1].id, name: board.board.teams[1].name },
        ],
        pointsToWin: settings?.cupPointsToWin ?? 0,
        holder: settings?.cupHolderGroupId ?? "",
      };
    }
  }
  const cardExtras: RoundsCardExtras | null = newScreen && told
    ? await (async () => {
        const status = told.status;
        const isAdmin = session.viewRole === "admin";
        const weekly = status.family === "league";
        const playingNow = playingStages(state.stages);
        const proposed = proposedRoundDays(state.event.startOn, state.event.endOn, playingNow.length, weekly);
        // Said after the day itself, inside the same sentence.
        const dayWords = proposedDayWords(weekly).replace(/^./, (c) => c.toLowerCase());
        const defaultDays: Record<string, string> = {};
        const daysOwed = new Set<string>();
        const inheritedTees: Record<string, string> = {};
        const drawHref: Record<string, string> = {};
        playingNow.forEach((s, i) => {
          const day = cleanIsoDate(s.playedOn ?? "");
          defaultDays[s.id] = proposed[i] ?? "";
          if (!day && roundOwesDay(status, s)) daysOwed.add(s.id);
          const before = playingNow.slice(0, i).map((r) => ({ id: r.id, courseId: r.courseId ?? state.event.courseId ?? null }));
          const from = inheritedRoundTee(before, s.courseId ?? state.event.courseId ?? null);
          if (from) inheritedTees[s.id] = roundLabel(state.stages, from.id);
        });
        for (const s of state.stages) drawHref[s.id] = roundDrawHref(s, status.family, session.viewRole, shown);

        // Each round as the card reads it: its terms from the one reader (`termsFor`), what does not fit, and its cards.
        const chain = chainIssues(
          stages.map((s) => ({ id: s.id, position: s.position, type: s.type, format: s.format, scoringBasis: s.scoringBasis, carryForwardEnabled: s.carryEnabled, cutEnabled: s.cutEnabled })),
        );
        // Which rounds the total is of, only where a total is the result, as `totalNotices` is below.
        const totals = new Map(cardsMakeTheResult(state) ? roundNotices(state.stages, state.overallRounds) : []);
        const cardsIn = await Promise.all(state.stages.map((s) => enteredCardCount(session.eventId, s.id)));
        const cards: CardRound[] = state.stages.map((s, i) => {
          const view = stages[i];
          const notice = totals.get(s.id);
          return {
            id: s.id,
            label: held(roundOrWeekLabel(state.stages, s.id, weekly) || s.type),
            type: s.type,
            format: s.format,
            holes: holesPlayed(s.holes),
            nine: s.nine,
            scoringBasis: s.scoringBasis,
            playedOn: cleanIsoDate(s.playedOn ?? ""),
            deadline: s.deadline,
            closed: view.closed,
            hasResult: state.roundsWithResults.has(s.id),
            cards: cardsIn[i],
            ...termsFor(state, s, bestBallSheets[s.id] ?? null),
            // A round of singles matches says its allowance in the terms' own sentence, whatever format it is stored on.
            allowance: isSinglesMatchRound(s) ? null : view.allowance,
            team: view.teamScoring,
            doors: view.doors,
            course: venues.length > 1 ? (venues.find((v) => v.id === s.courseId)?.name ?? state.event.course?.trim() ?? "") : "",
            warnings: [...(notice ? [notice] : []), ...issuesForRound(chain, s.position).map((w) => w.message)],
            dayOwed: daysOwed.has(s.id),
          };
        });

        const next = await eventNextFor(session.eventId, state.today);
        const settings = settingsOf(state.event);
        // WHEN EACH TIE IS PLAYED BY: the rounds of the draw, once there is one or somebody has dated it.
        const knockout = state.stages.find((s) => isKnockoutRound(s.type));
        const dates = parsePlayBy(knockout?.knockoutPlayBy);
        const drawn = Object.keys(dates).length > 0 || isStraightKnockout(state.stages) || qualifyingPlayed(state.stages, state.roundsWithResults);
        const ties = knockout && drawn ? playByFormRounds(bracketDraws(state.brackets), state.brackets.winners).map((r) => ({ label: r.label, iso: dates[r.fromFinal] ?? "" })) : [];
        const drawRoom = knockout ? drawHref[knockout.id] : "/stages";

        const library = shown.has("courses") ? "/courses" : "/event#courses";
        // A way to a room that turns this person away (an assistant, Event details and Courses) is no way: the words stand without it.
        const mayGo = (href: string) => doorsShutTo([href], session.viewRole).length === 0;
        const says: { key: string; title?: string; words: string; href?: string; go?: string }[] = [
          ...(scoring ? [{ key: "scoring", words: `The Scoring setting does not match these rounds. ${scoring.message}`, href: "/event", go: "Go to Event details" }] : []),
          ...(missingCardsNote ? [{ key: "cards", words: missingCardsNote.words, ...(missingCardsNote.library ? { href: library, go: "Go to Courses" } : {}) }] : []),
          ...(courseNote ? [{ key: "course", title: courseNote.title, words: courseNote.words }] : []),
          ...(cantScoreNote ? [{ key: "cant-score", words: cantScoreNote, href: library, go: "Go to Courses" }] : []),
          ...(handicapWarning && !missingCardsNote ? [{ key: "handicaps", words: `${handicapWarning} Add tees with a rating and slope under the course.`, href: library, go: "Go to Courses" }] : []),
          ...(parNotice ? [{ key: "frozen-par", words: parNotice }] : []),
        ];
        return {
          band: roundsBand(next, eventBand(next, "setup-rounds", false), cards),
          dock: roundsDock(next, { isAdmin, shut: next ? shutTo({ steps: [], job: next.job }, session.viewRole) : [], finalSays: FINAL_SAYS, drawHref }),
          cards,
          weekly,
          unit: roundWordFor(state.stages, weekly),
          asked: rowAskedFor(sp.open) ?? (typeof sp.round === "string" && state.stages.some((s) => s.id === sp.round) ? `round-${sp.round}` : null),
          // The round "Close Round 1" names: the one its line opens on, whichever is being played (`closingRound`: only a round of this event).
          closing: closingRound(sp, state.stages, next?.job.key === "close" ? (next.job.roundId ?? null) : null),
          locked,
          lock: { locks: rounds.locks, correction: rounds.correction, isAdmin },
          cardSettings: { scoreApproval: settings.scoreApproval, attestBy: settings.attestBy, signs: signsCards(state.event.shape) },
          defaultDays,
          dayWords,
          inheritedTees,
          eventScoring: { scoreEntryBy: settings.scoreEntryBy },
          // The event's own answer, from the row `loadEventState` already holds (no second query); the tile reads it through `eventScoring`.
          eventKeeping: { scoreKeeping: state.event.scoreKeeping, shape: state.event.shape },
          teeTimesHere: !shown.has("teeTimes"),
          scoreEntryHere: !shown.has("scoreEntry"),
          drawHref,
          cup,
          drawMadeOn: drawMadeOn(state),
          drawDivided: !!state.flights,
          playBy: knockout ? { rounds: ties.length > 0 ? ties : null, href: drawRoom === "/stages" ? "/bracket" : drawRoom } : null,
          // A cup's two teams ARE its groups, and they are not flights.
          flights: state.groups.length > 1 && cupSettingsPlace(status.family, true) !== "rounds" ? { count: state.groups.length, by: FLIGHTS_BY[state.event.formationRule] ?? "" } : null,
          result: standingsShown ? { seasonOnly: standingsAsk.seasonOnly, someClosed: state.stages.some((s) => s.closedAt !== null) } : null,
          undated: seasonUndated > 0 && playingCount >= 2 && !dated ? seasonUndated : 0,
          dated,
          notes: (
            <>
              {says.map((n) => (
                <div key={n.key} className="cr-extra" data-rounds-note={n.key}>
                  {n.title && (
                    <p>
                      <strong>{n.title}</strong>
                    </p>
                  )}
                  <p>{n.words}</p>
                  {n.href && mayGo(n.href) && (
                    <Link className="r-press" href={n.href}>
                      {n.go}
                    </Link>
                  )}
                </div>
              ))}
              {cardsToCheck.map(({ venue, title, si }) => {
                const fix = relocate({ href: fixHref(venue.id), role: session.viewRole }, shown);
                return (
                  <div key={venue.id} className="cr-extra" data-rounds-note="check-card">
                    <p>{title}</p>
                    <CardTrustNote card={venue} fix={mayGo(fix) ? fix : undefined} strokeIndex={si} formatDate={dayAtClub} />
                  </div>
                );
              })}
            </>
          ),
          suits: state.confirmed.length > 0 ? `${state.confirmed.length} entered: ${formatsThatSuit(state.confirmed.length)}.` : "",
          describe: describeTournament,
        };
      })()
    : null;

  // A ROUND SCORED WITH NO COURSE, above the rounds on either screen. The same gate as the venue pickers: staff, and a club to ask.
  const playedCourse =
    (session.viewRole === "admin" || session.viewRole === "assistant") && state.event.organizationId ? (
      <ChoosePlayedCourse key={`played-${session.eventId}`} rounds={await coursesToChoose(session.eventId, state.event.organizationId, await roundsToPutRight(state))} />
    ) : null;

  // What either Rounds screen is handed, written once.
  const roundsEl = (
      <StagesClient
        stages={stages}
        // The redesign's preview, off unless asked for (2026-10-30; go/no-go Tue 17 Nov).
        timeline={timeline}
        // Closing a round and its scoring window are drawn here until Score entry is shown, then THERE (R12).
        onTheDayHere={!shown.has("scoreEntry")}
        // Step 2's golf facts, from what is stored, and where the tournament is, from the
        // state machine (timeline only).
        roundFacts={step2?.facts ?? null}
        courseDay={courseDay}
        // "In play" on the list's chip is a day of play, as the machine says it: a round nobody closed stops saying it the next day.
        playChips={told ? Object.fromEntries(told.status.rounds.map((r) => [r.id, roundPlayStep(r, told.status).chip])) : null}
        strokesBand={strokesBand}
        // A link straight to one round opens it (checked against this tournament's rounds there).
        linkedRound={typeof sp.round === "string" ? sp.round : null}
        // Today AT THE CLUB, from the server, so the browser's render asks the
        // same day — and it is the day the deadline is a deadline in.
        today={state.today}
        // The lock the banner above states; the actions behind most controls
        // refuse it by throwing, so the controls have to know it too.
        locked={locked}
        // Whether play has begun at all: the controls about PLAY wait for it.
        launched={!settingUp}
        // The knockout's arrangement, chosen on the round that is the knockout —
        // the same reading of the stored mode the Bracket screen makes.
        arrangement={(() => {
          const mode = isBracketMode(state.event.bracketMode) ? state.event.bracketMode : "split";
          return { mode, secondLabel: drawBrackets([], mode).secondLabel, canChange: session.viewRole === "admin" };
        })()}
        // Staff, as `setStageCourse` is since Ajay's decision of 2026-09-27.
        canSetVenue={session.viewRole === "admin" || session.viewRole === "assistant"}
        singleMatches={singleMatches}
        thirdPlaces={thirdPlaces}
        drawMoved={drawMoved}
        venues={venues}
        // The tournament's own course, for the rounds that name none. Never
        // shown on a one-venue tournament; the moment a club plays a round
        // somewhere else, "Round 1" and "Round 3" have to say WHICH, and a
        // round with no `courseId` is on this one.
        homeVenue={state.event.course?.trim() || ""}
        toughestUnknown={toughestUnknown}
        // Which rounds the total is of, where a total is the result: none where match points or a team cup decide.
        totalNotices={cardsMakeTheResult(state) ? Object.fromEntries(roundNotices(state.stages, state.overallRounds)) : {}}
        activeStageId={state.activeStage?.id ?? null}
        roundsWithResults={[...state.roundsWithResults]}
        chainsRounds={
          effectiveCapabilities(shapeOf(state.event.shape), {
            roundCount: state.stages.length,
            // "Does this tournament have a knockout", which is the question
            // `hasKnockoutStage` answers for every other reader. Spelling the
            // type out here was the fifth copy `knockout-readers.test.ts`
            // exists to catch, and it caught it.
            hasBracketStage: hasKnockoutStage(state.stages),
          }).chainsRounds
        }
        matchTiebreakers={parseMatchTiebreakers(state.event.matchTiebreakers)}
        rrMatchesPerPlayer={rrMatchesPerPlayer}
        scoring={{
          winPts: state.scoring.winPts,
          tiePts: state.scoring.tiePts,
          lossPts: state.scoring.lossPts,
          holeRatioPts: state.scoring.holeRatioPts,
          bonusPts: state.scoring.bonusPts,
          maxPerMatch: state.scoring.maxPerMatch,
        }}
        tiebreakers={state.scoring.tiebreakers}
        qual={{
          mode: state.event.qualifyMode,
          perFlight: state.event.qualifyPerGroup,
          overall: state.event.qualifyOverall,
        }}
        flightCount={state.groups.length}
        confirmedCount={state.confirmed.length}
        standingsOver={standingsAsk}
      />
  );
  // A JSX element's `props` is `any`; typing it ONCE here makes tsc check both screens' props against StagesClient's.
  const roundsProps: ComponentProps<typeof StagesClient> = roundsEl.props;

  /**
   * ROUNDS & FORMATS IN THE NEW LOOK (RD-08): one card, and nothing of the old screen round it. No second title, no notices card, no
   * lock banner and no set-up footer: the card's lines say what is owed, its lock note says what is fixed, its dock says what is next.
   */
  if (cardExtras) {
    return (
      <>
        {playedCourse}
        <RemovedSaid>
          <RoundsCard key={session.eventId} {...roundsProps} {...cardExtras} />
        </RemovedSaid>
      </>
    );
  }

  // The words above the rounds, the same on either screen.
  const subtitle =
    state.confirmed.length > 0 ? (
      <p className="text-muted" style={{ margin: "6px 0 0", fontSize: 14 }}>
        <Link href="/registration" style={{ color: "var(--color-accent-200)" }}>{state.confirmed.length} entered</Link>
        {state.stages.length === 0
          ? ` — ${formatsThatSuit(state.confirmed.length)}.`
          : settingUp
            ? " so far."
            : "."}
      </p>
    ) : state.stages.length === 0 ? (
      <p className="text-muted" style={{ margin: "6px 0 0", fontSize: 14 }}>
        Waiting to see how many sign up?{" "}
        <Link href="/registration" style={{ color: "var(--color-accent-200)" }}>Take entries first</Link> — the entry form says &ldquo;Format to be confirmed&rdquo; until you choose.
      </p>
    ) : null;

  return (
    <>
      {step2 ? (
        <TimelineHero
          club={step2.club}
          event={state.event.name}
          title={<h1 className="page-title">Rounds &amp; formats</h1>}
          line={
            <>
              {/* The step, as the context bar and the dashboard say it (`stepOf`), above the rounds. */}
              {courseDay && <TimelineStep step={courseDay.step} next={timelineNext} />}
              <p className="rt-hero-line">Each round sets its course, its format and how scores count; what one settles carries into the next.</p>
              {subtitle}
            </>
          }
          facts={step2.headline}
          photo={{
            src: "/console/course-mist.w1200.webp",
            srcSet: "/console/course-mist.w640.webp 640w, /console/course-mist.w1200.webp 1200w",
            alt: "A golf course in morning mist (illustrative)",
          }}
        />
      ) : (
      /* The title alone (2026-10-16, "redundancies"): "Set up" is the strip above
          and the sidebar's heading, and the subtitle described the list below it. */
      <div style={{ marginBottom: 20 }}>
        <h1 className="page-title">Rounds &amp; formats</h1>
        {/* A SOCIETY OFTEN CHOOSES THE FORMAT ONCE IT KNOWS THE NUMBERS (Ajay,
            2026-10-16: "sometimes it's hard to set up a round or format unless they
            know how many signed up"). So the way round is offered before a round
            exists, and the number is in front of them once people have entered. The
            entry form already says "Format to be confirmed" with no round. */}
        {subtitle}
      </div>
      )}
        <ScopeLockBanner
          locks={rounds.locks}
          correction={rounds.correction}
          isAdmin={session.viewRole === "admin"}
          // Locked by launch, the rounds rule still leaves a round's format, allowance, tees, day and
          // delete open until it has scores (J12, PR 7b) — said first, so the lock's line is not read as all.
          open={rounds.locks.some((l) => l.by === "launch") ? ROUNDS_UNDER_WAY : null}
          heading={underWayHeading(told?.status.play)}
        />
      {playedCourse}
      {/* A way IN to the builder rather than an alternative to it — whatever
          it proposes lands as ordinary rounds on the cards below, editable
          like any other. That is why it sits above them.

          BUT ONLY WHILE THERE IS NOTHING TO BE ABOVE. A way in belongs where
          you start; once the tournament has rounds it is no longer an
          entrance, and leaving it first put a panel about drafting — locked
          entirely, on the free plan — between the page title and the rounds
          the page exists to show. On a phone that is most of a screen before
          Round 1. Below the list it is still offered and still does the same
          thing, which is the whole of the change: same component, same props,
          same behaviour, a different place on the page depending on whether
          the organizer has started. */}
      {/* THE SAME WARNING THE LEADERBOARD CARRIES, on the screen that creates
          the disagreement.

          The leaderboard is where the harm shows — an empty board over four
          returned cards — but by then the round has been played. Here the
          rounds are being chosen, so a sentence about how they will be scored
          is advice rather than a post-mortem. One rule, in
          `scoringMismatch`, so the two cannot come to say different things. */}
      {!locked && stages.length === 0 && describeTournament}
      {/* EVERYTHING LEFT TO SORT OUT, IN ONE CARD (2026-10-16) — `SetupNotices`.
          These were five cards stacked above the rounds, and on a ten-round
          league at 375px the first round began 950px down. Each is still
          named on the screen, one line each, its reason a tap away:

            the Scoring setting   the same warning the leaderboard carries, on
                                  the screen that creates the disagreement —
                                  one rule, in `scoringMismatch`
            a course card         the sentence launch refuses with
            no dates              a round without a day is off the players'
                                  availability calendar (two or more rounds)
            approximate handicaps net scoring on unrated tees
            an unchecked card     a wrong stroke index is invisible; nothing
                                  is refused */}
      <SetupNotices
        items={[
          ...(scoring
            ? [{
                key: "scoring",
                tone: "block" as const,
                // The rounds score and rank by their own formats; what the setting
                // still decides is a draw or cut made from the standings.
                title: "The Scoring setting does not match these rounds.",
                body: (
                  <>
                    {scoring.message}{" "}
                    <Link href="/event" style={{ color: "var(--color-accent-200)" }}>Event details</Link>
                  </>
                ),
              }]
            : []),
          // SAID ONCE (PR 5c): on the timeline the strip says it — the launch refusal in place, and
          // each round with no card on its own line — so this card would say it a second time.
          ...(missingCardsNote && !timeline
            ? [{
                key: "cards",
                tone: "block" as const,
                title: missingCardsNote.title,
                body: (
                  <>
                    {missingCardsNote.words}{" "}
                    {missingCardsNote.library && <Link href="/event" style={{ color: "var(--color-accent-200)" }}>Open the course library</Link>}
                  </>
                ),
              }]
            : []),
          // A round owed its course, put right on its own card below (23 Dec 2026). On the timeline the strip says the refusal.
          ...(courseNote && !timeline
            ? [{ key: "course", tone: "block" as const, title: courseNote.title, body: <>{courseNote.words}</> }]
            : []),
          // Once published: a round still to play whose course's card cannot score it (24o-6). Nothing else on this screen says it.
          ...(cantScoreNote
            ? [{
                key: "cant-score",
                tone: "note" as const,
                title: "A course card is missing",
                body: (
                  <>
                    {cantScoreNote}{" "}
                    <Link href="/event" style={{ color: "var(--color-accent-200)" }}>Open the course library</Link>
                  </>
                ),
              }]
            : []),
          // SAID ONCE (2 Nov): on the timeline each undated round is already a "Needs you" line
          // with what it costs the players ("Round 3 has no date — players cannot see when they
          // play"), so this notice would say it a second time. Today's screen keeps it.
          ...(seasonUndated > 0 && playingCount >= 2 && !dated && !timeline
            ? [{
                key: "dates",
                tone: "note" as const,
                title: `${seasonUndated} ${seasonUndated === 1 ? "round has" : "rounds have"} no date`,
                body: <SeasonDates undated={seasonUndated} suggestedStart={state.today} bare />,
              }]
            : []),
          // The same line, kept as the answer once the rounds are dated (same key, so it stays open).
          ...(dated
            ? [{
                key: "dates",
                tone: "note" as const,
                title: `${datedCount} ${datedCount === 1 ? "round" : "rounds"} dated`,
                body: (
                  <>
                    <p role="status" style={{ margin: 0 }}>{dated}</p>
                    <Link href="/stages" scroll={false} className="btn btn-secondary btn-sm" style={{ marginTop: 8, minHeight: 44, display: "inline-flex", alignItems: "center" }}>
                      OK
                    </Link>
                  </>
                ),
              }]
            : []),
          // One notice per cause: with no course card there is no rating either, and the
          // card notice already says what to do (2026-10-16, "redundancies").
          // And on the timeline while setting up, the strip carries the launch dialog's own warning
          // about unrated tees (`warnings`), so this is said there, not twice (PR 5c).
          ...(handicapWarning && !missingCardsNote && !(timeline && settingUp)
            ? [{
                key: "handicaps",
                tone: "note" as const,
                title: "Handicaps are approximate",
                body: (
                  <>
                    {handicapWarning} Add tees with a rating and slope under the course on{" "}
                    <Link href="/event" style={{ color: "var(--color-accent-200)" }}>Event details</Link>.
                  </>
                ),
              }]
            : []),
          ...(parNotice
            ? [{ key: "frozen-par", tone: "note" as const, title: "Strokes in earlier rounds", body: <>{parNotice}</> }]
            : []),
          ...cardsToCheck.map(({ venue, title, si }) => ({
            key: `card-${venue.id}`,
            tone: "note" as const,
            title,
            body: <CardTrustNote card={venue} fix={fixHref(venue.id)} strokeIndex={si} formatDate={dayAtClub} />,
          })),
        ]}
      />
      <RemovedSaid>
        <StagesClient {...roundsProps} />
      </RemovedSaid>
      {/* ONE COMPETITION OR A SEASON (B152-c): the saved answer, shown once it changes the result (`standingsOverMatters`),
          and changed here under the `rounds` scope (`setStandingsOver`). */}
      {standingsShown && (
        <StandingsOverCard
          saved={state.event.standingsOver}
          mixed={matchesAndCards(playingRounds)}
          seasonOnly={standingsAsk.seasonOnly}
          locked={locked}
          someRoundClosed={state.stages.some((s) => s.closedAt !== null)}
        />
      )}
      {/* The other half of the placement decision above: offered after the
          rounds once there are rounds, so it stays available without leading. */}
      {!locked && stages.length > 0 && describeTournament}
      {/* Quiet whenever the strip draws its lead: that is the screen's one filled button. */}
      <SetupFlowFooter flow={flow} href="/stages" quiet={!!courseDay?.lead} />
    </>
  );
}

/**
 * STEP 2, "COURSE DAY" (`?view=timeline`): each round's GOLF facts, read from what is STORED — the
 * round, its course card and tees, and its saved tee sheet (never the tee sheet's preview, which
 * reshuffles on every visit). One pass, for the timeline only; today's screen does not call it.
 *
 * What is MISSING is not worked out here any more: it was (`roundNeeds`, D7), and is now the state
 * machine's `rounds[i].needs`, drawn through `courseDayOf` (PR 5c, J16).
 */
async function courseDayFor(
  eventId: string,
  state: NonNullable<Awaited<ReturnType<typeof loadEventState>>>,
  venueRows: Array<{ id: string; name: string; pars: string }>,
): Promise<{ club: string; headline: string[]; facts: Record<string, RoundFacts> }> {
  // WHICH CARD A ROUND IS SCORED AGAINST is `roundCardLines`' question, the same reader launch
  // refuses with — never a second reading here (one rule, one place).
  const [owner, teeRows, { locale }, cardLines] = await Promise.all([
    prisma.event.findUnique({ where: { id: eventId }, select: { organization: { select: { name: true } } } }),
    prisma.tee.findMany({
      where: { course: playedOnBy(eventId) },
      select: { courseId: true, name: true, par: true, pars: true, ...TEE_CARD, courseRating: true, slopeRating: true },
      orderBy: [{ courseRating: "desc" }, { name: "asc" }],
    }),
    formattingForEvent(eventId),
    roundCardLines(eventId),
  ]);
  const venueById = new Map(venueRows.map((v) => [v.id, v]));
  const lineFor = new Map(cardLines.map((l) => [l.stageId, l]));
  const homeId = state.event.courseId ?? null;
  const entered = state.confirmed.length;
  const facts: Record<string, RoundFacts> = {};
  for (const s of state.stages) {
    const courseId = s.courseId ?? homeId;
    const venue = courseId ? venueById.get(courseId) : undefined;
    const line = lineFor.get(s.id);
    const courseName = line?.course || venue?.name || (s.courseId ? "" : state.event.course?.trim() || "");
    // The pars drawn on the strip come from the card the round is scored against: its venue's,
    // or the card typed onto the tournament when the round names no venue of its own.
    const parsStored = venue && parseIndex(venue.pars).length ? venue.pars : !s.courseId ? state.event.customPars : "";
    const pars = line?.itself === "missing" ? [] : parsPlayed(parseIndex(parsStored), holesPlayed(s.holes), s.nine);
    const seen = new Set<string>();
    const tees = teeRows
      .filter((t) => t.courseId === courseId && !seen.has(t.name) && Boolean(seen.add(t.name)))
      .map((t) => ({ name: t.name, par: cardParOf(t), rating: t.courseRating, slope: t.slopeRating }));
    facts[s.id] = {
      courseName,
      pars,
      tees,
      players: entered,
      ...sheetFacts(parseTeeSheet(s.teeSheet ?? "")),
    };
  }
  const playing = playingStages(state.stages);
  const days = playing.map((s) => cleanIsoDate(s.playedOn ?? "")).filter(Boolean).sort();
  const courses = [...new Set(playing.map((s) => facts[s.id]?.courseName).filter(Boolean))];
  const headline = [
    playing.length ? `${playing.length} ${playing.length === 1 ? "round" : "rounds"}` : "",
    // SAID ONCE (PR 5c): "N entered" is the subtitle's, a link to Entries, under the same title —
    // the facts line said it a second time on every tournament anybody had entered.
    days.length
      ? days[0] === days[days.length - 1]
        ? shortDate(days[0], locale)
        : `${shortDate(days[0], locale)} – ${shortDate(days[days.length - 1], locale)}`
      : "",
    courses.length === 1 ? courses[0] : courses.length > 1 ? `${courses.length} courses` : "",
  ].filter(Boolean);
  return { club: owner?.organization?.name ?? "", headline, facts };
}

/**
 * WHAT SUITS THE NUMBER ENTERED, in one line, for a society choosing its format
 * once it knows how many signed up (2026-10-16; the golf professional and the
 * tournament director on the review panel: "a single next line, not a format
 * catalogue"). The scramble's sides come from the draw the app will make
 * (`snakeDraw`, sides of 2 to 4 aiming at 4), so the line cannot promise sides it
 * would not draw.
 */
function formatsThatSuit(n: number): string {
  const parts = ["suits a Stableford"];
  if (n >= 4) {
    const pairs = Math.floor(n / 2);
    parts.push(`pairs better-ball (${pairs} pairs${n % 2 ? ", one player alone — or add one" : ""})`);
  }
  if (n >= 6) {
    const sides = snakeDraw(Array.from({ length: n }, (_, i) => ({ id: String(i), handicap: 0 })), 4, { min: 2, max: 4 })
      .map((side) => side.length)
      .sort((a, b) => b - a);
    parts.push(`a Texas scramble (sides of ${sides.join(", ")})`);
  }
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} or ${parts[parts.length - 1]}` : parts[0];
}
