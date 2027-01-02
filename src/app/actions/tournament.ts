"use server";
import { byAddress } from "@/lib/domain/my-entry";
import { clearsConcession, deriveMatchFromItsCards, recomputeTeamMatch } from "@/lib/services/match-from-cards";
import { COURSE_REF, roundCard } from "@/lib/services/course-resolution";
import { playedOnBy } from "@/lib/services/courses";
import { eventCurrencyRefusal } from "@/lib/services/money-recorded";
import { formatDeadline, parseDeadlineIso } from "@/lib/deadline";
import { SCORE_FILE_REFUSAL } from "@/lib/domain/held-for-later";
import { leaguePlayoffsHeld, scoreFilesHeld } from "@/lib/held-doors";
import {
  CLONED_EVENT_FIELDS,
  CLONED_STAGE_FIELDS,
  CLONED_CONTEST_FIELDS,
  CLONED_SIDE_GAME_FIELDS,
  CLONED_SKINS_POT_FIELDS,
} from "@/lib/services/clone";
import { copiedCalendar } from "@/lib/domain/copy-dates";
import { asksAfterItsCourse, copiedCourse, copiedCourseFields } from "@/lib/domain/copied-course";
import { copySeasonAnswer } from "@/lib/services/copy-season";
import { organizationAccessFor } from "@/lib/services/org-access";
import { clubToday } from "@/lib/domain/club-clock";
import { newEventDefaults } from "@/lib/domain/event-defaults";
import { roundCourseHandicaps, flightTeeByPlayer, FIELD_PLAYER, TEE_CARD } from "@/lib/services/handicaps";
import { revalidatePath } from "next/cache";
import { boardChanged } from "@/lib/services/board-refresh";
import { cardRefusal } from "@/lib/domain/scorecard-parse";
import { clubCardToStore } from "@/lib/domain/club-course-card";
import { prizeStructure, prizeStructureLines } from "@/lib/domain/prize-structures";
import { looksLikeSkillPrize, onePrizeRefusal, onePrizeTickRefusal, type PrizeHolding } from "@/lib/domain/one-prize";
import { EVENT_BUSY_REFUSAL, enteredCardCount, goOnIfBusy, lockEventFirst, redrawBusy, redrawMatchSides, redrawRefusalFor, refusedIfBusy, reportBusy } from "@/lib/services/round-cards";
import type { Prisma } from "@prisma/client";
import { oneCardPerSide, sideTakesPickUps, teamEntryChoices, type TeamEntryMode } from "@/lib/domain/team-entry";
import { prisma } from "@/lib/db";
// No `createSession` or `destroySession` here on purpose: deleting a
// tournament moves the active event and must never re-sign or drop the
// session — see deleteEvent.
import { getSession, setActiveEvent } from "@/lib/auth";
import { sessionOnScreen, sessionOrRefusal } from "@/lib/services/shown-event";
import { NoSuchMatch, ScoreBeforePublish, SignedOutOfScoring, notInOpenEvent, orOtherEvent, refusalAnswer } from "@/lib/services/score-refusal";
import { asCardAnswer, LINES_AT_ONCE, scoresNotTaken, scoresNotTakenRead } from "@/lib/services/scores-not-taken";
import { leftTheFieldRefusal } from "@/lib/services/left-the-field";
import { leftTheFieldWords, notTaken, ROUND_NOT_OPEN_WORDS, ScoreRefused } from "@/lib/domain/score-refusal";
import { linkLeftTheField } from "@/lib/guest-auth";
import { screensShownForAction } from "@/lib/services/screens-shown";
import { redirect, unstable_rethrow } from "next/navigation";
import { cookies } from "next/headers";
import { AFTER_DELETE, DELETED_COOKIE, DELETED_LINE_LIFETIME, deletedLine } from "@/lib/domain/deleted-words";
import { flightsAgainWords } from "@/lib/domain/draw-readiness";
import { plural } from "@/lib/format";
import { regenerateGroupsAndSchedule, matchesTheFlightsReplace, generateCutRound, repairPlayerPairings, scoredMatchCount, roundRobinCutAfter } from "@/lib/services/regroup";
import { applyStrokeCut, applyCutLeftOwing, applyCutOwedInto, MISSED_THE_CUT_REFUSAL, recordStrokeCut, staysInTheCutAsMade, strokeCutJudged, strokeCutNotMade, strokeCutOutcomeOf, toldCutField, type CutOwed, type StrokeCutMade } from "@/lib/services/stroke-cut";
import { STAND_IN_MARK, tracksPerRound, type AttendanceMode } from "@/lib/domain/attendance";
import { isStandingsOverChoice, standingsOverAsked, standingsOverFor, standingsOverForGap } from "@/lib/domain/standings-over";
import { keepsASeason, leagueOf, standingsOverRefusal } from "@/lib/domain/league-of";
import { checkRateLimit } from "@/lib/rate-limit";
import { cleanAnnouncement, cleanAnnouncementId, cleanPinFlag, type AnnouncementField } from "@/lib/domain/announcement-post";
import { settingsOf, effectiveScoreStatus, hasAnyHole, loadEventState, loadEventStateUncached, playingStages } from "@/lib/services/tournament";
// The entry file's Tee column (E2, 22 Dec): matched here alone, and written by the Tees box's own action.
import { fileTeesFor } from "@/lib/services/entry-file-tees";
import { chosenWhileImporting, FILE_TEE_LINE, fileTeeCheck, inFieldTeeCheck, matchFileTee } from "@/lib/domain/entry-file-tees";
import { setPlayerTee } from "@/app/actions/courses";
import { myPlayerIds, myPlayerIdsFor } from "@/lib/services/me";
import { guestActorFor } from "@/lib/player-viewer";
import type { GuestIdentity } from "@/lib/domain/player-link";
import { attestMatch, matchSidesOf, ruleFrom } from "@/lib/services/attestation";
import { groupLeftShort, parseTeeSheet, shortGroupLine } from "@/lib/domain/tee-sheet";
import { resultsLine } from "@/lib/domain/field-change";
import { publishedFoursomes, mayWriteCard } from "@/lib/domain/group-entry";

/**
 * The acting PLAYER's id, or "" when staff entered the score.
 *
 * Empty for staff is correct rather than a gap: an organizer is not in the
 * scoring group, so they were never a candidate to attest and excluding them
 * changes nothing. Resolved through `myPlayerIds`, the same reader the card
 * screen and the score-write guard use, so "which player am I" has one answer.
 */
async function authorPlayerId(eventId: string, session: ScoreActor | null): Promise<string> {
  if (!session || session.role !== "player") return "";
  // A Set, not an array — and normally of one. A person entered twice in the
  // same tournament is the rare case, and either id identifies the author well
  // enough for the only question asked of it: "was this you?".
  const [first] = await myPlayerIdsFor(session, eventId);
  return first ?? "";
}
import {
  mayReportPartialCard,
  allowsAutoConfirm,
  type TournamentSettings,
} from "@/lib/tournament-settings";
import type { Session } from "@/lib/auth";

/** Who writes a score: an account session, or a guest's player link wearing its shape (J39/J40). */
type ScoreActor = Session & { guest?: GuestIdentity | null };
import { clubNameClash, currencyForEvent, formattingForEvent, golfTermsForEvent, organizationForNewEvent, settingsForNewEvent } from "@/lib/services/organization";
import { clubExistsQuestion } from "@/lib/domain/org-name-match";
import { orgProfile } from "@/lib/domain/org-profile";
import { accessibleEvents, effectiveAccess } from "@/lib/services/access";
import { SECURE_COOKIES } from "@/lib/secure-cookies";
import { fieldCapFor, seatRefusalFor } from "@/lib/services/limits";
import { allowanceOfEvent, changeWithinLimit, createWithinLimit, longEventRefusal } from "@/lib/services/event-limit";
import { wipesOnCloseFor } from "@/lib/services/close-terms";
import { parRoundWindowRefusal } from "@/lib/services/round-window";
import { WIPE_ON_CLOSE, roundWindowRefusal, closesAtOnComplete, parDeletionBegins, reopenRefusal, wipesOnClose } from "@/lib/domain/close-terms";
import { dayAtClubForEvent, clubDayForEvent, todayForEvent } from "@/lib/services/club-clock";
import { entriesChange } from "@/lib/registration";
import { parseSetupAnswers, draftFromAnswers } from "@/lib/domain/setup-questions";
import { createAnswersRefusal, createDraft, createTeesRefusal, startingPoint, type CreateAnswers, type CreateDraft } from "@/lib/domain/create-answers";
import { createContextsFor } from "@/lib/services/create-contexts";
import { keepStandingTees } from "@/lib/services/standing-tees";
import type { Where } from "@/lib/domain/event-where";
import { markCourseCardChecked } from "@/lib/services/course-card-checked";
import { tournamentNameRefusal, nameOrFree, withNameBackstop } from "@/lib/services/tournament-name";
import { holdsItsName, UNNAMED_TOURNAMENT } from "@/lib/domain/tournament-name";
import { generateShareToken } from "@/lib/codes";
import { templateFor, type TemplateRound } from "@/lib/tournament-templates";
import { defaultFormatFor } from "@/lib/side-style";
import { carriedForm, formatFitsRound, naturalFormatFor, newRoundBasis } from "@/lib/domain/round-choices";
import { PAIRS_KNOCKOUT_REFUSAL, isPairsKnockout, pairsDrawRefusal, roundShapeMismatch } from "@/lib/domain/round-shape";
import { cleanIsoDate, dueBeforePlayed, roundDates, planSeasonDates, proposedRoundDays } from "@/lib/domain/round-dates";
import { certificateSays, certifiedByAFile, isPartnerCardSigned, filledHoles, SIGNED_PARTNER_REFUSAL, underAFlag, type CardOpens } from "@/lib/domain/card-approval";
import {
  reviewCards,
  needsAttention,
  shownCard,
  isShownCard,
  strokesAsShown,
  changedSinceShownWords,
  cardChangedDuringImportWords,
  CARD_CHANGED_WHILE_APPROVING,
  CARD_CHANGED_WHILE_REOPENING,
  type ShownCard,
} from "@/lib/domain/card-review";
import { cleanHoleResults, cleanStartingCards, cleanStrokes, isStroke, strokeFault } from "@/lib/domain/score-payload";
import { cardRevision, overwritesUnseenFromAll, unanchoredMatchSave, MATCH_CHANGED_ELSEWHERE, MAX_STARTING_CARDS, SIGNED_OFF_MATCH_REFUSAL } from "@/lib/domain/pending-card";
import { fileMatchSideCard, writeMatchSideCard } from "@/lib/services/match-side-card";
import { ROW_HELD, concessionUnder, heldAs, keptUnder, putBack, rulingOnTappedHoles, type HeldMatch } from "@/lib/domain/entry-under";
import {
  APPROVED_FROM_AN_OLDER_PAGE,
  MATCH_STANDS,
  NOT_FINISHED_TO_DISPUTE,
  RESULT_STANDS_MEANWHILE,
  asRead,
  notFinishedToConfirm,
  resultInWords,
  sawThisResult,
  saysWhatItWasShown,
  shownMatches,
  type LeftOut,
  type SeenResult,
  type ShownResult,
  type StrokesSeen,
} from "@/lib/domain/match-started-from";
import { deskIsAsked, holesChangedLines, holesInWords, resultChangedLine, type ConfirmedUnseen } from "@/lib/domain/confirmation-seen";
import { confirmedUnseen, recordConfirmationOff } from "@/lib/services/confirmation-seen";
import { CardChangedMeanwhile, cardsOnTheMatch, enteredAgain, heldMatch, judgedMeanwhile, pressesOnTheCards, takeCardsOff, whyLeftOut, whyNotCleared, whyNotJudged, type StandingMatch } from "@/lib/services/match-started-from";
import { markKnockoutScoreDay, markScoreDay } from "@/lib/services/score-day";
import { cellsOfRow, sentCells, writeTeamCard } from "@/lib/services/team-card-write";
import { FINAL_RESULT_ELSEWHERE, blanksOverAReplacedResult, storedHoles, tapsInOrder, writeTappedHoles } from "@/lib/services/tapped-holes-write";
import { cardsInOverConcession, concessionBeneath, concessionTerms, concessionThroughAPress, overTheConcession, recordConcession } from "@/lib/services/concession-kept";
import { clearArgumentsInPlace, pressArgumentsInPlace, resultArgumentsInPlace } from "@/lib/domain/arguments-in-place";
import { cardKey, ordered, readSends, sendsAfter, sendsColumn, type OrderAnswer } from "@/lib/domain/save-order";
import {
  blankCardFrom,
  cardsLeaveTheirNumber,
  clearedWithItsRound,
  firstHoleOf,
  JUDGED_AT_MOST,
  keepThePress,
  matchInOrder,
  namedNotIn,
  namedOwn,
  nobodyWroteOn,
  numberOfAMatchClear,
  onlyAPressCame,
  orderOfANewCard,
  overThePresses,
  pageOf,
  pressInOrder,
  stampsOfTheClub,
  stampsOfTheClubsFirst,
  stillInOrder,
  writerOf,
} from "@/lib/services/save-order";
import { outOfDateWords, type CardCell } from "@/lib/domain/card-write";
import { cardCells, marksAfterWrite, pickUpMarksColumn, storedPickUpMarks, type PickUpMark } from "@/lib/domain/pick-up-mark";
import { writeScorecard, cellsInOrder, certifyCard, flagCard, CardChangedBeforeSigning, assertSignsCards, assertRoundOpen, nameForTheRecord, roundClosedRefusal, storedCard, type CardAtTheClub, type SaveCardResult } from "@/lib/services/scorecard-write";
import { flightLabel } from "@/lib/domain/flight-label";
import { carryPrizeLines, renameFlightAndPrizes, takeOffLinesOfFlightsGone } from "@/lib/services/prize-lines-follow-a-flight";
import { prizeNamesNow } from "@/lib/services/prize-names";
import { NO_NAMES, prizeLinesRecorded, prizeLinesSaid, prizeRemovedWords, type PrizeLinesMoved } from "@/lib/domain/prize-line";
import {
  freezeRoundHandicaps,
  handicapsFollowAgain,
  roundHandicapRows,
  roundHasReturnedCard,
  SIDE_WRITE_TRANSACTION,
} from "@/lib/services/round-handicap";
import { cardOfRow, scoreWrite, sideStartsAgain, sidesLeftWithoutACardStartAgain, type ScoreDb } from "@/lib/services/side-in-round";
import {
  acceptsHandicapChange,
  isReturnedCard,
  FROZEN_HANDICAP_REFUSAL,
} from "@/lib/domain/round-handicap";
import { playingHandicapInRound, roundAsFormat, sidesOfRound } from "@/lib/round-allowance";
import { cutCannotBeMade, cutGaveOutCards, cutsMadeAfter, hasAnyStroke } from "@/lib/domain/cut-ready";
import { SCORES_CHANGED_SINCE, SCORES_NOT_NAMED, clearedTally, cutMadeRefusal, finishedRefusal, noResult, signedOffRefusal } from "@/lib/domain/clear-scores";
import { holdScores, readScoresShown, scoreMarks, type ScoresWhere } from "@/lib/services/scores-shown";
import { CARD_REOPENED, CONCESSION_RECORDED, CONCESSION_TAKEN_BACK, SCORE_CORRECTED, SCORES_CLEARED, MATCH_CLEARED, MATCH_REOPENED, ROUND_HAS_A_WINNER, TIE_TAKEN_BACK, TOURNAMENT_REOPENED, roundReopened } from "@/lib/domain/confirm-again";
import { actorName, resultsUnderAwards, scoredAwardsStand, takeBackAwards, takeBackAwardsIfChanged, takeBackAwardsWith } from "@/lib/services/confirm-again";
import { isTournamentShape, isMatch, type TournamentShape } from "@/lib/tournament-shape";
import { scoringForNewRound, eventAnswerNow, roundsToMoveWith, roundScoring, isScoreKeeping, isEndCheck, entryRefusalFor } from "@/lib/domain/round-scoring";
import { assertOwnMatch, matchNotHere, playerRoundRefusal } from "@/lib/services/match-membership";
import { keeperGate, playersWhoEntered } from "@/lib/services/group-keeping";
import { QUICK_ROUND_MAX_PLAYERS } from "@/lib/domain/quick-match";
import { grantPlayerAccounts, syncPlayerAccount, revokePlayerAccount } from "@/lib/services/player-access";
import { notifyFieldChange } from "@/lib/services/field-notify";
import { drainWaitlist, fieldLimitFor, promoteFromWaitlist } from "@/lib/services/waitlist";
import { withEventIntakeLock } from "@/lib/services/intake-lock";
import { closedRoundsMissedBy, fieldFactsFor, fieldRefusal, fieldVerdictFor } from "@/lib/services/field-change";
import { reserveWords, unplacedWords, warnWords, type FieldWarn } from "@/lib/domain/field-change";
import { concessionRefusal, storedMatchIsOver } from "@/lib/domain/match";
import { hasLeftTheField, LEFT_THE_FIELD } from "@/lib/domain/left-the-field";
import { parseCsv, fileRefusal, csvRowsRefusal, runsOnLines, linesNotPeople, peopleIn, unusedHeadings, columnHolds, type LinesNotPeople, hasNameColumn, cell, saidCell, handicapCell, doubledColumns, commaInHandicap, type CsvTable } from "@/lib/csv";
import { besideOnPlan, namedLines, planCsvSignups, readChoices, settledPlan, tooManyOfOneName, maskEmail, maskHandicapId, type NamedLines, type SignupFacts, type SignupRowPlan } from "@/lib/domain/csv-signups";
import { GUEST, MEMBER, CODES_TURNED_ON, isGuest, readStanding, type EntryStanding, type StandingCheck } from "@/lib/domain/entry-standing";
import { besideOneSay, commaHandicapsSay, commaLine, inOneLine, lineSaid, linesSaid, noMemberSay, NOTES_NOT_KEPT, runsOnSay, tallyNames, type BesideOne, type CommaLine, type LineSaid, type LinesSaid, type NameLines } from "@/lib/domain/left-out-words";
import { HANDICAP_ID_MAX, addressKey, heldIdWords, idKey, keepsHisPlace, leavesTheNameFree, namesakeInFieldWords, onMembers, personKey, sameEntrant, sameNameAndId, type OnMembers } from "@/lib/domain/entry-member";
import { cloneSingleMatchRule, parseSingleMatchRule, singleMatchRuleRefusal } from "@/lib/domain/single-match";
import { singleMatchFor, type SingleMatchView } from "@/lib/services/single-match";
import { resolveThirdPlace, THIRD_PLACE_IN_FLIGHTS, THIRD_PLACE_LABEL } from "@/lib/domain/third-place";
import { looksLikePhone } from "@/lib/domain/registration-intake";
import {
  EMAIL_REFUSAL,
  isEmailAddress,
  nameRefusal,
  PERSON_NAME_MAX,
  PHONE_MAX,
  PLACE_MAX,
  TITLE_MAX,
} from "@/lib/domain/typed-limits";
import {
  PRIZE_CATEGORY_BLANK,
  PRIZE_CATEGORY_MAX,
  PRIZE_DETAIL_MAX,
  prizeAmountRefusal,
} from "@/lib/domain/prize-amount";
import { indexRefusal, indexLabel, indexFigure } from "@/lib/domain/handicap-label";
import { figurePayload } from "@/lib/domain/guest-entry";
import { figureRefusal } from "@/lib/domain/committee-figure";
import { ensureRegistrationCode, drawRegistrationCode } from "@/lib/services/guest-entry";
import { formatAccessCode } from "@/lib/code-format";
import { phoneRequiredFor, PLANS } from "@/lib/plans";
import { STAGE_DESCRIPTIONS, isStageType, isHeadToHead, isPlayingRound, isKnockoutRound, KNOCKOUT_STAGE_TYPES, MAX_ROUNDS_AT_ONCE } from "@/lib/stage-types";
import { randomUUID } from "node:crypto";
import { isCupSession, lineupHidden, LINEUP_HIDDEN, keepsConcession, type CupFormatAsk } from "@/lib/domain/cup-lineup";
import { changeCupFormat, changeRoundHoles, cupLineupHoldsFlights, cupMoveRefusal, leftInLineup } from "@/lib/services/cup-lineup";
import { matchKeptBy, keptByScoreInput } from "@/lib/domain/match-kept-by";
import { keptByRefusal } from "@/lib/services/match-kept-by";
import { roundLabel, roundKicker, roundInWords } from "@/lib/domain/round-label";
import { withdrawEntry, launchedForWithdrawal } from "@/lib/services/playing-history";
// Launch, Complete, Reopen, play and closing a round ask the state machine (PR 4).
import { roundCloseCheck, statusRequestOf, type WayOut } from "@/lib/domain/tournament-status";
import { courseNotChosenRefusal, noteRoundsScoredWithNoCourse } from "@/lib/services/course-not-chosen";
import { cardCorrectorIn, cardsBefore, CourseNotSaved, detailsAnswer, leftWithNoCard, typedCardAnswer } from "@/lib/services/course-after-scores";
import { tournamentRead } from "@/lib/services/tournament-read";
import { DETAILS_COMPLETED, courseJustRemovedFor } from "@/lib/domain/course-after-scores-words";
import { playRefusedBecause, tournamentStatusNow, refuseIfLocked, refuseIfCompleted, refuseScoreWriteIfCompleted, refuseIfAddingARoundIsLocked } from "@/lib/services/tournament-status";
import { prizeAwardRefusal, prizeAwardWhenOf } from "@/lib/domain/prize-award";
import { lockFactsFor } from "@/lib/services/tournament-facts";
import { publishToPlayersNow } from "@/lib/services/publish-to-players";
import {
  locksFor,
  correctionRefusal,
  correctionReasonRefusal,
  correctionOpenedLine,
  correctionClosedLine,
  openCorrectionOf,
  LOCK_SCOPES,
  type LockScope,
  type ScopeLock,
} from "@/lib/domain/tournament-status";
import { endOfClubDay } from "@/lib/domain/club-clock";
import { agreedToClose, closeAsks } from "@/lib/domain/check-cards";
import { zoneOfEvent } from "@/lib/services/club-clock";
import { scoreReachedTheRound } from "@/lib/services/casual-day";
import { ROUND_DELETED_LINE } from "@/lib/domain/round-gone";
import { roundCloseFactsFor, roundsWithResultIn, tournamentStatusUnderLock, type LockDb } from "@/lib/services/tournament-facts";
import { basisFor, isStablefordFormat } from "@/lib/domain/week-basis";
import { flightDefaultFor, followFlightDefault } from "@/lib/services/flight-default";
import { bracketDraws, tieByKey, marginWords } from "@/lib/domain/my-tie";
import { cleanPlayBy, resultLine, tieStillHolds } from "@/lib/domain/knockout-play-by";
import { copiedBestBallTerms } from "@/lib/domain/best-ball-at-change";
import { playedRounds } from "@/lib/services/best-ball-at-change";
import {
  planWithPlayerAdded,
  isFlightCriterion,
  planWithPlayerMoved,
  parseFlightPlan,
  planFlights,
  planRenamed,
  planReseeded,
  serializeFlightPlan,
  type FlightPlan,
  type FlightPlanResult,
} from "@/lib/domain/bracket-flights";
import { closedWithoutAsking, NOBODY_PLAYED_THAT_TIE, reportsHoldWords, tieHadNoMatch, type DrawAsked } from "@/lib/domain/bracket";
import { knockoutSetupPlace } from "@/lib/domain/draw-sections";
import { asDrawn, asThePageShowed, cleanReportShowed, cleanSeen, cleanShowed, drawnAsSeen, sidesOf, STAMPED, stillThisDraw, type ReportShown, type Sides } from "@/lib/domain/drawn-as-seen";
import { ClubNotTold, DRAWN_ROW, fileCardsForAnOldPair, fileRowDrawnAgain, forThisDraw, noSuchMatchAnswer, OLD_PAIR_READ, type DrawnAgainRefusal, type HeldPress } from "@/lib/services/drawn-again";
import type { WhoGoesThrough } from "@/lib/services/who-goes-through";
// The boundary's one margin rule — a player's report and the console's result
// box keep the same text.
import { cleanMargin } from "@/lib/domain/score-payload";
import { isPlayKind } from "@/lib/domain/play-kind";
import { orgSetupState } from "@/lib/domain/org-setup";
import { organizationWasNamed } from "@/lib/org-naming";
import { cleanMatchTiebreakers, OFFERED_MATCH_TIEBREAKS } from "@/lib/domain/match-tiebreak";
import { isCutScope, cutTieRuleOf, cutTieDecisionsOf } from "@/lib/domain/cut";
import { blanksKeepSaved, cardsLeftAloneWords, importShapesFor, isStrokeShape, noHolesWords, notScoresWords, type ScoreImportShape } from "@/lib/domain/score-import";
import { upsertMember, memberGender, membersInTheEvent, organizationIdForEvent, MEMBER_HELD, type HeldMember } from "@/lib/services/roster";
import { membersAlreadyIn } from "@/lib/domain/roster-link";
import { placementOnApproval, parseHandicapInput, saidHandicapType } from "@/lib/domain/registration-intake";
import { indexKind, kindOfFigure, saidKind, storedIndex } from "@/lib/domain/stored-index";
import { flightEntrants } from "@/lib/services/bracket-flights-props";
import {
  marginRefusal,
  marginToHoles,
  matchIsOver,
  isTiebreakerKey,
  isBracketMode,
  holeStrokesReceived,
  allocationHoles,
  drawWordsForTheRecord,
  tieNotReady,
  FORMATION_RULES,
} from "@/lib/domain";
import type { FormationRule, HoleResult } from "@/lib/domain";
import { NO_NINES, readResultOnly, resultOnlyColumn } from "@/lib/domain/result-only";
import { concessionReplaced, finalResultWrite, landedMeanwhile, leftAsConceded, overConcession } from "@/lib/services/final-result";
import { standsOverAWonCard } from "@/lib/domain/concession-kept";
import { concessionStands, pressedBy } from "@/lib/domain/concession-stands";
import { FORMAT_NAMES } from "@/lib/formats";
import { isLeaguePointsSystem, LEAGUE_CUT_REFUSAL } from "@/lib/domain/league-meeting";
import { findFormat, inputChoices, isPlayable, lookupFormat, needsTeams } from "@/lib/formats";
import type { MatchEntryMode } from "@/lib/domain/match-entry";
import { holesPlayed } from "@/lib/domain/handicap";
import { firstHoleForRound } from "@/lib/domain/hole-number";
import { drawnForAnother, type DrawnFor } from "@/lib/domain/card-drawn-for";
import { asTheClubHadIt, changedSince, ninesOnIt, refusedOver, resultOver, stoodInstead, type ResultSaved } from "@/lib/domain/result-over-holes";
import type { RefusalMarks } from "@/lib/domain/match-card-base";
import { logAudit, roundWordsFor } from "@/lib/services/action-shared";
import { acrossRoundsRefusal, afterTermChange, beforeTermChange, roundRefusal, roundVerdictFor } from "@/lib/services/round-change";
import { filesMatches, goesWithItWords, redrawWords, SCHEDULES_WORDS } from "@/lib/domain/round-change";
import { purgeEvent, purgeRound } from "@/lib/services/purge";
import { roundAddedNeedsACard, scoreReader } from "@/lib/domain/round-without-a-course";
import { cardStopsTheChange, roundsMissingCards } from "@/lib/services/round-card-lines";
import { ROUND_TERMS, roundChangedMeanwhile } from "@/lib/services/round-as-read";
import { archiveRefusalFor, archiveRefusalOf, assertEventWritable } from "@/lib/services/club-archive";
import { holesChanged } from "@/lib/domain/card-correction";
import { isFinished, isLaunched } from "@/lib/domain/lifecycle-state";
import { SUSPENSION_ENDED_BY_COMPLETING } from "@/lib/domain/play-status";
import { notifyRoundsMoved } from "@/lib/services/round-moved-notify";
import { carrierNamesFor, matchCarrierGroup } from "@/lib/services/match-carrier";
import { playsInMatch } from "@/lib/services/match-access";
import { ensureRoundCodes, codesOnForAnEntryWithoutEmail } from "@/lib/services/round-codes";
import { isSupportedLocale, formatDayRange, resolveLocale } from "@/lib/domain/locale";
import { isCurrencyCode, minorUnitDigits, money as moneyWords } from "@/lib/domain/money-format";
import {
  changedElsewhere,
  changedLookAgain,
  choseOverUnseen,
  clearedOverUnseen,
  indexKindWords,
  indexWithKind,
  keptSentence,
  lookAgain,
  plainFigure,
  sameFigure,
  savedKeeping,
  typedOverUnseen,
  type Saw,
  type SeenFact,
} from "@/lib/domain/seen-figure";
import { onlyWritten, pressAsSeen, sawOf, seenOf } from "@/lib/services/seen-press";
import { pointsProblem } from "@/lib/domain/points-problem";
import { resultsTheRepairDiscards } from "@/lib/services/regroup";
import { divisionFollowsTheCut, forgetTableCutsFrom } from "@/lib/services/cut-record";
import { cardOnOtherTeesWords, PLACEMENT_WOULD_DISCARD, placementChangesTee, type FieldChange } from "@/lib/domain/field-change";
import { teeForPlay } from "@/lib/services/handicaps";
import { matchStartsFor } from "@/lib/services/match-start";
import { ladiesTeeFor, ladiesTeeOn } from "@/lib/domain/handicap";
import { LAUNCH_WORDS } from "@/lib/domain/launch-words";
import { OTHER_EVENT_WORDS, oldScreenWords } from "@/lib/domain/shown-event";
import { oneId } from "@/lib/domain/one-id";
import { eventDaysToSave, type KeptDays } from "@/lib/services/event-days";

/**
 * Primary Organizer only (admin) — critical config and access control.
 *
 * Both staff gates refuse a tournament in a lapsed club's read-only archive
 * (`assertEventWritable`, 2026-10-21): every staff action in this file passes
 * through one of them, so none can change an archived tournament by forgetting.
 */
async function requireAdminEvent(): Promise<string> {
  const session = await sessionOnScreen();
  if (!session) throw new Error("Not authenticated");
  if (session.role !== "admin") throw new Error("Organizer access required");
  await assertEventWritable(session.eventId);
  return session.eventId;
}

/**
 * The admin gate for a press that says its refusals. An archived tournament's refusal comes back as
 * words to show beside the button, not as a thrown error a production build blanks.
 */
async function adminEventOrRefusal(): Promise<{ eventId: string } | { refused: string }> {
  try {
    return { eventId: await requireAdminEvent() };
  } catch (e) {
    const refused = archiveRefusalOf(e);
    if (refused) return { refused };
    throw e;
  }
}

/**
 * THE ORGANIZER'S GATE FOR A PRESS ON THE TOURNAMENT ON SCREEN: the three presses on "On this event" (add,
 * change a role, remove; B179, B184) and the status moves, Complete and Reopen (F2). The press says which
 * tournament its screen shows, and is refused in WORDS, said beside the press rather than thrown into the
 * error screen (S-O2), when that is not the one the session resolves to, or when the person is not its
 * Organizer (`staleRoleWords`, the press's own sentence). Anyone with no session is still thrown: that is
 * not a press.
 */
const ACCESS_STALE_WORDS = "Only an Organizer can change who has access to this tournament.";
/** What Complete or Reopen says to somebody who is not the Organizer of the tournament on screen (F2). */
const STATUS_STALE_WORDS = "Only an Organizer can complete or reopen this tournament.";
/**
 * What a press says when the screen it came from shows a different tournament from the one the session now
 * resolves to (B184): somebody removed from the tournament on screen whose active-event cookie still names it
 * is quietly resolved to another they can reach, and a second tab that switched tournament moves the cookie
 * under the first (F2). Names no id, club or tournament. The same words as every other press (`domain/shown-event.ts`): since
 * 12 Dec 2026 the gates below ask for all of them, and these four also say the event themselves.
 */
const ACCESS_WRONG_EVENT_WORDS = OTHER_EVENT_WORDS;
async function adminForPress(shownEventId: unknown, staleRoleWords: string): Promise<{ eventId: string } | { error: string }> {
  const session = await getSession();
  if (!session) throw new Error("Not authenticated");
  // A "use server" export is a public endpoint: anything but a non-empty string is refused the same way, and
  // the refusal comes BEFORE any read or write.
  if (typeof shownEventId !== "string" || !shownEventId || shownEventId !== session.eventId) {
    return { error: ACCESS_WRONG_EVENT_WORDS };
  }
  if (session.role !== "admin") return { error: staleRoleWords };
  try {
    // requireAdminEvent reads the session again (uncached): the tournament it answers is the one every write
    // below is scoped to, so it too must be the one on screen (B184 gate 1, should-fix).
    const eventId = await requireAdminEvent();
    if (eventId !== shownEventId) return { error: ACCESS_WRONG_EVENT_WORDS };
    return { eventId };
  } catch (e) {
    const refused = archiveRefusalOf(e);
    if (refused) return { error: refused };
    throw e;
  }
}

/**
 * The staff gate for a press that says its refusals. An archived tournament's
 * refusal comes back as words to show where the press was, never thrown into
 * the error screen ("This screen didn't load").
 */
async function staffEventOrRefusal(): Promise<{ eventId: string } | { refused: string }> {
  try {
    return { eventId: await requireStaffEvent() };
  } catch (e) {
    const refused = archiveRefusalOf(e);
    if (refused) return { refused };
    throw e;
  }
}

/** An assistant has no course library, so words that send somebody to it send him to an Organizer (`cardStopsTheChange`). */
async function pressedByAnAssistant(): Promise<boolean> {
  return (await getSession())?.role === "assistant";
}

/** Organizer or Assistant Organizer — operational tasks. */
async function requireStaffEvent(): Promise<string> {
  const session = await sessionOnScreen();
  if (!session) throw new Error("Not authenticated");
  if (session.role !== "admin" && session.role !== "assistant") {
    throw new Error("Organizer access required");
  }
  await assertEventWritable(session.eventId);
  return session.eventId;
}

/**
 * Score entry, gated on the tournament's own rules.
 *
 * Staff always pass. A player passes only where the organizer has allowed
 * self-reporting — and this is the check that matters, because hiding the
 * entry screen in the sidebar stops nobody from calling the action directly.
 */
async function requireScoreEntry(
  scoped?: ScoreActor,
): Promise<{ eventId: string; session: ScoreActor; settings: TournamentSettings }> {
  const session = scoped ?? (await getSession());
  if (!session) throw new SignedOutOfScoring();
  const event = await prisma.event.findUnique({ where: { id: session.eventId } });
  if (!event) throw new ScoreRefused(ROUND_NOT_OPEN_WORDS);
  // The open event's own reason, unless the screen shows another: then that is the reason (`orOtherEvent`). A card's round names its event.
  const because = async (refusal: Error) => (scoped ? refusal : orOtherEvent(session.eventId, refusal));
  const settings = settingsOf(event);
  // The one gate (`entryRefusalFor`), asked of the tournament here; a round
  // the organizer keeps from paper cards is refused where the round is known
  // (`assertOwnMatch`, `assertMayKeepCard`).
  const entryRefused = entryRefusalFor(settings, session.role, null);
  if (entryRefused) throw await because(new ScoreRefused(entryRefused));
  /**
   * AND THE TOURNAMENT HAS TO HAVE STARTED.
   *
   * Launch is the transition from setting up to playing, and it gated nothing
   * — a tournament left in draft played a whole round with only a banner on
   * the dashboard to say its status was out of date.
   *
   * Here rather than in each of the nine callers, which is the same reasoning
   * `isManualFormat` earned its entry in CLAUDE.md for: a guard you must
   * remember to call is a guard that will be forgotten.
   *
   * It cannot strand the certify and dispute paths below, which need a card to
   * act on — a card existing is itself a result, so `playRefusal` returns null
   * for them. And staff hold the remedy: the refusal names it, and launching
   * is theirs to do. The machine's refusal (`refusals.play`, PR 4).
   */
  const notStarted = await playRefusedBecause(session.eventId);
  // S2: thrown with a digest that survives a production build, so the scoring screen says why (`scoreRefusalWords`).
  if (notStarted) throw await because(new ScoreBeforePublish(notStarted));
  /**
   * AND NOT IN A LAPSED CLUB'S ARCHIVE: an unfinished tournament there is
   * paused where it stands (2026-10-21). Here, for the same reason as the
   * launch check above — every door into scoring passes through this.
   */
  const archived = await archiveRefusalFor(session.eventId, session.role === "player" ? "player" : "organizer");
  if (archived) throw await because(new ScoreRefused(archived));
  /**
   * A CASUAL ROUND'S DAY RUNS FROM ITS LAST SCORE (P2, 22 Dec 2026). Every door into scoring passes here, so every score
   * that reaches the club gives its round a full day from now — before it is written (`scoreReachedTheRound`).
   */
  if (event.expiresAt) await scoreReachedTheRound(event.id, new Date());
  return { eventId: session.eventId, session, settings };
}

/**
 * A SAVE FOR A ROUND THE SWEEP ALREADY TOOK (`round-gone.ts`; Golf Product Lead, 22 Dec 2026): the round's row is gone,
 * and so is the event the phone had open (`openEventDeleted`, or no such event at all). Both, so a match a draw made
 * again, or a round taken out of a tournament that is still there, is never told the casual round's words. Answered
 * `ok: false` in the score pad's words, never thrown: the phone takes it as final.
 */
async function roundSweptUnder(row: "stage" | "match", id: unknown): Promise<boolean> {
  if (typeof id !== "string" || !id) return false;
  const there =
    row === "stage"
      ? await prisma.stage.findUnique({ where: { id }, select: { id: true } })
      : await prisma.match.findUnique({ where: { id }, select: { id: true } });
  if (there) return false;
  const session = await getSession();
  if (!session) return false;
  if (session.openEventDeleted) return true;
  return !session.eventId || !(await prisma.event.findUnique({ where: { id: session.eventId }, select: { id: true } }));
}

/**
 * SCORE ENTRY FOR THE TOURNAMENT A CARD BELONGS TO, not the one last opened.
 *
 * Found by the player-side audit of 2026-09-19. The session's tournament is
 * whichever the switcher chose most recently, and it is one cookie for every
 * tab. A player entered in two tournaments with the medal card open on their
 * home screen who looks at the league in a browser tab has moved that cookie —
 * and every save from the card, including the ones queued offline, was then
 * refused as "That round isn't in this tournament". The strokes stayed on the
 * phone and never arrived.
 *
 * So a card action names its round, and the round names its tournament. The
 * person's access to THAT tournament is resolved afresh by `effectiveAccess` —
 * the same rule the switcher and `enterTournament` use — and their role there
 * is the one checked, not the role they hold in the other tab's tournament. A
 * round in a tournament they cannot reach gets no scope at all and is refused
 * here, in one sentence whether it was deleted or is not theirs (19 Dec 2026).
 * Nothing here widens who may write; it only stops the wrong tournament being
 * asked.
 */
async function requireScoreEntryForStage(
  stageId: unknown,
): Promise<{ eventId: string; session: ScoreActor; settings: TournamentSettings }> {
  const session = await getSession();
  const stage =
    typeof stageId === "string" && stageId
      ? await prisma.stage.findUnique({ where: { id: stageId }, select: { eventId: true } })
      : null;
  // A SIGNED-IN PERSON WHO REACHES THIS ROUND'S TOURNAMENT acts as themselves,
  // and never needs the guest cookie: their own tournament, or one their access
  // reaches (as before the guest link existed).
  if (session && stage) {
    if (stage.eventId === session.eventId) return requireScoreEntry(session);
    const access = await effectiveAccess(session.email, stage.eventId);
    if (access) {
      return requireScoreEntry({
        ...session,
        eventId: stage.eventId,
        accountId: access.accountId,
        role: access.role,
        viewRole: access.role,
      });
    }
  }
  /**
   * NOBODY SIGNED IN REACHES IT: a guest's player link for this round's own
   * event, if this browser holds one (J39/J40; S4 — a member of club B invited
   * to club A's outing has no access to A, so the link speaks for its entry
   * there, unless they chose their own account, SF-1). It is a player, so every
   * guard below treats it as one, and "which card is mine" is the pass's entry
   * only while confirmed (S5, `myPlayerIdsFor`). A round in any other event
   * never sees the link. The four card actions through here are GUEST_ACTIONS.
   */
  const guest = stage ? await guestActorFor(stage.eventId, session) : null;
  if (guest) return requireScoreEntry(guest);
  // A guest withdrawn while the phone held the card: the link ended with the entry, so "signed out, open your link again" was a circle.
  const throughLink = stage ? await linkLeftTheField(stage.eventId) : null;
  if (throughLink) throw new ScoreRefused(leftTheFieldWords(throughLink));
  if (!session) throw new SignedOutOfScoring();
  // Told apart only for the person it happened to: their own entry there was withdrawn, or disqualified.
  throw new ScoreRefused((stage ? await leftTheFieldRefusal(session, stage.eventId) : null) ?? ROUND_NOT_OPEN_WORDS);
}

/**
 * The Player rows this signed-in person is, in this event.
 *
 * `myPlayerIds`, not a third copy of it. `services/me.ts` says why in its own
 * header: "if the screen resolves 'me' differently from the action that writes
 * my card, the app will show one person's round and save another's". That
 * consolidation was started and not finished — this file and
 * `actions/attendance.ts` each kept a private duplicate, identical to the
 * shared one and to each other, and all three matched on email and event with
 * no status test.
 *
 * Which is how a waitlisted entrant came to have a writable card: the screen
 * offered it and this function authorised the write, both agreeing about a row
 * the scoring engines ignore.
 */
const ownPlayerIds = myPlayerIdsFor;

/*
 * A player may write scores for their own match and nobody else's — and on a
 * round kept by one scorer per group, only that group's scorer may.
 * `assertOwnMatch` lives in services/match-membership.ts (2026-11-04), one
 * membership rule with the round-code saves in actions/play.ts.
 */

/** Same rule for a stroke card: your own, or you are staff. */
async function assertOwnCard(session: ScoreActor, eventId: string, playerId: string): Promise<void> {
  if (session.role !== "player") return;
  const own = await ownPlayerIds(session, eventId);
  if (own.has(playerId)) return;
  throw new ScoreRefused((await leftTheFieldRefusal(session, eventId, [playerId])) ?? "You can only enter your own scorecard.");
}

/**
 * KEEPING the numbers on a stroke card: your own, or a partner's in the
 * foursome you were drawn with on THIS round's published tee sheet — the
 * marker system (`domain/group-entry.ts`). Staff pass, as everywhere.
 *
 * Only `saveScorecard` asks this. Certifying and disputing a card still go
 * through `assertOwnCard`: keeping a partner's score is not signing for them.
 *
 * `stageId` is already proven to be this event's by `assertEventStage`, and
 * the sheet is read from that stage, so a caller cannot borrow another
 * round's (or another club's) grouping to reach a card.
 */
async function assertMayKeepCard(
  session: ScoreActor,
  eventId: string,
  stageId: string,
  playerId: string,
): Promise<void> {
  if (session.role !== "player") return;
  const own = await ownPlayerIds(session, eventId);
  // Withdrawn while the phone held the card: said first, for every rule below would answer about the cut, the scorer or the group.
  const left = own.has(playerId) ? null : await leftTheFieldRefusal(session, eventId, [playerId]);
  if (left) throw new ScoreRefused(left);
  /**
   * A ROUND AFTER A STROKE CUT BELONGS TO THE PLAYERS WHO MADE IT. Asked
   * here, on the server, because the screens are only the polite half: a
   * card for a player the cut left out would put them straight back on the
   * board. Staff are exempt — a committee may put somebody back in.
   *
   * As they were TOLD it (`toldCutField`): a player who missed the cut does not
   * get a card because the round before is open for a correction (H7 F7).
   */
  const field = await toldCutField(eventId, stageId);
  if (field && !field.has(playerId)) {
    throw new ScoreRefused(MISSED_THE_CUT_REFUSAL);
  }
  await assertRoundOpen(eventId, stageId);
  // A round the organizer keeps from paper cards takes nothing from a player.
  const refused = await playerRoundRefusal(eventId, stageId);
  if (refused) throw new ScoreRefused(refused);
  /**
   * ONE SCORER PER GROUP (2026-11-04). On a round kept by one scorer per group,
   * only the group's scorer writes its cards — their own included — so a
   * signed-in player cannot write beside the phone keeping the card. On any
   * other round this answers `applies: false` and the marker rule below
   * stands as it was.
   */
  const kept = await keeperGate({ eventId, stageId, actorIds: [...own], targetIds: [playerId], epoch: undefined });
  if (kept.applies && !kept.ok) throw new ScoreRefused(kept.error);
  if (own.has(playerId)) return;
  if (!kept.applies) await assertInPublishedFoursome(eventId, stageId, own, playerId);
  await assertPartnerCardUnsigned(eventId, stageId, playerId);
}

/** The marker rule: a partner's card, only in the foursome this round's published sheet drew. */
async function assertInPublishedFoursome(eventId: string, stageId: string, own: Set<string>, playerId: string): Promise<void> {
  const [stage, confirmed] = await Promise.all([
    prisma.stage.findFirst({
      where: { id: stageId, eventId },
      select: { teeSheet: true, teeSheetPublished: true },
    }),
    prisma.player.findMany({ where: { eventId, status: "confirmed" }, select: { id: true } }),
  ]);
  const foursomes = publishedFoursomes(
    stage ? parseTeeSheet(stage.teeSheet) : null,
    !!stage?.teeSheetPublished,
    new Set(confirmed.map((p) => p.id)),
  );
  if (!mayWriteCard(own, playerId, foursomes)) {
    throw new ScoreRefused("You can only keep score for yourself and the group you were drawn with.");
  }
}

async function assertPartnerCardUnsigned(eventId: string, stageId: string, playerId: string): Promise<void> {
  /**
   * AND NOT A CARD ITS PLAYER HAS RETURNED (2026-10-09). A marker could step
   * a partner's certified card: the save de-certifies a card whose numbers
   * changed, so Faye's signed 72 became an unsigned 73, written by somebody
   * else, with nothing said to her and no line in the record. Under Rule 3.3b
   * a returned card is the committee's to correct. The player's OWN card is
   * above this line and unchanged — they may still fix it until it is approved.
   */
  const theirs = await prisma.scorecard.findFirst({
    where: { eventId, stageId, playerId },
    select: { status: true },
  });
  if (theirs && isPartnerCardSigned(theirs.status)) throw new ScoreRefused(await signedPartnerWords(eventId, playerId));
}

/** `SIGNED_PARTNER_REFUSAL`, by the player's name. */
async function signedPartnerWords(eventId: string, playerId: string): Promise<string> {
  const who = await prisma.player.findFirst({ where: { id: playerId, eventId }, select: { name: true } });
  return SIGNED_PARTNER_REFUSAL(who?.name ?? "That player");
}

/**
 * The row this id names must belong to the tournament the caller is in.
 *
 * `assertOwnMatch`/`assertOwnCard` answer "whose score is this" and only bind
 * players. They say nothing about which *tournament* an id came from, so on
 * their own they leave a write keyed on a caller-supplied id pointing wherever
 * the caller likes. These two close that half: an id is an attacker-chosen row
 * until something narrows it to this event.
 */
async function assertEventStage(eventId: string, stageId: string): Promise<void> {
  const stage = await prisma.stage.findFirst({ where: { id: stageId, eventId }, select: { id: true } });
  if (!stage) throw new Error("That round isn't in this tournament.");
}

async function assertEventPlayer(eventId: string, playerId: string): Promise<void> {
  const player = await prisma.player.findFirst({ where: { id: playerId, eventId }, select: { id: true } });
  if (!player) throw new ScoreRefused("That player isn't in this tournament.");
}

async function assertEventTeam(eventId: string, teamId: string): Promise<void> {
  const team = await prisma.team.findFirst({ where: { id: teamId, eventId }, select: { id: true } });
  if (!team) throw await notInOpenEvent(eventId, "side");
}

/** Block structural changes once the tournament is live/completed, unless unlocked. */

/**
 * Everything on this screen changed — and so did the public board.
 *
 * `revalidatePath` clears the router cache; it does NOT touch the per-event
 * board entry, which is an `unstable_cache` keyed and tagged separately. So a
 * score entered here would sit behind the board cache until its sixty-second
 * backstop expired — a spectator watching a group come up the 18th, seeing
 * nothing happen.
 *
 * The event comes from the SESSION rather than a parameter, because every
 * action in this file already operates on the caller's own tournament — that
 * is what `requireStaffEvent` and friends establish before any write. Taking
 * it from the session is what let this be one change rather than seventy-eight
 * call sites each remembering to pass an id, and a change nobody has to
 * remember is the only kind that survives.
 */
async function refresh(eventId?: string) {
  revalidatePath("/", "layout");
  // The tournament the write was in, when the caller knows it: a card is saved in
  // its round's tournament, and a guest's player link has no session to ask.
  const id = eventId || (await getSession())?.eventId;
  if (id) boardChanged(id);
}

/*
 * ── Event setup's facts, read by saveEvent and setTournamentDates: helpers that only read or guard ──
 * They sit above the first action, not under setInviteMessage: the card sweep (card-refusal.test.ts) reads each action to the
 * next export, and a helper that names the card's columns would make the action above it look like a card writer. None of
 * them writes: a write built in a helper is unseen by that sweep wherever the helper sits, so a write stays in its action.
 */
/** What a details press is judged against: the event as read in the same door. */
const EVENT_HELD = {
  organizationId: true, name: true, status: true, shape: true, format: true, course: true, courseId: true, courseMode: true,
  customPars: true, customStrokeIndex: true, fromCourseId: true, startOn: true, endOn: true, dates: true, playerCountMode: true, city: true, address: true,
  playKind: true, datesTentative: true,
} as const satisfies Prisma.EventSelect;
type EventHeld = Prisma.EventGetPayload<{ select: typeof EVENT_HELD }>;
/** A card's list as the club keeps it (JSON text), or as a screen saw it (a list); none is null. */
const cardList = (v: unknown): number[] | null => {
  let list: unknown = v;
  if (typeof v === "string") {
    try {
      list = v.trim() ? JSON.parse(v) : null;
    } catch {
      list = null;
    }
  }
  return Array.isArray(list) && list.length > 0 ? list.map(Number) : null;
};
const cardOf = (v: unknown) => {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as { pars?: unknown; strokeIndex?: unknown }) : {};
  return { pars: cardList(o.pars), strokeIndex: cardList(o.strokeIndex) };
};
const text = (_p: string, v: unknown) => String(v ?? "").trim();
/**
 * The facts of Event details (D19-UNTOUCHED-BOX). The course is one fact with the event's own card (rule 5: a card belongs to its
 * course), and so are the first and last day; with the format and how the field is counted, they decide the event (rule 2). The
 * name, city, address, what it is called and whether the dates are settled are plain (rule 3).
 */
const EVENT_FACTS: readonly SeenFact[] = [
  { name: "course", parts: ["course", "courseId", "courseMode", "card"], decides: true, clean: (p, v) => (p === "card" ? cardOf(v) : p === "courseMode" ? (v === "open" ? "open" : "fixed") : text(p, v)) },
  { name: "days", parts: ["startOn", "endOn"], decides: true, clean: text },
  { name: "format", parts: ["format"], decides: true, clean: text },
  { name: "playerCountMode", parts: ["playerCountMode"], decides: true, clean: text },
  { name: "name", parts: ["name"], decides: false, clean: text },
  { name: "city", parts: ["city"], decides: false, clean: text },
  { name: "address", parts: ["address"], decides: false, clean: text },
  { name: "playKind", parts: ["playKind"], decides: false, clean: text },
  { name: "datesTentative", parts: ["datesTentative"], decides: false, clean: (_p, v) => v === true },
];
type EventFactsHeld = ReturnType<typeof eventFacts>;
const eventFacts = (e: EventHeld) => ({
  course: e.course, courseId: e.courseId ?? "", courseMode: e.courseMode, card: { pars: e.customPars, strokeIndex: e.customStrokeIndex },
  startOn: e.startOn, endOn: e.endOn, format: e.format, playerCountMode: e.playerCountMode,
  name: e.name, city: e.city, address: e.address, playKind: e.playKind, datesTentative: e.datesTentative,
});
/** Each decision as the club says it. */
const courseWords = (e: EventHeld) => (e.courseMode === "open" ? "the players' own choice of course" : e.course || "no course");
const eventWords = (fact: string, e: EventHeld): { subject: string; now: string; plural?: boolean } => {
  if (fact === "days") return { subject: "The days", now: e.dates || "no fixed days", plural: true };
  if (fact === "format") return { subject: "The format", now: e.format === "stroke" ? "stroke play" : "match play" };
  if (fact === "playerCountMode") return { subject: "How the field is counted", now: e.playerCountMode === "manual" ? "by hand" : "from the entries" };
  return { subject: "The course", now: courseWords(e) };
};
/** A whole press refused for one decision (Q2). The course seen but not its own card: the card is named (N4b). */
function eventRefusal(fact: string, e: EventHeld, saw: Record<string, unknown> | undefined): string {
  const course = EVENT_FACTS[0];
  const sawCourse = !!saw && ["course", "courseId", "courseMode"].every((p) => !(p in saw) || sameFigure(course, p, saw[p], eventFacts(e)[p as "course"]));
  if (fact === "course" && sawCourse) return changedLookAgain(`The card for ${courseWords(e)}`);
  const w = eventWords(fact, e);
  return lookAgain(w.subject, w.now, w.plural);
}
/** "Saved." and what was kept that the press did not send (Q1), or nothing. */
const eventKeptWords = (kept: readonly string[], e: EventHeld): string =>
  savedKeeping(kept.filter((f) => EVENT_FACTS.some((x) => x.name === f && x.decides)).map((f) => {
    const w = eventWords(f, e);
    return keptSentence(w.subject, w.now, w.plural);
  })) ?? "";
/** The decisions a write changes, as they were read: the WHERE that refuses one landed in between. */
const eventGuard = (e: EventHeld, writes: ReadonlySet<string>): Prisma.EventWhereInput => ({
  ...(["course", "courseId", "courseMode"].some((p) => writes.has(p))
    ? { course: e.course, courseId: e.courseId, courseMode: e.courseMode, customPars: e.customPars, customStrokeIndex: e.customStrokeIndex }
    : {}),
  ...(writes.has("startOn") || writes.has("endOn") ? { startOn: e.startOn, endOn: e.endOn } : {}),
  ...(writes.has("format") ? { format: e.format } : {}),
  ...(writes.has("playerCountMode") ? { playerCountMode: e.playerCountMode } : {}),
});
/** The days alone, for Save dates. */
const DAY_FACTS = EVENT_FACTS.filter((f) => f.name === "days");
/** A decision written over in between this door's read and its write: the transaction rolls back, and the press is judged again. */
const SEEN_MOVED = "SEEN_MOVED";

/* ── Registration ─────────────────────────────────────────────────────── */

export interface SignupInput {
  name: string;
  handicap: number;
  email?: string;
  phone?: string;
  ghin?: string;
  /** The club's membership number: with the handicap ID, what tells two people of one name apart (Golf, 22 Dec, Q3). */
  memberNumber?: string;
  /** A visitor's own handicap body — `ghin` is their number with it. "" for the club's. */
  handicapBodyId?: string;
  homeClub?: string;
  handicapSource?: string;
  handicapType?: string;
  /** "member" | "guest" — the organizer's choice on Add (`readStanding`). */
  standing?: string;
  /**
   * A flight for the late entrant, from the add form (J12, PR 7a): offered in
   * stroke play and Stableford, required in a launched round robin. Asked of the
   * one rule as "add-to-flight".
   */
  flightId?: string;
  /** Onto the waiting list as a reserve, on purpose — a knockout's way out once its draw is made. */
  reserve?: boolean;
}

export interface SignupResult {
  ok: boolean;
  error?: string;
  /** Refused because the club holds a figure the person never saw: what it holds (D19-UNTOUCHED-BOX). */
  changed?: Record<string, unknown>;
  /** After launch: what is left to do for the new entry (a tee time, a flight). */
  said?: string;
}

/** An entry as Add player's duplicate check reads it, with the member it is filed under. */
interface EnteredSeen {
  name: string;
  status: string;
  email: string;
  ghin: string;
  groupId: string | null;
  member: { ghin: string; memberNumber: string } | null;
}

/** What tells an entry apart from a namesake (`sameEntrant`): its own handicap ID, else its member's; its member's number. */
const enteredKeys = (p: Pick<EnteredSeen, "name" | "ghin" | "member">) => ({
  name: p.name,
  ghin: p.ghin || p.member?.ghin || "",
  memberNumber: p.member?.memberNumber ?? "",
});
/** The same, with whether it is in the field, its email, and whether it is filed under a member. */
const enteredAs = (p: EnteredSeen) => ({ ...enteredKeys(p), ownGhin: p.ghin, status: p.status, email: p.email, inMembers: p.member !== null });

/**
 * A CASUAL ROUND HOLDS AT MOST EIGHT (Ajay, 2026-09-08: "number of players
 * 2–8"), and it is not a tournament — it counts against no allowance. Its
 * creator is its organizer, so the field endpoints accepted them and a round
 * could be grown past the size that keeps it casual (2026-09-30). Null to allow.
 */
async function casualRoundFull(event: { id: string; shape: string }, adding: number): Promise<string | null> {
  if (!isMatch(event.shape)) return null;
  const inField = await prisma.player.count({ where: { eventId: event.id, status: { notIn: LEFT_THE_FIELD } } });
  if (inField + adding <= QUICK_ROUND_MAX_PLAYERS) return null;
  return `A casual round is for up to ${QUICK_ROUND_MAX_PLAYERS} players. For a bigger field, set up a tournament — it's free on ${PLANS.free.name}.`;
}

export async function addSignup(input: SignupInput): Promise<SignupResult> {
  const gate = await staffEventOrRefusal();
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { eventId } = gate;
  // A public endpoint: whatever arrives is checked here, not trusted to the form.
  if (!input || typeof input !== "object") return { ok: false, error: "Enter a player name." };
  const clean = String(input.name ?? "").trim();
  const badName = nameRefusal(clean, PERSON_NAME_MAX, "Enter a player name.");
  if (badName) return { ok: false, error: badName };
  /**
   * MEMBER OR GUEST, the organizer's choice (Ajay, 2026-11-07). Read at the
   * boundary; a caller that says nothing is entering a member, which is what
   * this form did before the choice existed.
   */
  const standing = input.standing === undefined ? MEMBER : readStanding(input.standing);
  if (!standing) return { ok: false, error: "Choose Member or Guest (not a club member)." };
  const guest = standing === GUEST;
  // A guest's email and mobile are never asked for and never stored: an email
  // on the entry would make a sign-in account and hand the entry to whoever
  // holds that address (`syncPlayerAccount`, `byAddress`).
  const cleanEmail = guest ? "" : String(input.email ?? "").trim().toLowerCase();
  // A home club is a place's name, held to a place's length like the club's
  // own town — said, not cut (the text-box crawl, 2026-10-21).
  if (String(input.homeClub ?? "").trim().length > PLACE_MAX) {
    return { ok: false, error: `Keep the home club to ${PLACE_MAX} characters.` };
  }
  const event = await prisma.event.findUnique({ where: { id: eventId }, include: COURSE_REF });
  if (!event) return { ok: false, error: "Event not found." };
  /**
   * LOCKED IS A REFUSAL IN A SENTENCE, not a throw — the same answer, in the
   * same words, as `addMembersToEvent` beside it on the same screen.
   *
   * This was `assertUnlocked`, which throws on the premise that "a screen that
   * already hides the control" is the only way here. The Add form was the one
   * control on Registration NOT gated on the lock, so on a live medal the
   * organizer filled it in, pressed Add, and got the whole-page "Application
   * error" (walked 2026-09-27). The form is gated now too; this is for any
   * client still out of step, who is a person and should be told something.
   *
   * THE ONE FIELD RULE now (day-of field changes, PR A): after launch a late
   * entry is open in stroke play, Stableford and a league until play has
   * begun, and refused in a drawn field — see `domain/field-change.ts`.
   *
   * AND THE UPSTREAM-CHANGE RULES (J12, PR 7a): an entry with a flight is
   * asked as one ("add-to-flight") — the only late entry a launched round robin
   * takes — and a reserve as one ("reserve"), the way out of a knockout whose
   * draw is made. The verdict, not only the refusal: a taken entry says what is
   * left to do (the unplaced flag, a round robin's matches drawn).
   */
  const reserve = input.reserve === true;
  const flightId = !reserve && typeof input.flightId === "string" && input.flightId ? input.flightId : null;
  // A flight of THIS tournament, never a match carrier — a public endpoint posts any id.
  const flights = flightId ? await prisma.group.findMany({ where: { eventId, isCarrier: false }, orderBy: { position: "asc" }, select: { id: true, name: true } }) : [];
  const flightAt = flights.findIndex((g) => g.id === flightId);
  if (flightId && flightAt < 0) return { ok: false, error: "Flight not found in this tournament." };
  const flightName = flightAt >= 0 ? flightLabel(flights[flightAt].name, flightAt) : "";
  const verdict = await fieldVerdictFor(eventId, reserve ? "reserve" : flightId ? "add-to-flight" : "add");
  if (!verdict.ok) return { ok: false, error: verdict.says };
  const casualFull = await casualRoundFull(event, 1);
  if (casualFull) return { ok: false, error: casualFull };
  /**
   * NO ENTRY IS REFUSED FOR WANT OF AN EMAIL (Ajay, 2026-11-07: a member may
   * enter without one, a guest needs none). This refused one on an email-only
   * tournament ("Email is required — it's how this player signs in"); now the
   * entry is made and Round Codes come on beside email sign-in, below
   * (`codesOnForAnEntryWithoutEmail`), so the player still has a way to the card.
   */
  if (cleanEmail && !isEmailAddress(cleanEmail)) return { ok: false, error: EMAIL_REFUSAL };
  // A handicap that was typed is one a golfer can have. Not finite is "left
  // blank", which is allowed and is recorded below as no index.
  if (Number.isFinite(input.handicap)) {
    const refused = indexRefusal(input.handicap);
    if (refused) return { ok: false, error: refused };
  }
  // The same rule the public form follows. An organizer typing someone in must
  // not be able to create an entrant the tournament cannot reach, when the
  // stranger filling in the form on their phone cannot.
  // Never of a guest, even where the tournament asks every member (ruled 2026-11-07).
  const cleanPhone = guest ? "" : String(input.phone ?? "").trim();
  if (!guest && phoneRequiredFor(event.requirePhone)) {
    if (!cleanPhone) return { ok: false, error: "Enter a mobile number for this player." };
  }
  // A number that was typed is a number, whether or not this tournament asks
  // for one: "call me" stored here is a text nobody can be sent.
  if (cleanPhone && (!looksLikePhone(cleanPhone) || cleanPhone.length > PHONE_MAX)) {
    return { ok: false, error: "That doesn't look like a phone number." };
  }
  // What tells two people of one name apart: held to a length a number can be, and said, not cut.
  const cleanGhin = String(input.ghin ?? "").trim();
  const cleanNumber = guest ? "" : String(input.memberNumber ?? "").trim();
  if (cleanGhin.length > HANDICAP_ID_MAX) return { ok: false, error: `Keep the handicap ID to ${HANDICAP_ID_MAX} characters.` };
  if (cleanNumber.length > HANDICAP_ID_MAX) return { ok: false, error: `Keep the member number to ${HANDICAP_ID_MAX} characters.` };
  const entrant = { name: clean, ghin: cleanGhin, memberNumber: cleanNumber };
  /**
   * The same de-duplication the public form has always done.
   *
   * This was the one entry path without it, so an organizer typing in somebody
   * who had already self-registered — the ordinary case of "put me down" after
   * a player has used the link — created a SECOND row for one person: two
   * places against capacity, two tee slots, two rows in the standings, two
   * stakes in an opt-out pot and two shares of every split expense.
   *
   * Reported rather than silently merged. `register.ts` returns `already` and
   * says "you're already registered" warmly, which is right for a stranger
   * re-using a link; an organizer typing a name in needs to know why nothing
   * happened, because they are looking at a field they believe is short by one.
   *
   * Case-insensitive, matching the public form: the same address arrives from a
   * CSV, a phone keyboard and a committee laptop in three different casings.
   */
  /**
   * AND ON THE NAME WHEN THERE IS NO ADDRESS TO MATCH ON.
   *
   * `email: { equals: "" }` does not mean "nobody" — it means EVERY entry
   * without an address, so the first email-less player would have made the
   * second one a duplicate of them, and the third, for the whole field. A
   * check that refuses everybody is worse than the duplicate it was written to
   * catch.
   *
   * Name is what `upsertMember` already falls back to for exactly this case
   * ("email ? findFirst by email : findFirst by name"), so the roster and the
   * field agree about who is already here rather than each having a rule.
   *
   * It is a weaker key and it is the right one: two members really called John
   * Smith are why email became the key in the first place, and an organizer
   * entering the second of them by hand is told the first is already in and
   * can see for themselves. A silent second row is the failure that costs two
   * tee slots and two shares of a split expense; being asked about a real
   * namesake costs one look.
   */
  // Asked twice: here, so a plain duplicate costs nothing more, and AGAIN under
  // the intake lock below (J46), which is the one that holds when two presses
  // arrive together.
  //
  // TWO PEOPLE OF ONE NAME (Golf, 22 Dec 2026, Q3): a namesake in the field is the same person only when nothing tells
  // the two apart (`sameEntrant`). A handicap ID or member number that differs from the one entered (his own, or his
  // member's) is another person, who enters: the son beside his father, withdrawn or not. The same ID is still refused.
  // And a withdrawn entry nothing is known of does not stop somebody with a handicap ID (`leavesTheNameFree`, 24 Dec).
  const DUPLICATE_SEEN = { name: true, status: true, email: true, ghin: true, groupId: true, member: { select: { ghin: true, memberNumber: true } } } as const;
  const findDuplicate = async (db: Pick<typeof prisma, "player">) => {
    const onEmail = cleanEmail ? await db.player.findFirst({ where: { eventId, ...byAddress(cleanEmail) }, select: DUPLICATE_SEEN }) : null;
    if (onEmail) return onEmail;
    // Every entry, because one name is written many ways (`personKey`). With a new email he is another person, but for the ID on the entry.
    const isHim = (p: EnteredSeen) =>
      cleanEmail ? sameNameAndId(entrant, enteredAs(p)) : sameEntrant(entrant, enteredKeys(p)) && !leavesTheNameFree(entrant, enteredAs(p));
    return (await db.player.findMany({ where: { eventId }, select: DUPLICATE_SEEN })).find(isHim) ?? null;
  };
  // The plan's field cap over the stored number, as `register` and `enter` do.
  // A club moved down to Par keeps the unlimited field it set on a higher tier,
  // and this confirmed an eleventh player past a ten-player cap (2026-09-30).
  const capacity = await fieldLimitFor(event);
  const unlimited = capacity <= 0; // 0 = open / unlimited field
  const drawsMatches = verdict.ok && verdict.warn === "matches-drawn";
  /** Asked only to word the refusal: could the one entered be withdrawn, this one added and he put back, and lose nothing by it? */
  const losesNothing = async (entered: EnteredSeen): Promise<boolean> => {
    // A round robin draws the new one's matches against who is in his flight NOW, and Put back draws none: the two would have no match.
    if (drawsMatches && entered.groupId === flightId) return false;
    const [inField, waiting, noneMovesIn] = await Promise.all([
      prisma.player.count({ where: { eventId, status: "confirmed" } }),
      prisma.player.count({ where: { eventId, status: "waitlisted" } }),
      fieldRefusal(eventId, "add"),
    ]);
    return keepsHisPlace({ status: entered.status, limit: capacity, inField, waitingMovesIn: noneMovesIn ? 0 : waiting, reserve });
  };
  const duplicateRefusal = async (duplicate: EnteredSeen): Promise<SignupResult> => {
    const itsOwnId = idKey(cleanGhin) !== "" && idKey(cleanGhin) === idKey(duplicate.ghin);
    const how = cleanEmail && cleanEmail === addressKey(duplicate.email) ? "with that email" : itsOwnId ? `with handicap ID ${cleanGhin}` : "under that name";
    return {
      ok: false,
      error:
        duplicate.status === "withdrawn"
          ? // "Re-enter them from the roster" sent the organizer to a picker that skips
            // anybody already entered; Put back is the door (day-of field changes, PR A).
            `${duplicate.name} is already entered ${how} but has withdrawn — press Put back beside their name under Withdrawn rather than adding a second entry.`
          : duplicate.status === "disqualified"
            ? // "Already in the field" is the one thing they are not, and a
              // second entry beside the ruling would quietly undo it.
              `${duplicate.name} is already entered ${how} and has been disqualified — reinstate them on Entries rather than adding a second entry.`
            : cleanEmail
              ? `${duplicate.name} is already in the field ${how}.`
              : // The way out, in Golf's words: what tells a second person of the name apart.
                namesakeInFieldWords(duplicate.name, duplicate.name, enteredAs(duplicate), {
                  guest,
                  ghin: cleanGhin,
                  underWay: launchedForWithdrawal(event),
                  keepsPlace: await losesNothing(duplicate),
                }),
    };
  };
  const duplicate = await findDuplicate(prisma);
  if (duplicate) return await duplicateRefusal(duplicate);

  // Entering someone in a tournament is also how they join the club roster —
  // so the club list is never a separate chore an organizer has to remember.
  const saidIndex = saidKind(input.handicapType);
  const memberId = await upsertMember(
    event.organizationId,
    // A guest is matched onto nobody: never onto a member of the same name, whose
    // index this staff door would otherwise restate (design §4.3).
    // "" where the caller did not say 9 or 18, so it restates nobody's kind.
    // Who they are on the members list is `whoIsEntering`'s (22 Dec): unsure, and the entry is filed under nobody.
    { ...input, handicapType: saidIndex ?? "", name: clean, email: cleanEmail, phone: cleanPhone, ghin: cleanGhin, memberNumber: cleanNumber, guest },
    "staff",
    prisma,
    // Never the member somebody already in the event is filed under: added by an email beside his father, a son was written on him.
    { taken: await membersInTheEvent(event.organizationId, eventId) },
  );
  const gender = await memberGender(memberId);
  // And the entry is the index the roster row was just asked to take: unsaid, the figure the member holds is what it is there.
  const heldByMember =
    saidIndex || !memberId ? null : await prisma.member.findUnique({ where: { id: memberId }, select: { handicap: true, handicapType: true } });
  // DUPLICATE, COUNT, SEED AND CREATE UNDER THE EVENT'S INTAKE LOCK (J46), as
  // `enter.ts` and `register.ts` do. Without it two presses at once both found
  // nobody and both created a row, or both counted the same confirmed total.
  const placed = await withEventIntakeLock(eventId, async (tx) => {
    const again = await findDuplicate(tx);
    if (again) return { duplicate: again, status: null, id: null };
    const confirmedCount = await tx.player.count({ where: { eventId, status: "confirmed" } });
    const maxSeed = await tx.player.aggregate({ where: { eventId }, _max: { seed: true } });
    // A reserve waits whatever the room: that is what they were added as.
    const status = !reserve && (unlimited || confirmedCount < capacity) ? "confirmed" : "waitlisted";
    const created = await tx.player.create({
      select: { id: true },
      data: {
        eventId,
        memberId,
        // Into the flight chosen with the entry — only when they are in the field; a waiting entry has no flight.
        groupId: flightId && status === "confirmed" ? flightId : null,
        name: clean,
        seed: (maxSeed._max.seed ?? 0) + 1,
        status,
        standing,
        email: cleanEmail,
        phone: cleanPhone,
        ghin: (input.ghin ?? "").trim(),
        homeClub: (input.homeClub ?? "").trim(),
        // NO FIGURE, NO CLAIM. An empty handicap box arrives as not-a-number and
        // is stored as "none" whatever the source said: this stored it as 0 "by
        // hand" — a scratch golfer nobody declared, given no strokes in a net
        // round. The guide has always said a blank is not scratch.
        ...storedIndex(input.handicap, kindOfFigure(input.handicap, saidIndex, heldByMember), input.handicapSource ?? "manual"),
        gender,
      },
    });
    return { duplicate: null, status, id: created.id };
  });
  if (placed.status === null) return await duplicateRefusal(placed.duplicate);
  const status = placed.status;
  let inFlight = !!flightId && status === "confirmed";
  let notDrawn = false;
  let placeRefused: string | null = null;
  /**
   * THEIR MATCHES, DRAWN (the re-draw, panel Q3): in a round robin the flight
   * decides who they play, so a late entrant placed in one is given a match
   * against each player in it — and nobody else's pairing changes
   * (`repairPlayerPairings`, the same repair a move makes).
   */
  if (inFlight && placed.id) {
    const placedId = placed.id;
    const busy = await refusedIfBusy(() => repairPlayerPairings(eventId, placedId));
    if (busy) {
      // The player IS added (the intake lock's transaction committed). Leave them unplaced rather than in a flight with no
      // matches, and say so; "Place in flight" on Entries (atomic with its repair) finishes it.
      await prisma.player.update({ where: { id: placedId }, data: { groupId: null } });
      inFlight = false;
      notDrawn = true;
      // The words must never name a door the rule refuses (B152): ask the rule `placeInFlight` asks, not a copy of it.
      placeRefused = await fieldRefusal(eventId, "place-in-flight");
    }
  }
  await syncPlayerAccount(eventId, clean, cleanEmail);
  // On the record ("Recent changes to the field"), whoever added them.
  await logAudit(
    eventId,
    "added",
    reserve
      ? `${clean} was added to the waiting list as a reserve${guest ? " (guest)" : ""}.`
      : `${clean} was added to the field (${status}${guest ? ", guest" : ""})${inFlight ? ` in ${flightName}` : ""}.`,
  );
  const codesOn = !cleanEmail && (await codesOnForAnEntryWithoutEmail(eventId, `${clean} was added without an email`));
  await refresh();
  // ONE TRUE SENTENCE when the flight could not be taken (busy): the verdict's "matches are drawn" and the flight are not said.
  const late = notDrawn
    ? placeRefused
      ? `${clean} is in the field but in no flight: the tournament was busy. ${placeRefused}`
      : `${clean} is in the field but not placed in a flight yet: the tournament was busy. Place them in a flight from Entries${isLaunched(event.status) ? ", then in a group on the Tee sheet" : ""}.`
    : reserve
      ? reserveWords(clean)
      : lateEntryWords(event.status, clean, status, verdict.ok ? verdict.warn : null, flightName);
  // Golf, 24 Dec, 4c: entered, and filed under nobody because nothing settles who it is. A guest has no member to be linked to.
  const noMember = !guest && memberId === null ? inOneLine(noMemberSay([{ name: clean, lines: 1 }])) : "";
  const said = [late, codesOn ? CODES_TURNED_ON : "", noMember].filter(Boolean).join(" ");
  return { ok: true, said: said || undefined };
}

/**
 * WHAT THE ORGANIZER IS TOLD AFTER A LATE ENTRY (day-of field changes, PR A):
 * where the new name still has to go. Only once launched — before it, the tee
 * sheet and the flights are still being made and the screen says so itself.
 * And what the one rule's verdict left to say (J12, PR 7a): in stroke play and
 * Stableford a flight is offered, not forced, so a late entrant in no flight is
 * FLAGGED in the panel's words; a round robin's, given a flight, has their
 * matches drawn.
 */
function lateEntryWords(eventStatus: string, name: string, status: string, warn: FieldWarn | null, flight: string): string | undefined {
  if (!isLaunched(eventStatus)) return undefined;
  if (status === "waitlisted") return `${name} is on the waiting list: the field is full.`;
  const lead = warn === "unplaced" ? unplacedWords([name]) : `${name} is in the field.`;
  const drawn = warn === "matches-drawn" ? ` ${warnWords(warn, name, flight)}` : "";
  return `${lead} Put them in a group on the Tee sheet.${drawn}`;
}

export interface SignupPatch {
  name?: string;
  handicap?: number;
  handicapType?: string;
  email?: string;
  phone?: string;
  /** The handicap ID: never one another member of the club holds (Golf and Security, 22 Dec). */
  ghin?: string;
  /** What the box showed when the typing began, by fact (D19-UNTOUCHED-BOX, `domain/seen-figure.ts`). */
  saw?: Saw;
}

/**
 * An entry's facts, as a press judges them: the index decides strokes (rule 2); name, phone and handicap ID are plain text (rule 3). The email
 * hands the entry's sign-in to whoever holds it (`tournament.ts` revokes the old address and grants the new one), so it is rule 2
 * too (the ruling's "Unruled fields", 23 Dec): typed over an address another screen changed, it is refused naming it.
 */
const SIGNUP_FACTS: readonly SeenFact[] = [
  // The figure WITH ITS KIND, one fact (rule 5; the review of 23 Dec, item 5): a nine-hole 12.4 plays as 24.8 over eighteen.
  { name: "handicap", parts: ["handicap", "handicapType"], decides: true, clean: (p, v) => (p === "handicapType" ? indexKind(v) : plainFigure(p, v)) },
  { name: "email", parts: ["email"], decides: true, clean: (_p, v) => String(v ?? "").trim().toLowerCase() },
  { name: "name", parts: ["name"], decides: false },
  { name: "phone", parts: ["phone"], decides: false },
  { name: "ghin", parts: ["ghin"], decides: false },
];
const signupHeld = (p: { handicap: number; handicapType: string; email: string; name: string; phone: string; ghin: string }) => ({
  handicap: p.handicap, handicapType: indexKind(p.handicapType), email: p.email, name: p.name, phone: p.phone, ghin: p.ghin,
});
/**
 * The refusal of a press typed over a figure the person never saw, in the ruling's words. An index is said with its kind where the
 * kind held is not the kind seen, or not the kind sent (Golf, "Three sentences, 23 Dec", 1): "Changed to a 9-hole index of 12.4 on
 * another screen. You typed 9.8: type it again to replace it." Both eighteen all through: the figure alone, as before.
 */
function signupRefusal(fact: string, player: { name: string; handicap: number; handicapType: string; email: string }, patch: SignupPatch): SignupResult {
  if (fact === "email") return { ok: false, error: lookAgain(`${player.name}'s email`, player.email || "no email"), changed: { email: player.email } };
  const held = indexKind(player.handicapType);
  const seen = sawOf(patch)?.handicapType;
  const chose = saidKind(patch.handicapType);
  const typed = patch.handicap !== undefined && Number.isFinite(patch.handicap);
  const named = (seen !== undefined && indexKind(seen) !== held) || (chose !== null && chose !== held);
  const now = indexWithKind(indexFigure(player.handicap), held, named);
  const error =
    typed && chose
      ? typedOverUnseen(now, `${indexFigure(Number(patch.handicap))} as ${chose === "9" ? "a" : "an"} ${indexKindWords(chose)}`)
      : typed
        ? typedOverUnseen(now, indexFigure(Number(patch.handicap)))
        : choseOverUnseen(now, indexKindWords(chose ?? held));
  return { ok: false, error, changed: { handicap: player.handicap, handicapType: held } };
}

/** Edit an existing player's details in place — e.g. correcting a handicap after import. */
export async function updateSignup(playerId: string, patch: SignupPatch): Promise<SignupResult> {
  const eventId = await requireStaffEvent();
  // The one field rule: a player's details stay locked after launch (their
  // index has its own door, `setPlayerIndex`). Returned, not thrown.
  const refused = await fieldRefusal(eventId, "edit");
  if (refused) return { ok: false, error: refused };
  if (typeof playerId !== "string" || !patch || typeof patch !== "object") return { ok: false, error: "Player not found." };
  const player = await prisma.player.findUnique({ where: { id: playerId } });
  if (!player || player.eventId !== eventId) return { ok: false, error: "Player not found." };
  const data: Record<string, string | number> = {};
  if (patch.name !== undefined && String(patch.name).trim()) {
    const name = String(patch.name).trim();
    if (name.length > PERSON_NAME_MAX) return { ok: false, error: `Keep the name to ${PERSON_NAME_MAX} characters.` };
    data.name = name;
  }
  if (patch.handicap !== undefined && Number.isFinite(patch.handicap)) {
    // THE RANGE, HERE AS WELL AS IN THE FORMS. This stored any finite number:
    // the Registration box checks what is typed, a casual round's box did
    // not, and an action is a public endpoint whichever form calls it.
    const refused = indexRefusal(patch.handicap);
    if (refused) return { ok: false, error: refused };
    // Somebody typed this one, so it stops being unknown — including the case
    // this action exists for, correcting an index that arrived blank in a CSV.
    // Without this the roster would keep refusing the correction as "no claim".
    // With its kind: a figure typed over a nine-hole index by a caller that does not say is an eighteen's.
    // A press that says what it saw and chose no kind keeps the kind held (rule 1: the kind was not sent; Golf, "Three sentences", 1).
    const kind = saidKind(patch.handicapType) ?? (sawOf(patch) ? indexKind(player.handicapType) : kindOfFigure(patch.handicap, null, player));
    Object.assign(data, storedIndex(patch.handicap, kind, "manual"));
  } else if (saidKind(patch.handicapType)) {
    // The figure on file, said to be the other kind.
    Object.assign(data, storedIndex(player.handicap, indexKind(patch.handicapType), player.handicapSource));
  }
  const oldEmail = player.email.trim().toLowerCase();
  let emailChanged = false;
  if (patch.email !== undefined) {
    const cleanEmail = String(patch.email).trim().toLowerCase();
    if (cleanEmail && !isEmailAddress(cleanEmail)) return { ok: false, error: EMAIL_REFUSAL };
    // A guest's entry holds no email: one here would make a sign-in account and
    // hand the entry to whoever holds the address (`byAddress`). Make member is a later change.
    if (cleanEmail && isGuest(player)) {
      return { ok: false, error: `${player.name} is entered as a guest (not a club member), so the entry holds no email.` };
    }
    /**
     * Correcting an email must not create the duplicate `addSignup` now refuses.
     *
     * Typing an address a different entry already holds produces exactly the
     * same two-rows-one-person state, arrived at from the other direction —
     * and the correction that looks like tidying up is what causes it.
     * Scoped `id: { not: playerId }` so re-saving a player's own address, or
     * changing only its casing, is not treated as a clash.
     */
    if (cleanEmail && cleanEmail !== oldEmail) {
      const taken = await prisma.player.findFirst({
        where: {
          eventId,
          id: { not: playerId },
          ...byAddress(cleanEmail),
        },
        select: { name: true },
      });
      if (taken) {
        return { ok: false, error: `${taken.name} is already entered with that email.` };
      }
    }
    data.email = cleanEmail;
    emailChanged = cleanEmail !== oldEmail;
  }
  if (patch.phone !== undefined) {
    // Blank clears it; anything typed is a number, as on the Add form.
    const phone = String(patch.phone).trim();
    if (phone && (!looksLikePhone(phone) || phone.length > PHONE_MAX)) {
      return { ok: false, error: "That doesn't look like a phone number." };
    }
    data.phone = phone;
  }
  const organizationId = await organizationIdForEvent(eventId);
  if (patch.ghin !== undefined) {
    /**
     * A HANDICAP ID, CHECKED HERE (Security, 22 Dec, 7a and 7b): held to a number's length, and "N/A" or zeros are
     * blank. Never one another member of the club holds, of any name: the father's entry given his son's 7002 would
     * have the son's index fetched for the father. Refused in Golf's words, and nothing of the edit is saved.
     */
    const typed = String(patch.ghin).trim();
    if (typed.length > HANDICAP_ID_MAX) return { ok: false, error: `Keep the handicap ID to ${HANDICAP_ID_MAX} characters.` };
    const key = idKey(typed);
    if (key && organizationId) {
      const holders = await prisma.member.findMany({
        where: { organizationId, ghin: { not: "" }, ...(player.memberId ? { id: { not: player.memberId } } : {}) },
        select: { name: true, ghin: true },
      });
      // An entry filed under nobody may be the member who holds it: that is who `upsertMember` links it to below.
      const holder = holders.find((m) => idKey(m.ghin) === key && (!!player.memberId || personKey(m.name) !== personKey(player.name)));
      if (holder) return { ok: false, error: heldIdWords(typed, player.name, holder.name) };
    }
    data.ghin = key ? typed : "";
  }
  if (Object.keys(data).length === 0) return { ok: true };
  // What decides is written only over the figure the person saw (rule 2; the same figure again is Saved, rule 4), and only over
  // the figure read above: one landed between that read and this write is judged again from a fresh read.
  const judged = pressAsSeen(SIGNUP_FACTS, signupHeld(player), patch);
  if (!judged.ok) {
    await refresh();
    return signupRefusal(judged.fact, player, patch);
  }
  // Only what was judged is written (the review of 23 Dec, item 5): a fact sent as the club holds it writes nothing (rule 4).
  if (sawOf(patch)) {
    const indexWritten = judged.write.includes("handicap") || judged.write.includes("handicapType");
    for (const key of Object.keys(data)) {
      const index = key === "handicap" || key === "handicapType" || key === "handicapSource";
      if (index ? !indexWritten : !judged.write.includes(key)) delete data[key];
    }
    if (Object.keys(data).length === 0) {
      await refresh();
      return { ok: true };
    }
  }
  const guard = {
    ...(data.handicap !== undefined || data.handicapType !== undefined ? { handicap: player.handicap, handicapType: player.handicapType } : {}),
    ...(data.email !== undefined ? { email: player.email } : {}),
  };
  /**
   * A CASUAL ROUND TAKES THE CORRECTION (2026-10-07).
   *
   * A round freezes everybody's handicap when its first card comes in, and
   * `RoundHandicap.frozen` is never rewritten — rightly, in a tournament: a
   * committee that changes its mind after play has the override, and a
   * played round is not re-priced by a roster edit. A casual round has no
   * committee. Its handicaps are what the host typed on the first tee, and
   * the panel that corrects one says "Handicaps save when you tap away" —
   * but measured, Bea corrected from 10 to 20 after the 1st kept the shots
   * of a 10 on every screen while the panel read 20.
   *
   * So on a casual round the correction un-freezes that player: the round
   * reads the corrected figure at once, and the next card freezes it again.
   *
   * BUT A ROUND THAT HAS A WINNER KEEPS THE STROKES IT WAS PLAYED OFF (Golf Product Lead, 28 Dec 2026). A prize the scores
   * decide, or the champion, was given on those strokes (`scoredAwardsStand`), so a different figure is refused in words and
   * nothing of the edit is written; the same figure again, or a name, is saved and the round's figure stays. Asked behind the
   * event's lock, where an award is written, with the entry and the un-freeze in the same transaction: an award landing at
   * the same moment waits, and is then given on the figures it reads.
   */
  // The entry's one write, on the client it is handed: the shared one, or the transaction that holds the tournament's lock.
  const writeEntry = (db: Pick<Prisma.TransactionClient, "player">) => db.player.updateMany({ where: { id: playerId, eventId, ...guard }, data });
  const casual = data.handicap !== undefined && isMatch((await prisma.event.findUnique({ where: { id: eventId }, select: { shape: true } }))?.shape);
  const wrote = !casual
    ? await writeEntry(prisma)
    : await refusedIfBusy(
        () =>
          prisma.$transaction(
            async (tx): Promise<{ count: number } | { ok: false; error: string }> => {
              await lockEventFirst(tx, eventId);
              const frozen = { eventId, playerId, frozen: { not: null } };
              const stands = (await tx.roundHandicap.count({ where: frozen })) > 0 && (await scoredAwardsStand(tx, eventId));
              if (stands && data.handicap !== player.handicap) return { ok: false, error: ROUND_HAS_A_WINNER };
              const { count } = await writeEntry(tx);
              if (count > 0 && !stands) {
                await tx.roundHandicap.updateMany({
                  where: frozen,
                  data: { frozen: null, frozenExact: null, frozenParStrokes: null, frozenPar: null, frozenIndex: null, frozenAt: null },
                });
              }
              return { count };
            },
            { maxWait: 5_000, timeout: 15_000 },
          ),
        EVENT_BUSY_REFUSAL,
      );
  if (!("count" in wrote)) return wrote;
  if (wrote.count === 0) {
    const now = await prisma.player.findFirst({ where: { id: playerId, eventId } });
    if (!now) return { ok: false, error: "Player not found." };
    const again = pressAsSeen(SIGNUP_FACTS, signupHeld(now), patch);
    await refresh();
    if (!again.ok) return signupRefusal(again.fact, now, patch);
    return { ok: false, error: `${now.name}'s details were changed on another screen. Look again before saving.` };
  }

  // Correcting a detail here corrects it on the roster too — that's the point
  // of having one record per person: on the member the entry is filed under,
  // gaps filled. AN EDIT KEEPS ITS MEMBER (Golf, 22 Dec 2026, Q2): it never
  // finds anybody again by name or address, so a mobile typed for the son is
  // never written on his father and the son's entry never moves to him. An entry
  // filed under nobody may be linked, by `whoIsEntering`, as Add would link it.
  //
  // Not a guest already on the roster: a guest is matched onto nobody, so
  // re-resolving would add a fresh row of theirs on every correction. Their row
  // is the one they were given when entered (design §4.3).
  const guest = isGuest(player);
  if (organizationId && !(guest && player.memberId)) {
    const memberId = await upsertMember(organizationId, {
      name: (data.name as string) ?? player.name,
      email: (data.email as string) ?? player.email,
      phone: (data.phone as string) ?? player.phone,
      ghin: (data.ghin as string) ?? player.ghin,
      homeClub: player.homeClub,
      handicap: (data.handicap as number) ?? player.handicap,
      handicapType: (data.handicapType as string) ?? player.handicapType,
      handicapSource: (data.handicapSource as string) ?? player.handicapSource,
      guest,
    },
      // Details only: an existing member's index is changed through
      // `setPlayerIndex`, which asks first (2026-10-16).
      "staff-details",
      prisma,
      // An entry filed under nobody is never linked to a member another entry of the event has.
      { known: player.memberId, taken: player.memberId ? undefined : await membersInTheEvent(organizationId, eventId, playerId) },
    );
    if (memberId && memberId !== player.memberId) {
      await prisma.player.update({ where: { id: playerId }, data: { memberId } });
    }
  }

  if (emailChanged) {
    const newEmail = data.email as string;
    // The player's old email, if any, no longer belongs to them — revoke the
    // access it granted before (re-)syncing whatever the new one grants.
    if (oldEmail) await revokePlayerAccount(eventId, oldEmail);
    if (newEmail) await syncPlayerAccount(eventId, (data.name as string) ?? player.name, newEmail);
  }
  await refresh();
  return { ok: true };
}

/**
 * Take a player out of the field.
 *
 * Deletes an entry that has no history, and WITHDRAWS one that has. The
 * difference matters because `Scorecard.playerId`, `Match.playerAId` and
 * `Match.playerBId` are plain String columns with no relation and no cascade:
 * deleting a player who has played leaves rows pointing at somebody who no
 * longer exists, and the screens then render a match between a name and a gap.
 *
 * `withdrawn` is the status the schema has documented as the intended soft
 * path since it was written, and no code set or read it. It needs no special
 * handling downstream — the field, the standings and every handicap map are
 * built from `status === "confirmed"`, so a withdrawal drops out of all of
 * them, while `state.players` keeps the row so the matches they did play still
 * have a name on them.
 */
// `keepDefaultStakes` beside it: a stake paid by default is not refunded by
// leaving — see there.
// `hasPlayingHistory` — whether removing this person would DESTROY something —
// lives in services/playing-history.ts, shared with the member's own
// `withdrawMyEntry` so both doors keep a player with history the same way.
//
// AFTER LAUNCH, A WITHDRAWAL IS NEVER A DELETE (day-of field changes, PR A).
// On the morning of play nearly everybody drawn has no card yet, so "no
// history, delete" made a drawn player who never teed off vanish, leaving only
// an audit line — no WD, no DNS, nobody to put back. Once launched, a confirmed
// player in a tournament is kept as `withdrawn`; before launch an entry with no
// history is still deleted (a typo, a list cleared to re-import), and a casual
// round keeps its own rule. Open to an Assistant as well as the Organizer, at
// every stage before completed, in every family (`fieldChangeAllowed`); "Put
// back" (`reinstateWithdrawn`) undoes a mistaken tap.
//
// RETURNED, NEVER THROWN: this threw "Configuration is locked" through
// `assertUnlocked`, which a production build blanks into "Application error".
export type RemoveResult =
  | { ok: true; outcome: "deleted" | "withdrawn" | "missing"; said: string }
  | { ok: false; error: string };

/** Whether a removal from this tournament now keeps the entry as withdrawn (`launchedForWithdrawal`). */
async function launchedForTakingOut(eventId: string): Promise<boolean> {
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { status: true, shape: true } });
  return !!event && launchedForWithdrawal(event);
}

/**
 * ONE ENTRY TAKEN OUT, AND NOTHING MORE: kept as withdrawn or deleted, the sign-in taken away, and the line on the record.
 * Who moves in from the waiting list is the caller's: once for a single removal, and ONCE AFTER ALL of a Delete selected.
 */
async function takeOut(
  eventId: string,
  player: { id: string; status: string; name: string; email: string },
  launched: boolean,
): Promise<{ played: boolean; keep: boolean } | { ok: false; error: string }> {
  // The one keep path (`withdrawEntry`), shared with a replacement on the tee sheet.
  // The draw is asked on this transaction (`keepPublishedDraw`), the event locked first, so a knockout result landing
  // at the same moment waits for it (n14).
  const gone = await refusedIfBusy(
    () =>
      prisma.$transaction(
        async (tx) => {
          await lockEventFirst(tx, eventId);
          return withdrawEntry(tx, eventId, player, { launched });
        },
        { maxWait: 5_000, timeout: 15_000 },
      ),
    EVENT_BUSY_REFUSAL,
  );
  if ("ok" in gone) return gone;
  const { played, keep } = gone;
  if (player.email.trim()) await revokePlayerAccount(eventId, player.email);
  // On the record ("Recent changes to the field") — the organizer's removal, in
  // the same list as a member's own withdrawal.
  //
  // Worded by what they HAD: an entry awaiting approval was never in the field,
  // so turning it away is declining it, and somebody on the waiting list leaves
  // the list — "removed from the field" was false for both (2026-09-28).
  await logAudit(
    eventId,
    "removed",
    player.status === "pending"
      ? `${player.name}'s entry was declined.`
      : player.status === "waitlisted"
        ? `${player.name} was taken off the waiting list.`
        : played
          ? `${player.name} was withdrawn from the field (their results are kept).`
          : keep
            ? `${player.name} was withdrawn from the field.`
            : `${player.name} was removed from the field.`,
  );
  return { played, keep };
}

export async function removeSignup(playerId: string): Promise<RemoveResult> {
  const eventId = await requireStaffEvent();
  if (typeof playerId !== "string" || !playerId) return { ok: false, error: "Choose a player." };
  const refused = await fieldRefusal(eventId, "withdraw");
  if (refused) return { ok: false, error: refused };
  const player = await prisma.player.findUnique({ where: { id: playerId } });
  if (!player || player.eventId !== eventId) return { ok: true, outcome: "missing", said: "" };
  const launched = await launchedForTakingOut(eventId);
  const out = await takeOut(eventId, player, launched);
  if ("ok" in out) return out;
  const { keep } = out;

  /**
   * Promote the earliest waitlisted signup if a confirmed spot opened. True of
   * a withdrawal as much as a deletion — the place in the field is free either
   * way, which is the whole reason a club keeps a waitlist.
   *
   * IT NOW CHECKS THAT THERE IS ROOM. This promoted somebody on every departure
   * regardless of the limit, so a field an organizer had just shrunk was pushed
   * back over it one withdrawal at a time — and each promoted player was
   * emailed "you're in, your place is held" for a place that did not exist.
   *
   * `drainWaitlist` is the same arithmetic that fills a field when the capacity
   * goes UP, which is the fault this shares a root with. Doing it here rather
   * than inline also means the limit is read from `playerCountMode` rather than
   * from `capacity`, which goes stale the moment an organizer sets a manual
   * field size.
   *
   * `promoteFromWaitlist` is that rule, answering WHO moved in, so the
   * organizer is told the reserve has no tee time yet.
   */
  const movedIn = player.status === "confirmed" ? await promoteFromWaitlist(eventId) : [];

  await refresh();
  return {
    ok: true,
    outcome: keep ? "withdrawn" : "deleted",
    said: await withdrawalWords(eventId, player, keep, launched, movedIn),
  };
}

/**
 * THE RESULTS LINE AND THE SHORT GROUP, after a withdrawal once launched
 * (day-of field changes, PR B). "WD" for a player who had begun, "DNS" for one
 * who had not — the office's codes, as the results sheet lists them
 * (`resultsSheetRows`). And where they were drawn on a published sheet for a
 * round they have not begun: the group goes out short at its time (Rule 5.3a),
 * said as the club says it — "Group 3 goes out as a twosome".
 */
async function sheetWords(eventId: string, player: { id: string; name: string }): Promise<string[]> {
  const [cards, stages, terms] = await Promise.all([
    prisma.scorecard.findMany({ where: { eventId, playerId: player.id }, select: { stageId: true, strokes: true } }),
    prisma.stage.findMany({
      where: { eventId },
      orderBy: { position: "asc" },
      select: { id: true, type: true, holes: true, nine: true, position: true, teeSheet: true, teeSheetPublished: true, closedAt: true },
    }),
    golfTermsForEvent(eventId),
  ]);
  const begunIn = new Set(cards.filter((c) => hasAnyHole(c.strokes)).map((c) => c.stageId));
  // Only where the results ARE a stroke sheet: a drawn field's result is its matches, recorded as walkovers.
  const family = (await fieldFactsFor(eventId))?.family;
  const out = family === "stroke" || family === "stableford" ? [resultsLine(player.name, begunIn.size > 0)] : [];

  const round = stages.find((s) => s.teeSheetPublished && !s.closedAt && !begunIn.has(s.id) && parseTeeSheet(s.teeSheet)?.groups.some((g) => g.playerIds.includes(player.id)));
  const sheet = round ? parseTeeSheet(round.teeSheet) : null;
  if (round && sheet) {
    const field = new Set((await prisma.player.findMany({ where: { eventId, status: "confirmed" }, select: { id: true } })).map((p) => p.id));
    const short = groupLeftShort(sheet, player.id, field);
    // A group still four strong (it had five) is not short; `shortGroupLine` says nothing then.
    const line = short ? shortGroupLine(roundLabel(stages, round.id), short, terms) : null;
    if (line) out.push(line);
  }
  return out;
}

/**
 * WHAT THE ORGANIZER IS TOLD AFTER TAKING SOMEBODY OUT (day-of field changes,
 * PR A, words section 5.3). Their scores and side-game entries stay on the
 * record and nothing moves money (Hard rule 7); a reserve who moved in has no
 * tee time yet; in a drawn field the matches they will not play are recorded
 * as walkovers by the committee, never awarded by the app.
 */
async function withdrawalWords(
  eventId: string,
  player: { id: string; name: string; status: string },
  kept: boolean,
  launched: boolean,
  movedIn: string[],
): Promise<string> {
  const name = player.name;
  if (player.status === "pending") return `${name}’s entry was declined.`;
  if (player.status === "waitlisted") return `${name} is off the waiting list.`;
  if (!kept) return movedIn.length ? `${name} is out. ${movedInWords(movedIn)} moved in from the waiting list.` : `${name} is out.`;
  const parts = [`${name} is out.`];
  // PR B: how the results list them, and the group they leave short on a published sheet.
  if (launched) parts.push(...(await sheetWords(eventId, player)));
  if (movedIn.length) {
    parts.push(`${movedInWords(movedIn)} moved in from the waiting list.`);
    if (launched) parts.push(`${movedInWords(movedIn)} ${movedIn.length === 1 ? "has" : "have"} no tee time yet: put them in a group on the Tee sheet.`);
  }
  if (launched) {
    const facts = await fieldFactsFor(eventId);
    const family = facts?.family;
    if (family === "knockout" || family === "flightedKnockout") {
      parts.push("If their tie is still to play, record it as a walkover on the Bracket.");
    } else if (family === "match" || family === "roundRobinFlights" || family === "league") {
      const theirs = await prisma.match.findMany({
        where: { eventId, OR: [{ playerAId: player.id }, { playerBId: player.id }] },
        select: { stageId: true, playerAId: true, playerBId: true, holes: true, forfeitedBy: true },
      });
      const startOf = await matchStartsFor(eventId);
      const unplayed = theirs.filter((m) => !storedMatchIsOver(m, startOf(m).startHole)).length;
      if (unplayed > 0) {
        parts.push(`${unplayed} unplayed ${unplayed === 1 ? "match" : "matches"}: record ${unplayed === 1 ? "it" : "them"} as ${unplayed === 1 ? "a walkover" : "walkovers"} on Score entry.`);
      }
    }
  }
  // The cup's matches he leaves, by name, and what the Committee may do (H10 F5). Before launch too: a lineup is a draft then.
  parts.push(...(await leftInLineup(eventId, player)));
  parts.push("Their scores and side-game entries stay on the record. The app records who owes what; you settle outside it.");
  return parts.join(" ");
}

/** "Pat", "Pat and Lee", "Pat, Lee and Kim". */
function movedInWords(names: string[]): string {
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * Bulk delete — e.g. clearing a list before re-uploading a corrected CSV.
 *
 * Reports what it did per outcome, because the two are not the same act and
 * the screen has to be able to say which happened to whom.
 */
export async function removeSignups(
  playerIds: string[],
): Promise<{ deleted: number; withdrawn: number; missing: number; movedIn?: string[]; error?: string }> {
  const eventId = await requireStaffEvent();
  const tally = { deleted: 0, withdrawn: 0, missing: 0 };
  // Not a day-of act: after launch players are withdrawn one at a time (the one field rule).
  const refused = await fieldRefusal(eventId, "bulk");
  if (refused) return { ...tally, error: refused };
  if (!Array.isArray(playerIds)) return { ...tally, error: "Choose the players to remove." };
  // Each removal is the single one's, asked the same rule.
  const withdrawRefused = await fieldRefusal(eventId, "withdraw");
  if (withdrawRefused) return { ...tally, error: withdrawRefused };
  // Only this tournament's entries: an id from another one is "missing", as the single removal says it.
  const rows = await prisma.player.findMany({ where: { id: { in: playerIds.filter((id): id is string => typeof id === "string" && !!id) }, eventId } });
  const byId = new Map(rows.map((p) => [p.id, p]));
  const launched = await launchedForTakingOut(eventId);
  let freed = 0;
  let busy = "";
  for (const id of playerIds) {
    const player = typeof id === "string" ? byId.get(id) : undefined;
    // Once each, in the order chosen, whatever the selection repeats.
    if (!player || !byId.delete(id)) {
      tally.missing += 1;
      continue;
    }
    const out = await takeOut(eventId, player, launched);
    // Somebody else was saving this tournament: this one stays entered, and it is said. The rest are still taken out.
    if ("ok" in out) {
      busy = out.error;
      continue;
    }
    tally[out.keep ? "withdrawn" : "deleted"] += 1;
    if (player.status === "confirmed") freed += 1;
  }
  /**
   * THE WAITING LIST MOVES ONCE, AFTER EVERY REMOVAL (Golf, 22 Dec 2026, Q1). Moved one removal at a time, the next
   * person waiting was emailed "you're in" while the rest of the selection was still entered, and somebody this very
   * press removed could be moved in, told and recorded first. Now the places freed are counted against the limit as it
   * stands once all are out, and the first that many waiting move in, each told once, after the removals.
   */
  const movedIn = freed > 0 ? await promoteFromWaitlist(eventId) : [];
  await refresh();
  return { ...tally, ...(movedIn.length ? { movedIn } : {}), ...(busy ? { error: busy } : {}) };
}

/**
 * PUT BACK — undo a withdrawal (day-of field changes, PR A).
 *
 * A mistaken tap on the morning is the case it is for: before this only a
 * disqualification could be undone, and a withdrawn player could not even be
 * re-entered (`addSignup` refuses them as a duplicate, rightly). Open whenever
 * a withdrawal is — every family, every stage before completed, an Assistant
 * as well as the Organizer — through the one field rule.
 *
 * Back into the field when there is room, and onto the waiting list when the
 * place they left has been taken by a reserve in the meantime: nobody already
 * told "you're in" is put out by an undo. Their seed is unchanged, so on the
 * waiting list they are where they always queued. Their cards were never
 * deleted, so whatever they had played is theirs again.
 */
export async function reinstateWithdrawn(playerId: string): Promise<{ ok: true; said: string } | { ok: false; error: string }> {
  const eventId = await requireStaffEvent();
  if (typeof playerId !== "string" || !playerId) return { ok: false, error: "Choose a player." };
  const refused = await fieldRefusal(eventId, "reinstate");
  if (refused) return { ok: false, error: refused };
  // Looked up WITHIN this tournament, so an id from another one finds nothing.
  const player = await prisma.player.findFirst({ where: { id: playerId, eventId } });
  if (!player) return { ok: false, error: "That player isn't in this tournament." };
  if (player.status !== "withdrawn") return { ok: false, error: `${player.name} hasn’t withdrawn.` };
  const event = await prisma.event.findUnique({ where: { id: eventId }, include: COURSE_REF });
  if (!event) return { ok: false, error: "Event not found." };
  const casualFull = await casualRoundFull(event, 1);
  if (casualFull) return { ok: false, error: casualFull };

  /**
   * COUNTED AND PLACED UNDER THE ENTRY LOCK (QA, 22 Dec 2026, condition 7), as Add player and the entry link are. Counted
   * outside it, an Add at the other desk between this count and this write was confirmed into the same last place, and
   * both were told they were in. Still withdrawn when the lock is had, or it was put back already: nothing more to do.
   */
  const limit = await fieldLimitFor(event);
  const place = await withEventIntakeLock(eventId, async (tx) => {
    const fresh = await tx.player.findFirst({ where: { id: player.id, eventId }, select: { status: true } });
    if (fresh?.status !== "withdrawn") return null;
    const confirmedCount = await tx.player.count({ where: { eventId, status: "confirmed" } });
    const placed = placementOnApproval(limit, confirmedCount);
    await tx.player.update({ where: { id: player.id }, data: { status: placed } });
    return placed;
  });
  if (place === null) return { ok: false, error: `${player.name} hasn’t withdrawn.` };
  // `removeSignup` took their sign-in away with the place; it comes back with it.
  if (player.email.trim()) await syncPlayerAccount(eventId, player.name, player.email);
  await logAudit(
    eventId,
    "put-back",
    place === "confirmed"
      ? `${player.name} was put back in the field.`
      : `${player.name} was put back on the waiting list: the field is full.`,
  );
  await refresh();
  return {
    ok: true,
    said:
      place === "confirmed"
        ? `${player.name} is back in the field.${isLaunched(event.status) ? " Check they still have a group on the Tee sheet." : ""}`
        : `The field is full, so ${player.name} is back on the waiting list.`,
  };
}

/* CSV parsing lives in src/lib/csv.ts, shared with the roster importer. The
   two have different rules about what a row must contain, but they must
   agree on what a column is — a club whose spreadsheet says "Hcp Index"
   should not be understood by one screen and rejected by the other. */

export interface CsvImportResult extends LinesNotPeople, NamedLines {
  imported: number;
  skippedDuplicates: number;
  skippedInvalid: number;
  error?: string;
  /** True when an entry without an email switched this tournament to Round Codes as well as email. */
  codesTurnedOn?: boolean;
  /** Members and guests imported, for the line under the button. */
  members?: number;
  guests?: number;
  /** Guest rows whose file carried an email, imported without it. */
  emailsDropped?: number;
  /** Players the file's Tee column put on the set it names, through the Tees box's own action (E2). */
  onFileTees?: number;
  /**
   * Rows entered but NOT put on the tees their cell names, each with why: nobody is left half done without being told.
   * A set the course doesn't have, a name two courses share, a set somebody chose while the list was importing, or the Tees box's own
   * refusal, in its words.
   */
  teesNotSet?: { name: string; why: string }[];
  /** The Tee column moved nobody on this tournament (policy, or no course yet): Check the list's own line, said again. */
  teesLine?: string;
  /** Entered with no link to Members, because the app cannot tell which member they are. Absent when there are none. */
  notLinked?: NameLines[];
  /** Rows left out because nothing tells them apart from another row of that name in the file. Absent when there are none. */
  sameName?: NameLines[];
  /** The lines that went in beside somebody of that name who may be the same person (`besideOneSay`), in sentences. Absent when there are none. */
  besideSaid?: string[];
  /** Rows left out because a player of another name has their email. Never among the duplicates. Absent when there are none. */
  emailTaken?: NameLines[];
  /** Handicaps the file gave that could not be read ("12..4", "54.1", "Scr"): the player was entered with none, and is named. Absent when there are none. */
  unread?: LinesSaid;
  /**
   * What the file's columns and cells were read as, in sentences: one fact in two columns with one of them empty ("Mobile has nothing in
   * it, so Phone was used."), which of two name columns was used, and a handicap that may be written with a comma (`commaHandicapsSay`).
   * Absent when there is none.
   */
  columnsSaid?: string[];
  /** Headings the app has no column for, to name (`ignoredColumnsSay`), as the member import does. Absent when there are none. */
  unknownColumns?: string[];
}

/** One row of the preview: what the import will do with it. Masked: the screen needs to recognise, not copy. */
export interface CsvPreviewRow {
  row: number;
  name: string;
  email: string;
  handicapId: string;
  /** As the field shows it ("12.4", "+1.2", "No index") — `indexLabel`'s words, never a bare figure. */
  handicapLabel: string;
  standing: EntryStanding;
  check: StandingCheck | null;
  rosterName: string;
  skip: SignupRowPlan["skip"];
  because?: SignupRowPlan["because"];
  /** Entered, and so is another line of his name and member number (`oneNumberSay`): beside the row, to be checked. */
  onOneNumber?: true;
  /** Entered beside somebody of that name who may be the same person (`besideOneSay`). Absent for every other line. */
  besideOne?: BesideOne;
  emailDropped: boolean;
  /** The set the file's Tee cell will put this player on, by its stored name ("White" for "white"); "" for none (E2). */
  tee: string;
  /** Why the cell will not move them, beside the row: a set the course doesn't have, a name two courses share, or a skip. */
  teeCheck: string | null;
}

/**
 * `teeLine`: only for a file with a Tee column, the line above the rows saying what that column will do. `unread`, `LinesNotPeople`
 * and `columnsSaid` are what the import will answer of the same file (`CsvImportResult`), said before anything is entered: a handicap
 * that may be written with a comma is named for the rows that will be entered, in the import's own words.
 */
export type CsvPreviewResult =
  | ({ ok: true; rows: CsvPreviewRow[]; teeLine?: string; unread?: LinesSaid; columnsSaid?: string[]; unknownColumns?: string[] } & LinesNotPeople & NamedLines)
  | { ok: false; error: string };

/** The field as an entry list is judged against it, on the client it is handed: the import asks again under its lock, on the lock's own. */
const fieldToJudge = (db: Prisma.TransactionClient, eventId: string) =>
  db.player.findMany({
    where: { eventId },
    select: { email: true, name: true, ghin: true, handicap: true, handicapType: true, handicapSource: true, teeId: true, status: true, standing: true, memberId: true, member: { select: { email: true, ghin: true, memberNumber: true } } },
  });
type FieldToJudge = Awaited<ReturnType<typeof fieldToJudge>>;

/**
 * THE ENTRY LIST, READ ONCE FOR THE PREVIEW AND THE IMPORT (no-email player
 * identity, PR 1). Every refusal about the FILE (empty, no name column, a
 * casual round past eight, no phone column where one is collected) is here, so
 * the preview refuses exactly what the import would. Every decision about a
 * ROW is `planCsvSignups`.
 */
async function readEntryList(
  eventId: string,
  event: { organizationId: string; requirePhone: boolean; id: string; shape: string },
  csv: unknown,
  rawChoices: unknown,
): Promise<
  | { error: string }
  | {
      table: CsvTable;
      plan: SignupRowPlan[];
      /** The same judging of the same file against the field as it is NOW: one rule, asked again. */
      judge: (field: FieldToJudge) => SignupRowPlan[];
      filedUnder: Set<string>;
      roster: HeldMember[];
      /** What Members held of each name before the file. */
      members: OnMembers;
      /** What the columns were read as, to be said by the check and the import alike: which of two was used, and a Notes column's end. */
      columnsSaid: string[];
      /** The headings nothing was read under. Absent when there are none. */
      ignored: { unknownColumns?: string[] };
    }
> {
  if (typeof csv !== "string") return { error: "The file is empty." };
  /**
   * Parsed with the shared reader, the same one the roster import uses.
   *
   * This had its own header handling and looked only for a single "name"
   * column, so a club system exporting "First Name,Last Name" — at least as
   * common as one combined column — loaded onto the roster and was rejected
   * from the entry list, on the same file, in the same app. Two readers of one
   * format is how that happens; there is now one.
   */
  const table = parseCsv(csv);
  if (!table) return { error: "The file is empty." };
  // A file that cannot be read to its end is not read at all (`fileRefusal`), and says which line stops it.
  const notRead = fileRefusal(table);
  if (notRead) return { error: notRead };
  const tooLong = csvRowsRefusal(table.rows.length);
  if (tooLong) return { error: tooLong };
  if (!hasNameColumn(table)) {
    return {
      error:
        'Couldn\'t find a name column in the header row. Expected a header like: name, handicap, email, phone — or first name and last name in separate columns.',
    };
  }
  // One fact in two columns: refused where both hold anything, read and said where one is empty (`doubledColumns`). Before a row is read.
  const doubled = doubledColumns(table);
  if (doubled.refusal) return { error: doubled.refusal };
  // Before anything is written: a casual round cannot be imported past eight people. A total under eight names is not a ninth.
  const casualFull = await casualRoundFull(event, peopleIn(table));
  if (casualFull) return { error: casualFull };
  // Same rule as every other way in: the organizer's setting, on any plan.
  // Refused at the header rather than row by row: a file with no phone column
  // at all would otherwise be read as a hundred individually invalid rows, and
  // the organizer would be told "skipped 100" with no hint that one missing
  // column caused it.
  const needsPhone = phoneRequiredFor(event.requirePhone);
  if (needsPhone && !table.columns.includes("phone")) {
    return {
      error:
        'Couldn\'t find a "phone" column in the header row — this tournament collects a mobile number for every member (never a guest). Add a phone column, or enter the field by hand.',
    };
  }
  /**
   * De-duplicated on email where there is one, and on name where there is not
   * (`planCsvSignups`). The name check was removed once, correctly, because it
   * drops the second real John Smith — and put back when lists without
   * addresses arrived, because a file of names would otherwise re-import in
   * full on every upload. Email remains the key whenever an entry has one.
   */
  const [entered, roster] = await Promise.all([
    fieldToJudge(prisma, eventId),
    prisma.member.findMany({ where: { organizationId: event.organizationId }, select: MEMBER_HELD }),
  ]);
  // The names on Members BEFORE the file: the import adds to `roster` as it goes, and a guest the file put there is still a guest.
  const rosterNames = roster.map((m) => m.name);
  const members = onMembers(roster);
  const choices = readChoices(rawChoices, table.rows.length);
  const judge = (field: FieldToJudge): SignupRowPlan[] => {
    const existing = field.map((p): SignupFacts["existing"][number] => ({
      ...p,
      onNoTees: p.teeId === null,
      left: !hasLeftTheField(p.status) ? null : p.status === "disqualified" ? "disqualified" : "withdrawn",
      inField: p.status === "confirmed",
      emailBox: !isGuest(p) && (p.status === "confirmed" || p.status === "waitlisted"),
    }));
    return planCsvSignups(table, { existing, rosterNames, needsPhone, members }, choices);
  };
  const plan = judge(entered);
  const oneName = tooManyOfOneName(plan);
  if (oneName) return { error: oneName };
  const unknownColumns = unusedHeadings(table);
  return {
    table,
    plan,
    judge,
    filedUnder: membersAlreadyIn(entered, roster),
    roster,
    members,
    columnsSaid: [...doubled.said, ...runsOnSay(runsOnLines(table)), ...(columnHolds(table, "notes") ? [NOTES_NOT_KEPT] : [])],
    ignored: unknownColumns.length > 0 ? { unknownColumns } : {},
  };
}

/** Whether everybody the list enters gets a place, as the import will count it. Asked only where a sentence turns on it. */
async function placeForAll(event: Parameters<typeof fieldLimitFor>[0] & { id: string }, plan: readonly SignupRowPlan[]): Promise<boolean> {
  if (!plan.some((p) => p.besideOne || p.onOneNumber)) return true;
  const capacity = await fieldLimitFor(event);
  if (capacity <= 0) return true;
  return (await prisma.player.count({ where: { eventId: event.id, status: "confirmed" } })) + plan.filter((p) => !p.skip).length <= capacity;
}

/**
 * WHAT THE FILE WILL DO, BEFORE IT DOES IT ("Check the list"). Staff-only and
 * read-only: it writes nothing, and the import re-reads the file rather than
 * trusting what this said.
 */
export async function previewCsvSignups(csv: string): Promise<CsvPreviewResult> {
  const eventId = await requireStaffEvent();
  const event = await prisma.event.findUnique({ where: { id: eventId }, include: COURSE_REF });
  if (!event) return { ok: false, error: "Event not found." };
  const refused = await fieldRefusal(eventId, "bulk");
  if (refused) return { ok: false, error: refused };
  const read = await readEntryList(eventId, event, csv, {});
  if ("error" in read) return { ok: false, error: read.error };
  /**
   * THE TEE COLUMN, SAID BEFORE ANYTHING IS SAVED (E2; Golf Product Lead ruling, 22 Dec 2026). Only for a file that has
   * one: a file without it sees no new words. Each row shows the set it will be put on by its stored name, or why it
   * will not be moved; the line above the rows says what the column does on this tournament.
   */
  const tees = read.table.columns.includes("preferredTee") ? await fileTeesFor(eventId, settingsOf(event).teePolicy) : null;
  // The handicaps nobody can read, of the rows that will be entered: named here as the import will name them (`unreadFiguresSay`).
  const unread: LineSaid[] = [];
  // And the handicaps that may be written with a comma, 12,4 not quoted, of the same rows (`commaInHandicap`).
  const commas: CommaLine[] = [];
  const allHaveAPlace = await placeForAll(event, read.plan);
  const rows: CsvPreviewRow[] = read.plan.map((p) => {
      const besideOne = besideOnPlan(p, allHaveAPlace);
      const said = tees ? saidCell(read.table, read.table.rows[p.row], "preferredTee") : "";
      const match = tees && !p.skip ? matchFileTee(said, tees) : null;
      // A row already in the field is skipped whole: the file never beats tees already set, by hand or otherwise.
      const teeCheck = tees && (p.skip === "duplicate" || p.skip === "email-not-added") && p.because !== "listed-twice" && p.because !== "number-on-list" && said ? inFieldTeeCheck(said, tees, p.onNoTees === true) : match ? fileTeeCheck(match) : null;
      const hcp = parseHandicapInput(handicapCell(read.table, read.table.rows[p.row]));
      if (!hcp.ok && !p.skip) unread.push(lineSaid(p.line, p.name, handicapCell(read.table, read.table.rows[p.row])));
      const written = p.skip ? null : commaInHandicap(read.table, read.table.rows[p.row]);
      if (written) commas.push(commaLine(p.line, p.name, written));
      // "6.8 (9)" where the file says nine holes: the list is checked on what will be stored, not on half of it.
      const handicapType = saidHandicapType(cell(read.table, read.table.rows[p.row], "handicapType")) ?? "18";
      return {
        row: p.row,
        name: p.name,
        email: maskEmail(p.email),
        handicapId: maskHandicapId(p.handicapId),
        handicapLabel: indexLabel({ handicap: hcp.ok ? hcp.value : 0, handicapType, handicapSource: hcp.ok ? hcp.source : "none" }),
        standing: p.standing,
        check: p.check,
        rosterName: p.rosterName,
        skip: p.skip,
        because: p.because,
        ...(p.onOneNumber ? { onOneNumber: true as const } : {}),
        ...(besideOne ? { besideOne } : {}),
        emailDropped: p.emailDropped,
        tee: match?.kind === "set" ? match.name : "",
        teeCheck,
      };
  });
  return {
    ok: true,
    ...(tees ? { teeLine: FILE_TEE_LINE[tees.state] } : {}),
    rows,
    unread: linesSaid(unread),
    ...namedLines(read.plan, "check", allHaveAPlace, launchedForWithdrawal(event)),
    ...linesNotPeople(read.table),
    ...read.ignored,
    ...(read.columnsSaid.length + commas.length ? { columnsSaid: [...read.columnsSaid, ...commaHandicapsSay(commas, "check")] } : {}),
  };
}

/**
 * Import an entry list. `choices` are the preview's switches, row → member or
 * guest; they are read again here (`readChoices`), never trusted, and a row
 * nobody switched takes the default (`defaultStanding`).
 */
export async function importCsvSignups(csv: string, choices?: Record<number, string>): Promise<CsvImportResult> {
  const eventId = await requireStaffEvent();
  const event = await prisma.event.findUnique({ where: { id: eventId }, include: COURSE_REF });
  if (!event) return { imported: 0, skippedDuplicates: 0, skippedInvalid: 0, error: "Event not found." };
  // A sentence, not a throw — the same reasoning as `addSignup`: the import sat
  // beside the Add form, ungated, on a locked tournament. A list is not a
  // day-of act, so after launch it stays locked (the one field rule, "bulk").
  const refused = await fieldRefusal(eventId, "bulk");
  if (refused) return { imported: 0, skippedDuplicates: 0, skippedInvalid: 0, error: refused };
  const read = await readEntryList(eventId, event, csv, choices);
  if ("error" in read) return { imported: 0, skippedDuplicates: 0, skippedInvalid: 0, error: read.error };
  const { table, plan } = read;
  // The Tee column, matched AGAIN here: the import never trusts what Check the list said (E2, 22 Dec).
  const tees = table.columns.includes("preferredTee") ? await fileTeesFor(eventId, settingsOf(event).teePolicy) : null;

  /**
   * AN ENTRY WITHOUT AN EMAIL TURNS ROUND CODES ON, rather than being refused
   * (Ajay, 2026-09-28 for a names-only list; 2026-11-07 for any member without
   * one, and every guest). After every refusal about the file, so a file that
   * is going to be turned away does not change the tournament's sign-in on its
   * way out. `codesOnForAnEntryWithoutEmail` is the one place this happens.
   */
  const accepted = plan.filter((p) => !p.skip);
  const codesTurnedOn =
    accepted.some((p) => !p.entryEmail) &&
    (await codesOnForAnEntryWithoutEmail(eventId, "the imported list has players without an email address"));

  // The plan's field cap over the stored number — see `addSignup`.
  const capacity = await fieldLimitFor(event);
  const unlimited = capacity <= 0;

  let imported = 0;
  let members = 0;
  let guests = 0;
  let emailsDropped = 0;
  let onFileTees = 0;
  const teesNotSet: { name: string; why: string }[] = [];
  let teesHeld = false;

  // Only the members the club still holds on a nine-hole index: usually nobody.
  const nineHoleMembers = new Map(
    (
      await prisma.member.findMany({
        where: { organizationId: event.organizationId, handicapType: "9" },
        select: { id: true, handicap: true, handicapType: true },
      })
    ).map((m) => [m.id, m]),
  );

  /**
   * WHO EACH LINE IS, SETTLED BEFORE THE LOCK, as `register.ts` settles its member before its own: `whoIsEntering`
   * (through `upsertMember`) for each, never onto a member an earlier line or an entry already in the field is filed
   * under. A line nothing settles enters filed under nobody, and no member is written for it (design 6.2).
   */
  const taken = new Set(read.filedUnder);
  /** The members this press put on the club's list itself: what it takes back, under the lock, for a line that turns out not to go in. */
  const madeHere = new Set<string>();
  const lines: Array<{
    /** Its row in the file, which is what it is judged again by. */
    row: number;
    name: string;
    memberId: string | null;
    handicap: number;
    kind: ReturnType<typeof kindOfFigure>;
    handicapSource: string;
    standing: EntryStanding;
    email: string;
    phone: string;
    ghin: string;
    homeClub: string;
    preferredTee: string;
    gender: string;
    guest: boolean;
    emailDropped: boolean;
    /** The handicap cell the reader could not read, to name once the line is entered. Null where it was read, or gave nothing. */
    notRead: LineSaid | null;
    /** A handicap that may be written with a comma (`commaInHandicap`), to name once the line is entered. Null for every other line. */
    comma: CommaLine | null;
  }> = [];
  for (const p of accepted) {
    const cols = table.rows[p.row];
    const guest = p.standing === GUEST;
    const name = p.name;
    const emailKey = p.entryEmail;
    // Same reading as the public form, for the same reason: parseFloat("+2.4")
    // is 2.4, and a plus handicap is 2.4 the other way. An entry list is where
    // the club's better players arrive, so this is the importer where the sign
    // was wrong most often.
    const hcp = parseHandicapInput(handicapCell(table, cols));
    // 12,4 not quoted: where the app is sure, the readers gave a blank for both cells, here and in the plan; either way it is named.
    const written = commaInHandicap(table, cols);
    const handicap = hcp.ok ? hcp.value : 0;
    // An empty cell, no handicap column at all, or something unreadable are all
    // the absence of a handicap rather than a scratch one — and the roster has
    // to be told which, or a spring CSV without an index column silently
    // rewrites every stored handicap in the club to 0.
    const handicapSource = hcp.ok ? hcp.source : "none";
    // One reading, shared with the roster importer — see `parseHandicapType`.
    const said = saidHandicapType(cell(table, cols, "handicapType"));
    // A guest is never asked for a mobile, and none is kept (ruled 2026-11-07).
    const phone = guest ? "" : saidCell(table, cols, "phone");
    // THE COLUMNS THE ROSTER IMPORT READS, READ HERE TOO. A "Home club" or "GHIN"
    // column in an entry list was recognised by its header and then dropped, so
    // the same file put a visitor's club on Members and not on the entry
    // (2026-10-21, checking every door that adds a player). The handicap ID
    // column, whichever body's words head it, is read into the same field.
    const ghin = p.handicapId;
    const homeClub = saidCell(table, cols, "homeClub");
    // The Tee column likewise (E2, 2026-12-12): what was asked for, never `teeId`, the set
    // somebody plays, which is the organizer's alone.
    const preferredTee = saidCell(table, cols, "preferredTee");
    // Importing a field also builds the roster: a club that uploads its
    // spring CSV has its member list from then on, without a second import.
    // The file's Gender column fills the roster row's gap; the row's own word
    // is what the entry carries (`memberGender`).
    // The member number is read by the members import's rule (Golf, 22 Dec, Q4): zeros in front never make another.
    const memberId = await upsertMember(
      event.organizationId,
      { name, email: emailKey, phone, ghin, memberNumber: p.memberNumber, homeClub, preferredTee, handicap, handicapType: said ?? "", handicapSource, gender: saidCell(table, cols, "gender"), guest },
      "staff",
      prisma,
      { taken, held: read.roster, made: madeHere },
    );
    if (memberId) taken.add(memberId);
    lines.push({
      row: p.row,
      name,
      memberId,
      handicap,
      // The same index the roster row was just asked to take: with no 9/18 cell, the nine-hole figure a member
      // holds is still that, and any other figure is an eighteen's (`kindOfFigure`).
      kind: kindOfFigure(handicap, said, memberId ? nineHoleMembers.get(memberId) : null),
      handicapSource,
      standing: p.standing,
      email: emailKey,
      phone,
      ghin,
      homeClub,
      preferredTee,
      gender: (await memberGender(memberId)) || saidCell(table, cols, "gender"),
      guest,
      emailDropped: p.emailDropped,
      // Never in silence: he is entered with no handicap, and named with his line and the cell as it was written.
      notRead: hcp.ok ? null : lineSaid(p.line, name, handicapCell(table, cols)),
      comma: written ? commaLine(p.line, name, written) : null,
    });
  }

  /**
   * COUNTED AND ENTERED UNDER THE ENTRY LOCK (QA, 22 Dec 2026, condition 7), as Add player and the entry link are. The
   * list counted the field with no lock, so an Add at the other desk between that count and these writes was confirmed
   * into a place the list then filled too: the field went over its limit and everybody was told they were in. Now the
   * list's people take what is free when the lock is had, in the file's order, and the rest wait.
   *
   * AND JUDGED AGAIN THERE (24 Dec 2026). Who is already in was asked before the first line's member was written, which is a long time
   * ago on a long list: the same file sent again meanwhile, as "We did not hear back" asks, or by the other desk, entered everybody
   * twice. The same rule is asked of the same file and the field as the lock finds it, and a line it now leaves out goes nowhere: it
   * takes no place and no number, and is counted or named with the rest of what was left out.
   *
   * AND LEAVES NO MEMBER BEHIND IT (25 Dec 2026). The club's members are read once, before the first line, so a second press sent while
   * the first was still at it did not see who the first had just put there, and made everybody with no address again: two members of one
   * name, and nothing to tell them apart by, at every tournament after. The row this press made for a line left out goes with the line.
   * Never a row it only found, and never one an entry is filed under.
   *
   * ENTERED AND ABLE TO SIGN IN TOGETHER, OR NEITHER (`grantPlayerAccounts`): the press may be stopped at any line after this.
   */
  // ONE WRITE, however long the list is: the lock is held for five seconds at most, and a list written a row at a time inside it ran
  // out of them somewhere past a few hundred names, entered nobody, and did the same on every press.
  const { going, entered, did, allHaveAPlace } = await withEventIntakeLock(eventId, async (tx) => {
    const did = lines.length > 0 ? settledPlan(plan, read.judge(await fieldToJudge(tx, eventId)), read.members) : plan;
    const going = lines.filter((line) => !did[line.row].skip);
    const goingAs = new Set(going.map((line) => line.memberId));
    const notNeeded = lines.flatMap((line) => (line.memberId && madeHere.has(line.memberId) && !goingAs.has(line.memberId) ? [line.memberId] : []));
    if (notNeeded.length > 0) await tx.member.deleteMany({ where: { id: { in: notNeeded }, organizationId: event.organizationId, entries: { none: {} } } });
    if (going.length === 0) return { going, entered: [] as string[], did, allHaveAPlace: true };
    const confirmedCount = await tx.player.count({ where: { eventId, status: "confirmed" } });
    const agg = await tx.player.aggregate({ where: { eventId }, _max: { seed: true } });
    const firstSeed = (agg._max.seed ?? 0) + 1;
    const free = unlimited ? going.length : capacity - confirmedCount;
    const made = await tx.player.createManyAndReturn({
      data: going.map((line, i) => ({
        eventId,
        memberId: line.memberId,
        name: line.name,
        ...storedIndex(line.handicap, line.kind, line.handicapSource),
        seed: firstSeed + i,
        status: i < free ? "confirmed" : "waitlisted",
        standing: line.standing,
        email: line.email,
        phone: line.phone,
        ghin: line.ghin,
        homeClub: line.homeClub,
        // What the file asked for, never `teeId`: nothing creates a player on tees.
        preferredTee: line.preferredTee,
        gender: line.gender,
      })),
      select: { id: true, seed: true },
    });
    // Each line's own entry, by its seed: the order the rows come back in is nobody's promise.
    const idOf = new Map(made.map((p) => [p.seed, p.id]));
    await grantPlayerAccounts(tx, eventId, going);
    return { going, entered: going.map((_line, i) => idOf.get(firstSeed + i) ?? ""), did, allHaveAPlace: going.length <= free };
  });
  for (const [i, line] of going.entries()) {
    imported += 1;
    if (line.guest) guests += 1;
    else members += 1;
    if (line.emailDropped) emailsDropped += 1;
    /**
     * THE FILE'S TEES, LEVEL THREE (E2; Golf Product Lead ruling, 22 Dec 2026): the organizer moving this player, so
     * through the Tees box's own action, with its refusals in its words and no copy of them here. The entry is created
     * without a set (nothing creates a player on tees), then moved, once the entry lock is let go: the Tees box's action has gates
     * and reads of its own. A blank moves nobody and reaches for nothing on
     * the member's record (`teeMatcherFor`, deleted, did); a row whose cell names no single set is entered and named.
     */
    const match = tees ? matchFileTee(line.preferredTee, tees) : null;
    if (match?.kind === "set") {
      // He was entered on no tees: a set chosen for him since, at another desk, is not written over, and he is named with why, in
      // the import's words. That refusal is the one that names the set held (`changed`); any other is said in the Tees box's own.
      const moved = await setPlayerTee(entered[i], match.teeId, { saw: { teeId: null } });
      const { changed } = moved;
      if (moved.ok) onFileTees += 1;
      else if (changed) teesNotSet.push({ name: line.name, why: chosenWhileImporting(tees?.offered.find((t) => t.id === changed.teeId)?.name ?? null, match.name) });
      else teesNotSet.push({ name: line.name, why: moved.error ?? "Those tees weren't saved." });
    } else if (match?.kind === "unknown" || match?.kind === "two") {
      teesNotSet.push({ name: line.name, why: fileTeeCheck(match) ?? "" });
    } else if (match?.kind === "held") teesHeld = true;
  }

  await refresh();
  // What was done with each line, by the reading under the lock (`settledPlan`): who was left out, and who went in beside whom.
  const skippedDuplicates = did.filter((p) => p.skip === "duplicate").length;
  const skippedInvalid = did.filter((p) => p.skip === "invalid").length;
  const sameName = tallyNames(did.filter((p) => p.skip === "same-name").map((p) => p.name));
  const emailTaken = tallyNames(did.filter((p) => p.skip === "email-taken").map((p) => p.name));
  const published = launchedForWithdrawal(event);
  const beside = besideOneSay(did.flatMap((p) => (p.skip ? [] : (besideOnPlan(p, allHaveAPlace) ?? []))), "import", published);
  // Golf, 24 Dec, 4c: filed under nobody, and it says so. A guest has no member to be linked to.
  const notLinked = tallyNames(going.filter((l) => !l.guest && l.memberId === null).map((l) => l.name));
  // Only of the lines entered: one left out wrote nothing, so nothing of it was left blank or is to be checked.
  const commasEntered = going.flatMap((line) => (line.comma ? [line.comma] : []));
  return {
    imported,
    skippedDuplicates,
    skippedInvalid,
    members,
    guests,
    ...(notLinked.length ? { notLinked } : {}),
    ...(sameName.length ? { sameName } : {}),
    ...(emailTaken.length ? { emailTaken } : {}),
    ...namedLines(did, "import", allHaveAPlace, published),
    ...(beside ? { besideSaid: [beside] } : {}),
    unread: linesSaid(going.flatMap((line) => (line.notRead ? [line.notRead] : []))),
    ...linesNotPeople(table),
    ...read.ignored,
    ...(read.columnsSaid.length + commasEntered.length ? { columnsSaid: [...read.columnsSaid, ...commaHandicapsSay(commasEntered, "entries")] } : {}),
    ...(emailsDropped ? { emailsDropped } : {}),
    ...(codesTurnedOn ? { codesTurnedOn } : {}),
    ...(onFileTees ? { onFileTees } : {}),
    ...(teesNotSet.length ? { teesNotSet } : {}),
    ...(teesHeld && tees ? { teesLine: FILE_TEE_LINE[tees.state] } : {}),
  };
}

export async function setInviteMessage(message: string) {
  const eventId = await requireStaffEvent();
  await prisma.event.update({ where: { id: eventId }, data: { inviteMessage: message } });
  await refresh();
}

/* ── Event setup ──────────────────────────────────────────────────────── */

export async function saveEvent(data: {
  name?: string;
  /**
   * What this one is called — outing, charity day, league. Copy only, and
   * optional so an older caller leaves the club's answer alone.
   */
  playKind?: string;
  /**
   * THE CALENDAR DATES (2026-10-10). The sentence every screen reads (`Event.dates`)
   * is written from these here, never taken from the browser: the two came to
   * disagree, and every screen showed a day that was not kept (12 Dec 2026).
   * Optional so a caller that does not ask leaves the days and the sentence
   * alone; read, refused and kept exactly as `setTournamentDates` does
   * (`eventDaysToSave`).
   */
  startOn?: string;
  endOn?: string;
  /**
   * Whether those dates are still a proposal. Optional so an older caller —
   * or a screen that does not ask the question — leaves the club's answer
   * alone rather than quietly settling it.
   */
  datesTentative?: boolean;
  format?: string;
  course?: string;
  courseId?: string;
  city?: string;
  address?: string;
  // The entry terms (opens, closes, how many) are saved on Entries: `saveEntryTerms`.
  playerCountMode?: string;
  courseMode?: string;
  /**
   * What the person saw of each decision when they began changing it, by fact (`courseId`, `card` for the event's own card as
   * `{ pars, strokeIndex }`, `startOn`/`endOn`, `format`, `playerCountMode`): `domain/seen-figure.ts`.
   */
  saw?: Saw;
}): Promise<{
  ok: boolean;
  error?: string;
  kept?: KeptDays;
  said?: string;
  changed?: Record<string, unknown>;
  /** Scored rounds stayed at their course. `said` names them, and the press is finished: nothing more is to be asked or sent. */
  roundsKept?: true;
}> {
  const gate = await adminEventOrRefusal();
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { eventId } = gate;
  const locked = await refuseIfLocked(eventId, "details", "change the tournament’s details");
  if (locked) return locked;

  /**
   * ONLY WHAT WAS SENT IS WRITTEN, AND A DECISION TYPED OVER ONE NEVER SEEN IS REFUSED, WHOLE (D19-UNTOUCHED-BOX; the Golf Product
   * Lead's ruling of 22 Dec 2026, `domain/seen-figure.ts`). Every fact is optional: a screen sends what its person changed, and a
   * press that sends the name alone changes nothing else. The course (with the event's own card), the days, the format and the
   * field's count decide the event: one sent with a `saw` the club no longer holds refuses the WHOLE press, nothing of it written,
   * in words naming what is held. A fact sent as held writes nothing. What was not sent and was changed elsewhere since the person
   * saw it is kept, and said ("Saved. The course was changed to … on another screen and is kept.").
   */
  const held = await prisma.event.findUnique({ where: { id: eventId }, select: EVENT_HELD });
  if (!held) return { ok: false, error: "That tournament isn't there any more." };
  const judged = pressAsSeen(EVENT_FACTS, eventFacts(held), data);
  if (!judged.ok) {
    await refresh();
    return { ok: false, error: eventRefusal(judged.fact, held, sawOf(data)), changed: judged.changed };
  }
  const writes = new Set(judged.write);
  const whole = judged.whole as EventFactsHeld;

  /**
   * A TOURNAMENT HAS A NAME (the text-box crawl, 2026-10-21). This stored
   * whatever arrived: a blank, which every list then drew as nothing, and
   * 2,000 characters, which every header then drew. Refused in words; the
   * screen says it beside its Save. Judged when it is sent.
   */
  const name = String(whole.name ?? "").trim();
  if (writes.has("name")) {
    const badName = nameRefusal(name, TITLE_MAX, "Name the tournament before saving.");
    if (badName) return { ok: false, error: badName };
  }
  // A first day sent alone is a one-day event, as it always was; a last day sent alone is read with the first day held.
  const lastDay = data.endOn === undefined && data.startOn !== undefined ? undefined : whole.endOn;
  const days = writes.has("startOn") || writes.has("endOn") ? await eventDaysToSave(eventId, { startOn: whole.startOn, endOn: lastDay }) : null;
  if (days && !days.ok) return days;

  /**
   * A RENAME IS CHECKED like a new name (Ajay, 2026-11-01): while this one is in play, no other
   * tournament of the club still in play may already use the name. A completed one holds no
   * name and may be renamed to anything (`holdsItsName`).
   */
  const nameDoor = writes.has("name") && holdsItsName(held)
    ? { organizationId: held.organizationId, name, selfId: eventId, door: "rename" as const }
    : null;
  if (nameDoor) {
    const taken = await tournamentNameRefusal(nameDoor);
    if (taken) return { ok: false, error: taken };
  }
  /**
   * The course id is proven to be this club's before it is stored.
   *
   * A `"use server"` export is a public HTTP endpoint whatever the screen
   * sends, and an unchecked id here would point a tournament at another
   * organization's card — scoring every round against a stranger's par and
   * stroke index. An id that does not survive this becomes empty rather than
   * refusing the save: the venue is one field of many on this form, and the
   * name beside it still names the course.
   *
   * THE PLAYERS ARRANGE THEIR OWN: the event holds no course, whatever the screen sent. The old screen read the one venue left on
   * it as its course and sent that back with any other change, and then no match asked where it was played (`needsVenue`).
   */
  const venueSent = writes.has("course") || writes.has("courseId") || writes.has("courseMode");
  const open = whole.courseMode === "open";
  const sentId = String(whole.courseId ?? "").trim();
  // The course it was last played at has left the club's list (P-COPY-CARD): the form draws the line empty and asks for one, so an empty
  // line sent back with another change is no answer. The name it asks by stays, and so does what it remembers.
  const unanswered = String(whole.course ?? "").trim() === "" && sentId === "" && asksAfterItsCourse(held);
  const course = open ? "" : unanswered ? held.course : String(whole.course ?? "");
  const owned = venueSent && !open && sentId
    ? await prisma.course.findFirst({
        // Narrowed where the id arrives, not through a variable: the club
        // boundary has to be visible in the same clause as the id.
        where: { id: sentId, organizationId: held.organizationId },
        select: { id: true, name: true, pars: true, strokeIndex: true },
      })
    : null;
  const courseId = venueSent ? owned?.id ?? null : held.courseId;

  /**
   * Changing the venue drops the card that belonged to the old one.
   *
   * customPars/Yards/StrokeIndex are the event's OWN card, entered for
   * whatever course it was set to at the time. Nothing cleared them when the
   * course changed, so a tournament moved from one course to another kept
   * scoring against the first one's stroke index while displaying the
   * second one's name — found on real data: an event reading "Blue Ash Golf
   * Course" still carrying Pebble Beach's card.
   *
   * Only on a CHANGE, so re-saving the form for any other reason leaves a
   * hand-entered card alone. And not where a typed course is only given
   * another name: that is the same card with its name put right.
   *
   * A ROUND WITH SCORES STAYS ON THE COURSE AND CARD IT WAS SCORED ON
   * (golf ruling, 2026-12-20). `detailsAnswer` says which rounds move, which
   * are given the course they were played at, and when nothing may be saved.
   * It is asked after the Event is locked, so a score entered during this
   * press is seen; a refusal is thrown, so the days and the rounds that move
   * with them are put back too.
   */
  const actor = (await getSession())?.name || "system";
  const format = whole.format === "stroke" ? "stroke" : "match";
  // Only ever the two known values.
  const playerCountMode = whole.playerCountMode === "manual" ? "manual" : "registration";
  // Only a word this app offers, because a `"use server"` export is a
  // public endpoint and this one prints into a member's sentence.
  const playKind = whole.playKind && isPlayKind(whole.playKind) ? whole.playKind : undefined;
  // Written only over what was read above: a decision landed in between is judged again from a fresh read (`SEEN_MOVED`).
  const guard = eventGuard(held, writes);
  const write = async (db: Prisma.TransactionClient): Promise<{ said: string; roundsKept: boolean }> => {
    await lockEventFirst(db, eventId);
    const now = await tournamentRead(db, eventId);
    // Completed, or reopened, by somebody else during this press: its details were asked about above as they were then.
    const wasCompleted = isFinished(held.status);
    if (now?.completed && !wasCompleted) throw new CourseNotSaved(DETAILS_COMPLETED);
    if (!now || now.completed !== wasCompleted) throw new CourseNotSaved(EVENT_BUSY_REFUSAL);
    if (owned) {
      // Held until this is saved, so it cannot be removed from the club's list in between.
      await db.$queryRaw`SELECT id FROM "Course" WHERE id = ${owned.id} FOR KEY SHARE`;
      const there = await db.course.findUnique({ where: { id: owned.id }, select: { id: true } });
      if (!there) throw new CourseNotSaved(courseJustRemovedFor("the tournament", owned.name));
    }
    const stored = await db.event.findUniqueOrThrow({
      where: { id: eventId },
      select: { name: true, format: true, playKind: true, datesTentative: true, playerCountMode: true, startOn: true, endOn: true },
    });
    // Asked only of what this press writes: a fact it did not send changes nothing.
    const otherChanges =
      (writes.has("name") && stored.name !== name) ||
      (writes.has("format") && (stored.format === "stroke" ? "stroke" : "match") !== format) ||
      (writes.has("playKind") && playKind !== undefined && stored.playKind !== playKind) ||
      (writes.has("datesTentative") && stored.datesTentative !== (whole.datesTentative === true)) ||
      (writes.has("playerCountMode") && (stored.playerCountMode === "manual" ? "manual" : "registration") !== playerCountMode) ||
      (days !== null && (stored.startOn !== days.kept.startOn || (stored.endOn || stored.startOn) !== days.kept.endOn));
    // A press that sent no venue asks about the one the tournament has, now that it is locked, which moves no round: one path, not two.
    const asked = venueSent ? { courseId, course, open } : { courseId: now.said.courseId, course: now.said.course, open: now.open };
    const answer = await detailsAnswer(db, now, { ...asked, otherChanges }, owned);
    if ("refused" in answer) throw new CourseNotSaved(answer.refused);
    // A published round still to play is not left at a course with no card: asked of the rows as they are, and again once written.
    const cards = owned && asked.courseId !== now.said.courseId ? await cardsBefore(db, now) : null;
    // The course a kept card came from goes with the card (P-COPY-CARD, `copied-course.ts`): a course chosen is the answer.
    const clearedCard = answer.dropTheTypedCard
      ? { customPars: "", customYards: "", customStrokeIndex: "", fromCourseId: "" }
      : {};
    if (asked.courseId) await noteRoundsScoredWithNoCourse(db, eventId, null);
    if (answer.keep) {
      await db.stage.updateMany({ where: { id: { in: answer.keep.stageIds }, eventId }, data: { courseId: answer.keep.courseId } });
    }
    const data2: Prisma.EventUpdateManyMutationInput = {
      ...(writes.has("name") ? { name } : {}),
      ...(days ? days.kept : {}),
      ...(writes.has("playKind") && playKind ? { playKind } : {}),
      ...(writes.has("datesTentative") ? { datesTentative: whole.datesTentative === true } : {}),
      ...(writes.has("format") ? { format } : {}),
      // The id and the name together, from the one choice the organizer
      // made. Null where they typed a name by hand or the id was not this
      // club's — the name still names the course either way.
      // Only ever the two known values — an unrecognised mode would decide
      // whether every match asks where it was played.
      ...(venueSent ? { course, courseId, courseMode: open ? "open" : "fixed", ...clearedCard } : {}),
      ...(writes.has("city") ? { city: String(whole.city ?? "") } : {}),
      ...(writes.has("address") ? { address: String(whole.address ?? "") } : {}),
      // The entry terms (opens, closes, how many) are not this form's:
      // `saveEntryTerms` writes them from Entries.
      ...(writes.has("playerCountMode") ? { playerCountMode } : {}),
      // `sideStyle` is no longer written. Tournament details stopped asking
      // "how do people play?" — see the note where that field stood — and the
      // two things it decided are now read from the rounds themselves. The
      // column stays as it is; nothing reads it.
    };
    // A press of what the club holds already writes nothing (rule 4), and an updateMany with nothing in it answers a count of 0.
    if (Object.keys(data2).length > 0) {
      const wrote = await db.event.updateMany({ where: { id: eventId, ...guard }, data: data2 });
      if (wrote.count === 0) throw new Error(SEEN_MOVED);
    }
    /**
     * THE TOURNAMENT'S OWN COURSE IS ONE OF ITS VENUES.
     *
     * Every other writer of a venue links it — `setStageCourse`,
     * `setMatchCourse` and `nameMatchVenue` all upsert this row, each with a
     * comment saying why: "so the existing per-match course picker and every
     * downstream resolver accept it". This one, the screen where a club picks
     * the course in the first place, wrote `Event.courseId` and stopped.
     *
     * So a tournament could hold two answers to "where is this played" that
     * disagreed, and the demo data does: `Event.courseId` names Blue Ash while
     * the only `EventCourse` row names Green Crest.
     *
     * That is not cosmetic, because `teesForEvent` reads tees through the
     * VENUE join. On that tournament the "Played from" picker offered Green
     * Crest's three sets — 69.5/122, 68.3/119, 68.1/110 — under a header
     * reading Blue Ash, and `teeForPlay`, asked to scope its fallback to
     * `event.courseId`, found no tees at that course at all and fell through to
     * the first across every venue. A round at Blue Ash priced off Green
     * Crest's slope.
     *
     * UPSERT, NEVER DELETE. A tournament may legitimately have several venues,
     * and a round or a match may already point at the old one — removing it
     * would orphan them. Changing the event's course adds a venue; it does not
     * retire the others, which is what the Courses list is for. The course a
     * scored round stays at is linked too: a round is read at its own course
     * only where the tournament has it.
     */
    for (const id of [answer.keep?.courseId, asked.courseId]) {
      if (!id) continue;
      await db.eventCourse.upsert({
        where: { eventId_courseId: { eventId, courseId: id } },
        update: {},
        create: { eventId, courseId: id },
      });
    }
    const bare = await leftWithNoCard(db, now, cards, otherChanges);
    if (bare) throw new CourseNotSaved(bare);
    if (answer.line) await db.auditLog.create({ data: { eventId, matchId: null, actor, ...answer.line } });
    return { said: answer.said, roundsKept: answer.keep !== null };
  };
  // The database's backstop for two renames in the same instant, turned into the same words. The event's rounds move in the same
  // transaction as its days (`keep`).
  let saved: { ok: true; value: { said: string; roundsKept: boolean } } | { ok: false; error: string };
  try {
    saved = await refusedIfBusy(
      () =>
        withNameBackstop(
          () => (days ? days.keep(write) : prisma.$transaction(write, { maxWait: 5_000, timeout: 15_000 })),
          nameDoor ?? { organizationId: held.organizationId, name, selfId: eventId, door: "rename" },
        ),
      EVENT_BUSY_REFUSAL,
    ).catch((e: unknown) => {
      if (e instanceof CourseNotSaved) return { ok: false as const, error: e.message };
      throw e;
    });
  } catch (e) {
    if (!(e instanceof Error) || e.message !== SEEN_MOVED) throw e;
    const now = await prisma.event.findUnique({ where: { id: eventId }, select: EVENT_HELD });
    const again = now ? pressAsSeen(EVENT_FACTS, eventFacts(now), data) : null;
    await refresh();
    if (now && again && !again.ok) return { ok: false, error: eventRefusal(again.fact, now, sawOf(data)), changed: again.changed };
    return { ok: false, error: "The tournament's details were changed on another screen. Look again before saving." };
  }
  if (!saved.ok) return { ok: false, error: saved.error };

  /**
   * A bigger field takes the people already queuing for it.
   *
   * Nothing reconciled this. An organizer with eight confirmed and four waiting
   * who opened the field to sixteen left all four exactly where they were —
   * while the public registration page began advertising the new places
   * immediately. So the next strangers to open the link were confirmed ahead of
   * the people who had queued first, which is the one thing a waitlist exists
   * to prevent.
   *
   * Unconditional rather than gated on "did the capacity go up". `drainWaitlist`
   * promotes nobody when there is no room, so asking it every save is both
   * correct and cheaper to reason about than reconstructing what changed — and
   * it catches the cases a capacity comparison would miss, such as switching
   * playerCountMode from a manual count back to registration.
   *
   * It never demotes. Cutting the capacity with a full field is a decision an
   * organizer makes with the field in front of them, and silently moving
   * confirmed players out because a number went down would be a far worse
   * surprise than an over-full field they can see. `applyManualCount` handles
   * the trimming case deliberately, behind a confirmation.
   */
  await drainWaitlist(eventId);

  // What was kept that this person never sent is said first, then the rounds that stayed at their course, then what the days moved.
  const said = [eventKeptWords(judged.kept, held), saved.value.said, days ? await days.tellRounds() : ""].filter(Boolean).join(" ");
  await refresh();
  return {
    ok: true,
    ...(days ? { kept: days.kept } : {}),
    ...(said ? { said } : {}),
    ...(saved.value.roundsKept ? { roundsKept: true as const } : {}),
  };
}

/** What making the flights again did to the prize lines, from its answer. */
const linesMovedIn = (made: object | null): PrizeLinesMoved =>
  made && "prizes" in made ? (made as { prizes: PrizeLinesMoved }).prizes : { lines: [], awarded: [], left: [] };
const saidOfPrizes = (moved: PrizeLinesMoved): { said?: string } => {
  const said = prizeLinesSaid(moved);
  return said ? { said } : {};
};

export async function applyManualCount(target: number, force = false): Promise<RegenResult> {
  const eventId = await requireStaffEvent();
  const locked = await refuseIfLocked(eventId, "field", "change the field limit");
  if (locked) return locked;
  // It makes the flights again, and in a cup those are the teams its lineup is picked from (H10 F3).
  const cupHolds = await cupLineupHoldsFlights(prisma, eventId, "change the field limit");
  if (cupHolds) return { ok: false, error: cupHolds };

  // Resizing the field rebuilds the schedule, which discards scored matches
  // exactly as regenGroups does — same guard, for the same reason.
  const scored = await scoredMatchCount(eventId);
  if (scored > 0 && !force) {
    return { ok: false, needsConfirm: true, scoredMatches: scored };
  }

  const t = Math.max(0, Math.round(target));
  // The plan's field cap, where one is enforced. Refused rather than clamped:
  // this pads the field with placeholder players, and quietly making fewer
  // than asked would leave the organizer counting names to find out why.
  const owner = await prisma.event.findUnique({ where: { id: eventId }, select: { organizationId: true } });
  const cap = owner ? await fieldCapFor(owner.organizationId) : null;
  if (cap !== null && t > cap) {
    return { ok: false, error: `Your plan holds up to ${cap} players in a tournament. Upgrade for a bigger field.` };
  }
  const confirmed = await prisma.player.findMany({
    where: { eventId, status: "confirmed" },
    orderBy: { seed: "asc" },
  });

  if (confirmed.length > t) {
    // Trim excess to the waitlist (highest seeds first).
    const excess = confirmed.slice(t);
    await prisma.player.updateMany({
      where: { id: { in: excess.map((p) => p.id) } },
      // Cleared, or somebody moved back OFF the field would keep a badge
      // reading "Promoted 2 days ago" — a true statement about a player who is
      // no longer in it, which is worse than saying nothing.
      data: { status: "waitlisted", promotedAt: null },
    });
    /**
     * The direction that must never be silent.
     *
     * These people were told "You're confirmed in the field" and are not any
     * more. Nobody re-checks whether they are still entered, so without this
     * they find out at the course.
     */
    await notifyFieldChange(
      eventId,
      excess.map((p) => ({ email: p.email, name: p.name })),
      "waitlisted",
    );
  } else if (confirmed.length < t) {
    let need = t - confirmed.length;
    // Promote waitlist first.
    const wait = await prisma.player.findMany({
      where: { eventId, status: "waitlisted" },
      orderBy: { seed: "asc" },
      take: need,
    });
    if (wait.length) {
      await prisma.player.updateMany({
        where: { id: { in: wait.map((p) => p.id) } },
        data: { status: "confirmed", promotedAt: new Date() },
      });
      await notifyFieldChange(
        eventId,
        wait.map((p) => ({ email: p.email, name: p.name })),
        "promoted",
      );
      need -= wait.length;
    }
    // Then pad with placeholders.
    const agg = await prisma.player.aggregate({ where: { eventId }, _max: { seed: true } });
    let seed = (agg._max.seed ?? 0) + 1;
    for (let i = 0; i < need; i += 1) {
      await prisma.player.create({
        data: { eventId, name: `Player ${seed}`, ...storedIndex(12, "18", "manual"), seed: seed, status: "confirmed" },
      });
      seed += 1;
    }
  }
  await prisma.event.update({
    where: { id: eventId },
    data: { playerCountMode: "manual", manualPlayerCount: t },
  });
  const busy = await refusedIfBusy(() => regenerateGroupsAndSchedule(eventId));
  if (busy && "ok" in busy) return busy;
  if (busy && "played" in busy) return { ok: false, error: busy.played };
  const prizes = linesMovedIn(busy);
  if (scored > 0 || prizeLinesRecorded(prizes)) {
    await logAudit(eventId, "resize-field", `Resized field to ${t}${scored > 0 ? `, discarding ${scored} scored matches` : ""}${prizeLinesRecorded(prizes)}`);
  }
  await refresh();
  return { ok: true, ...saidOfPrizes(prizes) };
}

/* ── Grouping ─────────────────────────────────────────────────────────── */

const FLIGHT_MODES = ["auto", "count", "perFlight"];

export interface RegenResult {
  ok: boolean;
  /** Set when the call was refused because it would destroy real results.
   *  Call again with `force` to go ahead anyway. */
  needsConfirm?: boolean;
  scoredMatches?: number;
  /** Generate flights only: how many drawn matches the press would remove, and what is at stake in words. */
  drawnMatches?: number;
  says?: string;
  /** The flights were made, and prize lines named after one took its new name, or were left: won already, or the club's own words. */
  said?: string;
  error?: string;
}

/** What making the flights again would do, said before it does it (`flightsAgainWords`, with the number). */
export interface MovePlayerResult {
  ok: boolean;
  error?: string;
  /** Set when matches already exist for the flights involved. */
  needsConfirm?: boolean;
  scoredMatches?: number;
  /** What the person pressing is told once it is done (a placement says where to go next). */
  said?: string;
}

/**
 * Move one player into a different flight.
 *
 * The manual formation rule chunks the roster into flights and, until now,
 * that was the end of it — an organizer who wanted Ferris in Flight 2 had to
 * reorder the roster and regenerate, which reshuffles everyone else too. This
 * is the missing half: manual has to mean manual.
 *
 * Refuses once scores exist unless forced. Flights decide who plays whom, so
 * moving someone after a match has been returned changes what that result was
 * a result *of* — recoverable, but never silently.
 */
export async function movePlayerToGroup(
  playerId: string,
  groupId: string,
  force = false,
): Promise<MovePlayerResult> {
  const eventId = await requireStaffEvent();
  if (typeof playerId !== "string" || typeof groupId !== "string") return { ok: false, error: "Player not found in this tournament." };
  // An unplaced player is a PLACEMENT whichever door it came through; a placed one is a move.
  const current = await prisma.player.findFirst({ where: { id: playerId, eventId }, select: { groupId: true } });
  if (!current) return { ok: false, error: "Player not found in this tournament." };
  return intoFlight(eventId, playerId, groupId, force === true, current.groupId ? "move-flight" : "place-in-flight");
}

/** The move itself, once the caller is known to be staff. Not exported: two doors (this and `placeInFlight`), one body. */
async function intoFlight(eventId: string, playerId: string, groupId: string, force: boolean, change: FieldChange): Promise<MovePlayerResult> {
  // Both ends scoped to the caller's tournament. Either one unscoped would let
  // an organizer of any event move a stranger's player into a stranger's
  // flight by posting two ids.
  //
  // And `stageId: null`, so the destination is a FLIGHT. A match carrier is a
  // round's fixture bucket with no players in it by definition, and moving
  // somebody into one would put a player in a row every screen has just been
  // taught to hide. Checked here rather than trusted to the UI, because a
  // `"use server"` export is a public HTTP endpoint.
  const [player, group] = await Promise.all([
    prisma.player.findFirst({ where: { id: playerId, eventId }, select: { id: true, groupId: true, name: true, teeId: true } }),
    prisma.group.findFirst({ where: { id: groupId, eventId, isCarrier: false }, select: { id: true, name: true, teeId: true } }),
  ]);
  if (!player) return { ok: false, error: "Player not found in this tournament." };
  if (!group) return { ok: false, error: "Flight not found in this tournament." };
  if (player.groupId === groupId) return { ok: true };
  /**
   * THE ONE FIELD RULE (day-of field changes, PR A) — in place of the setup
   * lock (`lockedRefusal`) and the confirmed-draw check that were asked here
   * in turn. Returned, not thrown: the board can be open in a tab while the
   * tournament is launched in another, and a throw made the whole screen
   * "This screen didn't load" (2026-10-21). A confirmed draw moves nobody
   * until it is reopened; after launch a placed player stays where they are,
   * and an unplaced one may be placed while the rule allows.
   */
  const refused = await fieldRefusal(eventId, change);
  if (refused) return { ok: false, error: refused };
  // In a cup's lineup he stays on his team, and no "move anyway" (H10 F3); asked again under the lock by the repair below.
  const inLineup = await cupMoveRefusal(prisma, eventId, playerId, groupId);
  if (inLineup) return { ok: false, error: inLineup };

  if (change === "place-in-flight" || change === "place-remaining") {
    /**
     * A PLACEMENT DISCARDS ONLY WHAT THE REPAIR DELETES (B152): this player's own Round Robin matches, and nothing in a
     * stroke or Stableford event. The event-wide scored count over-asked it into a dead end (Flights lists no unplaced
     * player), so a placement asks `resultsTheRepairDiscards`; the confirm below stays for a MOVE.
     */
    if ((await resultsTheRepairDiscards(eventId, playerId)) > 0) {
      return { ok: false, error: PLACEMENT_WOULD_DISCARD };
    }
    const held = await cardOnOtherTees(eventId, player, group);
    if (held) return { ok: false, error: held };
  } else {
    const scored = await scoredMatchCount(eventId);
    if (scored > 0 && !force) {
      return { ok: false, needsConfirm: true, scoredMatches: scored };
    }
  }

  /**
   * THE MOVE AND ITS REPAIR ARE ONE TRANSACTION (B145): `repairPlayerPairings` writes `Player.groupId` and clears the captaincy
   * inside the locked transaction, so a busy refusal means NOTHING was written and the retry is the same press.
   *
   * They cannot captain a flight they have left.
   *
   * `setFlightCaptain` refuses to appoint somebody who is not a member; this
   * is the other end of the same rule, and it was missing — the move wrote
   * `Player.groupId` and left `captainId` pointing at a player who is now
   * somewhere else. The grouping screen then named an absent captain, and the
   * ex-captain kept the flight's availability panel.
   *
   * Scoped to the flight they came FROM. Moving into a flight they already
   * captain is not a resignation, and `player.groupId === groupId` returned
   * early above anyway.
   */
  // The flight decides who they play. Without this the move changed a foreign
  // key and nothing else: the player kept a full card of matches against their
  // old flight and had none against their new one, and the standings showed
  // them under a flight they had never played anybody in.
  const busy = await refusedIfBusy(() => repairPlayerPairings(eventId, playerId, { groupId, from: player.groupId }), EVENT_BUSY_REFUSAL);
  if (busy) return busy;
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * A card already in an open round, and a flight that would put it on other tees (B152): par and stroke index follow the
 * tee, so the card would change under the player. Said in words; never an invented score. Null when nothing changes.
 */
async function cardOnOtherTees(
  eventId: string,
  player: { id: string; name: string; teeId: string | null },
  flight: { name: string; teeId: string | null },
): Promise<string | null> {
  if (!flight.teeId) return null;
  const [event, stages, cards, tees, gender] = await Promise.all([
    prisma.event.findUnique({ where: { id: eventId }, select: { teePolicy: true, defaultTeeId: true, courseId: true } }),
    prisma.stage.findMany({ where: { eventId }, select: { id: true, type: true, position: true, courseId: true, teeId: true } }),
    prisma.scorecard.findMany({ where: { eventId, playerId: player.id }, select: { stageId: true, strokes: true } }),
    prisma.tee.findMany({ where: { course: playedOnBy(eventId) } }),
    prisma.player.findUnique({ where: { id: player.id }, select: { gender: true } }),
  ]);
  const teeById = new Map(tees.map((t) => [t.id, t]));
  // EVERY card he holds, open or closed: a closed round's card is the last one that should be read off other tees.
  // Each round resolved as the board resolves it (`teeForPlay`, then `teeIdFor` with the flight's set and without).
  const moved = cards.find((c) => {
    if (!/[1-9]/.test(c.strokes)) return false;
    const stage = stages.find((s) => s.id === c.stageId);
    if (!stage) return false;
    const roundTee = teeForPlay(tees, { stageTeeId: stage.teeId, eventDefaultTeeId: event?.defaultTeeId }, stage.courseId ?? event?.courseId ?? null);
    const roundCourse = roundTee ? teeById.get(roundTee)?.courseId : (stage.courseId ?? event?.courseId ?? undefined);
    return placementChangesTee({
      policy: event?.teePolicy ?? "own",
      playerTeeId: player.teeId,
      flightTeeId: flight.teeId,
      roundTeeId: roundTee,
      onThisCourse: (id) => !roundCourse || teeById.get(id)?.courseId === roundCourse,
      ladiesTeeId: ladiesTeeFor(gender?.gender, ladiesTeeOn(teeById, roundCourse)),
    });
  });
  if (!moved) return null;
  const round = roundLabel(stages, moved.stageId) || "Their";
  return cardOnOtherTeesWords(player.name, round, flight.name.trim() || "that flight");
}

/**
 * PLACE AN UNPLACED PLAYER IN A FLIGHT — a late entrant, from Entries
 * (day-of field changes, PR A). Only somebody in no flight: moving a placed
 * player is the Flights board's act and stays locked after launch. After
 * launch it is open in stroke play and Stableford until play has begun, and it
 * moves nobody else (the one field rule, "place-in-flight", asked in `intoFlight`).
 *
 * `remainingRounds === true` is the OTHER press (B152-b): "Place for the remaining rounds", for somebody who missed a round
 * the Committee has closed. It is a different change to the one rule ("place-remaining"), open only while a round is finished
 * and another is left; the ordinary press is refused in those words and never reaches it. A public endpoint, so anything but
 * the boolean `true` (the string "true" included) is the ordinary press.
 */
export async function placeInFlight(playerId: string, groupId: string, remainingRounds?: unknown): Promise<MovePlayerResult> {
  const eventId = await requireStaffEvent();
  if (typeof playerId !== "string" || typeof groupId !== "string") return { ok: false, error: "Choose a player and a flight." };
  const remaining = remainingRounds === true;
  const player = await prisma.player.findFirst({ where: { id: playerId, eventId }, select: { groupId: true, status: true, name: true } });
  if (!player) return { ok: false, error: "Player not found in this tournament." };
  if (player.status !== "confirmed") return { ok: false, error: `${player.name} isn’t in the field.` };
  if (player.groupId) return { ok: false, error: `${player.name} is in a flight already. Moving a player between flights is done on Flights.` };
  // A flight of THIS tournament, named for the record ("Flight 2", as the field table names it).
  const flight = await prisma.group.findFirst({ where: { id: groupId, eventId, isCarrier: false }, select: { name: true } });
  if (!flight) return { ok: false, error: "Flight not found in this tournament." };
  const res = await intoFlight(eventId, playerId, groupId, false, remaining ? "place-remaining" : "place-in-flight");
  if (!res.ok) return res;
  const where = flight.name.trim() || "a flight";
  if (remaining) {
    // The record names the rounds he did not play, so the Committee's discretion is on the page (B152-b).
    const missed = await closedRoundsWithoutACard(eventId, playerId);
    await logAudit(eventId, "placed", `${player.name} was placed in ${where} for the remaining rounds${missed.length ? ` (did not play ${missed.join(", ")})` : ""}.`);
    return { ...res, said: `${player.name} is in ${flight.name.trim() || "the flight"} for the rounds left. Put them in a group on the Tee sheet.` };
  }
  await logAudit(eventId, "placed", `${player.name} was placed in ${where}.`);
  // Placing in a flight is not a tee time (B152): the tee sheet is not touched, so say where they go next.
  return { ...res, said: `${player.name} is in ${flight.name.trim() || "the flight"}. Put them in a group on the Tee sheet.` };
}

/** The labels of the playing rounds the Committee has closed that this player holds no card in (B152-b): the rounds he missed. */
async function closedRoundsWithoutACard(eventId: string, playerId: string): Promise<string[]> {
  return (await closedRoundsMissedBy(eventId, [playerId])).get(playerId) ?? [];
}

export async function regenGroups(
  rule: FormationRule,
  mode = "auto",
  value = 0,
  force = false,
  /** How many drawn matches the question named: more than that by now, and it is asked again. */
  told = 0,
): Promise<RegenResult> {
  const eventId = await requireStaffEvent();
  const locked = await refuseIfLocked(eventId, "flights", "make the flights again");
  if (locked) return locked;

  // Refused, not quietly rewritten.
  //
  // These used to fall back to "balanced" and "auto" for anything they didn't
  // recognise. The organizer pressed Generate flights with Manual selected,
  // the screen came back saying Balanced, and nothing anywhere said why — the
  // exact shape of the standing "manual flights reset to Auto" report. A
  // silent coercion here can only ever turn a caller's mistake into a
  // tournament drawn under a rule nobody chose, so it says so instead.
  if (!(FORMATION_RULES as string[]).includes(rule)) {
    return { ok: false, error: `"${rule}" isn't a formation rule this tournament can use.` };
  }
  if (!FLIGHT_MODES.includes(mode)) {
    return { ok: false, error: `"${mode}" isn't a flight-size setting this tournament can use.` };
  }

  /**
   * NEVER OVER A MATCH PLAYED OR CONCEDED, AND NEVER WITHOUT THE NUMBER (review of #1780, item 4). This deleted every round
   * robin's matches, asked only where a hole was scored, and then threw those results away on a yes. A round with a result is
   * refused in the redraw rule's own words, whose way out leaves a record; matches drawn and not played are asked about; and
   * a round of sides keeps its matches, which no flight draws (`matchesTheFlightsReplace`).
   */
  const cupHolds = await cupLineupHoldsFlights(prisma, eventId, "make the flights again");
  if (cupHolds) return { ok: false, error: cupHolds };
  const replaces = await matchesTheFlightsReplace(eventId);
  if ("played" in replaces) return { ok: false, error: replaces.played };
  const scored = await scoredMatchCount(eventId);
  const ask = (existing: number): RegenResult => ({
    ok: false, needsConfirm: true, drawnMatches: existing, scoredMatches: scored, says: flightsAgainWords(existing, replaces.drawnLater, scored > 0),
  });
  const agreed = typeof told === "number" && Number.isFinite(told) ? told : 0;
  if (force !== true ? replaces.existing > 0 || scored > 0 : replaces.existing > agreed) return ask(replaces.existing);

  await prisma.event.update({
    where: { id: eventId },
    data: {
      formationRule: rule,
      flightMode: mode,
      flightValue: Math.max(0, Math.round(value)),
    },
  });
  const held = await refusedIfBusy(() => regenerateGroupsAndSchedule(eventId, agreed));
  // Scored, or drawn, while this waited for the lock: nothing was changed but the rule, which is asked for again.
  if (held && !("prizes" in held)) return "played" in held ? { ok: false, error: held.played } : "existing" in held ? ask(held.existing) : held;
  const prizes = linesMovedIn(held);
  if (replaces.existing > 0 || scored > 0 || prizeLinesRecorded(prizes)) {
    const how =
      replaces.existing > 0
        ? `Made the flights again: ${plural(replaces.existing, "drawn match", "drawn matches")} removed, none of them played`
        : scored > 0
          ? "Made the flights again with scores already in. No score was removed"
          : "Made the flights again";
    await logAudit(eventId, "regenerate-flights", how + prizeLinesRecorded(prizes));
  }
  await refresh();
  return { ok: true, ...saidOfPrizes(prizes) };
}

/**
 * Build the schedule for a single Round Robin stage that has a cut line
 * entering it — separate from the global "Generate flights" reset because it
 * depends on the PREVIOUS round's real results, which only exist once that
 * round has been played. Only that stage's matches are touched; every other
 * round's data and scores are left alone.
 */
export async function generateNextRound(
  stageId: string,
  replace = false,
): Promise<{ ok: true; /** What the press did to a published draw, or that it could not be asked: read by staff. */ said?: string } | { ok: false; error: string } | { ok: false; needsConfirm: true; existing: number; error: string }> {
  stageId = oneId(stageId) ?? "";
  const gate = await staffEventOrRefusal();
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { eventId } = gate;
  /**
   * RUNNING THE COMPETITION, NOT SETTING IT UP (Ajay, 2026-09-27: "go with
   * what a golf pro would decide"). Drawing the next round from the results
   * is what a committee does DURING an event, so a live tournament no longer
   * has to be unlocked for it.
   *
   * What the lock was also doing, and still must: `generateCutRound` DELETES
   * the target round's cards or matches before drawing it. So a round with
   * scores on it is NEVER redrawn (`redrawRefusal`; panel review of 5b, must-fix
   * 2) — asked of the round's cards alone, before and instead of any lock. The
   * draw's lock was the wrong guard: in a flighted knockout the draw stays open
   * while live until the first knockout result, so a re-press on a scored
   * qualifying round wiped its cards with no refusal; and where it did refuse,
   * it offered a committee correction — a way to wipe scores, against "never
   * over recorded scores". The way out is Clear scores on Score entry, which
   * refuses an approved card and leaves a line. Refused in words, never thrown.
   */
  const refused = await redrawRefusalFor(eventId, stageId);
  if (refused) return { ok: false as const, error: refused };
  const result = await refusedIfBusy(() => generateCutRound(eventId, stageId, replace === true));
  if ("error" in result) return { ok: false as const, error: result.error };
  // A QUESTION, NOT A REFUSAL (H7 F1, 13 Dec 2026): drawing again removes what is drawn, so it is asked with the number.
  if (!result.ok && result.reason === "drawn") {
    return {
      ok: false as const,
      needsConfirm: true as const,
      existing: result.existing,
      error: `This round already has ${result.existing} ${result.existing === 1 ? "match" : "matches"} drawn. Say whether to replace them.`,
    };
  }
  /**
   * A refusal has to reach the screen, or it is the same silence as before.
   *
   * `generateCutRound` used to return void, so a round that could not be built
   * looked exactly like one that had been: the button finished, the page
   * revalidated, and the round was still empty. Only `no-results` carries a
   * message, because it is the only one an organizer can act on — the others
   * mean the caller sent an id for a stage that is not a playing round, which
   * the UI does not offer.
   */
  if (!result.ok) {
    if (result.reason === "no-results") {
      return {
        ok: false as const,
        error: `${result.roundName} has no scores yet. A cut taken now would rank the whole field on zero and advance the lowest handicaps. Enter that round's results first.`,
      };
    }
    if (result.reason === "no-pairings") {
      return {
        ok: false as const,
        error:
          result.survivors === 1
            ? "Only one player survives this cut, so there is nobody left to play. Widen the cut, or finish the tournament here."
            : `Only ${result.survivors} players survive this cut and none of them can be paired. Widen the cut.`,
      };
    }
    if (result.reason === "cut-tie") {
      // Said where the press was, with the tie card right under it (J31).
      const t = result.undecided[0];
      const names = t.playerIds.map((id) => result.names.get(id) ?? "A player");
      const who = names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
      const places = t.places === 1 ? "the last place" : `the last ${t.places} places`;
      const more = result.undecided.length > 1 ? ` (and ${result.undecided.length - 1} more flight${result.undecided.length === 2 ? " is" : "s are"} tied)` : "";
      return {
        ok: false as const,
        error:
          t.by === "playoff"
            ? `${who} are level on points for ${places}${more}. This cut settles a tie by play-off: record who won it below, then draw the round.`
            : `${who} are level on points and on every tie-break for ${places}${more}, so lots are drawn: record who the draw sent through below, then draw the round.`,
      };
    }
    if (result.reason === "seeded-not-generated") {
      return {
        ok: false as const,
        error:
          "A bracket is seeded from the standings, not generated. Set who qualifies under Qualification — a cut on this round does not change the draw.",
      };
    }
    return { ok: false as const, error: "That round can't be generated." };
  }
  // The cut on a round robin's table is made by this press, so a draw already published is asked again (22 Dec 2026).
  const said = await drawAgainAfterACut(eventId, stageId);
  await refresh();
  return said ? { ok: true as const, said } : { ok: true as const };
}

/* ── Scoring rules ────────────────────────────────────────────────────── */

export async function saveScoring(data: {
  winPts: number;
  tiePts: number;
  lossPts: number;
  holeRatioPts: number;
  bonusPts: number;
  maxPerMatch: number;
}): Promise<{ ok: boolean; error?: string; lock?: ScopeLock }> {
  const eventId = await requireStaffEvent();
  const locked = await refuseIfLocked(eventId, "rounds", "change the points");
  if (locked) return locked;
  // D7: the one rule for typed league points, said where the press was; nothing is written.
  const pointsRefused = pointsProblem(data);
  if (pointsRefused) return { ok: false, error: pointsRefused };
  await prisma.event.update({
    where: { id: eventId },
    data: {
      winPts: data.winPts,
      tiePts: data.tiePts,
      lossPts: data.lossPts,
      holeRatioPts: data.holeRatioPts,
      bonusPts: data.bonusPts,
      maxPerMatch: data.maxPerMatch,
    },
  });
  await drawAgain(eventId);
  await refresh();
  return { ok: true };
}

export async function setQualifyPerGroup(n: number): Promise<{ ok: boolean; error?: string; lock?: ScopeLock; said?: string }> {
  const eventId = await requireStaffEvent();
  const sent: WhoGoesThrough = { qualifyPerGroup: Math.min(3, Math.max(1, Math.round(n))) };
  const { refuseWhoGoesThrough } = await import("@/lib/services/who-goes-through");
  const refused = await refuseWhoGoesThrough(eventId, sent, prisma);
  if (refused) return refused;
  const locked = await refuseIfLocked(eventId, "rounds", "change who qualifies");
  if (locked) return locked;
  return whoGoesThroughSaved(eventId, sent);
}

/**
 * ONE COMPETITION OR A SEASON, changed on Rounds afterwards (B152-c, QA ruling of 30 Nov 2026): the Committee's answer
 * that `everyRoundCounts` reads. The `rounds` scope, like the points and who qualifies, so it is refused once play is
 * under way unless the committee correction is open; the screen says in words that a closed round's board re-ranks.
 * Validated here, at the boundary: a `"use server"` export is a public endpoint. A league table or a weekly sign-up
 * keeps a season, so "competition" is refused for it where the press was.
 */
export async function setStandingsOver(value: string): Promise<{ ok: boolean; error?: string; lock?: ScopeLock }> {
  const gate = await staffEventOrRefusal();
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { eventId } = gate;
  if (!isStandingsOverChoice(value)) return { ok: false, error: "Choose one competition or a season." };
  const locked = await refuseIfLocked(eventId, "rounds", "change the overall result");
  if (locked) return locked;
  const ev = await prisma.event.findUnique({ where: { id: eventId }, select: { leaguePoints: true, attendanceMode: true } });
  if (!ev) return { ok: false, error: "That tournament could not be found." };
  const refusal = standingsOverRefusal(value, ev);
  if (refusal) return { ok: false, error: refusal };
  await prisma.event.update({ where: { id: eventId }, data: { standingsOver: value } });
  await refresh();
  return { ok: true };
}

/* ── Stages ───────────────────────────────────────────────────────────── */

export async function setStageDeadline(stageId: string, deadline: string): Promise<{ ok: boolean; error?: string }> {
  stageId = oneId(stageId) ?? "";
  const gate = await staffEventOrRefusal();
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { eventId } = gate;
  // Not behind the lock: moving the day scores are due is a decision made
  // during an event (rain, a late group) — Ajay, 2026-09-27.
  //
  // A date or nothing (2026-10-30): this is a public endpoint and stored
  // whatever text it was handed. And never before the round's own day — Ajay's
  // round played on 6 Nov read "Due Fri, Oct 23" (`dueBeforePlayed`).
  const typed = typeof deadline === "string" ? deadline : "";
  const due = cleanIsoDate(typed);
  if (typed.trim() && !due) return { ok: false, error: "Pick a date from the calendar." };
  // A day like the round's own (J12, PR 7b): open while it runs, refused once completed.
  const dayRefused = await roundRefusal(eventId, stageId, { kind: "day" });
  if (dayRefused) return { ok: false, error: dayRefused };
  const round = await prisma.stage.findFirst({ where: { id: stageId, eventId }, select: { playedOn: true } });
  // A round removed in another tab matched nothing, and the box went on showing a date nobody
  // held, with nothing said (2026-10-21). The same words the sign-up deadline uses.
  if (!round) return { ok: false, error: "That round isn't in this tournament." };
  if (dueBeforePlayed(due, round.playedOn)) {
    return { ok: false, error: "That's before the round is played. Pick the round's day or later." };
  }
  const updated = await prisma.stage.updateMany({ where: { id: stageId, eventId }, data: { deadline: due } });
  if (updated.count === 0) return { ok: false, error: "That round isn't in this tournament." };
  await refresh();
  return { ok: true };
}

/**
 * The tournament's own dates, and whether the club has fixed them yet.
 *
 * SEPARATE FROM `saveEvent`, and deliberately NOT behind the setup lock — the
 * same reasoning as `setStagePlayedOn` directly below, and found the same way:
 * by trying it. Launching now requires dates, and the honest answer for a club
 * that has not settled them is "tentative". A tentative date becomes a fixed
 * one WEEKS LATER, by which time the tournament is live and its configuration
 * locked, so the whole feature would have been a flag nobody could ever clear
 * without unlocking a tournament that is being played.
 *
 * A date is not structure: it moves no score, no draw and no flight. What it
 * moves is what the field is told, which is the point of it.
 */
export async function setTournamentDates(
  /** Both left out by a press that changed only the question below: the days stay as the club holds them, and no round moves. */
  startOn: string | undefined,
  endOn: string | undefined,
  /** Left out by a screen that did not ask it: whether the days are settled stays as the club holds it. */
  tentative: boolean | undefined,
  /** `saw`: the days the boxes showed when the change began (`{ startOn, endOn }`; D19-UNTOUCHED-BOX). */
  seen?: { saw?: Saw },
): Promise<{ ok: boolean; error?: string; kept?: KeptDays; said?: string; changed?: Record<string, unknown> }> {
  const gate = await adminEventOrRefusal();
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { eventId } = gate;
  // The days decide the event (rule 2): typed over days another screen changed since they were seen, refused naming the days
  // held. The same days again are not refused (rule 4). Written only over the days read here.
  const held = await prisma.event.findUnique({ where: { id: eventId }, select: EVENT_HELD });
  const press = { startOn, endOn, saw: seen && typeof seen === "object" ? seen.saw : undefined };
  const judged = held ? pressAsSeen(DAY_FACTS, eventFacts(held), press) : null;
  if (held && judged && !judged.ok) {
    await refresh();
    return { ok: false, error: eventRefusal("days", held, undefined), changed: judged.changed };
  }
  if (startOn === undefined && endOn === undefined) {
    if (tentative !== undefined) await prisma.event.updateMany({ where: { id: eventId }, data: { datesTentative: tentative === true } });
    const said = held && judged?.ok ? eventKeptWords(judged.kept, held) : "";
    await refresh();
    return { ok: true, ...(said ? { said } : {}) };
  }
  /**
   * CALENDAR DATES ARE THE TRUTH, and the sentence is written from them here
   * (`eventDaysToSave`, 12 Dec 2026), as "Save event" does. A last day before
   * the first was quietly kept as one day while the screen went on showing
   * what was typed and said Saved; it is refused in words instead, and what
   * was typed stays in the boxes.
   */
  const days = await eventDaysToSave(eventId, { startOn, endOn });
  if (!days.ok) return days;
  try {
    await days.keep(async (db) => {
      const wrote = await db.event.updateMany({
        where: { id: eventId, ...(held ? { startOn: held.startOn, endOn: held.endOn } : {}) },
        data: { ...days.kept, ...(tentative === undefined ? {} : { datesTentative: tentative === true }) },
      });
      if (wrote.count === 0) throw new Error(SEEN_MOVED);
      return wrote;
    });
  } catch (e) {
    if (!(e instanceof Error) || e.message !== SEEN_MOVED) throw e;
    const now = await prisma.event.findUnique({ where: { id: eventId }, select: EVENT_HELD });
    await refresh();
    const again = now ? pressAsSeen(DAY_FACTS, eventFacts(now), press) : null;
    if (now && again && !again.ok) return { ok: false, error: eventRefusal("days", now, undefined), changed: again.changed };
    return { ok: false, error: "The tournament's days were changed on another screen. Look again before saving." };
  }
  const said = await days.tellRounds();
  await refresh();
  return { ok: true, kept: days.kept, ...(said ? { said } : {}) };
}

/**
 * Move one round to a different day.
 *
 * The rain-out. A league night gets called off and the committee replays it a
 * fortnight later; nothing about the other weeks changes, and nothing about
 * the scores already entered changes either — this is a date, not a reset.
 *
 * Empty clears the date back to "no fixed day". Anything unparseable is
 * treated as empty rather than stored, so a bad value can never render as a
 * confidently wrong date on every player's phone.
 */
export async function setStagePlayedOn(stageId: string, date: string): Promise<{ ok: boolean; error?: string; said?: string }> {
  stageId = oneId(stageId) ?? "";
  const gate = await staffEventOrRefusal();
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { eventId } = gate;
  /**
   * THE ROUNDS RULE (J12, PR 7b), section 3's "Name, dates, venue" row: open
   * while the tournament runs, said after scores ("Players' schedules show the
   * new day"), and refused once it is completed — the record is final there.
   */
  const judged = await roundVerdictFor(eventId, stageId, { kind: "day" });
  if (judged && !judged.verdict.ok) return { ok: false, error: judged.verdict.says };
  const refusal = await parRoundWindowRefusal(eventId, [cleanIsoDate(date)], stageId);
  if (refusal) return { ok: false, error: refusal };
  /**
   * NOT behind the setup lock (2026-09-19). A date is not structure: it moves
   * no score, no draw and no flight, and the field's own help text promises
   * "Rained off? Change the date here" — which is a mid-season act, on a
   * league that is live and therefore locked. The field stayed editable and
   * the save then failed, so a rain-out could not be recorded without first
   * unlocking the whole tournament's setup.
   */
  // The day it had, read before the write: a MOVE is news to a field that could see it (J39/J40 PR 2).
  const before = await prisma.stage.findFirst({ where: { id: stageId, eventId }, select: { playedOn: true } });
  const after = cleanIsoDate(date);
  // A weekly sign-up whose rounds are brought inside one week is no longer a long event: the plan's limit is asked at that move.
  const moved = await changeWithinLimit(
    eventId,
    { rounds: (now) => now.map((r) => (r.id === stageId ? { ...r, playedOn: after } : r)) },
    (tx) => tx.stage.updateMany({ where: { id: stageId, eventId }, data: { playedOn: after } }),
  );
  if (!moved.ok) return { ok: false, error: moved.error };
  // Push to every entry that can be reached (a guest's link too); never throws. "" when nobody was told.
  const noticesOff = before ? await notifyRoundsMoved(eventId, [{ stageId, before: before.playedOn ?? "", after }]) : "";
  await refresh();
  const said = [judged?.verdict.ok && judged.verdict.warn === "schedules" ? SCHEDULES_WORDS : "", noticesOff].filter(Boolean).join(" ");
  return said ? { ok: true, said } : { ok: true };
}

/**
 * Date every undated round in one go — `planSeasonDates` says which gets what.
 *
 * Staff only, on an unlocked tournament, like `setStagePlayedOn` above; each
 * write is bounded by `{ id, eventId }`, so a round of another tournament can
 * never be touched. Only PLAYING rounds are dated: a cut is not a day anybody
 * turns up for.
 */
export async function dateUndatedRounds(
  startDate: string,
  intervalDays: unknown,
): Promise<{ dated: number; first?: string; error?: string }> {
  const eventId = await requireStaffEvent();
  // Not behind the setup lock, for the reason on setStagePlayedOn: a live
  // league is exactly the one whose players are missing their calendar.
  const start = cleanIsoDate(startDate);
  if (!start) throw new Error("Choose the date of the first round.");
  const step = Number(intervalDays);
  if (!Number.isInteger(step) || step < 1 || step > 31) {
    throw new Error("How often the rounds are played should be between 1 and 31 days.");
  }
  // Every round's day at once (J12, PR 7b): refused once the tournament is completed.
  const completed = await acrossRoundsRefusal(eventId, { kind: "day" });
  if (completed) return { dated: 0, error: completed };
  const stages = await prisma.stage.findMany({
    where: { eventId },
    orderBy: { position: "asc" },
    select: { id: true, type: true, playedOn: true },
  });
  const plan = planSeasonDates(
    stages.filter((s) => isPlayingRound(s.type)),
    start,
    step,
  );
  // Returned rather than thrown: Next strips a thrown message in production.
  const refusal = await parRoundWindowRefusal(eventId, plan.map((p) => p.playedOn));
  if (refusal) return { dated: 0, error: refusal };
  for (const p of plan) {
    await prisma.stage.updateMany({ where: { id: p.id, eventId }, data: { playedOn: p.playedOn } });
  }
  await refresh();
  // The earliest day given, for the confirmation ("…, the first on Sat 7 Nov").
  const first = plan.map((p) => p.playedOn).sort()[0] ?? "";
  return { dated: plan.length, first };
}

export async function setStageCarry(stageId: string, enabled: boolean, pct: number): Promise<{ ok: boolean; error?: string; lock?: ScopeLock }> {
  stageId = oneId(stageId) ?? "";
  const gate = await staffEventOrRefusal();
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { eventId } = gate;
  const locked = await refuseIfLocked(eventId, "rounds", "change the points carried forward");
  if (locked) return locked;
  await prisma.stage.updateMany({
    where: { id: stageId, eventId },
    data: {
      carryForwardEnabled: enabled,
      carryForwardPct: Math.min(100, Math.max(0, Math.round(pct / 5) * 5)),
      // Touching the control at all counts as answering, including turning it
      // off — "no, rounds start fresh" is a decision, and the prompt should
      // not keep asking someone who has made it.
      carryForwardAsked: true,
    },
  });
  await refresh();
  return { ok: true };
}

/**
 * `said`: what the press did besides saving, where that is not nothing (H7 F6, F7): what holds a cut it could not make yet,
 * or who is in the round though the cut did not send them there. "Done" is said only when it was done.
 */
export async function setStageCut(stageId: string, enabled: boolean, mode: string, count: number, percent: number): Promise<{ ok: boolean; error?: string; lock?: ScopeLock; said?: string }> {
  stageId = oneId(stageId) ?? "";
  const eventId = await requireStaffEvent();
  const locked = await refuseIfLocked(eventId, "rounds", "change the cut");
  if (locked) return locked;
  /**
   * The setting and the cut it may owe, in one transaction under the event's lock, with completion asked again there (T1):
   * a tournament completed since the first look has its result final.
   */
  const set = await refusedIfBusy(
    () =>
      prisma.$transaction(
        async (tx) => {
          await lockEventFirst(tx, eventId);
          const completed = await refuseIfCompleted(eventId, "rounds", "change the cut", tx);
          if (completed) return completed;
          const rounds = enabled ? await tx.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, type: true, format: true } }) : [];
          // Said where it is set, and nothing saved (H7, decision 1): a cut no press would ever make is not "done".
          const never = cutCannotBeMade(rounds, stageId);
          if (never) return { ok: false as const, error: never };
          // Nor is one set where the week is drawn from the clubs' pairs (`sidesNotDrawnHere` refuses to draw it).
          const into = rounds.find((s) => s.id === stageId);
          if (into && needsTeams(into.format)) {
            const league = await tx.event.findUnique({ where: { id: eventId }, select: { leaguePoints: true } });
            if (isLeaguePointsSystem(league?.leaguePoints)) return { ok: false as const, error: LEAGUE_CUT_REFUSAL };
          }
          const was = await tx.stage.findFirst({ where: { id: stageId, eventId }, select: { cutEnabled: true } });
          await tx.stage.updateMany({
            where: { id: stageId, eventId },
            data: {
              cutEnabled: enabled,
              cutMode: mode === "percent" ? "percent" : "count",
              cutCount: Math.max(1, Math.round(count)),
              cutPercent: Math.min(100, Math.max(1, Math.round(percent))),
            },
          });
          // A cut set on a round whose round before is ALREADY closed (a committee
          // correction after Round 1): closing is what makes a cut, and that press is
          // in the past, so it is made now or never (`applyCutOwedInto`).
          const owed = enabled ? await applyCutOwedInto(tx, eventId, stageId) : null;
          // Turned on again over a cut already made, which stands: whoever started a card while it was off is named.
          const stays = enabled && !was?.cutEnabled && !owed ? await staysInTheCutAsMade(tx, eventId, stageId) : "";
          return { ok: true as const, owed, stays };
        },
        { maxWait: 5_000, timeout: 15_000 },
      ),
    EVENT_BUSY_REFUSAL,
  );
  if (!set.ok) return set;
  const said = (await recordCutOwed(eventId, set.owed)) || set.stays;
  if (set.stays) await logAudit(eventId, "cut-applied", set.stays, { matchId: stageId });
  // Set, moved or taken off a round already finished, it changes who may be drawn: a published draw is asked again, as by a card.
  const drawSays = await drawAgainAfterACut(eventId, stageId);
  await refresh();
  const told = [said, drawSays].filter(Boolean).join(" ");
  return told ? { ok: true, said: told } : { ok: true };
}

/** The record of a cut that was owed: what was made, or what holds it. Returns the words for the person who pressed, "" when it was made. */
async function recordCutOwed(eventId: string, owed: CutOwed | null): Promise<string> {
  if (!owed) return "";
  if (owed.cut) {
    await recordStrokeCut(eventId, owed.cut);
    return "";
  }
  await logAudit(eventId, "cut-waits", owed.why);
  return owed.onHome ? `${owed.why} Home asks for it until it is made.` : owed.why;
}

/**
 * WHAT THIS ROUND IS DECIDED ON — which is the competition, not a display
 * preference.
 *
 * Gross, net and Stableford rank the same eighteen numbers into three
 * different orders, and since the countback was corrected to run on the basis
 * and nothing else, this also decides every tie. A scratch competition flipped
 * to net hands the prizes to the high handicappers it was played to exclude,
 * and back again; nothing is deleted and no screen says a thing.
 *
 * Same guard and same shape as `setStageFormat`, for the same reason.
 */
export async function setStageScoringBasis(stageId: string, basis: string, force = false): Promise<{ ok: boolean; needsConfirm?: boolean; cards?: number; says?: string; error?: string; lock?: ScopeLock }> {
  stageId = oneId(stageId) ?? "";
  const gate = await staffEventOrRefusal();
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { eventId } = gate;
  const current = await prisma.stage.findFirst({
    where: { id: stageId, eventId },
    select: ROUND_TERMS,
  });
  // A Stableford round is always net — `basisFor` has the ruling. A caller
  // asking for gross on one gets net, because this is a public endpoint and the
  // picker no longer offers it.
  const value = basisFor(current?.format, basis);
  /**
   * THE ROUNDS RULE (J12, PR 7b), with the allowance: gross or net is how the
   * handicaps are applied to the same holed-out strokes. Open until the round
   * has scores, then asked and — once confirmed — logged; refused once
   * completed, or on a round whose matches are recorded. No question on a
   * Stableford round: its points were always worked out off handicap, so moving
   * a stored "gross" to net changes nothing. Only when it actually changes —
   * see `setStageHoles`.
   */
  const changed = !!current && current.scoringBasis !== value && !isStablefordFormat(current.format);
  const term = await beforeTermChange(eventId, stageId, { kind: "allowance" }, { changed, force });
  const net = { format: current?.format ?? "", scoringBasis: value };
  const asksAnOrganizer = await pressedByAnAssistant();
  /**
   * THE COURSE CARD IS ASKED UNDER THE EVENT'S LOCK, WITH THE WRITE, as the round's own Save asks it (`saveRound`): another desk may be
   * moving the round to a course with no index at that moment. The rounds rule's own refusal is said first, and nobody is asked a
   * question whose yes would be refused, so where it asks one nothing is written here.
   *
   * AND SO IS THE ROUND ITSELF, first of all: `value` and `changed` were worked out before the lock, so a round another desk has
   * changed since is refused and not written over (`roundChangedMeanwhile`), also where nothing changed on the round as it was read.
   */
  const stopped =
    "refused" in term
      ? null
      : await refusedIfBusy<{ ok: false; error: string } | null>(
          () =>
            prisma.$transaction(async (tx) => {
              await lockEventFirst(tx, eventId);
              const moved = current && (await roundChangedMeanwhile(tx, { eventId, stageId }, current));
              if (moved) return { ok: false, error: moved };
              const cardless = changed && value !== "gross" ? await cardStopsTheChange(tx, { eventId, stageId, to: net, asksAnOrganizer }) : null;
              if (cardless) return { ok: false, error: cardless };
              if ("go" in term) await tx.stage.updateMany({ where: { id: stageId, eventId }, data: { scoringBasis: value } });
              return null;
            }, SIDE_WRITE_TRANSACTION),
          EVENT_BUSY_REFUSAL,
        );
  if (stopped) return stopped;
  if ("refused" in term) return term.refused;
  if ("asked" in term) return term.asked;
  await afterTermChange(eventId, term.go, `${await roundWordsFor(eventId, stageId)}: scored on ${current?.scoringBasis || "net"} → ${value}`);
  await refresh();
  return { ok: true as const };
}

/**
 * The committee's override for how this round's scores are RECORDED.
 *
 * Distinct from `setStageScoringBasis`, which decides how they are SCORED.
 * Gross or net is what the round is played for; a card or hole results is what
 * the field writes down, and a gross card can be re-scored either way while
 * hole results cannot.
 *
 * Empty clears it and returns the round to the input its format declares,
 * exactly as a zero allowance does. A value the format does not offer is
 * refused rather than stored: this is a `"use server"` export, so it is a
 * public HTTP endpoint that will be called with whatever the caller likes, and
 * "final result only" on a Stableford round would be a shape no engine reads.
 */
export async function setStageScoreInput(stageId: string, input: string): Promise<{ ok: boolean; error?: string; lock?: ScopeLock }> {
  stageId = oneId(stageId) ?? "";
  const gate = await staffEventOrRefusal();
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { eventId } = gate;
  const locked = await refuseIfLocked(eventId, "rounds", "change how scores are entered");
  if (locked) return locked;
  const stage = await prisma.stage.findFirst({
    where: { id: stageId, eventId },
    // The basis as well as the format: whether a two-ball side may record
    // one score depends on whether the round is won on gross or on net.
    select: { format: true, scoringBasis: true },
  });
  if (!stage) return { ok: false, error: "Round not found." };
  const wanted = (input ?? "").trim();
  /**
   * "" always means "no opinion" and is always allowed; anything else must be
   * one of the shapes the format actually offers.
   *
   * Two axes share this column, because a round is either a match round or a
   * team round and never both: how a MATCH is written down (gross cards, hole
   * results, a bare result) and whose CARD a team round is on (each player's,
   * or the side's). Only one of them offers anything for a given format, so
   * asking both is the same guard rather than a looser one — and a foursomes
   * round cannot be handed "match-result", nor a singles match "side-only".
   */
  const value =
    wanted === "" ||
    inputChoices(stage.format).includes(wanted as MatchEntryMode) ||
    teamEntryChoices(stage.format, stage.scoringBasis).includes(wanted as TeamEntryMode)
      ? wanted
      : "";
  await prisma.stage.updateMany({ where: { id: stageId, eventId }, data: { scoreInput: value } });
  await refresh();
  return { ok: true };
}

/**
 * HOW PLAYERS KEEP THIS ROUND'S MATCHES — tap who won each hole, or stroke
 * cards (Ajay, 2026-10-19). Read through `matchKeptBy`, the only reader.
 *
 * Match Play and Nassau are refused here: they carry this choice in "How scores
 * are recorded" (`setStageScoreInput`), and two controls for one choice is two
 * answers waiting to disagree.
 *
 * AND NOT ONCE A MATCH HAS A SCORE. A round kept half one way and half the
 * other is the fault this setting exists to prevent — a stroke card rebuilds
 * a match over holes somebody tapped — so a switch is refused, in words, while
 * any match in the round holds a hole or a card.
 */
export async function setStageMatchKeptBy(stageId: string, kept: string): Promise<{ ok: boolean; error?: string }> {
  const gate = await staffEventOrRefusal();
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { eventId } = gate;
  const locked = await refuseIfLocked(eventId, "rounds", "change who keeps the match card");
  if (locked) return locked;
  const stage = await prisma.stage.findFirst({
    where: { id: String(stageId), eventId },
    select: { id: true, type: true, format: true, scoreInput: true, matchKeptBy: true },
  });
  if (!stage) return { ok: false, error: "Round not found." };
  const wanted = String(kept ?? "").trim();
  if (wanted !== "holes" && wanted !== "cards") return { ok: false, error: "Choose tapping or stroke cards." };
  const now = matchKeptBy(stage);
  if (now === null) return { ok: false, error: "This round has no matches to keep." };
  if (keptByScoreInput(stage.format)) {
    return { ok: false, error: `${stage.format} is set under How scores are recorded.` };
  }
  if (now !== wanted && (await roundHoldsAScore(stage.id))) {
    return {
      ok: false,
      error:
        "Some matches in this round already have scores, so they stay kept the way they were started. Change this before anyone scores.",
    };
  }
  await prisma.stage.updateMany({ where: { id: stage.id, eventId }, data: { matchKeptBy: wanted } });
  await refresh();
  return { ok: true };
}

/**
 * WHO KEEPS THE ROUND'S CARD, AND WHO CHECKS IT (2026-11-04, sprint 2 part B)
 * — "Who keeps the card" and "End-of-round check" on the round's card.
 *
 * Staff only. NOT behind the setup lock, unlike the round's format and
 * scoring: this changes who may PRESS, never what a score means, and the
 * committee needs it most once the round is under way — a group whose
 * scorer's phone has died is rescued by switching the round to each player or
 * to the organizer. Either field may be sent alone; what is sent must be one
 * of the values `roundScoring` reads, or it is refused in words rather than
 * stored to be read back as the default.
 *
 * AND NOT A LATE SWITCH TO ONE SCORER PER GROUP. Once two different players
 * have entered scores on the round, each of them is keeping their own — and
 * the first save after the switch would hand the group's card to whichever of
 * them pressed first, locking the other out mid-round. Switching AWAY from one
 * scorer (to each player, or to the organizer) is always allowed: it is how a
 * committee rescues a group whose scorer's phone has died.
 */
export async function setStageScoring(
  stageId: string,
  input: { scoreKeeping?: string; endCheck?: string },
): Promise<{ ok: boolean; error?: string }> {
  const gate = await staffEventOrRefusal();
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { eventId } = gate;
  const stage = await prisma.stage.findFirst({
    where: { id: String(stageId), eventId },
    select: { id: true, scoreKeeping: true, endCheck: true },
  });
  if (!stage) return { ok: false, error: "Round not found." };
  const keeping = input?.scoreKeeping === undefined ? undefined : String(input.scoreKeeping).trim();
  const check = input?.endCheck === undefined ? undefined : String(input.endCheck).trim();
  if (keeping !== undefined && !isScoreKeeping(keeping)) {
    return { ok: false, error: "Choose one scorer per group, each player, or the organizer." };
  }
  if (check !== undefined && !isEndCheck(check)) return { ok: false, error: "Turn the end-of-round check on or off." };
  const lateSwitch = await lateGroupSwitchRefusal(eventId, stage, keeping);
  if (lateSwitch) return { ok: false, error: lateSwitch };
  const data = { ...(keeping !== undefined ? { scoreKeeping: keeping } : {}), ...(check !== undefined ? { endCheck: check } : {}) };
  if (Object.keys(data).length === 0) return { ok: true };
  await prisma.stage.updateMany({ where: { id: stage.id, eventId }, data });
  await logAudit(
    eventId,
    "round.scoring",
    `${await roundWordsFor(eventId, stage.id)}: ${[keeping ? `who keeps the card ${keeping}` : "", check ? `end-of-round check ${check}` : ""].filter(Boolean).join(", ")}`,
  );
  await refresh();
  return { ok: true };
}

/**
 * THE LATE-SWITCH RULE, in one place: a round where two players have already entered their own scores is not handed
 * to one scorer per group. The sentence, or null when the switch is open. `setStageScoring` asks it of one round and
 * `setEventScoreKeeping` of each round it would move.
 */
async function lateGroupSwitchRefusal(
  eventId: string,
  stage: { id: string; scoreKeeping: string | null; endCheck: string | null },
  keeping: string | undefined,
): Promise<string | null> {
  if (keeping === "group" && roundScoring(stage).scoreKeeping !== "group" && (await playersWhoEntered(eventId, stage.id)) >= 2) {
    return "Players have already entered their own scores on this round, so it stays that way. Choose one scorer per group before anyone scores.";
  }
  return null;
}

/**
 * WHO KEEPS THE CARD, ASKED ONCE FOR THE EVENT (redesign R4b-2; the screen is R4's Scoring tile).
 *
 * The event holds the answer a NEW round starts with (`eventScoring`). Pressing it also moves each round that still
 * held the event's previous answer and has no result, in the same transaction; a round set apart, a round with
 * scores and a round the late-switch rule refuses all keep their own, and read as "This round only"
 * (`isRoundException`). Staff only; not behind the setup lock, like `setStageScoring` (it changes who may press,
 * never what a score means). The value is checked at the boundary: a `"use server"` export is a public endpoint.
 */
export async function setEventScoreKeeping(value: string): Promise<{ ok: boolean; error?: string; moved?: number }> {
  const gate = await staffEventOrRefusal();
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { eventId } = gate;
  const keeping = String(value ?? "").trim();
  if (!isScoreKeeping(keeping)) {
    return { ok: false, error: "Choose one scorer per group, each player, or the organizer." };
  }
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { scoreKeeping: true, shape: true } });
  if (!event) return { ok: false, error: "That tournament could not be found." };
  const [stages, withResult] = await Promise.all([
    prisma.stage.findMany({ where: { eventId }, select: { id: true, scoreKeeping: true, endCheck: true } }),
    roundsWithResultIn(eventId),
  ]);
  // The answer the rounds followed: what the tile said (`eventAnswerNow`), so an unsaid answer over alike rounds moves them.
  const asItStood = { scoreKeeping: eventAnswerNow(event, stages), shape: event.shape };
  const candidates = roundsToMoveWith(asItStood, stages.map((s) => ({ ...s, hasResult: withResult.has(s.id) })));
  const moving: string[] = [];
  for (const s of stages.filter((x) => candidates.includes(x.id))) {
    if (!(await lateGroupSwitchRefusal(eventId, s, keeping))) moving.push(s.id);
  }
  await prisma.$transaction([
    prisma.event.update({ where: { id: eventId }, data: { scoreKeeping: keeping } }),
    ...(moving.length > 0 ? [prisma.stage.updateMany({ where: { id: { in: moving }, eventId }, data: { scoreKeeping: keeping } })] : []),
  ]);
  await logAudit(
    eventId,
    "event.scoring",
    `Who keeps the card ${keeping}${moving.length > 0 ? ` (${moving.length} round${moving.length === 1 ? "" : "s"} moved with it)` : ""}`,
  );
  await refresh();
  return { ok: true, moved: moving.length };
}

/** Whether any match in this round holds a hole, a result or a card. */
async function roundHoldsAScore(stageId: string): Promise<boolean> {
  const [matches, teamCards, matchCards] = await Promise.all([
    prisma.match.findMany({ where: { stageId }, select: { holes: true } }),
    prisma.teamScorecard.count({ where: { stageId, matchId: { not: "" } } }),
    prisma.matchScorecard.count({ where: { match: { stageId } } }),
  ]);
  if (teamCards > 0 || matchCards > 0) return true;
  return matches.some((m) => {
    try {
      const holes = JSON.parse(m.holes || "[]") as unknown[];
      return Array.isArray(holes) && holes.some((h) => h !== null && h !== "");
    } catch {
      return false;
    }
  });
}

/**
 * A ROUND'S FORMAT, judged by the rounds rule (J12, PR 7b;
 * `domain/round-change.ts`): open before the round has scores — with the
 * re-draw said where the new format draws differently — and REFUSED once it
 * has them, both ways (Golf Pro, Q5: a Stableford card may hold a hole with no
 * score, which in stroke play is a disqualification; and stroke to Stableford
 * changes the Terms after play). The way out is to clear the round's scores.
 * One thing is asked: a cup session with a lineup, made a format with another
 * number a side (`changeCupFormat`, H10 F6). `force` is the yes to it and
 * `told` the matches it named. Staff, as every round setting is.
 */
export async function setStageFormat(
  stageId: string,
  format: string,
  force = false,
  told = 0,
): Promise<{ ok: boolean; error?: string; said?: string; needsConfirm?: boolean; cards?: number; matches?: number } & Partial<CupFormatAsk>> {
  stageId = oneId(stageId) ?? "";
  const gate = await staffEventOrRefusal();
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { eventId } = gate;
  /**
   * Changing a format re-scores every card in the round.
   *
   * The strokes are untouched; what they MEAN changes. The same eighteen
   * numbers read as Stableford points, as a medal total, or as holes won,
   * and switching between those silently rewrites the result of a round
   * somebody has already played.
   */
  // REFUSED, not read as Match Play. Anything this did not recognise became
  // match play — so a name that had drifted between two versions of the app
  // turned a medal into holes won, re-read every card in it, and said "ok".
  // Before the cards question, so a caller is never asked to confirm
  // re-scoring a round into a format that does not exist.
  if (!FORMAT_NAMES.includes(format)) return { ok: false as const, error: "That is not a format this round can be played in." };
  // And not one this KIND of round cannot be scored in — the list the screen
  // offers, from `formatChoicesFor` (2026-10-16). Asked before the cards
  // question for the same reason as the line above.
  const shape = await prisma.stage.findFirst({ where: { id: stageId, eventId }, select: { type: true, format: true } });
  if (shape && shape.format !== format && !formatFitsRound(shape.type, format)) {
    return { ok: false as const, error: roundShapeMismatch(shape.type, format)?.message ?? "That format cannot be played in this kind of round." };
  }
  const judged = await roundVerdictFor(eventId, stageId, { kind: "format", to: format });
  if (!judged) return { ok: false as const, error: "That round isn’t in this tournament." };
  if (!judged.verdict.ok) return { ok: false as const, error: judged.verdict.says };
  const value = format;
  const before = await prisma.stage.findFirst({
    where: { id: stageId, eventId },
    select: { scoringBasis: true, format: true, type: true, handicapAllowance: true, allowanceWeights: true },
  });
  const flightsBefore = await flightDefaultFor(eventId);
  // The basis goes with the format, and a committee's figure is kept only where it still means the same thing
  // (`roundAsFormat`): a medal's 95 is not 95% of a foursomes pair's combined handicaps.
  const as = before ? roundAsFormat(before, value) : null;
  const data = as ?? { format: value };
  const asksAnOrganizer = await pressedByAnAssistant();
  if (before && isCupSession(before) && before.format !== value) {
    const asked = await changeCupFormat(eventId, stageId, value, data, force === true ? Number(told) || 0 : null, { asksAnOrganizer, read: before });
    if (asked) return asked;
  } else {
    // A published round is not made one its course card cannot score: asked under the event's lock, with the write, as the round's own
    // Save asks it (`saveRound`) and a cup session's format does above. What is written was worked out on `before`, so a round
    // another desk has changed since is refused first.
    const to = before && as && { ...before, ...as };
    const stopped = await refusedIfBusy<{ ok: false; error: string } | null>(
      () =>
        prisma.$transaction(async (tx) => {
          await lockEventFirst(tx, eventId);
          const moved = before && (await roundChangedMeanwhile(tx, { eventId, stageId }, before));
          if (moved) return { ok: false, error: moved };
          const cardless = to && (await cardStopsTheChange(tx, { eventId, stageId, to, asksAnOrganizer }));
          if (cardless) return { ok: false, error: cardless };
          await tx.stage.updateMany({ where: { id: stageId, eventId }, data });
          return null;
        }, SIDE_WRITE_TRANSACTION),
      EVENT_BUSY_REFUSAL,
    );
    if (stopped) return stopped;
  }
  await followFlightDefault(eventId, flightsBefore);
  // The re-draw, said where the press was: what the new format needs drawn.
  const said = judged.verdict.warn === "redraw" ? redrawWords(judged.round.label, filesMatches({ type: judged.round.type, format: value })) : undefined;
  if (judged.verdict.step !== "before-draw" && before && before.format !== value) {
    await logAudit(eventId, "round.format", `${await roundWordsFor(eventId, stageId)}: format ${before.format} → ${value}`);
  }
  await refresh();
  return { ok: true as const, ...(said ? { said } : {}) };
}

/**
 * HOW MANY HOLES THIS ROUND IS, WHICH RE-SCORES IT AS SURELY AS THE FORMAT DOES.
 *
 * `setStageFormat` above refuses on a round with cards in and says why; this
 * sat directly underneath it and wrote straight through. Eighteen to nine is
 * not a smaller version of the same round:
 *
 *   - every to-par, net and countback is measured against a different
 *     denominator, and `holesOwed` decides whether a card reads "F";
 *   - `rankStrokeIndex` RE-RANKS the stroke index to the nine actually played,
 *     so the handicap shots land on different holes than the ones they were
 *     given on.
 *
 * Nothing is deleted either way, which is what makes it quiet: the strokes all
 * stay where they are and the results computed from them change underneath.
 * See `enteredCardCount`, whose own header calls that out and names this as
 * the kind of thing that must ask first.
 */
export async function setStageHoles(stageId: string, holes: number, force = false): Promise<{ ok: boolean; needsConfirm?: boolean; cards?: number; error?: string; lock?: ScopeLock; said?: string; nine?: string }> {
  stageId = oneId(stageId) ?? "";
  const gate = await staffEventOrRefusal();
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { eventId } = gate;
  void force;
  const value = holesPlayed(holes);
  const current = await prisma.stage.findFirst({
    where: { id: stageId, eventId },
    select: { holes: true },
  });
  if (!current) return { ok: false as const, error: "That round isn’t in this tournament." };
  // What a skins pot on the round plays now, said where the press was (ruling 10).
  let said = "";
  // And the nine the round took with it, for the round's card to show.
  let nine: string | undefined;
  /**
   * FORMAT-LIKE, ASKED OF THE ROUNDS RULE (J12, PR 7b; the coordinator's
   * ruling of 8 Nov): open until the round has scores, REFUSED once it has
   * them — no confirm and no force, the cards would mean something else — and
   * refused once completed. Only when it actually CHANGES: re-saving the same
   * number re-scores nothing. Not the setup lock: launch changes no round's length.
   */
  if (holesPlayed(current.holes) !== value) {
    const refused = await roundRefusal(eventId, stageId, { kind: "holes" });
    if (refused) return { ok: false as const, error: refused };
    // The matches already drawn become as long as the round (H10 F6), in the one write, whatever kind of round drew them.
    const done = await changeRoundHoles(eventId, stageId, value);
    if (done && !done.ok) return done;
    said = done?.said ?? "";
    nine = done?.nine;
  } else {
    await prisma.stage.updateMany({
      where: { id: stageId, eventId },
      data: { holes: value },
    });
  }
  await refresh();
  return { ok: true as const, ...(said ? { said } : {}), ...(nine ? { nine } : {}) };
}

/* ── Per-round handicaps ──────────────────────────────────────────────────
   What one player plays off in ONE round. The rule is in
   lib/domain/round-handicap.ts and the freeze is in
   lib/services/round-handicap.ts; these are the two doors an organizer uses.

   Deliberately NOT behind assertUnlocked. Rounds are made weeks ahead and a
   wrong roster handicap should simply be fixable — including, and especially,
   once the tournament is live, which is when somebody notices. The freeze is
   the lock here: a round that has cards in it refuses, and CLAUDE.md rule 5
   says a second lock concept would just be a second reader of one rule. The
   round's ALLOWANCE stays governed by isSetupLocked, as a round setting. */

/**
 * Decide what a player plays off in one round. Null clears the decision, and
 * the round goes back to the roster handicap.
 */
export async function setRoundHandicapOverride(
  stageId: string,
  playerId: string,
  value: number | null,
): Promise<{ ok: boolean; error?: string }> {
  stageId = oneId(stageId) ?? "";
  playerId = oneId(playerId) ?? "";
  const eventId = await requireStaffEvent();
  // Both ids checked against this event, for the reason saveScorecard has the
  // same two lines: the (stageId, playerId) pair is caller-supplied and is
  // half of a unique key, so an unscoped write reaches another club's round.
  await assertEventStage(eventId, stageId);
  await assertEventPlayer(eventId, playerId);
  const resultsClosed = await refuseScoreWriteIfCompleted(eventId, "change a round's handicap");
  if (resultsClosed) return { ok: false, error: resultsClosed };

  // The question is whether the round has been SCORED, not whether a row
  // happens to exist. Those agree for every round played since the freeze
  // existed, and differ for every round played before it: cards in, no frozen
  // row, and an override here would silently re-price them.
  //
  // Freezing on the way past is what makes that safe rather than merely
  // refused — a played round with no frozen value is still being resolved live,
  // so a roster edit would move it whatever this action does. It freezes at
  // what the board is using right now, so nothing on any screen changes.
  if (await roundHasReturnedCard(eventId, stageId)) {
    await freezeRoundHandicaps(eventId, stageId);
    return { ok: false, error: FROZEN_HANDICAP_REFUSAL };
  }
  const existing = await prisma.roundHandicap.findFirst({
    where: { eventId, stageId, playerId },
    select: { id: true, frozen: true },
  });
  // One reader for "may this change", shared with the screen that hides the
  // control — a hidden control stops nobody from calling this action.
  if (!acceptsHandicapChange(existing?.frozen != null)) {
    return { ok: false, error: FROZEN_HANDICAP_REFUSAL };
  }

  // A handicap is a whole number of strokes here, as it is everywhere else in
  // the app, and the type on this signature is erased at runtime. Plus
  // handicaps are real, so the floor is below zero; the ceiling is WHS's.
  const clean =
    value === null || !Number.isFinite(value)
      ? null
      : Math.min(54, Math.max(-10, Math.round(value)));

  await prisma.roundHandicap.upsert({
    where: { stageId_playerId: { stageId, playerId } },
    update: { override: clean },
    create: { eventId, stageId, playerId, override: clean },
  });
  await drawAgainIfClosed(eventId, stageId);
  await refresh();
  return { ok: true };
}

/**
 * Write this round's decision onto every later round as its own fact.
 *
 * "He plays off 12 all week" is a thing organizers say, and the requirement
 * says an override belongs to one round. Both are satisfied by copying rather
 * than inheriting: each round ends up holding its own number, which one of
 * them can then be changed without touching the others.
 *
 * Later rounds only — an earlier round has already been played or is being
 * played, and this is a decision about what is still to come. A frozen round
 * is skipped rather than refused: it is not a failure that the rounds already
 * scored keep what they were scored against.
 */
export async function applyRoundHandicapToRest(
  stageId: string,
  playerId: string,
): Promise<{ ok: boolean; written: number; skipped: number; skippedCards: number; skippedOther: number; error?: string }> {
  stageId = oneId(stageId) ?? "";
  playerId = oneId(playerId) ?? "";
  const eventId = await requireStaffEvent();
  await assertEventStage(eventId, stageId);
  await assertEventPlayer(eventId, playerId);
  const resultsClosed = await refuseScoreWriteIfCompleted(eventId, "change a round's handicap");
  if (resultsClosed) return { ok: false, written: 0, skipped: 0, skippedCards: 0, skippedOther: 0, error: resultsClosed };

  const [from, stages] = await Promise.all([
    prisma.roundHandicap.findFirst({
      where: { eventId, stageId, playerId },
      select: { override: true },
    }),
    prisma.stage.findMany({ where: { eventId }, orderBy: { position: "asc" } }),
  ]);
  if (from?.override == null) {
    return { ok: false, written: 0, skipped: 0, skippedCards: 0, skippedOther: 0, error: "Set this round's handicap first." };
  }

  const here = stages.findIndex((s) => s.id === stageId);
  if (here < 0) return { ok: false, written: 0, skipped: 0, skippedCards: 0, skippedOther: 0, error: "That round isn't in this tournament." };
  // Rounds the field actually plays. A cut or a bracket seeding round is not
  // somewhere a handicap gets used.
  const later = playingStages(stages.slice(here + 1));
  if (later.length === 0) return { ok: true, written: 0, skipped: 0, skippedCards: 0, skippedOther: 0 };

  const frozenRows = await prisma.roundHandicap.findMany({
    where: { eventId, playerId, stageId: { in: later.map((s) => s.id) }, frozen: { not: null } },
    select: { stageId: true },
  });
  const frozen = new Set(frozenRows.map((r) => r.stageId));
  // And any round already scored, frozen row or not — same reason as above,
  // and it freezes those rather than leaving them live.
  for (const s of later) {
    if (frozen.has(s.id)) continue;
    if (await roundHasReturnedCard(eventId, s.id)) {
      await freezeRoundHandicaps(eventId, s.id);
      frozen.add(s.id);
    }
  }
  /**
   * ONLY WHERE THE SAME STROKES MEAN THE SAME THING (2026-10-16; the golf
   * professional on the review panel). The figure is a COURSE handicap: whole
   * strokes for one course, set of tees and length of round (Rules of
   * Handicapping 6.1). Copied onto a round at another course, on other tees or
   * of nine holes, it is simply the wrong number there. Those rounds are left,
   * and counted with the ones that have cards in; changing the player's INDEX
   * is how one decision reaches every round.
   */
  const source = stages[here];
  const sameCard = (s: (typeof stages)[number]) =>
    s.courseId === source.courseId && s.teeId === source.teeId && s.holes === source.holes;
  const open = later.filter((s) => !frozen.has(s.id) && sameCard(s));

  for (const s of open) {
    await prisma.roundHandicap.upsert({
      where: { stageId_playerId: { stageId: s.id, playerId } },
      update: { override: from.override },
      create: { eventId, stageId: s.id, playerId, override: from.override },
    });
  }
  await refresh();
  // Each reason counted apart, so the screen can say the true one (`laterRoundsSaid`).
  const skippedCards = later.filter((s) => frozen.has(s.id)).length;
  const skippedOther = later.filter((s) => !frozen.has(s.id) && !sameCard(s)).length;
  return { ok: true, written: open.length, skipped: later.length - open.length, skippedCards, skippedOther };
}

/* ── Tiebreakers & qualification ──────────────────────────────────────── */

export async function saveTiebreakers(order: string[]): Promise<{ ok: boolean; error?: string; lock?: ScopeLock }> {
  const eventId = await requireStaffEvent();
  const locked = await refuseIfLocked(eventId, "rounds", "change the tie-breakers");
  if (locked) return locked;
  // isTiebreakerKey rather than a membership test against a fixed list: the
  // countbacks are `toughest-N` for any N a committee names, and it bounds N
  // to the holes on a card. De-duplicated because the same tiebreaker twice
  // is a chain whose second copy can never decide anything.
  const valid = [...new Set(order.filter(isTiebreakerKey))];
  // A chain with nothing recognisable in it is a broken request, and is not
  // the same thing as a committee choosing none — which arrives as an empty
  // list and is kept as one. This used to store every tie-breaker there is in
  // place of none, so unticking the last box ticked all eight.
  if (order.length > 0 && valid.length === 0) throw new Error("Unknown tie-breaker.");
  await prisma.event.update({
    where: { id: eventId },
    data: { tiebreakers: JSON.stringify(valid) },
  });
  await drawAgain(eventId);
  await refresh();
  return { ok: true };
}

export async function setQualifyMode(mode: string, overall: number): Promise<{ ok: boolean; error?: string; lock?: ScopeLock; said?: string }> {
  const eventId = await requireStaffEvent();
  const sent: WhoGoesThrough = { qualifyMode: mode === "overall" ? "overall" : "perFlight", qualifyOverall: Math.max(1, Math.round(overall)) };
  const { refuseWhoGoesThrough } = await import("@/lib/services/who-goes-through");
  const refused = await refuseWhoGoesThrough(eventId, sent, prisma);
  if (refused) return refused;
  const locked = await refuseIfLocked(eventId, "rounds", "change who qualifies");
  if (locked) return locked;
  return whoGoesThroughSaved(eventId, sent);
}

/** Both doors' write, once each has asked (`saveWhoGoesThrough`): what the draw answered is said where the press was. */
async function whoGoesThroughSaved(eventId: string, sent: WhoGoesThrough): Promise<{ ok: boolean; error?: string; lock?: ScopeLock; said?: string }> {
  const { saveWhoGoesThrough } = await import("@/lib/services/who-goes-through");
  const saved = await saveWhoGoesThrough(eventId, sent, { actor: await actorName(), flightsOn: await flightsAreDividedOn(eventId) });
  if (!saved.ok) return saved;
  await refresh();
  return saved.said ? { ok: true, said: saved.said } : { ok: true };
}

/** The screen whose Start again divides the field again, for this request: the Bracket page's own question (`knockoutSetupPlace`). */
async function flightsAreDividedOn(eventId: string): Promise<"teeTimes" | "bracket"> {
  const session = await getSession();
  const first = await prisma.stage.findFirst({ where: { eventId, type: { in: [...KNOCKOUT_STAGE_TYPES] } }, orderBy: { position: "asc" }, select: { type: true, format: true } });
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { bracketMode: true } });
  if (!session || !first || event?.bracketMode !== "flights") return "bracket";
  const shown = await screensShownForAction(session);
  const told = await tournamentStatusNow(eventId);
  return told ? knockoutSetupPlace({ type: first.type, format: first.format, hasSavedSheet: false }, told.status.family, shown.has("teeTimes")) : "bracket";
}

/* Stage types live in src/lib/stage-types.ts, shared with the picker. Two
   lists describing the same thing drift: a type offered in the UI but absent
   from the validator here silently becomes a Round Robin on save. */

/** Returns the new stage's id so callers can act on it immediately (e.g. set a cut line before the page revalidates). */
/**
 * The most weeks one click may create.
 *
 * A season, generously. High enough that no real league is refused, low enough
 * that a mistyped number cannot fill a tournament with hundreds of rounds
 * somebody then has to delete one at a time.
 */
/**
 * Add one round, or a run of them.
 *
 * `count` exists because a weekly league is not built one round at a time. A
 * ten-week season meant ten clicks and then ten format changes, each of which
 * is a chance to set one week differently from the rest by accident.
 *
 * Every round is created identically. Changing any one of them afterwards is
 * the ordinary per-round edit, which is the point: same format by default,
 * overridable individually.
 */
export interface AddStageOptions {
  count?: number;
  /** Applies to every round created. Ignored if the app cannot run it. */
  format?: string;
  holes?: number;
  /** ISO date for the first round; the rest follow at `intervalDays`. */
  startDate?: string;
  intervalDays?: number;
  /**
   * ONE COMPETITION OR A SEASON (B152-c): the Committee's answer, asked on the form for rounds a person plays when the
   * event will hold more than one. "" or absent: not asked here, so the event's own answer stands, or the cadence's
   * (`standingsOverFor`) is stored where there is none. Validated at the boundary.
   */
  standingsOver?: string;
}

export async function addStage(
  type: string,
  countOrOpts: number | AddStageOptions = 1,
): Promise<{ id?: string; error?: string; lock?: ScopeLock; said?: string }> {
  const gate = await staffEventOrRefusal();
  if ("refused" in gate) return { error: gate.refused };
  const { eventId } = gate;
  // Not behind the launch lock: a live league adds next week's round as it goes,
  // and a championship adds a play-off round when the field finishes level.
  // Adding is additive — the rounds already played are untouched (2026-09-27).
  // Deleting a round (`removeStage`) and changing one's format stay locked.
  // REFUSED ONLY ONCE COMPLETED (TD ruling on PR 5a, Q2), by the one rule the
  // described tournament (`applySetupProposal`) asks too — this refused nothing
  // at all before PR 5b, not even a completed tournament. Returned, never thrown.
  const locked = await refuseIfAddingARoundIsLocked(eventId);
  if (locked) return { error: locked.error, lock: locked.lock };
  // Refused, not read as a round robin: an unknown kind of round used to add a
  // full set of pairings for whatever the caller had actually meant.
  if (!isStageType(type)) return { error: "That is not a kind of round." };
  const stageType = type;
  const opts: AddStageOptions =
    typeof countOrOpts === "number" ? { count: countOrOpts } : countOrOpts;
  // Clamped, not trusted: this is a public server action and the numbers come
  // off a form.
  const howMany = Math.min(MAX_ROUNDS_AT_ONCE, Math.max(1, Math.round(Number(opts.count) || 1)));
  const agg = await prisma.stage.aggregate({ where: { eventId }, _max: { position: true } });
  const position = (agg._max.position ?? -1) + 1;
  const flightsBefore = await flightDefaultFor(eventId);
  /**
   * WHAT THE LAST ROUND PLAYED, which is what a club does.
   *
   * This asked the EVENT's "how do people play" setting — a question
   * Tournament details no longer puts, because it was one of the two that made
   * that screen read as though it decided the format when every round decides
   * its own. A club adding week 8 of a Stableford league wants Stableford, and
   * the tournament-level answer could not say that: it held "individual", from
   * which the most ordinary format was inferred.
   *
   * So the seed is the previous round's format. A league repeats itself, a
   * championship repeats itself, and the one case where it is wrong — a
   * deliberately mixed tournament — is the case where the organizer is already
   * choosing per round, which both add-a-round screens require them to do.
   */
  const ev = await prisma.event.findUnique({
    where: { id: eventId },
    select: { format: true, shape: true, scoreKeeping: true, startOn: true, endOn: true, playKind: true, leaguePoints: true, attendanceMode: true },
  });
  // A CASUAL ROUND IS ONE ROUND (Ajay, 2026-09-08). Its creator — any member —
  // is its organizer, so this endpoint accepted them, and a round that never
  // counts as a tournament could be grown into one (2026-09-30).
  if (isMatch(ev?.shape)) {
    return { error: `A casual round is one round. For more than one, set up a tournament — it's free on ${PLANS.free.name}.` };
  }
  const previous = await prisma.stage.findFirst({
    where: { eventId },
    orderBy: { position: "desc" },
    select: { format: true, type: true, scoringBasis: true },
  });
  const scoring = ev?.format === "stroke" ? "stroke" : "match";
  const common = {
      eventId,
      type: stageType,
      description: STAGE_DESCRIPTIONS[stageType] ?? "",
      deadline: "",
      /**
       * A BACKSTOP, not a choice. Both screens that add a round now require a
       * format, so in practice `opts.format` below always wins; this is what a
       * programmatic caller gets, and it must not be nonsense.
       *
       * The schema's default is Match Play, which is a contradiction on a
       * round with no opponents: "Add stroke play round" produced "Round 1 ·
       * Stroke Play Round — Match Play", and score entry opened it in match
       * mode with nothing to enter.
       *
       * That was fixed once, against `generatesPairings`, and the fix did not
       * hold — because that asks whether the SCHEDULER draws the fixtures,
       * which is a different question. A medal round draws none and needs no
       * opponent; a BRACKET also draws none and is nothing but opponents. So
       * an ordinary individual event still produced the same contradiction
       * (`defaultFormatFor("individual", "match")` is Match Play), and it was
       * still there on 2026-09-09, read off the screen after adding one.
       *
       * `isHeadToHead` is the question that was meant, declared per type in
       * stage-types.ts. A round with opponents keeps the scoring the event
       * chose; one without repeats the last round, or opens on the most
       * ordinary individual format when this is the first.
       */
      format: isHeadToHead(stageType)
        ? scoring === "stroke"
          ? "Stroke Play"
          : "Match Play"
        : previous?.format && isPlayable(previous.format)
          ? previous.format
          : defaultFormatFor("individual", "stroke"),
  };
  /**
   * AND NEVER A PAIR THAT CANNOT BE SCORED (2026-10-16). The backstop above
   * repeats the last round, and the last round of a match-play qualifier is
   * Match Play — which a stroke round after it cannot be played in. Where the
   * seed does not fit this type, the type's own format, as a club plays it.
   */
  if (!formatFitsRound(stageType, common.format)) common.format = naturalFormatFor(stageType);

  // A format chosen in the create step applies to every round in the run —
  // that is the point of choosing it there rather than on N cards afterwards.
  // Only honoured when the app can actually run it, so a stale or hand-crafted
  // value cannot create rounds with nowhere to enter a card.
  if (opts.format && isPlayable(opts.format)) {
    // REFUSED, in words, where the type cannot be played in it — the same list
    // the screen offers (`formatChoicesFor`). It used to create the round and
    // let its card say "This round cannot be scored as set" afterwards.
    if (!formatFitsRound(stageType, opts.format)) {
      return { error: roundShapeMismatch(stageType, opts.format)?.message ?? "That format cannot be played in this kind of round." };
    }
    common.format = opts.format;
  }
  // Off handicap unless the organizer says scratch — `newRoundBasis`. A
  // Stableford round is net either way.
  /**
   * …AND A ROUND AFTER THAT REPEATS THE LAST ONE'S, as the format does (the
   * golf professional and the tournament director on the review panel, both
   * ranking it first): Round 2 of a scratch 36-hole championship was created
   * NET, because only the first round should start from the club default. A
   * championship is gross every day; a medal series is net every week.
   */
  // Repeating the last round's format, it is carried as `carriedForm` carries it: a legacy Stroke
  // Play round stored on points stays the points round the boards scored it as (QA MUST-FIX, #1665).
  const repeated = previous && common.format === previous.format ? carriedForm(stageType, previous.format, previous.scoringBasis) : null;
  if (repeated) common.format = repeated.format;
  const scoringBasis = repeated
    ? repeated.scoringBasis
    : previous
      ? basisFor(common.format, previous.scoringBasis)
      : newRoundBasis(common.format);
  const holes = Number(opts.holes);
  if (holes === 9 || holes === 18) (common as { holes?: number }).holes = holes;

  // Dates for the run. An unparseable start date yields no dates rather than a
  // wrong one — see cleanIsoDate.
  const start = cleanIsoDate(opts.startDate);
  const dates = start
    ? roundDates(start, howMany, Number(opts.intervalDays) || 0)
    : [];
  // RETURNED, before a single round is created — not thrown, because Next
  // strips a thrown server-action message in production and the organizer would
  // read "an error occurred" instead of why.
  /**
   * A ROUND ADDED WITH NO DAY TAKES THE ONE THE APP PROPOSES (R4c): `proposedRoundDays` at its position among the event's
   * playing rounds, written HERE, never at read. With no first day on the event there is no proposal and the round stores
   * "". Calendar days only (a function of the event's own first and last day), so no clock and no zone can move it
   * (`docs/claude/club-clock.md`). A knockout round has no day field, so it is left as it was. The days the person GAVE
   * (`dates`) still drive the Par plan's window and the season's cadence below; a day the app chose is neither.
   */
  const existingPlaying = isPlayingRound(stageType)
    ? (await prisma.stage.findMany({ where: { eventId }, select: { type: true } })).filter((s) => isPlayingRound(s.type)).length
    : 0;
  // Only where the redesigned Rounds screen is shown to this request (`rounds`): with the switch off a round added with no
  // day stays undated, as the old screen and its guide say (launch asks for it, the dashboard lists it).
  const session = await getSession();
  const roundsShown = session ? (await screensShownForAction(session)).has("rounds") : false;
  const storedDays =
    roundsShown && dates.length === 0 && ev && isPlayingRound(stageType)
      ? proposedRoundDays(ev.startOn, ev.endOn, existingPlaying + howMany, leagueOf(ev)).slice(existingPlaying)
      : dates;
  const windowRefusal = await parRoundWindowRefusal(eventId, dates);
  if (windowRefusal) return { error: windowRefusal };

  /**
   * ONE COMPETITION OR A SEASON (B152-c, QA ruling of 30 Nov 2026). A value sent is checked HERE, at the boundary (an
   * unknown one is refused, and "competition" on an event that keeps a league table too). Where none is sent and the
   * event was never asked, the answer is the one the form would have PREFILLED from the cadence (`standingsOverFor`: a run
   * every week or fortnight is a season; a round added singly takes its gap from the round before it), so no multi-round
   * event made after this is left unasked. A round with no dates to judge by leaves the event unasked, which keeps what the
   * board always did. What is stored is what a person was shown or a function worked from the days given, never the kind word.
   */
  const evFull0 = await prisma.event.findUnique({ where: { id: eventId } });
  const sentStandings = typeof opts.standingsOver === "string" ? opts.standingsOver : "";
  if (sentStandings !== "" && !isStandingsOverChoice(sentStandings)) return { error: "Choose one competition or a season." };
  const standingsRefusal = evFull0 ? standingsOverRefusal(sentStandings, evFull0) : "";
  if (standingsRefusal) return { error: standingsRefusal };
  const already = await prisma.stage.findMany({ where: { eventId }, select: { type: true, format: true, scoringBasis: true } });
  const added = Array.from({ length: howMany }, () => ({ type: stageType, format: common.format, scoringBasis }));
  let standingsToStore: "competition" | "season" | "" = "";
  if (standingsOverAsked(already, added)) {
    if (isStandingsOverChoice(sentStandings)) standingsToStore = sentStandings;
    else if (evFull0 && evFull0.standingsOver === "") {
      const prior = await prisma.stage.findFirst({ where: { eventId, playedOn: { not: "" } }, orderBy: { position: "desc" }, select: { playedOn: true } });
      const derived = howMany > 1 && dates.length > 1 ? standingsOverFor(Number(opts.intervalDays) || 0) : standingsOverForGap(prior?.playedOn ?? "", dates[0] ?? "");
      // A league table or a weekly sign-up is a season whatever the dates say; the cadence never writes "competition" there.
      if (derived && !(derived === "competition" && keepsASeason(evFull0))) standingsToStore = derived;
    }
  }

  // Created one at a time rather than with createMany so the first round's id
  // can be returned — the screen scrolls to and opens the round it just made,
  // and losing that would make adding a round feel like nothing happened.
  // A STAND-IN STAYS OUT OF A WEEK ADDED LATER: where the league asks each week, every player carrying the mark
  // of a stand-in made by Replace (`STAND_IN_MARK`) is written OUT on each new round, in the same transaction.
  const evFull = evFull0;
  const asksWeekly = !!evFull && tracksPerRound(settingsOf(evFull).attendanceMode as AttendanceMode);
  const standIns = asksWeekly
    ? [...new Set((await prisma.roundAttendance.findMany({ where: { eventId, decidedBy: { contains: STAND_IN_MARK } }, select: { playerId: true } })).map((r) => r.playerId))]
    : [];
  let firstId: string | undefined;
  const addedIds: string[] = [];
  // The plan's limit is not asked here: a round added never ends a long event, and a knockout may hold its qualifying round
  // before its bracket. Publishing asks it of a knockout that still has none (`publishToPlayersNow`).
  await prisma.$transaction(async (tx) => {
    for (let i = 0; i < howMany; i += 1) {
      const created = await tx.stage.create({
        // Who keeps the card and who checks it, for a new round (`scoringForNewRound`: the event's answer).
        data: { ...common, scoringBasis, position: position + i, playedOn: storedDays[i] ?? "", ...scoringForNewRound({ scoreKeeping: ev?.scoreKeeping ?? null, shape: ev?.shape }) },
      });
      if (i === 0) firstId = created.id;
      addedIds.push(created.id);
      if (standIns.length > 0) {
        await tx.roundAttendance.createMany({
          data: standIns.map((playerId) => ({ eventId, stageId: created.id, playerId, status: "out", decidedBy: `Desk ${STAND_IN_MARK}an earlier week only)` })),
          skipDuplicates: true,
        });
      }
    }
  });
  // The Committee's answer to "one competition or a season", worked out above (B152-c).
  if (standingsToStore) await prisma.event.update({ where: { id: eventId }, data: { standingsOver: standingsToStore } });
  // A medal's field divides by handicap unless somebody has chosen otherwise.
  await followFlightDefault(eventId, flightsBefore);

  /**
   * THE FIRST ROUND SETS HOW THE TOURNAMENT IS DECIDED, when it has no
   * opponents — the rule `createEvent` applies to a template's rounds, here for
   * "start from scratch", which creates none.
   *
   * Walked 2026-09-30 as a new society: create "Autumn Medal" as a single
   * round, add its one stroke play round, and the very next screen read "These
   * rounds cannot be scored as set … Set Scoring to Stroke play on Tournament
   * details" — the column default, Match play, which nobody chose, contradicted
   * by the only round anybody did. The app made the mistake and told the
   * secretary to fix it.
   *
   * Only for a round with no opponents: that one cannot be ranked any other
   * way, so stroke is the only answer and overriding is safe. A head-to-head
   * first round leaves the event alone — match play or a stroke round robin
   * are both real choices, and nothing here can tell which was meant.
   */
  if (!previous && !isHeadToHead(stageType) && ev?.format !== "stroke") {
    await prisma.event.update({ where: { id: eventId }, data: { format: "stroke" } });
  }

  /**
   * A KNOCKOUT AFTER STROKE QUALIFYING TAKES THE TOP N OVERALL (2026-10-16).
   *
   * The event's qualification starts at "top 2 per flight", which is right for
   * a knockout after round-robin groups and is a FINAL after a medal: walked as
   * a new organizer, a stroke round then a bracket drew two players from a field
   * in one flight. A club qualifying on strokes takes the top 8 or 16 overall.
   * Set when the knockout is added after a round with no opponents — the moment
   * the question first means anything — and the organizer can change it there.
   */
  /**
   * ONLY FOR THE FIRST KNOCKOUT, AND ONLY WHERE THE FIELD IS NOT IN FLIGHTS (the
   * golf professional and the tournament director on the review panel): this
   * wrote "overall" every time a knockout followed a medal, overwriting a
   * per-flight choice the organizer had made and merging a flighted
   * championship — Championship, First and Second flights each qualifying their
   * own — into one draw.
   */
  if (isKnockoutRound(stageType) && previous && !isHeadToHead(previous.type)) {
    const [knockoutsBefore, flights] = await Promise.all([
      prisma.stage.count({ where: { eventId, type: { in: [...KNOCKOUT_STAGE_TYPES] }, position: { lt: position } } }),
      // Flights, not team carriers (`flights-are-not-carriers.test.ts`).
      prisma.group.count({ where: { eventId, isCarrier: false } }),
    ]);
    if (knockoutsBefore === 0 && flights <= 1) {
      await prisma.event.update({ where: { id: eventId }, data: { qualifyMode: "overall" } });
    }
  }

  // A new round of a code-using tournament needs a code, or it is a round
  // nobody without an account can enter. No-op when codes are off.
  await ensureRoundCodes(eventId);

  /**
   * SAID AT ONCE, NEVER REFUSED (24o-6, 27 Dec 2026). A round added to a published tournament at a course whose card cannot score its
   * format said nothing until the first score was refused on the tee. Launch's own reader (`roundsMissingCards`), asked of the rounds
   * this press made: a round with no course CHOSEN, or whose matches are at courses of their own, has its own words elsewhere. Before
   * publishing nothing is said here: Rounds & formats says it, and Publish stops on it.
   */
  const bare =
    evFull0 && isLaunched(evFull0.status)
      ? (await roundsMissingCards(eventId)).filter((r) => addedIds.includes(r.stageId) && !r.unchosen && !r.matches)
      : [];
  const said = roundAddedNeedsACard(bare.map((r) => r.label), bare[0]?.course ?? "", scoreReader(session?.role ?? ""));

  await refresh();
  return { id: firstId, ...(said ? { said } : {}) };
}

export async function removeStage(stageId: string, force = false): Promise<{ ok: boolean; needsConfirm?: boolean; cards?: number; stakes?: number; records?: number; drawn?: string; refused?: string; error?: string; lock?: ScopeLock; /** What its going did to a published draw. */ said?: string }> {
  stageId = oneId(stageId) ?? "";
  const gate = await staffEventOrRefusal();
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { eventId } = gate;
  /**
   * THE ROUNDS RULE (J12, PR 7b; `domain/round-change.ts`): a round with no
   * draw goes on one press; one whose pairings or tee sheet are made is asked
   * first ("Round 2's pairings go with it"); one with SCORES is refused, with
   * the way out — clear them on Score entry — since deleting it would delete
   * what was played; and nothing is deleted once the tournament is completed.
   * Not the setup lock: launch invalidates no round that has not been drawn.
   */
  const judged = await roundVerdictFor(eventId, stageId, { kind: "delete" });
  // A round already gone (another tab) deletes nothing and says nothing, as before.
  if (!judged) return { ok: true as const };
  if (!judged.verdict.ok) return { ok: false as const, needsConfirm: false as const, refused: judged.verdict.says };
  const drawn = judged.verdict.warn === "goes-with-it" ? goesWithItWords(judged.round) : undefined;

  /**
   * Deleting a round deletes everything played in it.
   *
   * Matches, cards, and — through the cascade — the round's skins pot with
   * every stake already collected. Behind one bare trash icon, with no prompt
   * and no audit line, while changing that same round's FORMAT sixty lines
   * above refuses when cards exist. The dangerous door was the unguarded one.
   *
   * `SkinsEntry.confirmed` means somebody has handed over cash. CLAUDE.md rule
   * 7 says this app records money rather than moving it, which makes the record
   * the only thing there is — losing it silently is losing the money.
   */
  // `records`: the expenses, funds, contests and side games tied to this round,
  // which the purge also removes, so the warning says so.
  const tied = { eventId, stageId };
  /** The stakes paid and the money records the purge takes with the round: asked before the press, and again under the lock. */
  const moneyHeld = async (db: LockDb) => {
    const [stakes, ...kinds] = await Promise.all([
      db.skinsEntry.count({ where: { pot: { eventId, stageId }, confirmed: true } }),
      db.expense.count({ where: tied }),
      db.tournamentFund.count({ where: tied }),
      db.contest.count({ where: tied }),
      db.sideGame.count({ where: tied }),
    ]);
    return { stakes, records: kinds.reduce((a, b) => a + b, 0) };
  };
  const [cards, { stakes, records }] = await Promise.all([enteredCardCount(eventId, stageId), moneyHeld(prisma)]);
  /**
   * The purge destroys money records, which an Assistant Organizer may not do
   * (the Organizer and the club's Commissioner may), whether or not the
   * confirmation was shown: `force` is a public argument.
   */
  if ((stakes > 0 || records > 0) && (await getSession())?.role === "assistant") {
    return {
      ok: false as const,
      needsConfirm: false as const,
      refused: "Ask the Organizer to delete this round — it holds money records.",
    };
  }
  if (!force && (cards > 0 || stakes > 0 || records > 0 || drawn)) {
    return { ok: false as const, needsConfirm: true as const, cards, stakes, records, ...(drawn ? { drawn } : {}) };
  }

  // The id is this tournament's own round, or nothing is deleted.
  const owned = await prisma.stage.findFirst({ where: { id: stageId, eventId }, select: { id: true, position: true } });
  if (!owned) return { ok: true as const };

  const flightsBefore = await flightDefaultFor(eventId);
  /**
   * A PURGE (Ajay, 2026-11-07): the round and everything tied to it go in one
   * transaction, including the rows with a `stageId` and no foreign key
   * (cards, handicaps, expenses ...), which used to stay behind and be counted
   * by `enteredCardCount(eventId)` (`services/purge.ts`). The audit line names
   * the round and the person, never a player.
   */
  const words = await roundWordsFor(eventId, stageId);
  // A published knockout that loses its last bracket, or a weekly sign-up left with rounds inside one week, is no longer a long
  // event: the plan's limit is asked below.
  const allowance = await allowanceOfEvent(eventId);
  let owed: CutOwed | null = null;
  const gone = await refusedIfBusy(
    () =>
      purgeRound(eventId, stageId, async (tx) => {
        // A cut that followed this round now follows the round before it; if that
        // round is already closed, nothing else would ever make it (G3). Made with
        // the delete, under the same lock (T1).
        owed = await applyCutLeftOwing(tx, eventId, owned.position);
      }, async (tx) => {
        // Asked again under the lock: the tournament completed, or a score or a money record added, while this waited. The
        // figures are the ones the questions above were asked on, so a person never deletes more than they were told of.
        const completed = await refuseIfCompleted(eventId, "rounds", "delete a round", tx);
        if (completed) return completed.error;
        if ((await enteredCardCount(eventId, stageId, tx)) > cards) {
          return "A score was entered on this round a moment ago, so it was not deleted. Clear its scores on Score entry first.";
        }
        const now = await moneyHeld(tx);
        if (now.stakes > stakes || now.records > records) {
          return "A money record was added to this round a moment ago, so it was not deleted. Press Delete again to see what goes with it.";
        }
        return longEventRefusal(tx, allowance, eventId, { rounds: (rounds) => rounds.filter((r) => r.id !== stageId) });
      }),
    EVENT_BUSY_REFUSAL,
  );
  if (typeof gone === "object") return gone;
  if (gone) {
    await logAudit(eventId, "Round deleted", words);
    // A cut left owing and held goes to Recent changes; this round's card is gone from the screen, and Home asks for the cut.
    await recordCutOwed(eventId, owed);
  }
  await followFlightDefault(eventId, flightsBefore);
  // And where its going made that cut, a published draw is asked again: nobody the cut leaves out stays in it (22 Dec 2026). LAST,
  // because the round is gone whatever becomes of the question: a throw here leaves nothing of the delete undone, nor the screens old.
  let said = "";
  try {
    if (gone && (owed as CutOwed | null)?.cut) {
      const after = await prisma.stage.findMany({ where: { eventId, position: { gt: owned.position } }, orderBy: { position: "asc" }, select: { id: true, type: true } });
      const into = after.find((s) => isPlayingRound(s.type));
      if (into) said = await drawAgainAfterACut(eventId, into.id);
    }
  } finally {
    await refresh();
  }
  return said ? { ok: true as const, said } : { ok: true as const };
}

/* ── Match score entry ────────────────────────────────────────────────── */


/**
 * What a match's taps are answered (`saveMatchHoles`): `match` is the match as the club holds it (`heldAs`). `said`: what they did to a
 * knockout's draw, for staff alone (`drawForStaff`).
 */
type MatchHolesAnswer =
  | ({ ok: true; holes?: HoleResult[]; match?: HeldMatch; said?: string } & OrderAnswer)
  | ({ ok: false; error: string; holes?: HoleResult[]; replaced?: HoleResult[]; match?: HeldMatch; wait?: RefusalMarks["wait"]; /** Nothing was written: the desk is asked first (`domain/confirmation-seen.ts`). */ confirmed?: ConfirmedUnseen } & OrderAnswer)
  | DrawnAgainRefusal;

export async function saveMatchHoles(
  matchId: string,
  holes: HoleResult[],
  startedFrom?: HoleResult[][],
  /** A phone's tap card (`keepMyMatchHoles`): what it READ, so only the holes it changed are written (`writeTappedHoles`). */
  read?: HoleResult[],
  /** The two sides the page drew, in slot order (`sidesOf`). Whatever was posted: `forThisDraw` reads it. */
  seen?: unknown,
  /** Whose concession this page drew (`concessionMark`), where somebody pressed: only staff who were shown one may win the card over it. */
  concession?: unknown,
  /** Which page sends it, and which press on each hole is its last: `{ p, seen, n }` (`domain/save-order.ts`). Whatever was posted: `pageOf` reads it. */
  from?: unknown,
  /** The confirmation the desk's page has shown, or "none" (`domain/confirmation-seen.ts`). Whatever was posted. Only Score entry says: LAST, as `from` is of the rest. */
  confirmation?: unknown,
): Promise<MatchHolesAnswer> {
  ({ concession, from } = pressArgumentsInPlace(concession, from));
  // The round was deleted before these holes arrived: final, in the pad's words (`roundSweptUnder`).
  if (await roundSweptUnder("match", matchId)) return { ok: false, error: ROUND_DELETED_LINE };
  const { eventId, session, settings } = await requireScoreEntry();
  matchId = String(matchId);
  // Entered for the two in the match now, or for a pair it had before (`forThisDraw`): asked before whose match it is.
  const press = { eventId, session, matchId, seen, sent: { kind: "holes", sent: holes, read }, from: read !== undefined ? "phone" : "desk" } as const;
  const drawn = await forThisDraw(press);
  if (!drawn.ok) return drawn;
  await assertOwnMatch(session, eventId, matchId);
  const scoresClosed = await refuseScoreWriteIfCompleted(eventId);
  if (scoresClosed) return { ok: false, error: scoresClosed };
  // A card of THIS round's length, as the round-code screen's path cleans it
  // (`actions/play.ts`). This stored the list as it came and called it complete
  // by `resolveMatch(list).complete`: an empty list was a finished match, and
  // ["A"] an eighteen-hole match won 1 up
  // (`a-match-result-is-a-card-of-its-length.audit.test.ts`).
  const columns = { ...ROW_HELD, scoredAt: true, writeNo: true, sends: true, stageId: true, playerAId: true, playerBId: true, teamAId: true, teamBId: true, drawnFrom: true, confirmedBy: true, stage: { select: { holes: true, nine: true } } } as const;
  const owner = await prisma.match.findFirst({ where: { id: matchId, eventId }, select: columns });
  if (!owner) throw await notInOpenEvent(eventId, "match");
  // Drawn again since it was asked: this card is not one of the new pair's, so it is not judged among theirs.
  if (!stillThisDraw(owner, drawn.seen)) {
    const again = await forThisDraw(press);
    return again.ok ? { ok: false, error: MATCH_CHANGED_ELSEWHERE } : again;
  }
  const noCourse = await courseNotChosenRefusal(owner.stageId, matchId, scoreReader(session.role), "holes");
  if (noCourse) return { ok: false, error: noCourse };
  // Not on a round kept on stroke cards: the next card would rebuild over it.
  const keptOnCards = await keptByRefusal(owner.stageId, "holes");
  if (keptOnCards) throw new ScoreRefused(keptOnCards);
  const roundHoles = holesPlayed(owner.stage?.holes);
  let clean = cleanHoleResults(holes, roundHoles);
  if (!clean) throw new ScoreRefused("Each hole is won by one side or halved. Check the card and save again.");
  const stood = await resultsUnderAwards(eventId, owner.stageId);
  if (read !== undefined) {
    const wrote = await writeTappedHoles({
      eventId,
      matchId,
      holes: roundHoles,
      firstHole: firstHoleForRound(owner.stage),
      read,
      sent: clean,
      seen: drawn.seen,
      mayBePartial: mayReportPartialCard(settings, session.role),
      enteredBy: { name: session.name, playerId: await authorPlayerId(eventId, session) },
      terms: await concessionTerms(matchId),
      by: pressedBy(session),
      order: { from, writer: writerOf(session) },
    });
    let draw: string | null = null;
    if (wrote.ok) {
      await takeBackAwardsIfChanged(eventId, owner.stageId, stood, SCORE_CORRECTED);
      await drawAgainIfClosed(eventId, owner.stageId).then((words) => (draw = words));
      await refresh(eventId);
    }
    if (!wrote.ok && wrote.gone) throw await notInOpenEvent(eventId, "match");
    if (!wrote.ok && wrote.redrawn) {
      const again = await forThisDraw(press);
      if (!again.ok) return again;
    }
    return wrote.ok ? { ...wrote, ...drawForStaff(session, draw) } : wrote;
  }
  /**
   * A SAVE BASED ON AN OLDER CARD DOES NOT UNDO A NEWER ONE (2026-11-09).
   *
   * Round G571-4, WebKit as an iPhone: Score entry saved hole 1, the page was
   * reloaded, the committee corrected the match to 5&4 and pressed "Confirm
   * result" — and then the hole-1 save arrived AGAIN, byte for byte, posted
   * under the reloaded page's address. Being a whole card it wrote the match
   * back to one hole played and "pending": the sign-off and the correction
   * gone, and nobody told.
   *
   * So the console says which cards it may have STARTED FROM — the last one
   * the server acknowledged, every one sent since whose outcome it does not
   * know (no signal, or a reply lost), and the card just before this tap —
   * and the stroke card's conflict rule decides (`overwritesUnseenFromAll`,
   * content revisions at the round's length). A scorer whose tap failed
   * taps on and the next save carries the whole card; a run of taps at a
   * scorer's pace all land; a replay, or a screen that loaded before
   * somebody else's change, names no card the server holds and is refused
   * in words. Absent `startedFrom` (a test, a page loaded before this shipped;
   * the tap card `MatchKeeper` says its `read`, above) is the old write —
   * except over a signed-off result (below).
   */
  let storedRaw: unknown = [];
  try {
    storedRaw = JSON.parse(owner.holes);
  } catch {
    storedRaw = [];
  }
  const stored = cardRevision(cleanHoleResults(storedRaw, roundHoles) ?? []);
  const sent = cardRevision(clean);
  // The desk's save in its order (`domain/save-order.ts`), where it says one and which cards it started from.
  const page = startedFrom === undefined ? null : pageOf({ from, writer: writerOf(session) }, roundHoles, matchId);
  const was = storedHoles(owner.holes, roundHoles);
  const kept = readSends(owner.sends, roundHoles);
  const { writeNo } = owner;
  let took: number[] = [];
  let named: { notIn?: number[]; own?: number[] } = {};
  if (startedFrom !== undefined) {
    // Validated at the boundary: one to MAX_STARTING_CARDS cards, each of the round's length.
    const cards = cleanStartingCards(startedFrom, roundHoles, MAX_STARTING_CARDS);
    if (page && cards) {
      const firstHole = firstHoleForRound(owner.stage);
      const readThis = cards.some((card) => cardRevision(card) === stored);
      // Beside the match's stroke cards (the late tap): this page's later press on one of them makes this save the older one.
      const judged = tapsInOrder({ page, writeNo: owner.writeNo, sends: kept, read: readThis ? was : null, sent: clean, stored: was, result: readResultOnly(owner) !== null, firstHole, cards: await pressesOnTheCards({ id: matchId, eventId }, roundHoles) });
      if (!judged.ok) return { ok: false, error: MATCH_CHANGED_ELSEWHERE, ...ordered(judged), match: heldAs(owner) };
      named = { ...namedNotIn(matchId, judged.notIn, firstHole), ...namedOwn(judged.own, firstHole) };
      took = judged.took;
      if (judged.wrote.length === 0) {
        const pressed = sendsColumn(sendsAfter({ sends: kept, no: owner.writeNo, before: was, after: was, page, took, whole: false }));
        if (took.length > 0 && !(await keepThePress({ ...owner, id: matchId, eventId }, drawn.seen, pressed))) {
          const again = await forThisDraw(press);
          return again.ok ? { ok: false, error: MATCH_CHANGED_ELSEWHERE, match: await heldMatch(matchId) } : again;
        }
        // Nothing to write, and the page may still hold an older card and what was said beside it (its save landed, the answer did not).
        await refresh(eventId);
        return { ok: true, writeNo, match: heldAs(owner), ...named };
      }
      clean = judged.card;
    }
    // A card with no hole on it, over a Final result, takes nothing off it: there is nothing to refuse, whoever entered the result.
    if (cards && rulingOnTappedHoles(owner, JSON.stringify(clean), cards, roundHoles).then === "leave") return { ok: true, writeNo, ...(await savedAgain(session, eventId, owner.stageId)), match: heldAs(owner) };
    if (!cards || (!page && overwritesUnseenFromAll(cards.map(cardRevision), stored, sent))) {
      return { ok: false, error: MATCH_CHANGED_ELSEWHERE, writeNo, match: heldAs(owner) };
    }
    // The card arriving IS the card stored: nothing to write, and nothing to
    // send back through approval — a replay must not undo a sign-off either.
    if (!page && sent === stored) {
      await refresh(eventId);
      return { ok: true, writeNo, ...(await savedAgain(session, eventId, owner.stageId)), match: heldAs(owner) };
    }
  } else {
    /**
     * A SAVE THAT DOES NOT SAY WHAT IT STARTED FROM DOES NOT UNDO A SIGN-OFF
     * (2026-11-09). The tap card (`MatchKeeper`, through `keepMyMatchHoles`)
     * sent the card alone until 12 Dec 2026, and a page from before still does — and it was THAT card's save, left on the phone
     * because the page was left before its answer came back, that the reloaded
     * page sent again after the committee confirmed a corrected 5&4
     * (`match-kept-by.spec.ts`, `stale-match-save.spec.ts`; the console's own
     * tap card above was never the sender). Nothing says what such a sender
     * saw, so it may not change a signed-off result; the same card twice is
     * taken without a write (`unanchoredMatchSave`). Thrown, because the tap
     * card's door turns a throw into its refusal in words.
     *
     * NOR A FINAL RESULT (19 Dec 2026): it is a winner and a margin, so holes sent by a page that does not say it had seen
     * one are another card, refused as `writeTappedHoles` refuses them.
     */
    const verdict = unanchoredMatchSave(owner.scoreStatus, stored, sent);
    if (verdict === "refuse") throw new ScoreRefused(SIGNED_OFF_MATCH_REFUSAL);
    if (verdict === "same" || (sent === stored && readResultOnly(owner))) return { ok: true, ...(await savedAgain(session, eventId, owner.stageId)) };
    if (readResultOnly(owner)) throw new ScoreRefused(FINAL_RESULT_ELSEWHERE);
    if (blanksOverAReplacedResult(owner, clean)) throw new ScoreRefused(MATCH_CHANGED_ELSEWHERE);
  }
  // Over a result, what this tap does to it: kept under the holes, put back by a card with none on it, or nothing to do
  // (`domain/entry-under.ts`; answered above where the save says what it started from). A page that does not say what it started from has been refused over one above.
  const ruling = rulingOnTappedHoles(owner, JSON.stringify(clean), startedFrom, roundHoles);
  if (ruling.then === "leave") return { ok: true, writeNo, ...(await savedAgain(session, eventId, owner.stageId)), match: heldAs(owner) };
  // CONFIRMED, AND THIS DESK HAD NOT SEEN IT (27 Dec 2026): nothing is written, the confirmation stays on, and the desk is asked
  // (`domain/confirmation-seen.ts`). One line for each hole these taps would change; over a Final result no hole was played.
  const staff = deskIsAsked(session.role);
  const tapsOver = clean;
  const askedOf = (row: NonNullable<typeof owner>) =>
    staff
      ? confirmedUnseen({ ...row, id: matchId, eventId }, confirmation, ({ names }) => (readResultOnly(row) ? [] : holesChangedLines(was, tapsOver, firstHoleForRound(row.stage), names)))
      : null;
  const asked = await askedOf(owner);
  if (asked) return { ok: false, ...asked, writeNo, match: heldAs(owner) };
  const startOf = await matchStartsFor(eventId);
  const { startHole } = startOf(owner, clean);
  const leaves = ruling.then === "back" ? storedHoles(ruling.entry.holes, roundHoles) : clean;
  // What is kept beside the match once this write is in: the holes it changes are stamped, over the presses as that row had them.
  const sendsOver = (row: { writeNo: number; sends: string }): string =>
    sendsColumn(sendsAfter({ sends: readSends(row.sends, roundHoles), no: row.writeNo + 1, before: was, after: leaves, page, took, whole: false }));
  // Where the organizer wants finished cards only, a player can't dribble
  // holes onto the leaderboard as they play. Staff are never restricted this
  // way — they enter scores as groups come in.
  if (ruling.then !== "back" && !matchIsOver(clean, startHole) && !mayReportPartialCard(settings, session.role)) {
    throw new ScoreRefused("Enter the full round, then submit it.");
  }
  // Any score edit resets confirmation to pending — including an organizer's,
  // so a correction always goes back through approval.
  const author = await authorPlayerId(eventId, session);
  // A concession stands until the committee WINS the card on a screen that
  // drew it, so an organizer who conceded it to the wrong name and then enters
  // the true card has the card decide, and one hole put right undoes nothing.
  // No player's card moves it. It is kept beneath a won card, and
  // stands again when the card is no longer won (`domain/concession-kept.ts`).
  // To take one back there is Undo concession, the organizer's and on the record.
  const result =
    ruling.then === "back"
      ? putBack(ruling.entry, new Date(), startOf({ ...owner, holes: ruling.entry.holes }).startHole)
      : { holes: JSON.stringify(clean), ...overTheConcession(await concessionTerms(matchId), { row: owner, holes: clean, startHole, entryUnder: ruling.under, by: pressedBy(session), drew: concession }) };
  /** Over the row as it was read. Asked again, by a save that says no order, where a press came in and nothing else moved (`onlyAPressCame`). */
  const writeOver = (row: { writeNo: number; sends: string }) => prisma.match.updateMany({
    // Over the row it compared, or over nothing: a hole, a result, a sign-off or a concession landing between that read
    // and this write is not overwritten (`match-started-from.ts`), whether or not the save said what it started from.
    // And only on the pair it was entered for (`asDrawn`): an entry kept from before a redraw is put back on nobody.
    // Nor over a press taken since: what is kept of it would be lost, and an older one still on its way would land.
    where: { id: matchId, eventId, ...asDrawn(drawn.seen, owner), ...asRead(owner), sends: row.sends },
    data: ruling.then === "back" ? { ...STAMPED, sends: sendsOver(row), ...result } : {
      ...STAMPED,
      sends: sendsOver(row),
      ...result,
      scoreStatus: "pending",
      confirmedById: null,
      // And the name of whoever had confirmed it, as every other door that puts a match back to pending writes it: a match that
      // waits again was confirmed by nobody. The record line below is made from the row as it was read, so it still names them.
      confirmedBy: "",
      // Who wrote it, and a clean slate of signatures — as `applyMatchResult`
      // and the round-code saves record them (2026-11-04): the end-of-round
      // check refuses the author, and a signature of an older scoreline is
      // not a signature of this one.
      enteredBy: session.name,
      enteredById: author,
      attestedBy: "[]",
    },
  });
  let row = owner;
  let written = await writeOver(row);
  for (let tried = 1; written.count === 0 && !page && tried < JUDGED_AT_MOST; tried += 1) {
    const now = await prisma.match.findFirst({ where: { id: matchId, eventId }, select: columns });
    if (!onlyAPressCame(row, now)) break;
    row = now;
    written = await writeOver(row);
  }
  if (written.count === 0) {
    const again = await forThisDraw(press);
    if (!again.ok) return again;
  }
  if (written.count === 0 && startedFrom !== undefined) {
    // Confirmed between the read and the write, and nothing else moved: that desk had not seen it either, so it is asked the same.
    const now = await prisma.match.findFirst({ where: { id: matchId, eventId }, select: columns });
    if (now && owner.scoreStatus !== "confirmed" && now.holes === owner.holes && now.resultOnly === owner.resultOnly && now.forfeitedBy === owner.forfeitedBy) {
      const since = await askedOf(now);
      if (since) return { ok: false, ...since, writeNo: now.writeNo, match: heldAs(now) };
    }
    return { ok: false, error: MATCH_CHANGED_ELSEWHERE, match: await heldMatch(matchId) };
  }
  if (written.count === 0) {
    const now = await prisma.match.findFirst({ where: { id: matchId, eventId }, select: { scoreStatus: true } });
    if (!now) throw await notInOpenEvent(eventId, "match");
    if (now.scoreStatus !== "confirmed") throw new ScoreRefused(MATCH_CHANGED_ELSEWHERE);
    throw new ScoreRefused(SIGNED_OFF_MATCH_REFUSAL);
  }
  await recordConcession(eventId, { ...owner, id: matchId }, result, session.name);
  // A confirmation this write took off is on the record, whichever desk did it and whether or not it was asked (27 Dec 2026).
  if (staff && ruling.then !== "back") {
    await recordConfirmationOff({ ...owner, id: matchId, eventId }, readResultOnly(owner) ? "the result" : holesInWords(was, clean, firstHoleForRound(owner.stage)), session.name);
  }
  await takeBackAwardsIfChanged(eventId, owner.stageId, stood, SCORE_CORRECTED);
  const draw = await drawAgainIfClosed(eventId, owner.stageId);
  if (clean.some((h) => h !== null)) await markScoreDay(eventId, owner.stageId);
  await refresh(eventId);
  return { ok: true, writeNo: row.writeNo + 1, ...drawForStaff(session, draw), ...(startedFrom === undefined ? {} : { match: await heldMatch(matchId), ...named }) };
}

/**
 * What a match's stroke card is answered: `match` and `said` as above; `theirs` the newer card, only where a card changed; `mayHold` where the card is in and a result stands over it.
 * `card`: the side's card as it stands now, to a save that said its order: a hole of it may not be written, and another may be somebody else's.
 */
type StrokesSaveAnswer = ({ ok: true; match?: HeldMatch; said?: string; card?: (number | null)[] } & OrderAnswer) | ({ ok: false; error: string; mayHold?: true; theirs?: (number | null)[]; match?: HeldMatch; wait?: RefusalMarks["wait"] } & OrderAnswer);

/** A stored JSON list, or an empty one where it cannot be read. */
function parsedList(json: string): unknown[] {
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Existing hole count for a match, from its stored holes array (18 or 9 depending on the round). */
function matchHoleCount(holesJson: string): number {
  try {
    const parsed = JSON.parse(holesJson) as unknown[];
    return Array.isArray(parsed) && parsed.length > 0 ? parsed.length : 18;
  } catch {
    return 18;
  }
}

export async function applyMatchResult(
  matchId: string,
  winner: "A" | "B" | "H",
  margin: string,
  /**
   * Who won each nine, where a Nassau reads the match (QS2): "A", "B", "H",
   * or left out to wait. Never required; refused only when the three results
   * cannot all be true (`finalResultWrite`).
   */
  nines?: { front?: unknown; back?: unknown } | null,
  /** The match as the screen had it, or any card its own saves may have made of it. Where the club holds another, the person is asked first (`resultOver`). */
  startedFrom?: HoleResult[][],
  /** The two sides the page drew, as `saveMatchHoles` is told. */
  seen?: unknown,
  /** Whose concession the page drew when this was pressed (`concessionMark`), or the one "Replace that?" named and was answered yes about. */
  concession?: unknown,
  /** True where a screen (`MatchKeeper`) sent the result back by itself: never written over a cleared match (`resultOver`). Anything else is a press. */
  unpressed?: unknown,
  /**
   * Which page sends it, and which press on each hole is its last: `{ p, seen, n }` (`domain/save-order.ts`). Whatever was posted:
   * `pageOf` reads it. LAST: arguments arrive by position, so in either place above a page's concession would be read as an order.
   */
  from?: unknown,
  /** The confirmation the desk's page has shown, or "none" (`domain/confirmation-seen.ts`). Whatever was posted. Only Score entry says, after `from`. */
  confirmation?: unknown,
): Promise<ResultSaved & { match?: HeldMatch; /** Nothing was written: the desk is asked first. */ confirmed?: ConfirmedUnseen }> {
  const { eventId, session } = await requireScoreEntry();
  matchId = String(matchId);
  // A page open across a release says `unpressed` one place earlier: read into its own place before anything is made of either.
  ({ concession, unpressed } = resultArgumentsInPlace(concession, unpressed));
  const press = { eventId, session, matchId, seen, sent: { kind: "result", winner, margin }, from: "desk" } as const;
  const drawn = await forThisDraw(press);
  if (!drawn.ok) return drawn;
  await assertOwnMatch(session, eventId, matchId);
  const scoresClosed = await refuseScoreWriteIfCompleted(eventId);
  if (scoresClosed) throw new ScoreRefused(scoresClosed);
  const match = await prisma.match.findFirst({ where: { id: matchId, eventId }, omit: { sends: false } });
  // Said, as `saveMatchHoles` says it: a bare return was read as "ok", and the screen showed Saved over a result nobody stored.
  if (!match) throw await notInOpenEvent(eventId, "match");
  const noCourse = await courseNotChosenRefusal(match.stageId, matchId, scoreReader(session.role), "holes");
  if (noCourse) return { ok: false, error: noCourse };
  // A player on a round kept on stroke cards enters strokes, not a result.
  // Staff may still record one — a walkover, a committee's decision.
  if (session.role !== "admin" && session.role !== "assistant") {
    const keptOnCards = await keptByRefusal(match.stageId, "holes");
    if (keptOnCards) throw new ScoreRefused(keptOnCards);
  }
  // A "use server" export is called with whatever the caller likes: a winner
  // that is none of the three was read as B.
  if (winner !== "A" && winner !== "B" && winner !== "H") throw new ScoreRefused("Pick a winner, or halved.");
  // A winner needs a margin, and one a match can finish on — the one rule every
  // door asks (`marginRefusal`). "2&3" typed as-is reconstructs a card the
  // standings read as still in progress, forever; a blank one was stored as a
  // halved match.
  const total = matchHoleCount(match.holes);
  margin = String(margin ?? "");
  const refusal = marginRefusal(winner, margin, total);
  if (refusal) throw new ScoreRefused(refusal);
  // The card every margin reader reads, and the mark that it is a result and
  // not a card, with any nines given (QS2) — the one writer, `finalResultWrite`.
  const written = await finalResultWrite({ match, winner, margin, total, nines });
  if (!written.ok) throw new ScoreRefused(written.error);
  const page = pageOf({ from, writer: writerOf(session) }, total, matchId);
  const player = session.role === "player";
  const phoneOf = player ? session.name : null;
  // Whose concession it may take off, asked of the row as it is read, on every pass, and again of the row as it is where the write changes nothing.
  const undone = await clearsConcession(matchId);
  const clears = undone.forfeitedBy !== undefined;
  const asks = { by: pressedBy(session), drew: concession, cup: !clears };
  const pressed = unpressed !== true;
  // The desk says which confirmation its page has shown (27 Dec 2026): over one it has not, it is asked, and nothing is written.
  const asksFirst = deskIsAsked(session.role) && confirmation !== undefined;
  // The match as it is judged: read again, and judged again, where a save that says its order finds that it has moved (`JUDGED_AT_MOST`).
  let row = match;
  for (let judged = 1; ; judged += 1) {
    // Drawn again since it was asked: this press is not one of the new pair's, so it is not judged among theirs.
    if (!stillThisDraw(row, drawn.seen)) {
      const again = await forThisDraw(press);
      return again.ok ? { ok: false, error: MATCH_CHANGED_ELSEWHERE } : again;
    }
    const standing = concessionStands({ row, ...asks, beneath: await concessionBeneath(matchId, row) });
    const over = resultOver({ row, total, writing: written, startedFrom, undoesConcession: standing === "may-go", pressed });
    // In its order (`domain/save-order.ts`): an older press than one that is in writes nothing, and one the match has moved on since is asked about.
    const inOrder = pressInOrder({ page, match: row, no: row.writeNo + 1, stored: storedHoles(row.holes, total), after: written.holes, cards: page ? await pressesOnTheCards({ id: matchId, eventId }, total) : [] });
    const { writeNo } = row;
    if (inOrder.is === "older") return { ok: true, writeNo, match: heldAs(row), ...stoodInstead(row, total, inOrder.notIn, written), ...ninesOnIt(nines, row), ...namedNotIn(matchId, inOrder.notIn, await firstHoleOf(row.stageId)) };
    if (over === "already" && (inOrder.pressed === row.sends || (await keepThePress(row, drawn.seen, inOrder.pressed)))) {
      await enteredAgain(row);
      const asked = await savedAgain(session, eventId, row.stageId);
      return { ok: true, writeNo, ...ninesOnIt(nines, written), ...asked, ...(startedFrom === undefined ? {} : { match: await heldMatch(matchId) }) };
    }
    if (over !== "already") {
      if (standing === "stands" || standing === "beneath" || standing === "gone") return { ...(await overConcession({ standing, row, writing: written, phoneOf })), writeNo };
      if (over !== "write") return { ...refusedOver(over), writeNo, match: heldAs(row) };
      if (inOrder.is === "since") return { ...changedSince(row, total), writeNo, match: heldAs(row) };
      // CONFIRMED, AND THIS DESK HAD NOT SEEN IT: asked of the row as it is judged, so one confirmed while this waited is asked about too.
      const confirmedAs = { ...row, eventId };
      const enteredHoles = JSON.stringify(written.holes);
      const asked = asksFirst
        ? await confirmedUnseen(confirmedAs, confirmation, (it) => [resultChangedLine(it.standing, resultInWords(enteredHoles, it.startHole, it.names))])
        : null;
      if (asked) return { ok: false, ...asked, writeNo, match: heldAs(row) };
      const goesIn = asTheClubHadIt(row, written, pressed);
      /**
       * A PLAYER'S RESULT IS WRITTEN ONLY OVER ONE NOT SIGNED OFF (Security SHOULD 2
       * on #1659, 9 Dec 2026), as `saveMatchHoles` writes. `assertOwnMatch` read the
       * row as not signed off; a sign-off landing between that read and this write
       * was overwritten and reset to pending. Now the write loses to it: nothing
       * changes, and the refusal is said in words (`keepMyMatchResult` returns it
       * beside the press). Staff may still record over a signed-off result — a
       * committee's decision — as before.
       *
       * AND ONLY OVER THE CONCESSION IT READ (24 Dec 2026), at the desk too: a concession leaves the holes as they were, so one
       * recorded in between was wiped with nobody told. And only staff whose page drew that one take it off (`concessionStands`).
       * Not in a cup, where no result does.
       */
      const stood = await resultsUnderAwards(eventId, row.stageId);
      const savedResult = await prisma.match.updateMany({
        // Only over the presses it was judged by, so a later one of its page's is never written over; and one that says no order keeps every press there.
        // A desk that says what it has seen never writes over a confirmation that landed since the row was judged: it is asked about on the next pass.
        where: { id: matchId, eventId, ...asDrawn(drawn.seen, row), ...(player ? { scoreStatus: { not: "confirmed" } } : {}), ...(asksFirst && row.scoreStatus !== "confirmed" ? { scoreStatus: { not: "confirmed" } } : {}), ...(clears ? { forfeitedBy: row.forfeitedBy, absentSide: row.absentSide } : {}), ...(startedFrom !== undefined ? { holes: row.holes } : {}), sends: row.sends },
        data: { ...STAMPED, sends: inOrder.written, holes: JSON.stringify(written.holes), resultOnly: goesIn.resultOnly, under: "", ...undone, scoreStatus: "pending", scoredAt: new Date(), confirmedById: null, confirmedBy: "", enteredBy: session.name, enteredById: await authorPlayerId(eventId, session), attestedBy: "[]" },
      });
      if (savedResult.count > 0) {
        if (standing === "may-go") await concessionReplaced(row, written, session.name);
        // A confirmation this result took off is on the record, whichever desk entered it (27 Dec 2026).
        if (!player) await recordConfirmationOff(confirmedAs, "the result", session.name);
        await markScoreDay(eventId, row.stageId);
        await takeBackAwardsIfChanged(eventId, row.stageId, stood, SCORE_CORRECTED);
        const draw = await drawAgainIfClosed(eventId, row.stageId);
        await refresh(eventId);
        return { ok: true, writeNo: writeNo + 1, ...ninesOnIt(nines, goesIn), ...drawForStaff(session, draw), ...(startedFrom === undefined ? {} : { match: await heldMatch(matchId) }) };
      }
    }
    const again = await forThisDraw(press);
    if (!again.ok) return again;
    const now = await prisma.match.findFirst({ where: { id: matchId, eventId }, omit: { sends: false } });
    // Signed off meanwhile, or gone: said below. A save that says no order goes again only over a press, where nothing else moved.
    if (now && !(player && now.scoreStatus === "confirmed") && (page || onlyAPressCame(row, now))) {
      if (judged >= JUDGED_AT_MOST) return { ok: false, error: MATCH_CHANGED_ELSEWHERE, writeNo: now.writeNo, match: heldAs(now) };
      row = now;
      continue;
    }
    const meanwhile = await landedMeanwhile({ match: row, total, writing: written, startedFrom, pressed, ...asks, phoneOf });
    if (meanwhile?.gone) throw await notInOpenEvent(eventId, "match");
    if (meanwhile) return meanwhile;
    throw new ScoreRefused(SIGNED_OFF_MATCH_REFUSAL);
  }
}

/**
 * This event holds no such match, answered to whoever pressed. A player's card may be for one since taken off the club's list
 * (`noSuchMatchAnswer`); staff are told only that it is not there, for they hold no card of it.
 */
async function noMatchHere(at: { session: { role: string }; eventId: string; madeIn: unknown }): Promise<DrawnAgainRefusal> {
  const plain = (await notInOpenEvent(at.eventId, "match")).message;
  if (at.session.role !== "player") return { ok: false, error: plain };
  return noSuchMatchAnswer({ madeIn: at.madeIn, here: { eventId: at.eventId }, plain, now: new Date() });
}

/**
 * A SIGNED-IN PLAYER KEEPING THEIR OWN MATCH, from the player app (2026-10-18).
 *
 * The card is `MatchKeeper`, the one the round-code page draws, and it expects
 * a save that RETURNS its refusal in words. `saveMatchHoles` and
 * `applyMatchResult` throw instead, and a thrown message does not survive to
 * the browser in a production build, so a player would read "Couldn't save."
 * over a refusal that had a reason. These two say it — after asking the same
 * two questions themselves: the tournament lets players score, and the match
 * is the caller's own, on either side of it, in an announced lineup.
 */
export async function keepMyMatchHoles(
  matchId: string,
  holes: HoleResult[],
  /** The holes this phone last heard the club hold: only what it changed against them is written (C2, 12 Dec 2026). */
  read?: HoleResult[],
  /** The two sides this card was entered for, in slot order. This and the next two are always the last arguments, so an older page goes on working. */
  seen?: unknown,
  /** Where the card was made, as its copy on the phone says (`madeInOf`): read by `noSuchMatchAnswer` alone. */
  madeIn?: unknown,
  /** Which page sends it, and which press on each hole is its last: `{ p, seen, n }` (`domain/save-order.ts`). Whatever was posted: `pageOf` reads it. */
  from?: unknown,
): Promise<{ ok: boolean; error?: string; holes?: HoleResult[]; replaced?: HoleResult[] } & OrderAnswer & RefusalMarks> {
  const { eventId, session } = await requireScoreEntry();
  try {
    // First, so somebody the match no longer holds is told why, and the club has what they entered (`forThisDraw`).
    const drawn = await forThisDraw({ eventId, session, matchId: String(matchId), seen, sent: { kind: "holes", sent: holes, read }, from: "phone" });
    if (!drawn.ok) return drawn;
    // Inside the try: a closed round or a signed-off result is answered in words (B128).
    await assertOwnMatch(session, eventId, String(matchId));
    const saved = await saveMatchHoles(String(matchId), holes, undefined, read, seen, undefined, from);
    // Refused in words (the tournament completed, or two phones on one hole), or written with the match as it now stands.
    if (!saved.ok || saved.holes) return saved;
    // READ BACK, for the honest card: the phone's "Sent" is what the row now holds.
    const row = await prisma.match.findFirst({ where: { id: String(matchId), eventId }, select: { holes: true, writeNo: true } });
    let stored: unknown = [];
    try {
      stored = JSON.parse(row?.holes ?? "[]");
    } catch {
      stored = [];
    }
    return {
      ok: true,
      holes: (Array.isArray(stored) ? stored : []).map((h) => (h === "A" || h === "B" || h === "H" ? h : null)),
      ...(row ? { writeNo: row.writeNo } : {}),
    };
  } catch (err) {
    unstable_rethrow(err);
    // The club could not be told, so the phone is not answered: it keeps its card and sends it again.
    if (err instanceof ClubNotTold) throw err;
    if (err instanceof NoSuchMatch) return noMatchHere({ session, eventId, madeIn });
    return notTaken(err, "Couldn't save.");
  }
}

export async function keepMyMatchResult(
  matchId: string,
  winner: "A" | "B" | "H",
  margin: string,
  nines?: { front?: unknown; back?: unknown } | null,
  startedFrom?: HoleResult[][],
  /** The two sides the page drew, and where the press was made, as `keepMyMatchHoles` is told. */
  seen?: unknown,
  madeIn?: unknown,
  /** Whose concession it drew when it was pressed (`concessionMark`). "" from a copy the phone sends by itself. */
  concession?: unknown,
  /** As `applyMatchResult` is told. */
  unpressed?: unknown,
  /** Which page sends it, and which press on each hole is its last: `{ p, seen, n }` (`domain/save-order.ts`). Whatever was posted: `pageOf` reads it. LAST, as at `applyMatchResult`. */
  from?: unknown,
): Promise<ResultSaved> {
  const { eventId, session } = await requireScoreEntry();
  try {
    const drawn = await forThisDraw({ eventId, session, matchId: String(matchId), seen, sent: { kind: "result", winner, margin }, from: "phone" });
    if (!drawn.ok) return drawn;
    await assertOwnMatch(session, eventId, String(matchId));
    const saved = await applyMatchResult(String(matchId), winner, String(margin ?? ""), nines, startedFrom, seen, concession, unpressed, from);
    // An organizer keeping a match on a phone: its card words the question from the holes, which do not say who conceded. So it
    // is not asked. The answer's own words say it, and the page drawn again draws the concession, so its press replaces it.
    // `forGood`: this press was the club's own, so there is nobody left to tell, and the phone's queue must not send it again.
    return saved.changed?.conceded ? { ...saved, changed: undefined, forGood: true } : saved;
  } catch (err) {
    unstable_rethrow(err);
    // The club could not be told, so the phone is not answered: it keeps its card and sends it again.
    if (err instanceof ClubNotTold) throw err;
    if (err instanceof NoSuchMatch) return noMatchHere({ session, eventId, madeIn });
    return { ok: false, error: err instanceof Error ? err.message : "Couldn't save." };
  }
}

/**
 * A SIGNED-IN PLAYER'S OWN STROKE CARD for a match on a round kept on cards
 * (`matchKeptBy`, 2026-10-19) — the `MatchStrokeKeeper` card on `/me/match`.
 *
 * The ball is the caller's, worked out here and never taken from the caller:
 * their slot in a singles match, their own card in a four-ball, or their side's
 * one card where the side plays one ball. Then the console's own savers
 * (`saveMatchScorecard`, `saveTeamScorecard`), which refuse a round kept by
 * tapping and store the match through `services/match-from-cards.ts`. Answered
 * in words, like the two above.
 */
export async function keepMyMatchCard(
  matchId: string,
  /** "P" where the ball was picked up, on a side's card only: a singles card holding one is refused as no scorecard. */
  strokes: CardCell[],
  /** The card this phone READ, as the round code's twin names it: an older phone writes over nothing saved since. */
  read?: CardCell[],
  /** The two sides this card was entered for, and where it was made, as `keepMyMatchHoles` is told. */
  seen?: unknown,
  madeIn?: unknown,
  /** Which page sends it, and which press on each hole is its last: `{ p, seen, n }` (`domain/save-order.ts`). Whatever was posted: `pageOf` reads it. */
  from?: unknown,
): Promise<{ ok: boolean; error?: string; card?: (number | null)[]; cells?: CardCell[]; theirs?: CardCell[] } & OrderAnswer & RefusalMarks> {
  const { eventId, session } = await requireScoreEntry();
  let pair: Sides | null;
  try {
    const drawn = await forThisDraw({ eventId, session, matchId: String(matchId), seen, sent: { kind: "strokes", sent: strokes, read, ball: null }, from: "phone" });
    if (!drawn.ok) return drawn;
    pair = drawn.seen;
    await assertOwnMatch(session, eventId, String(matchId));
  } catch (err) {
    if (err instanceof ClubNotTold) throw err;
    unstable_rethrow(err);
    if (err instanceof NoSuchMatch) return noMatchHere({ session, eventId, madeIn });
    return { ok: false, error: err instanceof Error ? err.message : "Couldn't save." };
  }
  const match = await prisma.match.findFirst({ where: { id: String(matchId), eventId } });
  if (!match) return noMatchHere({ session, eventId, madeIn });
  // Asked here too, and answered with no card: a refusal carrying the club's card is taken in and sent again.
  const noCourse = await courseNotChosenRefusal(match.stageId, match.id, "player", "strokes");
  if (noCourse) return { ok: false, error: noCourse };
  const mine = await myPlayerIds(eventId, session.email);
  const stage = await prisma.stage.findUnique({
    where: { id: match.stageId },
    select: { format: true, scoreInput: true, scoringBasis: true, holes: true },
  });
  const holeCount = holesPlayed(stage?.holes);
  try {
    const sideMatch = match.teamAId !== "" && match.teamBId !== "" && match.playerAId === "" && match.playerBId === "";
    if (!sideMatch) {
      // THE SLOT OF THE PAIR THE CARD WAS MADE FOR, not of the row read since: the final drawn again between the two gives this
      // player the other slot, and the saver would tell the club it was the other player's card.
      const [first, second] = pair ?? sidesOf(match);
      const slot = mine.has(first) ? "A" : mine.has(second) ? "B" : null;
      if (!slot) return { ok: false, error: "You can only enter your own card." };
      const res = await saveMatchScorecard(match.id, slot, strokes as (number | null)[], read as (number | null)[] | undefined, seen, undefined, undefined, undefined, from);
      if (!res.ok) return res;
      // READ BACK, for the honest card: the phone's "Sent" is what the row now holds.
      const row = await prisma.matchScorecard.findUnique({ where: { matchId_slot: { matchId: match.id, slot } }, select: { strokes: true, writeNo: true } });
      // The number of the card that goes back with it: another phone's hole may have come in since the save.
      return { ok: true, card: storedCard(row?.strokes ?? "[]", holeCount), ...ordered({ ...res, ...(row ? { writeNo: row.writeNo } : {}) }) };
    }
    const member = await prisma.teamMember.findFirst({
      where: { playerId: { in: [...mine] }, teamId: { in: [match.teamAId, match.teamBId] } },
      select: { teamId: true, playerId: true },
    });
    if (!member) return { ok: false, error: "You can only enter your own card." };
    const oneBall = !!stage && oneCardPerSide(stage.format, stage.scoreInput, stage.scoringBasis);
    const ballId = oneBall ? "" : member.playerId;
    const sent = sentCells(strokes);
    const res = await saveTeamScorecard(member.teamId, ballId, match.id, sent.strokes as (number | null)[], sent.pickedUp, read, undefined, from);
    if (!res.ok) {
      const there = await prisma.match.findFirst({ where: { id: match.id, eventId }, select: { id: true } });
      return there ? { ok: false, error: res.error, theirs: res.theirs, ...ordered(res), ...(res.mayHold ? { mayHold: true as const } : {}), ...(res.wait ? { wait: res.wait } : {}) } : noMatchHere({ session, eventId, madeIn });
    }
    const row = await prisma.teamScorecard.findFirst({
      where: { stageId: match.stageId, matchId: match.id, teamId: member.teamId, playerId: ballId },
      select: { strokes: true, pickedUp: true, writeNo: true },
    });
    return { ok: true, card: storedCard(row?.strokes ?? "[]", holeCount), cells: cellsOfRow(row, holeCount), ...ordered({ ...res, ...(row ? { writeNo: row.writeNo } : {}) }) };
  } catch (err) {
    unstable_rethrow(err);
    if (err instanceof ClubNotTold) throw err;
    if (err instanceof NoSuchMatch) return noMatchHere({ session, eventId, madeIn });
    // As the round code's twin, `savePlayMatchCard`: in words, with no card. The card may be in and only what follows it ended,
    // so the club may hold it: the phone asks and sends its copy again, and a hole put back is still sent.
    if (redrawBusy(err)) {
      reportBusy(err);
      return { ...notTaken(err, EVENT_BUSY_REFUSAL), error: EVENT_BUSY_REFUSAL, mayHold: true };
    }
    return notTaken(err, "Couldn't save.");
  }
}

/**
 * Record a match as forfeited, or take a forfeit back.
 *
 * Covers the three ways a match ends without being played out: a player
 * concedes it (Rule 3.2b(1)), a player does not appear, or a player withdraws.
 * None of these could be recorded at all — the organizer's only options were to
 * invent a scoreline, which then decided the flight on fictional holes, or to
 * leave the match Live forever, which kept it out of the standings entirely.
 *
 * Pass an empty `forfeitedBy` to undo. The holes are left exactly as they were
 * in both directions: a player who walked in after nine holes has those nine
 * on the card, and if the organizer entered the forfeit against the wrong name
 * the correction restores the real position rather than a blank.
 *
 * Staff only. A player conceding a match tells the organizer, who records it —
 * the same rule the rest of the app follows for anything that decides a
 * result, and the reason there is no self-service path here.
 */
export async function forfeitMatch(
  matchId: string,
  forfeitedBy: string,
  /** The two sides the page drew (a player's or a side's id each), as `saveMatchHoles` is told. */
  seen?: unknown,
): Promise<{ ok: boolean; error?: string; forGood?: true; open?: string; said?: string }> {
  /**
   * Admin only, and audited — because UNDOING a forfeit is a reopen.
   *
   * The first cut of this took staff and wrote `scoreStatus: "pending"`,
   * `confirmedById: null` and `confirmedBy: ""` on BOTH paths. That made
   * `forfeitMatch(id, "")` an unaudited assistant-accessible `reopenMatch`:
   * it stripped a player's sign-off from a confirmed match and left no trace
   * of who did it. `reopenMatch` is deliberately admin-only and logged, with
   * the note that "an assistant reversing that quietly would hollow the
   * guarantee out" — and this handed the same power to a lower role through a
   * different door.
   */
  const eventId = await requireAdminEvent();
  const session = await getSession();
  const scoresClosed = await refuseScoreWriteIfCompleted(eventId);
  if (scoresClosed) return { ok: false, error: scoresClosed };
  matchId = String(matchId);
  // Drawn again since the page was opened: said so, before "that player isn't in this match".
  const press = { eventId, session: { role: "admin", email: session?.email ?? "" }, matchId, seen, sent: { kind: "concession", by: forfeitedBy }, from: "desk" } as const;
  const drawn = await forThisDraw(press);
  if (!drawn.ok) return drawn;
  const match = await prisma.match.findFirst({ where: { id: matchId, eventId } });
  if (!match) return { ok: false, error: "That match isn't in this tournament." };

  // Only one of the two sides can forfeit, and only a side actually in this
  // match. An unchecked id here would decide a match in favour of somebody who
  // never played in it. Checked on the undo path too: an empty string is the
  // only value that may name nobody.
  const sides = [match.playerAId, match.playerBId, match.teamAId, match.teamBId].filter(Boolean);
  if (forfeitedBy && !sides.includes(forfeitedBy)) {
    return { ok: false, error: "That player isn't in this match." };
  }

  /**
   * A team cannot forfeit yet, and this says so rather than pretending.
   *
   * The column accepted a team id and stored it perfectly, and nothing ever
   * read it: standings aggregate over playerAId/playerBId, which a team round
   * leaves empty, and there is no team match-play aggregation to teach. So an
   * organizer recorded a concession, saw it accepted, and got a result that
   * counted for nothing — the worst of the three possible behaviours, because
   * it is the one they will not check.
   *
   * Refusing is the honest half of the fix until team standings exist to
   * honour it. The undo path stays open: an empty string still clears a team
   * forfeit stored before this, so nobody is stuck with one.
   */
  /*
   * EXCEPT IN A TEAM CUP (2026-10-06), where team results ARE aggregated: the
   * cup board reads `forfeitedBy` against the team columns and gives the point
   * to the other side. There the concession is the organizer's call by
   * decision — the captain tells the committee — so a pairs match conceded at
   * the 12th is recorded here, and the players' cards stay as they were.
   */
  const isTeamSide = forfeitedBy === match.teamAId || forfeitedBy === match.teamBId;
  const cupMatch = keepsConcession(
    (await prisma.stage.findUnique({ where: { id: match.stageId }, select: { type: true } }))?.type ?? "",
  );
  if (forfeitedBy && isTeamSide && !cupMatch) {
    return {
      ok: false,
      error:
        "A team can't be recorded as forfeiting yet — team results aren't aggregated, so it wouldn't count for anything. Enter the concession as a match result instead.",
    };
  }
  if (forfeitedBy && match.forfeitedBy === forfeitedBy) return { ok: true, ...(await savedAgain(press.session, eventId, match.stageId)) };
  // A match already won on its card is over: nothing is left to concede (Rule 3.2b(1)).
  const holes = cleanHoleResults(parsedList(match.holes), matchHoleCount(match.holes)) ?? [];
  const { startHole } = (await matchStartsFor(eventId))(match, holes);
  if (forfeitedBy && !match.forfeitedBy) {
    const won = concessionRefusal(holes, startHole);
    if (won) return { ok: false, error: won };
  }
  // Taken back on a card still being played, the day and any sign-off were the concession's and go with it. Left behind,
  // a match under way read as confirmed, and no phone could save its next hole.
  const stillOut = !forfeitedBy && !matchIsOver(holes, startHole);
  const data = {
    forfeitedBy,
    // Nobody is "not turning up" once the concession that said so is taken off, or another is recorded in its place.
    absentSide: "",
    // Nor is anything kept under the scores: the concession is the newest word on this match, and so is taking it back. One kept
    // beneath a won card ends here too, whichever was pressed.
    under: "",
    // Recording a forfeit settles the match, so it is scored and dated like
    // any other result. UNDOING one restores the card's own state rather
    // than wiping it: the confirmation columns are left exactly as they
    // were, because a forfeit entered against the wrong name and corrected a
    // minute later must not cost a player the sign-off they gave.
    ...(forfeitedBy
      ? { scoreStatus: "pending", scoredAt: new Date(), confirmedById: null, confirmedBy: "", enteredBy: session?.name ?? "" }
      : stillOut
        ? { scoreStatus: "pending", scoredAt: null, confirmedById: null, confirmedBy: "" }
        : {}),
  };
  // Recorded or taken back, the result moves, so a prize given on the old one is asked again (G4). Taken back from beneath a won
  // card nothing moves: the scores decided the match, and do still.
  const beneath = concessionUnder(match);
  if (forfeitedBy || match.forfeitedBy || beneath) {
    const back = await takeBackAwardsWith(eventId, forfeitedBy ? CONCESSION_RECORDED : match.forfeitedBy ? CONCESSION_TAKEN_BACK : null, async (tx) => {
      // Over the match it was judged on, and the pair it was drawn with: a result that landed since is not conceded away.
      const moved = await tx.match.updateMany({ where: { id: matchId, eventId, ...asDrawn(drawn.seen, match), ...asRead(match) }, data: { ...data, ...STAMPED } });
      if (moved.count === 0) return { ok: false, error: MATCH_CHANGED_ELSEWHERE };
    });
    if (!back.ok) {
      const again = await forThisDraw(press);
      return again.ok ? back : again;
    }
  }
  await logAudit(
    eventId,
    forfeitedBy ? "match.forfeit" : "match.forfeit.undo",
    forfeitedBy ? `Forfeited by ${forfeitedBy}` : `Forfeit removed (was ${match.forfeitedBy || beneath || "none"})`,
    { matchId },
  );
  const draw = await drawAgainIfClosed(eventId, match.stageId);
  await refresh(eventId);
  return { ok: true, ...drawForStaff(press.session, draw) };
}

/**
 * Blank a match back to no result.
 *
 * A CONFIRMED result has to be reopened first, by someone who may reopen it.
 * This wrote the confirmation columns with no check that there was a
 * confirmation to write over, which made it the quiet way around `reopenMatch`
 * — organizer-only and logged precisely because undoing a sign-off is the one
 * thing an assistant reversing quietly would hollow out. Clearing does
 * strictly more than reopening: a player who lost 5&2 could erase the result
 * AND their opponent's sign-off together, leaving nothing on any screen to say
 * the match had ever been played. Same door, one step further in, no lock.
 *
 * The status is the EFFECTIVE one. A match left pending for a day in a
 * player-approval event is auto-confirmed — the column still reads "pending",
 * and reading the column is how the guard would have been true and useless.
 *
 * AND ONLY A MATCH THE PRESS HAD SEEN (19 Dec 2026). A phone drawn before another entered 3&2 could empty it, and say
 * "cleared" of the half-played match on its own screen. And a Clear whose answer was lost, pressed again, took off what another
 * person had entered since. So it takes off only what it names (`unnamedByClear`, in `match-started-from.ts`): the holes among
 * `startedFrom`, the side that conceded in `concession` (the card is the same with it and without it), and each stroke card
 * among `strokes`. A page from before this names nothing, and is told what is there.
 *
 * THE PLAY-OFF FOR THIRD is taken back here too, and like any tie of the draw only while its result is the one the card showed
 * (`playOffRefusedUnderLock`, 24 Dec 2026): a colleague had cleared Ann's and recorded Dee's, and this took Dee's off unseen. It is
 * asked of WHO WON first, in the draw's own words, and then of all that is on the match, as above: the same winner by another margin, or
 * more holes of a play-off still under way, is not what the card showed either. No screen but the list of ties draws the play-off, so
 * no other press says `showed`.
 */
export async function clearMatch(
  matchId: string,
  /** The two sides the page drew, as `saveMatchHoles` is told. */
  seen?: unknown,
  startedFrom?: HoleResult[][],
  concession?: string,
  strokes?: StrokesSeen,
  /** The play-off for third only: what its card showed (`playOffShows`). */
  showed?: unknown,
  /** Which page sends it, and which press on each hole is its last: `{ p, seen, n }` (`domain/save-order.ts`). Whatever was posted: `pageOf` reads it. LAST. */
  from?: unknown,
): Promise<{ ok: boolean; error?: string; forGood?: true; open?: string; match?: HeldMatch; said?: string } & OrderAnswer> {
  const { eventId, session, settings } = await requireScoreEntry();
  matchId = String(matchId);
  // A page open across a release says what its play-off showed where the starting cards are read: no card was named by it.
  ({ startedFrom, showed } = clearArgumentsInPlace(startedFrom, showed));
  const press = { eventId, session, matchId, seen, sent: { kind: "clear" }, from: "desk" } as const;
  const drawn = await forThisDraw(press);
  if (!drawn.ok) return drawn;
  try {
    await assertOwnMatch(session, eventId, matchId);
  } catch (err) {
    // Answered in words (a closed round, a signed-off result), as this action's own refusals are (B128).
    unstable_rethrow(err);
    return { ok: false, error: err instanceof Error ? err.message : "Couldn't clear that match." };
  }
  const scoresClosed = await refuseScoreWriteIfCompleted(eventId);
  if (scoresClosed) return { ok: false, error: scoresClosed };
  const match = await prisma.match.findFirst({ where: { id: matchId, eventId } });
  if (!match) return { ok: false, error: (await notInOpenEvent(eventId, "match")).message };

  const status = effectiveScoreStatus(match, allowsAutoConfirm(settings));
  const signedOff = "That result has been confirmed. An organizer has to reopen it before it can be cleared.";
  if (status === "confirmed" || status === "auto-confirmed") return { ok: false, error: signedOff };

  /**
   * WITH EVERYTHING THE RESULT WAS MADE OF (U3, 12 Dec 2026): the match's own cards, a singles match's two and a team
   * match's. A card left behind rebuilt the whole old match at the next stroke. One transaction, the Event locked
   * first, so the match is judged again on what stands now and no half of it is left.
   */
  const round = await prisma.stage.findUnique({ where: { id: match.stageId }, select: { format: true, holes: true, nine: true } });
  const actor = await actorName();
  const { playOffRefusedUnderLock } = await import("@/lib/services/knockout-result");
  const page = pageOf({ from, writer: writerOf(session) }, matchHoleCount(match.holes), matchId);
  /**
   * `moved`: something landed between this Clear's read of the match and its write, and nothing of it is kept. To a Clear that says
   * no order, only a press that came in with nothing else of the match moved (`onlyAPressCame`): it is judged again, as one that does.
   */
  type Cleared = { ok: boolean; error?: string; older?: number[]; moved?: boolean };
  const clearIt = () => refusedIfBusy<Cleared>(
    () =>
      prisma.$transaction(
        async (tx): Promise<Cleared> => {
          await lockEventFirst(tx, eventId);
          const closedNow = await refuseScoreWriteIfCompleted(eventId, undefined, tx);
          if (closedNow) return { ok: false, error: closedNow };
          const moved = match.round === 0 ? await playOffRefusedUnderLock(tx, { eventId, matchId, showed }) : "";
          if (moved) return { ok: false, error: moved };
          const now = await tx.match.findFirst({ where: { id: matchId, eventId }, omit: { sends: false } });
          if (!now || now.scoreStatus === "confirmed") return { ok: false, error: signedOff };
          // Drawn again since it was asked: judged against nothing of the new pair's (the words are said below).
          if (!stillThisDraw(now, drawn.seen)) return { ok: false, error: MATCH_CHANGED_ELSEWHERE };
          const length = matchHoleCount(now.holes);
          const cards = await cardsOnTheMatch(now, tx);
          // One press on the whole match, in its order (`domain/save-order.ts`). Its number is above every card's it takes away,
          // so a card begun after it never counts through a number one of them had.
          const no = numberOfAMatchClear(now, [...cards.players, ...cards.sides]);
          const inOrder = pressInOrder({
            page,
            match: now,
            no,
            stored: storedHoles(now.holes, length),
            after: new Array<HoleResult>(length).fill(null),
            cards: [...cards.players, ...cards.sides].map((card) => readSends(card.sends, length)),
          });
          if (inOrder.is === "older") return { ok: true, older: inOrder.notIn };
          const unseen = await whyNotCleared(now, length, [...cards.players, ...cards.sides], { startedFrom, concession, strokes }, tx);
          if (unseen) return { ok: false, error: unseen };
          if (inOrder.is === "since") return { ok: false, error: MATCH_CHANGED_ELSEWHERE };
          // Asked again in the write itself: a sign-off or a result is one bare UPDATE, which waits for no Event lock. And it asks for
          // the presses it was judged by as well: the same result entered again after it changes nothing else.
          const cleared = await tx.match.updateMany({ where: { id: matchId, eventId, ...asDrawn(drawn.seen, now), ...asRead(now), sends: now.sends }, data: { ...noResult(length), ...STAMPED, writeNo: { increment: no - now.writeNo }, sends: inOrder.written } });
          if (cleared.count === 0) {
            const since = page ? null : await tx.match.findFirst({ where: { id: matchId, eventId }, omit: { sends: false } });
            return { ok: false, error: MATCH_CHANGED_ELSEWHERE, moved: page !== null || onlyAPressCame(now, since) };
          }
          await takeCardsOff(cards, tx);
          if (round && cards.sides.length > 0) {
            for (const teamId of [match.teamAId, match.teamBId].filter(Boolean)) {
              await sidesLeftWithoutACardStartAgain(tx, eventId, { id: match.stageId, format: round.format }, { teamId, playerIds: [] });
            }
          }
          await takeBackAwards(tx, eventId, MATCH_CLEARED, actor);
          return { ok: true };
        },
        { maxWait: 5_000, timeout: 15_000 },
      ).catch((e: unknown) => {
        if (e instanceof CardChangedMeanwhile) return { ok: false, error: MATCH_CHANGED_ELSEWHERE, moved: page !== null };
        throw e;
      }),
    EVENT_BUSY_REFUSAL,
  );
  let gone: Cleared = await clearIt();
  // Judged again on the match as it is now: what landed may be this page's own earlier press, or its later one.
  for (let judged = 1; gone.moved && judged < JUDGED_AT_MOST; judged += 1) gone = await clearIt();
  /** The match as the club holds it now, with its number. */
  const stands = async (): Promise<{ match?: HeldMatch } & OrderAnswer> => {
    const held = await heldMatch(matchId);
    return { ...ordered({ writeNo: held?.writeNo }), match: held };
  };
  if (!gone.ok) {
    const again = await forThisDraw(press);
    return again.ok ? { ok: false, error: gone.error, ...(await stands()) } : again;
  }
  // An older press than one that is in: nothing was cleared, so nothing follows from it.
  if (gone.older) return { ok: true, ...(await stands()), ...namedNotIn(matchId, gone.older, firstHoleForRound(round)) };
  // The match IS cleared by now, so a wait here that ran out is let go: the line, the draw's ask and the answer all follow. The
  // round's handicaps then stay as they were fixed until its next card or Clear asks again.
  await goOnIfBusy(() => handicapsFollowAgain(eventId, match.stageId));
  // Erasing a card is not a smaller act than entering one, and every other
  // path that ends a result — forfeit, reopen, confirm, dispute — has left a
  // row since it was written.
  await logAudit(eventId, "match.clear", "Score cleared", { matchId });
  const draw = await drawAgainIfClosed(eventId, match.stageId);
  await refresh(eventId);
  return { ok: true, ...drawForStaff(session, draw), ...(await stands()) };
}

/* ── Stroke play ──────────────────────────────────────────────────────── */

/**
 * Save the organizer's own hole-by-hole course data when the event's course
 * doesn't match a built-in preset — prompted from Score entry so scoring
 * math (par, net, stroke index) never silently runs against fake data.
 */
export async function saveCustomCourse(
  courseName: string,
  city: string,
  pars: number[],
  yards: number[],
  strokeIndex: number[],
): Promise<{ ok: boolean; error?: string }> {
  // Deliberately no assertUnlocked: this supplies missing reference data
  // (par/yardage/stroke index) for scoring math, not a structural change to
  // the field/schedule — and the gap is most likely to surface exactly when
  // the event is already live and staff are trying to enter scores.
  const eventId = await requireStaffEvent();

  /**
   * The same standard as every other way a card gets in.
   *
   * This wrote whatever it was handed straight onto the Event — no par range,
   * no stroke index check, nothing. It is a `"use server"` export, so it is a
   * public HTTP endpoint, and the card it stores is what every round of the
   * tournament is then scored against.
   */
  // An empty box is not a par, an index or a length (`clubCardToStore`, S2b); and this card is about to score a
  // round, so an index left out is refused here rather than stored as missing.
  const stored = clubCardToStore({ pars, yards, strokeIndex }, 18);
  if (!stored.ok) return { ok: false as const, error: stored.error };
  const refusal = cardRefusal(pars, yards, strokeIndex, 18);
  if (refusal) return { ok: false as const, error: refusal };

  // A ROUND WITH SCORES STAYS ON THE CARD IT WAS SCORED ON. Asked once the Event is locked, of the rows as they are then
  // (`typedCardAnswer`): a score entered while this card was being typed is seen.
  const session = await sessionOnScreen();
  const who = await cardCorrectorIn(eventId, session);
  const actor = session?.name || "system";
  const card = { name: courseName, pars: stored.pars, strokeIndex: stored.strokeIndex };
  const saved = await refusedIfBusy(
    () =>
      prisma.$transaction(
        async (tx: Prisma.TransactionClient): Promise<{ ok: boolean; error?: string }> => {
          await lockEventFirst(tx, eventId);
          const t = await tournamentRead(tx, eventId);
          if (!t) return { ok: false, error: EVENT_BUSY_REFUSAL };
          const answer = await typedCardAnswer(tx, t, card, who);
          if ("refused" in answer) return { ok: false, error: answer.refused };
          if ("nothing" in answer) return { ok: true };
          // Before the card: afterwards every round has one, and nothing says which were scored without.
          if ("save" in answer) await noteRoundsScoredWithNoCourse(tx, eventId, null);
          else if (answer.line) {
            await tx.auditLog.create({ data: { eventId, matchId: null, actor, action: "course.renamed", detail: answer.line } });
          }
          await tx.event.update({
            where: { id: eventId },
            data: {
              course: courseName,
              city,
              customPars: stored.pars,
              customYards: stored.yards,
              customStrokeIndex: stored.strokeIndex,
              // Another card, typed for this tournament: it was kept from no course, so a copy takes it as typed (P-COPY-CARD).
              ...("save" in answer ? { fromCourseId: "" } : {}),
            },
          });
          return { ok: true };
        },
        { maxWait: 5_000, timeout: 15_000 },
      ),
    EVENT_BUSY_REFUSAL,
  );
  if (!saved.ok) return saved;
  await refresh();
  return { ok: true };
}

/**
 * The answer a save gives back, so a queued card cannot silently win.
 *
 * Declared with the write itself now — see `services/scorecard-write.ts`.
 * Re-exported here because this module is where every caller imports it from,
 * and moving a type is not a reason to touch nine screens.
 *
 * A card is written WHOLE. Since scoring works offline, a card can be minutes
 * old when it arrives — and replaying it replaces everything the server holds,
 * including a correction an organizer made in between. So a caller may say
 * which revision it was working from, and a save that would land on top of
 * somebody else's comes back as a CONFLICT carrying both sides. Choosing
 * between them is a person's job.
 */
export type { SaveCardResult };

/**
 * What a screen says of the holes on the stroke card it saves (`domain/pick-up-mark.ts`). Not exported as a value:
 * every field is a payload, validated where the card is written.
 *
 *   pickUps      per hole: true picked up, false holed out, null not said.
 *   readPickUps  the marks that went with the card it read.
 *   typed        its numbers were typed off a card, so each one it changes is a score somebody holed.
 *   drawnFor     the round and player the card was drawn for (`domain/card-drawn-for.ts`): another one's is refused.
 *   from         which page sends it, and which press on each hole is its last (`domain/save-order.ts`).
 *   certificate  "open" is a player's Change my card, "change" the desk's yes to its question (`CertificateSays`). No queue ever says either.
 */
export type CardSays = { pickUps?: (boolean | null)[]; readPickUps?: (boolean | null)[]; typed?: boolean; drawnFor?: DrawnFor; from?: unknown; certificate?: unknown };

export async function saveScorecard(
  stageId: string,
  playerId: string,
  strokes: (number | null)[],
  /**
   * The revision this caller last read. Omitted means an unconditional
   * write — every caller that has the card in front of it right now, which
   * is the console's own entry screen.
   */
  expectedRevision?: string,
  /**
   * The card this screen READ before anything was changed on it. The console's
   * entry screen sends it (6 Dec 2026): only the holes it changed are written,
   * and only where the stored hole is still the one it read — see
   * `writeWhatChanged`. Omitted writes the whole card, as every caller did.
   */
  readCard?: (number | null)[],
  says?: CardSays,
): Promise<SaveCardResult> {
  stageId = oneId(stageId) ?? "";
  playerId = oneId(playerId) ?? "";
  const { eventId, session, settings } = await requireScoreEntryForStage(stageId);
  // Both ids, not just the player's. The upsert below is keyed on
  // (stageId, playerId) — the `eventId` in its `create` branch decorates a new
  // row and constrains nothing — so an unscoped pair let a staff member of any
  // tournament overwrite another club's card outright. assertOwnCard doesn't
  // catch it: it returns immediately for staff, and for a player it only
  // checks the playerId, leaving the round free to point anywhere.
  await assertEventStage(eventId, stageId);
  await assertEventPlayer(eventId, playerId);
  // Asked before whose card it is, which would refuse it as a stranger's and lose the scores: the club takes the figures.
  // Opening a card sends no score, so there is none to take.
  if (session.role === "player" && certificateSays(says?.certificate) !== "open" && !drawnForAnother(says?.drawnFor, { stageId, playerId })) {
    const notTheirs = await scoresNotTaken({ eventId, stageId, playerId, by: { door: "signed-in", who: session }, sent: { strokes, pickUps: says?.pickUps, read: readCard, readPickUps: says?.readPickUps, from: says?.from } });
    if (notTheirs) return asCardAnswer(notTheirs);
  }
  await assertMayKeepCard(session, eventId, stageId, playerId);
  // A card drawn for another round is refused in words, with this round's card as it stands. Nothing is written.
  const anothers = drawnForAnother(says?.drawnFor, { stageId, playerId });
  if (anothers) {
    const [row, round] = await Promise.all([
      prisma.scorecard.findFirst({ where: { eventId, stageId, playerId }, select: { strokes: true, pickUpMarks: true } }),
      prisma.stage.findFirst({ where: { id: stageId, eventId }, select: { holes: true } }),
    ]);
    const size = holesPlayed(round?.holes);
    const held = storedCard(row?.strokes ?? "[]", size);
    const marks = storedPickUpMarks(row?.pickUpMarks ?? null, size);
    return { ok: false, refused: anothers, conflict: { strokes: held, pickUps: marks, revision: cardRevision(cardCells(held, marks)) } };
  }

  /**
   * The write itself, in `services/scorecard-write.ts`.
   *
   * The guards above answer "may this person write here"; everything that
   * follows answers "is this a scorecard, and what does saving it mean" —
   * validation, the partial-card rule, the revision conflict, whether a save
   * retracts a certification, and freezing the round's handicaps.
   *
   * Lifted out unchanged so the Round Code surface can write a card through
   * the same rules rather than a second copy of them. The authorization
   * deliberately did NOT go with it: this action asks `requireScoreEntry`
   * and three scoping asserts, and the play surface asks something else.
   */
  /**
   * A COMMITTEE CORRECTION GOES ON THE RECORD, hole by hole (2026-10-08).
   *
   * Staff only, and only on a card that has been approved before or sits in a
   * round the committee has closed — the cards whose figures were already a
   * result. A secretary typing the day's cards in is not correcting anything,
   * and forty lines saying so would bury the one that matters. `approvedAt`
   * survives a reopen on purpose (see `reopenScorecard`), which is what lets
   * this tell a correction from a first entry. See `holesChanged`.
   */
  const correcting =
    session.role !== "player"
      ? await Promise.all([
          prisma.scorecard.findFirst({
            where: { eventId, stageId, playerId },
            select: { strokes: true, pickUpMarks: true, approvedAt: true },
          }),
          prisma.stage.findFirst({ where: { id: stageId, eventId }, select: { closedAt: true, holes: true, nine: true } }),
        ])
      : null;
  const stood = await resultsUnderAwards(eventId, stageId);
  /** A groupmate's card, which this player only keeps: never theirs to open. */
  const onlyMarksIt = async () => session.role === "player" && !(await ownPlayerIds(session, eventId)).has(playerId);
  const result = await writeScorecard({
    eventId,
    stageId,
    playerId,
    strokes,
    settings,
    role: session.role,
    by: session.name,
    expectedRevision,
    ...(readCard !== undefined ? { readCard } : {}),
    pickUps: says?.pickUps,
    readPickUps: says?.readPickUps,
    ...(says?.typed === true ? { figuresAre: "holed" as const } : {}),
    order: { from: says?.from, writer: writerOf(session) },
    certificate: says?.certificate && (await onlyMarksIt()) ? undefined : says?.certificate,
  });
  // Certified between the question above and the write: a marker is told what they are told there (Rule 3.3b).
  if (!result.ok && result.certified && (await onlyMarksIt())) {
    return { ok: false, refused: await signedPartnerWords(eventId, playerId), conflict: result.conflict };
  }
  // A flagged card changed over its certificate has its line already, whatever the round (`swapCard`): one line for a save.
  if (result.ok && correcting && !result.underFlag) {
    const [before, stage] = correcting;
    if (before && (before.approvedAt || stage?.closedAt)) {
      let was: (number | null)[] = [];
      try {
        was = JSON.parse(before.strokes) as (number | null)[];
      } catch {
        was = [];
      }
      // As the row holds it now, marks and all: a 6 corrected to a pick-up moves a skin and is on the record too.
      const changed = holesChanged(
        cardCells(was, storedPickUpMarks(before.pickUpMarks, was.length)),
        cardCells(result.stored, result.storedPickUps),
        firstHoleForRound(stage),
      );
      if (changed) {
        await logAudit(
          eventId,
          "card.correct",
          `${playerId}'s ${await roundWordsFor(eventId, stageId)} card corrected — ${changed}`,
        );
      }
    }
  }
  let draw: string | null = null;
  // The cache belongs to the caller: this action serves the console, and the
  // play surface revalidates something else entirely.
  if (result.ok) {
    await takeBackAwardsIfChanged(eventId, stageId, stood, SCORE_CORRECTED);
    await drawAgainIfClosed(eventId, stageId).then((words) => (draw = words));
    await refresh(eventId);
  }
  if (result.ok) return { ...result, ...drawForStaff(session, draw) };
  return result;
}

/** One card's answer from a batch: the card as stored, or the newer one a conflict found, with the marks beside either. */
export type SavedCardAnswer = {
  playerId: string;
  ok: boolean;
  error?: string;
  /** Not ok, and the club may hold the card all the same (`notTaken`). */
  mayHold?: boolean;
  /** Not ok, and the club has every figure of it on its record; or refused only for now (`SaveCardResult`). */
  forGood?: true;
  waits?: true;
  /** Not ok, and nothing was written: the card is certified (`SaveCardResult`), and `theirs` is that card. */
  certified?: CardOpens;
  stored?: (number | null)[];
  theirs?: (number | null)[];
  pickUps?: PickUpMark[];
  /** What this card did to a knockout's draw, for staff alone: `SaveCardResult`'s. */
  said?: string;
} & OrderAnswer;

/** The most cards one batch may carry — a casual round is eight at most. */
const MAX_CARDS_IN_ONE_SAVE = 24;

/**
 * SEVERAL OF ONE ROUND'S CARDS IN ONE REQUEST (2026-10-07).
 *
 * A casual card saves every card the phone changed. It did that with one
 * `saveScorecard` per card, one after another — and when the scorer left the
 * screen just after a hole, the save sent on the way out reached the server
 * for the first card and was ABORTED for the second (`net::ERR_ABORTED`,
 * measured in the browser): the last hole of the second player was lost.
 * One request carries them all, so there is no second request to lose.
 *
 * Each card still goes through `saveScorecard`, guards and all — this adds a
 * door, not a way round one.
 */
export async function saveScorecards(
  stageId: string,
  cards: Array<{ playerId: string; strokes: (number | null)[]; read?: (number | null)[] } & CardSays>,
): Promise<SavedCardAnswer[]> {
  stageId = oneId(stageId) ?? "";
  // The round was deleted before this card arrived: final, in the pad's words, for every card it carried (`roundSweptUnder`).
  if (await roundSweptUnder("stage", stageId)) {
    const sent: Array<{ playerId?: unknown } | null | undefined> = Array.isArray(cards) ? cards.slice(0, MAX_CARDS_IN_ONE_SAVE) : [];
    if (sent.length === 0) sent.push({ playerId: "" });
    return sent.map(
      (c): SavedCardAnswer => ({ playerId: typeof c?.playerId === "string" ? c.playerId : "", ok: false, error: ROUND_DELETED_LINE }),
    );
  }
  const { eventId } = await requireScoreEntryForStage(stageId);
  await assertEventStage(eventId, stageId);
  if (!Array.isArray(cards) || cards.length > MAX_CARDS_IN_ONE_SAVE) {
    return [{ playerId: "", ok: false, error: "Too many cards in one save." }];
  }
  const out: SavedCardAnswer[] = [];
  for (const card of cards) {
    const playerId = typeof card?.playerId === "string" ? card.playerId : "";
    try {
      // Checked here as well as inside `saveScorecard`: the id arrived through
      // this door, so this door says whose it is.
      await assertEventPlayer(eventId, playerId);
      const r = await saveScorecard(
        stageId,
        playerId,
        Array.isArray(card?.strokes) ? card.strokes : [],
        undefined,
        // What the screen read, when it says: only what it changed is written.
        card?.read === undefined ? undefined : Array.isArray(card.read) ? card.read : [],
        { pickUps: card?.pickUps, readPickUps: card?.readPickUps, typed: card?.typed, certificate: card?.certificate, from: card?.from },
      );
      out.push(
        r.ok
          ? { playerId, ok: true, stored: r.stored, pickUps: r.storedPickUps, ...(r.said ? { said: r.said } : {}), ...ordered(r) }
          : {
              playerId,
              ok: false,
              error: r.refused ?? r.conflict.words ?? "This card was changed elsewhere — reload to see it.",
              // The newer card, so the screen can put both in front of the person. A refusal in words has nothing to choose between.
              ...(r.refused && !r.certified ? {} : { theirs: r.conflict.strokes, pickUps: r.conflict.pickUps }),
              ...(r.certified ? { certified: r.certified } : {}),
              ...(r.forGood ? { forGood: r.forGood } : {}),
              ...(r.waits ? { waits: r.waits } : {}),
              ...ordered(r),
            },
      );
    } catch (e) {
      out.push({ playerId, ...notTaken(e, "It didn't save — try again.") });
    }
  }
  return out;
}

/**
 * Net (handicap) match play: record one player's gross strokes-per-hole card
 * for the match, then re-derive the match's `holes[]` result from both
 * players' cards net of their handicap allowance. Everything downstream
 * (standings, leaderboard, bracket) keeps reading Match.holes unchanged.
 */
export async function saveMatchScorecard(
  matchId: string,
  slot: "A" | "B",
  strokes: (number | null)[],
  /** The side's card as this screen READ it: only what changed is written (`writeMatchSideCard`). */
  readCard?: (number | null)[],
  /** The two sides the page drew, as `saveMatchHoles` is told. */
  seen?: unknown,
  /** The matches this screen may have started from: a result somebody entered goes only where it is named (`match-started-from.ts`). */
  startedFrom?: HoleResult[][],
  /** "The match shown stands over these scores": the card is stored and the match left, where `startedFrom` names what the club holds. */
  stands?: boolean,
  /** Whose concession this page drew (`concessionMark`), where somebody pressed: only staff who were shown one may win the card over it. */
  concession?: unknown,
  /** Which page sends it, and which press on each hole is its last: `{ p, seen, n }` (`domain/save-order.ts`). Whatever was posted: `pageOf` reads it. */
  from?: unknown,
): Promise<StrokesSaveAnswer | DrawnAgainRefusal> {
  ({ concession, from } = pressArgumentsInPlace(concession, from));
  const { eventId, session, settings } = await requireScoreEntry();
  matchId = String(matchId);
  const sent: HeldPress = { kind: "strokes", sent: strokes, read: readCard, ball: { slot: slot === "B" ? "B" : "A" } };
  const drawn = await forThisDraw({ eventId, session, matchId, seen, sent, from: "desk" });
  if (!drawn.ok) return drawn;
  await assertOwnMatch(session, eventId, matchId);
  const scoresClosed = await refuseScoreWriteIfCompleted(eventId);
  if (scoresClosed) throw new ScoreRefused(scoresClosed);
  const match = await prisma.match.findFirst({ where: { id: matchId, eventId } });
  // Said, as `saveMatchHoles` says it: "ok" here showed Saved over a card nobody stored (two tabs, staff).
  if (!match) throw await notInOpenEvent(eventId, "match");
  const noCourse = await courseNotChosenRefusal(match.stageId, matchId, scoreReader(session.role), "strokes");
  if (noCourse) {
    // With the side's card as it stands, which is nearly always empty: what was typed stays typed on the screen.
    const [row, round] = await Promise.all([
      prisma.matchScorecard.findFirst({ where: { matchId, slot: slot === "B" ? "B" : "A" }, select: { strokes: true } }),
      prisma.stage.findFirst({ where: { id: match.stageId, eventId }, select: { holes: true } }),
    ]);
    return { ok: false, error: noCourse, theirs: storedCard(row?.strokes ?? "[]", holesPlayed(round?.holes)) };
  }
  // Not on a round kept by tapping: this card would rebuild over the taps.
  const keptByHoles = await keptByRefusal(match.stageId, "cards");
  if (keptByHoles) throw new ScoreRefused(keptByHoles);

  // `slot` is half the unique key this upserts on, and its "A" | "B" type is
  // erased at runtime — an unrecognised value would not overwrite a card, it
  // would create a third one that nothing reads and nothing cleans up.
  if (slot !== "A" && slot !== "B") throw new ScoreRefused("Unknown side.");

  // The card, checked the same way the stroke path is: these numbers are
  // re-derived into the match result below, so a bad one does not sit in a
  // row — it decides who won the hole.
  const cardStage = await prisma.stage.findUnique({
    where: { id: match.stageId },
    select: { holes: true, nine: true },
  });
  const clean = cleanStrokes(strokes, holesPlayed(cardStage?.holes));
  // Names the hole and the number — see `strokeFault`. The old sentence told a
  // scorer to reload, which discards the card they have just typed.
  if (!clean) throw new ScoreRefused(strokeFault(strokes, holesPlayed(cardStage?.holes)));

  if (!mayReportPartialCard(settings, session.role)) {
    const filled = clean.filter((s) => typeof s === "number" && s > 0).length;
    if (filled < clean.length) throw new ScoreRefused("Enter the full round, then submit it.");
  }

  const stood = await resultsUnderAwards(eventId, match.stageId);
  const wrote = await writeMatchSideCard({
    eventId,
    stageId: match.stageId,
    matchId,
    slot,
    seen: drawn.seen,
    teams: match,
    strokes: clean,
    readCard,
    holes: holesPlayed(cardStage?.holes),
    firstHole: firstHoleForRound(cardStage),
    over: { match, startedFrom, stands: stands === true, by: session.name },
    order: { from, writer: writerOf(session) },
  });
  // Said where the press was, and nothing was written: with the newer card where that is why, and the match as the club holds it.
  if (!wrote.ok) {
    if (wrote.gone) throw await notInOpenEvent(eventId, "match");
    const again = wrote.redrawn ? await forThisDraw({ eventId, session, matchId, seen, sent, from: "desk" }) : null;
    if (again && !again.ok) return again;
    return { ok: false, error: wrote.words, ...ordered(wrote), ...(wrote.theirs ? { theirs: wrote.theirs } : {}), ...(wrote.wait ? { wait: wrote.wait } : {}), match: await heldMatch(matchId) };
  }
  // The round is frozen by the writer, as for a stroke card. An entry the save left, or put back, is not worked over.
  const worked = wrote.then !== "work" || (await deriveMatchFromItsCards(eventId, match, { name: session.name, playerId: await authorPlayerId(eventId, session), by: pressedBy(session), drew: concession }, { over: wrote.over }));
  // The card is stored, and a result landed while the match was being worked from it: that stands, and the answer says the card is in.
  if (!worked) return { ok: false, error: RESULT_STANDS_MEANWHILE, ...ordered(wrote), mayHold: true, match: await heldMatch(matchId) };
  await takeBackAwardsIfChanged(eventId, match.stageId, stood, SCORE_CORRECTED);
  const draw = await drawAgainIfClosed(eventId, match.stageId);
  await refresh(eventId);
  return { ok: true, ...drawForStaff(session, draw), match: await heldMatch(matchId), ...(from !== undefined ? { card: wrote.stored } : {}), ...ordered(wrote) };
}

/**
 * Save a card for a team round.
 *
 * `playerId` decides which of the two shapes of team golf this is, and it is
 * not a free choice — it must agree with the format:
 *
 *   Empty  — the side plays one ball, so there is one card for the team
 *            (foursomes, alternate shot, scramble, Chapman).
 *   Set    — each partner keeps their own card and the side's score is derived
 *            per hole (four-ball, best ball, shamble).
 *
 * Sending the wrong one would produce a card the scoring engine then reads
 * with the other shape's rules, so the mismatch is rejected rather than
 * quietly stored.
 */
export async function saveTeamScorecard(
  teamId: string,
  playerId: string,
  matchId: string,
  strokes: (number | null)[],
  /** Per hole, this ball picked up, where `sideTakesPickUps`. See `TeamScorecard.pickedUp`. */
  pickedUp?: boolean[],
  /** The card as this screen READ it, "P" where it showed a pick-up: only what changed is written (`writeTeamCard`). */
  readCard?: CardCell[],
  /** Whose concession this page drew (`concessionMark`), where somebody pressed: only staff who were shown one may win the card over it. */
  concession?: unknown,
  /** Which page sends it, and which press on each hole is its last: `{ p, seen, n }` (`domain/save-order.ts`). Whatever was posted: `pageOf` reads it. */
  from?: unknown,
): Promise<TeamSaveAnswer> {
  ({ concession, from } = pressArgumentsInPlace(concession, from));
  matchId = oneId(matchId) ?? "";
  const { eventId, session, settings } = await requireScoreEntry();
  /**
   * ONLY AGAINST A MATCH (2026-10-10). A team STROKE round — a four-ball or a
   * best-ball medal — has no match, and `matchId` is empty; asking
   * `assertOwnMatch` about it threw "Match not found." for every member, so no
   * player could save their own four-ball card anywhere, and the throw took the
   * whole screen down ("This screen didn't load"). Walked on a club's 120-player
   * four-ball. Staff never reached it — `assertOwnMatch` waves them through —
   * which is why committee entry worked and hid it. A player's right to THIS
   * card is checked below: on the side, and their own card.
   *
   * And answered, not thrown: this action returns `{ ok, error }` and its screen
   * shows the error beside the card.
   */
  if (matchId) {
    try {
      await assertOwnMatch(session, eventId, matchId);
    } catch (e) {
      if (e instanceof Error) return { ok: false, error: e.message };
      throw e;
    }
  }
  // A completed tournament takes no side's card either (WA-7); answered, as this action answers.
  const scoresClosed = await refuseScoreWriteIfCompleted(eventId);
  if (scoresClosed) return { ok: false, error: (await orOtherEvent(eventId, new ScoreRefused(scoresClosed))).message };

  const team = await prisma.team.findUnique({
    where: { id: teamId },
    include: { members: { select: { playerId: true } }, stage: { select: { id: true, format: true } } },
  });
  if (!team || team.eventId !== eventId) return { ok: false, error: (await notInOpenEvent(eventId, "side")).message };

  // A team may be event-wide (stageId null), in which case the round comes
  // from the match being scored.
  let stageId = team.stageId;
  let match: StandingMatch | null = null;
  if (matchId) {
    // No pair is asked for here, and none sent: a match of two sides is never drawn again in its place (`redrawMatchSides`).
    const m = await prisma.match.findFirst({ where: { id: String(matchId), eventId } });
    if (!m) return { ok: false, error: (await notInOpenEvent(eventId, "match")).message };
    if (m.teamAId !== teamId && m.teamBId !== teamId) {
      return { ok: false, error: "That team is not in this match." };
    }
    match = m;
    stageId = m.stageId;
    // A match on a round kept by tapping takes no card: it would rebuild the
    // match over the taps. A team MEDAL (no match) is untouched.
    const keptByHoles = await keptByRefusal(m.stageId, "cards");
    if (keptByHoles) return { ok: false, error: keptByHoles };
  }
  if (!stageId) return { ok: false, error: "This card has no round to belong to." };
  const noCourse = await courseNotChosenRefusal(stageId, match?.id ?? null, scoreReader(session.role), "strokes");
  if (noCourse) return { ok: false, error: noCourse };

  const stage = await prisma.stage.findUnique({
    where: { id: stageId },
    select: { format: true, holes: true, nine: true, type: true, lineupPublished: true, scoreInput: true, scoringBasis: true },
  });
  if (!stage) return { ok: false, error: "Round not found." };
  const format = findFormat(stage.format);
  // The committee's shape for this round's cards, not the format's raw one.
  const oneCard = oneCardPerSide(stage.format, stage.scoreInput, stage.scoringBasis);

  // A player may only enter cards for a side they are actually on. Staff are
  // exempt — entering everyone's scores is the job in a committee-run event.
  //
  // Identity comes from the session email resolved to this event's Player row,
  // the same way confirmMatch does it: the session carries an account, not an
  // entry, and the two are only linked by email.
  const isStaff = session.role === "admin" || session.role === "assistant";

  // A cup lineup nobody has announced is not a match anybody can play yet.
  if (!isStaff && lineupHidden(stage)) return { ok: false, error: LINEUP_HIDDEN };
  let callerPlayerId = "";
  if (!isStaff) {
    // `myPlayerIds`: the confirmed entry at the caller's own address, whatever its letters' case.
    const mine = await myPlayerIds(eventId, session.email);
    const own = team.members.map((m) => m.playerId).find((id) => mine.has(id));
    if (!own) {
      return { ok: false, error: "You're not on this team." };
    }
    callerPlayerId = own;
    // A team medal card has no match, so `assertOwnMatch` never saw it: a closed
    // round refuses it here, in the one sentence (B128). A match card did, above.
    if (!matchId) {
      const closed = await roundClosedRefusal(eventId, stageId);
      if (closed) return { ok: false, error: closed };
    }
  }

  // The card shape must match the format, not the caller's choice.
  if (oneCard && playerId !== "") {
    return {
      ok: false,
      error:
        format.ball === "single"
          ? `${format.name} is played with one ball per side — one card, not one each.`
          : "This round is entered as one card for the side, not one each.",
    };
  }
  if (!oneCard && playerId === "") {
    return { ok: false, error: `${format.name} needs a card for each partner.` };
  }
  if (playerId && !team.members.some((m) => m.playerId === playerId)) {
    return { ok: false, error: "That player is not on this team." };
  }
  // A player entering a partner's card is the same hole confirmMatch had: on a
  // side, but not this person. Shared-ball formats are exempt by construction,
  // since that card belongs to nobody in particular.
  if (!isStaff && playerId && playerId !== callerPlayerId) {
    return { ok: false, error: "You can only enter your own card." };
  }

  // Same boundary as the individual paths. A side's card is aggregated into
  // the team's score — best ball, combined, best N of four — so an
  // out-of-range stroke does not affect one player, it decides the side's
  // result and the match with it. `stage.holes` is already loaded above.
  const cardHoles = holesPlayed(stage.holes);
  const cleanStrokesIn = cleanStrokes(strokes, cardHoles);
  if (!cleanStrokesIn) {
    return { ok: false, error: strokeFault(strokes, cardHoles) };
  }
  /**
   * PICKED UP, where `sideTakesPickUps`: in a match, and in stroke play where
   * each partner plays their own ball (Rule 23.2a, 12 Dec 2026: this refused a
   * four-ball medal, so a partner out of the hole had to make a score up). A
   * side on one ball holes it out, so there it is refused rather than stored
   * and ignored. Validated as data, like the strokes: a `"use server"` export takes
   * whatever the caller posts.
   */
  let picks: boolean[] = [];
  if (pickedUp !== undefined) {
    if (!Array.isArray(pickedUp) || pickedUp.length !== cardHoles || pickedUp.some((p) => typeof p !== "boolean")) {
      return { ok: false, error: "Those picked-up holes aren't valid. Reload the card and try again." };
    }
    if (pickedUp.some(Boolean) && !sideTakesPickUps(isHeadToHead(stage.type), oneCard)) {
      return { ok: false, error: "This card is the side's one score, so there is no picking up on it. Enter a score on every hole." };
    }
    picks = pickedUp.some(Boolean) ? pickedUp : [];
  }
  // A ball picked up has no score on that hole, whatever was typed into it.
  const cleanCard = cleanStrokesIn.map((s, h) => (picks[h] ? null : s));

  if (!mayReportPartialCard(settings, session.role)) {
    // A hole picked up is a hole finished, not one still to enter.
    const filled = cleanCard.filter((s, h) => picks[h] || (typeof s === "number" && s > 0)).length;
    if (filled < cleanCard.length) {
      return { ok: false, error: "Enter the full round, then submit it." };
    }
  }

  const picksSent = pickedUp !== undefined ? { pickedUp: cleanCard.map((_, h) => picks[h] === true) } : {};

  // Only what this screen changed since it read the card, where it says what it read; and the round is frozen there.
  const stood = await resultsUnderAwards(eventId, stageId);
  const wrote = await writeTeamCard({
    eventId,
    round: { id: stageId, format: stage.format },
    matchId,
    teamId,
    playerId,
    strokes: cleanCard,
    ...picksSent,
    readCard,
    holes: cardHoles,
    firstHole: firstHoleForRound(stage),
    // These cards cannot say which match they had seen, so a new score never goes over a result somebody entered.
    over: match && { match, startedFrom: undefined, by: session.name },
    byPlayer: !isStaff,
    order: { from, writer: writerOf(session) },
  });
  // The match goes back, as the card does, to a screen that says what it read.
  const held = async (): Promise<Pick<TeamSaveAnswer, "match">> => (match && readCard !== undefined ? { match: await heldMatch(matchId) } : {});
  // Said where the press was, with the newer card, and nothing was written.
  if (!wrote.ok) return { ok: false, error: wrote.words, theirs: wrote.theirs, ...ordered(wrote), ...(wrote.wait ? { wait: wrote.wait } : {}), ...(await held()) };

  // Team match play: recompute the match from both sides' cards, so the same
  // resolveMatch that decides singles decides this too.
  if (match && wrote.then === "work") {
    const worked = await recomputeTeamMatch(eventId, match, stage.format, cardHoles, { name: session.name, playerId: await authorPlayerId(eventId, session), by: pressedBy(session), drew: concession }, { over: wrote.over });
    if (!worked) return { ok: false, error: RESULT_STANDS_MEANWHILE, ...ordered(wrote), mayHold: true, ...(await held()) };
  }

  await takeBackAwardsIfChanged(eventId, stageId, stood, SCORE_CORRECTED);
  const draw = await drawAgainIfClosed(eventId, stageId);
  await refresh(eventId);
  // The card as it stands goes back to a screen that says what it read: it may hold another phone's holes.
  return readCard === undefined ? { ok: true, ...drawForStaff(session, draw), ...ordered(wrote) } : { ok: true, stored: wrote.stored, ...drawForStaff(session, draw), ...ordered(wrote), ...(await held()) };
}

/** What a team card's save answers: the card as its row holds it, or, refused because it changed since it was read, the newer one. `mayHold`: not ok, and the club may hold it all the same (`notTaken`). `match`: the match as the club holds it (`heldAs`). */
type TeamSaveAnswer = { ok: boolean; error?: string; mayHold?: boolean; stored?: CardCell[]; theirs?: CardCell[]; match?: HeldMatch; wait?: RefusalMarks["wait"]; /** What it did to a knockout's draw, for staff alone (`drawForStaff`). */ said?: string } & OrderAnswer;

/**
 * Several team cards in ONE request — `saveScorecards`, for a side's cards,
 * for the same reason: a second request sent as the scorer leaves the screen
 * can be aborted, and its card lost. Each card goes through
 * `saveTeamScorecard`, guards and all.
 */
export async function saveTeamScorecards(
  cards: Array<{ teamId: string; playerId: string; matchId: string; strokes: (number | null)[]; pickedUp?: boolean[]; read?: CardCell[]; concession?: unknown; from?: unknown }>,
): Promise<TeamSaveAnswer[]> {
  const { eventId, session } = await requireScoreEntry();
  if (!Array.isArray(cards) || cards.length > MAX_CARDS_IN_ONE_SAVE) {
    return [{ ok: false, error: "Too many cards in one save." }];
  }
  const out: TeamSaveAnswer[] = [];
  for (const c of cards) {
    const teamId = typeof c?.teamId === "string" ? c.teamId : "";
    const playerId = typeof c?.playerId === "string" ? c.playerId : "";
    const matchId = typeof c?.matchId === "string" ? c.matchId : "";
    try {
      // Checked here as well as inside `saveTeamScorecard`: the ids arrived
      // through this door, so this door says whose they are. An empty player
      // is a shared-ball side's card, and an empty match a team stroke round.
      await assertEventTeam(eventId, teamId);
      if (playerId) await assertEventPlayer(eventId, playerId);
      if (matchId) await assertOwnMatch(session, eventId, matchId);
      out.push(
        await saveTeamScorecard(
          teamId,
          playerId,
          matchId,
          Array.isArray(c?.strokes) ? c.strokes : [],
          Array.isArray(c?.pickedUp) ? c.pickedUp : undefined,
          // As sent: one that is not a card is refused by the writer, never taken for a save that names none.
          c?.read,
          c?.concession,
          c?.from,
        ),
      );
    } catch (e) {
      out.push(notTaken(e, "not saved"));
    }
  }
  return out;
}

/* ── Score confirmation ───────────────────────────────────────────────── */

/**
 * Sign off a result.
 *
 * Who may do this depends on the tournament's approval setting:
 *   - `staff`   — organizers and assistants only.
 *   - `players` — either player *in that match*, or staff.
 *
 * Previously this only required a session, so any signed-in participant could
 * confirm any match in the event, including their own. Both the role and the
 * caller's presence in the specific match are now checked.
 */
/**
 * What confirming did, REPORTED rather than thrown.
 *
 * This threw for every refusal, and its one caller was
 * `startTransition(() => void confirmMatch(id))` — a discarded promise behind
 * an optimistic `setStatus(id, "confirmed")`. So a refusal painted the row
 * confirmed and vanished, which is the exact failure this function's own
 * comment records happening to team matches once before.
 *
 * Attestation made that far worse, because it added a SUCCESS that is not a
 * confirmation: under "everyone in the match" a valid signature leaves the
 * result pending, and the screen would have called that confirmed too.
 *
 * `audit-guards` already states the rule for the play surface — actions called
 * straight from a client component return their wording, because a thrown
 * error reaches the player as an unhandled server-action failure with nothing
 * to show. This is that kind of action.
 */
export type ConfirmResult =
  | { ok: true; status: "confirmed" | "pending"; outstanding: number }
  | { ok: false; error: string };

/** `seen` is the result the screen showed: what is signed is that one, or nothing (`match-started-from.ts`). */
export async function confirmMatch(matchId: string, seen: SeenResult): Promise<ConfirmResult> {
  matchId = oneId(matchId) ?? "";
  const session = await getSession();
  if (!session) throw new SignedOutOfScoring();
  const eventId = session.eventId;
  // First: the open event's own reasons, below, are about another event where the match is not in it.
  const gone = await matchNotHere(eventId, matchId);
  if (gone) return { ok: false, error: gone.message };
  const archived = await archiveRefusalFor(eventId, session.role === "player" ? "player" : "organizer");
  if (archived) return { ok: false, error: archived };
  const resultsClosed = await refuseScoreWriteIfCompleted(eventId, "confirm a result");
  if (resultsClosed) return { ok: false, error: resultsClosed };

  const [event, match] = await Promise.all([
    prisma.event.findUnique({ where: { id: eventId }, include: COURSE_REF }),
    prisma.match.findUnique({ where: { id: matchId } }),
  ]);
  if (!event || !match || match.eventId !== eventId) {
    return { ok: false, error: "That match is not in this tournament." };
  }

  const settings = settingsOf(event);
  const isStaff = session.role === "admin" || session.role === "assistant";

  if (!isStaff) {
    if (settings.scoreApproval === "staff") {
      return { ok: false, error: "An organizer approves scores for this tournament." };
    }
    /**
     * Player confirmation is peer review, and only of a match they played.
     *
     * "Played in" has two shapes. An individual match names its two players in
     * `playerAId` / `playerBId`; a TEAM match names two sides and leaves those
     * columns deliberately empty — `teams.ts` says so at the point of writing:
     * "the sides are teams, so the player columns stay empty".
     *
     * Reading only the player columns therefore asked `id: { in: ["", ""] }`
     * for every team match, found nobody, and told a player they could only
     * confirm a match they played in — about a match they had just played. Peer
     * confirmation was impossible for every four-ball and foursomes round in a
     * tournament whose own setting said players confirm.
     *
     * It failed silently too: the entry screen marks the row confirmed before
     * awaiting, and the throw is swallowed inside `startTransition`, so the
     * screen said "confirmed" while the row stayed pending.
     */
    const mine = await myPlayerIds(eventId, session.email);
    const sides = [match.teamAId, match.teamBId].filter(Boolean) as string[];
    const signer =
      [match.playerAId, match.playerBId].find((id) => !!id && mine.has(id)) ??
      (sides.length > 0 && mine.size > 0
        ? (
            await prisma.teamMember.findFirst({
              where: { playerId: { in: [...mine] }, teamId: { in: sides } },
              select: { playerId: true },
            })
          )?.playerId
        : undefined);
    if (!signer) return { ok: false, error: "You can only confirm a match you played in." };
    const unseen = await whyNotJudged(match, seen, "confirmed");
    if (unseen) return { ok: false, error: unseen };
    // A match still being played has no result to sign (`notFinishedToConfirm`, 27 Dec 2026): signed, it took no more holes.
    const unfinished = notFinishedToConfirm(match, (await matchStartsFor(eventId))(match).startHole, false);
    if (unfinished) return { ok: false, error: unfinished };

    /**
     * THE CLUB'S ATTESTATION RULE, WHICH USED TO BE IGNORED.
     *
     * `attestBy` offers one playing partner, someone from the other side, or
     * everyone in the match — and this function confirmed on the first
     * signature whichever was chosen, because a single `confirmedById` cannot
     * express the third. An organizer who picked the strictest option, on a
     * result they expected to be argued about, got the fastest one.
     *
     * The decision lives in services/attestation.ts so the round-code surface
     * and anything written later cannot answer it differently.
     */
    const outcome = attestMatch(
      await matchSidesOf(match),
      match,
      signer,
      ruleFrom(settings.attestBy),
      // Players approve here (staff approval returned above).
      "confirm",
    );
    if (!outcome.ok) return { ok: false, error: outcome.error };

    // The result that was signed, and the signatures beside it: one that changed since is not this player's word.
    const signed = await prisma.match.updateMany({
      // And who was recorded as not there, as read: "neither side came" is done by that column alone, so one put back in
      // between is not signed with nothing on it (`notFinishedToConfirm` read it; `asRead` does not hold it).
      where: { id: matchId, eventId, ...asRead(match), absentSide: match.absentSide, attestedBy: match.attestedBy },
      data: {
        scoreStatus: outcome.status,
        attestedBy: JSON.stringify(outcome.attestedBy),
        // Signed, it is this result and no other: what was kept under its scores ends (`domain/entry-under.ts`). A concession
        // beneath ends when the result is approved, so not while others have still to sign.
        under: outcome.status === "confirmed" ? "" : await concessionThroughAPress(matchId, match),
        // Named only once the result is actually confirmed. Recording a
        // signatory on a card still waiting for two more would put a name
        // against a result nobody has agreed yet.
        ...(outcome.status === "confirmed"
          ? { confirmedById: session.accountId || null, confirmedBy: session.name }
          : {}),
      },
    });
    if (signed.count === 0) {
      if (!(await judgedMeanwhile(match, "confirmed"))) return { ok: false, error: MATCH_CHANGED_ELSEWHERE };
      return { ok: true, status: "confirmed", outstanding: 0 };
    }
    await logAudit(
      eventId,
      "confirm",
      outcome.status === "confirmed"
        ? `Confirmed by ${session.name}`
        : `Signed by ${session.name}; ${outcome.outstanding.length} still to sign`,
      { matchId },
    );
    if (match.scoreStatus === "disputed") await drawAgainIfClosed(eventId, match.stageId);
    await refresh();
    return { ok: true, status: outcome.status, outstanding: outcome.outstanding.length };
  }

  const unseen = await whyNotJudged(match, seen, "confirmed");
  if (unseen) return { ok: false, error: unseen };
  // The same at the desk, with the way out: a concession, or the final result (`notFinishedToConfirm`).
  const unfinished = notFinishedToConfirm(match, (await matchStartsFor(eventId))(match).startHole, true);
  if (unfinished) return { ok: false, error: unfinished };
  const approved = await prisma.match.updateMany({
    // The absence as read, too: a match put back between the read and this write has no result, and is not confirmed.
    where: { id: matchId, eventId, ...asRead(match), absentSide: match.absentSide },
    data: { scoreStatus: "confirmed", under: "", confirmedById: session.accountId || null, confirmedBy: session.name },
  });
  if (approved.count === 0) {
    if (!(await judgedMeanwhile(match, "confirmed"))) return { ok: false, error: MATCH_CHANGED_ELSEWHERE };
    return { ok: true, status: "confirmed", outstanding: 0 };
  }
  await logAudit(eventId, "confirm", "Approved by organizer", { matchId });
  // A result that was in dispute counts again.
  if (match.scoreStatus === "disputed") await drawAgainIfClosed(eventId, match.stageId);
  await refresh();
  return { ok: true, status: "confirmed", outstanding: 0 };
}

export interface BatchApproval {
  ok: boolean;
  confirmed: number;
  /** The matches this press signed off. */
  approved: string[];
  /** The rest of the ones sent, each with why. */
  left: LeftOut[];
  error?: string;
}

/**
 * Approve a batch of finished matches at once.
 *
 * Organizers only, deliberately — unlike confirmMatch, which a player may call
 * for a match they played. Peer confirmation is a person vouching for a card
 * they were standing next to; there is no version of that which applies to
 * eleven cards in one tap, so this is not offered to players at all rather
 * than offered and then filtered down to the one match they could have signed.
 *
 * Written as one updateMany scoped to the event and to the matches that are
 * actually waiting. That scoping is the whole security of it: ids arrive from
 * the browser, and a match belonging to another tournament simply is not in
 * the `where`, so it cannot be touched however it got into the list.
 *
 * Already-confirmed and disputed matches are excluded rather than refused. A
 * card that was confirmed while the organizer was reading the screen is not an
 * error worth failing the batch over — and a disputed one is precisely what
 * must not be swept up by a bulk approve.
 *
 * AND EACH IS APPROVED AS THE LIST SHOWED IT (19 Dec 2026). Each comes with the result on the screen; one whose result has
 * changed since is left waiting. The answer says which were approved and why each of the others was not: the screen marked
 * every match it had sent as signed off, whatever had become of it here. A list that says of none what it showed comes from a
 * page drawn before this, which would have said they were all signed off already: refused, and told to reload.
 *
 * AND ONLY THE ONES THAT ARE OVER (27 Dec 2026). A match still being played has no result to confirm (`notFinishedToConfirm`): it
 * is left out and named, and the finished ones beside it are approved.
 */
export async function confirmMatches(shown: ShownResult[]): Promise<BatchApproval> {
  const refused = (error: string): BatchApproval => ({ ok: false, confirmed: 0, approved: [], left: [], error });
  const press = await sessionOrRefusal();
  if ("refused" in press) return refused(press.refused);
  const { session } = press;
  if (!session) return refused("Not authenticated.");
  if (session.role !== "admin" && session.role !== "assistant") return refused("An organizer approves scores.");
  const eventId = session.eventId;
  const archived = await archiveRefusalFor(eventId);
  if (archived) return refused(archived);
  const resultsClosed = await refuseScoreWriteIfCompleted(eventId, "approve results");
  if (resultsClosed) return refused(resultsClosed);

  const sent = shownMatches(shown);
  if (sent.size > 0 && ![...sent.values()].some(saysWhatItWasShown)) return refused(APPROVED_FROM_AN_OLDER_PAGE);
  const here = await prisma.match.findMany({
    where: { id: { in: [...sent.keys()] }, eventId },
    select: { id: true, stageId: true, playerAId: true, playerBId: true, teamAId: true, teamBId: true, absentSide: true, ...MATCH_STANDS },
  });
  const startOf = await matchStartsFor(eventId);
  const waiting = here.filter((m) => sawThisResult(sent.get(m.id), m) && notFinishedToConfirm(m, startOf(m).startHole, true) === null);
  const signed = await prisma.match.updateManyAndReturn({
    where: {
      // Beside the eventId that bounds them, so `audit-idor.test.ts` reads both in one clause. An empty list updates nothing.
      id: { in: waiting.map((m) => m.id) },
      eventId,
      // Not "everything selected": only what is genuinely awaiting a decision.
      scoreStatus: { notIn: ["confirmed", "auto-confirmed", "disputed"] },
      // And each as it was just read: one entered again in between is left waiting.
      // The absence included: it alone makes "neither side came" a result (`notFinishedToConfirm`).
      OR: waiting.map((m) => ({ id: m.id, ...asRead(m), absentSide: m.absentSide })),
    },
    data: { scoreStatus: "confirmed", under: "", confirmedById: session.accountId || null, confirmedBy: session.name },
    select: { id: true },
  });
  const approved = signed.map((m) => m.id);

  if (approved.length > 0) {
    // One audit line for the batch, not one per match. The question this log
    // answers is "who signed these off and when", and 48 identical rows a
    // second apart buries that rather than recording it.
    await logAudit(eventId, "confirm-batch", `Approved ${approved.length} results by organizer`);
    await refresh();
  }
  const left = await whyLeftOut(eventId, [...sent.keys()].filter((id) => !approved.includes(id)), sent);
  return { ok: true, confirmed: approved.length, approved, left };
}

/**
 * Flag a result as wrong.
 *
 * FOR THE PLAYERS IN THE MATCH, AND THE COMMITTEE (ruling of 2026-10-11).
 *
 * This read "open to anyone in the event — a disputed score blocks
 * confirmation rather than changing anything, so the permissive side is the
 * safe one". It is not safe: any entrant could mark any match disputed — a
 * pair two groups away, a final they were not in — and a disputed result
 * holds up the whole tournament's finish; it also took a result the committee
 * had already confirmed back out of "confirmed". The screen has only ever
 * offered Dispute on a player's own match, before it is confirmed. Found by
 * the every-action sweep's member, signed in to a tournament with matches.
 *
 * In match play a result is the two sides' business and then the committee's
 * (Rule 20.1b): somebody outside the match who knows something tells the
 * committee, and once the committee has confirmed a result a player asks them
 * to reopen it — `reopenMatch`, which is theirs alone.
 *
 * A match still being played has no result to dispute (19 Dec 2026): marked disputed, it held the round open and took no
 * more holes from either phone.
 *
 * `seen` is the result the screen showed: one entered since is not the one being called wrong (`match-started-from.ts`).
 */
export async function disputeMatch(matchId: string, seen: SeenResult): Promise<{ ok: boolean; error?: string }> {
  matchId = oneId(matchId) ?? "";
  const session = await getSession();
  if (!session) throw new SignedOutOfScoring();
  const eventId = session.eventId;
  // First: the open event's own reasons, below, are about another event where the match is not in it.
  const gone = await matchNotHere(eventId, matchId);
  if (gone) return { ok: false, error: gone.message };
  const archived = await archiveRefusalFor(eventId, session.role === "player" ? "player" : "organizer");
  if (archived) return { ok: false, error: archived };
  const resultsClosed = await refuseScoreWriteIfCompleted(eventId, "dispute a result");
  if (resultsClosed) return { ok: false, error: resultsClosed };
  const match = await prisma.match.findFirst({
    where: { id: matchId, eventId },
    select: { id: true, eventId: true, stageId: true, playerAId: true, playerBId: true, teamAId: true, teamBId: true, absentSide: true, scoredAt: true, ...MATCH_STANDS },
  });
  if (!match) return { ok: false, error: "That match isn't in this tournament." };
  if (session.role === "player") {
    if (!(await playsInMatch(eventId, session.email, match))) {
      return { ok: false, error: "Only the players in a match, or the committee, can dispute its result." };
    }
    // The EFFECTIVE status, as `clearMatch` reads it: a result left a day where
    // players approve is confirmed while its column still says "pending"
    // (`an-auto-confirmed-result-is-not-disputed-by-a-player.audit.test.ts`).
    const event = await prisma.event.findUnique({ where: { id: eventId } });
    const status = effectiveScoreStatus(match, event ? allowsAutoConfirm(settingsOf(event)) : false);
    if (status === "confirmed" || status === "auto-confirmed") {
      return { ok: false, error: "That result has been confirmed. Ask the organizer to reopen it." };
    }
  }
  if (!storedMatchIsOver(match, (await matchStartsFor(eventId))(match).startHole)) return { ok: false, error: NOT_FINISHED_TO_DISPUTE };
  const unseen = await whyNotJudged(match, seen, "disputed");
  if (unseen) return { ok: false, error: unseen };
  const moved = await prisma.match.updateMany({
    where: { id: matchId, eventId, ...asRead(match) },
    data: { scoreStatus: "disputed", under: await concessionThroughAPress(matchId, match) },
  });
  // Only what happened is on the record.
  if (moved.count === 0) return (await judgedMeanwhile(match, "disputed")) ? { ok: true } : { ok: false, error: MATCH_CHANGED_ELSEWHERE };
  await logAudit(eventId, "dispute", "Result disputed", { matchId });
  await refresh();
  return { ok: true };
}

/**
 * Organizer override: reopen a match for re-scoring; logged to the audit trail.
 *
 * Organizer-only, unlike the rest of score entry. This is the one action that
 * undoes an approval, and under staff sign-off the whole point is that an
 * organizer stands behind the number — an assistant reversing that quietly
 * would hollow the guarantee out.
 */
export async function reopenMatch(matchId: string): Promise<{ ok: boolean; error?: string }> {
  matchId = oneId(matchId) ?? "";
  const eventId = await requireAdminEvent();
  const resultsClosed = await refuseScoreWriteIfCompleted(eventId, "reopen a result");
  if (resultsClosed) return { ok: false, error: resultsClosed };
  const match = await prisma.match.findFirst({ where: { id: matchId, eventId }, select: { stageId: true, absentSide: true, scoredAt: true, ...MATCH_STANDS } });
  if (!match) return { ok: false, error: "That match isn't in this tournament." };
  // Approved, by a person or by the clock, there is none left to keep: the score put right after this brings nothing back.
  const under = await concessionThroughAPress(matchId, match);
  const back = await takeBackAwardsWith(eventId, MATCH_REOPENED, async (tx) => {
    const moved = await tx.match.updateMany({
      where: { id: matchId, eventId, ...asRead(match) },
      data: { scoreStatus: "pending", under, scoredAt: new Date(), confirmedById: null, confirmedBy: "" },
    });
    // As `disputeMatch`: nothing reopened, nothing recorded, and no award taken back.
    if (moved.count === 0) return { ok: false, error: MATCH_CHANGED_ELSEWHERE };
  });
  if (!back.ok) return back;
  await logAudit(eventId, "reopen", "Organizer reopened the scorecard", { matchId });
  // A result that was in dispute counts again.
  if (match.scoreStatus === "disputed") await drawAgainIfClosed(eventId, match.stageId);
  await refresh();
  return { ok: true };
}

/* ── Bracket ──────────────────────────────────────────────────────────── */

/**
 * `seen`: the two players the page drew at that place (n14, 23 Dec 2026). A press with none, or with a pair that cannot
 * be read, is from a page that does not say which tie it was for, and is refused as out of date (7-b): taken on whoever
 * holds the place now, it was how "Ann won" on Ann v Dee was recorded as Ann beating Cal.
 *
 * `showed`: the winner the page showed on that tie, a player or "" for nobody (24 Dec 2026). It says which press this is, so it is
 * never read off the result that happens to be in: named by a page that showed nobody, a player is a first result; the winner it
 * showed, named again, is a take-back; the other player is a change. Each is taken only while that is still the result that is in,
 * asked under the event's lock (`asThePageShowed`), and a press that does not say is out of date too.
 */
export async function setBracketWinner(key: string, winnerId: string, seen?: readonly string[], showed?: string): Promise<{ ok: boolean; error?: string; /** What this press did to the rest of the draw, where it was owed a check and was made again (`TieRecorded`). */ draw?: string; /** What a player's report said that this result answered (`reportAnswered`). */ report?: string }> {
  const eventId = await requireStaffEvent();
  // A completed knockout's result is final: the champion cannot be changed or cleared (that would reopen the draw). Reopen is the way out.
  const resultsClosed = await refuseScoreWriteIfCompleted(eventId, "change a tie's result");
  if (resultsClosed) return { ok: false, error: resultsClosed };
  /**
   * THE WINNER OF A TIE IS ONE OF THE TWO PLAYERS IN IT (2026-10-11).
   *
   * This took any key and any id. The screen only ever sends a tie's own two
   * players, but a `"use server"` export is called with whatever the caller
   * likes: a bracket could be given a winner from another club's tournament —
   * whose name the draw would then print — or a result for a tie the draw
   * does not have (found by the every-action sweep). A player's own REPORT
   * has been held to this since it was written (`tieReportRefusal`), and
   * `matrix.test.ts` asserts it of every bracket; the organizer's door was
   * the one that never asked.
   */
  if (typeof key !== "string" || typeof winnerId !== "string") return { ok: false, error: "Choose who won the tie." };
  const state = await loadEventState(eventId);
  const tie = state ? tieByKey(bracketDraws(state.brackets), key) : null;
  if (!tie) return { ok: false, error: "That tie isn't in the draw." };
  if (tie.match.a.playerId !== winnerId && tie.match.b.playerId !== winnerId) {
    return { ok: false, error: "The winner of a tie is one of the two players in it." };
  }
  const shown = cleanShowed(showed);
  // Taking a result back is always allowed; recording one needs both players
  // (`tieNotReady` — the same rule a player's report is held to). A pairs knockout not published yet takes none
  // (`pairsDrawRefusal`), and a take-back is never asked it.
  const notReady = shown && shown === winnerId ? null : (pairsDrawRefusal(state!) ?? tieNotReady(tie.match));
  if (notReady) return { ok: false, error: notReady };
  const sides = cleanSeen(seen);
  if (sides === null || sides === "bad" || shown === null) return { ok: false, error: outOfDateWords("press") };
  const { clearTieResult, drawChangedWords, recordTieUnderLock, syncThirdPlace, tieAsSeenUnderLock, tieRoundWords, writeBracketWinner } =
    await import("@/lib/services/knockout-result");
  // The tie the page drew is still at that place (Q2): asked here, and again under the event's lock before any write.
  if (!tieStillHolds(tie.match, sides)) return { ok: false, error: drawChangedWords({ a: tie.match.a.name, b: tie.match.b.name }) };

  if (shown === "") {
    // The first result on the tie: under the event's lock, on the tie the page drew (`tieWriteUnderLock`).
    const written = await recordTieUnderLock({
      eventId, key, winnerId, result: undefined, seen: sides, pressed: { press: "winner", winnerId, showed: "" }, actor: await actorName(), own: null,
    });
    if (!written.ok) return { ok: false, error: written.error };
    // A colleague had recorded the same winner: it is so, nothing was written, and the draw that shows it is sent.
    if (written.does === "record") {
      // A tie decided today is a day of play (`playDayOf`): the knockout reads Live on it, and Between rounds on the days between.
      await markKnockoutScoreDay(eventId);
      // Every press on the draw is on the record: who (the actor), when, and from what to what.
      const now = resultLine(tieRoundWords(written.state, key), { ...written.tie.match, winnerId });
      await logAudit(eventId, "knockout.result", `${now}, recorded on the draw (it had no result)`);
    }
    await refresh();
    if (written.report) return { ok: true, report: written.report, ...(written.draw ? { draw: written.draw } : {}) };
    return written.draw ? { ok: true, draw: written.draw } : { ok: true };
  }

  // The page showed a winner: taken back where the same one is named, changed where the other is. The line for the record is written
  // from the result as it is read under the lock; "" where nothing was written.
  const line = { action: "", detail: "", soAlready: false };
  const back = await takeBackAwardsWith(eventId, TIE_TAKEN_BACK, async (tx) => {
    // A result its winner has played on from is not changed or taken back here:
    // the later result would leave the draw without a word (cut 3, 2026-11-14).
    // The one rule, asked by Undo on Score entry too (`undoTieResult`), inside this read (`resultHeldBecause`).
    const asSeen = await tieAsSeenUnderLock(tx, { eventId, key, seen: sides, pressed: { press: "winner", winnerId, showed: shown } });
    if (!asSeen.ok) return { ok: false, error: asSeen.error };
    // Answered below, as yes: ended here, so that no award is taken back for a press that changes nothing.
    if (asSeen.does === "in already") {
      line.soAlready = true;
      return { ok: false, error: "" };
    }
    const round = tieRoundWords(asSeen.state, key);
    const m = asSeen.tie.match;
    const was = `${resultLine(round, m)}${marginWords(asSeen.margin)}`;
    if (asSeen.does === "take back") {
      // The one delete, which re-opens a draw left with no results (`clearTieResult`).
      await clearTieResult(eventId, key, tx);
      line.action = "knockout.undo";
      line.detail = `${was}: taken back on the draw`;
    } else {
      // A CHANGED winner does not inherit the margin: "3&2" was the other player's,
      // and "B beat A 3&2" would be a false result (review of #1143). Recorded
      // afresh it has none until the committee types one.
      await writeBracketWinner(tx, { eventId, key, winnerId, result: "", players: asSeen.players });
      line.action = "knockout.result";
      line.detail = `${resultLine(round, { ...m, winnerId })}, changed on the draw (was: ${was})`;
    }
    // Whatever a player reported for this tie, staff have now answered it themselves. Behind the lock, so a report filed
    // on the tie once it is free again is not taken off with it.
    await tx.bracketReport.deleteMany({ where: { eventId, key } });
  });
  if (!back.ok && !line.soAlready) return back;
  if (line.action) {
    if (line.action === "knockout.result") await markKnockoutScoreDay(eventId);
    await logAudit(eventId, line.action, line.detail);
    // A play-off for third not yet played follows the semi-finals it is made from.
    await syncThirdPlace(eventId);
  }
  await refresh();
  return { ok: true };
}

/**
 * Who is in a published knockout may have changed by the Committee's own act: with nothing played, draw it again
 * (`keepPublishedDraw`), on a transaction of its own that locks the event first (`askTheDrawAgain`, n14).
 */
async function drawAgain(eventId: string): Promise<DrawAsked> {
  const { askTheDrawAgain } = await import("@/lib/services/knockout-result");
  return askTheDrawAgain(eventId);
}

/**
 * The same, after a score is changed in a round the Committee has already closed (`knockout-result.ts`): the words; "" where the draw
 * was asked and there is nothing to tell; null where nobody asked it.
 */
async function drawAgainIfClosed(eventId: string, stageId: string): Promise<string | null> {
  const { drawAgainIfClosed: ask } = await import("@/lib/services/knockout-result");
  const draw = { answered: false };
  const said = await ask(eventId, stageId, "desk", () => {
    draw.answered = true;
  });
  return said || (draw.answered ? "" : null);
}

/**
 * What a save did to the draw, on its answer, for the Committee who pressed: a player's own save never carries it, by any field. `said` is
 * the words; "" says that the draw was asked and has none, so a screen that sent several cards in one press can take back "could not
 * be checked" (`drawSaidInOnePress`). No `said` at all: it was not asked.
 */
function drawForStaff(session: { role: string }, said: string | null): { said?: string } {
  return said !== null && session.role !== "player" ? { said } : {};
}

/**
 * The Committee saved what is already there. Nothing is written; but the draw may be owed a check from the save before, so it is asked,
 * and nobody is told to press Save for it (Golf Product Lead, 24 Dec 2026). A player sending the same again has changed nothing, and
 * asks nothing.
 */
async function savedAgain(session: { role: string }, eventId: string, stageId: string): Promise<{ said?: string }> {
  if (session.role === "player") return {};
  const said = await drawAgainIfClosed(eventId, stageId);
  await refresh(eventId);
  return drawForStaff(session, said);
}

/** The draw asked after a press that set, moved or made a cut: told where it could not be asked (`knockout-result.ts`, F3). */
async function drawAgainAfterACut(eventId: string, stageId: string): Promise<string> {
  const { drawAgainAfterACut: ask } = await import("@/lib/services/knockout-result");
  return ask(eventId, stageId);
}

/**
 * Every margin a press says its box showed, the newest first (`seenOf`, the boundary check every seen door has), each as the club keeps
 * one; null where it says nothing that can be read. "None" is said ("") and is not the same. Never an empty list: to `judgePress` that
 * is nothing to compare, and it would store the margin.
 */
function marginsSeen(seen: unknown): readonly [string, ...string[]] | null {
  const [newest, ...before] = seenOf(seen) ?? [];
  if (typeof newest?.result !== "string") return null;
  return [cleanMargin(newest.result), ...before.flatMap((record) => (typeof record.result === "string" ? [cleanMargin(record.result)] : []))];
}

/**
 * The margin of a tie's result ("3&2"), typed beside the winner the screen shows (Golf Product Lead, 24 Dec 2026, seventeenth sheet). It
 * answers yes only when the club holds what was typed: the screen believes a yes and says "Saved" (`useTypedBoxes`).
 *
 * `seen.saw`: the margin its box showed when the typing began, "" for none; after an answer that never came, a list, the newest first
 * (D19-UNTOUCHED-BOX, `domain/seen-figure.ts`). A press that does not say is refused HERE, where the other seen doors store one: a margin
 * put over a colleague's unread is the fault this door is asked about.
 *
 * THE FIRST THAT APPLIES IS THE ANSWER, and all but the first are asked once the event is held:
 *   1. completed, asked before and again under the lock, or a margin that waited while a colleague pressed Complete would be written on a
 *      result that is final;
 *   2. the press does not say what it saw, or beside whom;
 *   3. nobody played that tie: a bye, or a flight's only player (`tieHadNoMatch`);
 *   4. the winner, then 5. the margin, by the check every press on a tie asks (`asThePageShowed`): a margin is one player's win, and one
 *      typed for a winner since changed or taken back would be a false result. A margin changed since is refused once, and goes back in
 *      `changed` for the box to show; the one that is in, typed again, is a yes that writes nothing.
 */
export async function setBracketResult(
  key: string,
  result: string,
  winnerId: string,
  seen: { saw: Saw | undefined },
): Promise<{ ok: boolean; error?: string; changed?: { result: string } }> {
  const eventId = await requireStaffEvent();
  const resultsClosed = await refuseScoreWriteIfCompleted(eventId, "change a tie's result");
  if (resultsClosed) return { ok: false, error: resultsClosed };
  // Strings, whatever a request sends: an object here would be a filter of its own. Judged below, after Completed.
  const [tie, winner, sawList] = [String(key), cleanShowed(winnerId), marginsSeen(seen)];
  const now = cleanMargin(result);
  const { tieRoundWords, tieStands } = await import("@/lib/services/knockout-result");
  const kept = await refusedIfBusy(
    () =>
      prisma.$transaction(
        async (tx): Promise<{ ok: true; round: string; was: string; wrote: boolean } | { ok: false; error: string; changed?: { result: string } }> => {
          await lockEventFirst(tx, eventId);
          const closedNow = await refuseScoreWriteIfCompleted(eventId, "change a tie's result", tx);
          if (closedNow) return { ok: false, error: closedNow };
          if (winner === null || sawList === null) return { ok: false, error: outOfDateWords("press") };
          const state = await loadEventStateUncached(eventId, undefined, tx);
          const m = state ? tieByKey(bracketDraws(state.brackets), tie)?.match : undefined;
          if (m && tieHadNoMatch(m)) return { ok: false, error: NOBODY_PLAYED_THAT_TIE };
          const before = await tx.bracketWinner.findFirst({ where: { eventId, key: tie, winnerId: winner }, select: { result: true } });
          // As its box draws it, or a margin with a space beside it could never be the one a page showed.
          const held = cleanMargin(before?.result);
          // With no row of that winner there is no result of hers for a margin to be of, whatever the draw reads.
          const stood = m && before ? tieStands(m) : { now: "", stands: "" };
          const asked = asThePageShowed({ ...stood, margin: held }, { press: "margin", showed: winner, seen: sawList, typed: now });
          if (!asked.ok) return asked;
          const wrote = asked.does === "change";
          if (wrote) await tx.bracketWinner.updateMany({ where: { eventId, key: tie, winnerId: winner }, data: { result: now } });
          const round = state ? tieRoundWords(state, tie) : "";
          return { ok: true, round: round || "A knockout tie", was: held, wrote };
        },
        { maxWait: 5_000, timeout: 15_000 },
      ),
    EVENT_BUSY_REFUSAL,
  );
  // A margin is part of the result, so changing it is on the record too (review of
  // #1143, F2): who, when, and from what to what. Nothing changed, nothing written.
  if (kept.ok && kept.wrote) {
    // Worded "was … now …": the sweeps that read source take `from "…"` for an import.
    await logAudit(eventId, "knockout.margin", `${kept.round}: the result's margin was ${kept.was || "none"}, now ${now || "none"}, changed on the draw`);
  }
  // Told no as well: the draw it was typed over is then the one that is in.
  await refresh();
  return kept.ok ? { ok: true } : kept;
}

/** How a knockout tie was settled, as the "To play" list offers it. */
const TIE_SETTLED = { played: "", conceded: "conceded", walkover: "W/O", withdrawn: "withdrew" } as const;

/**
 * A KNOCKOUT RESULT FROM THE "TO PLAY" LIST — saved by the TIE, never by its
 * place (the panel, 2026-10-23).
 *
 * The list names a tie by its key AND its two players. A key is a place in the
 * draw, and a place can hold somebody else by the time the press lands — a
 * result taken back above it, a second secretary — so the two players must
 * still be the ones in it, or nothing is written and the screen is told why.
 * The winner, how it was settled (played, with its margin; conceded; a
 * walkover; withdrawn) and the margin go in one write, and the answer names
 * the round and both players, so the secretary reads back what was recorded.
 * `showed`: the winner the list showed on that tie, which is nobody ("") on every
 * tie it offers. A result in by then stands, and the refusal says whose it is; so
 * is the SAME winner refused, because this margin was not recorded.
 * `draw`: that this press found the draw owed a check and made it again, with
 * this tie still in it (`TieRecorded`). `report`: what a player's report said
 * that this result answered, for the screen to say after `said`.
 */
export async function recordTieResult(input: {
  key: string;
  players: string[];
  winnerId: string;
  how: string;
  margin?: string;
  showed?: string;
}): Promise<{ ok: boolean; error?: string; said?: string; draw?: string; report?: string }> {
  const eventId = await requireStaffEvent();
  const resultsClosed = await refuseScoreWriteIfCompleted(eventId, "record a tie's result");
  if (resultsClosed) return { ok: false, error: resultsClosed };
  const { key, players, winnerId, how } = input ?? ({} as typeof input);
  if (typeof key !== "string" || typeof winnerId !== "string" || !Array.isArray(players) || players.length !== 2) {
    return { ok: false, error: "Choose who won the tie." };
  }
  if (!Object.prototype.hasOwnProperty.call(TIE_SETTLED, how)) return { ok: false, error: "Say how the tie was settled." };
  const sides = cleanSeen(players);
  const showed = cleanShowed(input.showed);
  if (sides === null || sides === "bad" || showed === null) return { ok: false, error: outOfDateWords("press") };

  const settled = TIE_SETTLED[how as keyof typeof TIE_SETTLED];
  const result = how === "played" ? cleanMargin(input.margin) : settled;
  // Every check of the tie is asked under the event's lock, on the draw a close or a correction waiting on it cannot
  // move (`tieWriteUnderLock`, n14): the place, not an unpublished pairs knockout, both players known, the two this list
  // drew, the winner, no result in that it did not show.
  const { recordTieUnderLock } = await import("@/lib/services/knockout-result");
  const written = await recordTieUnderLock({ eventId, key, winnerId, result, seen: sides, pressed: { press: "first", showed }, actor: await actorName(), own: null });
  if (!written.ok) return { ok: false, error: written.error };
  const { tie } = written;
  const m = tie.match;
  await markKnockoutScoreDay(eventId);
  const { drawRoundWords } = await import("@/lib/domain/knockout-ties");
  const round = drawRoundWords(tie.draw, tie.round);
  const said = `${resultLine(round, { a: m.a, b: m.b, winnerId })}${marginWords(result)}`;
  // Said as what happened, from what to what: the screen that pressed it is not
  // known here (To play on the Bracket, or Score entry's list), and it is only
  // ever recorded on a tie with no result (refused above otherwise).
  await logAudit(eventId, "knockout.result", `${said}, recorded (it had no result)`);
  await refresh();
  if (written.report) return { ok: true, said, report: written.report, ...(written.draw ? { draw: written.draw } : {}) };
  return written.draw ? { ok: true, said, draw: written.draw } : { ok: true, said };
}

/**
 * THE PLAY-BY DATE OF EACH ROUND OF A KNOCKOUT, set on the Bracket screen (the
 * panel, 2026-10-23). Running the event, not setup: open after launch, like
 * any round's dates. Staff, for the knockout round of this tournament only.
 */
export async function setKnockoutPlayBy(stageId: string, dates: Record<string, string>): Promise<{ ok: boolean; error?: string }> {
  const eventId = await requireStaffEvent();
  if (typeof stageId !== "string") return { ok: false, error: "That round isn't a knockout in this tournament." };
  const stage = await prisma.stage.findFirst({ where: { id: stageId, eventId }, select: { id: true, type: true } });
  if (!stage || !isKnockoutRound(stage.type)) return { ok: false, error: "That round isn't a knockout in this tournament." };
  // A day like the round's own: open while it runs, refused once the event is completed.
  const dayRefused = await roundRefusal(eventId, stageId, { kind: "day" });
  if (dayRefused) return { ok: false, error: dayRefused };
  const clean = cleanPlayBy(dates);
  if (!clean.ok) return { ok: false, error: clean.error };
  await prisma.stage.updateMany({ where: { id: stageId, eventId }, data: { knockoutPlayBy: clean.json } });
  await logAudit(eventId, "knockout.play-by", `Play-by dates for the knockout ${clean.json ? `set: ${clean.json}` : "cleared"}`);
  await refresh();
  return { ok: true };
}

/**
 * A PLAYER REPORTS THEIR KNOCKOUT TIE (Ajay, 2026-09-28: "player may enter it
 * but organizer/club needs to approve it").
 *
 * This files a REQUEST, never a result: it writes a `BracketReport` row, which
 * nothing that ranks, advances or crowns reads. Staff approve it on the Bracket
 * screen and only then does the draw move. Either player may report, and a
 * second report of the same tie replaces the first — the organizer sees one
 * question per tie, with the latest answer.
 */
export async function reportBracketResult(
  key: string,
  winnerId: string,
  result: string,
  seen?: readonly string[],
): Promise<{ ok: boolean; error?: string }> {
  const press = await sessionOrRefusal();
  if ("refused" in press) return { ok: false, error: press.refused };
  const { session } = press;
  if (!session) return { ok: false, error: "Your session expired. Sign in again." };
  const eventId = session.eventId;
  const resultsClosed = await refuseScoreWriteIfCompleted(eventId, "report a result");
  if (resultsClosed) return { ok: false, error: resultsClosed };
  if (typeof key !== "string" || typeof winnerId !== "string") {
    return { ok: false, error: "Choose who won the tie." };
  }
  // A draw nobody has launched is not being played yet — the same rule as a card.
  const notStarted = await playRefusedBecause(eventId);
  if (notStarted) return { ok: false, error: notStarted };
  // Nor one paused in a lapsed club's archive.
  const archived = await archiveRefusalFor(eventId, "player");
  if (archived) return { ok: false, error: archived };
  // The two players the page drew (n14): a report that does not say which tie it was for is not taken (7-b), and
  // nothing is written, as the door cannot say whose tie it was.
  const sides = cleanSeen(seen);
  if (sides === null || sides === "bad") return { ok: false, error: outOfDateWords("report") };

  const mine = await myPlayerIds(eventId, session.email);
  const margin = cleanMargin(result);
  // Every check of the tie, and the report's row, under the event's lock (`fileTieReportUnderLock`, 5.2).
  // Its line on Recent changes too, in the same write.
  const { fileTieReportUnderLock } = await import("@/lib/services/knockout-result");
  const filed = await fileTieReportUnderLock({ eventId, key, winnerId, result: margin, seen: sides, reporterIds: mine, actor: session.name || "system", at: new Date() });
  if (!filed.ok) return { ok: false, error: filed.error };
  await refresh();
  return { ok: true };
}

/**
 * Staff approve a player's report: the result is recorded exactly as if they
 * had clicked the winner themselves, margin included.
 *
 * The tie is checked again rather than trusted, and under the event's lock (`approveTieReportUnderLock`, n14): between
 * the report and the approval an organizer may have recorded a result by hand, or a close or a corrected card may have
 * made the draw again, and a report is recorded only on the tie it was filed on. One whose tie has changed is set
 * aside, on the record, and nothing is recorded (Q2, Q4). `draw` as at the other two doors (`TieRecorded`).
 *
 * `showed`: the report the page showed (`reportShown`; 24 Dec 2026). A tie holds one report and the other player's is written over
 * it, so a press on the first recorded the second, and the desk was told the first one's winner goes through. It is recorded only while
 * it is the one that waits. `winnerId`, on a yes: whom the club recorded, for the screen to name.
 */
export async function approveBracketReport(key: string, showed?: ReportShown): Promise<{ ok: boolean; error?: string; winnerId?: string; draw?: string }> {
  const eventId = await requireStaffEvent();
  const resultsClosed = await refuseScoreWriteIfCompleted(eventId, "approve a reported result");
  if (resultsClosed) return { ok: false, error: resultsClosed };
  if (typeof key !== "string") return { ok: false, error: "That report has already been dealt with." };
  const report = cleanReportShowed(showed);
  if (report === null) return { ok: false, error: outOfDateWords("press") };
  const { approveTieReportUnderLock } = await import("@/lib/services/knockout-result");
  const approved = await approveTieReportUnderLock({ eventId, key, showed: report, actor: await actorName() });
  if (!approved.ok) {
    // Another report waits now: the page keeps the one it showed until somebody reloads it, or a second press would approve one unread.
    if (!approved.changed) await refresh();
    return { ok: false, error: approved.error };
  }
  const m = approved.tie.match;
  await markKnockoutScoreDay(eventId);
  const winner = m.a.playerId === approved.winnerId ? m.a.name : m.b.name;
  const loser = m.a.playerId === approved.winnerId ? m.b.name : m.a.name;
  await logAudit(
    eventId,
    "knockout.approve",
    `${approved.tie.round}: ${winner} beat ${loser}${approved.result ? ` ${approved.result}` : ""} — approved, as reported by ${approved.reportedBy}`,
  );
  await refresh();
  return { ok: true, winnerId: approved.winnerId, ...(approved.draw ? { draw: approved.draw } : {}) };
}

/**
 * Staff set a player's report aside (the press "Turn down"); the tie stays waiting on a result. Under the event's lock,
 * and the draw is asked again there and then: it may have been kept only for this report (5.2-d). The answer says which.
 * `showed` as for Approve: a report the page never showed is not turned down.
 */
export async function rejectBracketReport(key: string, showed?: ReportShown): Promise<{ ok: boolean; error?: string; said?: string }> {
  const eventId = await requireStaffEvent();
  const resultsClosed = await refuseScoreWriteIfCompleted(eventId, "turn down a reported result");
  if (resultsClosed) return { ok: false, error: resultsClosed };
  if (typeof key !== "string") return { ok: false, error: "That report has already been dealt with." };
  const report = cleanReportShowed(showed);
  if (report === null) return { ok: false, error: outOfDateWords("press") };
  const { setTieReportAsideUnderLock } = await import("@/lib/services/knockout-result");
  const aside = await setTieReportAsideUnderLock({ eventId, key, showed: report, actor: await actorName() });
  if (!aside.ok) return { ok: false, error: aside.error };
  await refresh();
  return { ok: true, said: aside.said };
}

/* ── Access control ───────────────────────────────────────────────────── */

const ACCOUNT_ROLES = ["admin", "assistant", "player"];
const cleanRole = (role: string) => (ACCOUNT_ROLES.includes(role) ? role : "player");

export async function addAccount(shownEventId: string, name: string, email: string, role: string): Promise<{ ok: boolean; error?: string }> {
  const gate = await adminForPress(shownEventId, ACCESS_STALE_WORDS);
  if ("error" in gate) return { ok: false, error: gate.error };
  const eventId = gate.eventId;
  const clean = String(name ?? "").trim();
  const cleanEmail = String(email ?? "").trim().toLowerCase();
  if (!clean || !cleanEmail) return { ok: false, error: "Enter a name and email." };
  // The same two rules as every other door a person is named at: a name of a
  // person's length, and an address that is one (the text-box crawl stored
  // both, 2026-10-21).
  const badName = nameRefusal(clean, PERSON_NAME_MAX, "Enter a name and email.");
  if (badName) return { ok: false, error: badName };
  if (!isEmailAddress(cleanEmail)) return { ok: false, error: EMAIL_REFUSAL };
  const next = cleanRole(role);

  // Per-event organizer and assistant roles consume a staff seat too. Without
  // this the seat limit would be trivially bypassed by granting rights on each
  // event instead of at the club.
  if (next !== "player") {
    const orgId = await organizationIdForEvent(eventId);
    const refusal = orgId ? await seatRefusalFor(orgId, cleanEmail) : null;
    if (refusal) return { ok: false, error: refusal };
  }

  // This upserts by email, so re-adding an existing admin with a different
  // role is a silent downgrade — guard it the same as setAccountRole.
  const existing = await prisma.account.findUnique({ where: { eventId_email: { eventId, email: cleanEmail } } });
  if (existing && existing.role === "admin" && next !== "admin" && !(await hasOtherAdmin(eventId, existing.id))) {
    return { ok: false, error: "This is the only Organizer on this event — promote someone else first." };
  }

  await prisma.account.upsert({
    where: { eventId_email: { eventId, email: cleanEmail } },
    update: { name: clean, role: next },
    create: { eventId, name: clean, email: cleanEmail, role: next },
  });
  await refresh();
  return { ok: true };
}


/** True once this event has more than one admin — i.e. `accountId` is safe
 *  to demote/remove without leaving the event with nobody who can manage it. */
async function hasOtherAdmin(eventId: string, accountId: string): Promise<boolean> {
  const otherAdmins = await prisma.account.count({
    where: { eventId, role: "admin", id: { not: accountId } },
  });
  return otherAdmins > 0;
}

export async function setAccountRole(shownEventId: string, accountId: string, role: string): Promise<{ ok: boolean; error?: string }> {
  accountId = oneId(accountId) ?? "";
  const gate = await adminForPress(shownEventId, ACCESS_STALE_WORDS);
  if ("error" in gate) return { ok: false, error: gate.error };
  const eventId = gate.eventId;
  const next = cleanRole(role);
  const account = await prisma.account.findFirst({ where: { id: accountId, eventId } });
  if (!account) return { ok: false, error: "Account not found." };
  if (account.role === "admin" && next !== "admin" && !(await hasOtherAdmin(eventId, accountId))) {
    return { ok: false, error: "This is the only Organizer on this event — promote someone else first." };
  }
  // A PROMOTION takes a seat as surely as an addition does — see
  // `seatRefusalFor`. Without this, "add as a player, then promote" was the way
  // round the seat limit.
  if (next !== "player" && account.role === "player") {
    const orgId = await organizationIdForEvent(eventId);
    const refusal = orgId ? await seatRefusalFor(orgId, account.email) : null;
    if (refusal) return { ok: false, error: refusal };
  }
  await prisma.account.update({ where: { id: accountId }, data: { role: next } });
  await refresh();
  return { ok: true };
}

export async function removeAccount(shownEventId: string, accountId: string): Promise<{ ok: boolean; error?: string }> {
  accountId = oneId(accountId) ?? "";
  const gate = await adminForPress(shownEventId, ACCESS_STALE_WORDS);
  if ("error" in gate) return { ok: false, error: gate.error };
  const eventId = gate.eventId;
  const account = await prisma.account.findFirst({ where: { id: accountId, eventId } });
  if (!account) return { ok: false, error: "Account not found." };
  if (account.role === "admin" && !(await hasOtherAdmin(eventId, accountId))) {
    return { ok: false, error: "This is the only Organizer on this event — promote someone else before removing them." };
  }
  await prisma.account.deleteMany({ where: { id: accountId, eventId } });
  await refresh();
  return { ok: true };
}

/* ── Multiple tournaments ─────────────────────────────────────────────── */

/** Switch which tournament the organizer is managing (events they belong to). */
export async function switchEvent(eventId: string) {
  const session = await getSession();
  if (!session) throw new Error("Not authenticated");
  // Access can come from a per-event Account *or* from being an owner/admin of
  // the organization that runs the event. Checking Account alone locked club
  // admins out of their own club's tournaments — the events showed up in their
  // list and then refused to open.
  const access = await effectiveAccess(session.email, eventId);
  if (!access) throw new Error("You don't have access to that tournament");
  await setActiveEvent(eventId);
  await refresh();
}

/**
 * Create a tournament by copying an existing one.
 *
 * Most tournaments are not new — they're this year's version of last year's,
 * and the organizer's own proven setup beats any preset someone else authored.
 *
 * Configuration only. Deliberately *not* copied:
 *
 *   - Players, matches, scorecards, prizes, announcements. A clone carrying
 *     last year's results would be a disaster, and one carrying last year's
 *     field would quietly enter people who never entered.
 *   - The share token. It is unique, so copying would collide — and it would
 *     hand this year's tournament last year's public link.
 *   - Round Codes. They are credentials; a new tournament gets new ones, and
 *     only if it turns code access on.
 *
 * "COPY LAST EVENT" (the secretary's home, 2026-10-24) adds the DAY: given a
 * first day (and a last), the copy is dated from it — its entry window and its
 * rounds keep their distance from the first day, worked out by
 * `copiedCalendar` against the club's own today — and its side games come with
 * it as games, with nobody in them. Without a day it starts undated, as it
 * always has, so the two older doors (Tournaments, the first-tournament form)
 * are unchanged.
 */
export async function cloneEvent(
  sourceEventId: string,
  name: string,
  /** The copy's days, and `countsFor`: the season it counts for, as the form asked. Nothing sent is no season. */
  when?: { startOn?: unknown; endOn?: unknown; countsFor?: unknown },
): Promise<{ ok: boolean; error?: string }> {
  const session = await getSession();
  if (!session) throw new Error("Not authenticated");

  // Organizer-level, and on the *source* event specifically — because the copy
  // lands in the source's organization, not the caller's own. Merely having
  // access is the wrong bar: effectiveAccess also returns a role for players,
  // so `if (!access)` would let anyone entered in a club's tournament create an
  // event inside that club and make themselves its organizer. Same rule as
  // deleteEvent: creating and destroying tournaments in a club's name is an
  // organizer act, not an assistant's.
  const access = await effectiveAccess(session.email, sourceEventId);
  if (access?.role !== "admin") {
    return { ok: false, error: "Only an organizer of that tournament can make a copy of it." };
  }

  const source = await prisma.event.findUnique({
    where: { id: sourceEventId },
    include: {
      stages: { orderBy: { position: "asc" } },
      courses: true,
      // The games, as games — see `CLONED_CONTEST_FIELDS`. A fourball's own
      // pot or game names a group of a tee sheet the copy does not have.
      contests: true,
      sideGames: { where: { groupKey: "" } },
      skinsPots: { where: { groupKey: "" } },
      organization: { select: { timeZone: true, locale: true, subscription: { select: { plan: true, planTermsApply: true } } } },
    },
  });
  if (!source) return { ok: false, error: "Tournament not found." };

  /**
   * AND THE CLUB'S ROLE, because a copy is made in the CLUB's name
   * (2026-10-24). Organizer of the source is not enough on its own: a Guest of
   * the club made organizer of one tournament would otherwise mint new
   * tournaments for a club that has only lent them one — the S1 leak
   * `org-access.ts` describes, one door along. `canEdit`: the club's
   * Commissioner or an Admin, or an ownerless club's organizer.
   */
  const club = await organizationAccessFor(session.email, source.organizationId, access.role);
  if (!club.canEdit) {
    return { ok: false, error: "Only the club's Commissioner or an Admin can copy its tournaments." };
  }

  /**
   * THE COPY'S DAYS, from the day the secretary picked and the club's own
   * today — never the server's (`copiedCalendar`). A day already gone at the
   * club is refused in words before anything is made.
   */
  const calendar = copiedCalendar({
    source: {
      startOn: source.startOn,
      endOn: source.endOn,
      regDeadline: source.regDeadline,
      regOpens: source.regOpens,
      rounds: source.stages.map((s) => ({ id: s.id, playedOn: s.playedOn })),
    },
    startOn: typeof when?.startOn === "string" ? when.startOn : "",
    endOn: typeof when?.endOn === "string" ? when.endOn : "",
    today: clubToday(source.organization?.timeZone),
  });
  if (!calendar.ok) return { ok: false, error: calendar.error };

  // Asked, never carried over (`NOT_CLONED_EVENT_FIELDS.seriesId`): the answer is checked against the source's own club.
  const counts = await copySeasonAnswer({ countsFor: when?.countsFor, organizationId: source.organizationId, shape: source.shape, startOn: calendar.startOn });
  if (!counts.ok) return { ok: false, error: counts.error };

  // The copy keeps to the Par week, as a new tournament does. Asked of the club's plan and never of the source
  // (`wipesOnCloseFor`): an archived season is off the Par terms, and its copy is on them.
  const copyDays = source.stages.map((s) => calendar.playedOn[s.id] ?? "").filter(Boolean);
  const plan = source.organization?.subscription;
  if (copyDays.length > 1 && wipesOnClose({ planTermsApply: plan?.planTermsApply, plan: plan?.plan, shape: source.shape, retainUntil: null, archivedAt: null })) {
    const outside = roundWindowRefusal(copyDays[0], copyDays.slice(1));
    if (outside) return { ok: false, error: outside };
  }

  /**
   * A COPY COMES INTO PLAY AS A DRAFT, so its name is checked like a new one's (Ajay,
   * 2026-11-01). Copying this year's Spring Medal from last year's under the same name is the
   * case the rule was written for: refused, with a free name offered. An empty box is named by
   * the app, and the app picks a free one rather than refusing its own choice.
   */
  const clean = name.trim()
    ? name.trim()
    : await nameOrFree({ organizationId: source.organizationId, name: `${source.name} (copy)`, selfId: null });
  if (name.trim()) {
    // The same length bound as a rename: a "use server" export is a public endpoint.
    const tooLong = nameRefusal(clean, TITLE_MAX, "");
    if (tooLong) return { ok: false, error: tooLong };
    const taken = await tournamentNameRefusal({ organizationId: source.organizationId, name: clean, selfId: null, door: "copy" });
    if (taken) return { ok: false, error: taken };
  }

  /**
   * Copied FROM the declared policy, not from a second list kept by hand.
   *
   * `CLONED_EVENT_FIELDS` names 43 fields and this wrote 30 of them, so
   * thirteen declared-clonable settings were silently dropped — and every one
   * has a non-neutral schema default, so the copy came back configured as
   * something else rather than obviously blank. `shape` defaults to "series",
   * so a copied knockout returned as a league with every knockout control
   * hidden. `bracketMode` reverted a plate to "split", `sideStyle` a pairs
   * event to "individual", `attendanceMode` an opt-in league to "everyone" —
   * entering the whole roster into every week. Three of them change
   * arithmetic: `playPts`, `maxPerMatch` and `matchTiebreakers`.
   *
   * The organizer's stated reason to clone is "the organizer's own proven
   * setup", and they got a tournament that looked configured and scored
   * differently. `clone.test.ts` already forces every Event column to be
   * classified in writing; deriving the write from that classification is what
   * makes the declaration true rather than merely documented.
   */
  const carried = Object.fromEntries(
    CLONED_EVENT_FIELDS.map((f) => [f, source[f]]),
  ) as Pick<typeof source, (typeof CLONED_EVENT_FIELDS)[number]>;

  /**
   * WHICH CARD THE COPY PLAYS (P-COPY-CARD, 22 Dec 2026): a card KEPT on the source never travels. The copy follows the course it
   * was kept from, by id, as the club has it today, or has no course at all when that course is gone (`copiedCourse`).
   */
  const keptFrom = source.fromCourseId
    ? await prisma.course.findFirst({
        where: { id: source.fromCourseId, organizationId: source.organizationId },
        select: { id: true, name: true, pars: true, strokeIndex: true },
      })
    : null;
  const copied = copiedCourse(source, keptFrom);

  // The plan's field cap, where one is enforced — a copy of a 40-player
  // event made in a Free club is a 10-player event (`fieldCapFor`).
  const fieldCap = await fieldCapFor(source.organizationId);

  const newStageId = new Map<string, string>();
  // Which source rounds were played: a played Best Ball round may carry the figure A060 pinned (below).
  const playedSource = await playedRounds(source.id, source.stages.map((s) => s.id));
  // A copy is a new tournament and counts like one: the plan's limit is asked of what is copied, in the transaction that makes
  // the copy and its rounds (`createWithinLimit`), so a copied knockout or league is never refused by "one tournament at a time".
  const making = { shape: source.shape, leaguePoints: source.leaguePoints, attendanceMode: source.attendanceMode, published: false, rounds: source.stages.map((s) => ({ type: s.type, playedOn: calendar.playedOn[s.id] ?? "" })) };
  const made = await withNameBackstop(
    () => createWithinLimit(source.organizationId, making, async (db) => {
      const copy = await db.event.create({
    data: {
      // Before `carried`, so the source's own bracket mode still wins.
      ...newEventDefaults(),
      ...carried,
      // Held for later: a copy is given no play-offs, whatever its source holds.
      ...((await leaguePlayoffsHeld()) ? { leaguePlayoffClubs: 0 } : {}),
      // Over the carried course and card: a kept card stays on the source (`copiedCourse`).
      ...copiedCourseFields(copied),
      // The organizer's number, carried as it was; the cap is applied on read
      // (see `createTournament`), so a copy made on Par still holds ten.
      capacity: carried.capacity,
      manualPlayerCount:
        fieldCap === null ? carried.manualPlayerCount : Math.min(carried.manualPlayerCount, fieldCap),
      name: clean,
      // Dates and the registration deadline are the two things that are always
      // wrong on a copy, so they never point at last year: they are the day the
      // secretary picked, and the entry window kept at its distance from it —
      // or empty, when no day was given (`copiedCalendar`).
      startOn: calendar.startOn,
      endOn: calendar.endOn,
      dates: calendar.startOn
        ? formatDayRange(calendar.startOn, calendar.endOn, resolveLocale(source.organization, source))
        : "",
      regDeadline: calendar.regDeadline,
      regOpens: calendar.regOpens,
      seriesId: counts.season?.id ?? null,
      status: "draft",
      // A fresh token: unique index aside, the copy must not inherit the
      // original's public link.
      shareToken: generateShareToken(),
    },
      });

  // Rounds carry their shape, but never their Round Codes. From the declared
  // policy for the same reason the Event is: this loop copied the four cut
  // fields and not `cutScope`, so a per-flight cut quietly became an overall
  // one and advanced a different set of players.
  for (const s of source.stages) {
    const round = Object.fromEntries(
      CLONED_STAGE_FIELDS.map((f) => [f, s[f]]),
    ) as Pick<typeof s, (typeof CLONED_STAGE_FIELDS)[number]>;
    const copyStage = await db.stage.create({
      data: {
        ...round,
        eventId: copy.id,
        // A copy of a Stableford round stored "gross" before the ruling comes
        // out net, and a legacy Stroke Play round stored on points comes out
        // the Stableford round the boards scored it as, and a side's round on
        // points stays on points — `carriedForm`. Every other round keeps its
        // format and basis.
        ...carriedForm(s.type, s.format, s.scoringBasis),
        // Always in the past on a copy.
        deadline: "",
        // The round's day from the copy's first day — see `copiedCalendar`.
        playedOn: calendar.playedOn[s.id] ?? "",
        /**
         * Written in the second pass below, once every round exists and has an
         * id to point at.
         *
         * Empty in between rather than last year's value: a `stage-winners`
         * rule names Stage ids, and copying those verbatim gave the new
         * tournament a final waiting on two rounds in the OLD one — forever,
         * and saying "Waiting on the earlier rounds" the whole time. If this
         * copy is interrupted between the passes, "no pairing rule set" is a
         * state an organizer can see and fix.
         */
        singleMatchRule: "",
        /**
         * Last, so it wins over the carried figure: a played Best Ball round whose committee figure is the old
         * default (85, 90 in a match) is the pin A060 wrote, not a committee's choice, and the copy takes the
         * Rules' figure instead, marked so the copied round can say so once (Golf Product Lead ruling 7,
         * `copiedBestBallTerms`). Any other round carries its figure, split and count as they stand.
         */
        ...copiedBestBallTerms(s, playedSource.has(s.id)),
      },
    });
    newStageId.set(s.id, copyStage.id);
  }
      return copy;
    }),
    { organizationId: source.organizationId, name: clean, selfId: null, door: "copy" },
  );
  if (!made.ok) return { ok: false, error: made.error };
  if (!made.value.ok) return { ok: false, error: made.value.error };
  const created = made.value.value;

  // Venues carry over — a club plays the same courses year on year.
  for (const link of source.courses) {
    await prisma.eventCourse.create({ data: { eventId: created.id, courseId: link.courseId } });
  }

  // Second pass, now that the map is complete: a rule may name a round that
  // comes after it (a play-off for third against the winner of a plate), so
  // remapping inside the loop above would be right only by luck of ordering.
  for (const s of source.stages) {
    const rule = cloneSingleMatchRule(s.singleMatchRule, (id) => newStageId.get(id) ?? null);
    if (!rule) continue;
    await prisma.stage.update({ where: { id: newStageId.get(s.id)! }, data: { singleMatchRule: rule } });
  }

  /**
   * THE SIDE GAMES, AS GAMES (2026-10-24). Each from its declared policy, on
   * the copy's own round, with nobody in it: who entered, who paid and who won
   * belong to last year's day (`clone.ts`). A game whose round is not one the
   * copy has — a stray id — stays behind rather than pointing anywhere.
   */
  const by = session.name || session.email;
  for (const c of source.contests) {
    const stageId = c.stageId ? newStageId.get(c.stageId) : "";
    if (stageId === undefined) continue;
    const game = Object.fromEntries(CLONED_CONTEST_FIELDS.map((f) => [f, c[f]])) as Pick<typeof c, (typeof CLONED_CONTEST_FIELDS)[number]>;
    await prisma.contest.create({ data: { ...game, eventId: created.id, stageId, createdBy: by } });
  }
  for (const g of source.sideGames) {
    const stageId = newStageId.get(g.stageId);
    if (!stageId) continue;
    const game = Object.fromEntries(CLONED_SIDE_GAME_FIELDS.map((f) => [f, g[f]])) as Pick<typeof g, (typeof CLONED_SIDE_GAME_FIELDS)[number]>;
    await prisma.sideGame.create({ data: { ...game, eventId: created.id, stageId, groupKey: "", createdBy: by } });
  }
  for (const p of source.skinsPots) {
    const stageId = newStageId.get(p.stageId);
    if (!stageId) continue;
    const pot = Object.fromEntries(CLONED_SKINS_POT_FIELDS.map((f) => [f, p[f]])) as Pick<typeof p, (typeof CLONED_SKINS_POT_FIELDS)[number]>;
    await prisma.skinsPot.create({ data: { ...pot, eventId: created.id, stageId, groupKey: "" } });
  }
  // A name against the games' stakes, as every money write has (`money-leaves-a-trail`).
  const games = source.contests.length + source.sideGames.length + source.skinsPots.length;
  await logAudit(
    created.id,
    "copy-tournament",
    `${by} copied this tournament from ${source.name.trim() || "another tournament"}` +
      (games > 0 ? `, with its side games and nobody entered in them` : "") +
      (counts.season ? `. It counts for ${counts.season.name}` : ""),
  );

  // The creator is the organizer of the copy.
  await prisma.account.create({
    data: { eventId: created.id, name: session.name, email: session.email, role: "admin" },
  });

  /**
   * FRESH CODES FOR THE COPY, since it deliberately inherited none.
   *
   * The loop above is right not to carry them: a Round Code is a credential,
   * and last year's code opening this year's rounds is the same fault as
   * reusing a password. But the copy DOES inherit `playerAccess`, so without
   * this it is a tournament with code entry switched on and not one code in
   * it — and because the setting never changes, the old transition guard in
   * `saveTournamentSettings` would never have fired for it either.
   */
  await ensureRoundCodes(created.id);

  await setActiveEvent(created.id);
  await refresh();
  return { ok: true };
}

/**
 * Create a fresh tournament (owned by the current organizer) and switch to it.
 *
 * `templateKey` is a starting point, never a lock — every setting it seeds
 * stays editable on Event setup, and nothing reads the key again afterwards.
 * An explicit template beats the club's house defaults, since picking one is a
 * deliberate act; "custom" and an absent key both leave the house defaults in
 * place.
 */
export async function createEvent(
  name: string,
  templateKey?: string,
  shapeKey?: string,
  orgName?: string,
  /**
   * WHICH ORGANIZATION, when the organizer was asked.
   *
   * Only asked at all when they own more than one — see
   * `organizationsForOrganizer`. Verified inside
   * `organizationForNewEvent` against this person's own owner/admin
   * memberships, never taken on trust: a "use server" export is a public HTTP
   * endpoint, and an id belonging to somebody else's club would otherwise
   * create an event inside it.
   */
  chosenOrganizationId?: string,
  /**
   * "Yes, I know, it is a different one" — the answer to the question below.
   *
   * Only ever set by somebody who has been shown `clubExistsQuestion` and
   * chosen to carry on, which is why the check runs when it is absent and not
   * when it is present.
   */
  confirmedClubName?: boolean,
  /**
   * What kind of outfit is running it — club, community or personal — asked
   * beside "Who's running this?" (2026-09-28). Applied only where the name is,
   * and never so as to hide a members list; see `nameIfStillUnnamed`.
   */
  orgKind?: string,
): Promise<{ ok: boolean; error?: string; clubExists?: string }> {
  const session = await getSession();
  if (!session) throw new Error("Not authenticated");
  /**
   * THE SHAPE IS ASKED, NEVER ASSUMED.
   *
   * It decides what the rest of setup is even about — a single round has no
   * next round to carry into, a knockout has a bracket where a league has
   * none — so it is asked alongside the name rather than buried in a settings
   * screen later. And then this line read `shapeOf`, which falls back to a
   * series, so it was not asked at all: the event switcher never passed one,
   * and every tournament created from inside the app was silently made a
   * league. The picker on `/choose` preselected the same answer, so the two
   * agreed and neither was a choice anybody made.
   *
   * `shapeOf`'s fallback is right where it is used — reading a STORED value,
   * where an unknown shape must never stop a tournament from opening. It is
   * wrong at creation, which is the one moment there is a person to ask.
   *
   * "match" is refused with the rest: a casual round is created by
   * `createMatch`, which pins five settings a tournament does not want. Coming
   * through here would make one without them.
   */
  if (!shapeKey || !isTournamentShape(shapeKey) || shapeKey === "match") {
    return { ok: false, error: "Choose how it's played first." };
  }
  const shape = shapeKey;
  const template = templateKey ? templateFor(templateKey) : null;
  // `blank`, not "is it the default". Those are the same entry today only by
  // naming coincidence, and inferring what something IS from a comparison
  // against a movable constant is the shape that silently broke the branding
  // nudge for every existing club. See tournament-templates.ts.
  const templated = template && !template.blank ? template : null;
  return createTournament(session, {
    name,
    shape,
    orgName,
    chosenOrganizationId,
    confirmedClubName,
    orgKind,
    settings: templated ? templated.settings : null,
    rounds: templated?.rounds ?? [],
  });
}

/**
 * Create a tournament from the setup questionnaire's answers (2 Nov) — a DRAFT,
 * through `createTournament`, the same writer "Create tournament" uses. Nothing
 * goes live and nobody is invited; the organizer lands on the dashboard and its
 * setup checklist.
 *
 * Every answer is checked at this boundary (`parseSetupAnswers`), against the
 * same lists the screen offers; the course and tees against the club that will
 * own the tournament, inside `createTournament`.
 */
export async function createEventFromAnswers(input: {
  /** The questionnaire's answers (`/new`'s `SetupQuestions`). Ignored when `create` is sent. */
  answers?: unknown;
  /**
   * THE ONE CREATE'S THREE QUESTIONS (R5, `CreateEvent`): `{ kind, firstDay, days, where, courseIds?, name }`. Checked here
   * first (`createAnswersRefusal`), then turned into the questionnaire's answers ON THE SERVER, in the chosen club's own day
   * and golf words, never the browser's: the same `parseSetupAnswers` then checks the result like any other.
   */
  create?: unknown;
  orgName?: unknown;
  orgKind?: unknown;
  organizationId?: unknown;
  confirmedClubName?: unknown;
  /** `at`: the line of the create a refusal belongs to, so the screen says it there with every answer kept. */
}): Promise<{ ok: boolean; error?: string; clubExists?: string; at?: "tees" }> {
  const session = await getSession();
  if (!session) throw new Error("Not authenticated");
  const raw = input && typeof input === "object" ? input : { answers: null };
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : undefined);
  const chosenOrganizationId = text(raw.organizationId, 64) || undefined;
  let answers: unknown = raw.answers;
  let playKind: string | undefined;
  let where: { answer: Where; courseIds: string[] } | undefined;
  // What the answers alone do not carry: the day entries close, and the tees to keep as the course's standard.
  let created: (Pick<CreateDraft, "regDeadline" | "keep"> & { organizationId: string }) | undefined;
  // "Start from a template": its rounds and settings, in place of the ones the questionnaire's answers draft.
  let from: Pick<CreateDraft["setup"], "shape" | "rounds" | "startOn" | "endOn"> & { settings: TournamentSettings | null } | undefined;
  if (raw.create !== undefined && raw.create !== null) {
    const c = typeof raw.create === "object" ? (raw.create as Record<string, unknown>) : {};
    const refused = createAnswersRefusal(c);
    if (refused) return { ok: false, error: refused };
    // The club it will be filed under, for its day and its golf. A club that is not this person's is refused inside
    // `createTournament` (`organizationForNewEvent`); here it only decides which words and which "today".
    // A club that is not theirs falls to their first, which is where the writer files it (`organizationThisEventWouldJoin`).
    const contexts = await createContextsFor(session.email, "");
    const ctx = contexts.find((o) => o.organizationId === chosenOrganizationId) ?? contexts[0];
    const asked = { ...c, name: typeof c.name === "string" ? c.name : "" } as CreateAnswers;
    // The set sent is one of that club's own home course's, or nothing is made.
    const teesRefused = createTeesRefusal(asked, ctx.home);
    if (teesRefused) return { ok: false, error: teesRefused, at: "tees" };
    const made = createDraft(asked, ctx.register, ctx.today, ctx.home);
    created = { regDeadline: made.regDeadline, keep: made.keep, organizationId: ctx.organizationId };
    answers = made.answers;
    const template = startingPoint(asked.template);
    // "Set it up yourself" applies nothing over the club's own defaults, as in `createEvent`.
    if (template) from = { ...made.setup, settings: template.blank ? null : made.setup.settings };
    playKind = String(c.kind);
    where = { answer: c.where as Where, courseIds: c.where === "several" ? (c.courseIds as string[]) : [] };
  }
  // The club's country only decides which format is offered FIRST; the set of
  // choices is the same in every register, so any register validates it.
  const parsed = parseSetupAnswers(answers, "us");
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const a = parsed.answers;
  const draft = { ...draftFromAnswers(a), ...from };
  const res = await createTournament(session, {
    name: draft.name,
    shape: draft.shape,
    orgName: text(raw.orgName, 120),
    chosenOrganizationId,
    confirmedClubName: raw.confirmedClubName === true,
    orgKind: text(raw.orgKind, 20),
    settings: draft.settings,
    rounds: draft.rounds,
    dates: { startOn: draft.startOn, endOn: draft.endOn },
    course: a.courseId ? { courseId: a.courseId, teeId: a.teeId, cardChecked: a.cardChecked, fixCard: a.fixCard } : null,
    playKind,
    where,
    weeklyRounds: a.running === "league",
    regDeadline: created?.regDeadline,
  });
  /**
   * "USE THESE FOR EVERY NEW EVENT AT <course>": only once the event is made, and never at its cost. The event holds its own
   * tees already, so a standard that could not be kept is logged and the create still answers "made": an error here would
   * send the organizer round again, to be refused for the name of the event they have just made.
   */
  if (res.ok && created?.keep) {
    try {
      const refused = await keepStandingTees(created.organizationId, created.keep.courseId, created.keep.teeId);
      if (refused) console.error(`[create] the standing tees were not kept: ${refused.error}`);
    } catch (e) {
      console.error(`[create] the standing tees were not kept: ${e instanceof Error ? e.message : "unknown"}`);
    }
  }
  return res;
}

/** What `createTournament` makes. Every field decided by its caller; nothing defaulted here. */
interface NewTournament {
  name: string;
  shape: TournamentShape;
  orgName: string | undefined;
  chosenOrganizationId: string | undefined;
  confirmedClubName: boolean | undefined;
  orgKind: string | undefined;
  /** The starting bundle (a template's), or null for the club's house defaults alone. */
  settings: TournamentSettings | null;
  rounds: Array<TemplateRound & { playedOn?: string }>;
  /** The tournament's days, when the caller knows them. Checked against the club's today. */
  dates?: { startOn: string; endOn: string };
  /** The course and tees chosen, with the organizer's word that the card matches. */
  course?: { courseId: string; teeId: string; cardChecked: boolean; fixCard: boolean } | null;
  /** The kind of event, in its own word (`play-kind.ts`): copy only, no rule reads it. Only the one create sends it. */
  playKind?: string;
  /**
   * WHERE IT IS PLAYED, as the one create asked it (R5): `one` links the club's home course as every create always has;
   * `several` the courses chosen (the club's own, checked below); `open` the players arrange their own; `unset` links
   * nothing ("Decide later"). Absent: `one`, the old doors' behaviour exactly.
   */
  where?: { answer: Where; courseIds: string[] };
  /** The club day entries close (`closingDayFor`). Absent: none, as the old doors leave it. Entries stay not opened. */
  regDeadline?: string;
  /** The rounds are a week apart (a league), for the day a round with none is given (`proposedRoundDays`). */
  weeklyRounds?: boolean;
}

/**
 * THE ONE WRITER OF A NEW TOURNAMENT. "Create tournament" (`createEvent`) and
 * the setup questionnaire (`createEventFromAnswers`) both come here, so the
 * club-first gate, the plan's limits, the name rule, the home course, the
 * rounds, the event's scoring and the round codes are one rule each — a second
 * writer would be a second answer to every one of them (One rule, one place).
 */
async function createTournament(
  session: Session,
  input: NewTournament,
): Promise<{ ok: boolean; error?: string; clubExists?: string }> {
  const { name, shape, orgName, chosenOrganizationId, confirmedClubName, orgKind } = input;
  const clean = name.trim() || UNNAMED_TOURNAMENT;
  // Every tournament belongs to a billing tenant; this creates the organizer's
  // organization on their first event, named after their club/society/company
  // when they said who runs it (else after them). An organizer who already owns
  // one keeps it — orgName never renames an existing organization.
  /**
   * IS THIS THE OUTFIT THAT IS ALREADY HERE? Asked BEFORE anything is created,
   * because after it the second tenant exists and only a merge undoes it.
   *
   * Ajay, 2026-09-17: a club with one secretary will never see this. A local
   * league, a society or an outing has three people who each think they are
   * the one setting it up, and the first any of them hears about it is a
   * season later with the roster in two halves.
   *
   * Asked, not enforced — see `org-name-match.ts` for why a refusal here would
   * be wrong — so a "no, mine is a different one" comes straight back with
   * `confirmedClubName` and nothing stands in their way.
   */
  if (!confirmedClubName) {
    const clash = await clubNameClash(session.email, session.name, orgName, chosenOrganizationId);
    if (clash) {
      return {
        ok: false,
        clubExists: clash.name,
        error: clubExistsQuestion({
          name: clash.name,
          label: orgProfile(clash.kind, clash.country, clash.communityNoun).label,
          where: clash.where,
          runBy: clash.runBy,
        }),
      };
    }
  }

  const organizationId = await organizationForNewEvent(
    session.email,
    session.name,
    orgName,
    chosenOrganizationId,
    typeof orgKind === "string" ? orgKind : undefined,
  );
  /**
   * THE CLUB IS NAMED BEFORE ITS FIRST TOURNAMENT EXISTS.
   *
   * Checked here rather than only on the screen, because a `"use server"`
   * export is a public HTTP endpoint and a disabled button stops nobody. It
   * fires once in an organization's life at most — see `orgSetupState` for why
   * an existing club and a standalone organizer are never asked.
   *
   * THE SAME RULE THE CHECKLIST DRAWS, read from the same function. There was
   * briefly a second one, `clubFirstRefusal`, which knew only about the name;
   * two rules deciding one thing is this codebase's most-repeated defect and
   * the checklist would have shown a step as outstanding while the action let
   * it through. `blockedByClubSetup` is the whole answer and carries its own
   * wording, so the screen and the endpoint cannot say different things.
   *
   * After `organizationForNewEvent`, deliberately: that call is what CREATES
   * the organization on a first event, and `orgName` passed from the picker
   * names it on the way through. So somebody who answers "Who's running this?"
   * in the same breath has already satisfied that half by the time it is read,
   * and is not stopped to do a thing they just did.
   */
  const owner = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: {
      name: true,
      kind: true,
      // The outfit's own word for itself, and its country's: without them every outfit was
      // called by the default country's word ("Finish setting up your league" to a British
      // society) once the country words made the default a US one (2026-10-24).
      country: true,
      communityNoun: true,
      moneyMode: true,
      timeZone: true,
      locale: true,
      subscription: { select: { plan: true, planTermsApply: true } },
      _count: { select: { roster: true, events: true, courses: true } },
    },
  });
  if (owner) {
    const setup = orgSetupState({
      kind: owner.kind,
      country: owner.country,
      communityNoun: owner.communityNoun,
      named: organizationWasNamed(owner.name, session.name, session.email),
      hasCourse: owner._count.courses > 0,
      memberCount: owner._count.roster,
      eventCount: owner._count.events,
      moneyAnswered: owner.moneyMode.trim() !== "",
    });
    if (setup.blockedByClubSetup) return { ok: false, error: setup.blockedByClubSetup };
  }

  /**
   * THE DAYS, WHEN THE CALLER KNOWS THEM — counted in the CLUB's time
   * (`clubToday`), never the server's: a first day before the club's today is
   * refused, and a Par tournament's rounds keep to its window, the rule
   * `addStage` applies through `parRoundWindowRefusal`.
   */
  const startOn = cleanIsoDate(input.dates?.startOn);
  const endOn = cleanIsoDate(input.dates?.endOn) || startOn;
  if (startOn && startOn < clubToday(owner?.timeZone ?? "")) {
    return { ok: false, error: "That first day has already passed where the club is. Choose a day from today on." };
  }
  const roundDays = input.rounds.map((r) => cleanIsoDate(r.playedOn)).filter(Boolean);
  if (
    roundDays.length > 1 &&
    wipesOnClose({
      planTermsApply: owner?.subscription?.planTermsApply,
      plan: owner?.subscription?.plan,
      shape,
      retainUntil: null,
      archivedAt: null,
    })
  ) {
    const windowRefusal = roundWindowRefusal(roundDays[0], roundDays.slice(1));
    if (windowRefusal) return { ok: false, error: windowRefusal };
  }

  /**
   * THE COURSE AND TEES CHOSEN, checked against THIS club before anything is
   * made. A course with no tees is refused in words: every net would otherwise
   * be worked off a raw index (backlog J27/J28).
   */
  /*
   * `fixCard`: the organizer said the card is wrong or missing and will put it
   * right on the course's own card screen once the draft exists — the course
   * library is reached through a tournament. Then a course with no tees, or
   * tees not yet chosen, is linked as it stands, and nothing is marked checked.
   */
  let chosenCourse: { id: string; name: string; city: string; teeId: string | null } | null = null;
  if (input.course) {
    const { fixCard } = input.course;
    const course = await prisma.course.findFirst({
      where: { id: input.course.courseId, organizationId },
      select: { id: true, name: true, city: true, tees: { select: { id: true } } },
    });
    if (!course) return { ok: false, error: "That course is not one of your club's courses." };
    if (course.tees.length === 0 && !fixCard) {
      return {
        ok: false,
        error: `${course.name} has no tees yet, so nobody's handicap could be worked out on it. Add them once the draft is made (Fix the card), or pick the course later.`,
      };
    }
    const teeId = course.tees.some((t) => t.id === input.course?.teeId) ? input.course.teeId : null;
    if (!teeId && (input.course.teeId || !fixCard)) {
      return { ok: false, error: "Those tees are not on that course." };
    }
    if (!input.course.cardChecked && !fixCard) {
      return { ok: false, error: "Check the card against the club's own and tick that it matches." };
    }
    chosenCourse = { id: course.id, name: course.name, city: course.city, teeId };
  }
  /**
   * "TWO OR MORE COURSES", checked against THIS club before anything is made: a `"use server"` export is a public endpoint,
   * and an id that is another club's must not become a venue of this one.
   */
  let severalCourses: Array<{ id: string; name: string; city: string }> = [];
  if (input.where?.answer === "several") {
    severalCourses = await prisma.course.findMany({
      where: { id: { in: input.where.courseIds }, organizationId },
      select: { id: true, name: true, city: true },
    });
    if (severalCourses.length !== input.where.courseIds.length) {
      return { ok: false, error: "Those are not all courses of your club." };
    }
    // In the order they were chosen: the first is the event's own course.
    severalCourses.sort((x, y) => input.where!.courseIds.indexOf(x.id) - input.where!.courseIds.indexOf(y.id));
  }
  const datesLabel = startOn ? formatDayRange(startOn, endOn, resolveLocale(owner ?? null)) : "";
  /**
   * ONE NAME IN PLAY PER CLUB (Ajay, 2026-11-01) — `tournamentNameRefusal`. A name the organizer
   * typed is refused in words with a free one offered; the app's own "New Tournament", for an
   * empty box, is simply made free, since nobody chose it.
   */
  const named = name.trim()
    ? clean
    : await nameOrFree({ organizationId, name: clean, selfId: null });
  if (name.trim()) {
    // The same length bound as a rename: a "use server" export is a public endpoint.
    const tooLong = nameRefusal(named, TITLE_MAX, "");
    if (tooLong) return { ok: false, error: tooLong };
    const taken = await tournamentNameRefusal({ organizationId, name: named, selfId: null, door: "create" });
    if (taken) return { ok: false, error: taken };
  }
  // The club's house defaults, then the starting bundle over them, and the event owns them outright.
  const settings = { ...(await settingsForNewEvent(organizationId)), ...(input.settings ?? {}) };
  const plannedRounds = input.rounds;
  // A pairs knockout is refused at this door too (product ruling, 22 Dec 2026). The set-up questions never draft one and
  // no template holds one, so this is the backstop for any caller written later, before anything is made.
  if (plannedRounds.some((r) => isPairsKnockout(r.type, r.format))) return { ok: false, error: PAIRS_KNOCKOUT_REFUSAL };
  /**
   * A ROUND WITH NO DAY TAKES THE ONE THE APP PROPOSES (R5, the same rule as R4c's add): `proposedRoundDays` at its place
   * among the playing rounds, written HERE and never at read, and only where the event has a first day. A round the caller
   * dated keeps its day; a bracket stage is NOT dated here (its matches are arranged over weeks, and "Bracket Stage" is a
   * playing round to `isPlayingRound`, so it is excluded by name): the old door's knockout stores "" exactly as it always did.
   * Calendar days only, so no clock moves it.
   */
  const dated = (type: string) => isPlayingRound(type) && !(KNOCKOUT_STAGE_TYPES as readonly string[]).includes(type);
  const playing = plannedRounds.filter((r) => dated(r.type)).length;
  const proposed = startOn ? proposedRoundDays(startOn, endOn, playing, input.weeklyRounds === true) : [];
  let playingSoFar = 0;
  const plannedDays = plannedRounds.map((r) => {
    const given = cleanIsoDate(r.playedOn);
    if (!dated(r.type)) return given;
    const proposedDay = proposed[playingSoFar++] ?? "";
    return given || proposedDay;
  });
  /**
   * THE PLAN'S LIMIT IS ASKED OF WHAT IS BEING MADE, in the transaction that makes it (`createWithinLimit`): a knockout or a
   * league is never refused by "one tournament at a time", and two presses at once make one. The event and its rounds land
   * together, because what a knockout is depends on its rounds.
   */
  const made = await withNameBackstop(
    () => createWithinLimit(organizationId, { shape, leaguePoints: "", attendanceMode: settings.attendanceMode, published: false, rounds: plannedRounds.map((r, i) => ({ type: r.type, playedOn: plannedDays[i] })) }, async (db) => {
      const row = await db.event.create({
    data: {
      organizationId,
      name: named,
      dates: datesLabel,
      startOn,
      endOn: startOn ? endOn : "",
      course: "",
      city: "",
      address: "",
      regDeadline: input.regDeadline ?? "",
      /**
       * AN OPEN FIELD, AND THE PLAN'S CAP APPLIED WHEN IT IS READ (2026-10-09).
       *
       * This stored the cap itself — ten, on Par — and a stored number is the
       * organizer's, not the plan's: a club that created its championship on
       * Par and then moved to Eagle imported 120 members and found 10
       * confirmed and 110 on a waiting list, in a tier with no cap at all.
       * Every intake and promotion path already reads through
       * `fieldLimitFor` / `fieldCapFor`, so a Par club's field still holds
       * ten — `a-downgraded-field-holds-its-cap` is that guarantee.
       */
      capacity: 0,
      status: "draft",
      shape,
      // What a new event starts with (the bracket mode, 28 Sep ruling): `event-defaults.ts`.
      ...newEventDefaults(),
      // The kind and "the players arrange their own", where the one create said so (`whereFacts` is the forward map).
      ...(input.playKind && isPlayKind(input.playKind) ? { playKind: input.playKind } : {}),
      ...(input.where?.answer === "open" ? { courseMode: "open" } : {}),
      ...settings,
      ...(chosenCourse?.teeId ? { defaultTeeId: chosenCourse.teeId } : {}),
    },
      });
      if (plannedRounds.length > 0) {
        await db.stage.createMany({
          data: plannedRounds.map((r, position) => ({
            eventId: row.id,
            position,
            description: r.description ?? "",
            type: r.type,
            format: r.format,
            holes: r.holes,
            playedOn: plannedDays[position],
            scoringBasis: basisFor(r.format, r.scoringBasis),
            // Who keeps the card and who checks it, for a new round (`scoringForNewRound`: the event's answer).
            ...scoringForNewRound(row),
            // How the template keeps its matches, where it says (`TemplateRound.kept`).
            ...(r.kept
              ? keptByScoreInput(r.format)
                ? { scoreInput: r.kept === "cards" ? "gross-cards" : "hole-results" }
                : { matchKeptBy: r.kept }
              : {}),
          })),
        });
      }
      return row;
    }),
    { organizationId, name: named, selfId: null, door: "create" },
  );
  if (!made.ok) return { ok: false, error: made.error };
  if (!made.value.ok) return { ok: false, error: made.value.error };
  const event = made.value.value;
  // A club plays at its own course, so a new tournament starts there and
  // nobody is asked to pick a venue they were never going to change. Societies
  // and community organizations have no home course; they choose per event.
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { defaultCourseId: true },
  });
  // The course the organizer CHOSE (the questionnaire's card step) wins over the home course.
  const answer = input.where?.answer ?? "one";
  // "Decide later" and "the players arrange their own" link no course, whatever the club's home is.
  const home = answer === "unset" || answer === "open"
    ? null
    : answer === "several"
      ? severalCourses[0]
      : chosenCourse
        ? chosenCourse
        : org?.defaultCourseId
          ? await prisma.course.findFirst({
              where: { id: org.defaultCourseId, organizationId },
              select: { id: true, name: true, city: true },
            })
          : null;
  if (home) {
    // Every venue the answer names: the one course, or each of the chosen several.
    for (const venue of answer === "several" ? severalCourses : [home]) {
      await prisma.eventCourse.create({
        data: { eventId: event.id, courseId: venue.id },
      });
    }
    /**
     * AND THE TOURNAMENT'S OWN COURSE, not only a venue — the same three
     * fields `saveEvent` writes when the course is picked on Tournament
     * details. This linked the venue and stopped, so every club tournament
     * began with `Event.courseId` empty: Score entry found the card through
     * its sole venue and every board resolving through `courseRef` found none,
     * showing a Scramble with both cards in as two sides on 0 holes. See
     * `soleVenueCourse`, which answers for tournaments created before this.
     */
    await prisma.event.update({
      where: { id: event.id },
      data: { courseId: home.id, course: home.name, city: home.city },
    });
  }

  /**
   * NOTHING IS CREATED WHEN NOBODY CHOSE A FORMAT.
   *
   * A template names its rounds, and picking one IS choosing them — the blurb
   * says what a member-guest is, and building its five nine-hole matches by
   * hand is the assembly work that keeps clubs on what they know.
   *
   * "Start from scratch" names nothing, and this used to fall through to the
   * SHAPE's opening round: every such tournament arrived holding a Round Robin
   * it had not been asked about. That is a defaulted format and a defaulted
   * stage type, decided by the app, on the one path whose whole promise is
   * "set everything yourself".
   *
   * It is not a harmless placeholder either. A round's type and format decide
   * what is scored and how — `stage-types.ts` records a round robin set to
   * stroke play "generating a full set of pairings for a round in which nobody
   * plays anybody" — so a default here is a scoring decision made on the
   * organizer's behalf and never mentioned again.
   *
   * Zero rounds is an ALREADY-SUPPORTED state, not a new one: the setup
   * checklist has said "No rounds yet — sequence the tournament" since it was
   * written, and Rounds & formats is step two of the guided flow. The
   * organizer now arrives there and picks, which is what that screen is for.
   */
  // The organizer looked at the card and said it matches the club's: recorded
  // by the one writer of "checked", the same as Mark as checked on Courses.
  if (chosenCourse && input.course?.cardChecked) {
    await markCourseCardChecked(chosenCourse.id, organizationId, session.name);
  }

  // The rounds themselves were made with the event, above.
  if (plannedRounds.length > 0) {
    // A new event has no flights and the schema's rule — the default for no
    // rounds — so a medal template starts dividing by handicap.
    await followFlightDefault(event.id, "balanced");

    /**
     * AND THE EVENT'S SCORING IS SET FROM THE ROUNDS IT JUST MADE.
     *
     * It names the result on the set-up screens, and the rounds decide it
     * (`decidedBy`, 14 Dec 2026). Nothing here touched it, so every templated
     * tournament kept the column default, "match", and a charity day arrived
     * set to Match play with a medal round in it: a setting that says the
     * opposite of the rounds, which `scoringMismatch` then warns about.
     *
     * DERIVED rather than a seventh field on the template, so a template added
     * next year cannot forget it, and so this cannot come to disagree with
     * `scoringMismatch` — which states the same rule and would then be warning
     * about a contradiction the app had created itself.
     *
     * Only where the template names its rounds. "Start from scratch" creates
     * none and is left exactly as it was: a tournament with nothing in it has
     * nothing to derive from, and the setup flow asks.
     */
    const anyHeadToHead = plannedRounds.some((r) => isHeadToHead(r.type));
    await prisma.event.update({
      where: { id: event.id },
      data: { format: anyHeadToHead ? "match" : "stroke" },
    });
  }
  await prisma.account.create({
    data: { eventId: event.id, name: session.name, email: session.email, role: "admin" },
  });
  /**
   * A NEW TOURNAMENT INHERITS THE CLUB'S ACCESS SETTING, so it can be created
   * with code entry already switched on — and then there is no transition for
   * `saveTournamentSettings` to catch and its rounds never get codes at all.
   *
   * Two of the three code-using tournaments in the development database were
   * in exactly that state on 2026-09-14: the feature on, and zero of their
   * rounds reachable by it.
   *
   * Outside the `plannedRounds` block on purpose — "Start from scratch"
   * creates no rounds, and this must still be the call that runs when rounds
   * arrive later, which `addStage` now also makes.
   */
  await ensureRoundCodes(event.id);
  await setActiveEvent(event.id);
  await refresh();
  return { ok: true };
}

/** Delete a tournament (primary Organizer only). Re-anchors the session so the
 *  organizer isn't stranded, then lands on a surviving tournament. */
export async function deleteEvent(eventId: string) {
  eventId = oneId(eventId) ?? "";
  const session = await getSession();
  if (!session) throw new Error("Not authenticated");
  // Same rule as switchEvent, but admin-level only: an organization owner or
  // admin holds the same authority over their club's events as an organizer
  // named on the event itself.
  const access = await effectiveAccess(session.email, eventId);
  if (access?.role !== "admin") throw new Error("Only the organizer can delete a tournament");

  // What it was called and who was in it, before it goes: the line that says what went (`deletedLine`).
  const going = await prisma.event.findUnique({ where: { id: eventId }, select: { name: true, _count: { select: { players: true } } } });
  // A purge: the cascade plus the rows that have no foreign key (`services/purge.ts`).
  await purgeEvent(eventId, { deliberate: true });
  await landAfterDeleting(session, { name: going?.name ?? "", players: going?._count.players ?? 0 });
}

/**
 * Where an organizer goes once the tournament they were in no longer exists —
 * called by `deleteEvent` (the only caller). Always redirects.
 */
async function landAfterDeleting(session: { email: string; eventId: string }, gone: { name: string; players: number }): Promise<never> {
  /**
   * Re-anchor the ACTIVE EVENT, and nothing else.
   *
   * This called `createSession(anchor.id)` with an Account id, and
   * `createSession` takes a USER id — it says so on the line. `Account.id` and
   * `User.id` are independent cuids, so the cookie was signed over an id no
   * User row has: the very next request's `getSession` looked it up, found
   * nothing, and returned null. Deleting one tournament signed the organizer
   * out and dropped them at the sign-in page.
   *
   * The session already holds the right user, so the fix is to stop re-signing
   * it. Only the active event needs to move.
   *
   * The anchor also has to include events reached through the CLUB. Access can
   * come from an Account on the event or from being an owner or admin of the
   * organization that runs it — `effectiveAccess` says so, and this action's
   * own permission check relies on it. A club owner holds no Account rows at
   * all, so the old lookup found nothing and took the `destroySession` branch:
   * deleting one of ten club events signed them out while nine remained.
   */
  const user = await prisma.user.findUnique({
    where: { email: session.email },
    select: { id: true },
  });
  const orgIds = user
    ? (
        await prisma.organizationMember.findMany({
          where: { userId: user.id },
          select: { organizationId: true },
        })
      ).map((m) => m.organizationId)
    : [];

  const reachable = {
    OR: [
      { accounts: { some: { email: session.email } } },
      ...(orgIds.length ? [{ organizationId: { in: orgIds } }] : []),
    ],
  };

  // The one they were looking at, if it survived; otherwise their most recent.
  const kept = await prisma.event.findFirst({
    where: { AND: [{ id: session.eventId }, reachable] },
    select: { id: true, name: true },
  });
  // The list opens only on a tournament they run: a casual round, or an event they only play in, would send them off it.
  const runs = kept ? [] : (await accessibleEvents(session.email)).filter((a) => a.role === "admin").map((a) => a.eventId);
  const anchor =
    kept ??
    (await prisma.event.findFirst({
      where: { id: { in: runs }, shape: { not: "match" } },
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true },
    })) ??
    (await prisma.event.findFirst({
      where: reachable,
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true },
    }));
  /**
   * STAY ON THE LIST (the Golf Product Lead, 11 Dec 2026). They pressed a bin on a list and expect that list with one row fewer; another
   * event's Home, with its live buttons, is how the wrong event gets edited. One line says what went, once (it travels in a cookie, never
   * the address, and the screen that draws it clears it). The console still needs an active event, so the session moves to a survivor when
   * the one they were in went; deleting another row leaves the active event alone.
   */
  (await cookies()).set(DELETED_COOKIE, deletedLine({ ...gone, movedTo: anchor && !kept ? anchor.name : "", noneLeft: !anchor }), {
    path: "/",
    maxAge: DELETED_LINE_LIFETIME,
    sameSite: "lax",
    secure: SECURE_COOKIES,
    httpOnly: false,
  });

  // No tournaments left is not a reason to sign somebody out of their own
  // account — they are still who they were, and the next thing they will do is
  // create one.
  if (!anchor) redirect("/");
  await setActiveEvent(anchor.id);
  redirect(AFTER_DELETE);
}

/* ── Lifecycle ────────────────────────────────────────────────────────── */

/**
 * What "live" on a tournament still setting up says at this door (F2): publishing has ONE door, `publishToPlayers`
 * below, which asks the launch gate and tells the field. This door only completes and reopens.
 */
const LAUNCH_HAS_ITS_OWN_PRESS = `Use “${LAUNCH_WORDS.act}” to publish this tournament.`;

export async function setEventStatus(
  /**
   * The tournament the screen pressed from SHOWS (F2). A status move acted on whatever the session's cookie
   * named, so a stale tab — this one showing X while another tab switched the cookie to Y — completed or
   * reopened Y. Refused in words unless it is the session's own tournament (`adminForPress`).
   */
  shownEventId: string,
  status: string,
  /**
   * Must be EXACTLY true to complete a tournament the Free plan deletes on completion. A public endpoint: a
   * crafted "false" or 1 is truthy, and is answered with the question, not taken as yes (#1553 security review).
   */
  confirmDelete = false,
  /**
   * The yes to what completing asks about (rounds nobody played, a result that cannot be worked out): THE QUESTION'S OWN WORDS, sent back.
   * A bare yes was taken whatever had come up since the box was drawn, so a yes to a round nobody played completed past net skins that
   * could not be worked out, and nobody was told their stakes were going back. Any other words, or a yes with none, are asked again.
   * A bare `true` is a page from before that day, which can only ever say `true` again: it is told to reload.
   */
  agreedTo = "",
): Promise<{ ok: boolean; error?: string; wayOut?: WayOut; needsDeleteConfirm?: boolean; needsUnplayedConfirm?: boolean }> {
  const gate = await adminForPress(shownEventId, STATUS_STALE_WORDS);
  if ("error" in gate) return { ok: false, error: gate.error };
  const { eventId } = gate;
  // A status is moved, not set: see `statusMove` for the three things that
  // followed from writing whatever arrived, an unknown word read as "draft"
  // among them.
  const current = await prisma.event.findUnique({
    where: { id: eventId },
    select: { status: true, closesAt: true, organizationId: true, name: true, shape: true, bracketMode: true, bracketDraw: true, playSuspendedAt: true },
  });
  if (!current) return { ok: false, error: "That tournament no longer exists." };
  /**
   * ASKED OF THE STATE MACHINE (PR 4): the move is refused for exactly the
   * reason the dashboard's button is refused, in the same words — going live is
   * Launch (`refusals.launch`), completing is Complete (`refusals.complete`, and
   * its question about unplayed rounds), "live" on a completed one is Reopen.
   */
  const told = await tournamentStatusNow(eventId);
  if (!told) return { ok: false, error: "That tournament no longer exists." };
  const request = statusRequestOf(told.status, current.status, status);
  // A completion the machine refuses is told with the machine's own way out, for the press to say under its sentence.
  const next = told.status.nextAction;
  if (request.kind === "refuse" && status === "completed" && next?.kind === "complete" && next.wayOut) return { ok: false, error: request.error, wayOut: next.wayOut };
  if (request.kind === "refuse") return { ok: false, error: request.error };
  /**
   * GOING LIVE FROM SETTING UP IS NOT A STATUS MOVE HERE (F2, QA's C1). This door launched once and no
   * screen meant it to: the Reopen dialog sends "live", so a stale tab's Reopen launched the draft the cookie had
   * moved to. A launch the machine would allow is refused and pointed at Publish to players; one it would not is refused
   * above, in the launch gate's own words, as that press would say them.
   */
  if (request.kind === "launch") return { ok: false, error: LAUNCH_HAS_ITS_OWN_PRESS };
  const s = status;
  /**
   * REOPENING BRINGS A NAME BACK INTO PLAY (Ajay, 2026-11-01). A completed Spring Medal may share
   * its name with this year's; reopened, it would be two in play under one name, so it is refused
   * while another holds the name, and the organizer is told which and offered a free one.
   */
  const reopening = !holdsItsName(current) && holdsItsName({ status: s, shape: current.shape });
  const nameDoor = { organizationId: current.organizationId, name: current.name, selfId: eventId, door: "reopen" as const };
  if (reopening) {
    const taken = await tournamentNameRefusal(nameDoor);
    if (taken) return { ok: false, error: taken };
  }
  /**
   * A COMPLETED PAR TOURNAMENT IS READ-ONLY (Ajay, 2026-10-21): it stays open to view for fifteen
   * days and is then deleted. Reopening it would be a way round the fifteen days, so it is refused
   * — upgrading lifts it, because `wipesOnClose` no longer holds for a paid plan.
   */
  if (current.status === "completed" && s !== "completed" && (await wipesOnCloseFor(eventId))) {
    // The day it is DELETED at the club (`parDeletionBegins`, the sweep's own reading), worded as the club writes a day.
    const words = current.closesAt ? (await dayAtClubForEvent(eventId))(parDeletionBegins(current.closesAt, await zoneOfEvent(eventId))) : null;
    // `wipesOnCloseFor` has already said Par's terms hold here, which an archived tournament never
    // meets (it follows the lapsed-club archive instead), so this one is not archived.
    const refusal = reopenRefusal({ planTermsApply: true, plan: "free", shape: "stroke", archivedAt: null }, words);
    if (refusal) return { ok: false, error: refusal };
  }
  /**
   * FINISHING IS A STATEMENT, not a tidy-up.
   *
   * It publishes the standings as final and, on a free plan, starts the clock
   * the retention window runs on. Doing it with cards still waiting to be
   * signed off declares a winner from scores nobody has agreed.
   *
   * Only in the completing direction: re-opening a finished tournament is how
   * a club fixes exactly this, and a gate on the way back would be the app
   * refusing the remedy it just asked for.
   */
  if (request.kind === "complete") {
    /**
     * The refusal — a disputed result, one waiting to be signed off, nothing
     * scored at all (`finishRefusal`, `completingCheckFor`) — was the machine's,
     * above (`refusals.complete`).
     *
     * ROUNDS NOBODY HAS PLAYED ARE ASKED ABOUT FIRST (2026-10-31, the panel). Completing closes
     * every open round below, so a round with no scores would close as not played on one confirm.
     * Asked rather than refused — a committee may abandon a round — and refused only when nothing
     * at all was scored. Before the free plan's question, one topic at a time: this one is about
     * the golf, that one about keeping the tournament. A public endpoint, so a caller that did not
     * ask is answered with the question, as `confirmDelete` is; and so is a yes to another question,
     * which is what a page left open sends once something else has come up (24 Dec 2026).
     */
    if (request.asks && (agreedTo as unknown) === true) return { ok: false, error: oldScreenWords("Not completed") };
    if (request.asks && agreedTo !== request.asks) return { ok: false, needsUnplayedConfirm: true, error: request.asks };

    /**
     * ON THE FREE PLAN, COMPLETING IS DELETING (Ajay, 2026-09-29) — for a club
     * held to the published terms; `wipesOnClose` says exactly which.
     *
     * Never without `confirmDelete`. The button asks first, with the download
     * in front of the organizer, but this is a `"use server"` export and so a
     * public endpoint: a caller that did not ask is refused with the question
     * rather than trusted to have asked it. Checked after `finishRefusal`, so a
     * tournament with cards still disputed is never deleted as "finished".
     */
    /**
     * …AND SINCE 2026-10-21 COMPLETING KEEPS IT, READ-ONLY, FOR FIFTEEN DAYS (Ajay: "keep it for 15
     * days"). Deleting it on the spot took the link the members had just been sent, and the
     * settle-up, at prize-giving. Completing now stamps `closesAt` fifteen days on
     * (`closesAtOnComplete`), and the daily sweep (`sweepClosedPar`) deletes it then. Still asked
     * first: the organizer is told when it goes.
     */
    if (await wipesOnCloseFor(eventId)) {
      if (confirmDelete !== true) return { ok: false, needsDeleteConfirm: true, error: WIPE_ON_CLOSE };
      await prisma.event.update({
        where: { id: eventId },
        // The club's days (P1, 22 Dec 2026): completed on its day C, kept through the whole of C+15, deleted on C+16.
        data: { closesAt: closesAtOnComplete(current.closesAt, await zoneOfEvent(eventId), new Date()) },
      });
    }
  }
  // Stamp the completion time, because on a free plan it starts the clock the
  // retention window runs on. Reopening a tournament clears it: a club that
  // un-completes an event has said the result isn't final, and the countdown
  // to deleting it should not keep running underneath them.
  const now = new Date();
  const reopened = current.status === "completed" && s !== "completed";
  /**
   * COMPLETING ENDS A SUSPENSION, IN THE SAME WRITE (Golf's ruling 4, 28 Dec 2026). A tournament completed while play
   * was suspended kept the suspension for ever: "Play is suspended" over a final result, and a Resume play that told
   * the whole field to play on in a tournament that was over. It ends here with a line in the record and nothing
   * else: no siren and no "Play resumed", because nobody is to play on. Reopening clears one stored on a tournament
   * completed before this day, so a suspension from the day it ended never comes back with the reopening.
   */
  const endsSuspension = s === "completed" || reopened;
  const write = {
    where: { id: eventId },
    data: { status: s, completedAt: s === "completed" ? now : null, ...(endsSuspension ? { playSuspendedAt: null, playSuspendedNote: "" } : {}) },
  };
  // REOPENING A RESULT TAKES ITS WINNERS BACK TO "CONFIRM AGAIN", in the one transaction (`takeBackAwards`, U1).
  const actor = reopened ? await actorName() : "";
  const reopenIt = () =>
    prisma.$transaction(
      async (tx) => {
        await lockEventFirst(tx, eventId);
        await takeBackAwards(tx, eventId, TOURNAMENT_REOPENED, actor);
        return tx.event.update(write);
      },
      { maxWait: 5_000, timeout: 15_000 },
    );
  const moved = await refusedIfBusy(() => withNameBackstop(reopened ? reopenIt : () => prisma.event.update(write), nameDoor), EVENT_BUSY_REFUSAL);
  if (!moved.ok) return { ok: false, error: moved.error };
  /**
   * AND THE CONSOLE STAYS ON IT (2026-10-10). With no active-event cookie — a
   * fresh device, a new browser — the console shows the organizer's tournament
   * being played NOW (`landingEvent`). Completing it stops it being that, so
   * the very next screen silently became a different live tournament of the
   * club's: walked as a secretary who pressed Complete and then read another
   * event's leaderboard, at the moment the prizes were to be awarded from this
   * one. Pinned here, by the act that would otherwise move them.
   */
  await setActiveEvent(eventId);
  // THE TRAIL (PR 5b; panel 8.0 F1): Complete and Reopen each leave a line, as Launch does. Complete's is written below, once the
  // rounds are closed.
  if (reopened) {
    await logAudit(eventId, "tournament-reopened", "Reopened the completed tournament to correct it. The result is no longer final.");
  }
  /**
   * COMPLETING CLOSES EVERY ROUND STILL OPEN — Ajay's call, 2026-09-26.
   *
   * A round is over when the organizer says so (#577), and marking the
   * tournament Completed is the organizer saying so about all of them. Without
   * this the seeded Club Championship was Completed with round 2 still open,
   * so the players cut after round 1 were still ranked among the finishers —
   * one on +14 over 18 holes above two who played all 36 — because
   * `missedAClosedRound` only unranks a player for a round somebody closed.
   *
   * Only rounds still open are stamped, so a round the committee closed
   * earlier keeps its own time. REOPENING does not undo it: closing blocks no
   * card (a late one still counts the moment it is entered), and each round
   * can be re-opened on Rounds & formats, which is where a committee
   * correcting one round goes anyway.
   *
   * A PUBLISHED DRAW IS NOT ASKED, AND IS LEFT OWED A CHECK (Golf Product Lead, 23 Dec 2026): completing calls off a knockout
   * nobody finished, so nobody's opponent is moved as the result is declared; reopened, the draw is asked before a result is
   * recorded on it (`closedWithoutAsking`, `askTheOwedDraw`). A DIVISION INTO FLIGHTS nobody has fixed yet is owed the same, for whoever
   * has left it: marked on the knockout's own round, before the rounds are closed (24 Dec 2026, `flightsOwedACheck`).
   */
  if (s === "completed") {
    // Every round, not only the open ones: a round is NAMED by where it sits in
    // the whole tournament (`roundLabel`), which a subset cannot answer.
    const all = await prisma.stage.findMany({
      where: { eventId },
      orderBy: { position: "asc" },
      select: { id: true, type: true, description: true, position: true, closedAt: true },
    });
    const open = all.filter((st) => st.closedAt === null && isPlayingRound(st.type));
    if (open.length > 0) {
      const { flightsNotFixedYet } = await import("@/lib/services/knockout-result");
      const division = (await flightsNotFixedYet(prisma, eventId)) ? all.filter((st) => isKnockoutRound(st.type)).map((st) => st.id) : [];
      if (division.length > 0) await prisma.stage.updateMany({ where: { id: { in: division } }, data: { drawOwedAt: now } });
      const owed = closedWithoutAsking(current, all);
      // One statement for each, a round's close and its mark in the same one: neither is ever there without the other.
      if (owed.length > 0) await prisma.stage.updateMany({ where: { id: { in: owed } }, data: { closedAt: now, drawOwedAt: now } });
      const rest = open.map((st) => st.id).filter((id) => !owed.includes(id));
      if (rest.length > 0) await prisma.stage.updateMany({ where: { id: { in: rest } }, data: { closedAt: now } });
      await logAudit(
        eventId,
        "round-closed",
        `Completing the tournament closed ${open
          .map((st) => roundInWords(all, st.id))
          .join(", ")}. Anybody without a complete card for a closed round no longer holds a place on a stroke board.`,
      );
    }
    // After the rounds are closed (28 Dec 2026): a line that cannot be written then leaves no round open on a completed tournament,
    // where the press that would close it is not offered again.
    // Only a suspension that was in force says it ended: one found stored on reopening had ended when it was completed.
    if (current.playSuspendedAt) await logAudit(eventId, "play-suspension-ended", SUSPENSION_ENDED_BY_COMPLETING);
    await logAudit(eventId, "tournament-completed", "Completed the tournament. The result is final and every open round is closed.");
  }
  await refresh();
  return { ok: true };
}

/**
 * PUBLISH TO PLAYERS (S4): THE ONE DOOR. The tournament goes live, its set-up is fixed, and every saved tee sheet is shown to
 * players with it. The rule is `publishToPlayers` (`domain/publish-to-players.ts`), the act `publishToPlayersNow`
 * (`services/publish-to-players.ts`), which nothing else calls.
 *
 * WHO MAY PRESS: the Organizer of the tournament ON SCREEN, and nobody else. An Assistant may publish a tee sheet; this press
 * also fixes the set-up, so it is not theirs. `adminForPress` refuses, before any read or write, a press whose screen shows
 * another tournament than the one the session now names (a second tab moved the cookie), and an archived one in words.
 *
 * The one argument is the only thing taken from the caller. Which sheets go out is worked out here, on the server.
 */
export async function publishToPlayers(shownEventId: string): Promise<{ ok: boolean; error?: string; said?: string }> {
  const gate = await adminForPress(shownEventId, "Only an Organizer can publish this tournament to players.");
  if ("error" in gate) return { ok: false, error: gate.error };
  // An instant to stamp, not a club's day: which day it is, is asked of the club inside.
  const res = await publishToPlayersNow(gate.eventId, new Date());
  if (!res.ok) return { ok: false, error: res.error };
  // A straight knockout's draw is published by this press: from here a withdrawal is a walkover.
  await drawAgain(gate.eventId);
  await refresh();
  return { ok: true, said: res.said };
}

/*
 * THE BLANKET UNLOCK IS GONE (PR 5b retired opening it; state machine PR 9b
 * deleted its last action, the dashboard's "Lock setup again"). Its flag on the
 * row is no longer read — a tournament that held it is locked like any other —
 * and the column is dropped after launch (9d). The committee correction below
 * is the one way to change a launched tournament's setup.
 */

/**
 * OPEN A COMMITTEE CORRECTION ON ONE SCOPE (PR 5b; TD Q2, panel 8.1).
 *
 * The Committee may correct its own errors (Rule 20.2d); the Terms of the
 * Competition are not changed once play has started except in exceptional
 * circumstances (Committee Procedures, Section 5A). So: the Organizer only
 * (`requireAdminEvent`); on a launched tournament that is not completed (for a
 * completed one Reopen is the remedy); ONE scope, and only one whose lock is by
 * launch or by the draw — never over recorded scores or results
 * (`correctionRefusal`); a reason of 10–200 characters, which goes in Recent
 * changes with the Organizer's name (`committee-correction`); open until Done
 * (`endCorrection`) or the end of the CLUB's day (`endOfClubDay(zone)`),
 * whichever comes first — never overnight, as `configUnlocked` was.
 *
 * One at a time: opening a second scope replaces the first, and the record says
 * both happened — a closing line for the first, then the opening line for the
 * second, which says when it ends (panel review of 5b, must-fix 3).
 */
export async function openCorrection(scope: string, reason: string): Promise<{ ok: boolean; error?: string }> {
  const eventId = await requireAdminEvent();
  if (!(LOCK_SCOPES as readonly string[]).includes(scope)) return { ok: false, error: "Choose which part of setup to open." };
  const facts = await lockFactsFor(eventId);
  if (!facts) return { ok: false, error: "This tournament could not be found." };
  if (!isLaunched(facts.status)) return { ok: false, error: "Nothing is locked before publishing — change it directly." };
  if (isFinished(facts.status)) return { ok: false, error: "The tournament is completed. Reopen it on the dashboard to change anything." };
  const clean = String(reason ?? "").trim();
  const badReason = correctionReasonRefusal(clean);
  if (badReason) return { ok: false, error: badReason };
  // The locks as they stand with NO correction, so an open correction on this very scope reads as locked and may be renewed.
  const refused = correctionRefusal(locksFor({ ...facts, correction: null }), scope as LockScope);
  if (refused) return { ok: false, error: refused };
  const session = await getSession();
  const by = session?.name || "The Organizer";
  const zone = await zoneOfEvent(eventId);
  const until = endOfClubDay(zone);
  // A correction still standing on another scope (or this one) is closed by this press: the record says so before it says what opened.
  if (facts.correction) await logAudit(eventId, "committee-correction", correctionClosedLine(facts.correction, by, "replaced"), { actor: by });
  await prisma.event.update({
    where: { id: eventId },
    data: { correctionScope: scope, correctionReason: clean, correctionBy: by, correctionUntil: until },
  });
  await logAudit(eventId, "committee-correction", correctionOpenedLine({ scope: scope as LockScope, by, reason: clean, until: until.toISOString() }, zone, (await formattingForEvent(eventId)).locale), { actor: by });
  await refresh();
  return { ok: true };
}

/**
 * Done: the correction closes now, and the record says who closed it. Idempotent
 * — nothing open is simply nothing, and a correction that already LAPSED with
 * the club's day (`openCorrectionOf` reads it as none) is cleared with no line:
 * its opening line said when it ended (panel review of 5b, must-fix 3).
 */
export async function endCorrection(): Promise<{ ok: boolean; error?: string }> {
  const eventId = await requireAdminEvent();
  const row = await prisma.event.findUnique({
    where: { id: eventId },
    select: { correctionScope: true, correctionReason: true, correctionBy: true, correctionUntil: true },
  });
  if (!row) return { ok: false, error: "This tournament could not be found." };
  const standing = openCorrectionOf(row, new Date());
  await prisma.event.update({
    where: { id: eventId },
    data: { correctionScope: null, correctionReason: null, correctionBy: null, correctionUntil: null },
  });
  if (standing) {
    const closedBy = (await getSession())?.name || "The Organizer";
    await logAudit(eventId, "committee-correction", correctionClosedLine(standing, closedBy), { actor: closedBy });
  }
  await refresh();
  return { ok: true };
}

/* ── Prizes & payouts ─────────────────────────────────────────────────── */

/**
 * THE PURSE IS MONEY, SO IT LEAVES A TRAIL.
 *
 * These four wrote `Prize` — what a club is putting up and who takes it — with
 * nothing recording who changed it, while every other money action in the app
 * audits. `setPrizeWinner` is the sharp end: it awards a named person a sum,
 * and "who decided that" had no answer anywhere.
 *
 * Found by sweeping every server action that writes a money row for the audit
 * line beside it, 2026-09-13. Same sweep, same day, as the whole of skins.ts.
 */
export async function addPrize(category: string, amount: number, detail = ""): Promise<{ ok: boolean; error?: string }> {
  const eventId = await requireStaffEvent();
  // The prize table is what was OFFERED: shut at completion, Reopen the way out (PR L). Awarding it is not (`setPrizeWinner`).
  const locked = await refuseIfLocked(eventId, "money", "change the prizes");
  if (locked) return locked;
  // REFUSED IN WORDS (the text-box crawl, 2026-10-21): a blank name returned
  // nothing, and the screen pressing Add said nothing; an impossible amount
  // was stored as no prize. See `prize-amount.ts`.
  const clean = String(category ?? "").trim();
  if (!clean) return { ok: false, error: PRIZE_CATEGORY_BLANK };
  if (clean.length > PRIZE_CATEGORY_MAX) return { ok: false, error: `Keep the prize's name to ${PRIZE_CATEGORY_MAX} characters.` };
  const cleanDetail = String(detail ?? "").trim();
  if (cleanDetail.length > PRIZE_DETAIL_MAX) return { ok: false, error: `Keep the detail to ${PRIZE_DETAIL_MAX} characters.` };
  const sum = typeof amount === "number" ? amount : Number.NaN;
  const badAmount = prizeAmountRefusal(sum);
  if (badAmount) return { ok: false, error: badAmount };
  const agg = await prisma.prize.aggregate({ where: { eventId }, _max: { position: true } });
  await prisma.prize.create({
    data: {
      eventId,
      category: clean,
      detail: cleanDetail,
      amount: sum,
      position: (agg._max.position ?? 0) + 1,
      // A line typed by hand counts toward one prize per player unless its
      // name says it is a skill prize — switchable on the row.
      countsForOnePrize: !looksLikeSkillPrize(clean),
    },
  });
  await logAudit(eventId, "prize.add", `${clean}${sum > 0 ? ` — ${sum}` : ""}`);
  await refresh();
  return { ok: true };
}

/** A prize line's facts (D19-UNTOUCHED-BOX): its amount decides money (rule 2); its name and detail are plain text (rule 3). */
const PRIZE_FACTS: readonly SeenFact[] = [
  { name: "amount", parts: ["amount"], decides: true },
  { name: "category", parts: ["category"], decides: false },
  { name: "detail", parts: ["detail"], decides: false },
];
/** A prize's amount as the club writes it: `Prize.amount` is in WHOLE units, unlike every other money column. */
const prizeWords = (amount: number, currency: string) => moneyWords(Math.round(amount * 10 ** minorUnitDigits(currency)), currency);
/** A prize amount refused over one the secretary never saw, naming the one held: a Clear is said as a Clear (the review of 23 Dec, item 9). */
async function prizeRefusal(eventId: string, held: number, typed: number | undefined): Promise<{ ok: false; error: string; changed: Record<string, unknown> }> {
  const currency = await currencyForEvent(eventId);
  const now = prizeWords(held, currency);
  await refresh();
  return { ok: false, error: typed === 0 ? clearedOverUnseen(now) : typedOverUnseen(now, prizeWords(typed ?? 0, currency)), changed: { amount: held } };
}

export async function updatePrize(
  prizeId: string,
  /** `saw`: the amount the box showed when the typing began (D19-UNTOUCHED-BOX, `domain/seen-figure.ts`). */
  data: { category?: string; detail?: string; amount?: number; saw?: Saw },
): Promise<{ ok: boolean; error?: string; changed?: Record<string, unknown> }> {
  prizeId = oneId(prizeId) ?? "";
  const eventId = await requireStaffEvent();
  const locked = await refuseIfLocked(eventId, "money", "change the prizes");
  if (locked) return locked;
  const patch: { category?: string; detail?: string; amount?: number } = {};
  if (data.category !== undefined) {
    const category = String(data.category).trim();
    if (!category) return { ok: false, error: PRIZE_CATEGORY_BLANK };
    if (category.length > PRIZE_CATEGORY_MAX) return { ok: false, error: `Keep the prize's name to ${PRIZE_CATEGORY_MAX} characters.` };
    patch.category = category;
  }
  if (data.detail !== undefined) {
    const detail = String(data.detail).trim();
    if (detail.length > PRIZE_DETAIL_MAX) return { ok: false, error: `Keep the detail to ${PRIZE_DETAIL_MAX} characters.` };
    patch.detail = detail;
  }
  if (data.amount !== undefined) {
    // An impossible amount is REFUSED and the prize keeps what it had. This
    // used to store it as no prize — "-5" made the purse smaller without a word.
    const sum = typeof data.amount === "number" ? data.amount : Number.NaN;
    const badAmount = prizeAmountRefusal(sum);
    if (badAmount) return { ok: false, error: badAmount };
    patch.amount = sum;
  }
  // The amount decides money: one typed over a figure the secretary never saw is refused, naming the one held (rule 2); the same
  // amount sent again is Saved (rule 4). The held amount is in the WHERE of the write, so one landed between this read and the
  // write is refused too, from a fresh read.
  let moved = { count: 0 };
  let written: typeof patch = {};
  for (let attempt = 0; attempt < 2 && moved.count === 0; attempt++) {
    const held = await prisma.prize.findFirst({ where: { id: prizeId, eventId }, select: { amount: true, category: true, detail: true } });
    if (!held) break;
    const seen = pressAsSeen(PRIZE_FACTS, held, { ...patch, saw: data?.saw });
    if (!seen.ok) return prizeRefusal(eventId, held.amount, patch.amount);
    written = onlyWritten(patch, seen.write);
    if (Object.keys(written).length === 0) return { ok: true }; // the club holds it already
    moved = await prisma.prize.updateMany({ where: { id: prizeId, eventId, ...seen.guard }, data: written });
  }
  // Only what happened is on the record: a prize that is not this
  // tournament's changes nothing, and used to be logged as edited all the same
  // (the class of `disputeMatch`, 2026-10-11).
  if (moved.count === 0) {
    // Not written at either try: either the prize is gone, or its amount moved at both writes. Said for what it is (review item 9).
    const now = await prisma.prize.findFirst({ where: { id: prizeId, eventId }, select: { amount: true, category: true, detail: true } });
    if (!now) return { ok: false, error: "That prize isn't in this tournament." };
    return prizeRefusal(eventId, now.amount, patch.amount);
  }
  // What actually changed, rather than "a prize was edited" — the amount is
  // the half somebody would come back and ask about.
  await logAudit(
    eventId,
    "prize.update",
    Object.entries(written).map(([k, v]) => `${k}: ${v}`).join(", ") || "no change",
  );
  await refresh();
  return { ok: true };
}

export async function setPrizeWinner(
  prizeId: string,
  winnerId: string,
): Promise<{ ok: boolean; error?: string; choose?: boolean }> {
  prizeId = oneId(prizeId) ?? "";
  const eventId = await requireStaffEvent();
  /**
   * A PRIZE GOES TO SOMEBODY IN THE FIELD, AND THE RECORD NAMES THEM
   * (2026-10-11).
   *
   * The same door as `setBracketWinner`, one room along: any id was stored as
   * the winner, the audit line was written whether or not a prize of this
   * tournament was touched, and it named the winner by row id — "Awarded to
   * player cmx…", in a log whose whole job is to be read by a committee.
   */
  const id = typeof winnerId === "string" ? winnerId : "";
  const awardedTo = id
    ? await prisma.player.findFirst({ where: { id, eventId }, select: { name: true } })
    : null;
  if (id && !awardedTo) return { ok: false, error: "A prize goes to somebody in this tournament's field." };
  /**
   * AN AWARD WAITS FOR THE RESULT (walk A, WA-1): a recorded award names a winner to every entrant, so it is made once play is
   * over (every round closed) or after completion, never while a card can still change the order. Taking an award BACK is never
   * refused. One predicate (`prizeAwardRefusal`), asked here, the sink, and drawn by the screens from the same answer. And
   * asked AGAIN under the Event lock below (L2): a round re-opened between this look and that lock has taken every award
   * back, and this one would land after it and stand over an open round.
   */
  const today = await todayForEvent(eventId);
  if (id) {
    const told = await tournamentStatusNow(eventId);
    const waits = told ? prizeAwardRefusal(prizeAwardWhenOf(told)) : null;
    if (waits) return { ok: false, error: waits };
  }
  /**
   * ONE PRIZE PER PLAYER IS KEPT HERE, where the award is saved — not only in
   * the picker, which is a guard a later screen could forget to draw
   * (2026-10-21). Read and written under a lock on the tournament's row, so two
   * awards pressed at once on two phones cannot both see the player holding
   * nothing. `choose` tells the screen the remedy is another name, not a reload.
   */
  const outcome = await refusedIfBusy(
    () =>
      prisma.$transaction(
        async (tx): Promise<{ ok: boolean; error?: string; choose?: boolean }> => {
          await lockEventFirst(tx, eventId);
          if (id) {
            const told = await tournamentStatusUnderLock(tx, eventId, today);
            const waits = told ? prizeAwardRefusal(prizeAwardWhenOf(told)) : null;
            if (waits) return { ok: false, error: waits };
          }
          const event = await tx.event.findUnique({ where: { id: eventId }, select: { onePrizePerPlayer: true } });
          const holdings = await prizeHoldings(tx, eventId);
          if (!holdings.some((p) => p.id === prizeId)) return { ok: false, error: "That prize isn't in this tournament." };
          const refusal = onePrizeRefusal({
            on: !!event?.onePrizePerPlayer,
            prizes: holdings,
            prizeId,
            playerId: id,
            playerName: awardedTo?.name ?? "",
            // Only the rule asks which prizes are gross ones.
            names: event?.onePrizePerPlayer ? await prizeNamesNow(tx, eventId) : NO_NAMES,
          });
          if (refusal) return { ok: false, error: refusal, choose: true };
          await tx.prize.updateMany({ where: { id: prizeId, eventId }, data: { winnerId: id || null } });
          return { ok: true };
        },
        { maxWait: 5_000, timeout: 15_000 },
      ),
    EVENT_BUSY_REFUSAL,
  );
  if (!outcome.ok) return outcome;
  await logAudit(eventId, "prize.winner", awardedTo ? `Awarded to ${awardedTo.name}` : "Winner cleared");
  await refresh();
  return { ok: true };
}

type PrizeTx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** Every award on the tournament's prize list, as the rule reads it. */
async function prizeHoldings(tx: PrizeTx, eventId: string): Promise<PrizeHolding[]> {
  const rows = await tx.prize.findMany({
    where: { eventId },
    orderBy: { position: "asc" },
    select: { id: true, category: true, winnerId: true, countsForOnePrize: true },
  });
  return rows.map((r) => ({ id: r.id, category: r.category, winnerId: r.winnerId, counts: r.countsForOnePrize }));
}

/** One writer at a time on a tournament's awards and its one-prize rule. */
async function lockEventForPrizes(tx: PrizeTx, eventId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${eventId} FOR UPDATE`;
}

/**
 * Players' names for a refusal that names them — read on the TRANSACTION's own
 * connection (2026-11-09).
 *
 * This used to read through the bare `prisma` client from inside the open
 * transaction, so the transaction held one pooled connection while the read
 * waited for a second. In the nightly round (G26-1-nightly, Firefox) that read
 * stalled past the transaction's five seconds; the commit then failed with
 * P2028 "Transaction already closed", the action threw instead of answering,
 * and the organizer's Prizes screen became "This screen didn't load" where the
 * refusal in words should have been. A read inside a transaction goes on the
 * transaction's client, and only there — the transaction then needs exactly one
 * connection, and nothing it waits for is outside its own timeout.
 */
async function prizeWinnerNames(tx: PrizeTx, eventId: string, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await tx.player.findMany({ where: { eventId, id: { in: ids } }, select: { id: true, name: true } });
  return new Map(rows.map((r) => [r.id, r.name]));
}

/**
 * The tick-box "One prize per player", on Prizes.
 *
 * TICKING IT WHILE SOMEBODY HOLDS TWO COUNTING PRIZES IS REFUSED, naming who and
 * what. Ticking it anyway and listing the clash would leave the tournament in a
 * state its own rule says cannot exist — the report would name one player for
 * two placings under a line saying one prize per player — and nothing would say
 * which of the two awards the rule meant to undo. That is the committee's
 * choice, so the tick waits for them to clear one; nothing changes silently.
 * Unticking is never refused.
 */
export async function setOnePrizePerPlayer(on: boolean): Promise<{ ok: boolean; error?: string }> {
  const eventId = await requireStaffEvent();
  const locked = await refuseIfLocked(eventId, "money", "change the one-prize rule");
  if (locked) return locked;
  const want = on === true;
  const outcome = await prisma.$transaction(async (tx) => {
    await lockEventForPrizes(tx, eventId);
    if (want) {
      const holdings = await prizeHoldings(tx, eventId);
      const names = await prizeWinnerNames(tx, eventId, holdings.flatMap((p) => (p.winnerId ? [p.winnerId] : [])));
      const refusal = onePrizeTickRefusal(holdings, (pid) => names.get(pid) ?? "");
      if (refusal) return { ok: false, error: refusal };
    }
    await tx.event.update({ where: { id: eventId }, data: { onePrizePerPlayer: want } });
    return { ok: true };
  });
  if (!outcome.ok) return outcome;
  await logAudit(eventId, "prize.rule", want ? "One prize per player: on" : "One prize per player: off");
  await refresh();
  return { ok: true };
}

/**
 * Whether one line counts toward one prize per player — the switch on its row.
 *
 * Switching a line ON is refused where it would give its winner a second
 * counting prize, for the reason the tick above is: the rule must never be
 * found already broken.
 */
export async function setPrizeCounts(prizeId: string, counts: boolean): Promise<{ ok: boolean; error?: string }> {
  prizeId = oneId(prizeId) ?? "";
  const eventId = await requireStaffEvent();
  const locked = await refuseIfLocked(eventId, "money", "change the one-prize rule");
  if (locked) return locked;
  const want = counts === true;
  const outcome = await prisma.$transaction(async (tx) => {
    await lockEventForPrizes(tx, eventId);
    const event = await tx.event.findUnique({ where: { id: eventId }, select: { onePrizePerPlayer: true } });
    const holdings = await prizeHoldings(tx, eventId);
    const prize = holdings.find((p) => p.id === prizeId);
    if (!prize) return { ok: false, error: "That prize isn't in this tournament." };
    if (want && event?.onePrizePerPlayer && prize.winnerId) {
      const names = await prizeWinnerNames(tx, eventId, [prize.winnerId]);
      const refusal = onePrizeRefusal({
        on: true,
        prizes: holdings.map((p) => (p.id === prizeId ? { ...p, counts: true } : p)),
        prizeId,
        playerId: prize.winnerId,
        playerName: names.get(prize.winnerId) ?? "",
        names: await prizeNamesNow(tx, eventId),
      });
      if (refusal) {
        const held = holdings.find((p) => p.id !== prizeId && p.counts && p.winnerId === prize.winnerId);
        return {
          ok: false,
          error: `${names.get(prize.winnerId) ?? "Its winner"} already has ${held?.category ?? "a prize that counts"}, so ${prize.category} can't count as well. Clear one of the two awards first.`,
        };
      }
    }
    await tx.prize.updateMany({ where: { id: prizeId, eventId }, data: { countsForOnePrize: want } });
    return { ok: true, category: prize.category };
  });
  if (!outcome.ok) return { ok: false, error: outcome.error };
  await logAudit(eventId, "prize.counts", `${"category" in outcome ? outcome.category : "A prize"}: ${want ? "counts" : "does not count"} toward one prize per player`);
  await refresh();
  return { ok: true };
}

export async function removePrize(prizeId: string) {
  prizeId = oneId(prizeId) ?? "";
  const eventId = await requireStaffEvent();
  const locked = await refuseIfLocked(eventId, "money", "change the prizes");
  if (locked) return locked;
  // Read before it goes, or the line says nothing but an id nobody can look up.
  const gone = await prisma.prize.findFirst({
    where: { id: prizeId, eventId },
    select: { category: true, amount: true },
  });
  // Nothing of this tournament's by that id: nothing is removed, and nothing
  // is written. It used to log "Removed a prize" for a prize it never had.
  if (!gone) return;
  await prisma.prize.deleteMany({ where: { id: prizeId, eventId } });
  await logAudit(eventId, "prize.remove", prizeRemovedWords(gone.category, gone.amount));
  await refresh();
}

/**
 * Apply a named prize STRUCTURE — several editable lines in one action, so a
 * committee stops retyping the same list every medal.
 *
 * The lines come from `prizeStructureLines`, the one resolver a preview would
 * read too, so what the button offers and what it adds cannot drift. It adds
 * rows and nothing else: amounts stay at zero for the club to set, no winner is
 * named, and no skins/sweep/settle-up maths is touched — hard rule 7 holds
 * because this is data entry, not money. Audited like every other write to the
 * purse (`addPrize` and friends above), and a flight structure reads the
 * event's actual flights so it scales with the draw rather than assuming three.
 */
export async function applyPrizeStructure(key: string): Promise<{ ok: boolean; error?: string }> {
  const eventId = await requireStaffEvent();
  const locked = await refuseIfLocked(eventId, "money", "change the prizes");
  if (locked) return locked;
  // An unknown structure is refused by name, not treated as one with no lines.
  if (!prizeStructure(key)) return { ok: false, error: "That isn't one of the prize structures." };
  // Real flights only — a carrier is a structural row, not a division a prize
  // is won in, so `isCarrier: false` exactly as every other flight read does.
  const flights = await prisma.group.findMany({
    where: { eventId, isCarrier: false },
    orderBy: { position: "asc" },
    select: { name: true },
  });
  // Named as every board names the flight — "Flight A — Winner", not the bare
  // stored "A — Winner" — so the Prizes picker can match the prize to its
  // flight and a member reading the prize list recognises their flight.
  const lines = prizeStructureLines(key, { flights: flights.map((f, i) => flightLabel(f.name, i)) });
  // A flight structure on a field with no flights adds nothing — AND SAYS SO.
  // It returned in silence: the button was pressed and nothing appeared, which
  // a secretary cannot tell from the app being broken (2026-10-10).
  if (lines.length === 0) {
    return {
      ok: false,
      error: "This field isn't drawn into flights yet, so there are no flight winners to add. Draw the flights on Flights & groups first.",
    };
  }

  const agg = await prisma.prize.aggregate({ where: { eventId }, _max: { position: true } });
  let position = agg._max.position ?? 0;
  await prisma.prize.createMany({
    data: lines.map((line) => ({
      eventId,
      category: line.category.trim(),
      detail: (line.detail ?? "").trim(),
      amount: 0,
      position: (position += 1),
      countsForOnePrize: line.counts,
    })),
  });
  await logAudit(eventId, "prize.structure", `${key} — added ${lines.length} line${lines.length === 1 ? "" : "s"}`);
  await refresh();
  return { ok: true };
}

/* ── Announcements (player communications) ────────────────────────────── */

/**
 * THE BOUNDARY (B153): the payload is parsed before anything is written (`cleanAnnouncement`, one place for the
 * lengths and the words), and a post is budgeted per staff member per event (`announcement-post`). A refusal is
 * `{ ok: false, error }`, never a throw, and the composer shows it where the press was.
 */
export async function addAnnouncement(
  title: unknown,
  body: unknown,
  pinned: unknown = false,
): Promise<{ ok: true } | { ok: false; error: string; field?: AnnouncementField }> {
  const eventId = await requireStaffEvent();
  const clean = cleanAnnouncement(title, body, pinned);
  if (!clean.ok) return clean;
  const session = await getSession();
  const budget = await checkRateLimit("announcement-post", `${session?.userId ?? ""}:${eventId}`);
  if (!budget.allowed) return { ok: false, error: budget.message };
  await prisma.announcement.create({ data: { eventId, ...clean.value } });
  await refresh();
  return { ok: true };
}

export async function toggleAnnouncementPin(announcementId: unknown, pinned: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  const eventId = await requireStaffEvent();
  const id = cleanAnnouncementId(announcementId);
  if (!id.ok) return id;
  const flag = cleanPinFlag(pinned);
  if (!flag.ok) return flag;
  await prisma.announcement.updateMany({ where: { id: id.value, eventId }, data: { pinned: flag.value } });
  await refresh();
  return { ok: true };
}

export async function removeAnnouncement(announcementId: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  const eventId = await requireStaffEvent();
  const id = cleanAnnouncementId(announcementId);
  if (!id.ok) return id;
  await prisma.announcement.deleteMany({ where: { id: id.value, eventId } });
  await refresh();
  return { ok: true };
}

/** A knockout with a result is not divided again, nor its arrangement changed (CP 5A): the result is cleared first. */
const KNOCKOUT_HAS_RESULTS = "This knockout has results. Clear them before changing how the field is divided.";

/**
 * Choose how the knockout is arranged.
 *
 * Organizer-only and blocked once the tournament is locked: changing the shape
 * of a bracket mid-event would redraw who plays whom, which is a rule change
 * rather than a setting.
 *
 * THE ROUNDS' LOCK, NOT THE DRAW'S. The arrangement is setup — the Terms of the
 * Competition, which are not changed once play has started (Committee
 * Procedures 5A) — and it is drawn on the knockout round's card on Rounds &
 * formats, under that screen's rounds lock. The DRAW scope is the wrong guard:
 * in a knockout in flights it stays OPEN while live until the first result,
 * because dividing the field is the draw (`locksOf`) — so asking it let a live
 * flighted knockout be switched to one bracket, wiping the division, with no
 * correction and no record (`a-knockout-in-flights.audit.test.ts`).
 */
export async function setBracketMode(mode: string): Promise<{ ok: boolean; error?: string; said?: string; lock?: ScopeLock }> {
  const eventId = await requireAdminEvent();
  // A report waiting is a tie played (Q3): another arrangement would move it under the report. Said first, in the
  // words that name it (5.3-b), because it is the reason the Committee can act on; the rounds' lock follows.
  if (isBracketMode(mode)) {
    const current = await prisma.event.findUnique({ where: { id: eventId }, select: { bracketMode: true } });
    const held = current && current.bracketMode !== mode ? await reportsHold(eventId, "draw") : "";
    if (held) return { ok: false, error: held };
  }
  const locked = await refuseIfLocked(eventId, "rounds", "change the bracket’s arrangement");
  if (locked) return locked;
  if (!isBracketMode(mode)) return { ok: false, error: "Unknown bracket arrangement." };
  /**
   * ANY CHANGE OF ARRANGEMENT, ONLY BEFORE A RESULT (12 Dec 2026; into and out
   * of flights since 2026-10-12).
   *
   * Results are kept by their place in the draw, and another arrangement is
   * another draw: one bracket turned into two flights put the ties of the top
   * half where half the results no longer fitted, so ties that had been played
   * read as unplayed and their winners were out of the next round. The Terms of
   * the Competition are not changed once play has begun (Committee Procedures
   * 5A), so it waits until the results are cleared, in setup and under a
   * correction too. Into or out of flights takes the stored draw with it: a
   * division means nothing to one bracket, and a flat list nothing to flights.
   *
   * ASKED UNDER THE EVENT'S LOCK (n14, 5.3, 23 Dec 2026): whether anything has been played, results or a report
   * waiting, is asked on the write's own transaction after it has taken the lock (`drawHeldUnderLock`), so a result or
   * a report that lands while this door decides is seen, and the arrangement is left as it was.
   */
  const current = await prisma.event.findUnique({ where: { id: eventId }, select: { bracketMode: true } });
  if (current && current.bracketMode !== mode && (mode === "flights" || current.bracketMode === "flights")) {
    const kept = await keepDivision(eventId, { bracketMode: mode, bracketDraw: "" }, "change the bracket’s arrangement", "draw");
    if ("ok" in kept) return kept;
    await drawAgain(eventId);
    await logAudit(eventId, "knockout.arrangement", `Knockout arrangement set to ${mode}${prizeLinesRecorded(kept)}`);
    await refresh();
    return { ok: true, ...saidOfPrizes(kept) };
  }
  const { drawHeldUnderLock } = await import("@/lib/services/knockout-result");
  const moved = await refusedIfBusy(
    () =>
      prisma.$transaction(async (tx) => {
        await lockEventFirst(tx, eventId);
        const was = await tx.event.findUnique({ where: { id: eventId }, select: { bracketMode: true } });
        const held = was && was.bracketMode !== mode ? await drawHeldUnderLock(tx, eventId, "draw", KNOCKOUT_HAS_RESULTS) : "";
        if (held) return { ok: false as const, error: held };
        await tx.event.update({ where: { id: eventId }, data: { bracketMode: mode } });
        return { ok: true as const };
      }, { maxWait: 5_000, timeout: 15_000 }),
    EVENT_BUSY_REFUSAL,
  );
  if (!moved.ok) return moved;
  await refresh();
  return { ok: true };
}

/**
 * A REPORT WAITING KEEPS THE DRAW AND THE FLIGHTS AS THEY ARE (5.3-b, n14, 23 Dec 2026): the two players say they played
 * that tie (Q3), so a press that would move who plays whom is refused, naming the ties reported, until each report is
 * approved or set aside. "" where none waits. The same question every door asks (`knockoutHasBeenPlayed`).
 */
async function reportsHold(eventId: string, what: "draw" | "flights"): Promise<string> {
  const { knockoutHasBeenPlayed, reportedTies } = await import("@/lib/services/knockout-result");
  const played = await knockoutHasBeenPlayed(prisma, eventId);
  if (played.reports === 0) return "";
  const state = await loadEventState(eventId);
  return reportsHoldWords(state ? reportedTies(state, played.reportKeys) : [], what);
}

/* ── A knockout in several flights ────────────────────────────────────── */

/**
 * WHAT EVERY ONE OF THE FLIGHT ACTIONS ASKS NEXT, in one place — after its own
 * first line has asked for the primary organizer: the arrangement set to flights
 * and the machine's `draw` lock open (`refuseIfLocked`: not completed, no result
 * yet recorded in any flight). The lock is the Rules' own line — the draw is fixed once play in it
 * has begun (Committee Procedures 5F(1)) — and it is asked HERE rather than by
 * each action, which is how one of five would come to forget it.
 *
 * NOT THE SETUP LOCK, and deliberately. Launching locks a tournament's SETUP,
 * and the arrangement — one bracket or several flights — is setup, so
 * `setBracketMode` is locked with it. Dividing the field is not setup: it is
 * the DRAW, and a draw is made when the field is known. For the club
 * championship this is built for, that is after a qualifying round — which is
 * played after launch, always. The first cut of this asked for an unlocked
 * tournament, so the one act a qualifying knockout can only do after launch
 * was the one launch forbade; the organizer's next move would have been to
 * unlock the thing they had just locked (see `publishToPlayers`). One bracket
 * needs no such act and never had the lock either: its draw makes itself.
 */
async function flightsOpenForChange(eventId: string): Promise<
  | { ok: true; eventId: string; state: NonNullable<Awaited<ReturnType<typeof loadEventState>>>; stored: string }
  | { ok: false; error: string; lock?: ScopeLock }
> {
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { bracketMode: true, bracketDraw: true } });
  if (!event || event.bracketMode !== "flights") {
    return { ok: false, error: "This knockout is not arranged in flights. Choose \"Several flights\" first." };
  }
  // WHEN the draw may change is the machine's `draw` lock (completed, or the knockout has results), asked here like
  // every other scope, so the Bracket's banner and this refusal are one answer. What stays here is not a lock: that
  // the tournament is in flights at all, and the state the actions read.
  const locked = await refuseIfLocked(eventId, "draw", "change the flights");
  if (locked) return locked;
  const state = await loadEventState(eventId);
  if (!state) return { ok: false, error: "This tournament could not be read." };
  return { ok: true, eventId, state, stored: event.bracketDraw };
}

/**
 * The flights as moved or reseeded, written under the event's lock, and only while nothing has been played: a report
 * filed while the door was deciding is asked again there (`drawHeldUnderLock`, 5.3), and the flights stay as they were.
 * The prize lines of a flight left with nobody go with it (`takeOffLinesOfFlightsGone`), and `said` is for beside the press.
 */
async function keepFlights(eventId: string, result: FlightPlanResult, recorded: (plan: FlightPlan) => string): Promise<{ ok: boolean; error?: string; said?: string }> {
  if (!result.ok) return { ok: false, error: result.error };
  const { drawHeldUnderLock } = await import("@/lib/services/knockout-result");
  const { plan } = result;
  const bracketDraw = serializeFlightPlan(plan);
  const actor = await actorName();
  const kept = await refusedIfBusy(
    () =>
      prisma.$transaction(async (tx) => {
        await lockEventFirst(tx, eventId);
        const refused = await drawHeldUnderLock(tx, eventId, "flights", KNOCKOUT_HAS_RESULTS);
        if (refused) return { ok: false as const, error: refused };
        const before = parseFlightPlan((await tx.event.findUnique({ where: { id: eventId }, select: { bracketDraw: true } }))?.bracketDraw ?? "");
        const said = before ? await takeOffLinesOfFlightsGone(tx, eventId, before, plan, actor) : "";
        await tx.event.update({ where: { id: eventId }, data: { bracketDraw } });
        // The flights were worked out before this lock: a cut made again meanwhile still takes out who it leaves out (G4).
        await divisionFollowsTheCut(tx, eventId);
        return { ok: true as const, said };
      }, { maxWait: 5_000, timeout: 15_000 }),
    EVENT_BUSY_REFUSAL,
  );
  if (!kept.ok) return kept;
  await logAudit(eventId, "knockout.flights", recorded(plan));
  await refresh();
  return kept.said ? { ok: true, said: kept.said } : { ok: true };
}

/**
 * ANOTHER DIVISION OF THE DRAW IN PLACE OF THE ONE STORED, OR NONE, and its prize lines with it: the new flights have names of
 * their own, and a line is tied to its flight by the name (`carryPrizeLines`). One transaction, under the event's lock, and
 * only while nothing has been played: asked again there (`drawHeldUnderLock`, 5.3), in the words of the door (`held`).
 */
async function keepDivision(eventId: string, data: { bracketDraw: string; bracketMode?: string }, what: string, held: "draw" | "flights") {
  const { aNewDivisionOwesNothing, drawHeldUnderLock } = await import("@/lib/services/knockout-result");
  const divided = parseFlightPlan(data.bracketDraw);
  return prisma.$transaction(async (tx) => {
    await lockEventForPrizes(tx, eventId);
    const stopped = await drawHeldUnderLock(tx, eventId, held, KNOCKOUT_HAS_RESULTS);
    if (stopped) return { ok: false as const, error: stopped };
    const prizes = await carryPrizeLines(tx, eventId, { draw: divided }, what);
    if (!("ok" in prizes)) {
      await tx.event.update({ where: { id: eventId }, data });
      // The field as it stands, so nothing is owed. Where the division is taken away the mark stays: the draw in its place may need asking.
      if (divided) await aNewDivisionOwesNothing(tx, eventId);
      // As in `keepFlights`: the division was worked out before this lock, and a cut made again meanwhile decides.
      await divisionFollowsTheCut(tx, eventId);
    }
    return prizes;
  });
}

const shapeOf = (plan: FlightPlan) => plan.brackets.map((b) => `${b.name} ${b.playerIds.length}`).join(", ");

/**
 * Divide the field into flights by one of the offered criteria, in the shape
 * chosen: how many players each flight holds, top flight first. `counts` is
 * ignored for "flights", where the tournament's own flights are the shape.
 *
 * A draw at random is drawn afresh each time it is asked for, on a seed made
 * here: what the organizer is shown afterwards is the stored result, which
 * does not change until they ask again.
 */
export async function divideIntoFlights(criterion: unknown, counts: unknown): Promise<{ ok: boolean; error?: string; said?: string }> {
  const eventId = await requireAdminEvent();
  const open = await flightsOpenForChange(eventId);
  if (!open.ok) return open;
  // A report waiting is a tie played (Q3): the flights are not moved under it (5.3-b).
  const held = await reportsHold(open.eventId, "flights");
  if (held) return { ok: false, error: held };
  if (typeof criterion !== "string" || !isFlightCriterion(criterion)) return { ok: false, error: "Choose how to divide the field." };
  const sizes = Array.isArray(counts) ? counts.filter((c): c is number => typeof c === "number" && Number.isInteger(c)) : [];
  if (Array.isArray(counts) && sizes.length !== counts.length) return { ok: false, error: "Say how many players each bracket holds." };
  if (sizes.length > 64) return { ok: false, error: "That is more brackets than a field can be divided into." };
  const result = planFlights(flightEntrants(open.state), criterion, sizes, randomUUID());
  if (!result.ok) return { ok: false, error: result.error };
  const kept = await keepDivision(open.eventId, { bracketDraw: serializeFlightPlan(result.plan) }, "change the flights", "flights");
  if ("ok" in kept) return kept;
  const { plan } = result;
  await logAudit(open.eventId, "knockout.flights", `Field divided into ${plan.brackets.length} flights (${criterion}): ${shapeOf(plan)}${prizeLinesRecorded(kept)}`);
  await refresh();
  return { ok: true, ...saidOfPrizes(kept) };
}

/** Undo the division: the field is one undivided field again, and the ways to divide it are offered afresh. */
export async function clearFlights(): Promise<{ ok: boolean; error?: string; said?: string }> {
  const eventId = await requireAdminEvent();
  const open = await flightsOpenForChange(eventId);
  if (!open.ok) return open;
  // A report waiting is a tie played (Q3): the flights are not moved under it (5.3-b).
  const held = await reportsHold(open.eventId, "flights");
  if (held) return { ok: false, error: held };
  const kept = await keepDivision(open.eventId, { bracketDraw: "" }, "change the flights", "flights");
  if ("ok" in kept) return kept;
  await logAudit(open.eventId, "knockout.flights", `Flights cleared: the field is undivided${prizeLinesRecorded(kept)}`);
  await refresh();
  return { ok: true, ...saidOfPrizes(kept) };
}

/**
 * Move one player to another flight, or put a late entrant into one.
 *
 * The player is named by id and the flight by its place in the list, and both
 * are checked against THIS tournament: the plan (for a move) or its own field
 * (for somebody not yet in a flight). A player id from anywhere else matches
 * neither and is refused. Moving the last player out of a flight says what became
 * of its prize lines.
 */
export async function moveFlightPlayer(playerId: unknown, toFlight: unknown): Promise<{ ok: boolean; error?: string; said?: string }> {
  const eventId = await requireAdminEvent();
  const open = await flightsOpenForChange(eventId);
  if (!open.ok) return open;
  // A report waiting is a tie played (Q3): the flights are not moved under it (5.3-b).
  const held = await reportsHold(open.eventId, "flights");
  if (held) return { ok: false, error: held };
  // The flights as the panel shows them: one that a player left before the draw was published may hold fewer than are written down.
  const plan = open.state.flights?.plan ?? parseFlightPlan(open.stored);
  if (!plan) return { ok: false, error: "Divide the field into flights first." };
  if (typeof playerId !== "string" || typeof toFlight !== "number" || !Number.isInteger(toFlight)) {
    return { ok: false, error: "Choose a player and the flight to move them to." };
  }
  const inPlan = plan.brackets.some((b) => b.playerIds.includes(playerId));
  const person = open.state.qualifiers.find((p) => p.id === playerId);
  if (!inPlan && !person) return { ok: false, error: "That player is not in this tournament's field." };
  const result = inPlan ? planWithPlayerMoved(plan, playerId, toFlight) : planWithPlayerAdded(plan, playerId, toFlight);
  const name = person?.name ?? open.state.players.find((p) => p.id === playerId)?.name ?? "A player";
  return keepFlights(open.eventId, result, (next) => `${name} ${inPlan ? "moved to" : "added to"} ${next.brackets[toFlight]?.name ?? "a flight"}`);
}

/** Set a flight's seeding by hand: the same players, in the order given. */
export async function reseedFlight(flight: unknown, order: unknown): Promise<{ ok: boolean; error?: string }> {
  const eventId = await requireAdminEvent();
  const open = await flightsOpenForChange(eventId);
  if (!open.ok) return open;
  // A report waiting is a tie played (Q3): the flights are not moved under it (5.3-b).
  const held = await reportsHold(open.eventId, "flights");
  if (held) return { ok: false, error: held };
  const plan = parseFlightPlan(open.stored);
  if (!plan) return { ok: false, error: "Divide the field into flights first." };
  if (typeof flight !== "number" || !Number.isInteger(flight) || !Array.isArray(order) || order.some((id) => typeof id !== "string")) {
    return { ok: false, error: "A seeding has to list the same players, each once." };
  }
  return keepFlights(open.eventId, planReseeded(plan, flight, order as string[]), (next) => `${next.brackets[flight]?.name ?? "A flight"} reseeded by hand`);
}

/** Give a flight the club's own name for it. */
export async function renameFlight(flight: unknown, name: unknown): Promise<{ ok: boolean; error?: string; said?: string }> {
  const eventId = await requireAdminEvent();
  const open = await flightsOpenForChange(eventId);
  if (!open.ok) return open;
  const plan = parseFlightPlan(open.stored);
  if (!plan) return { ok: false, error: "Divide the field into flights first." };
  if (typeof flight !== "number" || !Number.isInteger(flight) || typeof name !== "string") return { ok: false, error: "Give the bracket a name." };
  const clean = name.replace(/\s+/g, " ").trim().slice(0, 40);
  const asked = planRenamed(plan, flight, clean);
  if (!asked.ok) return { ok: false, error: asked.error };
  const done = await renameFlightAndPrizes(open.eventId, { draw: flight }, clean, async (tx) => {
    // The division as it stands now: somebody may have moved a player while this waited.
    const stored = await tx.event.findUnique({ where: { id: open.eventId }, select: { bracketDraw: true } });
    const current = parseFlightPlan(stored?.bracketDraw ?? "");
    if (!current) return { ok: false, error: "Divide the field into flights first." };
    const next = planRenamed(current, flight, clean);
    if (!next.ok) return { ok: false, error: next.error };
    await tx.event.update({ where: { id: open.eventId }, data: { bracketDraw: serializeFlightPlan(next.plan) } });
    return { ok: true };
  });
  if (!done.ok) return done;
  await logAudit(open.eventId, "knockout.flights", `${done.was} renamed ${done.now}${done.moved}`);
  await refresh();
  return done.said ? { ok: true, said: done.said } : { ok: true };
}

/* ── Manual flights: naming and sign-off ──────────────────────────────── */

/**
 * Rename a flight.
 *
 * `Group.name` has existed since the beginning and the screen ignored it,
 * rendering "Flight 1", "Flight 2" from the index. Clubs don't call them that:
 * they run an A Flight and a B Flight, or Championship and Handicap, or name
 * them after the four courses a society is playing.
 */
export async function renameGroup(groupId: string, name: string): Promise<{ ok: boolean; error?: string; said?: string }> {
  groupId = oneId(groupId) ?? "";
  const eventId = await requireStaffEvent();
  const locked = await refuseIfLocked(eventId, "flights", "rename a flight", { except: ["draw"] });
  if (locked) return locked;
  // Spaces as `nameKey` reads them: a name kept with two where a prize line has one would still be one name.
  const clean = name.replace(/\s+/g, " ").trim().slice(0, 40);
  if (!clean) return { ok: false, error: "Give the flight a name." };

  // A flight, not a match carrier — see `Group.stageId`. Renaming a carrier
  // from a flights control is meaningless now that no screen offers one, and
  // the name was load-bearing until this release.
  const group = await prisma.group.findFirst({
    where: { id: groupId, eventId, isCarrier: false },
    select: { id: true },
  });
  if (!group) return { ok: false, error: "Flight not found in this tournament." };

  const done = await renameFlightAndPrizes(eventId, { groupId }, clean, async (tx) => {
    const named = await tx.group.updateMany({ where: { id: groupId, eventId, isCarrier: false }, data: { name: clean } });
    return named.count > 0 ? { ok: true } : { ok: false, error: "Flight not found in this tournament." };
  });
  if (!done.ok) return done;
  await logAudit(eventId, "flight.rename", `${done.was} renamed ${done.now}${done.moved}`);
  await refresh();
  return done.said ? { ok: true, said: done.said } : { ok: true };
}

/**
 * Sign off — or reopen — a hand-built draw.
 *
 * Only meaningful for the manual rule. The computed rules derive the whole
 * allocation from a policy and are regenerated on demand, so there is nothing
 * to confirm; a manual draw is finished work, and this is the point where it
 * stops being one stray drag away from changing.
 *
 * Reopening is deliberately just as easy. A lock an organizer cannot undo is a
 * lock they will route around by regenerating, which loses the draw entirely.
 */
export async function setFlightsConfirmed(confirmed: boolean): Promise<{ ok: boolean; error?: string }> {
  const eventId = await requireStaffEvent();
  const locked = await refuseIfLocked(eventId, "flights", "confirm or reopen the draw", { except: ["draw"] });
  if (locked) return locked;
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { formationRule: true } });
  if (event?.formationRule !== "manual") {
    return { ok: false, error: "Only a manual draw is confirmed by hand — the other rules regenerate." };
  }
  await prisma.event.update({ where: { id: eventId }, data: { flightsConfirmed: confirmed } });
  await refresh();
  return { ok: true };
}


/**
 * How an all-square match is decided.
 *
 * Stored as an ordered list rather than a single choice, because the countback
 * IS a sequence — last nine, then last six, then last three, then the last
 * hole — and a committee that has to justify a result will be quoting the
 * whole ladder, not one rung of it.
 */
export async function setMatchTiebreakers(keys: string[]): Promise<{ ok: boolean; error?: string }> {
  const eventId = await requireStaffEvent();
  const locked = await refuseIfLocked(eventId, "rounds", "change the match tie-breakers");
  if (locked) return locked;
  // Cleaned rather than trusted: this is a public endpoint, and an unknown key
  // reaching the engine would silently skip instead of failing loudly.
  const clean = cleanMatchTiebreakers(keys).filter((k) => OFFERED_MATCH_TIEBREAKS.includes(k));
  await prisma.event.update({
    where: { id: eventId },
    data: { matchTiebreakers: JSON.stringify(clean) },
  });
  await refresh();
  return { ok: true };
}

/**
 * ENTRIES: OPEN THEM, OR CLOSE THEM — THE ONE SWITCH (the entries cleanup,
 * 2026-11-05).
 *
 * This replaces two: `setRegistrationOpen` (publish or take down the link) and
 * `setRegistrationOverride` (close now, keep open past the deadline, follow the
 * deadline). An organizer wanting to stop sign-ups had two plausible buttons and
 * no way to tell them apart. What each wrote is now decided in one place,
 * `entriesChange` (`registration.ts`), against the CLUB'S day: opening publishes
 * the link (minting its token the first time, and keeping it for good, so a link
 * already in fifty inboxes survives a close and reopen) and, when the dates alone
 * would keep the door shut, takes entries now; closing keeps the link and says
 * "closed by the organizer" to anyone who follows it.
 *
 * Deliberately no assertUnlocked, for the reason the two old actions gave: the
 * lock stops a live tournament being RESHAPED, and this decides whether the door
 * is open. Requiring it locked the organizer out of the one control that stops
 * entries at exactly the moment they need it. And it does not stop an organizer
 * adding a player by hand — that is how a closed event still takes a late entry.
 */
export async function setEntriesOpen(open: boolean): Promise<{ ok: boolean; error?: string }> {
  // A "use server" export is a public endpoint and types are erased: anything but a real
  // boolean used to read as "close". Refused in words instead.
  if (typeof open !== "boolean") return { ok: false, error: "That was not a clear open or close. Reload the page and try again." };
  const eventId = await requireStaffEvent();
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { status: true, regDeadline: true, regOpens: true, registrationToken: true, registrationOpen: true },
  });
  if (!event) return { ok: false, error: "Event not found." };
  const change = entriesChange(open, {
    eventStatus: event.status,
    deadline: event.regDeadline,
    opens: event.regOpens,
    capacity: 0,
    confirmedCount: 0,
    override: null,
    // The club's day, told — a deadline is a day at the club that set it.
    now: await clubDayForEvent(eventId),
  }, event.registrationOpen);
  if (!change.ok) return { ok: false, error: change.error };
  const data: { registrationOpen?: boolean; registrationOverride: boolean | null; registrationToken?: string; regOpens?: string } = {
    registrationOverride: change.registrationOverride,
  };
  if (change.clearOpens) data.regOpens = "";
  if (change.registrationOpen) {
    data.registrationOpen = true;
    if (!event.registrationToken) data.registrationToken = generateShareToken();
  }
  await prisma.event.update({ where: { id: eventId }, data });
  await refresh();
  return { ok: true };
}

/** Entry terms' answer: a refusal or a yes that kept a term names what is held now, and the line for each box (D19-UNTOUCHED-BOX). */
export type EntryTermsAnswer = {
  ok: boolean;
  error?: string;
  changed?: Record<string, unknown>;
  lines?: Record<string, string>;
};
const TERMS_FACTS: readonly SeenFact[] = [
  { name: "regOpens", parts: ["regOpens"], decides: true, clean: (_p, v) => parseDeadlineIso(String(v ?? "")) },
  { name: "regDeadline", parts: ["regDeadline"], decides: true, clean: (_p, v) => String(v ?? "").trim().slice(0, 80) },
  {
    name: "capacity",
    parts: ["capacity"],
    decides: true,
    clean: (_p, v) => {
      const n = Number(v);
      return Number.isFinite(n) ? (n <= 0 ? 0 : Math.max(1, Math.round(n))) : String(v);
    },
  },
];
const termsHeld = (e: { regOpens: string; regDeadline: string; capacity: number }) => ({ regOpens: e.regOpens, regDeadline: e.regDeadline, capacity: e.capacity });
/** A term as the card says it: "30 places", "Open", a day in the club's words, "no closing day". */
function termWords(fact: string, value: unknown, locale: string): string {
  if (fact === "capacity") return Number(value) > 0 ? `${Math.round(Number(value))} places` : "Open";
  const day = String(value ?? "").trim();
  if (day) return formatDeadline(day, locale);
  return fact === "regOpens" ? "no opening day" : "no closing day";
}
/** The card's sentence beside the box refused (the ruling, "Entry terms: the words", 23 Dec). */
function termsRefusal(fact: string, held: { regOpens: string; regDeadline: string; capacity: number }, data: Record<string, unknown>, locale: string): string {
  const now = termWords(fact, termsHeld(held)[fact as "capacity"], locale);
  const sent = data[fact];
  if (fact === "capacity") return Number(sent) > 0 ? typedOverUnseen(now, String(Math.round(Number(sent)))) : choseOverUnseen(now, "Open");
  return String(sent ?? "").trim() ? typedOverUnseen(now, formatDeadline(String(sent), locale)) : clearedOverUnseen(now);
}

/**
 * THE ENTRY TERMS, TOGETHER: when entries open, when they close, how many.
 *
 * They were set on Tournament details while approval and the sign-up link were
 * on Entries, and Entries showed the deadline read-only and sent the organizer
 * back to step one to change it. A tournament office decides these together,
 * before the notice goes out, so they are saved together, on Entries, beside
 * the switch they govern. Tournament details keeps the event's facts.
 *
 * Admin and lock-gated exactly as `saveEvent` was when it carried them. Each
 * date is a real day or nothing (a public endpoint: free text here would print
 * as a date while opening nothing — `parseDeadlineIso`), and a window that
 * closes before it opens is refused in words.
 */
export async function saveEntryTerms(data: {
  regOpens?: string;
  regDeadline?: string;
  capacity?: number;
  /** What the card showed of each term when the person began changing it (`regOpens`, `regDeadline`, `capacity`): D19-UNTOUCHED-BOX. */
  saw?: Saw;
}): Promise<EntryTermsAnswer> {
  const eventId = await requireAdminEvent();
  const locked = await refuseIfLocked(eventId, "field", "change the entry terms");
  if (locked) return locked;
  /**
   * THREE FACTS, EACH ITS OWN (D19-UNTOUCHED-BOX; the Golf Product Lead's ruling of 22 Dec 2026 and its "Unruled fields" of 23 Dec):
   * the places decide confirmed or waiting list, the opening and closing days decide who may enter, so each is rule 2. A term not
   * sent is not written; one typed over a figure another screen changed since it was seen refuses the whole press, in the card's
   * words for that box ("Changed to 30 places on another screen. You typed 36: type it again to replace it."); one sent as held is
   * Saved. The window is judged whole, the terms not sent as the club holds them.
   */
  const read = () =>
    prisma.event.findUnique({
      where: { id: eventId },
      select: { regOpens: true, regDeadline: true, capacity: true, localeOverride: true, organization: { select: { locale: true } } },
    });
  const held = await read();
  if (!held) return { ok: false, error: "That tournament isn't there any more." };
  const locale = resolveLocale(held.organization, held);
  const judged = pressAsSeen(TERMS_FACTS, termsHeld(held), data);
  if (!judged.ok) {
    // Refused: every screen is drawn again with what the club holds (design section 3); the card keeps what was typed.
    await refresh();
    return { ok: false, error: termsRefusal(judged.fact, held, data, locale), changed: judged.changed };
  }
  const writes = new Set(judged.write);
  const whole = judged.whole;
  const opens = parseDeadlineIso(String(whole.regOpens ?? ""));
  const closes = parseDeadlineIso(String(whole.regDeadline ?? ""));
  if (opens && closes && closes < opens && (writes.has("regOpens") || writes.has("regDeadline"))) {
    // The opening day this press did not send is named: it may be one another organizer set since the card was drawn.
    return writes.has("regOpens")
      ? { ok: false, error: "Entries cannot close before they open. Move the closing day to the opening day or later." }
      : { ok: false, error: `Entries cannot close before they open, on ${formatDeadline(opens, locale)}. Move the closing day to that day or later.` };
  }
  const asked = Number(whole.capacity);
  if (writes.has("capacity") && !Number.isFinite(asked)) return { ok: false, error: "Enter the number of places as a whole number, or choose Open." };
  const write: Prisma.EventUpdateManyMutationInput = {
    ...(writes.has("regOpens") ? { regOpens: opens } : {}),
    // Stored as sent, as `saveEvent` always did: a deadline saved before the
    // date picker existed is free text, and `parseDeadlineIso` reads it as none.
    ...(writes.has("regDeadline") ? { regDeadline: String(whole.regDeadline ?? "").slice(0, 80) } : {}),
    // 0 is the deliberate "open / unlimited field" sentinel; stored as set and
    // held to the plan's cap where it is READ (`fieldLimitFor`).
    ...(writes.has("capacity") ? { capacity: asked <= 0 ? 0 : Math.max(1, Math.round(asked)) } : {}),
  };
  if (Object.keys(write).length > 0) {
    // Only over the terms read above: one changed in between is judged again from a fresh read.
    const wrote = await prisma.event.updateMany({ where: { id: eventId, ...judged.guard }, data: write });
    if (wrote.count === 0) {
      const now = await read();
      const again = now ? pressAsSeen(TERMS_FACTS, termsHeld(now), data) : null;
      await refresh();
      if (now && again && !again.ok) return { ok: false, error: termsRefusal(again.fact, now, data, locale), changed: again.changed };
      return { ok: false, error: "The entry terms were changed on another screen. Look again before saving." };
    }
  }
  // A bigger field takes the people already queuing for it (see `saveEvent`'s
  // history): never demotes, promotes nobody when there is no room.
  await drainWaitlist(eventId);
  await refresh();
  // A term this press did not send, changed since the card was drawn, is kept, and said beside its box (Q1).
  if (judged.kept.length === 0) return { ok: true };
  const now = termsHeld(held);
  const kept = judged.kept as (keyof typeof now)[];
  return {
    ok: true,
    changed: Object.fromEntries(kept.map((f) => [f, now[f]])),
    lines: Object.fromEntries(kept.map((f) => [f, changedElsewhere(termWords(f, now[f], locale))])),
  };
}

/** auto — fill to capacity, overflow to the waitlist. approve — every entry
 *  lands pending for the organizer. Anything else is coerced to auto rather
 *  than stored, since an unknown mode would decide where every entry goes. */
export async function setRegistrationApproval(mode: string): Promise<{ ok: boolean; error?: string }> {
  const eventId = await requireStaffEvent();
  const locked = await refuseIfLocked(eventId, "field", "change how entries are approved");
  if (locked) return locked;
  await prisma.event.update({
    where: { id: eventId },
    data: { registrationApproval: mode === "approve" ? "approve" : "auto" },
  });
  await refresh();
  return { ok: true };
}

/**
 * Accept a pending self-service entry into the field.
 *
 * Placement is decided here, at accept time — confirmed if there's room, else
 * the waitlist — which is the whole reason approve mode holds entries as pending
 * rather than placing them on arrival. Scoped to the caller's event, and a no-op
 * on anything that isn't actually pending, so this can only ever move an entry
 * forward.
 */
export async function approveSignup(playerId: string, figure?: unknown): Promise<{ ok: boolean; error?: string }> {
  const eventId = await requireStaffEvent();
  if (typeof playerId !== "string" || !playerId) return { ok: false, error: "Entry not found." };
  // The committee's figure, validated at the boundary (C1.8): a finite number in the handicap range, or absent.
  const typedFigure = figurePayload(figure);
  if (!typedFigure.ok) return { ok: false, error: typedFigure.error };
  // A late entry by another door: the one field rule, returned (it threw "Configuration is locked").
  const refused = await fieldRefusal(eventId, "approve");
  if (refused) return { ok: false, error: refused };
  const player = await prisma.player.findFirst({ where: { id: playerId, eventId } });
  if (!player) return { ok: false, error: "Entry not found." };
  if (player.status !== "pending") return { ok: true };
  const [event, stages] = await Promise.all([
    prisma.event.findUnique({
      where: { id: eventId },
      select: { capacity: true, playerCountMode: true, manualPlayerCount: true, organizationId: true },
    }),
    prisma.stage.findMany({ where: { eventId }, select: { type: true, scoringBasis: true } }),
  ]);
  // The field's own limit under the plan's cap — see `fieldLimitFor`.
  const capacity = event ? await fieldLimitFor(event) : 0;
  // A GUEST who entered themselves is approved AS A GUEST, never as a member (J39/J40 PR 3B, C1.8).
  const guest = isGuest(player);
  const given = typedFigure.figure;
  if (guest) {
    // ASKED WHENEVER ANY ROUND IS NET; a gross-only event asks none (Golf Pro, 14 Nov, D1). One gate, no silent scratch.
    const needs = figureRefusal(stages.filter((s) => isPlayingRound(s.type)).map((s) => s.scoringBasis), player.name, given !== null);
    if (needs) return { ok: false, error: needs };
  }
  /**
   * COUNTED AND PLACED UNDER THE EVENT'S INTAKE LOCK (C1.8). Counting outside it let two approvals racing for the last
   * place both read the same count and both confirm. The roster row (a guest's own, matching nobody: `guest: true`)
   * is written on the same transaction.
   */
  const placed = await withEventIntakeLock(eventId, async (tx) => {
    const fresh = await tx.player.findFirst({ where: { id: playerId, eventId }, select: { status: true, name: true } });
    if (!fresh || fresh.status !== "pending") return null;
    const confirmedCount = await tx.player.count({ where: { eventId, status: "confirmed" } });
    const status = placementOnApproval(capacity, confirmedCount);
    if (!guest) {
      await tx.player.update({ where: { id: playerId }, data: { status } });
      return { status };
    }
    const memberId = event?.organizationId
      ? await upsertMember(
          event.organizationId,
          { name: player.name, guest: true, handicap: given ?? undefined, handicapType: "18", handicapSource: given === null ? "none" : "manual" },
          "staff",
          tx,
        )
      : null;
    await tx.player.update({
      where: { id: playerId },
      data: {
        status,
        memberId,
        ...storedIndex(given, "18", "manual"),
        gender: await memberGender(memberId, tx),
      },
    });
    return { status };
  });
  if (!placed) return { ok: true };
  const status = placed.status;
  // On the record beside the entry itself — see FIELD_ACTIONS.
  const declared = player.handicapSource === "none" ? "none" : indexFigure(player.handicap);
  const gave = given === null ? "none" : indexFigure(given);
  await logAudit(
    eventId,
    "approved",
    (status === "confirmed"
      ? `${player.name}'s entry was approved.`
      : `${player.name}'s entry was approved; the field is full, so they are on the waiting list.`) +
      (guest ? ` Guest handicap: declared ${declared}, committee gave ${gave}.` : ""),
  );
  await refresh();
  return { ok: true };
}

/**
 * LET GUESTS ENTER THEMSELVES (J39/J40 PR 3B, A2): the one tick box on Entries. Off by default; every entry made
 * through it WAITS for a staff press, whatever the approval mode. Turning it on makes the sign-up code if there is
 * none (lazy, by this press, only while a link exists: C1.4). Turning it OFF removes the guest button and
 * `registerAsGuest` only: it does NOT end the code, which still opens the email-proved member form.
 */
export async function setGuestEntry(open: unknown): Promise<{ ok: boolean; error?: string }> {
  if (typeof open !== "boolean") return { ok: false, error: "That was not a clear on or off. Reload the page and try again." };
  const eventId = await requireStaffEvent();
  const locked = await refuseIfLocked(eventId, "field", "change who can enter");
  if (locked) return locked;
  await prisma.event.update({ where: { id: eventId }, data: { guestEntryOpen: open } });
  if (open) await ensureRegistrationCode(eventId);
  await logAudit(eventId, "guest-entry.switch", open ? "Guests may now enter themselves on the sign-up link." : "Guests can no longer enter themselves on the sign-up link.");
  await refresh();
  return { ok: true };
}

/**
 * THE CODE UNDER THE POSTER'S QR (A2): made on this press if there is none (lazy, C1.4). Answered to the press only
 * and never rendered into a page at load. It is shared by design (printed on the poster), so it is shown to staff.
 */
export async function showRegistrationCode(): Promise<{ ok: boolean; code?: string; error?: string }> {
  const eventId = await requireStaffEvent();
  const code = await ensureRegistrationCode(eventId);
  if (!code) return { ok: false, error: "There's no sign-up link yet. Open entries to make one." };
  return { ok: true, code: formatAccessCode(code) };
}



/** Whether a round's cut is taken across the field or within each flight. */
// RETURNED, NEVER THROWN (PR 5b): these two answered `void`, so the lock could only throw.
export async function setStageCutScope(stageId: string, scope: string): Promise<{ ok: boolean; error?: string; lock?: ScopeLock }> {
  stageId = oneId(stageId) ?? "";
  const eventId = await requireStaffEvent();
  const locked = await refuseIfLocked(eventId, "rounds", "change the cut");
  if (locked) return locked;
  await prisma.stage.updateMany({
    where: { id: stageId, eventId },
    data: { cutScope: isCutScope(scope) ? scope : "overall" },
  });
  await refresh();
  return { ok: true };
}

/**
 * HOW A TIE FOR THE LAST PLACE AT THIS CUT IS SETTLED (2026-10-23) — everybody
 * level goes through, a play-off, or a countback then a draw. Part of the cut's
 * terms, which a committee publishes before play (Committee Procedures 5A(6)),
 * so it locks with the rest of setup. See `strokeCutOutcome`.
 */
export async function setStageCutTies(stageId: string, rule: string): Promise<{ ok: boolean; error?: string; lock?: ScopeLock }> {
  stageId = oneId(stageId) ?? "";
  const eventId = await requireStaffEvent();
  const locked = await refuseIfLocked(eventId, "rounds", "change the cut");
  if (locked) return locked;
  await prisma.stage.updateMany({
    where: { id: stageId, eventId },
    data: { cutTies: cutTieRuleOf(rule) },
  });
  await refresh();
  return { ok: true };
}

/**
 * THE COMMITTEE RECORDS WHO WON THE PLAY-OFF, OR THE DRAW, FOR THE LAST PLACE
 * at the cut out of `feederId` (2026-10-23). `tied` is who was level — it must
 * be exactly a tie the cut is waiting on, so a decision cannot be recorded for
 * players who are not level — and `through` is who goes on: as many as there
 * are places, all of them out of the tie. An empty `through` takes a recorded
 * decision back. It does not make the cut; marking the round finished does.
 *
 * Not behind the lock: a play-off is played on the day, after launch by
 * definition. Refused once the round is closed — the cut has been made, and
 * re-opening the round is how it is changed.
 *
 * A ROUND ROBIN'S CUT TOO (J31, 2026-11-06): `feederId` is then the round
 * robin the cut is taken out of, and the decision is kept on the round it
 * feeds, as a stroke cut's is. That cut is made by drawing the next round, so
 * what refuses a change is the next round holding results, not a closed round.
 */
export async function settleCutTie(
  feederId: string,
  tied: string[],
  through: string[],
): Promise<{ ok: boolean; error?: string; notice?: string }> {
  feederId = oneId(feederId) ?? "";
  const gate = await staffEventOrRefusal();
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { eventId } = gate;
  const feeder = await prisma.stage.findFirst({
    where: { id: feederId, eventId },
    select: { id: true, closedAt: true },
  });
  if (!feeder) return { ok: false, error: "That round isn't in this tournament." };
  const stroke = await strokeCutOutcomeOf(eventId, feeder.id);
  // Closed and the cut made. One set after the round was closed may still be waiting on this very tie (H7 F6).
  if (stroke && feeder.closedAt && stroke.next.cutMadeAt) return { ok: false, error: "This round is closed, so its cut has been made. Re-open it to change who went through." };
  const made = stroke ?? (await roundRobinCutAfter(eventId, feeder.id));
  if (!made) return { ok: false, error: "There is no cut out of this round." };
  if (!stroke && (await enteredCardCount(eventId, made.next.id)) > 0) {
    return { ok: false, error: "The round after this one has results already, so its field has been played on. Clear its scores on Score entry first, then redraw it to change who went through." };
  }
  const wanted = Array.isArray(tied) ? tied.filter((x) => typeof x === "string") : [];
  const same = (a: readonly string[]) => a.length === wanted.length && a.every((id) => wanted.includes(id));
  const tie = [...made.outcome.undecided, ...made.outcome.decided].find((t) => same(t.playerIds));
  if (!tie) return { ok: false, error: "Those players are not tied for the last place any more — the board has changed. Reload to see the tie as it stands." };
  const picked = [...new Set(Array.isArray(through) ? through.filter((x) => typeof x === "string") : [])];
  if (picked.some((id) => !tie.playerIds.includes(id))) return { ok: false, error: "Only a player in the tie can go through on it." };
  if (picked.length > 0 && picked.length !== tie.places) {
    return { ok: false, error: `Pick ${tie.places === 1 ? "the one player" : `the ${tie.places} players`} who went through — ${picked.length} ${picked.length === 1 ? "is" : "are"} ticked.` };
  }
  // This answer replaces any recorded for a tie that held all of these players, one who has since withdrawn included.
  const rest = cutTieDecisionsOf(made.next.cutTieDecisions).filter((d) => !tie.playerIds.every((id) => d.tied.includes(id)));
  const decisions = picked.length > 0 ? [...rest, { tied: [...tie.playerIds], through: picked }] : rest;
  await prisma.stage.updateMany({
    where: { id: made.next.id, eventId },
    data: { cutTieDecisions: JSON.stringify(decisions) },
  });
  const name = (id: string) => made.names.get(id) ?? "A player";
  await logAudit(
    eventId,
    "cut-tie-settled",
    picked.length > 0
      ? `${picked.map(name).join(" and ")} won the ${tie.by === "playoff" ? "play-off" : "draw"} for ${tie.places === 1 ? "the last place" : `the last ${tie.places} places`} in the cut, of ${tie.playerIds.map(name).join(", ")}.`
      : `The ${tie.by === "playoff" ? "play-off" : "draw"} for the last place in the cut was taken back — ${tie.playerIds.map(name).join(", ")} are level again.`,
  );
  await refresh();
  /**
   * RECORDED AFTER THE ROUND WAS ALREADY DRAWN (J31 review, 2026-11-07). A round
   * robin's cut is made by drawing the next round, and recording the play-off
   * does not move anybody already drawn: the round still holds the field it
   * was drawn with. A bare success left the secretary believing the winner was
   * in. Say what to do — redraw it, which is allowed while nothing is played.
   */
  if (!stroke) {
    const [drawnMatches, drawnCards] = await Promise.all([
      prisma.match.count({ where: { eventId, stageId: made.next.id } }),
      prisma.scorecard.count({ where: { eventId, stageId: made.next.id } }),
    ]);
    if (drawnMatches + drawnCards > 0) {
      const stages = await prisma.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, type: true, description: true, position: true } });
      const next = roundKicker(made.next.description, roundLabel(stages, made.next.id));
      return { ok: true, notice: `Recorded. ${next} was drawn before this, so it does not have this result yet. Redraw ${next} so the draw uses it.` };
    }
  }
  return { ok: true };
}

/**
 * Close a round early, or extend it past its deadline.
 *
 * The same rule as registration, and for the same reason: the completion
 * deadline was a label that enforced nothing, so a round could be "due
 * Saturday" and still accept a card on Wednesday with nothing to say so.
 */
export async function setStageDeadlineOverride(
  stageId: string,
  override: boolean | null,
): Promise<void> {
  stageId = oneId(stageId) ?? "";
  const eventId = await requireStaffEvent();
  // Not behind the lock: closing a round's scoring early or reopening it is
  // decided on the day, by definition while the event is live (2026-09-27).
  await prisma.stage.updateMany({
    where: { id: stageId, eventId },
    data: { deadlineOverride: override },
  });
  await refresh();
}

/** A row left out because its match would not settle while it was being written. */
const MATCH_BEING_CHANGED = "A match was being changed while the file came in, so its row was not taken. Import the file again.";

export interface ScoreImportOutcome {
  ok: boolean;
  written: number;
  error?: string;
  /** Rows the server itself refused, on top of anything the parser caught. */
  problems?: string[];
}

/**
 * Apply a parsed bulk import.
 *
 * The file was parsed and checked in the browser, but this is a `"use server"`
 * export — whatever arrives here is arbitrary caller input, so every row is
 * re-resolved against this event's own field and this round's own matches.
 * A row naming a player from another tournament, or a match from another
 * round, is dropped and reported rather than written.
 *
 * Staff only. Bulk-writing a field's scores is not something a player does,
 * whatever the tournament's score-entry setting says.
 */
export async function importScores(
  stageId: string,
  shape: string,
  rows: Array<{
    playerId?: string;
    strokes?: (number | null)[];
    aId?: string;
    bId?: string;
    holes?: HoleResult[];
    winner?: "A" | "B" | "H";
    margin?: string;
  }>,
): Promise<ScoreImportOutcome> {
  stageId = oneId(stageId) ?? "";
  const eventId = await requireStaffEvent();
  if (await scoreFilesHeld()) return { ok: false, written: 0, error: SCORE_FILE_REFUSAL };
  // Whoever ran the import is who the field will ask about these scores.
  const importedBy = (await getSession())?.name ?? "";
  const scoresClosed = await refuseScoreWriteIfCompleted(eventId);
  if (scoresClosed) return { ok: false, written: 0, error: scoresClosed };

  const stage = await prisma.stage.findFirst({ where: { id: stageId, eventId } });
  if (!stage) return { ok: false, written: 0, error: "That round isn't in this tournament." };
  const coming = isStrokeShape(shape as ScoreImportShape) ? "strokes" : "holes";
  const noCourse = await courseNotChosenRefusal(stage.id, null, scoreReader((await getSession())?.role ?? ""), coming);
  if (noCourse) return { ok: false, written: 0, error: noCourse };
  // An imported card is a score reaching the club: a quick round's day runs from it.
  await scoreReachedTheRound(eventId, new Date());

  if (!Array.isArray(rows) || rows.length === 0) {
    return { ok: false, written: 0, error: "Nothing to import." };
  }
  // A field is hundreds at most; anything beyond this is not a tee sheet.
  if (rows.length > 1000) {
    return { ok: false, written: 0, error: "That file has too many rows to be a single round." };
  }

  /**
   * ONLY A SHAPE THIS ROUND WAS OFFERED — `importShapesFor`, the list the
   * screen draws its choices from. Nothing checked, so a net file sent to a
   * match round was converted and written where nothing read it.
   */
  if (!(importShapesFor(stage.format) as string[]).includes(shape)) {
    return { ok: false, written: 0, error: "This round can't be scored from that kind of file." };
  }
  // A round whose results are MATCHES files a card on the player's fixture —
  // see the stroke branch below.
  const matchRound = lookupFormat(stage.format)?.family === "match";
  // And only in the way this round keeps its matches (`matchKeptBy`).
  const keptOtherwise = await keptByRefusal(stage.id, isStrokeShape(shape as ScoreImportShape) ? "cards" : "holes");
  if (keptOtherwise) return { ok: false, written: 0, error: keptOtherwise };

  const fieldRows = await prisma.player.findMany({ where: { eventId, status: "confirmed" }, select: { id: true, name: true } });
  const field = new Set(fieldRows.map((p) => p.id));
  const nameOf = new Map(fieldRows.map((p) => [p.id, p.name]));
  /** Matches whose cards changed, re-derived once after the file. */
  const rescore = new Set<string>();

  // Net cards are converted back to gross HERE, not in the browser: the
  // authoritative Playing Handicap depends on the round's allowance, the
  // player's tees and the holes being played, and the client knows none of
  // those. gross = net + shots received on that hole, so nothing is lost and
  // the card re-scores if the round's basis or allowance later changes.
  //
  // Refused rather than guessed when there is no stroke index: without one
  // there is nowhere to put the shots, and spreading them evenly would invent
  // a card nobody played.
  const isNet = shape === "net-strokes";
  let netHcp = new Map<string, number>();
  let netSi: number[] = [];
  if (isNet) {
    const [event, players, tees] = await Promise.all([
      prisma.event.findUnique({ where: { id: eventId }, include: COURSE_REF }),
      prisma.player.findMany({
        where: { eventId, status: "confirmed" },
        select: FIELD_PLAYER,
      }),
      prisma.tee.findMany({
        // Scoped to this tournament's courses. Unscoped, this returned every
        // organization's tees, so a stray teeId resolved to another club's
        // rating — and the course handicap it produced was simply wrong.
        where: { course: playedOnBy(eventId) },
        include: TEE_CARD,
        orderBy: [{ position: "asc" }],
      }),
    ]);
    if (!event) return { ok: false, written: 0, error: "Tournament not found." };
    const holes = holesPlayed(stage.holes);
    /**
     * A file of NET scores converts back to gross off these strokes, and the
     * result is STORED — so reading the wrong tees here bakes the error in.
     *
     * The line this replaces said exactly that and then read
     * `roundTeeId(tees, event?.defaultTeeId)`, which is the TOURNAMENT's set.
     * Importing a card for a round played at another venue therefore converted
     * off the home club's slope and wrote the gross down, and nothing
     * recomputes a stored stroke — CLAUDE.md names this as one of the two
     * net-to-gross paths where a wrong resolution stops being recoverable.
     */
    const importFlightTee = await flightTeeByPlayer(eventId);
    const ch = roundCourseHandicaps({
      tees,
      players,
      field: players,
      flightTeeOf: importFlightTee,
      stage,
      event,
      holes,
    });
    // Through the round's own handicaps, so a file of net scores converts back
    // to the same gross the board would have derived. Converting off the roster
    // where the round holds an override would bake the difference into stored
    // strokes — the one place an error stops being recomputable. And priced as
    // the board prices it (allowance of the unrounded figure, then the strokes
    // for the pars), or the gross this stores is a stroke from the board's.
    const importRound = await roundHandicapRows(eventId, stageId);
    netHcp = new Map(
      [...ch].map(([id, v]) => [
        id,
        playingHandicapInRound(stage, importRound.get(id), { whole: v, exact: ch.exact(id) ?? v, parStrokes: ch.parStrokes(id) }),
      ]),
    );
    // The nine actually played, re-ranked. Converting a file of NET scores
    // back to gross allocates strokes hole by hole, so reading the raw
    // eighteen-hole indexes here would bake the wrong holes into stored
    // strokes — and stored strokes are the one thing that cannot be recomputed.
    /**
     * THE ROUND'S OWN CARD, not the tournament's.
     *
     * This read `resolveCourse(event)` — the tournament's venue — so a round
     * played anywhere else converted its net scores against the wrong stroke
     * index and STORED the result. The two comments above already say why that
     * is the worst place for it: a stored gross cannot be recomputed, and it is
     * indistinguishable from a gross somebody actually shot.
     *
     * Measured with two cards whose stroke indexes are mirror images: a player
     * off one shot had it added to hole 1, the tournament's hardest, when the
     * round was played somewhere hole 1 is the easiest. See
     * `net-import-uses-the-round-card.audit.test.ts`.
     *
     * `courseForRound` falls back to the event when the round names no venue,
     * so a single-venue club is scored exactly as before.
     */
    const roundVenue = stage.courseId
      ? await prisma.course.findFirst({
          where: { id: stage.courseId, ...playedOnBy(eventId) },
        })
      : null;
    netSi = roundCard(stage, event, roundVenue).strokeIndex;
    if (netSi.length === 0) {
      return {
        ok: false,
        written: 0,
        error:
          "This round has no stroke index, so net scores can't be converted back to gross. Add the course card first, or import gross scores.",
      };
    }
  }
  const matches = await prisma.match.findMany({
    where: { eventId, stageId },
    select: { ...DRAWN_ROW, holes: true },
  });
  const startOf = await matchStartsFor(eventId);

  const problems: string[] = [];
  let written = 0;
  const stood = await resultsUnderAwards(eventId, stageId);
  /** Matches whose cards here were made for the pair before they were drawn again: said once each, and no card of one is taken. */
  const forAnOldPair =
    matchRound && isStrokeShape(shape as ScoreImportShape)
      ? await fileCardsForAnOldPair({
          eventId,
          stage,
          matches,
          cardsOf: new Set(rows.flatMap((r) => (r.playerId && Array.isArray(r.strokes) && r.strokes.some(isStroke) ? [r.playerId] : []))),
        })
      : new Map<string, { line: string; was: Sides }>();
  problems.push(...[...forAnOldPair.values()].map((said) => said.line));
  /** Each of them by name in one of those lines: with no match of their own now, their card is that line's too. */
  const saidByName = new Set([...forAnOldPair.values()].flatMap((said) => said.was));
  /** Those, and any drawn again while this file came in: said once for the match, and none of its other cards is taken. */
  const notTaken = new Set(forAnOldPair.keys());
  // Whether any imported card carried a stroke, rather than merely a row —
  // an import of blank cards is a field, not a round that has been played.
  let returned = false;
  /** Rows of holes with no hole filled in: nothing was written for them. */
  let leftAlone = 0;
  /** On a match round: rows of a card with no score in them. Nothing is written for one, and its match is not worked again for it. */
  let blankRows = 0;
  /**
   * A FILE OF CARDS IS THE ROUND'S RETURNED CARDS (2026-10-10).
   *
   * Rule 3.3b: the player returns the signed card, and the committee records
   * it. A secretary importing the night's cards is that second step, so a
   * FINISHED card arrives returned (certified, by whoever imported it). It sat
   * as "entered", and the committee's one-click acceptance takes only returned
   * cards — a 120-player league night left 119 "Approve anyway" clicks and a
   * round that never read ready to close. An unfinished card stays entered,
   * and a disputed one keeps its dispute.
   *
   * A BLANK SAYS NOTHING (H9 F9, 13 Dec 2026). A row with the 12th blank was
   * written over a card whose 12th a phone had saved, and the score went with
   * nobody told. A blank now leaves the saved hole as it is, on every kind of
   * card a file holds (`blanksKeepSaved`), and the importer says so beside the
   * count. A score is taken out on Score entry, never by a file.
   *
   * And a file that CHANGES an accepted card sends it back to returned. The
   * strokes were overwritten under an "approved" status, so a result moved
   * without the committee seeing it move. A card its player CERTIFIED is
   * returned by whoever imported it too, once the file changes it: the player's
   * name stood over figures they had never seen. The same figures leave both.
   */
  const cardHoles = holesPlayed(stage.holes);
  const returnedBy = { certifiedBy: certifiedByAFile(importedBy), certifiedAt: new Date() };

  for (const row of rows) {
    // Both stroke shapes, gross and net: they arrive as the same per-player
    // card and differ only in whether the shots get added back below. Testing
    // for the literal "strokes" here sent every net row down the match branch,
    // where it had no pairing to match and was rejected as "a match this round
    // doesn't have" — with the conversion above it built and never used.
    if (isStrokeShape(shape as ScoreImportShape)) {
      if (!row.playerId || !field.has(row.playerId)) {
        problems.push("A row named someone who isn't in this tournament's field.");
        continue;
      }
      // Asked hole by hole, never stored as-given: this is a public endpoint
      // and the parser's checks ran in the caller's browser, which proves
      // nothing here. A stroke is an integer a golf hole can produce or null;
      // the card is capped at the sizes a card can be.
      const given = (Array.isArray(row.strokes) ? row.strokes : []).slice(0, 18);
      const grossOf = (v: number, i: number) =>
        isNet ? v + holeStrokesReceived(netHcp.get(row.playerId!) ?? 0, netSi[i] ?? 18, allocationHoles(netSi.length)) : v;
      // And the gross it converts back to is a stroke too: a net 30 off two
      // shots is a 32 no card could hold. Not a blank: the row is named, and left out.
      const notScores = notScoresWords(nameOf.get(row.playerId) ?? "A player", given, grossOf);
      if (notScores) {
        problems.push(notScores);
        continue;
      }
      let strokes = given.map((v, i) => (isStroke(v) ? grossOf(v, i) : null));
      /**
       * A MATCH ROUND FILES ITS CARDS ON THE FIXTURE (2026-10-10).
       *
       * This wrote every card to `Scorecard` — the table a stroke round files
       * in. A match reads its two cards off `MatchScorecard`, so a file of
       * cards for a match-play night was "written" in full and scored no
       * match at all. Filed where the match looks, and the match derived from
       * them after the file by the code a typed card goes through.
       *
       * A file has one card per player and no way to say which match it is
       * for, so somebody with two matches in the round is named rather than
       * guessed at; so is somebody the round has not drawn at all.
       */
      if (matchRound) {
        const theirs = matches.filter((m) => m.playerAId === row.playerId || m.playerBId === row.playerId);
        const who = nameOf.get(row.playerId) ?? "A player";
        if (theirs.length === 1 && notTaken.has(theirs[0].id)) continue;
        if (theirs.length === 0 && saidByName.has(row.playerId)) continue;
        if (theirs.length !== 1) {
          problems.push(
            theirs.length === 0
              ? `${who} isn't drawn in a match in this round, so there is no match for the card to score.`
              : `${who} plays more than one match in this round, and a card can't say which it is for — import who won each hole, or the results, for those.`,
          );
          continue;
        }
        if (strokes.slice(0, cardHoles).every((s) => s === null)) {
          blankRows += 1;
          continue;
        }
        const slot = theirs[0].playerAId === row.playerId ? "A" : "B";
        const key = { matchId_slot: { matchId: theirs[0].id, slot } };
        const held = cardOfRow(await prisma.matchScorecard.findUnique({ where: key, select: { strokes: true } }));
        const card = blanksKeepSaved(strokes.slice(0, cardHoles), held ?? [], cardHoles);
        const pair = sidesOf(theirs[0]);
        const filed = await fileMatchSideCard({ eventId, matchId: theirs[0].id, slot, seen: pair, teams: theirs[0], strokes: card });
        if (filed !== "filed") {
          const drawnAgain = filed === "redrawn" ? await fileRowDrawnAgain({ eventId, matchId: theirs[0].id, seen: pair }) : null;
          problems.push(drawnAgain ?? MATCH_BEING_CHANGED);
          if (drawnAgain) notTaken.add(theirs[0].id);
          continue;
        }
        rescore.add(theirs[0].id);
        if (isReturnedCard(card)) returned = true;
        written += 1;
        continue;
      }
      const cardOf = row.playerId;
      // The card as it is NOW: a file of a whole field takes a while to write, and a phone saves meanwhile.
      const before = await prisma.scorecard.findUnique({ where: { stageId_playerId: { stageId, playerId: cardOf } }, select: { status: true, strokes: true, certifiedBy: true, certifiedAt: true, pickUpMarks: true } });
      const fromFile = strokes;
      const held = cardOfRow(before) ?? [];
      strokes = blanksKeepSaved(fromFile, held, Math.max(fromFile.length, held.length));
      const json = JSON.stringify(strokes);
      const finished = filledHoles(strokes, cardHoles) >= cardHoles;
      // Returned by this file only where the file says a score of it: a row of blanks is nobody's signed card.
      const said = fromFile.some((s) => s !== null);
      const same = strokes.every((s, i) => s === (held[i] ?? null));
      const status =
        before?.status === "disputed"
          ? null
          : before?.status === "approved" || before?.status === "certified"
            ? same
              ? null
              : "certified"
            : finished && said
              ? "certified"
              : null;
      // A flagged card with a certificate under the flag, changed: the file's certificate takes that one's place and speaks for the
      // new figures (`underAFlag`), and the flag stays.
      const underFlag = before?.status === "disputed" && before.certifiedAt !== null && !same;
      // What the row holds now, read inside the write's transaction (Best Ball only): a file imported twice starts no side.
      const was = async (db: ScoreDb) => cardOfRow(await db.scorecard.findUnique({ where: { stageId_playerId: { stageId, playerId: cardOf } }, select: { strokes: true } }));
      const landed = await scoreWrite(eventId, stage, { teamId: null, playerIds: [cardOf], card: strokes, before: was }, async (db) => {
        /**
         * A NUMBER IN A FILE IS A HOLED SCORE (Golf Pro, 11 Dec 2026), said of each hole whose figure this file
         * changes. A hole it leaves as it was keeps its own mark, so a file imported again does not turn a pick-up
         * somebody pressed into a score. Read on the write's own `db`, just before it, so a pick-up pressed since
         * the file was opened is seen.
         */
        const markedOver = (row: { strokes: string; pickUpMarks: string | null } | null) =>
          marksAfterWrite({
            storedStrokes: cardOfRow(row) ?? [],
            storedMarks: storedPickUpMarks(row?.pickUpMarks, strokes.length),
            written: strokes,
            said: { kind: "holed" },
          });
        /**
         * WRITTEN ONLY OVER THE CARD IT READ (D19-IMPORT-ONLY, 22 Dec 2026; #1593 rebuilt on main). This was an upsert keyed
         * on the player alone, so a card that moved after `before` was read (an approval, a dispute, a phone's save, a first
         * card a phone made) was written over from the stale read. The update names the status, strokes and certificate read; a first
         * card is an insert the unique key skips a second of (skipped, not caught, so Best Ball's transaction never aborts).
         * Each hole whose figure it changes is stamped (`stampsOfTheClub`, 27 Dec 2026): a phone's score made on the older one is asked about.
         */
        const returning = status ? { status, ...returnedBy } : underFlag ? { certifiedBy: underAFlag(returnedBy.certifiedBy), certifiedAt: returnedBy.certifiedAt } : {};
        if (before) {
          const asItWas = { eventId, stageId, playerId: cardOf, status: before.status, strokes: before.strokes, certifiedBy: before.certifiedBy };
          const won = await overThePresses(
            db,
            (db) => db.scorecard.findFirst({ where: asItWas, select: { strokes: true, pickUpMarks: true, writeNo: true, sends: true } }),
            async (db, row, still) => {
              const marks = markedOver(row);
              const was = { writeNo: row.writeNo, sends: readSends(row.sends, cardHoles), before: cellsInOrder(held, storedPickUpMarks(row.pickUpMarks, cardHoles), cardHoles) };
              const [after, pickUpMarks] = [cellsInOrder(strokes, marks, cardHoles), pickUpMarksColumn(marks)];
              const { count } = await db.scorecard.updateMany({ where: { ...asItWas, ...still }, data: { ...stampsOfTheClub(was, after, "holes"), strokes: json, pickUpMarks, ...returning } });
              return count;
            },
          );
          return { landed: won > 0, result: won > 0 };
        }
        /**
         * A CARD A FILE BEGINS STARTS FROM THE NUMBER ITS LAST CLEAR LEFT (row 49, 25 Dec 2026), as a blank card given out does
         * (`blankCardFrom`): a Clear and then a file is how a club scores a round again, and the card began at nothing, so a
         * save from before the Clear, still on its way, was written on a hole the file left blank. The round is read only
         * where there is no card. Each figure on it is stamped, as a first save's are.
         */
        const starts = await orderOfANewCard(db, { stageId, key: cardKey({ playerId: cardOf }) }, cardHoles);
        const marks = markedOver(null);
        const figures = cellsInOrder(strokes, marks, cardHoles);
        const made = await db.scorecard.createMany({
          data: [{ eventId, stageId, playerId: cardOf, strokes: json, pickUpMarks: pickUpMarksColumn(marks), ...stampsOfTheClubsFirst(starts, figures), ...returning }],
          skipDuplicates: true,
        });
        return { landed: made.count > 0, result: made.count > 0 };
      });
      if (!landed) {
        problems.push(cardChangedDuringImportWords(nameOf.get(cardOf) ?? "A player"));
        continue;
      }
      if (underFlag) {
        const stoodMarks = storedPickUpMarks(before?.pickUpMarks, strokes.length);
        const stoodCard = strokes.map((_, i) => held[i] ?? null);
        const marksNow = marksAfterWrite({ storedStrokes: stoodCard, storedMarks: stoodMarks, written: strokes, said: { kind: "holed" } });
        const changed = holesChanged(cardCells(stoodCard, stoodMarks), cardCells(strokes, marksNow), firstHoleForRound(stage));
        await logAudit(eventId, "card.correct", `${cardOf}'s ${await roundWordsFor(eventId, stageId)} card changed by a file while it was flagged — ${changed}.`, { actor: nameForTheRecord(importedBy) });
      }
      if (isReturnedCard(strokes)) returned = true;
      written += 1;
      continue;
    }

    // Match shapes: the pairing has to be one this round actually has, in
    // either direction — a file listing B before A is still the same match.
    const found = matches.find(
      (m) =>
        (m.playerAId === row.aId && m.playerBId === row.bId) ||
        (m.playerAId === row.bId && m.playerBId === row.aId),
    );
    if (!found) {
      problems.push("A row described a match this round doesn't have.");
      continue;
    }
    // Flipped rows have their result flipped with them, or the winner lands
    // on the wrong player.
    const flipped = found.playerAId === row.bId;
    const flip = (r: HoleResult): HoleResult => (r === "A" ? "B" : r === "B" ? "A" : r);

    if (shape === "hole-results") {
      // Same rule as the strokes shape: a hole result is A, B, H or null, and
      // a card has at most eighteen of them — anything else from the caller is
      // dropped rather than stored.
      // Sized to the ROUND, as a typed result is: an empty row was stored as
      // [], which reads as a finished match, and stamped as scored.
      const fileHoles =
        cleanHoleResults(
          (Array.isArray(row.holes) ? row.holes : []).map((h) =>
            h === "A" || h === "B" || h === "H" ? (flipped ? flip(h) : h) : null,
          ),
          holesPlayed(stage.holes),
        ) ?? [];
      // A row with no hole filled in says nothing of its match: whatever is saved there stays, sign-off and concession too.
      if (fileHoles.every((h) => h === null)) {
        leftAlone += 1;
        continue;
      }
      // Over the holes tapped so far, as the row has them now; a Final result written out is not holes anybody played.
      // A concession stands whatever the file says (`concessionStands`): a row that would win the card is left out and said by name, and
      // any other is written beside it (`overTheConcession`). One recorded meanwhile is read again.
      // And only on the pair the row was read for: drawn again meanwhile, "A" is another player's hole (`asDrawn`).
      const terms = await concessionTerms(found.id);
      const seen = sidesOf(found);
      let landed = 0;
      let conceded: string | null = null;
      let drawnAgain = false;
      for (let i = 0; i < 5 && landed === 0; i += 1) {
        const now = await prisma.match.findFirst({ where: { id: found.id, eventId }, select: { ...MATCH_STANDS, absentSide: true, scoredAt: true, playerAId: true, playerBId: true, teamAId: true, teamBId: true, writeNo: true, sends: true } });
        if (!now) break;
        drawnAgain = !drawnAsSeen({ now: sidesOf(now), seen, slotted: true, drawnAgain: false });
        if (drawnAgain) break;
        const tapped = !readResultOnly(now) ? storedHoles(now.holes, fileHoles.length) : [];
        const holes = blanksKeepSaved(fileHoles, tapped, fileHoles.length);
        const { startHole } = startOf(found, holes);
        if (standsOverAWonCard({ row: now, holes, startHole, cup: terms.cup, by: "file", drew: "" })) {
          conceded = await leftAsConceded({ ...now, eventId });
          break;
        }
        const over = { holes: JSON.stringify(holes), ...overTheConcession(terms, { row: now, holes, startHole, entryUnder: "", by: "file", drew: "" }) };
        const { count } = await prisma.match.updateMany({
          where: { id: found.id, eventId, ...asDrawn(seen, now), ...asRead(now), ...stillInOrder(now) },
          data: { ...stampsOfTheClub(matchInOrder(now, holes.length), holes, "holes"), ...STAMPED, ...over, scoreStatus: "pending", confirmedById: null, confirmedBy: "", enteredBy: importedBy },
        });
        landed = count;
        if (count > 0) await recordConcession(eventId, { ...now, id: found.id, stageId: found.stageId }, over);
      }
      if (landed === 0) {
        problems.push(conceded ?? (drawnAgain ? await fileRowDrawnAgain({ eventId, matchId: found.id, seen }) : null) ?? MATCH_BEING_CHANGED);
        continue;
      }
      written += 1;
      continue;
    }

    if (shape === "match-results") {
      const w: "A" | "B" | "H" =
        row.winner === "A" || row.winner === "B"
          ? flipped
            ? row.winner === "A"
              ? "B"
              : "A"
            : row.winner
          : "H";
      // A match has no winner column — the result lives in holes[], and
      // marginToHoles is what the single-match screen already uses to turn
      // "3&2" into a card. Reusing it keeps an imported result and a typed one
      // identical downstream, rather than creating a second kind of result the
      // leaderboard has to know about.
      // A row whose winner is none of the three was read as halved, and a
      // winner with no margin as halved too: refused, like every other door.
      if (row.winner !== "A" && row.winner !== "B" && row.winner !== "H") {
        problems.push("A row named a winner that isn't one of the two players, or halved.");
        continue;
      }
      const rowMargin = String(row.margin ?? "");
      const refusal = marginRefusal(w, rowMargin, matchHoleCount(found.holes));
      if (refusal) {
        problems.push(refusal);
        continue;
      }
      const synth = marginToHoles(w, rowMargin, matchHoleCount(found.holes));
      // A FILE TAKES NO CONCESSION OFF (`concessionStands`): it names no page that drew one, so the row is left and said by name.
      // Read again here, for the match was read before the file began, and asked of the row in the write: one recorded in between
      // is read on the next turn. Not in a cup, where the result is stored beside it.
      const undone = await clearsConcession(found.id);
      const cup = undone.forfeitedBy === undefined;
      const seen = sidesOf(found);
      let filed = 0;
      let conceded: string | null = null;
      for (let i = 0; i < 5 && filed === 0; i += 1) {
        const now = await prisma.match.findFirst({ where: { id: found.id, eventId }, omit: { sends: false } });
        if (!now || !drawnAsSeen({ now: sidesOf(now), seen, slotted: true, drawnAgain: false })) break;
        if (["stands", "beneath"].includes(concessionStands({ row: now, by: "file", drew: undefined, cup, beneath: await concessionBeneath(found.id, now) }))) {
          conceded = await leftAsConceded(now);
          break;
        }
        // A result is every hole at once. The one the match holds already is no other, so the same file again stamps nothing.
        const was = matchInOrder(now, synth.length);
        const heldAlready = readResultOnly(now) && synth.every((h, i) => h === (was.before[i] ?? null));
        const { count } = await prisma.match.updateMany({
          where: { id: found.id, eventId, ...asDrawn(seen, now), ...(cup ? {} : { forfeitedBy: now.forfeitedBy, absentSide: now.absentSide }), ...stillInOrder(now) },
          // A result from a file is a result, not a card (QS2): no nines in it,
          // so any Nassau's front and back wait for somebody to add them.
          data: { ...stampsOfTheClub(was, synth, heldAlready ? "holes" : "whole"), ...STAMPED, holes: JSON.stringify(synth), resultOnly: resultOnlyColumn(synth, NO_NINES), under: "", ...undone, scoreStatus: "pending", scoredAt: new Date(), confirmedById: null, confirmedBy: "", enteredBy: importedBy },
        });
        filed = count;
      }
      if (filed === 0) {
        problems.push(conceded ?? (await fileRowDrawnAgain({ eventId, matchId: found.id, seen })) ?? MATCH_BEING_CHANGED);
        continue;
      }
      written += 1;
      continue;
    }

    problems.push("Unknown import shape.");
  }
  if (leftAlone > 0) problems.push(noHolesWords(leftAlone));

  // Each match whose cards came in, derived once from BOTH its cards — after
  // the file, so a match with two rows in it is scored on the pair rather
  // than twice on one and a half.
  // A match with no hole both sides have scored is left as it is (`onlyIfScored`), and that is said.
  let unscored = 0;
  for (const matchId of rescore) {
    const match = await prisma.match.findFirst({ where: { id: matchId, eventId } });
    if (!match) continue;
    if (!(await deriveMatchFromItsCards(eventId, match, { name: `${importedBy || "The committee"} (from a file)`, playerId: "", by: "file", drew: "" }, { onlyIfScored: true }))) unscored += 1;
    else {
      const said = await cardsInOverConcession(eventId, matchId);
      if (said) problems.push(said);
    }
  }
  problems.push(...cardsLeftAloneWords({ blankRows, matches: unscored }));

  // An imported card is a returned card. Once, after the file rather than per
  // row: freezing is a fact about the round, and the first row already decided
  // it.
  if (returned) await freezeRoundHandicaps(eventId, stageId);
  else if (written > 0) await handicapsFollowAgain(eventId, stageId);
  // Results from a file are scores that went on today, whichever shape the file was in.
  if (returned || (written > 0 && (shape === "hole-results" || shape === "match-results"))) await markScoreDay(eventId, stageId);

  if (written > 0) await takeBackAwardsIfChanged(eventId, stageId, stood, SCORE_CORRECTED);
  if (written > 0) await drawAgainIfClosed(eventId, stageId);
  await refresh();
  return { ok: written > 0, written, problems: problems.length ? problems : undefined };
}

/**
 * A TEAM ROUND'S CARDS FROM A FILE (2026-10-10).
 *
 * A 120-player four-ball comes back as a spreadsheet the same as a medal does,
 * and the import refused it: `importScores` writes `Scorecard`, which a team
 * round never reads, so the only route was typing sixty sides by hand. Every
 * club system imports a team round the same way it imports a medal — one row
 * per card — and so does this:
 *
 *   - a format where each partner plays their own ball (four-ball, best-ball):
 *     a row per PLAYER, filed on that player's side;
 *   - a shared ball (scramble, foursomes, greensomes): a row per SIDE, named
 *     by the side or by any one of its players — one card for the side.
 *
 * Gross only. A net figure converts back through the round's team allowance,
 * which differs by format and, on a shared ball, is the side's handicap rather
 * than anybody's own — a conversion that would be stored and could not be
 * recomputed. The importer offers only the gross shape on a team round.
 *
 * Staff only, and a public endpoint like every `"use server"` export: each row
 * is re-resolved against this round's own sides, and anything else is reported
 * rather than written. A side in a team match files its card on that match,
 * which is then re-scored from both sides' cards, as a typed card is.
 */
export async function importTeamScores(
  stageId: string,
  rows: Array<{ playerId?: string; teamId?: string; strokes?: (number | null)[] }>,
): Promise<ScoreImportOutcome> {
  stageId = oneId(stageId) ?? "";
  const eventId = await requireStaffEvent();
  if (await scoreFilesHeld()) return { ok: false, written: 0, error: SCORE_FILE_REFUSAL };
  const stage = await prisma.stage.findFirst({ where: { id: stageId, eventId } });
  if (!stage) return { ok: false, written: 0, error: "That round isn't in this tournament." };
  const scoresClosed = await refuseScoreWriteIfCompleted(eventId);
  if (scoresClosed) return { ok: false, written: 0, error: scoresClosed };
  const noCourse = await courseNotChosenRefusal(stage.id, null, scoreReader((await getSession())?.role ?? ""), "strokes");
  if (noCourse) return { ok: false, written: 0, error: noCourse };
  await scoreReachedTheRound(eventId, new Date());
  if (!needsTeams(stage.format)) {
    return { ok: false, written: 0, error: "This round isn't played in sides." };
  }
  if (!Array.isArray(rows) || rows.length === 0) return { ok: false, written: 0, error: "Nothing to import." };
  if (rows.length > 1000) {
    return { ok: false, written: 0, error: "That file has too many rows to be a single round." };
  }

  const format = findFormat(stage.format);
  // One card per side on a shared ball, and on a two-ball round the committee
  // entered that way — the shape the board reads (`oneCardPerSide`).
  const shared = oneCardPerSide(stage.format, stage.scoreInput, stage.scoringBasis);
  // A side's cards for a match round kept by tapping would rebuild its matches.
  const keptByHoles = await keptByRefusal(stage.id, "cards");
  if (keptByHoles) return { ok: false, written: 0, error: keptByHoles };
  const holes = holesPlayed(stage.holes);
  const teams = await prisma.team.findMany({
    where: { eventId, OR: [{ stageId }, { stageId: null }] },
    select: { id: true, name: true, members: { select: { playerId: true, player: { select: { name: true } } } } },
  });
  const teamById = new Map(teams.map((t) => [t.id, t]));
  const sideOf = new Map<string, string>();
  for (const t of teams) for (const m of t.members) sideOf.set(m.playerId, t.id);
  const matches = await prisma.match.findMany({
    where: { eventId, stageId },
    select: { id: true, stageId: true, teamAId: true, teamBId: true },
  });
  const matchOf = (teamId: string) => matches.find((m) => m.teamAId === teamId || m.teamBId === teamId);

  const problems: string[] = [];
  const done = new Set<string>();
  const touched = new Map<string, (typeof matches)[number]>();
  let blankRows = 0;
  let written = 0;
  const stood = await resultsUnderAwards(eventId, stageId);
  let returned = false;

  for (const row of rows) {
    // Narrowed to this round's own sides: an id from anywhere else is not in
    // either map, and the row is reported below rather than written.
    const playerId = typeof row?.playerId === "string" && sideOf.has(row.playerId) ? row.playerId : "";
    const teamId =
      typeof row?.teamId === "string" && teamById.has(row.teamId) ? row.teamId : (sideOf.get(playerId) ?? "");
    if (!teamId) {
      problems.push("A row named someone who isn't on a side in this round.");
      continue;
    }
    if (!shared && !playerId) {
      problems.push(`${format.name} needs a card for each partner — a row per player, not per side.`);
      continue;
    }
    const cardPlayer = shared ? "" : playerId;
    const key = `${teamId}:${cardPlayer}`;
    if (done.has(key)) {
      problems.push(shared ? "Two rows were for the same side; the first was kept." : "Two rows were for the same player; the first was kept.");
      continue;
    }
    // Asked hole by hole, exactly as `importScores` does it: a figure no card can hold is not a blank.
    const given = (Array.isArray(row.strokes) ? row.strokes : []).slice(0, holes);
    const side = teamById.get(teamId);
    const notScores = notScoresWords((cardPlayer ? side?.members.find((m) => m.playerId === cardPlayer)?.player.name : side?.name) || "A side", given);
    if (notScores) {
      problems.push(notScores);
      continue;
    }
    const fromFile = given.map((v) => (isStroke(v) ? v : null));
    const match = matchOf(teamId);
    const matchId = match?.id ?? "";
    // In a side match a row with no score in it writes nothing, as in `importScores`.
    if (match && fromFile.every((s) => s === null)) {
      blankRows += 1;
      continue;
    }
    // A blank leaves the saved hole as it is, as in `importScores`.
    const heldRow = await prisma.teamScorecard.findUnique({ where: { stageId_matchId_teamId_playerId: { stageId, matchId, teamId, playerId: cardPlayer } }, select: { strokes: true } });
    const held = cardOfRow(heldRow) ?? [];
    const strokes = blanksKeepSaved(fromFile, held, Math.max(fromFile.length, held.length));
    // What the row holds now, read inside the write's transaction (Best Ball only): a file imported twice starts no side.
    const was = async (db: ScoreDb) =>
      cardOfRow(await db.teamScorecard.findUnique({ where: { stageId_matchId_teamId_playerId: { stageId, matchId, teamId, playerId: cardPlayer } }, select: { strokes: true } }));
    // Written only over the card it read, as in `importScores` (D19-IMPORT-ONLY): a side's card saved meanwhile is left and named.
    const landed = await scoreWrite(eventId, stage, { teamId, playerIds: cardPlayer ? [cardPlayer] : [], card: strokes, before: was }, async (db) => {
      if (heldRow) {
        const asItWas = { stageId, matchId, teamId, playerId: cardPlayer, strokes: heldRow.strokes };
        const json = JSON.stringify(strokes);
        // A pick-up on the card stays one, as in `writeTeamCard`: a file says nothing of it, so its hole is no change.
        const won = await overThePresses(
          db,
          (db) => db.teamScorecard.findFirst({ where: asItWas, select: { strokes: true, pickedUp: true, writeNo: true, sends: true } }),
          async (db, row, still) => {
            const was = { writeNo: row.writeNo, sends: readSends(row.sends, holes), before: cellsOfRow(row, holes) };
            const after = cellsOfRow({ ...row, strokes: json }, holes);
            const { count } = await db.teamScorecard.updateMany({ where: { ...asItWas, ...still }, data: { strokes: json, ...stampsOfTheClub(was, after, "holes") } });
            return count;
          },
        );
        return { landed: won > 0, result: won > 0 };
      }
      // A card this file begins starts from the number its last Clear left, as in `importScores` (row 49): on the round where it is in
      // no match, and on the match where it is in one, whose own number a Clear moved (Golf ruling 7).
      const starts = await orderOfANewCard(db, matchId ? { matchId } : { stageId, key: cardKey({ teamId, playerId: cardPlayer }) }, holes);
      const made = await db.teamScorecard.createMany({
        data: [{ eventId, stageId, matchId, teamId, playerId: cardPlayer, strokes: JSON.stringify(strokes), ...stampsOfTheClubsFirst(starts, strokes.slice(0, holes)) }],
        skipDuplicates: true,
      });
      return { landed: made.count > 0, result: made.count > 0 };
    });
    if (!landed) {
      const whose = (cardPlayer ? side?.members.find((m) => m.playerId === cardPlayer)?.player.name : side?.name) || "A side";
      problems.push(cardChangedDuringImportWords(whose));
      continue;
    }
    done.add(key);
    if (match) touched.set(match.id, match);
    if (isReturnedCard(strokes)) returned = true;
    written += 1;
  }

  if (returned) await freezeRoundHandicaps(eventId, stageId);
  else if (written > 0) await handicapsFollowAgain(eventId, stageId);
  const importer = (await getSession())?.name ?? "";
  let unscored = 0;
  for (const m of touched.values()) {
    if (!(await recomputeTeamMatch(eventId, m, stage.format, holes, { name: `${importer || "The committee"} (from a file)`, playerId: "", by: "file", drew: "" }, { onlyIfScored: true }))) unscored += 1;
    else {
      const said = await cardsInOverConcession(eventId, m.id);
      if (said) problems.push(said);
    }
  }
  problems.push(...cardsLeftAloneWords({ blankRows, matches: unscored }));

  if (written > 0) await takeBackAwardsIfChanged(eventId, stageId, stood, SCORE_CORRECTED);
  if (written > 0) await drawAgainIfClosed(eventId, stageId);
  await refresh();
  return { ok: written > 0, written, problems: problems.length ? problems : undefined };
}

export interface ClearScoresOutcome {
  ok: boolean;
  /** Everything that went: cards, matches that held a result, and `playoffs`. */
  cleared: number;
  /** Of `cleared`, the league play-off results: not cards, so the done line names them apart. Present only when > 0. */
  playoffs?: number;
  /** Committee decisions a whole-round clear KEPT (a league result the committee overturned). Present only when > 0. */
  kept?: number;
  error?: string;
  /** Refused because a score is not one the page was opened with: it has to be opened again, and the panel has the button. */
  changed?: true;
}

/** What one clear removed, and the committee decisions it kept: the audit line names each. */
type ClearTally = { playerCards: number; sideCards: number; matches: number; playoffs: number; kept: number };

/**
 * Clear scores for a round — one card, a selection, or the whole round.
 *
 * Deleting a score is not the same as deleting a player, and this only ever
 * touches the former: the cards and the match results of one round.
 * Registrations, flights, sides, pairings and tee times all survive, so a round
 * can be re-scored from scratch without rebuilding the draw.
 *
 * Match cards are blanked rather than deleted. The pairing is part of the
 * draw, not part of the score — removing the row would take the fixture with
 * it and leave the tee sheet pointing at a match that no longer exists.
 *
 * CLEARING A WHOLE ROUND UN-PLAYS IT, FOR EVERYBODY WHO PLAYED IT, WHATEVER CARD
 * THEY KEPT (N4, GPL ruling 11 Dec 2026). A side's card (`TeamScorecard`) is a
 * score: it goes with the players' cards, in the same press, or nothing goes.
 * It never went: a scramble or best-ball round "cleared 0 cards" with no audit
 * line, and kept every side's card while the freeze those cards were priced off
 * was released — a net score nobody played off. So the whole round, in ONE
 * transaction (Event locked first, B140): players' cards, side cards, match
 * results (singles and team), match cards, the frozen handicaps (the
 * committee's override stays: a decision, not a score), every side's start,
 * and a league play-off hole settled on the round's level result (a committee
 * decision that OVERTURNED a league result stays, counted and named: a ruling,
 * not a score, with no undo). A SELECTION keeps the
 * freeze and the starts; a ticked player's own cards go, and a side that keeps
 * ONE card, or plays one match, is cleared as a unit (`domain/clear-scores.ts`
 * says so on the confirm). MONEY IS NEVER TOUCHED: TourneyHQ records money, and
 * a clear is not a money action (Hard rule 7).
 *
 * Refused outright, nothing cleared, said where the press was: an approved card,
 * a signed-off match, a round marked finished, a round a cut was made from.
 *
 * AND ONLY WHAT THE PAGE SHOWED (19 Dec 2026). It took whatever was stored when it
 * ran: an older page, or a second press after a lost answer, emptied a match entered
 * since. The press hands over the marks of the scores it stood on
 * (`services/scores-shown.ts`); a score it did not name, and nothing is cleared.
 *
 * The Organizer only, and never on a locked event.
 */
export async function clearRoundScores(
  stageId: string,
  /** Empty = the whole round. Otherwise only these players' cards, any match
   *  they appear in, and the card or match of a side they are on. */
  playerIds: string[],
  /** The marks of the round's scores as the page was opened with them (`scoresShownByRound`). REQUIRED: a press without them is refused. */
  shown: readonly string[],
): Promise<ClearScoresOutcome> {
  stageId = oneId(stageId) ?? "";
  /**
   * ADMIN, not staff.
   *
   * This deletes results. `reopenScorecard` — which only moves ONE card from
   * approved back to entered, and destroys nothing — is admin-only, and so is
   * every other door near it. This one erased a whole round and was open to an
   * assistant, which is the wrong way round.
   */
  const eventId = await requireAdminEvent();
  const locked = await refuseIfLocked(eventId, "rounds", "clear scores");
  if (locked) return { ...locked, cleared: 0 };

  const stage = await prisma.stage.findFirst({ where: { id: stageId, eventId } });
  if (!stage) return { ok: false, cleared: 0, error: "That round isn't in this tournament." };

  const scoped = playerIds.filter((id) => typeof id === "string" && id.length > 0);
  const whole = scoped.length === 0;

  /**
   * A ROUND THE COMMITTEE HAS CLOSED, OR A CUT WAS MADE FROM, IS NOT CLEARED IN
   * ONE PRESS. A cut first: the next round's field stands on these scores
   * (`cutsMadeAfter`, the one answer), and its way out is the rounds rule's.
   * Then the round marked finished: it is unmarked on Rounds, on the record.
   */
  const settled = async (db: LockDb): Promise<string | null> => {
    const stages = await db.stage.findMany({
      where: { eventId },
      select: { id: true, position: true, type: true, format: true, cutEnabled: true, cutMadeAt: true, closedAt: true },
    });
    const label = roundLabel(stages, stageId) || roundKicker(stage.description, stage.type);
    if (cutsMadeAfter(stages).has(stageId)) return cutMadeRefusal(label);
    return stages.find((s) => s.id === stageId)?.closedAt ? finishedRefusal(label) : null;
  };
  const shut = await settled(prisma);
  if (shut) return { ok: false, cleared: 0, error: shut };
  const marks = readScoresShown(shown);
  if (!marks) return { ok: false, cleared: 0, error: SCORES_NOT_NAMED };
  // Who pressed, for the line a prize taken back is given: read before the transaction opens, never inside it.
  const actor = await actorName();

  const busy = await refusedIfBusy(() =>
    prisma.$transaction(
      async (tx): Promise<ClearScoresOutcome & { tally?: ClearTally }> => {
        // LOCK ORDER (B140): Event first, like the redraws, before any Match or card row below.
        await lockEventFirst(tx, eventId);

        /**
         * AND ASKED AGAIN UNDER IT (T1, 11 Dec 2026; the league draw's pattern, B124). The answers above were read before
         * the lock: a colleague can complete the tournament, mark this round finished or make the cut out of it while this
         * waits, and each takes the same lock (`setRoundClosed`, `applyStrokeCut`; completing writes the Event row itself).
         * This deletes results, so it is refused in the same words on what stands now, and nothing is written.
         */
        const completed = await refuseIfCompleted(eventId, "rounds", "clear scores", tx);
        if (completed) return { ...completed, cleared: 0 };
        const shutNow = await settled(tx);
        if (shutNow) return { ok: false, cleared: 0, error: shutNow };

        // This round's players' cards next, before any is judged: an approval, or a hole on a card already there, is an
        // UPDATE, which waits for no Event lock. Waited for here, it is then seen below (as `generateCutRound` does).
        await tx.$queryRaw`SELECT id FROM "Scorecard" WHERE "eventId" = ${eventId} AND "stageId" = ${stageId} ORDER BY id FOR UPDATE`;
        // And every other row this may take, for the same reason: what is asked about below is then what is cleared.
        await holdScores(tx, eventId, stageId);

        /**
         * A COMMITTEE-APPROVED CARD IS A RESULT, and this refuses to erase one.
         *
         * `status: "approved"` means the committee has accepted the card — the schema
         * says "only now is it a result" — and `approvedBy`/`approvedAt` record who
         * did it. All of that went with the row, silently, on a control whose own
         * copy says the round "can simply be scored again". It cannot: re-entering
         * the strokes does not restore who approved them or when.
         *
         * Refused outright rather than skipped. Clearing the unapproved cards and
         * leaving the approved ones would produce a half-erased round — some players
         * with results, some without, no record of which — and that is a state a
         * committee cannot defend to the people in it. Reopening a card is one click
         * and is already audited, so the way through is explicit rather than
         * incidental.
         */
        const approved = await tx.scorecard.count({
          where: {
            eventId,
            stageId,
            status: "approved",
            ...(whole ? {} : { playerId: { in: scoped } }),
          },
        });
        if (approved > 0) {
          return {
            ok: false,
            cleared: 0,
            error:
              approved === 1
                ? "One card here has been approved by the committee. Reopen it first — clearing an approved card would delete the result and the record of who signed it off."
                : `${approved} cards here have been approved by the committee. Reopen them first — clearing an approved card would delete the result and the record of who signed it off.`,
          };
        }

        /**
         * WHAT A SELECTION REACHES. A ticked player's own cards and his singles
         * matches; and the sides he is on in this round (`sidesOfRound`, the one
         * answer): a side's ONE card (filed under no player) and any match the
         * side plays. A team match holds its sides in `teamAId` / `teamBId`, its
         * player columns empty, so asking only the player columns never reached it.
         */
        const teams = whole
          ? []
          : sidesOfRound(
              await tx.team.findMany({
                where: { eventId, OR: [{ stageId }, { stageId: null }] },
                select: { id: true, stageId: true, members: { select: { playerId: true } } },
              }),
              stageId,
            );
        const theirSides = teams.filter((t) => t.members.some((m) => scoped.includes(m.playerId))).map((t) => t.id);
        const matches = await tx.match.findMany({
          where: {
            eventId,
            stageId,
            ...(whole
              ? {}
              : {
                  OR: [
                    { playerAId: { in: scoped } },
                    { playerBId: { in: scoped } },
                    ...(theirSides.length ? [{ teamAId: { in: theirSides } }, { teamBId: { in: theirSides } }] : []),
                  ],
                }),
          },
          select: { id: true, holes: true, scoreStatus: true, forfeitedBy: true, absentSide: true, under: true, writeNo: true, sends: true },
        });

        /**
         * A SIGNED-OFF MATCH IS A RESULT, as an approved card is: refused outright,
         * singles or team. It was reset to pending without a word, and re-entering
         * the holes does not bring back who signed it or when.
         */
        const signedOff = matches.filter((m) => m.scoreStatus === "confirmed").length;
        if (signedOff > 0) return { ok: false, cleared: 0, error: signedOffRefusal(signedOff) };

        /**
         * WHAT THIS CLEAR TAKES, said once: the rows asked about are the rows emptied. After the two refusals above, whose
         * way out (Reopen) is the one to take first. A score in them the page did not show, and nothing is cleared.
         */
        const matchIds = matches.map((m) => m.id);
        const taken: ScoresWhere = {
          cards: { eventId, stageId, ...(whole ? {} : { playerId: { in: scoped } }) },
          sideCards: whole
            ? { eventId, stageId }
            : {
                eventId,
                stageId,
                OR: [
                  // His own card filed under a side, in a medal.
                  { matchId: "", playerId: { in: scoped } },
                  // His side's one card: ticking any member clears it.
                  ...(theirSides.length ? [{ matchId: "", playerId: "", teamId: { in: theirSides } }] : []),
                  // Every card of a match cleared, both sides': a card left behind would rebuild its holes.
                  ...(matchIds.length ? [{ matchId: { in: matchIds } }] : []),
                  // And his side's cards of a match no longer in the round: left, they stop its next one.
                  ...(theirSides.length ? [{ teamId: { in: theirSides }, matchId: { notIn: ["", ...matchIds] } }] : []),
                ],
              },
          matches: { eventId, id: { in: matchIds } },
          matchCards: whole ? { match: { eventId, stageId } } : { matchId: { in: matchIds } },
          playoffs: whole ? { eventId, stageId, overrode: false } : null,
        };
        const unseen = (await scoreMarks(taken, tx)).filter(({ mark }) => !marks.has(mark)).length;
        if (unseen > 0) return { ok: false, cleared: 0, error: SCORES_CHANGED_SINCE, changed: true };

        // ── Players' cards ──────────────────────────────────────────────────
        const whose = taken.cards;
        /**
         * A ROUND A CUT WAS MADE INTO KEEPS ITS FIELD. Who made the cut is recorded only as who holds a card for the round
         * (`strokeCutField`), so deleting the cards sent every survivor home: the board read "Missed the cut" over the
         * whole field, no player could keep a card, and the first card typed back in was the whole field, so its pots
         * paid. A clear takes scores, not players: whoever held a card gets one back, blank, and nobody else does.
         */
        const rounds = await tx.stage.findMany({
          where: { eventId },
          select: { id: true, position: true, type: true, format: true, cutEnabled: true, cutMadeAt: true, closedAt: true },
        });
        /**
         * EVERY CARD IT TAKES LEAVES ITS NUMBER BEHIND (A082, serious row 49, 24 Dec 2026). A cleared card was deleted with all that
         * was kept of its presses, so the next card began at nothing and a save from before the Clear, still on its way, was
         * written on it: the round the club had cleared filled again by itself. So the cards in no match are read here, held since
         * `holdScores` and the lock above it (a save that was writing one has landed, and its number is the one read), their
         * numbers are left on the round under each card's key, one number for the whole press (`cardsLeaveTheirNumber`), and they
         * are deleted BY THEIR IDS: a first card that lands while this runs was never read, so it is neither taken nor marked.
         * Only a card that was taken leaves a number: a player who had none is told nothing and refused nothing.
         */
        const cardsTaken = await tx.scorecard.findMany({ where: whose, select: { id: true, playerId: true, strokes: true, pickUpMarks: true, writeNo: true } });
        const sideCardsTaken = await tx.teamScorecard.findMany({ where: taken.sideCards, select: { id: true, matchId: true, teamId: true, playerId: true, strokes: true, pickedUp: true, writeNo: true } });
        const left = await cardsLeaveTheirNumber(tx, stageId, [
          // A blank card nobody wrote on leaves nothing (`blank`): its player was never cleared, and is told nothing.
          ...cardsTaken.map((c) => ({ key: cardKey({ playerId: c.playerId }), writeNo: c.writeNo, blank: nobodyWroteOn({ strokes: c.strokes, marks: c.pickUpMarks }) })),
          // A side's card in a match leaves its number on the match, below.
          ...sideCardsTaken
            .filter((c) => c.matchId === "")
            .map((c) => ({ key: cardKey({ teamId: c.teamId, playerId: c.playerId }), writeNo: c.writeNo, blank: nobodyWroteOn({ strokes: c.strokes, marks: c.pickedUp }) })),
        ]);
        const cameThrough = cutGaveOutCards(rounds, stageId) ? cardsTaken : null;
        const cards = await tx.scorecard.deleteMany({ where: { id: { in: cardsTaken.map((c) => c.id) } } });
        if (cameThrough && cameThrough.length > 0) {
          const holeCount = holesPlayed(stage.holes);
          const blank = JSON.stringify(new Array(holeCount).fill(null));
          // A blank card given back is a cleared card: it starts from the Clear's number, every hole cleared at it.
          const from = (playerId: string) => blankCardFrom(left, cardKey({ playerId }), holeCount);
          await tx.scorecard.createMany({ data: cameThrough.map((c) => ({ eventId, stageId, playerId: c.playerId, strokes: blank, writeNo: from(c.playerId).writeNo, sends: from(c.playerId).sends })) });
        }
        // A blank card is no score: it is not counted, and a clear of nothing leaves no audit line.
        const playerCards = cameThrough ? cameThrough.filter((c) => hasAnyStroke(c.strokes)).length : cards.count;

        // ── Side cards: every one of the round's, or a selection's ──────────
        const sideCards = await tx.teamScorecard.deleteMany({ where: { id: { in: sideCardsTaken.map((c) => c.id) } } });

        // ── Matches: blanked, the fixture kept ──────────────────────────────
        // Same hole count back, so the card keeps its shape — a nine-hole match
        // must not silently become eighteen empty holes. One statement per length.
        // A pair recorded as not there, and a result kept under scores that make none, are cleared too, and said.
        const held = (m: (typeof matches)[number]) =>
          m.scoreStatus !== "pending" || m.forfeitedBy !== "" || m.absentSide !== "" || keptUnder(m) !== null || (JSON.parse(m.holes || "[]") as unknown[]).some((h) => h !== null);
        /**
         * EACH MATCH IS CLEARED AS ONE PRESS ON THE WHOLE OF IT, as a Clear at Score entry is (`clearedWithItsRound`): its number
         * above every stroke card of it taken below, and every hole stamped cleared at it. It wrote the holes away and nothing of
         * the order, so a match's first card after it began from nothing and took a save from before the Clear (row 49). One
         * statement a match, where it was one a length: each has its own number. The matches and their cards are held (above).
         * A match nobody had scored (`held` false, no card, no press kept) is stamped with nothing: its number moves, as every
         * write of a match does (`STAMPED`), and its players' first score is no score from before a Clear.
         */
        const matchCardsTaken = await tx.matchScorecard.findMany({ where: taken.matchCards, select: { matchId: true, writeNo: true } });
        const cardsOfMatch = (matchId: string) => [...matchCardsTaken, ...sideCardsTaken].filter((c) => c.matchId === matchId);
        for (const m of matches) {
          const n = matchHoleCount(m.holes);
          const order = clearedWithItsRound(m, storedHoles(m.holes, n), cardsOfMatch(m.id), held(m));
          await tx.match.updateMany({
            where: { id: m.id, eventId },
            // A concession is a result (Rule 3.2b), so it goes with the holes (U2): left, the match was cleared and still won.
            data: { ...noResult(n), ...STAMPED, writeNo: order.writeNo, sends: order.sends },
          });
        }

        /**
         * THE STROKE CARDS OF THE MATCHES JUST CLEARED — both of each one's cards,
         * since the whole match was emptied above, and a card left behind would
         * rebuild its holes. A match card is keyed by match and slot, not by player:
         * this asked it for a `playerId` it does not have, so clearing chosen
         * players threw AFTER deleting their cards and emptying their matches — no
         * audit line, and "Something went wrong" over a clear that had half
         * happened (found 2026-10-21 by the first test to tick a name).
         */
        await tx.matchScorecard.deleteMany({ where: taken.matchCards });

        const tally: ClearTally = { playerCards, sideCards: sideCards.count, matches: matches.filter(held).length, playoffs: 0, kept: 0 };

        if (whole) {
          // Clearing the WHOLE round un-plays it, so the handicaps it froze are
          // released and the round can be fixed and scored again. A frozen number
          // whose round has no cards left protects nothing and reads as a refusal
          // ("cards are in") on a round that is visibly empty. The override is a
          // committee decision and survives.
          await tx.roundHandicap.updateMany({
            where: { eventId, stageId },
            data: { frozen: null, frozenExact: null, frozenParStrokes: null, frozenPar: null, frozenIndex: null, frozenAllowance: null, frozenAt: null },
          });
          // With the frozen figures gone, a match that kept its course for their sake is priced at that course as any other.
          await tx.match.updateMany({ where: { eventId, stageId, courseKept: true }, data: { courseKept: false } });
          /**
           * A LEAGUE PLAY-OFF HOLE SETTLED ON A LEVEL MEETING was decided on results that no longer exist: it goes
           * (`overrode: false`). A COMMITTEE DECISION OVERTURNING A PLAYED RESULT (`overrode: true`: a
           * disqualification, an appeal, an ineligible side, with its written reason) is a ruling, not a score, as
           * the committee's handicap override above is. No door deletes one, so a clear that took it would lose
           * the reason for good: it is kept, counted, and named (PE review of #1739, C1).
           */
          tally.playoffs = (await tx.leaguePlayoffHole.deleteMany({ where: { eventId, stageId, overrode: false } })).count;
          tally.kept = await tx.leaguePlayoffHole.count({ where: { eventId, stageId, overrode: true } });
          // And every side starts the round again (A062): nobody has played it. Last, inside the transaction.
          await sideStartsAgain(tx, { eventId, stageId });
          // A cut taken on this round robin's table was taken on results that are gone: the medal after it waits for its cards again.
          await forgetTableCutsFrom(tx, eventId, [stageId]);
        } else if (cards.count + sideCards.count > 0) {
          // Only for the whole round do the freeze and the starts go: clearing chosen
          // players leaves the rest standing, and the round they were scored against
          // must not move under them. A side of theirs left holding no card starts
          // the round again (A062, F2).
          await sidesLeftWithoutACardStartAgain(tx, eventId, { id: stageId, format: stage.format }, { teamId: null, playerIds: scoped });
        }

        /**
         * A PRIZE GIVEN ON SCORES THAT ARE GONE IS CONFIRMED AGAIN (Golf Product Lead, 28 Dec 2026), as a cleared match's is
         * (`clearMatch`): every prize a score decides, and the champion, each with its line, on this transaction and under the
         * lock taken first. A selection and the whole round alike. One measured on the course stays; nothing cleared, or no
         * prize given, writes nothing.
         */
        const clearedNow = tally.playerCards + tally.sideCards + tally.matches + tally.playoffs;
        if (clearedNow > 0) await takeBackAwards(tx, eventId, SCORES_CLEARED, actor);

        return { ok: true, cleared: clearedNow, tally };
      },
      { maxWait: 5_000, timeout: 15_000 },
    ),
    EVENT_BUSY_REFUSAL,
  );
  if (!("cleared" in busy)) return { ok: false, cleared: 0, error: busy.error };
  if (!busy.ok) {
    // Every page is read again, so the one opened next shows what is stored now. The cards open on this one do not change with it.
    if (busy.changed) revalidatePath("/", "layout");
    return busy;
  }
  const cleared = busy.cleared;
  // A selection that took the round's LAST card un-played it, as a whole clear does (U4). Asked after it commits.
  if (!whole) await handicapsFollowAgain(eventId, stageId);

  /**
   * Recorded, because nothing else will be.
   *
   * Deleting a round's scores leaves no trace of itself — the rows are simply
   * gone, and the screen afterwards looks exactly like a round nobody has
   * played yet. Every neighbouring destructive action writes an audit line;
   * this one wrote nothing, so "the scores have vanished" had no answer.
   *
   * Written after the deletes so the count is what actually happened rather
   * than what was intended, and only when something was cleared: an audit log
   * that records no-ops is one people stop reading. Each kind named, so a
   * round of side cards leaves its line too.
   */
  if (cleared > 0) {
    const tally = busy.tally ? ` (${clearedTally(busy.tally)})` : "";
    await logAudit(
      eventId,
      "clear-round-scores",
      !whole
        ? `Cleared ${cleared} score${cleared === 1 ? "" : "s"} for ${scoped.length} player${scoped.length === 1 ? "" : "s"} in round "${roundKicker(stage.description, stage.type)}"${tally}`
        : `Cleared ${cleared} score${cleared === 1 ? "" : "s"} from round "${roundKicker(stage.description, stage.type)}"${tally}`,
    );
  }

  await refresh();
  const { playoffs = 0, kept = 0 } = busy.tally ?? {};
  return { ok: true, cleared, ...(playoffs > 0 ? { playoffs } : {}), ...(kept > 0 ? { kept } : {}) };
}

/* ── Scorecard certification and approval ──────────────────────────────────
   Rule 3.3b in two steps: the marker and player certify the hole scores, then
   the committee accepts the card. Stroke play had neither until now — a card
   went from a text box to the leaderboard with nothing in between, which
   mattered far more once one person in a fourball could enter three other
   people's rounds. See lib/domain/card-approval.ts for what a blanket
   approval may and may not take. */

/**
 * The marker's step: these hole scores are right.
 *
 * Allowed to anyone who may enter this card — including the player, who under
 * the Rules certifies their own — so it follows requireScoreEntry and
 * assertOwnCard rather than staff-only. Certifying is not accepting; it makes
 * no result.
 */
export async function certifyScorecard(
  stageId: string,
  playerId: string,
  /** The round and player the card on the screen was drawn for: a signature is for the hole scores somebody was looking at. */
  drawnFor?: DrawnFor,
  /** The card on that screen, by its revision: another card at the club is not signed (`certifyCard`). A page from before this sends none. */
  shown?: string,
): Promise<{ ok: boolean; error?: string; /** The card's number now that it is signed: what the page has seen from here on. */ writeNo?: number; /** Signed: whether the card still opens, by the certificate now on it. */ opens?: CardOpens; /** Not signed: the club's card is another one than the screen's. */ cardChanged?: true; /** Beside `cardChanged`: that card. */ now?: CardAtTheClub }> {
  stageId = oneId(stageId) ?? "";
  playerId = oneId(playerId) ?? "";
  try {
    const { eventId, session, settings } = await requireScoreEntryForStage(stageId);
    const resultsClosed = await refuseScoreWriteIfCompleted(eventId, "certify a card");
    if (resultsClosed) return { ok: false, error: resultsClosed };
    await assertEventStage(eventId, stageId);
    await assertEventPlayer(eventId, playerId);
    await assertOwnCard(session, eventId, playerId);
    const anothers = drawnForAnother(drawnFor, { stageId, playerId });
    if (anothers) return { ok: false, error: anothers };

    /**
     * The signature itself, in `services/scorecard-write.ts`.
     *
     * Lifted out for the reason the comment here already gave — "the three doors
     * into this row cannot drift apart again" — the day a FOURTH arrived: the
     * Round Code surface, which had no way to sign at all.
     *
     * The guards above are what did not move. Who may sign is this action's
     * question and the play surface asks a different one.
     */
    // Whose card it is, and never the role: an organizer who plays certifies their own as a player.
    const own = (await ownPlayerIds(session, eventId)).has(playerId);
    // A guest has no address: their name signs, as a round code's holder does. The record says the name either way.
    const { writeNo, opens } = await certifyCard({ eventId, stageId, playerId, by: session.email || session.name, actor: session.name, own, staffApproves: !allowsAutoConfirm(settings), shown });
    await refresh(eventId);
    return { ok: true, writeNo, opens };
  } catch (e) {
    return { ...refusalAnswer(e), ...(e instanceof CardChangedBeforeSigning ? { cardChanged: true as const, now: e.now } : {}) };
  }
}

/**
 * Someone says this card is wrong. Never silently approved afterwards.
 *
 * Open to whoever may enter the card, like certification — flagging a card is
 * how a marker or a player raises a problem, and a flag blocks approval rather
 * than deciding anything. What it may NOT do is reach past an approval: this
 * had the same guards as `certifyScorecard` three lines above, minus the
 * approved-card check, so it was an unaudited `reopenScorecard` open to
 * anyone in the field — an assistant could take a whole round's accepted cards
 * back out of the results, and nothing recorded that they had.
 */
export async function disputeScorecard(stageId: string, playerId: string): Promise<{ ok: boolean; error?: string }> {
  stageId = oneId(stageId) ?? "";
  playerId = oneId(playerId) ?? "";
  try {
    const { eventId, session } = await requireScoreEntryForStage(stageId);
    const resultsClosed = await refuseScoreWriteIfCompleted(eventId, "dispute a card");
    if (resultsClosed) return { ok: false, error: resultsClosed };
    await assertEventStage(eventId, stageId);
    await assertEventPlayer(eventId, playerId);
    await assertOwnCard(session, eventId, playerId);
    // Nobody accepts a casual card, so nobody can be asked not to.
    await assertSignsCards(eventId);

    // The line on the record is `flagCard`'s, once for both doors.
    if (!(await flagCard({ eventId, stageId, playerId, by: session.name }))) return { ok: true };
    await refresh(eventId);
    return { ok: true };
  } catch (e) {
    return refusalAnswer(e);
  }
}

/**
 * The committee's step, on one card. Staff only — this is the act that turns
 * strokes into a result.
 *
 * APPROVED ONLY AS SHOWN, AND ONLY AS READ (D19-IMPORT-ONLY, 22 Dec 2026; #1593 rebuilt on main). `shown` is the card as
 * the committee's screen showed it (`ShownCard`), REQUIRED: a card that changed between the page drawing and the press is
 * not approved, and the refusal says the card as it is now (`now`), which the screen then holds as the card it has shown.
 * The write names the status and strokes read, so a card moving between the read and the write is not approved either.
 */
export async function approveScorecard(
  stageId: string,
  playerId: string,
  shown: ShownCard,
): Promise<{ ok: boolean; error?: string; now?: ShownCard }> {
  stageId = oneId(stageId) ?? "";
  playerId = oneId(playerId) ?? "";
  const eventId = await requireStaffEvent();
  const resultsClosed = await refuseScoreWriteIfCompleted(eventId, "approve a card");
  if (resultsClosed) return { ok: false, error: resultsClosed };
  const session = await getSession();
  if (!session) throw new Error("Not authenticated");
  await assertEventStage(eventId, stageId);
  await assertEventPlayer(eventId, playerId);
  // A `"use server"` argument is anybody's payload: a `shown` that is not a card is refused, never read as "none".
  if (!isShownCard(shown)) return { ok: false, error: "That card could not be read. Look at it again." };

  const card = await prisma.scorecard.findFirst({
    where: { eventId, stageId, playerId },
    select: { id: true, status: true, strokes: true },
  });
  if (!card) throw new Error("There's no card to approve yet.");

  const strokes = strokesAsShown(card.strokes);
  const now = shownCard(strokes, card.status);
  if (now.revision !== shown.revision || now.status !== shown.status) {
    await refresh();
    return { ok: false, error: changedSinceShownWords(strokes, card.status), now };
  }

  // The card as read, compared and never written: an approval writes the status alone (it is not a score, so no `scoreWrite`).
  const asRead = { id: card.id, status: card.status, strokes: card.strokes };
  const approved = await prisma.scorecard.updateMany({
    where: asRead,
    data: { status: "approved", approvedBy: session.email, approvedAt: new Date() },
  });
  if (approved.count !== 1) {
    await refresh();
    return { ok: false, error: CARD_CHANGED_WHILE_APPROVING };
  }
  // The act that turns strokes into a result goes on the record — see
  // `holesChanged` for the walk that found it never did.
  await logAudit(eventId, "card.approve", `${playerId}'s ${await roundWordsFor(eventId, stageId)} card approved`);
  // A card that was in dispute counts again.
  if (card.status === "disputed") await drawAgainIfClosed(eventId, stageId);
  await refresh();
  return { ok: true };
}

/**
 * Accept a whole round — but only the cards that are clean.
 *
 * The exception list is computed here rather than trusted from the caller.
 * A client that sent its own list of ids would be the rubber stamp this was
 * written to prevent: the one control that is supposed to be unable to sweep
 * a disputed or half-finished card would sweep whatever it was handed.
 *
 * Returns what it did and what it left, so the screen can say so.
 */
export async function approveRound(stageId: string) {
  stageId = oneId(stageId) ?? "";
  const eventId = await requireStaffEvent();
  const resultsClosed = await refuseScoreWriteIfCompleted(eventId, "approve a round");
  if (resultsClosed) return { ok: false as const, error: resultsClosed, approved: 0, exceptions: [] as ReturnType<typeof reviewCards>["exceptions"], changed: [] as { playerId: string; playerName: string }[], attention: 0 };
  const session = await getSession();
  if (!session) throw new Error("Not authenticated");
  await assertEventStage(eventId, stageId);

  const stage = await prisma.stage.findFirst({
    where: { id: stageId, eventId },
    select: { holes: true },
  });
  const holes = holesPlayed(stage?.holes);

  const rows = await prisma.scorecard.findMany({
    where: { eventId, stageId },
    select: { id: true, playerId: true, strokes: true, status: true },
  });
  const names = new Map(
    (
      await prisma.player.findMany({
        where: { eventId, id: { in: rows.map((r) => r.playerId) } },
        select: { id: true, name: true },
      })
    ).map((p) => [p.id, p.name]),
  );

  const judge = (cards: typeof rows) =>
    reviewCards(
      cards.map((r) => {
        let strokes: (number | null)[] = [];
        try {
          strokes = JSON.parse(r.strokes) as (number | null)[];
        } catch {
          // Unparseable strokes cannot be complete, so this card lands in the
          // exception list rather than being approved on a technicality.
          strokes = [];
        }
        return {
          id: r.id,
          playerId: r.playerId,
          playerName: names.get(r.playerId) ?? "Unknown player",
          status: r.status,
          strokes,
          holes,
        };
      }),
    );
  const review = judge(rows);

  /**
   * APPROVED ONLY AS JUDGED (D19-IMPORT-ONLY, 22 Dec 2026; #1593 rebuilt on main). One update by ids approved whatever each
   * card had become since it was judged clean: new strokes, a dispute. Each card is now written only while it still holds
   * the status and strokes it was judged on. One that moved is judged again as it is now: an exception is said where it is,
   * and a card still clean is NAMED (`changed`), never left out of every number on the screen in silence.
   */
  const ready = new Set(review.ready.map((c) => c.id));
  const approvedAt = new Date();
  const approved: string[] = [];
  for (const r of rows.filter((row) => ready.has(row.id))) {
    // The card as judged, compared and never written: an approval writes the status alone.
    const asJudged = { id: r.id, status: r.status, strokes: r.strokes };
    const won = await prisma.scorecard.updateMany({
      where: asJudged,
      data: { status: "approved", approvedBy: session.email, approvedAt },
    });
    if (won.count === 1) approved.push(r.id);
  }
  let exceptions = review.exceptions;
  let changed: { playerId: string; playerName: string }[] = [];
  if (approved.length < review.ready.length) {
    const done = new Set(approved);
    const moved = await prisma.scorecard.findMany({
      where: { eventId, stageId, id: { in: review.ready.filter((c) => !done.has(c.id)).map((c) => c.id) } },
      select: { id: true, playerId: true, strokes: true, status: true },
    });
    const again = judge(moved);
    exceptions = [...exceptions, ...again.exceptions];
    changed = again.ready.map((c) => ({ playerId: c.playerId, playerName: c.playerName }));
  }

  if (approved.length) {
    const n = approved.length;
    await logAudit(
      eventId,
      "card.approve",
      `${n} ${n === 1 ? "card" : "cards"} approved for ${await roundWordsFor(eventId, stageId)}`,
    );
  }

  await refresh();
  return {
    ok: true as const,
    error: undefined,
    approved: approved.length,
    exceptions,
    changed,
    /** The cards still waiting on a decision (`needsAttention`): an approved card is an exception to the blanket action but is done. */
    attention: needsAttention({ ready: [], exceptions }).length,
  };
}

/**
 * Put an approved card back for correction.
 *
 * Organizer only, and deliberately keeps approvedBy/approvedAt: "who signed
 * this off" has to survive the card changing, or the audit trail is only ever
 * as good as the last edit.
 */
export async function reopenScorecard(stageId: string, playerId: string): Promise<{ ok: boolean; error?: string }> {
  stageId = oneId(stageId) ?? "";
  playerId = oneId(playerId) ?? "";
  const eventId = await requireAdminEvent();
  const resultsClosed = await refuseScoreWriteIfCompleted(eventId, "reopen a card");
  if (resultsClosed) return { ok: false, error: resultsClosed };
  await assertEventStage(eventId, stageId);
  await assertEventPlayer(eventId, playerId);

  const card = await prisma.scorecard.findFirst({
    where: { eventId, stageId, playerId },
    select: { id: true, status: true },
  });
  if (!card) throw new Error("There's no card to reopen.");

  /**
   * REOPENED ONLY AS READ (D19-IMPORT-ONLY, 22 Dec 2026; #1593 rebuilt on main). Keyed on the id alone, whatever the card
   * had become since the read was sent back to "entered": a dispute raised in between was erased. The write names the
   * status read; a card that moved is left as it is, the awards stay, and the organizer is told to look again.
   */
  const back = await takeBackAwardsWith(eventId, CARD_REOPENED, async (tx) => {
    const reopened = await tx.scorecard.updateMany({ where: { id: card.id, status: card.status }, data: { status: "entered" } });
    if (reopened.count !== 1) return { ok: false, error: CARD_CHANGED_WHILE_REOPENING };
  });
  if (!back.ok) {
    await refresh();
    return back;
  }
  await logAudit(eventId, "card.reopen", `${playerId}'s ${await roundWordsFor(eventId, stageId)} card reopened for correction`);
  // A card that was in dispute counts again.
  if (card.status === "disputed") await drawAgainIfClosed(eventId, stageId);
  await refresh();
  return { ok: true };
}

/**
 * Whether this tournament's sign-up form demands a mobile number.
 *
 * Per tournament, and off by default. A phone number is not needed to run a
 * competition — email is identity here and the app reaches people in the app —
 * so a required field that costs entries belongs to the organizer of the event
 * that actually needs one, rather than being imposed on every club.
 *
 * ON EVERY PLAN (decisions review A7, 2026-10-21). The free plan used to force
 * the mobile on and lock this switch; it no longer does, so nothing here asks
 * the plan. See `phoneRequiredFor`.
 */
export async function setRequirePhone(required: boolean): Promise<{ ok: boolean; error?: string }> {
  const eventId = await requireStaffEvent();
  const locked = await refuseIfLocked(eventId, "field", "change the entry terms");
  if (locked) return locked;
  await prisma.event.update({ where: { id: eventId }, data: { requirePhone: !!required } });
  await refresh();
  return { ok: true };
}

/**
 * Mint a new public link, and kill the old one.
 *
 * P3 of the 2026-08-12 audit: `shareToken` was minted once at creation and
 * `registrationToken` once on first open, and **nothing anywhere replaced
 * either**. A link forwarded to the wrong WhatsApp group, or posted somewhere
 * public, could only be dealt with by switching the whole feature off — and
 * per D2 an organizer often could not even do that. A secret with no way to
 * change it is a secret you keep until it stops being one.
 *
 * Admin only, and audited. Rotating is destructive in the way that matters:
 * every copy of the old URL stops working the moment this runs, including the
 * ones in fifty inboxes and on the noticeboard. That is the point, but it is
 * not something an assistant should be able to do by mis-tapping, and it is
 * something a committee will want a name against afterwards.
 *
 * The registration link is only rotated when one already exists. Minting a
 * token here for a tournament that has never opened registration would create
 * a live public URL as a side effect of asking to invalidate one.
 */
export async function rotatePublicToken(
  which: "share" | "registration",
): Promise<{ ok: boolean; token?: string; error?: string }> {
  const eventId = await requireAdminEvent();
  const session = await getSession();
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { shareToken: true, registrationToken: true, registrationCode: true },
  });
  if (!event) return { ok: false, error: "Event not found." };

  const token = generateShareToken();

  if (which === "share") {
    await prisma.event.update({ where: { id: eventId }, data: { shareToken: token } });
    await logAudit(
      eventId,
      "rotate-share-token",
      `${session?.name ?? "An organizer"} replaced the live leaderboard link`,
    );
  } else {
    if (!event.registrationToken) {
      return { ok: false, error: "There's no sign-up link yet — open registration to create one." };
    }
    /**
     * ONE WRITE FOR THE LINK AND ITS CODE (C2.1). The code is the link's typed form, so it rotates with it: the old
     * poster stops, and a partial rotation (new token, old code) cannot exist. Where the event has no code yet none is
     * made (it is made lazily, by a staff press). Every pass and every waiting entry is untouched (C2.3).
     */
    await prisma.event.update({
      where: { id: eventId },
      data: { registrationToken: token, ...(event.registrationCode ? { registrationCode: await drawRegistrationCode() } : {}) },
    });
    await logAudit(
      eventId,
      "rotate-registration-token",
      `${session?.name ?? "An organizer"} replaced the sign-up link`,
    );
  }

  await refresh();
  return { ok: true, token };
}

/**
 * Choose how a Single Match Stage picks its two players.
 *
 * Validated through the domain parser rather than trusted, because an
 * unreadable rule resolves to no match at all — and a rule stored in a shape
 * nothing can read would leave an organizer with a round that never fills and
 * no way to see why.
 */
export async function setSingleMatchRule(
  stageId: string,
  rule: { kind: string; a: string | number; b: string | number },
): Promise<{ ok: boolean; error?: string }> {
  stageId = oneId(stageId) ?? "";
  const eventId = await requireStaffEvent();
  const locked = await refuseIfLocked(eventId, "rounds", "change the match’s rule");
  if (locked) return locked;

  const parsed = parseSingleMatchRule(JSON.stringify(rule ?? {}));
  if (!parsed) {
    return { ok: false, error: "That pairing doesn't make sense — pick two different players or rounds." };
  }

  // And made of things that are IN this tournament, of the kind the rule says
  // — see `singleMatchRuleRefusal`. Read here, never taken from the caller.
  const [stages, players] = await Promise.all([
    prisma.stage.findMany({ where: { eventId }, select: { id: true } }),
    prisma.player.findMany({ where: { eventId, status: "confirmed" }, select: { id: true } }),
  ]);
  if (!stages.some((s) => s.id === stageId)) return { ok: false, error: "That round isn't in this tournament." };
  const refusal = singleMatchRuleRefusal(parsed, {
    stageId,
    otherStageIds: stages.map((s) => s.id).filter((id) => id !== stageId),
    playerIds: players.map((p) => p.id),
  });
  if (refusal) return { ok: false, error: refusal };

  // Stored as PARSED, so nothing a caller added to the object rides along.
  const r = await prisma.stage.updateMany({
    where: { id: stageId, eventId },
    data: { singleMatchRule: JSON.stringify(parsed) },
  });
  if (r.count === 0) return { ok: false, error: "That round isn't in this tournament." };

  await refresh();
  return { ok: true };
}

/**
 * Create the match a Single Match Stage's rule resolves to.
 *
 * Explicit rather than automatic. The pairing is derived, so it can change
 * right up until somebody commits it — and creating the match is the moment a
 * committee says "this is the final", which is a decision rather than a
 * consequence of loading a page.
 *
 * Refuses when the rule cannot be satisfied yet, passing the domain's own
 * explanation back, and refuses to create a second match for a stage that
 * already has one.
 *
 * `redraw` must be exactly `true` (a `"use server"` export takes whatever it is
 * sent): the same match, given the two players the rule gives NOW. Only while
 * nothing is recorded on it and the rule gives two other players
 * (`drawnMatch`): the qualifying round was reopened and a card corrected, or one
 * of the two withdrew. The row is kept, so its tee time and its place stay.
 */
export async function createSingleMatch(stageId: string, redraw = false): Promise<{ ok: boolean; error?: string }> {
  stageId = oneId(stageId) ?? "";
  const eventId = await requireStaffEvent();
  const finished = await refuseScoreWriteIfCompleted(eventId, "draw this match");
  if (finished) return { ok: false, error: finished };
  // Not behind the lock: the match is made once the rule resolves, which is
  // during the event. Additive and refuses a second one below (2026-09-27).
  // Choosing the RULE stays setup — `setSingleMatchRule` keeps its lock.

  const view = await singleMatchFor(eventId, stageId);
  if (!view) return { ok: false, error: "That round isn't in this tournament." };
  if (view.matchId && redraw === true) return redrawSingleMatch(eventId, view);
  if (view.matchId) return { ok: false, error: "This round already has its match." };
  if (!view.resolution.pairing) return { ok: false, error: view.resolution.problem };

  const stage = await prisma.stage.findFirst({
    where: { id: stageId, eventId },
    select: { id: true, holes: true, format: true, position: true },
  });
  if (!stage) return { ok: false, error: "That round isn't in this tournament." };

  const { playerAId, playerBId } = view.resolution.pairing;
  // Both ids came from the resolver, which only ever returns players in this
  // tournament's field — but the where clause says so anyway rather than
  // trusting a value that travelled through three functions to get here.
  const both = await prisma.player.findMany({
    where: { eventId, id: { in: [playerAId, playerBId] } },
    select: { id: true },
  });
  if (both.length !== 2) return { ok: false, error: "Those players aren't both in this tournament." };

  // The carrier's name is the round's own label (B149-b), the legacy spelling kept to adopt an older carrier.
  const carrier = await carrierNamesFor(prisma, eventId, stage);
  const groupId = await matchCarrierGroup(eventId, stage.id, carrier.name, carrier.legacy);
  // Sized to the round, like every other match this app creates. An empty
  // array is not "no holes yet" to the entry screen — it falls back to
  // `holes.length || 18`, which would offer eighteen holes on a nine-hole round.
  const emptyHoles = JSON.stringify(new Array(holesPlayed(stage.holes)).fill(null));

  await prisma.match.create({
    data: { eventId, stageId, groupId, round: 1, playerAId, playerBId, holes: emptyHoles },
  });
  await logAudit(eventId, "single-match", `Created the match for this round: ${view.aName} v ${view.bName}`);
  await refresh();
  return { ok: true };
}

/**
 * Give the match already made the two players the rule gives now (`createSingleMatch` with `redraw`, the one caller).
 *
 * Asked again under the event's lock, with the match row held: a first hole, a card or a walkover recorded while this
 * waited makes it somebody's match, and it stands (Rule 20.2e(2)).
 */
async function redrawSingleMatch(eventId: string, view: SingleMatchView): Promise<{ ok: boolean; error?: string }> {
  const pair = view.resolution.pairing;
  const matchId = view.matchId;
  if (!matchId || !pair || view.drawn?.state !== "redraw") {
    return { ok: false, error: view.drawn?.notice ?? "This match is already between the two players the rule gives." };
  }
  const done = await refusedIfBusy(
    () =>
      prisma.$transaction(
        async (tx): Promise<{ ok: boolean; error?: string }> => {
          await lockEventFirst(tx, eventId);
          const drawn = await redrawMatchSides(tx, { eventId, matchId, to: [pair.playerAId, pair.playerBId] });
          if (drawn === "gone") return { ok: false, error: "That match isn't in this tournament." };
          if (drawn === "begun") return { ok: false, error: "This match has begun, so it stands and is not drawn again." };
          return { ok: true };
        },
        { maxWait: 5_000, timeout: 15_000 },
      ),
    EVENT_BUSY_REFUSAL,
  );
  if (!done.ok) return done;
  await logAudit(eventId, "single-match", `Drew this round's match again: ${view.aName} v ${view.bName} (it was ${view.drawn.made})`, { matchId });
  await refresh();
  return { ok: true };
}

/**
 * GOT IT: the club has read what phones sent for the pair this match had before it was drawn again
 * (`SingleMatchView.sentForAnOldPair`). Staff only. The notice goes from the round; each line stays in Recent changes, and
 * one that comes in later is shown again.
 */
export async function dismissOldPairNotice(stageId: string): Promise<{ ok: boolean; error?: string }> {
  const eventId = await requireStaffEvent();
  const match = await prisma.match.findFirst({ where: { eventId, stageId: String(stageId), drawnFrom: { not: "" } }, select: { id: true } });
  if (!match) return { ok: false, error: "That match isn't in this tournament." };
  await logAudit(eventId, OLD_PAIR_READ, "Read the scores entered for the pair before this one", { matchId: match.id });
  await refresh();
  return { ok: true };
}

/**
 * GOT IT, on Score entry: the club has read the scores a phone sent for a player it no longer keeps score for (`scoresNotTakenFor`).
 * Staff only. The notice goes from the round; each line stays in Recent changes. `shown`: the lines that were on the screen, so
 * one that came in while they were read is not put away unread.
 */
export async function dismissScoresNotTaken(stageId: string, shown?: string[]): Promise<{ ok: boolean; error?: string }> {
  const eventId = await requireStaffEvent();
  await assertEventStage(eventId, String(stageId));
  const read = await scoresNotTakenRead(eventId, String(stageId), Array.isArray(shown) ? shown.slice(0, LINES_AT_ONCE).map(String) : undefined);
  await refresh();
  return read;
}

/** Whether this knockout plays off for third. Off by default. */
export async function setThirdPlace(stageId: string, on: boolean): Promise<{ ok: boolean; error?: string }> {
  stageId = oneId(stageId) ?? "";
  const eventId = await requireStaffEvent();
  const locked = await refuseIfLocked(eventId, "rounds", "change the play-off for third");
  if (locked) return locked;

  // A knockout in several flights is a pure knockout in each: there is no one pair of beaten
  // semi-finalists to play off, and finishing order does not read a play-off there.
  if (on) {
    const arranged = await prisma.event.findUnique({ where: { id: eventId }, select: { bracketMode: true } });
    if (arranged?.bracketMode === "flights") {
      return { ok: false, error: THIRD_PLACE_IN_FLIGHTS };
    }
  }
  const r = await prisma.stage.updateMany({
    where: { id: stageId, eventId },
    data: { thirdPlace: !!on },
  });
  if (r.count === 0) return { ok: false, error: "That round isn't in this tournament." };

  await refresh();
  return { ok: true };
}

/**
 * DECLARE A ROUND FINISHED, OR RE-OPEN IT.
 *
 * The one thing a round could not say about itself. Everything that needed to
 * know whether a round was OVER had to guess — `roundMoneyIsFinal` from "every
 * hole returned", `chargedHoles` from "not the round on the board" — and a
 * stroke aggregate could not tell "has not played those holes yet" from "did
 * not turn up", so one round at +4 out-ranked two rounds at +6.
 *
 * NOT `assertUnlocked`, deliberately. Every other stage setting here is a
 * structural change and is refused once a tournament is launched; this is the
 * opposite kind of thing — an organizer closes a round in the moments after
 * the last card comes in, on a tournament that is by definition under way.
 * `setBracketWinner` is gated the same way and for the same reason.
 *
 * RE-OPENING IS SUPPORTED because a committee correcting a card after the fact
 * is ordinary. That is why the column is a timestamp rather than a flag: the
 * useful question afterwards is when it was closed, not merely whether.
 *
 * What it changes: on a STROKE board, and on a Stableford the Committee made ONE COMPETITION (B152-c), a player with no card for a
 * closed round holds no position, which is the standard answer for somebody who has not completed the competition. A
 * season's points board is untouched — a missed week already costs a season player the points it was worth. See
 * `noReturnRound` (domain/stroke-agg.ts), asked by `missedAClosedRound` in `services/tournament.ts`.
 */
export async function setRoundClosed(
  stageId: string,
  closed: boolean,
  /**
   * THE QUESTION THIS YES ANSWERS, word for word: what `roundCloseCheck` asks about (a card not returned, not approved or not
   * signed, a round robin's match nobody has finished, a back nine the close will halve, a round nobody has played a hole in, or
   * contests nobody is named as the winner of, whose stakes go back) is asked in ONE sentence, worked again here under the lock. If
   * it is not the one sent back, something changed while she read, and the new one is asked: as Make results final does. A
   * `"use server"` export takes whatever it is sent, and this is only ever compared (`agreedToClose`). A bare `true` is the
   * screens of today.
   */
  agreed: string | boolean = false,
): Promise<{ ok: boolean; error?: string; needsUnsignedConfirm?: boolean; said?: string; /** The earlier round a refusal asks to be finished first, for the link beside it. */ finishFirst?: { id: string; name: string } }> {
  stageId = oneId(stageId) ?? "";
  const gate = await staffEventOrRefusal();
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { eventId } = gate;

  const stage = await prisma.stage.findFirst({
    where: { id: stageId, eventId },
    select: { id: true },
  });
  if (!stage) return { ok: false, error: "That round isn't in this tournament." };
  const which = await roundWordsFor(eventId, stage.id);
  const actor = await actorName();
  // Who has no card is named where Score entry's new room is shown, which lists them; the screens of today ask what they asked.
  const presser = closed ? await getSession() : null;
  const namesNoCard = presser !== null && (await screensShownForAction(presser)).has("scoreEntry");
  const { closingLeavesSomebodyInNoFlight } = await import("@/lib/services/knockout-result");

  /**
   * ONE TRANSACTION, THE EVENT LOCKED FIRST, EVERY CHECK ASKED INSIDE IT (T1, 11 Dec 2026). The mark was one bare write
   * after its checks: a colleague's clear, a re-worked allowance or Complete could commit in between, and the round was
   * closed, and its cut made, on scores that had just gone. Now they queue on one lock, and whoever comes second is
   * judged on what the first left. The cut is made in the same transaction, so a round is never closed without it.
   * Nothing is written on a refusal; the record and the screens are told after it commits.
   */
  // Closing the last round before a knockout publishes its draw, or asks the one the players hold; re-opening one moves nobody (G1).
  const { closingAsksTheDraw, flightsNotFixedYet, leaversOutOfTheFlights, loneFlightsSaid, openingHoldsBackResults } = await import("@/lib/services/knockout-result");
  const done = await refusedIfBusy(
    () =>
      prisma.$transaction(
        async (tx): Promise<{ ok: false; error: string; needsUnsignedConfirm?: boolean; finishFirst?: { id: string; name: string } } | { ok: true; cut: StrokeCutMade | null; notMade: string; asked: string; ofThePrizes: string; waits: string }> => {
          await lockEventFirst(tx, eventId);

          // A completed tournament's rounds are closed and final: neither ticking nor unticking "finished" is open, Reopen is the way out (WA-7).
          const completed = await refuseIfCompleted(eventId, "rounds", "change a round's finished mark", tx);
          if (completed) return { ok: false, error: completed.error };

          // Closing a round that a cut is taken out of IS approving the cut, and a cut
          // is only made on final cards (Ajay, 2026-10-05). Refused before anything is
          // written, so a round is never closed without its cut. See `strokeCutJudged`.
          if (closed) {
            const { refusal, finishFirst, ask } = await strokeCutJudged(eventId, stage.id, tx);
            if (refusal) return { ok: false, error: refusal, ...(finishFirst ? { finishFirst } : {}) };
            /**
             * AND ANY ROUND, OVER CARDS STILL OUTSTANDING (panel 8.1, TD Q4; state
             * machine PR 4). A disputed card or result is REFUSED until the committee
             * rules on it; a card not yet approved (or, where players sign, not yet
             * signed) is ASKED about, naming whose — closing leaves that card as it
             * stands, and it can still be approved or signed afterwards. A public
             * endpoint, so a caller that did not ask is answered with the question, as
             * completing answers a caller that never saw its question.
             */
            const facts = await roundCloseFactsFor(eventId, stage.id, tx, namesNoCard);
            const check = facts ? roundCloseCheck(facts) : null;
            if (check && "refuse" in check) return { ok: false, error: check.refuse };
            // What the cut this makes would do, and nobody has been told (`StrokeCutJudged.ask`), then the round's own question: one sentence.
            const asks = closeAsks(ask, check);
            if (asks && !agreedToClose(agreed, asks)) return { ok: false, needsUnsignedConfirm: true, error: asks };
            // The close that would publish a knockout in flights waits for everybody who made the cut to have a flight (G4).
            const inNoFlight = await closingLeavesSomebodyInNoFlight(tx, eventId, stage.id);
            if (inNoFlight) return { ok: false, error: inNoFlight };
          }

          // Asked before the mark: whether this close is the one that fixes the flights (`leaversOutOfTheFlights`).
          const flightsOpen = closed && (await flightsNotFixedYet(tx, eventId));
          // Deleting a round waits for the same lock, so it may have gone while this waited: said in words, never thrown.
          const marked = await tx.stage.updateMany({
            where: { id: stage.id, eventId },
            data: { closedAt: closed ? new Date() : null },
          });
          if (marked.count === 0) return { ok: false, error: "That round isn't in this tournament." };
          // A prize is awarded once every round is closed: opening one again takes the awards back to "confirm again" (U1).
          if (!closed) await takeBackAwards(tx, eventId, roundReopened(which), actor);
          /**
           * AND CLOSING A ROUND MAKES THE CUT OUT OF IT — Ajay's call, 2026-09-26.
           * If the next round is cut into ("top 16"), the survivors, with ties, get
           * its cards and nobody else does. See `applyStrokeCut`. Only on closing:
           * re-opening a round leaves the field as it is, and closing it again after a
           * correction re-applies the cut to the corrected standings.
           */
          const cut = closed ? await applyStrokeCut(tx, eventId, stage.id) : null;
          // Finished, with a cut after it that could not be made: said, never a plain "done".
          const notMade = closed && !cut ? await strokeCutNotMade(tx, eventId, stage.id) : "";
          // And the draw is asked HERE, after the mark and the cut, on the close's own transaction (n14, 23 Dec 2026): a
          // result or a report landing this instant is counted by the close, or waits for it and is judged on its draw.
          const asked = closed ? await closingAsksTheDraw(tx, eventId) : "";
          const ofThePrizes = flightsOpen ? await leaversOutOfTheFlights(tx, eventId, "published", actor) : "";
          // Opened, with nothing holding the draw yet: no knockout result can be recorded until it is closed again, and she is told now.
          const waits = closed ? "" : await openingHoldsBackResults(tx, eventId, stage.id);
          return { ok: true, cut, notMade, asked, ofThePrizes, waits };
        },
        { maxWait: 5_000, timeout: 15_000 },
      ),
    EVENT_BUSY_REFUSAL,
  );
  if (!done.ok) return done;

  await logAudit(
    eventId,
    "round-closed",
    closed
      ? `Closed ${which}. Anybody without a complete card for it no longer holds a place on a stroke board.`
      : `Re-opened ${which}.`,
    // The line's subject: a round re-opened had been closed, so its draw had been published (`clearTieResult`).
    { matchId: stage.id },
  );
  await recordStrokeCut(eventId, done.cut);
  if (done.notMade) await logAudit(eventId, "cut-waits", done.notMade);
  const { asked } = done;
  if (asked) await logAudit(eventId, "round-closed", drawWordsForTheRecord(asked, "close"), { matchId: stage.id });
  // Who the cut did not send on and is in the next round all the same (H7 F7), then what the draw asked, then a flight left with one player,
  // and the prize lines of one that has gone.
  const said = [done.cut?.stays ?? "", done.notMade, asked, closed ? await loneFlightsSaid(eventId, stage.id) : "", done.ofThePrizes, done.waits].filter(Boolean).join(" ");
  await refresh();
  return said ? { ok: true, said } : { ok: true };
}

/**
 * Create the third-place match from the beaten semi-finalists.
 *
 * Explicit, like the Single Match Stage's own create and for the same reason:
 * the pairing is derived and can still change, and "we are playing this" is a
 * committee's decision rather than a consequence of a semi-final finishing.
 *
 * The pairing comes from `resolveThirdPlace`, which refuses on an unfinished
 * semi-final rather than naming two players who might both still reach the
 * Final — so this only ever has a real pair to write.
 */
export async function createThirdPlaceMatch(stageId: string): Promise<{ ok: boolean; error?: string }> {
  stageId = oneId(stageId) ?? "";
  const eventId = await requireStaffEvent();
  // Not behind the lock: the beaten semi-finalists are only known during the
  // event. Additive, and refuses a second play-off below (2026-09-27).
  // WHETHER there is one stays setup — `setThirdPlace` keeps its lock.

  const stage = await prisma.stage.findFirst({
    where: { id: stageId, eventId },
    select: { id: true, thirdPlace: true, holes: true, position: true },
  });
  if (!stage) return { ok: false, error: "That round isn't in this tournament." };
  if (!stage.thirdPlace) return { ok: false, error: "This knockout isn't playing off for third." };

  const state = await loadEventState(eventId);
  // Switched on before the field was divided into flights: the draw here would be the first flight's alone.
  if (state?.brackets.draws) return { ok: false, error: THIRD_PLACE_IN_FLIGHTS };
  const resolved = resolveThirdPlace(state?.brackets.winners ?? null);
  if (!resolved.pairing) return { ok: false, error: resolved.problem };

  const { a, b } = resolved.pairing;
  if (!a.playerId || !b.playerId) return { ok: false, error: resolved.problem || "No beaten semi-finalists yet." };

  /**
   * One third-place match per knockout.
   *
   * Marked by its round number so it cannot be confused with a bracket match
   * and cannot be created twice — `round: 0` is used by nothing else, and a
   * second play-off for third is not a thing.
   */
  const alreadyMade = { ok: false, error: "The play-off for third has already been made." };
  const existing = await prisma.match.findFirst({
    where: { eventId, stageId, round: 0 },
    select: { id: true },
  });
  if (existing) return alreadyMade;

  // Both ids came from the bracket, which is built from this event's field —
  // the where clause says so anyway rather than trusting a value that arrived
  // through three functions.
  const both = await prisma.player.findMany({
    where: { eventId, id: { in: [a.playerId, b.playerId] } },
    select: { id: true },
  });
  if (both.length !== 2) return { ok: false, error: "Those players aren't both in this tournament." };

  // Named by the round's own label (B149-b); the play-off's own words stand in for the format.
  const carrier = await carrierNamesFor(prisma, eventId, { id: stage.id, position: stage.position, format: THIRD_PLACE_LABEL });
  const groupId = await matchCarrierGroup(eventId, stage.id, carrier.name, carrier.legacy);
  const emptyHoles = JSON.stringify(new Array(holesPlayed(stage.holes)).fill(null));

  // Asked again behind the event's lock, where a semi-final is changed and `syncThirdPlace` moves the play-off made from it:
  // made from semi-finals read before that, it would be between players who are not third and fourth.
  const [aId, bId] = [a.playerId, b.playerId];
  const pair = [aId, bId].join("|");
  const made = await refusedIfBusy(
    () =>
      prisma.$transaction(
        async (tx): Promise<{ ok: boolean; error?: string }> => {
          await lockEventFirst(tx, eventId);
          const now = await loadEventStateUncached(eventId, undefined, tx);
          const still = now && !now.brackets.draws ? resolveThirdPlace(now.brackets.winners).pairing : null;
          if (!still || [still.a.playerId, still.b.playerId].join("|") !== pair) {
            return { ok: false, error: "A semi-final has just been changed. Look at the draw again, then make the play-off." };
          }
          const another = await tx.match.findFirst({ where: { eventId, stageId, round: 0 }, select: { id: true } });
          if (another) return alreadyMade;
          await tx.match.create({
            data: { eventId, stageId, groupId, round: 0, playerAId: aId, playerBId: bId, holes: emptyHoles },
          });
          return { ok: true };
        },
        { maxWait: 5_000, timeout: 15_000 },
      ),
    EVENT_BUSY_REFUSAL,
  );
  if (!made.ok) return made;
  await logAudit(eventId, "third-place", `Created the play-off for third: ${a.name} v ${b.name}`);
  await refresh();
  return { ok: true };
}

/**
 * THIS TOURNAMENT'S OWN DATE AND MONEY CONVENTIONS, overriding the club's.
 *
 * Empty for either means follow the club, which is what almost every
 * tournament wants and what every existing row holds. They are two separate
 * values rather than one "run this in American" switch, because they are two
 * questions: a club in Osaka pricing an invitational in dollars still writes
 * its dates the Japanese way.
 *
 * ANY ISO CURRENCY, checked against `Intl`'s real list of about three hundred
 * rather than a shape test — `Intl` formats any three letters happily, so
 * "ABC" would otherwise land in the column looking deliberate.
 *
 * NOTHING IS CONVERTED, EVER. A tournament's currency is what its players pay
 * in and settle in; the app applies no exchange rate and holds no rate to
 * apply — the same line CLAUDE.md draws when it says this app calculates and
 * records money and never moves it.
 *
 * What follows from that, and is the one sharp edge here: amounts are stored
 * in MINOR UNITS, so changing the currency after money has been entered
 * re-labels those amounts rather than converting them. 123400 stored is
 * $1,234.00 and is also ¥123,400, and switching between the two is a
 * hundredfold change in what the number means with no arithmetic involved.
 * The control says so in as many words, and says to set it before taking any
 * money.
 *
 * Deliberately NOT guarded against here. Refusing the change once a pot exists
 * would need this action to know about every surface that records an amount —
 * pots, prizes, expenses, buy-ins — which is a second definition of "has money"
 * to keep in step with the real one, and the wrong shape for a setting an
 * organizer may legitimately be correcting.
 *
 * NOT GATED BY `assertUnlocked`, unlike the rest of this screen's settings,
 * and that is a decision rather than an oversight. The lock exists because
 * changing the field, the rounds or the format after a tournament has started
 * changes what is being played and what the standings mean. This changes
 * neither: it decides whether a date is written 14 May or May 14. The moment
 * an organizer most needs it is precisely after the field has arrived and
 * somebody has misread a date — which is exactly when the lock would be on.
 */
export async function setEventFormatting(
  localeOverride: string,
  currencyOverride: string,
): Promise<{ ok: boolean; error?: string }> {
  const eventId = await requireAdminEvent();

  const tag = (localeOverride ?? "").trim();
  if (tag && !isSupportedLocale(tag)) {
    return { ok: false, error: "Pick a region from the list, or leave it following the club." };
  }

  const code = (currencyOverride ?? "").trim().toUpperCase();
  if (code && !isCurrencyCode(code)) {
    return { ok: false, error: "Pick a currency from the list, or leave it following the club." };
  }
  const refused = await eventCurrencyRefusal(eventId, code);
  if (refused) return { ok: false, error: refused };

  await prisma.event.update({
    where: { id: eventId },
    data: { localeOverride: tag, currencyOverride: code },
  });
  // The layout resolves this once for the whole tree — see formattingForEvent.
  revalidatePath("/", "layout");
  return { ok: true };
}
