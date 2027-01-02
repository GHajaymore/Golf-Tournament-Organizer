import { byAddress } from "@/lib/domain/my-entry";
import { screenMetadata } from "@/lib/screen-metadata";
import { requireScreen } from "@/lib/page-helpers";
import { roundHandicapsFor } from "@/lib/services/round-handicap";
import { paymentsRecorded } from "@/lib/services/money-in-the-confirm";
import { cardsHoldingScores, scoresShownByRound } from "@/lib/services/scores-shown";
import { completionLockFor, scopeLockFor, tournamentStatusFor } from "@/lib/services/tournament-status";
import { lockRefusalWords } from "@/lib/domain/tournament-status";
import { roundKicker, roundLabel, roundOrWeekLabel } from "@/lib/domain/round-label";
import { leagueOf } from "@/lib/domain/league-of";
import { playedOnBy, clubCourses } from "@/lib/services/courses";
import { pickedCardNote } from "@/lib/domain/picked-card";
import { casualCardGroups } from "@/lib/domain/casual-card-groups";
import { organizationIdsForPlayer } from "@/lib/services/organization";
import { distanceUnitFor } from "@/lib/services/round-card";
import { cardBrand } from "@/lib/services/organization";
import { eventNextFor } from "@/lib/services/event-next";
import { loadEventState, effectiveScoreStatus, settingsOf, type StartedMatch } from "@/lib/services/tournament";
import { cutRoundAfter } from "@/lib/domain/cut-ready";
import { canEnterScores, canSeeLeaderboard, allowsAutoConfirm } from "@/lib/tournament-settings";
import { redirect } from "next/navigation";
import { entitlementForEvent } from "@/lib/services/entitlements";
import { otherResultsReported } from "@/lib/services/knockout-result";
import { EntryModes, type EntryRound } from "@/components/EntryModes";
import { CheckCards, CourseSetupPrompt, TeamEntryClient, TeamScoreImport, TeamClearScores, MatchKeeper, ConfirmMatchResult, ReopenMatchResult } from "@/components/entry/lazy";
import { prisma } from "@/lib/db";
import { cardKey, numberOfANewCard, numbersLeftForPlayers } from "@/lib/domain/save-order";
import { resolveCourse, hasCourseData, needsCourseData, parseHoleArray, hasUsableIndex } from "@/lib/courses";
import {
  courseForMatch,
  courseForRound,
  cardForMatch,
  cardForStage,
  cleanNine,
} from "@/lib/services/course-resolution";
import type { HoleResult } from "@/lib/domain";
import { storedMatchLine } from "@/lib/domain/match-line";
import { needsTeams, entryModeFor, findFormat } from "@/lib/formats";
import { generatesPairings, isHeadToHead, isKnockoutRound, isIndividualStrokeRound, isPlayingRound } from "@/lib/stage-types";
import { isMatch } from "@/lib/tournament-shape";
import { resolveAttendance, tracksPerRound, type AttendanceMode } from "@/lib/domain/attendance";
import { teamsByMatch, effectiveCountBest } from "@/lib/services/teams";
import { ballsAHoleNeeds, sideCardState } from "@/lib/domain/side-card";
import { boardRulesFor } from "@/lib/domain/board-rules";
import { aggregateTeamCard, singleBallTeamCard, matchStrokesPerHole, matchStrokesCount } from "@/lib/domain/team";
import type { TeamEntryRow } from "@/components/TeamEntryClient";
import { isNetBasis, playsOffInMatch } from "@/lib/domain/match-entry";
import { holeStrokesReceived } from "@/lib/domain/stroke";
import { parseTeeSheet } from "@/lib/domain/tee-sheet";
import { afterItsFinal, standingRows } from "@/lib/services/tournament";
import { usesStandardBoard } from "@/lib/formats";
import type { VoiceContext } from "@/lib/domain/voice-query";
import { chosenEventTee, courseModeOf, needsVenue } from "@/lib/domain/venue";
import { holesWithNoSideScore, noSideScoreWords, resolveTeamEntry, sideTakesPickUps, teamEntryNote } from "@/lib/domain/team-entry";
import { holesPlayed } from "@/lib/domain/handicap";
import { handicapsForRound, teesForEvent, teeForPlay } from "@/lib/services/handicaps";
import { firstHoleOf, holeNumber } from "@/lib/domain/hole-number";
import { weekBasis } from "@/lib/domain/week-basis";
import { TEAM_SESSION, cupSessionsFor } from "@/lib/services/cup";
import { myPlayerIds, myPlayerIdsFor, ownRoundToday } from "@/lib/services/me";
import { lineupHidden, LINEUP_HIDDEN } from "@/lib/domain/cup-lineup";
import { CupSessionNav } from "@/components/CupSessionNav";
import { CasualRoundScreen } from "@/components/CasualRoundScreen";
import { RoundNeedsCourse, type RoundNeedingCourse } from "@/components/entry/RoundNeedsCourse";
import { courseWithNoCardFor, mayHaveNoCourseChosen, roundWithNoCourse, roundsToPutRight } from "@/lib/services/course-not-chosen";
import { flightLabel } from "@/lib/domain/flight-label";
import { dayAtClubForEvent } from "@/lib/services/club-clock";
import { roundRefusalsFor } from "@/lib/services/round-change";
import Link from "@/components/RoomLink";
import { Fragment, type ComponentProps, type ReactNode } from "react";
import { DistanceUnitProvider } from "@/components/DistanceUnitProvider";
import { matchCardFor } from "@/lib/services/match-card";
import { concessionLine, concessionTermsOf } from "@/lib/services/concession-kept";
import { sidesOf } from "@/lib/domain/drawn-as-seen";
import { matchWordOf } from "@/lib/domain/title-match";
import { ninesAskedOnRound } from "@/lib/services/final-result";
import { readResultOnly } from "@/lib/domain/result-only";
import { heldAs, keptUnder } from "@/lib/domain/entry-under";
import { matchKeptBy } from "@/lib/domain/match-kept-by";
import { listOffersClearScores, offersClearScores } from "@/lib/domain/clear-scores-offered";
import { scoreFilesHeld } from "@/lib/held-doors";
import { concededWords } from "@/lib/domain/concession-kept";
import { concessionMark, lostByAbsence } from "@/lib/domain/concession-stands";
import { keepMyMatchHoles, keepMyMatchResult } from "@/app/actions/tournament";
import { matchIsDone } from "@/lib/domain/absent-pair";
import { resolveMatch, matchIsOver } from "@/lib/domain/match";
import { scoreEntryTies, thirdPlaceCard } from "@/lib/domain/knockout-ties";
import { strokesDrawn } from "@/lib/domain/match-started-from";
import { bracketDraws } from "@/lib/domain/my-tie";
import { keepingPreview, screensShownFor } from "@/lib/services/screens-shown";
import { scoresNotTakenFor } from "@/lib/services/scores-not-taken";
import { strokeCutField } from "@/lib/services/stroke-cut";
import { cutNowOf } from "@/lib/services/cut-now";
import { CutOutOfStepCard } from "@/components/CutOutOfStepCard";
import { CardsReturnedPanel } from "@/components/entry/CardsReturnedPanel";
import { cardsReturned, sidesReturned } from "@/lib/domain/cards-returned";
import { checkCards } from "@/lib/domain/check-cards";
import { relocate } from "@/lib/domain/console-merges";
import { dockFor } from "@/lib/domain/event-rows";
import { shutTo } from "@/lib/domain/shut-doors";
import { closingKind, closingTickShown, tickGoesWhenOpened } from "@/lib/domain/closing-words";
import { WITHDREW_WORDS } from "@/lib/domain/missing-cards";
import { isLaunched } from "@/lib/domain/lifecycle-state";
import { keptCard, type KeptHole } from "@/lib/domain/phone-card";
import { storedPickUpMarks } from "@/lib/domain/pick-up-mark";
import { skinsRoundClosed } from "@/lib/domain/skins";
import { roundUnderWay } from "@/lib/domain/round-under-way";
import { fieldDoors } from "@/lib/domain/field-change";
import { fieldFactsFor } from "@/lib/services/field-change";

export const metadata = screenMetadata("/entry");

export default async function EntryPage({ searchParams }: { searchParams?: Promise<{ round?: string; m?: string }> }) {
  const session = await requireScreen("entry");
  // A round asked for by link — the cup's session links, or anybody's — read
  // before anything else so every branch below scores the same round.
  const pickedRound = String((await searchParams)?.round ?? "");
  const state = await loadEventState(session.eventId);
  if (!state) redirect("/");
  const isStaff = session.viewRole === "admin" || session.viewRole === "assistant";
  // A quick round, not a tournament. Read once: three things on this screen
  // turn on it and a second call would be a second answer waiting to differ.
  const casualRound = isMatch(state.event.shape);
  // What each round's cleared cards left on it (`Stage.cleared`), read with the rounds in `state`'s one read of them: no read of its
  // own. Asked for a card this screen draws that nobody has begun (`numberOfANewCard`).
  const clearedOfRound = (stageId: string): string => state.clearedByRound?.[stageId] ?? "";
  // Whether a play-off hole is among what Clear scores may take. Not said is yes: one left unmarked refuses every clear of its round.
  const playoffs = state.mayHavePlayoffHoles !== false;
  // What Clear scores may take, for the rounds that offer it (`offersClearScores`, as its buttons ask), from the rows `state` was read
  // with: the matches and the cards the list of rounds draws are these very rows, and every card read for itself below is read after them.
  // One saved since is not marked, so a clear of it is refused. No rows handed over is a refused clear too, never an unseen one.
  const scoresShown =
    session.viewRole === "admin" && !casualRound
      ? await scoresShownByRound(session.eventId, { rounds: state.stages.filter((s) => offersClearScores({ sides: needsTeams(s.format), knockout: isKnockoutRound(s.type) })).map((s) => s.id), playoffs, matches: state.matches }, state.scoreRows ?? { cards: [], sideCards: [], matchCards: [] })
      : {};
  // Which redesigned screens this request shows (`screensShownFor`, the one question): Score entry takes closing and the window.
  const shown = await screensShownFor(session);
  /**
   * The person holding the phone, in this round's field — so the mic beside
   * the hole knows who "me" is ("Sam five, me four"). A casual round's host is
   * staff, which is why the player-only `ownIds` below cannot answer it.
   */
  const hostPlayerId = async () =>
    (
      await prisma.player.findFirst({
        where: { eventId: session.eventId, ...byAddress(session.email), status: "confirmed" },
        select: { id: true },
      })
    )?.id;

  // The tournament decides whether players report their own scores. The save
  // actions enforce this too — this only keeps the screen honest.
  const settings = settingsOf(state.event);
  // Not back to `/dashboard` on a casual round: that sends a casual round
  // here, and the two would hand the request to each other for ever.
  if (!canEnterScores(settings, session.viewRole)) redirect(casualRound ? "/me" : await keepingPreview("/dashboard"));

  // Only demand a course when the scoring actually uses one. A community
  // match-play league has no fixed venue — opponents play wherever suits them
  // before the deadline — and gross match play needs no par or stroke index to
  // record who won a hole.
  const scoringNeedsCourse = needsCourseData(
    (state.playRounds.length ? state.playRounds : state.stages).map((s) => ({
      format: s.format,
      scoringBasis: s.scoringBasis,
    })),
  );
  // Every course this tournament may be played on, so each match can be scored
  // against the card it was actually played on rather than the event's.
  const venues = await prisma.course.findMany({
    where: { ...playedOnBy(session.eventId) },
  });
  const venueById = new Map(venues.map((c) => [c.id, c]));
  // The day a course's card was checked, as this club writes a day — see `dayAtClubForEvent`.
  const dayAtClub = await dayAtClubForEvent(session.eventId);
  /** One venue means the whole tournament is played there — nothing to pick. */
  const soleVenue = venues.length === 1 ? venues[0] : null;

  // A tournament with venues has course data even when the event itself names
  // no course — that's exactly the rotating or venue-less case.
  //
  // A venue with a CARD, though. Being attached to a venue is not the same as
  // knowing its par and stroke index: a course imported from the directory
  // arrives with its name and its rated tees and, when the directory's card
  // could not be trusted, no card at all. Counting those rows unblocked score
  // entry for a tournament with nothing to score against.
  const cardedVenues = venues.filter(
    (c) => parseHoleArray(c.pars) !== null && parseHoleArray(c.strokeIndex) !== null,
  );
  // The club's mark and its own course, read once for this screen.
  const brand = await cardBrand(session.eventId);
  const courseMode = courseModeOf(state.event.courseMode);
  // An open-course tournament is never blocked on a missing event course —
  // the venue is named per match, at scoring time, by whoever was there.
  const courseKnown = hasCourseData(state.event) || cardedVenues.length > 0 || courseMode === "open";

  /**
   * WHICH ROUND THIS SCREEN SCORES — the one asked for, then, on a team cup,
   * the session this person has a match to play in, then the active round.
   *
   * It was the active round and nothing else. A cup weekend has a pair session
   * and a singles session running off one tournament, and "active" is ONE of
   * them — so the player in Saturday's foursomes opened the four-balls and was
   * told "No sides drawn yet", with no way to reach their own match. Found
   * 2026-10-05 walking a cup as its players.
   */
  // On a day with several rounds a player's own (`ownRoundToday`): the desk's waits for the field, and his card does not.
  const ownToday =
    !isStaff && state.dayRounds.length > 0 ? ownRoundToday(state, [...(await myPlayerIdsFor(session, session.eventId))][0] ?? null) : null;
  const cup = await cupSessionsFor(ownToday ? { ...state, roundOfTheDay: ownToday } : state, session.email, isStaff);
  // A link to a cup session not yet announced opens nothing for a player.
  const asked = pickedRound ? state.stages.find((s) => s.id === pickedRound) ?? null : null;
  const picked = asked && (isStaff || !lineupHidden(asked)) ? asked : null;
  const activeStage = picked ?? cup.defaultStage ?? ownToday ?? state.activeStage ?? state.stages[0] ?? null;
  /**
   * ON A DAY WITH SEVERAL ROUNDS THE ADDRESS NAMES THE ROUND, as My card's does. Every save draws this page again, and the
   * day's round moves while the secretary types the morning's paper cards: her next side's card would have gone on Round 2.
   * `pickedRound`, not `picked`: a session not announced is answered with another round, and must not be asked for again.
   */
  if (!casualRound && !pickedRound && activeStage && state.dayRounds.some((s) => s.id === activeStage.id)) {
    const match = String((await searchParams)?.m ?? "");
    redirect(await keepingPreview(`/entry?round=${encodeURIComponent(activeStage.id)}${match ? `&m=${encodeURIComponent(match)}` : ""}`));
  }
  const cupNav = cup.sessions.length ? (
    <CupSessionNav sessions={cup.sessions} current={activeStage?.id ?? ""} />
  ) : null;
  /**
   * NO COURSE CHOSEN FOR A ROUND, in the words its scores are refused with (`courseNotChosenRefusal`). A casual round has its own
   * prompt. A tournament with no course at all is answered below, so before a first score only "not chosen" is said here, and a course
   * with no card the round can be scored on. That is asked of the courses and the scores this screen has loaded already, and not of a
   * round kept by tapping or on the Bracket, which takes no strokes, nor of one whose matches each name their own.
   */
  const toPutRight = casualRound ? [] : await roundsToPutRight(state);
  const courseOwed = async (stageId: string): Promise<RoundNeedingCourse | null> => {
    if (casualRound) return null;
    const scored = toPutRight.find((r) => r.stageId === stageId);
    if (scored) return { stageId, round: scored.round, scored: true, gross: scored.gross, said: scored.said };
    const bare = mayHaveNoCourseChosen(state, stageId) ? await roundWithNoCourse(stageId, null) : null;
    if (bare && !bare.scored && bare.at === "not-chosen") return { stageId, round: bare.round, scored: false, gross: bare.gross };
    const round = state.stages.find((s) => s.id === stageId);
    if (!round || state.roundsWithResults.has(stageId) || isKnockoutRound(round.type) || matchKeptBy(round) === "holes") return null;
    const drawn = state.matches.filter((m) => m.stageId === stageId);
    if (drawn.length > 0 && drawn.every((m) => m.courseId !== null && venueById.has(m.courseId))) return null;
    const course = courseWithNoCardFor(round, state.event, venues);
    if (course === null) return null;
    const label = roundOrWeekLabel(state.stages, stageId, leagueOf(state.event)) || round.description.trim() || "This round";
    const library = session.viewRole !== "admin" ? null : shown.has("courses") ? "/courses" : "/event#courses";
    return { stageId, round: label, scored: false, gross: round.scoringBasis === "gross", card: { course, library } };
  };

  /**
   * CHECK CARDS & CLOSE, and the scoring window, where the cards are (S8, R12): drawn only while this key is shown, for staff. EVERY staff
   * branch below carries it, because the Rounds screens stop drawing the close and the window while this key is shown: a branch that left
   * it out would leave its round closable nowhere (`closing-a-round-has-one-home.test.tsx` holds it). The round's own card is drawn for a
   * tournament round that has play to speak of (`roundUnderWay`, told the CLUB's day: `state.today`); for any other the foot says what the
   * event does next, which the frame leaves to this room.
   * Nothing is decided here: who has returned a card (`cardsReturned`, `sidesReturned`), which matches are done (`matchIsDone`, never
   * `resolveMatch(...).complete`) and what holds a league (`eventNext`) are other rules' answers, handed to `checkCards`.
   */
  /**
   * A COMPLETED TOURNAMENT TAKES NO CORRECTION HERE (WA-7): the `rounds` scope read COMPLETION-ONLY, ONCE, the reading
   * `writeScorecard` and `setRoundClosed` ask. The sentence is the machine's own (`lockRefusalWords`), "" while it is live.
   */
  const completedLock = await completionLockFor(session.eventId, "rounds");
  const completedWords = completedLock
    ? lockRefusalWords(completedLock, "correct a card", session.viewRole === "admin" ? "organizer" : "staff")
    : "";
  /** What a whole-round Clear scores takes besides the matches, and what it leaves, for its confirm. Both views of a round in sides say it. */
  const clearTakes = async (stageId: string) => {
    const ofRound = { eventId: session.eventId, stageId };
    return {
      ...(await cardsHoldingScores(ofRound)),
      playoffs: await prisma.leaguePlayoffHole.count({ where: { ...ofRound, overrode: false } }),
      committeeDecisions: await prisma.leaguePlayoffHole.count({ where: { ...ofRound, overrode: true } }),
      payments: await paymentsRecorded(session.eventId),
    };
  };
  /** A round's own cards, of the rows `state` was read with: the ones the list below draws, so the two say one thing and are read once. */
  const cardsOf = (stageId: string) => (state.scoreRows?.cards ?? []).filter((c) => c.stageId === stageId);
  /** Who has returned a card and who has not, of the round's own field: after a cut, the players it left in. */
  const cardsBack = async (round: NonNullable<typeof activeStage>, out: ReadonlySet<string>) => {
    const cutField = await strokeCutField(session.eventId, round.id);
    return cardsReturned(state.confirmed.filter((p) => !cutField || cutField.has(p.id)).map((p) => ({ id: p.id, name: p.name })), cardsOf(round.id), out);
  };
  type Sides = ReadonlyMap<string, { name: string; members: ReadonlyArray<{ playerId: string }> }>;
  /** The same two lists for a round in sides: who is back is the loader's (`sidesOwed`), the holes off the cards it read. */
  const sidesBack = (round: NonNullable<typeof activeStage>, sides: Sides) => {
    const owed = state.sidesOwed(round);
    const strokesOn = (stored: string): (number | null)[] => {
      try {
        const read: unknown = JSON.parse(stored);
        return Array.isArray(read) ? read : [];
      } catch {
        return [];
      }
    };
    return sidesReturned(
      owed.map((s) => {
        const side = sides.get(s.teamId);
        const filed = (state.scoreRows?.sideCards ?? []).filter((c) => c.stageId === round.id && c.teamId === s.teamId);
        const members = (side?.members ?? []).map((m) => ({ playerId: m.playerId, left: false }));
        return { ...s, name: side?.name ?? "Side", holes: sideCardState(round, members, filed.map((c) => ({ playerId: c.playerId, strokes: strokesOn(c.strokes) }))).begun };
      }),
    );
  };
  type OwnMatch = (typeof state.matches)[number];
  const playersOf = (m: OwnMatch) => [m.playerAId, m.playerBId].map((id) => state.players.find((p) => p.id === id)?.name ?? "—");
  /** `sidesOf`: a match's two sides by name, from the branch that knows them. `card`: false where the round has no course, so none is drawn. */
  const closingFor = async (sidesOf: (m: OwnMatch) => string[] = playersOf, card = true, sides?: Sides): Promise<ReactNode> => {
    if (!shown.has("scoreEntry") || !isStaff || casualRound) return null;
    const next = await eventNextFor(session.eventId, state.today);
    const dock = next && dockFor(next, { isAdmin: session.viewRole === "admin", shut: shutTo({ steps: [], job: next.job }, session.viewRole) });
    const to = dock?.press && "href" in dock.press ? relocate({ href: dock.press.href, job: next?.job.key, role: session.viewRole, roundId: next?.job.roundId ?? undefined }, shown) : "";
    // A press to the round that is open here would do nothing.
    const here = activeStage !== null && to.startsWith("/entry") && to.includes(encodeURIComponent(activeStage.id));
    const nextDock = dock && { line: dock.line, press: dock.press && !here ? { label: dock.press.label, href: to } : null };
    const launched = isLaunched(state.event.status);
    if (
      !card ||
      !activeStage ||
      !isPlayingRound(activeStage.type) ||
      !roundUnderWay({
        hasResult: state.roundsWithResults.has(activeStage.id),
        closed: activeStage.closedAt !== null,
        launched,
        playedOn: activeStage.playedOn,
        today: state.today,
        isActiveRound: state.activeStage?.id === activeStage.id,
      })
    ) {
      return <CheckCards round={null} next={nextDock} />;
    }
    // The FIELD rule, not the setup lock: after launch Withdraw stays open on the day (`fieldDoors`, the Entries screen's own answer).
    // Before launch a withdrawal with no history DELETES the player, so it is not offered as WD here.
    const fieldFacts = await fieldFactsFor(session.eventId);
    const withdrawDoor = !launched
      ? "Withdrawing is offered here once the tournament is published; before that, remove the player on Players."
      : fieldFacts
        ? fieldDoors(fieldFacts).withdraw
        : null;
    const label = roundOrWeekLabel(state.stages, activeStage.id, leagueOf(state.event)) || activeStage.description;
    const kind = closingKind(activeStage);
    const inSides = needsTeams(activeStage.format);
    const closed = activeStage.closedAt !== null;
    const held = activeStage.type === "Round Robin" && next?.held?.roundId === activeStage.id ? next.held : null;
    const check = checkCards({
      round: label,
      kind,
      closeOffered: closingTickShown({ ...activeStage, closed }),
      closed,
      locked: completedWords,
      cards: kind === "match" ? null : inSides ? (sides ? sidesBack(activeStage, sides) : null) : isIndividualStrokeRound(activeStage) ? await cardsBack(activeStage, state.outOn(activeStage.id)) : null,
      inSides,
      matches:
        kind === "match"
          ? state.matches.filter((m) => m.stageId === activeStage.id).map((m) => ({ id: m.id, label: sidesOf(m).join(" v "), done: matchIsDone(m, m.startHole), disputed: m.scoreStatus === "disputed" }))
          : null,
      held: held?.text ?? "",
      nextRound: held?.next ?? "",
      makesCut: cutRoundAfter(state.stages.filter((s) => isPlayingRound(s.type)), activeStage.id) !== null,
      league: leagueOf(state.event),
      tickGoesWhenOpened: tickGoesWhenOpened(activeStage),
    });
    const scoringWindow = { deadline: activeStage.deadline, override: activeStage.deadlineOverride, today: state.today, kind };
    return <CheckCards round={{ stageId: activeStage.id, label, check, withdrawDoor, withdrewWords: WITHDREW_WORDS, scoringWindow }} next={nextDock} />;
  };

  /**
   * NO COURSE ON THE TOURNAMENT AT ALL, so nothing here can score. A CLOSED round still has its tick under the prompt: with no
   * course anywhere, choosing an earlier round's is refused over a closed round it would change, "untick This round is finished"
   * (`otherRoundsGivenACard`), and this is the only screen that draws it.
   */
  if (scoringNeedsCourse && !courseKnown) {
    /**
     * The club's own courses, so an organizer picks one instead of pasting a
     * card the app is already holding.
     *
     * Scoped the same way as the venue picker below, and for the same reason:
     * a casual round is in the person's own organization, which has no courses
     * in it, so asking the EVENT's organization offers an empty library to the
     * one screen whose entire job is to offer a course. This is the third
     * place that scope was wrong after a quick round stopped belonging to a
     * club, which is why it is `organizationIdsFor` everywhere rather than a
     * third judgement call.
     */
    const saved = await clubCourses(
      casualRound ? await organizationIdsForPlayer(session.email) : state.event.organizationId,
      session.eventId,
    );
    /**
     * The screen's own heading, over the prompt. This branch returned the
     * prompt alone — no <h1> — which is the state every new club's first
     * stroke round is in before its course is set, and a casual round with
     * no course (walked 2026-09-30). The lifecycle sweep never reached it:
     * its rounds are gross match play, which needs no card.
     */
    return (
      <>
      <p className="kicker">Manage</p>
      <h1 className="page-title">Score entry</h1>
      <CourseSetupPrompt
        eventCourse={state.event.course}
        eventCity={state.event.city}
        isStaff={isStaff}
        isAdmin={session.viewRole === "admin"}
        saved={saved.map((c) => ({
          id: c.id,
          name: c.name,
          city: c.city,
          pars: c.pars,
          yards: c.yards,
          strokeIndex: c.strokeIndex,
        }))}
      />
      {await closingFor(undefined, !!activeStage?.closedAt)}
      </>
    );
  }

  /**
   * WHO HAS RETURNED A CARD AND WHO HAS NOT (B08), for staff, on an individual stroke round under way. Where the closing panel
   * is shown (`scoreEntry`) its own list of the cards still to come holds this place, so this draws only while that key is off.
   * The home's "cards in" count opens here and the lists are `cardsReturned`, one rule for both.
   */
  const cardsReturnedFor = async (markedOut: readonly string[]): Promise<ReactNode> => {
    if (shown.has("scoreEntry") || !isStaff || casualRound || !activeStage || !isIndividualStrokeRound(activeStage)) return null;
    if (
      !roundUnderWay({
        hasResult: state.roundsWithResults.has(activeStage.id),
        closed: activeStage.closedAt !== null,
        launched: isLaunched(state.event.status),
        playedOn: activeStage.playedOn,
        today: state.today,
        isActiveRound: state.activeStage?.id === activeStage.id,
      })
    ) {
      return null;
    }
    return <CardsReturnedPanel round={roundLabel(state.stages, activeStage.id) || activeStage.description} lists={await cardsBack(activeStage, new Set(markedOut))} />;
  };

  // The tournament's own current round can be a cup session still in draft —
  // the organizer is building Saturday's lineup while Friday is played. A
  // player is told so, and offered the sessions they can score.
  if (activeStage && !isStaff && lineupHidden(activeStage)) {
    return (
      <>
        <p className="kicker">Manage</p>
        <h1 className="page-title">Score entry</h1>
        {cupNav}
        <div className="card elev-sm" style={{ marginTop: 8 }}>
          <span className="card-title" style={{ fontSize: 15 }}>Lineup not announced yet</span>
          <p className="text-muted" style={{ fontSize: 14, margin: "6px 0 0" }}>{LINEUP_HIDDEN}</p>
        </div>
      </>
    );
  }

  /**
   * WHERE ONE MATCH STANDS WITH THE COMMITTEE, by the review queue's own rule: a FINISHED match whose effective status is pending waits
   * to be signed off. The Dashboard counts these and links here, so both views of a round in sides ask this, the tapped one and the one
   * of cards: until 19 Dec 2026 the cards' view had neither the confirm nor the reopen, and the only door was the list of rounds, which
   * drew a match of two pairs as "— v —".
   */
  const autoConfirm = allowsAutoConfirm(settings);
  const signOffOf = (m: Pick<StartedMatch, "holes" | "forfeitedBy" | "absentSide" | "scoreStatus" | "scoredAt">, readFrom: number, a: string, b: string) => {
    let holes: HoleResult[] = [];
    try {
      holes = JSON.parse(m.holes) as HoleResult[];
    } catch {
      holes = [];
    }
    const status = effectiveScoreStatus(m, autoConfirm);
    return {
      waiting: matchIsOver(holes, readFrom) && status === "pending",
      disputed: status === "disputed",
      // Signed off by the committee: taps no longer change it (`unanchoredMatchSave`), so it is reopened here.
      signedOff: m.scoreStatus === "confirmed",
      result: resolveMatch(holes, readFrom).resultText,
      seen: { card: holes, forfeitedBy: m.forfeitedBy },
      /** "Oaks 2 up with 4 to play", or "" when nothing is kept yet. */
      // A pair that did not turn up and lost is in the same column as a concession, and nobody conceded (`concession-stands.ts`).
      standing: m.forfeitedBy && !lostByAbsence(m) ? "Conceded" : m.absentSide ? "Not played" : storedMatchLine(m.holes, a, b, readFrom),
    };
  };

  /**
   * A MATCH ROUND KEPT BY TAPPING (`matchKeptBy`, 2026-10-19).
   *
   * Its matches are kept one hole at a time, who won it, and a stroke card
   * would rebuild them over the taps — so this screen offers no cards for it
   * (the server refuses them too). Staff pick a match and keep or correct it
   * on the very card the players tap (`MatchKeeper`); a player keeps their
   * own on My match.
   *
   * One view for a cup's four-balls and for its singles (2026-10-20): the
   * singles went on to the stroke-card screen below, which offered boxes the
   * server then refused.
   *
   * CLEAR SCORES IS HERE TOO (19 Dec 2026), the organizer's, as on every other round's own screen: it had none, and the list of rounds,
   * which had one, no longer opens a round in sides. Every match says where it stands beside its name, because the clear takes them all
   * and one card is drawn.
   */
  const tapRoundView = async (
    stage: NonNullable<typeof activeStage>,
    roundMatches: NonNullable<typeof state>["matches"],
    sidesOf: (m: NonNullable<typeof state>["matches"][number]) => [string, string],
    field: Pick<ComponentProps<typeof TeamClearScores>, "players" | "sides" | "matches" | "inSides" | "resultsUnder">,
  ) => {
    const pickedMatchId = String((await searchParams)?.m ?? "");
    // The one asked for, in this round of this tournament; otherwise the first.
    const rows = isStaff
      ? await prisma.match.findMany({
          where: { eventId: session.eventId, stageId: stage.id, id: { in: roundMatches.map((m) => m.id) } },
          orderBy: { id: "asc" },
        })
      : [];
    const row = rows.find((r) => r.id === pickedMatchId) ?? rows[0] ?? null;
    // Side A first, as drawn — the same card every phone keeps it on.
    const tapCard = row ? await matchCardFor({ match: row }) : null;
    /**
     * WHAT IS WAITING TO BE SIGNED OFF (2026-10-20, `signOffOf`): until this, the tap view showed neither which they were nor a way to
     * confirm one, so a round kept by tapping could not be closed by hand.
     */
    const drawnAs = new Map(roundMatches.map((m) => [m.id, { from: m.startHole, names: sidesOf(m) }]));
    const signOff = new Map(
      rows.map((r) => {
        const { from, names } = drawnAs.get(r.id) ?? { from: 1, names: ["", ""] };
        return [r.id, signOffOf(r, from, names[0], names[1])] as const;
      }),
    );
    const rowSignOff = row ? signOff.get(row.id) : undefined;
    const clearsTapped = offersClearScores({ sides: needsTeams(stage.format), knockout: isKnockoutRound(stage.type) }) && session.viewRole === "admin" && !completedWords;
    return (
      <>
        <p className="kicker">Manage</p>
        <h1 className="page-title">Score entry</h1>
        {cupNav}
        <RoundNeedsCourse needs={await courseOwed(stage.id)} isStaff={isStaff} />
        <div className="card elev-sm" style={{ marginTop: 8 }}>
          <span className="card-title" style={{ fontSize: 15 }}>Kept by tapping who won each hole</span>
          <p className="text-muted" style={{ fontSize: 14, margin: "6px 0 0" }}>
            {isStaff
              ? "Players tap their matches on their phones. Open one here to keep it or correct it — stroke cards are switched off for this round on Rounds & formats."
              : "Your match is kept on your phone, one tap a hole."}
          </p>
          {!isStaff && (
            <Link className="btn btn-primary" href="/me/match" style={{ marginTop: 10, alignSelf: "flex-start" }}>
              Score my match
            </Link>
          )}
        </div>
        {isStaff && (
          <nav className="tap-round" aria-label="Matches in this round" style={{ display: "flex", flexWrap: "wrap", gap: 6, margin: "12px 0" }}>
            {roundMatches.map((m) => {
              const [a, b] = sidesOf(m);
              return (
                <Link
                  key={m.id}
                  href={`/entry?round=${encodeURIComponent(stage.id)}&m=${encodeURIComponent(m.id)}`}
                  className={m.id === row?.id ? "btn btn-primary" : "btn btn-secondary"}
                  aria-current={m.id === row?.id ? "page" : undefined}
                  // Wrapped, not cut off: two pairs' names and the standing are wider than a small phone.
                  style={{ fontSize: 13, whiteSpace: "normal", maxWidth: "100%" }}
                >
                  {/* As tall and as wide from the start as the longest it can say: it changes as the card under it is tapped. */}
                  <span className="keeps-room">
                    <span>
                      {a} v {b}
                      {signOff.get(m.id)?.standing ? ` · ${signOff.get(m.id)?.standing}` : ""}
                      {signOff.get(m.id)?.waiting ? " · Awaiting approval" : signOff.get(m.id)?.disputed ? " · Disputed" : ""}
                    </span>
                    {[a, b].flatMap((n) => [`${n} 10 up with 10 to play`, `${n} 10 & 8 · Awaiting approval`]).map((longest) => (
                      <span key={longest} aria-hidden="true" data-room={`${a} v ${b} · ${longest}`} />
                    ))}
                  </span>
                </Link>
              );
            })}
          </nav>
        )}
        {/* ONE KEY FOR IT AND THE CARD, as on the cards' view below: the two open together, and again together when another match is opened. */}
        <Fragment key={`${stage.id} ${row?.id ?? ""} ${clearsTapped}`}>
        {clearsTapped && (
          <TeamClearScores
            stageId={stage.id}
            roundLabel={roundLabel(state.stages, stage.id)}
            {...field}
            locked={(await scopeLockFor(session.eventId, "rounds")) !== null}
            scoresShown={scoresShown[stage.id] ?? []}
            {...(await clearTakes(stage.id))}
          />
        )}
        {tapCard && row && (
          <DistanceUnitProvider unit={tapCard.unit}>
            <MatchKeeper
              match={tapCard.match}
              sides={tapCard.sides}
              drawnAgain={tapCard.drawnAgain}
              // Nothing is kept on this page: My match and the round code's page do that. The desk's answer for a match drawn
              // again carries no mark, so it would leave this card shut, but it is not reached: this view draws only a cup
              // session's singles, and only a single match and the play-off for third are drawn again in place.
              kept={null}
              holes={tapCard.holes}
              pars={tapCard.pars}
              yards={tapCard.yards}
              strokeIndex={tapCard.strokeIndex}
              cardStrokeIndex={tapCard.cardStrokeIndex}
              firstHole={tapCard.firstHole}
              matchShots={tapCard.matchShots}
              stageId={stage.id}
              roundLabel={roundLabel(state.stages, stage.id)}
              eventName={state.event.name}
              saveHoles={keepMyMatchHoles}
              saveResult={keepMyMatchResult}
              // Signing off comes with the hole that decides, so it stands under the card, not over what is tapped. Its match says
              // "Awaiting approval" in the list above.
              footer={
                <>
                  {rowSignOff?.waiting && (
                    <ConfirmMatchResult key={row.id} matchId={row.id} result={rowSignOff.result} seen={rowSignOff.seen} />
                  )}
                  {session.viewRole === "admin" && rowSignOff?.signedOff && (
                    <ReopenMatchResult key={`reopen-${row.id}`} matchId={row.id} result={rowSignOff.result} />
                  )}
                  {session.viewRole === "admin" && rowSignOff?.disputed && (
                    <ReopenMatchResult key={`disputed-${row.id}`} matchId={row.id} result={rowSignOff.standing} disputed />
                  )}
                </>
              }
            />
          </DistanceUnitProvider>
        )}
        </Fragment>
        {await closingFor(sidesOf)}
      </>
    );
  };

  /**
   * A CUP'S SINGLES SESSION KEPT BY TAPPING gets the same view (Ajay,
   * 2026-10-20: cup sessions only). An ordinary match-play round kept by
   * tapping stays on the screen below, which keeps its bulk approval and
   * filters for a big field.
   */
  if (activeStage && activeStage.type === TEAM_SESSION && !needsTeams(activeStage.format) && matchKeptBy(activeStage) === "holes") {
    const singles = state.matches.filter((m) => m.stageId === activeStage.id && m.playerAId && m.playerBId);
    if (singles.length > 0) {
      const nameOf = (id: string) => state.players.find((p) => p.id === id)?.name ?? "—";
      const playing = [...new Set(singles.flatMap((m) => [m.playerAId, m.playerBId]))];
      return await tapRoundView(activeStage, singles, (m) => [nameOf(m.playerAId), nameOf(m.playerBId)], {
        players: playing.map((id) => ({ id, name: nameOf(id) })),
        sides: [],
        matches: [],
        inSides: false,
        resultsUnder: singles.filter((m) => keptUnder(m) !== null).map((m) => [m.playerAId, m.playerBId]),
      });
    }
  }

  // A team round is entered differently enough that it gets its own screen
  // rather than a mode inside the individual one: the unit is a side, the card
  // count depends on the format, and there is no A/B slot to fill.
  if (activeStage && needsTeams(activeStage.format)) {
    /**
     * Whose card this round is written on — the committee's answer, not the
     * format's raw one.
     *
     * This screen used to ask the format's raw `ball` in three places:
     * many card rows to build, which scorer to run, and what to tell the
     * scorer. All three ignored the setting on the Rounds screen, so a club
     * that chose "one card for the side" for its four-ball was shown a card
     * per player anyway — the setting saved, displayed as saved, and did
     * nothing where it mattered.
     *
     * resolveTeamEntry also refuses an override the format cannot honour, so
     * a stored "per-player" on a foursomes round opens one card for the side
     * rather than asking for two scores where one ball was played.
     */
    const sideOnly =
      resolveTeamEntry(activeStage.format, activeStage.scoreInput, activeStage.scoringBasis) ===
      "side-only";
    const holeCount = holesPlayed(activeStage.holes);
    const stageMatches = state.matches.filter(
      (m) => m.stageId === activeStage.id && m.teamAId && m.teamBId,
    );
    // Each match's sides off the tees THAT match was played from, as its stored
    // result is (8 Dec 2026); the round's own ("", no match) for names and the list.
    const sidesOf = await teamsByMatch(session.eventId, activeStage.id, activeStage.format, activeStage.handicapAllowance, holeCount, activeStage.allowanceWeights, stageMatches);
    const teamById = sidesOf("");
    const teams = [...teamById.values()];
    const nameOf = (id: string) => teamById.get(id)?.name ?? "Side";
    /** The round as Clear scores names it: who may be ticked, and what goes with them. */
    const field = {
      players: teams.flatMap((t) => t.members.map((m) => ({ id: m.playerId, name: m.name }))),
      sides: teams.map((t) => ({ id: t.id, name: t.name, memberIds: t.members.map((m) => m.playerId), oneCard: sideOnly })),
      matches: stageMatches.map((m) => ({ a: m.teamAId, b: m.teamBId })),
      inSides: true,
      // A result kept under the scores is drawn by neither view, and either side's tick clears the match.
      resultsUnder: stageMatches
        .filter((m) => keptUnder(m) !== null)
        .map((m) => teams.filter((t) => t.id === m.teamAId || t.id === m.teamBId).flatMap((t) => t.members.map((x) => x.playerId))),
    };

    // Kept by tapping: the one tap view above.
    if (stageMatches.length > 0 && matchKeptBy(activeStage) === "holes") {
      return await tapRoundView(activeStage, stageMatches, (m) => [nameOf(m.teamAId), nameOf(m.teamBId)], field);
    }
    const cards = await prisma.teamScorecard.findMany({
      where: { eventId: session.eventId, stageId: activeStage.id },
      // Each card's write number is asked for by name: an ordinary read is not handed it.
      omit: { writeNo: false },
    });
    // A side's card in no match that nobody has begun: the number a Clear of this round left for it. Asked only where one is missing.
    const begun = (teamId: string, playerId: string) => cards.some((c) => c.teamId === teamId && c.matchId === "" && c.playerId === playerId);
    const allBegun = teams.every((t) => (sideOnly ? begun(t.id, "") : t.members.every((m) => begun(t.id, m.playerId))));
    const cleared = stageMatches.length > 0 || allBegun ? "" : clearedOfRound(activeStage.id);
    /** Each card's number, from the row its scores are read from; one nobody has begun starts from its match's, or from what a Clear left. */
    const writeNoOf = (teamId: string, matchId: string, playerId: string): number =>
      (cards.find((c) => c.teamId === teamId && c.matchId === matchId && c.playerId === playerId) ?? stageMatches.find((m) => m.id === matchId))?.writeNo ??
      (matchId === "" ? numberOfANewCard(cleared, cardKey({ teamId, playerId })) : 0);
    const strokesFor = (teamId: string, matchId: string, playerId: string): (number | null)[] => {
      const row = cards.find(
        (c) => c.teamId === teamId && c.matchId === matchId && c.playerId === playerId,
      );
      if (!row) return new Array(holeCount).fill(null);
      try {
        return JSON.parse(row.strokes) as (number | null)[];
      } catch {
        return new Array(holeCount).fill(null);
      }
    };
    /** The holes this card picked up on, its "X". */
    const picksOf = (teamId: string, matchId: string, playerId: string): boolean[] => {
      const row = cards.find((c) => c.teamId === teamId && c.matchId === matchId && c.playerId === playerId);
      try {
        const v = JSON.parse(row?.pickedUp ?? "[]") as unknown;
        return Array.from({ length: holeCount }, (_, h) => Array.isArray(v) && v[h] === true);
      } catch {
        return new Array(holeCount).fill(false);
      }
    };

    /**
     * The card this TEAM round is played on, narrowed by the one reader.
     *
     * This resolved the event's course and then sliced it —
     * `teamCourse.pars.slice(0, holeCount)` — which is the pattern
     * `cardForStage` exists to replace, named in its own docstring as the
     * mistake thirteen call sites made. It takes the right NUMBER of holes and
     * the wrong VALUES: a back-nine round gets the front nine's pars, and a
     * nine-hole round gets eighteen-hole stroke indexes it then allocates
     * against a base of nine.
     *
     * `recomputeTeamMatch` already goes through `cardForStage`, so the running
     * net on this screen and the result stored for the same round differed by
     * one to three strokes — and the screen was the one the scorer was
     * reading while they signed it.
     */
    const teamVenue = activeStage.courseId ? venueById.get(activeStage.courseId) ?? null : null;
    const teamResolved = courseForRound(teamVenue ?? soleVenue, state.event);
    const teamCard = teamResolved ? cardForStage(teamResolved, activeStage) : null;
    const teamPars = teamCard?.pars ?? [];
    const teamStrokeIndex = teamCard?.strokeIndex ?? [];
    /** The card ONE MATCH is on: the round's, unless the match names its own course or nine. Its stored result's own chain. */
    const cardOfMatch = (matchId: string): typeof teamCard => {
      const m = stageMatches.find((x) => x.id === matchId);
      if (!m || (!m.courseId && cleanNine(m.nine) === "full")) return teamCard;
      const own = courseForMatch(m.courseId ? venueById.get(m.courseId) ?? null : null, teamVenue ?? soleVenue, state.event);
      return own ? cardForMatch(own, m, activeStage) : null;
    };

    /**
     * A TEAM MATCH IS PLAYED OFF THE LOWEST HANDICAP IN IT, and this screen
     * was the last reader that did not know.
     *
     * `matchHolesOffTheLow` decides the holes that way and the printed card
     * now prints it that way; this one still drew a dot for every stroke of
     * the full allowance. So on a four-ball match a scorer was shown dots the
     * result would not honour — worse than no dots, because a net score gets
     * marked on the strength of one.
     *
     * Singles were never wrong: `ScoreEntryClient` allocates through
     * `matchStrokesGiven`, which is this same rule for a field of two.
     *
     * A medal four-ball is untouched — `lowInMatch` returns 0, every player
     * keeps their full allowance, and the dots are exactly what they were.
     */
    const teamMatchPlay = isHeadToHead(activeStage.type);
    const sideOnlyFormat = findFormat(activeStage.format).ball === "single";
    // A gross match gives nobody a stroke, so it draws no dots and has no low: the stored result's own question. A medal
    // keeps each player's figure, whose net is always shown beside the gross.
    const levelMatch = teamMatchPlay && !isNetBasis(activeStage.scoringBasis);
    const playsOffHere = (playing: number): number => (teamMatchPlay ? playsOffInMatch(activeStage.scoringBasis, playing) : playing);
    // What each player's own ball plays off comes WITH the side, from
    // `teamsForStage`. This screen worked it out by hand — a fourth copy of the
    // allowance arithmetic, taken of the rounded course handicap.
    const lowInMatch = (matchId: string): number => {
      if (!teamMatchPlay) return 0;
      const m = stageMatches.find((x) => x.id === matchId);
      if (!m) return 0;
      const a = sidesOf(matchId).get(m.teamAId);
      const b = sidesOf(matchId).get(m.teamBId);
      if (!a || !b) return 0;
      // A shared ball is measured against the other SIDE; a four-ball against
      // every player in it. Same split `matchHolesOffTheLow` makes.
      const figures = sideOnlyFormat
        ? [a.playingHandicap, b.playingHandicap]
        : [...a.members, ...b.members].map((x) => x.playing ?? 0);
      return Math.min(...figures.map((n) => Math.round(playsOffHere(n))));
    };
    const rows: TeamEntryRow[] = [];
    /**
     * A MATCH THE PLAYERS KEPT HOLE BY HOLE (2026-10-17, the cup rehearsal).
     *
     * A four-ball kept on a phone with a round code stores who won each hole
     * on the Match, not strokes on a team card — so this screen read "No score
     * yet" beside a match standing three up on the public board. The standing
     * is said instead, in the words the board uses, with "to play" rather
     * than "thru" so a back-nine match needs no hole numbers.
     */
    const matchLineOf = (matchId: string): string => {
      const m = stageMatches.find((x) => x.id === matchId);
      return m ? storedMatchLine(m.holes, teamById.get(m.teamAId)?.name ?? "", teamById.get(m.teamBId)?.name ?? "", m.startHole) : "";
    };
    /**
     * WHO GAVE THE MATCH UP, said over its cards (24 Dec 2026). A pair that did not turn up has lost, and this screen showed their
     * card as any other: only staff whose screen showed it may win a card over it (`concessionStands`), so it is shown, and the save
     * says that it was (`concession`). Not in a cup, where no card takes one off.
     */
    const concededOn = (matchId: string): Pick<TeamEntryRow, "concession" | "concededLine"> => {
      const m = stageMatches.find((x) => x.id === matchId);
      const terms = concessionTermsOf(activeStage.type, state.event);
      if (!m || terms.cup) return {};
      const names = { a: teamById.get(m.teamAId)?.name ?? "—", b: teamById.get(m.teamBId)?.name ?? "—" };
      const line = concessionLine(terms, m, m.startHole, names, session.viewRole === "admin" ? "desk" : "phone") ?? concededWords(m, names);
      return line === null ? {} : { concession: concessionMark(m), concededLine: line };
    };
    const pushRow = (teamId: string, matchId: string, opponentName?: string) => {
      // A medal row has no match (""), and reads the round's tees.
      const t = sidesOf(matchId).get(teamId);
      if (!t) return;
      /**
       * THE SHOTS EACH CARD RECEIVES, hole by hole.
       *
       * The team card showed none at all — no dots, no total — so a four-ball
       * played off handicap, which is how nearly all of them are played, gave
       * a scorer no way to see who was getting a shot where. The stroke card
       * and the match card have both carried them for a while; this was the
       * one card in the app that did not.
       *
       * `allocatedStrokes` is the SAME function `aggregateTeamCard` uses to
       * decide the side's score, called with the same allowance, so the dots
       * on the card and the net beneath it cannot disagree. Writing the
       * allocation out here would be a second opinion about the one number a
       * player checks.
       *
       * A single-ball side (foursomes) has one card and one figure:
       * `playingHandicap` is already allowance-applied — `singleBallTeamCard`
       * uses it raw — so the allowance is 100 rather than applied twice.
       */
      // The side's own figure, as the board takes it (a Best Ball side by its shape, S7).
      const teamAllowance = t.allowance;
      // Zero on a medal round, so `- low` is the identity there and nothing
      // about a four-ball medal changes.
      const low = lowInMatch(matchId);
      // The holes the strokes fall on are this match's own card's, as its result places them.
      const onCard = cardOfMatch(matchId);
      const rowPars = onCard?.pars ?? [];
      const rowStrokeIndex = onCard?.strokeIndex ?? [];
      const cardRows =
        sideOnly
          ? [{
              playerId: "",
              playerName: "",
              handicap: 0,
              received: teamMatchPlay ? matchStrokesCount(playsOffHere(t.playingHandicap), low) : null,
              shots: matchStrokesPerHole(playsOffHere(t.playingHandicap), low, rowStrokeIndex),
              strokes: strokesFor(teamId, matchId, ""),
              pickedUp: picksOf(teamId, matchId, ""),
              writeNo: writeNoOf(teamId, matchId, ""),
            }]
          : t.members.map((m) => ({
              playerId: m.playerId,
              playerName: m.name,
              handicap: m.handicap,
              // Said, not scored on: a partner who has left the field plays off
              // nothing, and the words list who actually plays.
              playing: m.withdrawn ? null : m.playing,
              received: teamMatchPlay && !m.withdrawn ? matchStrokesCount(playsOffHere(m.playing ?? 0), low) : null,
              shots: matchStrokesPerHole(playsOffHere(m.playing ?? 0), low, rowStrokeIndex),
              strokes: strokesFor(teamId, matchId, m.playerId),
              pickedUp: picksOf(teamId, matchId, m.playerId),
              writeNo: writeNoOf(teamId, matchId, m.playerId),
            }));
      const card =
        sideOnly
          ? singleBallTeamCard(
              cardRows[0].strokes,
              rowPars,
              t.playingHandicap,
              rowStrokeIndex,
            )
          : aggregateTeamCard(
              cardRows.map((c) => ({
                playerId: c.playerId,
                strokes: c.strokes,
                // What the board takes the allowance of — see `TeamMemberView.handicapExact`.
                courseHandicap: t.members.find((m) => m.playerId === c.playerId)?.handicapExact ?? c.handicap,
                // And the strokes for tees of a higher par, as the board gives them (Rule 6.2b).
                parStrokes: t.members.find((m) => m.playerId === c.playerId)?.parStrokes ?? 0,
              })),
              rowPars,
              rowStrokeIndex,
              teamAllowance,
              effectiveCountBest(activeStage.format, activeStage.countBest),
              // The same ball the board counts — see `aggregateTeamCard`.
              activeStage.scoringBasis.trim().toLowerCase() === "gross" ? "gross" : "net",
              // And as many balls in as the board asks before it adds a hole (`ballsAHoleNeeds`).
              ballsAHoleNeeds(activeStage, t.members.length, boardRulesFor(state.event)),
            );
      rows.push({
        teamId,
        teamName: t.name,
        matchId,
        opponentName,
        playingHandicap: t.playingHandicap,
        matchLow: teamMatchPlay && matchId ? low : null,
        levelMatch: levelMatch && matchId !== "",
        // Sent only where the match is not on the round's card, and named: the scorer sees which course the holes are.
        own: onCard && onCard !== teamCard ? { name: onCard.name, pars: rowPars, strokeIndex: rowStrokeIndex, firstHole: firstHoleOf(onCard) } : undefined,
        cards: cardRows,
        grossTotal: card.grossTotal,
        netTotal: card.netTotal,
        netKnown: card.netKnown,
        played: card.played,
        matchLine: matchLineOf(matchId),
        ...concededOn(matchId),
        // Said to whoever keeps the side's card, never skipped in silence. Not in a match (the hole is conceded) and not
        // on points (the hole is worth none).
        noScore:
          teamMatchPlay || sideOnly || weekBasis(activeStage.scoringBasis, activeStage.format) === "stableford"
            ? ""
            : noSideScoreWords(
                holesWithNoSideScore(
                  cardRows.filter((c) => !t.members.find((m) => m.playerId === c.playerId)?.withdrawn),
                  holeCount,
                  effectiveCountBest(activeStage.format, activeStage.countBest),
                ).map((h) => holeNumber(h, firstHoleOf(onCard))),
              ),
      });
    };

    if (stageMatches.length > 0) {
      for (const m of stageMatches) {
        pushRow(m.teamAId, m.id, teamById.get(m.teamBId)?.name);
        pushRow(m.teamBId, m.id, teamById.get(m.teamAId)?.name);
      }
    } else {
      // No matches: a team stroke-play round, where every side returns one card
      // against the field rather than against an opponent.
      for (const t of teams) pushRow(t.id, "");
    }

    // A player sees only the sides they are on.
    //
    // Every row carries that side's running gross and net, so handing a player
    // the full set would hand them the leaderboard — including in a blind
    // event, which exists precisely to withhold it. Filtering here rather than
    // in the component because anything sent to a client component is in the
    // page source whether it is rendered or not.
    let visible = rows;
    if (!isStaff) {
      const myIds = await myPlayerIds(session.eventId, session.email);
      const mine = new Set(
        teams.filter((t) => t.members.some((m) => myIds.has(m.playerId))).map((t) => t.id),
      );
      /**
       * AND ONLY THE CARD THEY MAY SAVE. In a format where each partner keeps
       * their own card (four-ball), `saveTeamScorecard` accepts a player's own
       * card and refuses their partner's — so offering both put a card on the
       * screen that "Save scores" then rejected, after it had been filled in.
       * A side that shares one ball has one card, which either partner keeps.
       */
      visible = rows
        .filter((r) => mine.has(r.teamId))
        .map((r) => (sideOnly ? r : { ...r, cards: r.cards.filter((c) => myIds.has(c.playerId)) }));
    }

    const teamEntry = (
        <TeamEntryClient
          // This round's cards and no other's: the round is changed by a link, which keeps a screen's state.
          key={activeStage.id}
          stageId={activeStage.id}
          casual={casualRound}
          isStaff={isStaff}
          // A cup session by the name the club gave it — "Saturday foursomes" —
          // with the format beside it; any other team round by its format. And
          // its number first on a day with several rounds, which may share both.
          round={[
            state.dayRounds.length > 0 ? roundLabel(state.stages, activeStage.id) : "",
            activeStage.type === TEAM_SESSION ? roundKicker(activeStage.description, "") : "",
            activeStage.format,
          ]
            .filter(Boolean)
            .join(" · ")}
          teams={visible}
          pars={teamPars}
          strokeIndex={teamStrokeIndex}
          note={teamEntryNote(activeStage.format, activeStage.scoreInput, activeStage.scoringBasis)}
          holes={holeCount}
          firstHole={firstHoleOf(teamCard)}
          // Against an opponent, and on a stroke round where each partner plays their own ball. Never on one ball's medal card.
          pickUp={sideTakesPickUps(teamMatchPlay, sideOnly) && (!teamMatchPlay || stageMatches.length > 0)}
          meId={casualRound ? (await hostPlayerId()) : undefined}
        />
    );
    // ORGANIZER ONLY, as `clearRoundScores` is. Not once completed.
    const clears = offersClearScores({ sides: true, knockout: isKnockoutRound(activeStage.type) }) && session.viewRole === "admin" && !completedWords && teams.length > 0;
    /** Each match kept on cards, with what the committee has to do about it. Nothing on a completed tournament, which takes neither press. */
    const forTheCommittee = isStaff && !completedWords ? stageMatches.map((m) => ({ id: m.id, sides: `${nameOf(m.teamAId)} v ${nameOf(m.teamBId)}`, ...signOffOf(m, m.startHole, nameOf(m.teamAId), nameOf(m.teamBId)) })) : [];
    const toSignOff = forTheCommittee.filter((m) => m.waiting);
    const inDispute = forTheCommittee.filter((m) => m.disputed);
    const signedOff = forTheCommittee.filter((m) => m.signedOff);
    // A casual round is one screen, with the card on it. See `CasualRoundScreen`.
    if (casualRound) {
      return (
        <CasualRoundScreen
          state={state}
          email={session.email}
          isStaff={isStaff}
          courseName={resolveCourse(state.event).name || state.event.course}
        >
          {teamEntry}
        </CasualRoundScreen>
      );
    }
    // No card for a side before the round has a course: every score in it would be refused where it is stored.
    const owed = await courseOwed(activeStage.id);
    const filesHeld = await scoreFilesHeld();
    return (
      <>
        <p className="kicker">Manage</p>
        <h1 className="page-title">Score entry</h1>
        {cupNav}
        <RoundNeedsCourse needs={owed} isStaff={isStaff} />
        {/* A team round comes back as a spreadsheet as often as a medal does. */}
        {isStaff && !filesHeld && teams.length > 0 && (
          <TeamScoreImport
            stageId={activeStage.id}
            format={activeStage.format}
            holes={holeCount}
            field={teams.flatMap((t) => t.members.map((m) => ({ id: m.playerId, name: m.name })))}
            team={{ shared: sideOnly, sides: teams.map((t) => ({ id: t.id, name: t.name })) }}
          />
        )}
        {/* Above the cards: it is what somebody sent here by the Dashboard's "Review" looks for first. Each names its match. */}
        {toSignOff.length > 0 && (
          <details open={toSignOff.length <= 2} style={{ margin: "12px 0" }}>
            <summary style={{ minHeight: 44, cursor: "pointer" }}>Results awaiting approval ({toSignOff.length})</summary>
            {toSignOff.map((m) => (
              <ConfirmMatchResult key={m.id} matchId={m.id} result={m.standing} seen={m.seen} sides={m.sides} />
            ))}
          </details>
        )}
        {inDispute.length > 0 && (
          <details open style={{ margin: "12px 0" }}>
            <summary style={{ minHeight: 44, cursor: "pointer" }}>Results in dispute ({inDispute.length})</summary>
            {inDispute.map((m) =>
              session.viewRole === "admin" ? (
                <ReopenMatchResult key={m.id} matchId={m.id} result={m.standing} sides={m.sides} disputed />
              ) : (
                <p key={m.id} className="text-muted" style={{ fontSize: 13.5 }}>{m.sides}, {m.standing}. An organizer reopens it.</p>
              ),
            )}
          </details>
        )}
        {session.viewRole === "admin" && signedOff.length > 0 && (
          <details style={{ margin: "12px 0" }}>
            <summary style={{ minHeight: 44, cursor: "pointer" }}>Signed-off results ({signedOff.length})</summary>
            {signedOff.map((m) => (
              <ReopenMatchResult key={m.id} matchId={m.id} result={m.standing} sides={m.sides} />
            ))}
          </details>
        )}
        {/* Clear scores deletes results (N4): a team round had none, and the whole round's side cards, team matches, freeze
            and starts go in its one press. ONE KEY FOR IT AND THE CARDS: both keep what the page was opened with, so neither is
            ever drawn afresh beside the other's older scores (19 Dec 2026). */}
        <Fragment key={`${activeStage.id} ${clears}`}>
        {clears && (
          <TeamClearScores
            stageId={activeStage.id}
            roundLabel={roundLabel(state.stages, activeStage.id)}
            {...field}
            locked={(await scopeLockFor(session.eventId, "rounds")) !== null}
            scoresShown={scoresShown[activeStage.id] ?? []}
            {...(await clearTakes(activeStage.id))}
          />
        )}
        {owed && !owed.scored ? null : teamEntry}
        </Fragment>
        {await closingFor((m) => [nameOf(m.teamAId), nameOf(m.teamBId)], true, teamById)}
      </>
    );
  }

  // Which tees each player is rated off. Shown on the card because the shots
  // given are computed from slope and rating, and a player cannot check an
  // allocation whose inputs are invisible.
  /**
   * THE TEE THE ROUND WAS ACTUALLY SCORED FROM — not the player's record.
   *
   * This read `player.teeId` directly and stopped there, which got the
   * common cases wrong in both directions:
   *
   *   the whole field   nobody had a personal tee, so every card said
   *                     NOTHING, while `courseHandicapMap` scored them all
   *                     off the round's set. Measured on the demo data: a
   *                     venue with three rated sets, no tee configured, and
   *                     33 of 33 players silently on "Black" by
   *                     `roundTeeId`'s first-by-position fallback, with no
   *                     screen saying so.
   *
   *   a mixed field     a club championship runs championship, seniors and
   *                     ladies off three sets, and expresses that on the
   *                     FLIGHT — `Group.teeId` — precisely so it is three
   *                     decisions rather than 120. A card reading the
   *                     player's own record names the wrong set for
   *                     everybody the committee assigned by division.
   *
   *   a condition of    under the `one` policy the round's set governs
   *   competition       whatever a player's record says (Rule 6.1b), so a
   *                     stored preference is not merely unused — printing it
   *                     contradicts the committee.
   *
   * `handicapsForRound` already walks player, then flight, then the round's,
   * under the policy, through the single `teeIdFor`. It is the same function
   * the shots on this screen are computed by, so the name on the card and the
   * strokes beside it cannot disagree.
   */
  /**
   * And the ROUND's own set before the tournament's — `teeForPlay`, which
   * walks the same match -> round -> event chain the course does, and falls
   * back to the first set on the course actually being played rather than the
   * first across every venue. On a two-venue tournament the old fallback
   * priced day two off day one's slope.
   */
  const teeRows = await handicapsForRound(
    session.eventId,
    holesPlayed(activeStage?.holes),
    teeForPlay(
      await teesForEvent(session.eventId),
      { stageTeeId: activeStage?.teeId, eventDefaultTeeId: state.event.defaultTeeId },
      activeStage?.courseId ?? state.event.courseId ?? null,
    ),
    { stage: activeStage ?? null },
  );
  const teeByPlayer = new Map(teeRows.map((r) => [r.playerId, r]));
  const teeLabel = (playerId: string): string | undefined => {
    const row = teeByPlayer.get(playerId);
    if (!row?.teeName) return undefined;
    // Rated or not alongside the name: the name alone does not say why one
    // player is owed more shots than another, and an unrated set is the case
    // where the shots are simply the index.
    return row.rated ? row.teeName : `${row.teeName} — unrated`;
  };
  /** The same answer, shaped for `ScorecardTable`'s own tee line. */
  const teeFor = (playerId: string): { name: string; rated: boolean } | null => {
    const row = teeByPlayer.get(playerId);
    return row?.teeName ? { name: row.teeName, rated: row.rated } : null;
  };

  const nameById = new Map(state.players.map((p) => [p.id, p.name]));
  /** A flight's label by id — `flightLabel`, the one every board uses; "" for a carrier. */
  const flightNames = new Map(state.groups.map((g, i) => [g.id, flightLabel(g.name, i)]));
  const flightOfMatch = (groupId: string) => flightNames.get(groupId) ?? "";
  // resolveCourse falls back to a demo preset so scoring never crashes. That
  // fallback must not be *shown*: printing one course's par and stroke index
  // over a match played somewhere else is worse than showing nothing. With no
  // real course, the card renders hole numbers only.
  // Who this session *is* on the tee sheet. Staff see the whole field; a
  // player sees the matches they are in and their own card, which is also
  // exactly what the write actions will accept from them — the screen and the
  // server refusing at the same line is what makes the screen trustworthy.
  const ownIds = isStaff
    ? null
    : new Set(
        (
          await prisma.player.findMany({
            where: { eventId: session.eventId, ...byAddress(session.email) },
            select: { id: true },
          })
        ).map((r) => r.id),
      );
  const ownTeamIds = ownIds
    ? new Set(
        (
          await prisma.teamMember.findMany({
            where: { playerId: { in: [...ownIds] } },
            select: { teamId: true },
          })
        ).map((r) => r.teamId),
      )
    : null;
  const mine = (m: { playerAId: string; playerBId: string; teamAId: string; teamBId: string }) =>
    !ownIds ||
    ownIds.has(m.playerAId) ||
    ownIds.has(m.playerBId) ||
    (ownTeamIds !== null && (ownTeamIds.has(m.teamAId) || ownTeamIds.has(m.teamBId)));

  /**
   * Offered first when a venue is asked for: a card somebody at this club
   * already entered beats anything typed again from memory.
   *
   * A CASUAL ROUND READS THE PERSON'S MEMBERSHIPS, not the event's own
   * organization. A quick round belongs to the person now rather than to any
   * club, so scoping to the event's organization asks a personal one for its
   * courses and gets none — a secretary setting up a fourball at their own
   * course found the venue picker empty of it. `/match/new` has always read
   * memberships for exactly this, and the two screens disagreeing about which
   * courses exist is the split worth avoiding.
   */
  const clubLibrary = await clubCourses(
    casualRound ? await organizationIdsForPlayer(session.email) : state.event.organizationId,
    session.eventId,
  );
  // Kept only for its NAME, in the header. Every card on this screen is now
  // resolved per round, because rounds differ — see `roundCard` below.
  const course = resolveCourse(state.event);

  // A tournament can sequence more than one Round Robin round; build entry data
  // for each so staff/players can switch between them (e.g. fix Round 1 while
  // Round 2 is under way), defaulting to the active (latest) round.
  // Every round the field plays, not just the round-robin chain — a medal
  // round has no pairings but very much has cards to enter, and keying this
  // off rrStages alone made it unreachable from score entry.
  //
  // Never a cup's PAIR session: its sides are teams, so this screen — one
  // player per slot — showed "—" v "—" and scored the pair as one scratch
  // ball. Those are scored on the team screen above, reached by the session
  // links.
  //
  // Nor, for a player, a cup session whose lineup is still a draft.
  const rrStages = (state.playRounds.length ? state.playRounds : state.stages.slice(0, 1)).filter(
    (s) => !(s.type === TEAM_SESSION && needsTeams(s.format)) && (isStaff || !lineupHidden(s)),
  );

  // Tee ratings, once, for the whole screen. Needed here — not only in the
  // player-specific block further down — because the hole-by-hole card shows
  // each player's handicap strokes, and those have to be the same allocation
  // the round is actually scored with rather than a second, simpler one.
  /**
   * The tee query, the ratings map and the flight-tee lookup are all GONE.
   *
   * They existed to feed a second `courseHandicapMap` on this page — the dots
   * on the card and the number the mic speaks. Both now read
   * `state.strokeHandicapFor`, which resolves the tee, the policy, the
   * allowance, the hole count AND any frozen or overridden round handicap in
   * one place, so there is nothing left here to keep in step.
   *
   * Each of the deleted pieces was a previous fix to this same duplication —
   * the flight-tee lookup, the round's configured set, the policy argument.
   * Every one of them made the copy agree with the resolver about one more
   * thing. Deleting the copy is the version of that fix that stays fixed.
   */
  /**
   * WHICH ROUNDS' COURSE AND TEES ARE SHUT, and the sentence why — the rounds
   * rule's own map (`roundRefusalsFor`), the one `setStageCourse` reads its
   * refusal out of, so the Tees box is drawn shut rather than offered and then
   * refused (round G594-1, 10 Nov). Staff only: nobody else is shown the box.
   */
  const teeDoors = isStaff ? await roundRefusalsFor(session.eventId, { kind: "round-tees" }) : new Map<string, string>();
  /**
   * THE ROUNDS OWED THEIR COURSE (`courseOwedFact`, 23 Dec 2026), so Played at's blank says "Not set" and never names a course the
   * tournament does not. The machine's facts, request-cached: the layout's context bar read them for this draw already.
   */
  const owedItsCourse = new Set(
    isStaff && !casualRound ? ((await tournamentStatusFor(session.eventId, state.today))?.facts.courseOwed?.rounds.map((r) => r.id) ?? []) : [],
  );
  /**
   * THE KNOCKOUT AS A LIST OF TIES, for staff (cut 3, 2026-11-14): reported ties
   * first, then ties to play, then decided ones, every flight included
   * (`bracketDraws`). Read once; the knockout round below carries it.
   */
  const knockoutTies =
    isStaff && rrStages.some((s) => isKnockoutRound(s.type))
      ? await (async () => {
          const [reports, results] = await Promise.all([
            prisma.bracketReport.findMany({
              where: { eventId: session.eventId },
              orderBy: { createdAt: "asc" },
              select: { id: true, key: true, winnerId: true, result: true, reportedBy: true, reportedById: true },
            }),
            prisma.bracketWinner.findMany({ where: { eventId: session.eventId }, select: { key: true, result: true } }),
          ]);
          const nameById = new Map(state.players.map((p) => [p.id, p.name]));
          // Where the other player says that the other one won: one read more, and only while a report waits.
          const others = await otherResultsReported(session.eventId, state.timeZone, state.players, reports);
          const waiting = reports.map((r) => ({ ...r, other: others.get(r.key) }));
          const thirdPlace = thirdPlaceCard(state.matches, (id) => nameById.get(id) ?? "A player no longer in the field", !!state.brackets.draws);
          const thirdPlaceCards = thirdPlace
            ? await prisma.matchScorecard.findMany({ where: { eventId: session.eventId, matchId: thirdPlace.matchId }, select: { slot: true, strokes: true } })
            : [];
          return {
            ...scoreEntryTies(bracketDraws(state.brackets), waiting, Object.fromEntries(results.map((r) => [r.key, r.result]))),
            // The play-off for third, its own card in the list: the refusal that names it links there.
            thirdPlace: thirdPlace && { ...thirdPlace, strokes: strokesDrawn(thirdPlaceCards) },
          };
        })()
      : undefined;
  const rounds: EntryRound[] = await Promise.all(
    rrStages.map(async (stage) => {
      const holeCount = holesPlayed(stage.holes);
      /**
       * Whether this round is played off handicap — the SAME question the
       * server asks, through the same function.
       *
       * This named one format. A Nassau is a match card by every other measure
       * — `entryModeFor` routes it to this very screen, `resolveMatchEntry`
       * scores it, and the basis control offers Net on it without complaint —
       * but `netMode` was false, so the grid showed no strokes and the badge
       * read "Gross scoring". On the hole-results path the organizer then taps
       * winners decided scratch, and `saveMatchHoles` stores them verbatim: all
       * three Nassau bets settle gross in a round configured Net.
       *
       * `isNetBasis` also answers "both", which a hand-rolled `=== "net"` gets
       * wrong. A match cannot be 2 up gross and 1 down net and have been won,
       * so "both" means net for a match — `needsCourseData` already treats a
       * "both" match round as needing a card to allocate from, which is only
       * true if it is net.
       */
      const netMode = isNetBasis(stage.scoringBasis);
      const stageCourse = stage.courseId ? venueById.get(stage.courseId) ?? null : null;

      /**
       * THIS round's card, narrowed to the holes it is played over.
       *
       * The screen used to resolve one card from the event, once, outside this
       * loop, and hand the same eighteen numbers to every round. So a nine-hole
       * round printed eighteen-hole stroke indexes against a nine-hole
       * allocation base — a Playing Handicap of 7 drew four dots instead of
       * seven — and a back-nine round printed the front nine's pars, which puts
       * "to par" out too. The player's own card goes through `cardForStage` and
       * was right, so the organizer and the player were shown the same round
       * three strokes apart.
       *
       * Per round, because rounds differ: a tournament can play Saturday over
       * eighteen and Sunday over the back nine of somewhere else.
       */
      const roundCourse = courseForRound(stageCourse ?? soleVenue, state.event);
      const roundCard = roundCourse ? cardForStage(roundCourse, stage) : null;
      // What that card's distances are in, from the course the walk above chose.
      const distanceUnit = await distanceUnitFor(roundCourse, state.event.organizationId);

      // The rows Clear scores marked above, not a read of this round's own: what is drawn is what a clear may take.
      const cards = cardsOf(stage.id);
      const cardsByPlayer: Record<string, KeptHole[]> = {};
      // Each card's number, from the row its scores are read from: what the screen says it had seen when a score is pressed.
      // A player with no card yet is told what a Clear of this round left for it (`numberOfANewCard`): asked only where one is missing.
      const everyCardBegun = state.players.every((p) => cards.some((c) => c.playerId === p.id));
      const writeNoByPlayer: Record<string, number> = {
        ...(everyCardBegun ? {} : numbersLeftForPlayers(clearedOfRound(stage.id))),
        ...Object.fromEntries(cards.map((c) => [c.playerId, c.writeNo])),
      };
      // Where each card is between "written down" and "accepted". Sent so the
      // approval panel can show the split without a second round trip.
      const cardStatus: Record<string, string> = {};
      for (const c of cards) {
        try {
          // With what was said of each hole, so the committee sees a pick-up as one and can put it right (N-PK3).
          const strokes = JSON.parse(c.strokes) as (number | null)[];
          cardsByPlayer[c.playerId] = keptCard(strokes, storedPickUpMarks(c.pickUpMarks, strokes.length), strokes.length);
        } catch {
          cardsByPlayer[c.playerId] = [];
        }
        cardStatus[c.playerId] = c.status;
      }

      const stageMatchIds = state.matches.filter((m) => m.stageId === stage.id).map((m) => m.id);
      const matchCards = stageMatchIds.length
        ? await prisma.matchScorecard.findMany({ where: { eventId: session.eventId, matchId: { in: stageMatchIds } } })
        : [];
      const matchStrokesByKey: Record<string, (number | null)[]> = {};
      // Each card's number, from the row its strokes are read from: what the screen says it had seen when a score is pressed.
      const cardNumbers = new Map(matchCards.map((c) => [`${c.matchId}:${c.slot}`, c.writeNo]));
      for (const c of matchCards) {
        try {
          matchStrokesByKey[`${c.matchId}:${c.slot}`] = JSON.parse(c.strokes) as (number | null)[];
        } catch {
          matchStrokesByKey[`${c.matchId}:${c.slot}`] = [];
        }
      }

      /**
       * A TEAM CUP'S MATCHES ARE "MATCH 1, 2, 3" OF THEIR SESSION. The
       * flight-and-round label ("Flight 1 · Round 5") describes a round robin's
       * draw; a cup lineup has neither (2026-09-28). Numbered across the whole
       * session before `mine` filters it, so a player sees their match's real
       * number, not "Match 1".
       */
      // Whether the Final result form asks the Nassau's nines, asked of the round once (QS2).
      const asksNinesOf = await ninesAskedOnRound(session.eventId, stage.id);
      const cupSession = stage.type === "Team Session";
      const sessionOrder = new Map(
        state.matches
          .filter((m) => m.stageId === stage.id)
          .sort((a, b) => a.round - b.round)
          .map((m, n) => [m.id, n + 1] as const),
      );
      const stageMatches = state.matches
        .filter((m) => m.stageId === stage.id)
        .filter(mine)
        .sort((a, b) => a.round - b.round)
        .map((m) => {
          let holes: HoleResult[];
          try {
            holes = JSON.parse(m.holes) as HoleResult[];
          } catch {
            holes = new Array(holeCount).fill(null);
          }
          /**
           * match → round → event, then narrowed to the nine actually played.
           *
           * The match's own nine wins over the round's WHENEVER IT IS SET. It
           * used to be read only when the match also named its own course, on
           * the reasoning that a pairing choosing a venue also chose which half
           * of it — true, and not the only case. A pairing that plays the
           * round's course on the other nine sets `nine` and nothing else, and
           * every one of those was scored on the round's half instead. See
           * `nineForMatch`, which both this screen and the save path now share.
           */
          const matchCourse = m.courseId ? venueById.get(m.courseId) ?? null : null;
          // A tournament with exactly one venue is played there, full stop —
          // no round or match ever needs to say so. Without this the event
          // level would fall through to its legacy course fields and find
          // nothing, because the venue lives in the course library instead.
          const resolved = courseForMatch(matchCourse, stageCourse ?? soleVenue, state.event);
          const card = resolved ? cardForMatch(resolved, m, stage) : null;

          return {
            id: m.id,
            aId: m.playerAId,
            bId: m.playerBId,
            aName: nameById.get(m.playerAId) ?? "—",
            bName: nameById.get(m.playerBId) ?? "—",
            // Which match this is: its two sides, whether it was drawn again with others, and what a sentence calls it.
            sides: sidesOf(m),
            drawnAgain: !!m.drawnFrom,
            matchWord: matchWordOf(m, stage),
            /**
             * The ROUND's Playing Handicap, resolved on the server.
             *
             * These were the raw stored Handicap Index, so net match play
             * allocated strokes off a number the round does not use: no slope
             * conversion, no format allowance, and — worse — no sight of a
             * committee `override` or the `frozen` value a returned card
             * writes. The client showed four strokes where the server stored
             * six.
             *
             * That is not only a display fault here. In HOLE-RESULTS mode,
             * which is the first input this format offers, the dots decide who
             * won each hole and the winners are stored as entered and never
             * recomputed — so a wrong allocation becomes a wrong result.
             *
             * `strokeHandicapFor` is the same resolver `/me/card` and the week
             * view already use, and it also handles a nine-hole round halving
             * the index, which the client did not.
             */
            /**
             * Per MATCH, not per round, because in a league with no fixed
             * venue this pairing may have played somewhere else entirely —
             * and, since `Match.teeId`, off a different set. `matchHandicapFor`
             * falls through to the round for every match that names nothing,
             * which is almost all of them, so this is the round's answer
             * wherever the round is the answer.
             */
            aHandicap: state.matchHandicapFor(m.playerAId, m.id),
            bHandicap: state.matchHandicapFor(m.playerBId, m.id),
            // The flight's own name when the match is in a flight. A match on a
            // round's carrier — a knockout tie, a single match — is in none,
            // and was labelled "Flight 1" by falling through `?? 0`.
            groupName: flightOfMatch(m.groupId),
            round: m.round,
            label: cupSession
              ? `Match ${sessionOrder.get(m.id) ?? m.round}`
              : [flightOfMatch(m.groupId), `Round ${m.round}`].filter(Boolean).join(" · "),
            // Who conceded, so the screen can say so and offer to undo it.
            // Stored on the match and read by `resolveMatch`; until now no
            // screen carried it, so no screen could show or clear one.
            forfeitedBy: m.forfeitedBy ?? "",
            absentSide: m.absentSide,
            // And the same of one kept beneath a card that is won, in the words both sides' own cards say it in.
            concededLine: concessionLine(concessionTermsOf(stage.type, state.event), m, m.startHole, { a: nameById.get(m.playerAId) ?? "—", b: nameById.get(m.playerBId) ?? "—" }, session.viewRole === "admin" ? "desk" : "phone") ?? undefined,
            holes,
            startHole: m.wentOff,
            // A Final result rather than a card, and its nines (QS2).
            resultOnly: readResultOnly(m),
            // The entry that comes back when the scores over it are taken off: a page opened again knows it as well.
            kept: heldAs(m).kept,
            asksNines: asksNinesOf(m.holes),
            status: effectiveScoreStatus(m, allowsAutoConfirm(settings)),
            aStrokes: matchStrokesByKey[`${m.id}:A`] ?? new Array(holeCount).fill(null),
            bStrokes: matchStrokesByKey[`${m.id}:B`] ?? new Array(holeCount).fill(null),
            writeNo: m.writeNo,
            aWriteNo: cardNumbers.get(`${m.id}:A`),
            bWriteNo: cardNumbers.get(`${m.id}:B`),
            courseId: m.courseId,
            nine: m.nine,
            scoredAt: m.scoredAt ? m.scoredAt.toISOString() : null,
            enteredBy: m.enteredBy,
            confirmedBy: m.confirmedBy,
            aTee: teeLabel(m.playerAId),
            bTee: teeLabel(m.playerBId),
            // Decided here rather than in the browser, because only the server
            // can see the whole match -> round -> event chain.
            venueNeeded: needsVenue(courseMode, {
              matchCourseId: m.courseId,
              roundCourseId: stage.courseId,
              eventCourse: state.event.course,
              eventHasCard: hasCourseData(state.event),
            }),
            pars: card?.pars,
            yards: card?.yards,
            strokeIndex: card?.strokeIndex,
            courseName: card?.name,
            // The course's number for this match's first hole — 10 when the
            // pairing plays the back nine, which may not be the round's nine.
            firstHole: firstHoleOf(card),
          };
        });

      return {
        stageId: stage.id,
        // Over the whole tournament, not over `rrStages`: this counted the round
        // robins only, so a medal round earlier in the week did not move the
        // number and score entry called Round 2 "Round 1".
        label: roundLabel(state.stages, stage.id),
        format: stage.format,
        // A medal round has no opponents, so match entry has nothing to show
        // for it — and it showed "No matches yet: generate flights on the
        // Flights screen", advice that can never come true because the
        // scheduler deliberately draws no pairings for this type. The screen
        // has to know that from the round's structure, not its format name:
        // a Stroke Play Round created before this carries the schema's
        // "Match Play" default and would still be sent to the wrong entry.
        // And a cup session, whose matches are the captains' lineup: it draws
        // nothing itself, but it has matches to enter, so it opens on them.
        // And a single match once it is made (Rounds & formats says "Enter its result on Score entry"). Before that there
        // is none to enter, and "generate flights" would be the same dead end.
        drawsPairings: generatesPairings(stage.type) || stage.type === TEAM_SESSION || (stage.type === "Single Match Stage" && stageMatches.length > 0),
        cup: stage.type === TEAM_SESSION,
        // The knockout is recorded on the Bracket, and the screen says so.
        bracket: isKnockoutRound(stage.type),
        needsCourse: await courseOwed(stage.id),
        // And a round in sides on its sides' cards: the team screen above, which this one sends them to.
        inSides: needsTeams(stage.format),
        ties: isKnockoutRound(stage.type) ? knockoutTies : undefined,
        matches: stageMatches,
        netMode,
        scoreInput: stage.scoreInput,
        // How this round is won, which decides which totals its card reports.
        scoringBasis: stage.scoringBasis,
        courseId: stage.courseId ?? "",
        teeId: stage.teeId ?? "",
        teesDoor: teeDoors.get(stage.id) ?? null,
        courseOwed: owedItsCourse.has(stage.id),
        /**
         * WHAT "THE TOURNAMENT'S" TEES ARE, for the picker's inherit option.
         *
         * The picker named that option through `defaultTeeFor` — the course's
         * first rated set — and not the tournament's own choice. On the seeded
         * April Medal it read "Blue (the tournament's)" while the tournament is
         * off the Whites, so choosing it promised Blue and scored every card off
         * White. Resolved here through `teeForPlay`, the chain that prices the
         * cards, with the round's own set left out: this names what the round
         * falls back TO, which is exactly the inherit option.
         */
        inheritedTeeName: (() => {
          const v = stageCourse ?? soleVenue;
          const tees = clubLibrary.find((c) => c.id === v?.id)?.tees ?? [];
          const id = teeForPlay(tees, { eventDefaultTeeId: state.event.defaultTeeId }, v?.id ?? null);
          return tees.find((t) => t.id === id)?.name ?? "";
        })(),
        /**
         * The venue this round will actually be scored against.
         *
         * Round's own venue, then the tournament's sole one — the same order
         * `courseForMatch` falls through, resolved here so the screen reads
         * one answer rather than working it out a second time. `hasCard` is
         * the point of it: a venue can be attached to a tournament and have no
         * par or stroke index at all, which is what an import arrives as when
         * the directory's card could not be trusted.
         */
        venue: (() => {
          const v = stageCourse ?? soleVenue;
          if (!v) return null;
          return {
            name: v.name,
            courseId: v.id,
            hasCard: parseHoleArray(v.pars) !== null && parseHoleArray(v.strokeIndex) !== null,
          };
        })(),
        // S5b: course, a usable card and CHOSEN tees all decided, so Score entry may put the block under the card on a phone.
        venueSettled: (() => {
          const v = stageCourse ?? soleVenue;
          if (!v || parseHoleArray(v.pars) === null || !hasUsableIndex(v.strokeIndex)) return false;
          const sets = clubLibrary.find((c) => c.id === v.id)?.tees ?? [];
          return sets.length === 1 || sets.some((t) => t.id === stage.teeId || t.id === chosenEventTee(state.event));
        })(),
        // The card this round is scored against. Empty when no real course
        // resolves, which renders hole numbers only rather than printing some
        // other course's par over a round played elsewhere.
        card: {
          pars: roundCard?.pars ?? [],
          yards: roundCard?.yards ?? [],
          strokeIndex: roundCard?.strokeIndex ?? [],
          distanceUnit,
          // 10 on a back-nine round, so the grid heads its columns 10-18.
          firstHole: firstHoleOf(roundCard),
        },
        stroke: {
          holes: holeCount,
          stageId: stage.id,
          cardsByPlayer,
          writeNoByPlayer,
          over: skinsRoundClosed(stage, state.event),
          cardStatus,
          // What each player plays off IN THIS ROUND, from the round's own resolver (READ only): the figure the net is worked from,
          // frozen at the first card, so the picker never prints a live index beside a net worked from another (WA-5).
          playsOff: Object.fromEntries(
            (await roundHandicapsFor(session.eventId, stage.id)).flatMap((r) => (r.playing === null ? [] : [[r.playerId, r.playing] as const])),
          ),
          // Who shares a card. Entry follows the tee group; the flight is a
          // different axis and decides who you are compared against, not who
          // is standing next to you writing the scores down.
          /**
           * Staff see the draft; a player sees only what was published.
           *
           * P4 of the 2026-08-12 audit — this read the stored draw with no
           * `teeSheetPublished` check, and this screen is reachable by players
           * whenever the tournament lets them enter their own scores. So a
           * committee shuffling a draw had it on the field's phones the moment
           * they saved. An organizer needs the draft here, because grouping
           * the card is what they are doing; a player does not.
           */
          teeGroups: (() => {
            // Less anybody who missed the cut into the round: they have no card in it (`cutFieldOf`).
            const made = state.cutField(stage.id, "recorded");
            const sheet = ((isStaff || stage.teeSheetPublished ? parseTeeSheet(stage.teeSheet)?.groups : []) ?? [])
              .map((g) => ({ name: g.name, time: g.time, playerIds: g.playerIds.filter((id) => !made || made.has(id)) }))
              .filter((g) => !made || g.playerIds.length > 0);
            // A casual round has no tee sheet, and without one entry scored a
            // single player at a time. Its players are the card — see
            // `casualCardGroups`. Staff only, as the sheet's draft is.
            return sheet.length === 0 && casualRound && isStaff
              ? casualCardGroups(state.confirmed.map((p) => p.id))
              : sheet;
          })(),
          // Strokes received per hole, allocated on the server from the real
          // course handicap and this round's allowance — the same numbers the
          // scoring engine uses, so the dots on the card cannot disagree with
          // the result.
          shotsByPlayer: (() => {
            // This round's own index. It read the screen-wide eighteen-hole
            // one, so on a nine-hole round the dots were allocated against
            // indexes that do not exist on the card being drawn — the same
            // fault as the pars above, in the numbers the scorer counts.
            if (!roundCard) return {};
            /**
             * The resolver, not a rebuild of it.
             *
             * This assembled its own `courseHandicapMap` and applied the
             * allowance by hand, which agrees with the board exactly until a
             * `RoundHandicap` row exists — a committee override, or the value
             * `freezeRoundHandicaps` wrote when the first card landed, after
             * which the roster index is edited. `strokeHandicapResolver` puts
             * frozen and override ahead of the member figure; this knew
             * nothing about either.
             *
             * So the dots and the net and Stableford totals on the card a
             * scorer is signing disagreed with the leaderboard, `/me/card` and
             * the skins pot. Nothing wrong was stored — `saveScorecard` keeps
             * gross and every board recomputes net — but the card in front of
             * the person certifying it is the one document that should not
             * need reconciling afterwards.
             *
             * The match path in this same file already reads this resolver,
             * forty lines above, for exactly the reason stated there.
             */
            const out: Record<string, number[]> = {};
            for (const p of state.confirmed) {
              const playing = state.strokeHandicapFor(p.id, stage.id);
              out[p.id] = Array.from({ length: holeCount }, (_, h) =>
                holeStrokesReceived(playing, roundCard.strokeIndex[h] ?? 18, holeCount),
              );
            }
            return out;
          })(),
        },
      };
    }),
  );

  // The round chosen above — a link's, a cup player's own session, or the
  // active one — so the screen opens where the team branch would have.
  const activeIndex = Math.max(
    0,
    rounds.findIndex((r) => r.stageId === activeStage?.id),
  );

  /**
   * Who a weekly league has marked out, per round.
   *
   * The card picker listed the whole season roster with nothing to tell a
   * Tuesday's four apart from the six on the books, and opened on whichever
   * name sorted first — absent or not. A card entered against somebody who
   * told the club they could not make it reaches the week sheet and the
   * season standings, and nothing on the screen said a word about it.
   *
   * Read through `resolveAttendance` rather than the raw rows, because "out"
   * is mostly the ABSENCE of a row: under opt-in and captains a player is out
   * by saying nothing, and a reader that only knew about explicit rows would
   * mark nobody in exactly the leagues that need it most.
   *
   * Empty for every tournament that does not track attendance — there is no
   * week to be out of, and the picker stays the flat list it has always been.
   */
  const absentByStage: Record<string, string[]> = {};
  const entryAttendanceMode = settingsOf(state.event).attendanceMode as AttendanceMode;
  if (tracksPerRound(entryAttendanceMode)) {
    const explicit = await prisma.roundAttendance.findMany({
      where: { eventId: session.eventId },
    });
    const confirmedIds = state.confirmed.map((p) => p.id);
    for (const r of rounds) {
      const resolved = resolveAttendance(
        entryAttendanceMode,
        confirmedIds,
        explicit
          .filter((e) => e.stageId === r.stageId)
          .map((e) => ({ playerId: e.playerId, status: e.status, decidedBy: e.decidedBy })),
      );
      absentByStage[r.stageId] = resolved.rows
        .filter((row) => row.status === "out")
        .map((row) => row.playerId);
    }
  }

  // ── What the mic can answer ─────────────────────────────────────────────
  // Only for someone actually playing: an organizer entering the field's
  // cards has no handicap of their own to be told and no opponent to be
  // drawn against, so they get no mic rather than a row of "I can't see".
  //
  // Every number here comes from the same helpers the leaderboard and the
  // importer use. A spoken handicap that disagreed with the printed card
  // would be worse than no answer at all — it is the number someone plays
  // off without checking.
  let voice: VoiceContext | undefined;
  const myId = ownIds && ownIds.size > 0 ? [...ownIds][0] : null;
  if (myId) {
    const me = state.confirmed.find((p) => p.id === myId);
    if (me) {
      // No tee query here either: `strokeHandicapFor` has already resolved the
      // tee, the policy and the allowance, so this block needs nothing but the
      // round id. That is one fewer database round trip on every load of this
      // screen, which is incidental but not nothing.
      const handicapByRound: Record<number, number> = {};
      const opponentByRound: Record<number, string> = {};
      rrStages.forEach((stage, i) => {
        /**
         * Same resolver as the card, for the same reason.
         *
         * This is the number a player is TOLD when they ask the mic what they
         * are playing off, and it had the identical omission as the dots
         * above: a rebuilt course-handicap map with the allowance applied by
         * hand, blind to a frozen or overridden round handicap.
         *
         * The comment further up this file says a spoken handicap that
         * disagreed with the printed card "would be worse than no answer at
         * all — it is the number someone plays off without checking". Both now
         * come from the same place, so they cannot disagree.
         */
        handicapByRound[i + 1] = state.strokeHandicapFor(myId, stage.id);
        const m = state.matches.find(
          (x) => x.stageId === stage.id && (x.playerAId === myId || x.playerBId === myId),
        );
        if (m) {
          const oppId = m.playerAId === myId ? m.playerBId : m.playerAId;
          const opp = state.confirmed.find((p) => p.id === oppId);
          if (opp) opponentByRound[i + 1] = opp.name;
        }
      });
      // Position is omitted rather than guessed for a round the ordinary board
      // does not cover (D8). This feeds a spoken answer to "where am I?", and
      // a confident wrong rank is worse than "I don't have that for this
      // round" — nothing on screen qualifies it.
      // `boardStage`, because `standingRows` beside it is the BOARD's rows. This
      // asked `activeStage`, which in a mixed tournament is a different round —
      // so the gate could refuse a position for a medal the board was ranking,
      // or allow one off a format the rows were never scored by. The whole
      // point of the gate is that a confident wrong rank is worse than silence,
      // and asking about the wrong round is how it becomes one.
      // And never a place in an event whose standings the organizer keeps: said so instead (`standingsHeld`).
      const standingsHeld = !canSeeLeaderboard(settings, session.viewRole);
      const placedOn = afterItsFinal(state);
      const rows = !standingsHeld && usesStandardBoard(placedOn.boardStage?.format) ? standingRows(placedOn) : [];
      const idx = rows.findIndex((r) => r.id === myId);
      voice = {
        playerName: me.name,
        standingsHeld,
        handicapByRound,
        opponentByRound,
        // "Of" the field: a WD or DQ row on the sheet is not somebody to beat.
        position:
          idx >= 0 && rows[idx].rank > 0 ? { rank: rows[idx].rank, of: rows.filter((r) => !r.withdrew && !r.disqualified).length } : undefined,
      };
    }
  }

  const entry = (
    <EntryModes
      // The rounds' lock (PR 5b) — the one `clearRoundScores` asks (`refuseIfLocked(…, "rounds")`).
      setupLocked={(await scopeLockFor(session.eventId, "rounds")) !== null}
      filesHeld={await scoreFilesHeld()}
      // Of the rounds it draws the cards of, and no other: a clear of one it does not draw is refused whatever its buttons say.
      scoresShown={Object.fromEntries(rrStages.filter((s) => listOffersClearScores({ sides: needsTeams(s.format), knockout: isKnockoutRound(s.type) })).map((s) => [s.id, scoresShown[s.id] ?? []]))}
      paymentsRecorded={await paymentsRecorded(session.eventId)}
      // What phones sent for players they no longer keep score for, until staff have read it. The club's, and never on a casual round.
      scoresNotTaken={isStaff && !casualRound ? await scoresNotTakenFor(session.eventId) : {}}
      completedBecause={completedWords}
      meId={casualRound ? await hostPlayerId() : undefined}
      sessionNav={cupNav}
      cardScanAvailable={(await entitlementForEvent(session.eventId, "cardScan")).allowed}
      rounds={rounds}
      voice={voice}
      openCourse={courseMode === "open"}
      // "Played at" and the round's tee picker are asked here only for an open course while Score entry is shown (R12): a
      // fixed course was answered at set-up, and its tees have one home. The old screen asks as it always did.
      playedAtOnlyOpen={shown.has("scoreEntry")}
      courseLibrary={clubLibrary.map((c) => ({
        id: c.id,
        name: c.name,
        city: c.city,
        hasCard: c.hasCard,
        // Its pars, so a set typed there is judged against the card it is played on.
        pars: c.pars,
        // The sets it is played from. Carried so the open-course prompt can
        // offer a tee BOX rather than only a free-text set — a course the
        // club already has usually already has its ratings too.
        // Whole rows, because the picker defaults through `defaultTeeFor`,
        // which prefers a RATED set and needs the ratings to know which is.
        tees: c.tees,
        cardNote: c.cardNote,
      }))}
      activeIndex={activeIndex}
      players={state.confirmed
        .filter((p) => !ownIds || ownIds.has(p.id))
        // The tee each player is on, resolved through the policy and their
        // flight — see `teeFor`. Carried on the player rather than as a
        // parallel map so it cannot drift out of step with the name beside it.
        .map((p) => ({ id: p.id, name: p.name, handicap: p.handicap, handicapType: p.handicapType, handicapSource: p.handicapSource, tee: teeFor(p.id) }))}
      absentByStage={absentByStage}
      // A quick round has no field, no spreadsheet and no draw. See the prop.
      casual={casualRound}
      isStaff={isStaff}
      // Off the round's format, not the event's match/stroke flag. A skins
      // round is entered as a stroke card and a Nassau as a match card, which
      // the event-level flag has no way to express.
      defaultMode={
        activeStage ? (entryModeFor(activeStage.format) === "stroke" ? "stroke" : "match")
                    : state.event.format === "stroke" ? "stroke" : "match"
      }
      courseKnown={courseKnown}
      courseName={course.name || state.event.course}
      eventDates={state.event.dates}
      isAdmin={session.viewRole === "admin"}
      venues={venues.map((v) => ({ id: v.id, name: v.name, cardNote: pickedCardNote(v, undefined, dayAtClub) }))}
      // The club's badge at the head of the card. Same reader the console
      // header and the player's own card use, so an organizer checking a
      // returned card and the player who returned it see one club, not two.
      brand={brand}
      // Whether this tournament is played on the club's OWN course. At home the
      // club's mark heads the card; away, the course leads and the club is
      // named beneath it — a society's outing at Pebble Beach should not read
      // as though the society owns the course.
      venueIsHome={!!brand?.homeCourseId && brand.homeCourseId === (soleVenue?.id ?? "")}
    />
  );
  // A score corrected after the cut, said on the screen it was corrected on (`cutNowOf`): for the round the cut was
  // taken out of and the round it made.
  const cutNow = isStaff && !casualRound && state.event.status !== "completed" && state.playRounds.some((r) => !r.closedAt && state.cutMade(r.id)) ? await cutNowOf(session.eventId) : null;
  const entryWithClosing = (
    <>
      {cutNow && (cutNow.feederId === activeStage?.id || cutNow.nextId === activeStage?.id) && <CutOutOfStepCard cut={cutNow} filled />}
      {entry}
      {await closingFor()}
      {await cardsReturnedFor(absentByStage[activeStage?.id ?? ""] ?? [])}
    </>
  );
  // A casual round is one screen, with the card on it. See `CasualRoundScreen`.
  return casualRound ? (
    <CasualRoundScreen
      state={state}
      email={session.email}
      isStaff={isStaff}
      courseName={course.name || state.event.course}
    >
      {entry}
    </CasualRoundScreen>
  ) : (
    entryWithClosing
  );
}
