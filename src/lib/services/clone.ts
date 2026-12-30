/**
 * What carries across when a tournament is copied.
 *
 * This is an allowlist, not a denylist, and deliberately so: if someone adds a
 * field to Event next month and forgets this file, an allowlist quietly drops
 * it — a denylist would quietly copy it. Dropping a new setting is a papercut.
 * Copying a new credential is a breach. The accompanying test fails on any
 * unclassified field, so "forgets this file" should not survive review either.
 */

/** Configuration worth carrying from one year's tournament to the next. */
export const CLONED_EVENT_FIELDS = [
  "organizationId",
  // Carried: a copy of last year's charity day is another charity day, and of
  // the club championship another championship. It is the word members read,
  // and re-answering it on every copy would be asking a question the copy has
  // already answered by existing.
  "playKind",
  // Carried (B152-c): the Committee's answer to "one competition or a season". A copy of a season is a season, and a
  // copy that dropped it would be unasked again, which keeps today's table but loses what the club decided.
  "standingsOver",
  // Carried (R4b-2): the club's answer to "who keeps the card" is what the copy's new rounds start with. The copied
  // rounds carry their own (`CLONED_STAGE_FIELDS`), so a round the source set apart stays set apart.
  "scoreKeeping",
  "format",
  "course",
  // Carried with the name beside it. A tournament cloned from last year is
  // played at the same course until somebody says otherwise, and the club
  // still owns that course — the id stays valid.
  "courseId",
  "city",
  "address",
  "customPars",
  "customYards",
  "customStrokeIndex",
  "capacity",
  "playerCountMode",
  "manualPlayerCount",
  "formationRule",
  "flightMode",
  "flightValue",
  "qualifyPerGroup",
  "qualifyMode",
  "qualifyOverall",
  // A club that runs a plate every year wants the plate again.
  "bracketMode",
  // Next year's cup is played to the same total. The HOLDER is not carried:
  // it is a flight id of THIS tournament, which the copy does not have.
  "cupPointsToWin",
  // A copy of last year's knockout is a knockout. Dropping this would silently
  // reopen every control the shape exists to hide.
  "shape",
  // Last year's member-guest was played in pairs and this year's is too. It
  // describes how the club runs the event, not anything that happened at one
  // — and since it only picks a default and reveals a screen, inheriting it
  // costs nothing even where the organizer changes their mind.
  "sideStyle",
  "winPts",
  "tiePts",
  "lossPts",
  "holeRatioPts",
  "bonusPts",
  // The appearance point is part of how a league rewards turning up, and a
  // league copied for next season rewards it the same way.
  "playPts",
  // A cap is part of how the club decided its flights should feel, and it
  // belongs with the rest of the scoring rules: last year's member-guest
  // copied forward should still be capped.
  "maxPerMatch",
  "tiebreakers",
  "matchTiebreakers",
  "leaderboardVisibility",
  // Who may read the report and who sees its amounts are the club's policy,
  // like who may see the board — they travel with a copy.
  "reportVisibility",
  "reportAmounts",
  "scoreEntryBy",
  "scoreEntryWindow",
  "voiceEntry",
  "playerAccess",
  /**
   * How this tournament writes its dates and prices its money, where it
   * differs from the club's own.
   *
   * CARRIED, because the reason a tournament has its own is almost always a
   * standing one: a club runs an invitational to American conventions for an
   * American field, and it runs it again next year for the same field. An
   * empty value — which is what nearly every tournament holds — copies as
   * empty and goes on following the club, so carrying these changes nothing
   * for anybody who has not deliberately set one.
   *
   * The opposite choice would be worse in a quiet way: the copy would silently
   * revert to the club's conventions, and the organizer would find out when
   * the field did.
   */
  "localeOverride",
  "currencyOverride",
  // Carried, unlike registrationOpen/registrationApproval above. Those are
  // about the state a copy starts in; this is a standing decision about what
  // the club asks its members for. A society that runs a shotgun every year
  // and needs a number to ring wants that on next year's form too, and having
  // to remember it after the entries are in is when it is too late.
  "requirePhone",
  // How this tournament handles money. Carried, because next year's running of
  // the same outing runs its money the same way — and an empty value here
  // means "follow the club", which is exactly what a copy should inherit too.
  "moneyMode",
  // And who may write a shared cost down, which travels with it for the same
  // reason. It is a fact about the SHAPE of the trip — a treasurer keeps the
  // book on a society day, nine people keep it between them on an away
  // weekend — and next year's running of the same outing is the same shape.
  // Empty means "anyone playing", which a copy should inherit as readily.
  "expenseEntry",
  "scoreApproval",
  // Travels with scoreApproval — a club that wants every player in the match
  // to sign off wants that next year too.
  "attestBy",
  // A weekly league copied for next season is still a weekly league.
  "attendanceMode",
  /**
   * And it is still the SAME league, scored the same way.
   *
   * How a league turns four-ball results into points, what the match is worth
   * on top of the holes, and how many pairs a club nominates are the rules of
   * the competition rather than facts about the season just played — the same
   * reasoning as `attendanceMode` directly above. A club that scores on holes
   * and match with six pairs a side and a top-four play-off does that again
   * next year, and having to set it back every season is how a league's table
   * quietly changes meaning between one year and the next.
   *
   * While play-offs are held for later (`domain/held-for-later.ts`), `cloneEvent`
   * gives the copy no play-offs whatever this list carries.
   */
  "leaguePoints",
  "leagueMatchBonus",
  "leaguePairs",
  "leaguePlayoffClubs",
  // What happens to a pair that does not turn up. Any week it names is the old season's, whose id no new week has.
  "leagueAbsentPair",
  /**
   * Travels with the course, which IS copied.
   *
   * The opposite of teePolicy, and for a reason: that says who DECIDES, and a
   * new committee decides again. This says WHICH SET, and it belongs to the
   * course the copy inherits. Left behind, the copy falls back to whichever
   * tee sorts first by position — silently, which is the exact wrongness this
   * column was added to end.
   */
  "defaultTeeId",
  // And whether anybody chose it. Left behind, a set the app only kept would be a choice on the copy, and publishing would not ask.
  "defaultTeeKept",
  // A society that plays a different course every week does so next season
  // too. The venue itself is not copied — see the exclusion below — but the
  // decision not to have one is part of what the tournament is.
  "courseMode",
  // A club's standing rule for its prize list — "one prize per player" is in
  // its terms of competition, year after year. The prize LINES are not copied
  // (see `prizes` below), so the copy carries the rule and no awards.
  "onePrizePerPlayer",
  /**
   * WHO DECIDES THE TEES, carried since the secretary's home (the panel's
   * "copy last event", approved by Ajay, 2026-10-24: "keep its format, rounds,
   * allowances, tees policy …").
   *
   * It was left behind as "a condition of THIS competition" for a new committee
   * to set again. The panel ruled the other way, and for the reason the rest of
   * this list is carried: the club runs next year's medal the way it ran this
   * one, and a copy that quietly reverted to the default policy put a flight's
   * players on the tournament's tees with nothing on the screen to say so. It
   * names who decides, never a player's set — the field is not copied, so no
   * player's own tees can come with it (`the-organizer-decides-the-tees.test.ts`).
   */
  "teePolicy",
  /**
   * HOW ENTRIES ARE TAKEN — auto-confirmed to capacity, or each one approved —
   * carried with the other entry settings beside it (`capacity`, `requirePhone`),
   * since the same ruling. It is a standing decision about the club's form.
   * What is NOT carried is the link: `registrationOpen` and `registrationToken`
   * below, so a copy never opens itself to the public and never answers last
   * year's address.
   */
  "registrationApproval",
] as const;

/**
 * Fields the copy must set for itself, each for a stated reason. Anything here
 * is a conscious exclusion; anything in neither list is an oversight.
 */
export const NOT_CLONED_EVENT_FIELDS: Record<string, string> = {
  id: "the copy is a different tournament",
  courseRef:
    "the relation object for courseId, which IS carried — a relation is navigated, never written, so copying it is not a thing that can be done",
  defaultTee:
    "the relation object for defaultTeeId, which IS carried — same rule as courseRef above. It was listed as clonable on the reasoning that the id and the relation should travel together, which reads sensibly and is a category error: there is nothing to travel. Nothing caught it while the copy was a hand-written field list that wrote neither; deriving the write from this policy made the compiler reject it immediately.",
  createdAt: "set on insert",
  updatedAt: "set on insert",
  accessGated:
    "whether launching gates player access. A copy is a NEW tournament and takes the column default, which gates it. Carrying it would let a club mint ungated tournaments for ever by cloning one that predates the gate — the backfill exempted the tournaments that already existed, not their descendants",
  name: "supplied by the organizer",
  dates:
    "always wrong on a copy — last year's dates are not this year's. Since 2026-10-24 the copy asks for its first day and this sentence is worded from the day picked (`copiedCalendar`), never from the original's",
  startOn: "the calendar date `dates` is derived from, and wrong on a copy for the same reason. A tournament cloned from last year's Club Championship is next year's, and inheriting 14 June 2026 would file it in the season that has finished. The copy takes the day the secretary picks instead, refused if it has already gone at the club",
  endOn: "travels with startOn",
  datesTentative:
    "travels with `dates`, which is not carried. \"Tentative\" describes dates that exist — inheriting last year's flag would have the new tournament asserting something about a date it does not have. A copy given a day starts with that day fixed; one given none has nothing to call tentative",
  inviteMessage:
    "the same reason as dates, in prose. It was carried, alone among these fields with no reason written beside it — and the demo club's own message reads \"You're invited to the Demo Cup — May 14–16, 2026 at Ridgeline National, Aspen Falls\", which names the tournament, the dates AND the venue, none of which a copy inherits. So the one field that carried them was the one nobody had thought about, and it is the field that gets SENT to the whole membership. A stale sentence sitting in a textarea is harmless; a stale sentence one WhatsApp button away from four hundred members is not. The screen suggests one built from this tournament's own details instead, as a placeholder — which cannot go stale because it is never stored",
  regDeadline:
    "same reason as dates. Set instead the same number of days before the copy's first day as the original's was before its own (`copiedCalendar`) — and left empty where that day has already gone at the club, because a passed deadline closes a tournament nobody has opened",
  regOpens:
    "same reason as dates — and worse carried than left out: last year's opening day has passed, so a copied one would read as open-from-the-start while the organizer believed they had scheduled it. Moved by the same distance as the deadline, and empty where that is today or earlier",
  registrationOverride:
    "a decision about last year's deadline — a copy has a new deadline and starts following it",
  status: "a copy starts as a draft, however far along the original got",
  legacyStatus:
    "the old word migration A045 kept on a row it moved (state machine PR 8) is a fact of that row's history; a copy is a new tournament, opened to members by its own sign-up link",
  configUnlocked: "an unlock is granted to one tournament, not inherited",
  // The committee correction (state machine PR 5b): opened on one tournament, for one reason, until one day's end.
  correctionScope: "a committee correction is made on one tournament, for a stated reason — a copy has nothing to correct",
  correctionReason: "the reason belongs to the correction it was given for",
  correctionBy: "who made the correction is a fact about the original's record",
  correctionUntil: "it lapses at the end of the day it was opened on, which is not the copy's day",
  launchedAt: "the copy has not been launched",
  flightsConfirmed:
    "a copy has no flights yet — inheriting the sign-off would mark an empty draw as finished, and lock it",
  retainUntil:
    "a hold is granted to one tournament for a reason; a copy inherits neither the reason nor the reprieve",
  archivedAt:
    "a copy is a NEW tournament: made after a lapse it is an ordinary Par one, never part of the archive it was copied from (domain/club-archive.ts)",
  closesAt:
    "a Par tournament's own closing day, stamped when ITS golf began; a copy has played nothing, and inheriting the date would have the sweep delete a tournament that never started",
  seriesId:
    "copying last season's Spring Medal to run this season's would silently enter the new tournament into the old order of merit — a corrupted league table nobody would trace back to a copy. So it is ASKED, where the copy is made (domain/season-entry.ts): the copy counts for the season somebody chose, or for none",
  completedAt:
    "the copy has not finished — and inheriting it would start the retention clock in the past, making a brand-new tournament immediately eligible for deletion",
  shareToken:
    "unique, so copying collides — and it would hand the copy the original's public link",
  registrationToken:
    "the public sign-up link. Unique (partial index), so copying collides, and it would point last year's shared URL at this year's field — the copy mints its own when its organizer opens registration",
  registrationOpen:
    "a copy starts with sign-ups closed, whatever the original ended at — opening a brand-new draft to the public the moment it's created is never what a copy wants",
  guestEntryOpen:
    "J39/J40 PR 3: guests entering themselves is switched on for one tournament by its organizer, who approves each one; a copy starts with it off, like the sign-up link it rides on",
  registrationCode:
    "J39/J40 PR 3: the typed form of the sign-up link. Unique (partial index), so copying collides, and it would let last year's poster open this year's form — it rotates and ends with registrationToken, which is not carried either",
  expiresAt:
    "the self-destruct clock on a casual round, and the one field here where copying it would DELETE something. A copy is made from the Tournaments list, which is a tournament act — so inheriting an expiry would hand a brand-new tournament a deletion date it never asked for, and the sweep would remove it overnight with its field and its cards in it. Written by createMatch and nothing else; a copy is not a casual round however casual the thing it was copied from",
  cupHolderGroupId:
    "a flight id of the original tournament, and a copy has no flights yet — carrying it would name a holder that does not exist. The organizer names this year's holder once the teams are drawn",
  reportRecap:
    "the story of the original's final report — what happened on that day, to those players. A copy has not been played, and a report written before a ball is struck would carry last year's story under this year's score",
  playSuspendedAt:
    "a storm on the day of the original. A copy has not been played at all, and inheriting a suspension would open the new tournament with every player told to stop",
  playSuspendedNote: "travels with playSuspendedAt",
  bracketDraw:
    "last year's draw, made from last year's qualifiers — it holds player ids that belong to the original's field and do not exist in the copy, so carrying it would seed the new knockout with a bracket full of players who are not in the tournament. bracketMode IS carried, because the SHAPE of the knockout is how the club runs it; who was in it is not",
  firstPlacePlayoffs:
    "who won the play-off for first place last year, by player id: a result of the original's, and a copy has no results",
  fromCourseId:
    "the course the original's own card was KEPT from (P-COPY-CARD). A kept card never travels: the copy is written from this by `copiedCourse` (domain/copied-course.ts), pointed at that course as the club has it today, or with no course when it is gone and this memory carried so the copy can ask for one",
  bracketDrawWas:
    "the original's draw as it was before it last changed (A074): last year's player ids, and a record of what happened to that draw. A copy has no draw yet, so it has not changed either: carried, it would say the copy's draw had changed before one was made, and Approve would read a report against a draw the copy never had",
};

/**
 * Event's relations. None are copied wholesale.
 *
 * `stages` and `courses` are recreated field by field in cloneEvent — rounds
 * without their Round Codes, venues as plain links. Everything else here is a
 * record of what actually happened at a tournament: players, matches, cards,
 * prizes, announcements, audit trail. A copy has none of that yet.
 *
 * Teams are on that list for a reason worth stating: a team is made of
 * players, and a copy carries no players. Copying the sides would leave every
 * one of them pointing at entries in last year's tournament.
 */
export const CLONE_IGNORED_RELATIONS = [
  "organization",
  "series",
  "accounts",
  // Weekly in/out answers are the record of who played which week — a copy
  // for next season starts with nobody asked.
  "attendance",
  // Who kept each group's card last time: people, on a day that is over.
  "scoringKeepers",
  /**
   * A skins pot is cash: real people who really paid, and a carry someone is
   * owed. Copying last season's pots forward WHOLE would enter players who have
   * handed over nothing and assert debts nobody agreed to.
   *
   * So, since 2026-10-24 (the panel: "keep … contests and side games"), the
   * field's pot is RECREATED from `CLONED_SKINS_POT_FIELDS` — the stake, net or
   * gross, which nine — with nobody in it and, deliberately, no carry: a carry
   * is worked out from cards, and the copy has none. A fourball's own pot is
   * not: it is addressed by a group of a tee sheet the copy does not have.
   * Same for `contests` and `sideGames` below.
   */
  "skinsPots",
  /**
   * WHO WENT THROUGH ON A PLAY-OFF HOLE, and the committee decisions that
   * overturned a result. Both belong to the season that was played: a copy
   * has no play-off meetings yet, so carrying them forward would seed next
   * year’s bracket with last year’s adjudications.
   */
  "playoffHoles",
  "players",
  "groups",
  "stages",
  "matches",
  "bracketWinners",
  // A player's report of a tie in a draw that a copy does not have.
  "bracketReports",
  "commentary",
  "scorecards",
  // What last year's rounds were played off, and the committee's decisions
  // about them. Both are facts about rounds that have been played, on entries
  // this copy does not carry — and a handicap is the one number that must be
  // read fresh, since the whole point of the feature is that a round takes the
  // handicap in force when it is played. A copy has played nothing yet.
  "roundHandicaps",
  "matchScorecards",
  "teams",
  "teamScorecards",
  // When each side began a round (A062): a fact about rounds played, by sides a copy does not carry.
  "sidesInRounds",
  "prizes",
  "announcements",
  "auditLogs",
  "courses",
  // Money that real people really spent, and handovers that really happened.
  // Copying last year's outing forward would open the new one with a dinner
  // bill nobody has eaten and a debt nobody agreed to — the same reasoning as
  // skinsPots, and worse here because an expense ledger is settled between
  // friends rather than out of a pot.
  "expenses",
  "settlements",
  /**
   * What was sent to a handicapping association, for rounds this copy has not
   * played.
   *
   * The most consequential entry on this list. A HandicapPost is the record
   * that one golfer's round HAS been written to their official index, and it
   * is what stops a second attempt — so copying it forward would tell the new
   * tournament its rounds were already posted, and those rounds would then
   * never reach the association at all. A whole competition would quietly go
   * unrecorded, and nobody would find out until a member queried their index
   * in October.
   */
  "handicapPosts",
  // The kitty's own lines, for the same reason: last year's entry fees were
  // collected from last year's entrants and last year's trophy is bought.
  // The MODE carries forward (see the allowlist above) so the new tournament
  // runs its money the same way; the money itself does not.
  "fundLines",
  // Side games are cash on the table, exactly like a skins pot: copying last
  // year's closest-to-the-pin forward WITH its entrants would enter players
  // who staked nothing and award a pot that was already paid out. Recreated
  // from `CLONED_CONTEST_FIELDS` instead — the game, its hole, its stake, its
  // sponsor — with no entrant and no winner.
  "contests",
  // Same again for a birdie pot or a low-net game: the game and its stake from
  // `CLONED_SIDE_GAME_FIELDS`, and nobody in it until somebody enters this
  // year's. A fourball's own game stays behind with the tee sheet it named.
  "sideGames",
  // Conversations belong to the tournament they were had in. Copying them
  // forward would carry last year's messages into this year's event and show
  // them to a field that has changed — including, in a direct thread, to
  // people who were never in it. A new tournament starts quiet.
  "threads",
  // A cup's points outside the matches were won by last year's teams — the
  // teams themselves are not carried — so a copy starts without them, and the
  // organizer adds this year's team net total point on the Team cup screen.
  "cupPoints",
  // A guest's player link (J39/J40) opens one entry in one event. The entries are not
  // carried, so neither is any link: a guest in this year's event is given a new one.
  "playerPasses",
];

/**
 * What carries across on each ROUND of a copied tournament.
 *
 * The Event policy above existed and the copy honoured 30 of its 43 entries.
 * The Stage loop had no policy at all, so nothing could notice that it copied
 * `cutEnabled`, `cutMode`, `cutCount` and `cutPercent` but not `cutScope` — a
 * per-flight cut became an overall one and a different set of players
 * advanced — and dropped `handicapAllowance`, `allowanceWeights` and
 * `countBest`, so a committee's 60/40 greensomes split or its best-2-of-4
 * count reverted to the format default on every copied round.
 *
 * Same allowlist reasoning as the Event: forgetting to classify a new column
 * drops it, which is a papercut, where a denylist would copy it, which for a
 * credential is a breach.
 */
export const CLONED_STAGE_FIELDS = [
  "position",
  "type",
  "description",
  "format",
  "holes",
  "scoringBasis",
  // How the round is RECORDED travels with its shape, the same as how it is
  // scored. A club that asks for cards from its match-play day is running that
  // tournament again next year for the same reason.
  "scoreInput",
  // And how players keep the round's matches — a cup run again next year is
  // kept the way the club chose for it.
  "matchKeptBy",
  // Who enters the round's scores and whether the other side checks them
  // (2026-11-04): the club's way of running that round, kept as it chose it
  // rather than reset to `scoringDefaults`.
  "scoreKeeping",
  "endCheck",
  /**
   * Carried, but TRANSLATED — the one field on this list that cannot be copied
   * as it stands. See `cloneSingleMatchRule`.
   *
   * A "1 v 2" rule is about positions and copies straight across. The other two
   * kinds are made of ids belonging to the tournament they were written in: a
   * `stage-winners` rule names Stage ids, and copying those verbatim gave the
   * new tournament a final waiting on two rounds in the OLD one — "Waiting on
   * the earlier rounds", forever, however completely this year's were played.
   * A `named` rule names Player ids from a field that is never copied, so it
   * reported a withdrawal that had not happened.
   *
   * The stage-winners ids are remapped onto the copy's own rounds and the
   * named rule is dropped, which leaves the round asking to be set rather than
   * blaming something.
   */
  "singleMatchRule",
  "thirdPlace",
  "carryForwardEnabled",
  "carryForwardPct",
  "cutEnabled",
  // The one the copy silently changed: a cut "per flight" became "overall",
  // which advances a different set of players entirely.
  "cutScope",
  "cutMode",
  "cutCount",
  "cutPercent",
  // How a tie for the last place is settled is part of the cut's terms, which
  // the club publishes and keeps from year to year.
  "cutTies",
  "courseId",
  // Carried for the same reason as `courseId` beside it: a round cloned from
  // last year is played at the same course off the same set until somebody
  // says otherwise, and the club still owns both — the id stays valid. A copy
  // that dropped it would be scored off whatever `teeForPlay` falls back to,
  // which is a different slope and a different course rating on a round the
  // organizer believes they copied exactly.
  "teeId",
  "nine",
  // The committee's own arithmetic. A round copied without these is scored on
  // the format's defaults instead of what the club actually plays.
  "handicapAllowance",
  "allowanceWeights",
  "countBest",
  // The club's pace policy — the time it allows for a round — is the same next
  // year unless somebody changes it.
  "paceMinutes",
] as const;

/** Round fields the copy must set for itself, each for a stated reason. */
export const NOT_CLONED_STAGE_FIELDS: Record<string, string> = {
  id: "the copy is a different round",
  eventId: "points at the new tournament",
  event: "the relation object for eventId",
  course: "the relation object for courseId, which IS carried",
  teeRef: "the relation object for teeId, which IS carried — a relation is navigated, never written",
  playedOn:
    "last year's date is never this year's. Set instead from the copy's first day, the same number of days after it as the original round was after the original's (`copiedCalendar`), and empty when the copy is given no day",
  closedAt:
    "when the organizer declared last year's round finished. A copy has not been played, let alone closed — and carrying it would start the new tournament with a round the board treats as settled, unranking every player in it for a card nobody has had the chance to return",
  drawOwedAt:
    "a score in last year's round changed after it was closed, and its knockout draw is owed a question. A copy has no scores and no draw",
  cutMadeAt:
    "when last year's cut was made into this round. A copy's cut has not been made — carrying it would read the copy's first cut as a re-made one, and keep the card of a player it leaves out",
  cleared:
    "the numbers last year's cleared cards left behind (A082). A copy has no cards and no pages open on it, so nothing was cleared there",
  cutTieDecisions:
    "who won last year's play-off or draw for the last place — about last year's players, never this year's",
  deadline: "same — a copied deadline is always in the past",
  deadlineOverride: "belongs to the deadline that was not copied",
  knockoutPlayBy: "same as deadline — last year's play-by dates for each knockout round have all passed, and a copy would open with every tie Overdue",
  carryForwardAsked:
    "records that an organizer was ASKED about carry-forward on the original; the copy asks again",
  accessCode: "a credential — a new tournament gets new Round Codes, and only if it turns them on",
  optDeadline: "a date, like the others",
  teeSheet: "last year's draw, made from last year's field",
  teeSheetPublished: "belongs to the tee sheet that was not copied",
  teeGroupsWas: "the groups that sheet had before: last year's players, and nobody in the copy has been drawn with anybody",
  lineupPublished: "belongs to a cup lineup, and lineups are pairings — never copied, so a copy's sessions start as drafts",
  pinSheet: "where the holes were cut on last year's day — a committee moves them every round",
  printLog: "what the Print kit printed for last year's round — a copy has printed nothing yet",
  bestBallAtChange:
    "what migration A061 found when Best Ball went per side: that THAT event was under way, or had not started. A copy is a new competition and takes the Rules' figure (Golf Product Lead ruling 9, 9 Dec 2026: a kept round does not copy)",
  matches: "results and pairings are never copied",
  carriers:
    "the Group rows holding this round's matches — and the matches are not copied, so there is nothing for one to carry. A carrier is created on demand by matchCarrierGroup the first time the copy generates that round",
  teams: "made from the field, which is not copied",
  sidesBegun: "when each side began last year's round (A062) — a copy's sides have not been drawn, let alone played",
  attendance: "who turned up last year",
  keepers: "who kept each group's card on last year's day — a copy's groups have not met yet",
  skinsPots: "money — see the Event policy",
  playoffHoles:
    "who came through a level play-off meeting, and the committee decisions behind it — last season’s adjudications, on rounds this copy has not played",
};

/**
 * WHAT CARRIES ACROSS ON EACH SIDE GAME (2026-10-24, "copy last event": "keep
 * … contests and side games").
 *
 * The GAME is how the club runs the day — a closest-the-pin on the 7th for £2,
 * a birdie pot, a low-net game, a skins pot off the full eighteen — and a copy
 * of last year's day runs the same games. What is never carried is anything a
 * person did: who entered, who paid, who won. Same allowlist reasoning as the
 * Event: a new column nobody classifies is dropped, not copied, and
 * `clone.test.ts` refuses one that is in neither list.
 *
 * Every game's round is REMAPPED onto the copy's own round (`stageId`): a game
 * pointing at last year's round would be a game in last year's tournament.
 */
export const CLONED_CONTEST_FIELDS = ["kind", "name", "hole", "buyInCents", "entryMode", "sponsorName", "sponsorUrl"] as const;
export const NOT_CLONED_CONTEST_FIELDS: Record<string, string> = {
  id: "the copy is a different game",
  eventId: "points at the new tournament",
  event: "the relation object for eventId",
  stageId: "remapped onto the copy's own round; \"\" (the whole day) stays \"\"",
  entrants: "who entered, paid and won last year — a person's acts, never a setting",
  createdBy: "the secretary who made the copy, not whoever set up last year's",
  createdAt: "set on insert",
  updatedAt: "set on insert",
};

export const CLONED_SIDE_GAME_FIELDS = ["kind", "buyInCents", "stakeNote", "entryMode"] as const;
export const NOT_CLONED_SIDE_GAME_FIELDS: Record<string, string> = {
  id: "the copy is a different game",
  eventId: "points at the new tournament",
  event: "the relation object for eventId",
  stageId: "remapped onto the copy's own round",
  groupKey:
    "a four-ball's own game is addressed by a group of a tee sheet the copy does not have, so only the field's game (\"\") is copied, and it is copied as the field's",
  entrants: "who entered, paid and won last year — a person's acts, never a setting",
  agreedWith:
    "the people a group's game was agreed with on last year's tee sheet — people, never a setting; only the field's game is copied, and its list is always empty",
  createdBy: "the secretary who made the copy, not whoever set up last year's",
  createdAt: "set on insert",
  updatedAt: "set on insert",
};

export const CLONED_SKINS_POT_FIELDS = ["buyInCents", "stakeNote", "net", "scope"] as const;
export const NOT_CLONED_SKINS_POT_FIELDS: Record<string, string> = {
  id: "the copy is a different pot",
  eventId: "points at the new tournament",
  event: "the relation object for eventId",
  stageId: "remapped onto the copy's own round",
  stage: "the relation object for stageId",
  groupKey: "a four-ball's own pot names a group of a tee sheet the copy does not have — only the field's pot is copied",
  entrants: "who paid in last year, and so who is owed a carry — money, never a setting",
  createdAt: "set on insert",
  updatedAt: "set on insert",
};
