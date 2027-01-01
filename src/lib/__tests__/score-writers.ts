/**
 * EVERYTHING THAT WRITES A SCORE, IN ONE LIST (QA, 26 Dec 2026). The table of late saves is made from it
 * (`every-late-save-in-every-order.audit.test.ts`): each KIND below meets every other there, in every order. And
 * `every-score-writer-is-in-the-list.test.ts` sweeps `src`: a function that writes one of the four score tables and is
 * not here is red, and so is an entry whose function is gone or writes none of them any more.
 *
 * A NEW WRITER is given the kind it is played as (`as`), or the FACT that keeps it off the table (`not`). "It is hard to play" is no fact: a
 * writer of a score that the table does not play yet says so (`later`), and what is said there is the table's own list of what it lacks.
 */
export const KINDS = ["scorer", "partner", "desk", "clear", "retry", "signing", "file", "redraw", "reload"] as const;
export type Kind = (typeof KINDS)[number];

/** What each kind is, in the words a row is named with. */
export const KIND_WORDS: Record<Kind, string> = {
  scorer: "the scorer's phone",
  partner: "the partner's phone",
  desk: "the desk",
  clear: "Clear scores",
  retry: "the scorer's save, sent again",
  signing: "the signing",
  file: "a file",
  redraw: "the club's own clearing and redraw",
  reload: "the scorer's phone, its page opened again",
};

/** The doors the table presses for each kind, by the name of the action. The guard finds each of them called there. */
export const DOORS: Record<Kind, readonly string[]> = {
  scorer: ["savePlayCard", "savePlayMatchHoles"],
  partner: ["savePlayCard", "savePlayMatchHoles", "keepGroup"],
  desk: ["saveScorecard", "saveMatchHoles"],
  clear: ["clearRoundScores"],
  retry: ["savePlayCard", "savePlayMatchHoles"],
  signing: ["certifyPlayCard", "confirmMatch"],
  file: ["importScores"],
  redraw: ["clearRoundScores", "clearMatch", "regenGroups"],
  reload: ["savePlayCard", "savePlayMatchHoles"],
};

/** `as`: it is a row, played as these. `not`: the fact that keeps it off the table. `later`: it writes a score, and is not played yet. */
export type Writer = { as: readonly Kind[] } | { not: string } | { later: string };

const PHONES = ["scorer", "partner", "retry", "reload"] as const;
const NO_SCORE_YET = "makes or takes away matches nobody has scored; it is refused where one has begun";
const VENUE = "says where a match was played, and no score";
const WORKED_AGAIN = "a match worked again from the card it already holds, by the course it was played on; no person gives a score";
const OTHER_CARD = "a score on another kind of card (a match kept on stroke cards, or a side's own card)";
const OTHER_RESULT = "a result or a concession over the whole match, and not a score of a hole";

export const WRITERS: Record<string, Writer> = {
  // A player's own stroke card.
  "src/lib/services/scorecard-write.ts#swapCard": { as: [...PHONES, "desk"] },
  "src/lib/services/scorecard-write.ts#certifyCard": { as: ["signing"] },
  "src/lib/services/scorecard-write.ts#flagCard": { not: "a flag: a question to the committee, over figures it does not change" },
  "src/app/actions/tournament.ts#clearRoundScores": { as: ["clear", "redraw"] },
  "src/app/actions/tournament.ts#importScores": { as: ["file"] },
  "src/app/actions/tournament.ts#approveScorecard": { not: "the committee's acceptance of the card it was shown; it changes no figure" },
  "src/app/actions/tournament.ts#approveRound": { not: "the same acceptance, for a round of cards" },
  "src/app/actions/tournament.ts#reopenScorecard": { not: "takes an acceptance off, and changes no figure" },

  // A match kept by who won each hole.
  "src/app/actions/play.ts#savePlayMatchHoles": { as: PHONES },
  "src/lib/services/tapped-holes-write.ts#writeTappedHoles": { as: PHONES },
  "src/app/actions/tournament.ts#saveMatchHoles": { as: ["desk"] },
  "src/app/actions/tournament.ts#confirmMatch": { as: ["signing"] },
  "src/app/actions/tournament.ts#clearMatch": { as: ["redraw"] },
  "src/lib/services/match-started-from.ts#takeCardsOff": { as: ["redraw"] },
  "src/lib/services/regroup.ts#regenerateGroupsAndSchedule": { as: ["redraw"] },
  "src/lib/services/save-order.ts#keepThePress": { not: "keeps which press it was, for a save that says what the match holds already; the holes stay" },
  "src/app/actions/tournament.ts#confirmMatches": { not: "the same press as confirmMatch, for a list of matches, each named as it was shown" },
  "src/app/actions/play.ts#confirmPlayMatch": { not: "the same signature from a player's phone; the table signs a match at the desk" },
  "src/app/actions/play.ts#disputePlayMatch": { not: "a dispute: a question over holes it does not change" },
  "src/app/actions/tournament.ts#disputeMatch": { not: "a dispute: a question over holes it does not change" },
  "src/app/actions/tournament.ts#reopenMatch": { not: "takes a confirmation off, and changes no hole" },

  // A result over the whole match.
  "src/app/actions/play.ts#savePlayMatchResult": { later: OTHER_RESULT },
  "src/app/actions/tournament.ts#applyMatchResult": { later: OTHER_RESULT },
  "src/app/actions/tournament.ts#forfeitMatch": { later: OTHER_RESULT },
  "src/app/actions/league.ts#markAbsentPair": { later: OTHER_RESULT },
  "src/app/actions/league.ts#setLeagueSettings": { later: OTHER_RESULT },

  // Cards of the other kinds.
  "src/lib/services/match-side-card.ts#putSideCard": { later: OTHER_CARD },
  "src/lib/services/match-from-cards.ts#storeFromCards": { later: OTHER_CARD },
  "src/lib/services/match-started-from.ts#ruleOnTheCard": { later: OTHER_CARD },
  "src/lib/services/match-started-from.ts#enteredAgain": { not: "forgets an entry kept under a match's scores; the holes stay" },
  "src/lib/services/team-card-write.ts#writeTeamCard": { later: OTHER_CARD },
  "src/app/actions/tournament.ts#importTeamScores": { later: OTHER_CARD },
  "src/lib/services/league-side-card.ts#leagueCardRefusal": { not: "takes away a league pair's older card with nothing on it, beside the one its match keeps; no score" },

  // The club's own corrections of where it was played.
  "src/lib/services/match-from-cards.ts#moveMatchTo": { not: WORKED_AGAIN },
  "src/lib/services/match-from-cards.ts#workAgainOnTheNewCard": { not: WORKED_AGAIN },
  "src/lib/services/round-course-put-right.ts#chooseTheCourseItWasPlayedOn": { not: WORKED_AGAIN },
  "src/app/actions/courses.ts#setEventCourses": { not: VENUE },
  "src/lib/services/round-venue.ts#whatWasPlayedKeeps": { not: VENUE },
  "src/lib/services/round-venue.ts#putTheSetOnItsRounds": { not: VENUE },
  "src/lib/services/round-venue.ts#nameWhereAResultWasPlayed": { not: VENUE },
  "src/lib/services/round-venue.ts#writeRoundVenue": { not: VENUE },
  "src/lib/services/card-kept.ts#keepACasualRoundsCard": { not: VENUE },
  "src/lib/services/round-handicap.ts#handicapsFollowAgain": { not: "says a match is priced as any other again; no score" },

  // The draw.
  "src/lib/services/round-cards.ts#redrawMatchSides": { not: NO_SCORE_YET },
  "src/lib/services/regroup.ts#repairPlayerPairings": { not: NO_SCORE_YET },
  "src/lib/services/draw-sides.ts#drawSideMatches": { not: NO_SCORE_YET },
  "src/lib/services/knockout-result.ts#followTheSemiFinals": { not: NO_SCORE_YET },
  "src/lib/services/league-seat.ts#seatLatePair": { not: NO_SCORE_YET },
  "src/lib/services/cup-lineup.ts#cupFormatOn": { not: NO_SCORE_YET },
  "src/lib/services/cup-lineup.ts#roundHolesOn": { not: NO_SCORE_YET },
  "src/app/actions/league.ts#drawLeagueWeek": { not: NO_SCORE_YET },
  "src/app/actions/league.ts#withdrawPair": { not: NO_SCORE_YET },
  "src/app/actions/cup.ts#addCupMatch": { not: NO_SCORE_YET },
  "src/app/actions/cup.ts#removeCupMatch": { not: NO_SCORE_YET },
  "src/app/actions/match-setup.ts#createMatch": { not: NO_SCORE_YET },
  "src/app/actions/tournament.ts#createSingleMatch": { not: NO_SCORE_YET },
  "src/app/actions/tournament.ts#createThirdPlaceMatch": { not: NO_SCORE_YET },
  "src/lib/services/regroup.ts#generateCutRound": { later: "gives the round after a cut its blank cards and its matches" },
  "src/lib/services/stroke-cut.ts#applyStrokeCut": { later: "gives out and takes back the cards of the round after a cut" },

  // Whole tournaments.
  "src/lib/services/purge.ts#deleteRoundRows": { not: "takes a round away with everything in it; a save that comes after finds no round" },
  "src/lib/services/demo-club.ts#buildFinished": { not: "fills the invented demo club; no phone holds one of its cards" },
  "src/lib/services/demo-club.ts#advanceDemoReplay": { not: "begins the invented demo club's round again; no phone holds one of its cards" },
};
