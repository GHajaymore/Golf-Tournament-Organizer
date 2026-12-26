import { byAddress } from "@/lib/domain/my-entry";
import { mayPlayThroughLink, type GuestIdentity } from "@/lib/domain/player-link";
import { prisma } from "@/lib/db";
import { cardKey, numberOfANewCard } from "@/lib/domain/save-order";
import { rankedScore, withStrokeBasis } from "@/lib/domain/ranked-score";
import { snapshotStanding, cardsIn, isFinished } from "@/lib/domain/lifecycle-state";
import { isMatch } from "@/lib/tournament-shape";
import { cardRevision } from "@/lib/domain/pending-card";
import { answersOf, keptCard, type KeptHole } from "@/lib/domain/phone-card";
import { storedPickUpMarks } from "@/lib/domain/pick-up-mark";
import { needsTeams, ranksIndividuals } from "@/lib/formats";
import { roundIsStroke, isKnockoutRound, isPlayingRound } from "@/lib/stage-types";
import { levelMatchSteps } from "@/lib/domain/match-tiebreak";
import { myTie, bracketDraws, type MyTie } from "@/lib/domain/my-tie";
import { bracketResults } from "@/lib/services/bracket-results";
import { toldCutField, cutFeederName } from "@/lib/services/stroke-cut";
import { parseTeeSheet, teeTimeHasCome } from "@/lib/domain/tee-sheet";
import { clubWallClock } from "@/lib/domain/club-clock";
import { ownRoundOfTheDay } from "@/lib/domain/current-round";
import { isCupSession } from "@/lib/domain/cup-lineup";
import { afterItsFinal, boardIsStableford, flightFinals, flightPlacesOf, overallView, standingRows, settingsOf, parseMatchTiebreakers, type EventState } from "@/lib/services/tournament";
import { playersMayEnter } from "@/lib/domain/round-scoring";
import { cardIsFinished, cardOpensAsDrawn, filledHoles, type CardOpens } from "@/lib/domain/card-approval";
import { hasAnyStroke } from "@/lib/domain/cut-ready";
import { cardRoundFor } from "@/lib/domain/my-card-round";
import { playingRoundDays } from "@/lib/domain/round-dates";
import { positionLabel } from "@/lib/domain/shared-position";
import { allowsAutoConfirm, canSeeLeaderboard } from "@/lib/tournament-settings";
import { flightLabel } from "@/lib/domain/flight-label";
import { placeOrdinal } from "@/lib/format";
import { roundLabel, roundKicker } from "@/lib/domain/round-label";
import { myMatchView, type MyMatchView } from "@/lib/domain/my-match";
import type { HoleResult } from "@/lib/domain/types";
import type { Stage } from "@prisma/client";
import { holesPlayed } from "../domain/handicap";
import { firstHoleForRound, startHoleNumber } from "../domain/hole-number";

/**
 * Everything the player-facing screens need about *this* person, in one place.
 *
 * The player shell asks a different question from the console. The console
 * asks "what is the state of the tournament"; a player asks "where am I, who
 * am I with, and what do I owe". Those are answerable from data the app
 * already holds, but they were scattered — and `ownPlayerIds`, the bit that
 * decides which rows are yours at all, existed privately in two action files
 * with no shared definition.
 *
 * Gathering it here is a correctness decision as much as a tidiness one: if
 * the screen resolves "me" differently from the action that writes my card,
 * the app will show one person's round and save another's.
 */

/**
 * The Player rows this signed-in person is, in this event — matched by email.
 *
 * CONFIRMED only, which is the same set `state.confirmed` and `domainPlayers`
 * are built from. Without that filter a waitlisted entrant — an over-capacity
 * row that `syncPlayerAccount` still gives an account to — resolved to a live
 * playerId here, and got a fully working card headed "My card" that the
 * tournament never reads. They filled it, certified it, and it scored nothing;
 * on the organizer's side it appeared in the round's cards and rendered as
 * "Unknown player", because the name is looked up in `confirmed` and they are
 * not there.
 *
 * The neighbouring case was already closed — a withdrawn player loses their
 * Account and cannot sign in — which is what makes the waitlist one look like
 * an oversight rather than a decision.
 *
 * "Yours to play" is the question every caller is asking: which card may I
 * open, may I write to this one, may I set my own availability, should the
 * play shell be offered at all. A row the engines do not score is not yours to
 * play, whatever the roster says.
 */
export async function myPlayerIds(eventId: string, email: string): Promise<Set<string>> {
  /**
   * AN EMPTY ADDRESS MATCHES NOBODY, stated rather than relied upon.
   *
   * `where: { email: { equals: "" } }` does not mean "no rows" — it means
   * EVERY entry without an address. Until entries could be made without one
   * that set was empty and this could not misfire, and `getSession` still only
   * ever hands over a real address, so nothing reaches here with "" today.
   *
   * Both of those are circumstances, not guarantees, and the consequence if
   * either changes is not a blank screen: it is one signed-in player being
   * handed every email-less player's card, score entry and money in the event.
   * A refusal on the first line costs nothing and cannot be forgotten by a
   * caller — the same shape `standingRows` uses for manual formats.
   */
  if (!email.trim()) return new Set();
  const rows = await prisma.player.findMany({
    // Case-insensitive: an address typed into a roster import is not
    // necessarily cased the way the same person typed it when signing up.
    where: { eventId, ...byAddress(email), status: "confirmed" },
    select: { id: true },
  });
  return new Set(rows.map((r) => r.id));
}

/**
 * WHO IS ASKING "WHICH ENTRIES ARE MINE": an account by its proved address,
 * or a guest's player link (J39/J40), which carries no address at all.
 */
export type Who = {
  email: string;
  guest?: GuestIdentity | null;
  /** Who they are looking AS (a `Session`'s own). Left out is a player, which is the answer that shows less. */
  viewRole?: "admin" | "assistant" | "player";
};

/**
 * THE ENTRIES THAT ARE THIS VIEWER'S TO PLAY, in this event — the ONE answer
 * (design §3.3) every player screen and card guard asks. An account:
 * `myPlayerIds`, by its address, exactly as before. A guest: the pass's own
 * entry, ONLY in the pass's own event, and ONLY while it is confirmed (S5:
 * `mayPlayThroughLink`, the same filter the account branch applies), re-read
 * here and never trusted from the cookie. A guest is never asked by address,
 * so the `byAddress("")` hazard above cannot reach it.
 */
export async function myPlayerIdsFor(who: Who, eventId: string): Promise<Set<string>> {
  if (who.guest) {
    if (who.guest.eventId !== eventId) return new Set();
    const row = await prisma.player.findFirst({
      where: { id: who.guest.playerId, eventId },
      select: { id: true, status: true },
    });
    return row && mayPlayThroughLink(row.status) ? new Set([row.id]) : new Set();
  }
  return myPlayerIds(eventId, who.email);
}

/**
 * "Round 3", or empty when a number would not help.
 *
 * The COUNT is `roundLabel`'s, not this file's. This grew its own — an index
 * into `playRounds` — and `round-number-source.test.ts` refused it the moment
 * the two arrived on the same branch, which is the guard doing exactly its
 * job: a second counter is how the app came to call one round by two numbers.
 *
 * What stays here is the one rule that belongs to this screen: a tournament of
 * a single round has nothing to tell apart, and "Stroke Play" says more to a
 * player than "Round 1" does. Empty then, and empty for a stage that is not a
 * playing round, which leaves the caller's own fallback in place.
 */
function roundNumberLabel(state: EventState, stageId: string): string {
  if (state.playRounds.length < 2) return "";
  return roundLabel(state.stages, stageId);
}

/** The course a round names, by id. Empty when it names none. */
async function venueNameFor(courseId: string): Promise<string> {
  const course = await prisma.course.findUnique({
    where: { id: courseId },
    select: { name: true },
  });
  return course?.name ?? "";
}

export interface MyRound {
  stageId: string;
  /**
   * What to CALL this round in a heading — the organizer's own description
   * when they wrote one, because "Semi-finals" tells a player more than
   * "Round 3".
   */
  label: string;
  /**
   * The round's NAME, for use inside a sentence.
   *
   * A separate field because `label` prefers the organizer's description, and
   * a description is prose. Demo Cup's is "Every player meets every other in
   * their group over 3 rounds." — a whole sentence, full stop and all — and
   * "My card" interpolated it into "X is match play, so your score is
   * recorded…", producing:
   *
   *   "Every player meets every other in their group over 3 rounds. is match
   *    play, so your score is recorded against your opponent…"
   *
   * on a screen a player reads. Never the description, therefore: a number, or
   * the type, or a neutral noun. Kept beside `label` rather than sanitised at
   * the call site, because the next sentence somebody writes will reach for
   * whichever field is nearest.
   */
  name: string;
  holes: number;
  /**
   * Whether this round is scored on a card that is mine alone.
   *
   * False for match play (scored against an opponent) and for team formats
   * (scored on the side's card). Decided here rather than on each screen so
   * Today cannot offer a card that My card then refuses to show — the two
   * would be reading the same round and disagreeing about it.
   */
  ownCard: boolean;
  /**
   * The round this player was CUT after — "Round 1" — or "" when they are in
   * this round's field. A round after an applied stroke cut belongs to the
   * players who made it (`strokeCutField`); a player it left out was offered
   * "Start my card" for it, and saving one put them back on the board.
   */
  cutOut: string;
  /**
   * This round's name when the committee has CLOSED it and this player has
   * no score on it — "" otherwise (2026-10-08). The `cutOut` shape one step
   * along: a closed round is over, the board already shows the player without
   * a place, and Today offered "Start my card" over "YOUR CARD · FINAL" for it
   * — saving one would have undone the committee's decision without anybody
   * deciding to. Walked on a 36-hole aggregate, both rounds closed.
   */
  closedWithout: string;
  /**
   * This round's name when the player is OUT of this league week and has
   * nothing on its card — "" otherwise (2026-10-08). Today offered "Start my
   * card" under last week's "FINAL · NET E" to somebody who had said they
   * could not make it. They are told they are down as not playing, and the
   * sign-up card beside it is how they change their mind.
   */
  outThisWeek: string;
  /** The committee has closed this round — so a player cannot now change their answer for it. */
  closed: boolean;
  /**
   * Where this round is played, when the round names its own venue.
   *
   * Empty for a tournament at one course, which is most of them and needs no
   * telling. A multi-venue outing is the case that does: "Round 2" says
   * nothing about which car park to drive to, and the round's own course is
   * also the card the player's strokes are allocated from.
   */
  venue: string;
  /** The tee group I am in, if a sheet has been drawn. */
  /**
   * `startHole` is a POSITION on the round's card (it drives which hole the
   * card opens on); `startHoleNumber` is what to print — the 12th, not "3", on
   * a back nine.
   */
  group: { name: string; time: string; startHole: number; startHoleNumber: number; partners: string[] } | null;
  /**
   * The tee sheet is OUT and I am not on it — somebody entered after the draw.
   *
   * `group` is null both before any sheet is published and when the published
   * one leaves me off, and Today said nothing either way. A member entered late
   * (or an organizer adding themselves to their own field — walked 2026-09-26)
   * saw the field's tee times on the organizer's sheet and nothing about their
   * own, with no way to tell "not drawn yet" from "left off".
   */
  offSheet: boolean;
  /**
   * My matches in this round, when it is played as matches.
   *
   * SEPARATE FROM `group`, and the distinction is the whole point. A tee group
   * comes from a sheet the organizer has drawn AND published; a match comes
   * from the draw, and exists the moment flights are generated. Reading "who
   * am I playing" off the tee sheet meant a match-play player saw nothing at
   * all until their organizer got round to publishing one — for the format
   * this app leads with.
   *
   * A list, not one: a round robin puts every player in several matches inside
   * a single round, and picking one of them to show would be picking arbitrarily
   * among fixtures that are all equally theirs.
   *
   * Empty for a stroke-play round, where there is no opponent to name. Each
   * carries its match's id, for "Score this match" (`/me/match`).
   */
  matches: Array<MyMatchView & { id: string }>;
  /**
   * My tie in the draw, when this round is a knockout — `matches` above is
   * always empty for one, because a bracket files no `Match` rows. Null for
   * every other round, and for a player the draw does not hold.
   */
  tie: MyTie | null;
  /**
   * A result reported for my tie and still waiting on the organizer — by me
   * or by my opponent. Null when nothing is waiting.
   */
  tieReport: { winnerName: string; result: string; reportedBy: string; byMe: boolean } | null;
  /** Whether this round is a knockout at all — true even when `tie` is null. */
  knockout: boolean;
  /** My card for this round: the strokes themselves, how far round I am, and
   *  where it has got to. The strokes are returned, not just the count,
   *  because the entry screen has to open on what is already there — a card
   *  that opens blank and then saves is a card that erases a round. */
  card: {
    strokes: (number | null)[];
    /** The same holes with what was said of each (`KeptHole`): what the card screen opens on. */
    kept: KeptHole[];
    filled: number;
    status: string;
    /**
     * Which version of this card the screen is looking at.
     *
     * Sent back with a save so the server can refuse one that would land on
     * top of somebody else’s change — a queued card from a phone that was
     * out of signal is written WHOLE, and would otherwise replace a
     * correction made in the meantime with nobody noticing.
     */
    revision: string;
    /** The card's write number: what a save says the page had seen (`domain/save-order.ts`). */
    writeNo: number;
    /** Whether the player may still open it, once it is certified (`cardOpensAsDrawn`). */
    opens?: CardOpens;
  } | null;
  /** With no card yet: the number a card begun now starts from, which a Clear of this round left (`numberOfANewCard`). 0 where none did. */
  newCardNo?: number;
}

export interface Me {
  playerId: string | null;
  name: string;
  /** My row in the standings — position and score, from the same engine the
   *  leaderboard uses rather than a second calculation. */
  standing: {
    rank: number;
    /** The rank as it should be SHOWN — "T2" when shared. Empty when there is
     *  no position to report: nothing returned, or a card that stopped short. */
    position: string;
    toPar: number;
    thru: number;
    /** Holes the counted cards cover. `thru` against this is "50 of 54". */
    holesOwed: number;
    points: number;
    /**
     * The number this player is actually RANKED on, ready to print.
     *
     * A match-play round ranks on match points, and Today was showing a to-par
     * beside them — a stroke-play statistic, taken from whatever cards happen
     * to exist, which for a hole-by-hole match round is nothing to do with the
     * result. The same player's own Board reads "4" for four match points while
     * Today read "+4" for a to-par: two different numbers that look alike, on
     * one tournament, on two screens.
     *
     * Taken from the same row the board renders rather than recomputed, so the
     * two cannot disagree again.
     */
    scoreText: string;
    /** "1-0-1" in a match round, empty in a stroke one. */
    record: string;
    /** What the number means, for the label above it: "Match points", "Thru 4". */
    scoreLabel: string;
    /**
     * WHETHER THIS PLACE CAN STILL MOVE, or "" once it cannot.
     *
     * The card prints "Position 5" beside a label reading "Final", and the
     * label is honest — `rankedScore` says in its own words that it is "a
     * claim about this player's own round, not about eighteen holes", and this
     * player has returned every hole they owe.
     *
     * What nothing said is that twenty-six of the thirty-three cards were
     * still out. Read off the demo tournament on 2026-09-12: a player looking
     * at "Position 5" and "Final" in the same two-inch card reads that they
     * finished fifth. They are fifth of seven returned, in a draft.
     *
     * THE SAME RULE THE PRINTED SHEET USES, deliberately — `snapshotStanding`,
     * which already answers "can this still change" for `/reports`. A second
     * opinion about it would be the app telling the organizer's noticeboard one
     * thing and the player's phone another about the same round, which is
     * exactly the split this codebase keeps finding.
     */
    note: string;
    /**
     * WHERE I AM IN MY FLIGHT — "2nd in Flight A", or "" (2026-10-08).
     *
     * A flighted medal is won per flight: a member off 24 is not playing the
     * scratch golfer, and the prizes say so. Today printed only the overall
     * place, so a player second in their flight read "Your position 4" and
     * had to find their flight's rows on the board and count. Only when the
     * field is split into more than one flight; the same `placesWithin` rule
     * as the dashboard's flight standings and the flight results export.
     */
    flightPlace: string;
    /**
     * THE ORGANIZER KEEPS THE STANDINGS (`canSeeLeaderboard`): `rank`, `position` and `flightPlace` are empty, because a
     * place is the board. The player's own score, holes and won and lost are always theirs, and stay.
     */
    held: boolean;
  } | null;
  round: MyRound | null;
  /**
   * The player's other rounds (`cardRoundFor`). `onward`: their own round, where the card asked for is an earlier one, or
   * the next of today's; `ready` once it is theirs to start. `unsigned`: an earlier card of theirs not signed, and whether
   * every hole of it is in. `back`: an earlier round of today's with nothing from them. Null on a one-round event.
   */
  otherCards: {
    onward: (OtherCard & { ready: boolean; ownCard: boolean }) | null;
    unsigned: (OtherCard & { finished: boolean }) | null;
    back: (OtherCard & { ownCard: boolean }) | null;
  };
}

/** A round as a sentence names it. */
export type OtherCard = { stageId: string; name: string };

/**
 * This player's place within their own flight, worded — "2nd in Seniors",
 * "T3 in Flight B" — or "" when there is nothing to say: one flight or none,
 * no flight of their own, or no place yet.
 */
export function flightPlaceFor(state: EventState, playerId: string): string {
  if (state.groups.length < 2) return "";
  const flight = flightStandings(state).find((f) => f.rows.some((r) => r.id === playerId));
  if (!flight) return "";
  const mine = flight.rows.find((r) => r.id === playerId)!;
  if (mine.rank <= 0) return "";
  const shared = flight.rows.filter((r) => r.rank === mine.rank).length > 1;
  return `${shared ? `T${mine.rank}` : placeOrdinal(mine.rank)} in ${flight.label}`;
}

/**
 * Every flight's finishing order — the places WITHIN the flight, by
 * `placesWithin`, the rule the dashboard's flight standings and the flight
 * results export use. 0 is "no place yet". One reader for Today's flight
 * place and the Prizes screen's flight winners (2026-10-08), so the player
 * told "1st in Flight A" and the prize offered for Flight A cannot disagree.
 *
 * A final for the tournament's first place moves nobody in a flight: it was played for the tournament, and a flight's prize
 * is for the rounds. A flight with a final of its own is placed by that (`flightPlacesOf`).
 */
export function flightStandings(
  state: EventState,
): { groupId: string; label: string; rows: { id: string; rank: number }[] }[] {
  const finals = flightFinals(state);
  return state.groups.map((group, index) => ({
    groupId: group.id,
    label: flightLabel(group.name, index),
    rows: flightPlacesOf(state, group.id, finals),
  }));
}

/** A card of the player's own, and theirs to enter: not a side's, not a match, not one the organizer keeps. */
const keepsOwnCard = (state: EventState, s: Stage): boolean =>
  roundIsStroke(s.type, s.format) && !needsTeams(s.format) && playersMayEnter(settingsOf(state.event), s);

/** The next open round, once the committee has closed the one on the board; null while that one is open. */
function roundAfterTheClosed(state: EventState): Stage | null {
  if (state.boardStage?.closedAt == null || isFinished(state.event.status)) return null;
  const at = state.playRounds.findIndex((s) => s.id === state.boardStage!.id);
  return at < 0 ? null : (state.playRounds.slice(at + 1).find((s) => s.closedAt == null) ?? null);
}

/**
 * WHICH OF THE DAY'S ROUNDS THIS PLAYER IS ON, by his own card, match or tee time (`ownRoundOfTheDay`), or null where the
 * day has one round, is over for the tournament, or holds no round of his. My card, Today, Money's side games, Rules and a
 * player's Score entry ask it: the round he ACTS on is never the board's.
 */
export function ownRoundToday(state: EventState, playerId: string | null, now: Date = new Date()): Stage | null {
  const day = state.dayRounds;
  const on = roundAfterTheClosed(state) ?? state.boardStage;
  const field = day.findIndex((s) => s.id === on?.id);
  if (!playerId || field < 0 || isFinished(state.event.status)) return null;
  const clock = clubWallClock(state.timeZone, now);
  const dayOf = playingRoundDays(state.playRounds, state.event.startOn);
  const at = ownRoundOfTheDay(
    day.map((s, i) => {
      const group = s.teeSheetPublished ? parseTeeSheet(s.teeSheet)?.groups.find((g) => g.playerIds.includes(playerId)) : undefined;
      return {
        ...state.partOf(s.id, playerId),
        open: s.closedAt == null,
        waits: state.fieldWaits(s.id),
        timeCome: !!group && teeTimeHasCome(group.time, dayOf.get(s.id) ?? "", clock),
        reached: i === 0 || day.slice(0, i).some((r) => r.closedAt != null || state.roundsWithResults.has(r.id)),
      };
    }),
    field,
  );
  return day[at] ?? null;
}

/**
 * Resolve the signed-in player's own view of the current round.
 *
 * Returns `playerId: null` for someone with no Player row in this event — an
 * organizer who does not play, most often. The caller decides what to show;
 * this does not invent a player.
 */
export async function meFor(
  state: EventState,
  who: Who | string,
  /** My card's own reading: the round the address names, and a card not signed yet is not left behind (`cardRoundFor`). */
  myCard?: { asked: string | undefined },
  /** The instant, for a tee time: read on the club's clock. */
  now: Date = new Date(),
): Promise<Me> {
  // An address on its own is an account (the shape every caller had before J39/J40).
  const ids = await myPlayerIdsFor(typeof who === "string" ? { email: who } : who, state.event.id);
  const playerId = [...ids][0] ?? null;
  const player = playerId ? state.confirmed.find((p) => p.id === playerId) ?? null : null;

  /**
   * THE NEXT ROUND, ONCE THE COMMITTEE HAS CLOSED THIS ONE (2026-10-09, grid
   * cell T66). The board stays on the last round PLAYED — that is the right
   * thing for a leaderboard between rounds — but a player's Today and My card
   * are about what they do next. A 36-hole medal with Round 1 closed and Round
   * 2 not yet begun showed Bea "Round 1 · YOUR CARD · FINAL" and My card her
   * approved Round 1 card: on the morning of Round 2 there was nothing to
   * start. A closed round is over; the player's round is the next open one.
   * (A cut is still honoured there — `cutOut` below — and a completed
   * tournament has no next round.)
   */
  const nextOpen = roundAfterTheClosed(state);
  /**
   * ON A DAY WITH SEVERAL ROUNDS, HIS OWN (the review of #1785). Nobody's default waits for somebody else's card, nor for a
   * sheet the club never published: his part of Round 1 in, he is on Round 2; nothing on it, he is on Round 2 once his time
   * has come or the field is out. Past the last of the day the rules here take him on, as on any other day.
   */
  const ownToday = ownRoundToday(state, playerId, now);
  let stage = ownToday ?? nextOpen ?? state.boardStage;
  const cards =
    playerId && state.playRounds.length > 1
      ? await prisma.scorecard.findMany({ where: { eventId: state.event.id, playerId }, select: { stageId: true, strokes: true, status: true } })
      : [];
  /**
   * AND PAST A ROUND I HAVE FINISHED, ONCE THE NEXT ONE IS READY (2026-10-10).
   *
   * The rule above waits for the committee to close the round. Most don't, the
   * same evening: Sunday morning of an undated two-day championship, Round 1
   * still open and Round 2's sheet published, the board rightly stays on Round
   * 1 — and so did every player's My card and Today, showing a finished card
   * with no way to start Round 2. Walked on a three-week league: the first
   * member to score week 2 was handed week 1's full card, and typed over it.
   *
   * A card with every hole filled is not a round to play. When mine is, and the
   * next open round is prepared the way `boardStage` reads it (its sheet is
   * published or cards are in), my round is that one. A card still being
   * played, or a next round nobody has set up, changes nothing.
   *
   * As far as it holds, not one step: in a league nobody closes, week 3 can
   * find the board still on week 1 and a member with weeks 1 and 2 both done.
   */
  if (!nextOpen && playerId && stage && state.event.status !== "completed") {
    for (let from = state.playRounds.findIndex((s) => s.id === stage!.id); from >= 0 && stage && !needsTeams(stage.format); ) {
      const after = state.playRounds.slice(from + 1).find((s) => s.closedAt == null) ?? null;
      // Which of the day's rounds is his has been answered above.
      if (!after || (ownToday && state.dayRounds.some((s) => s.id === after.id))) break;
      const full = cardIsFinished(cards.find((c) => c.stageId === stage!.id)?.strokes, holesPlayed(stage.holes));
      if (!full || (!after.teeSheetPublished && (await prisma.scorecard.count({ where: { stageId: after.id } })) === 0)) break;
      stage = after;
      from = state.playRounds.findIndex((s) => s.id === after.id);
    }
  }
  const otherCards: Me["otherCards"] = { onward: null, unsigned: null, back: null };
  if (!playerId || !stage) return { playerId, name: player?.name ?? "", standing: null, round: null, otherCards };
  if (state.playRounds.length > 1) {
    const isFull = (s: { id: string; holes: number }) => cardIsFinished(cards.find((c) => c.stageId === s.id)?.strokes, holesPlayed(s.holes));
    const current = stage.id;
    // A round's day, by the one rule, against the club's own today.
    const dayOf = playingRoundDays(state.stages.filter((s) => isPlayingRound(s.type)), state.event.startOn);
    const at = cardRoundFor({
      rounds: state.playRounds.map((s) => {
        const mine = cards.find((c) => c.stageId === s.id);
        const ownCard = keepsOwnCard(state, s);
        const part = state.dayRounds.some((r) => r.id === s.id) ? state.partOf(s.id, playerId) : null;
        return {
          id: s.id,
          open: s.closedAt == null,
          ownCard,
          begun: !!mine && hasAnyStroke(mine.strokes),
          signed: mine?.status === "certified" || mine?.status === "approved",
          finished: part && !ownCard ? part.done : isFull(s),
          playedToday: dayOf.get(s.id) === state.today,
          // One the organizer keeps holds nothing for a player to open.
          alsoToday: !!part?.his && state.event.status !== "completed" && !state.fieldWaits(s.id) && playersMayEnter(settingsOf(state.event), s),
        };
      }),
      current,
      asked: myCard ? myCard.asked : current,
    });
    stage = state.playRounds.find((s) => s.id === at.shown) ?? stage;
    const shown = stage;
    const other = (id: string | null) => {
      const s = state.playRounds.find((r) => r.id === id);
      // A cup's sessions are all on one screen, Today's: between two of them there is nothing to open.
      return s && !(isCupSession(s) && isCupSession(shown)) ? { s, card: { stageId: s.id, name: roundNumberLabel(state, s.id) } } : null;
    };
    const onward = other(at.onward);
    otherCards.onward = onward && {
      ...onward.card,
      ownCard: keepsOwnCard(state, onward.s),
      // Reached on another day, it was set up; reached today, by their own card or tee time, perhaps with no sheet out.
      ready: at.onward === current && (onward.s.teeSheetPublished || !state.dayRounds.some((r) => r.id === onward.s.id)),
    };
    const left = other(at.unsigned);
    otherCards.unsigned = left && { ...left.card, finished: isFull(left.s) };
    const back = other(at.back);
    otherCards.back = back && { ...back.card, ownCard: keepsOwnCard(state, back.s) };
  }

  const holes = holesPlayed(stage.holes);

  /**
   * Who I am playing with — from the PUBLISHED sheet only.
   *
   * P4 of the 2026-08-12 audit. This read the stored draw without asking
   * whether it had been published, so a draft reached a player's phone the
   * moment an organizer saved it. The whole point of the publish step is that
   * a committee can shuffle a draw, sleep on it and redraw — and a player
   * ringing up about a tee time they were never meant to see takes that away.
   * The dashboard already got this right; these two callers did not.
   *
   * Names come from the field rather than the sheet, so a player withdrawn
   * after the draw simply drops out instead of appearing.
   */
  const sheet = stage.teeSheetPublished ? parseTeeSheet(stage.teeSheet) : null;
  // Whether the stroke cut into this round left this player out — see the
  // field's note. Null field means the round is open to everybody. Asked
  // before the tee group: somebody the cut left out has no tee time in it,
  // even on a sheet drawn before the cut was made (2026-10-09).
  const cutField = await toldCutField(state.event.id, stage.id);
  const madeIt = !cutField || cutField.has(playerId);
  const mine = (madeIt ? sheet?.groups.find((g) => g.playerIds.includes(playerId)) : null) ?? null;
  const group = mine
    ? {
        name: mine.name,
        time: mine.time,
        startHole: mine.startHole,
        // The course's number for it — the 12th, not "3", on a back nine.
        startHoleNumber: startHoleNumber(mine.startHole, firstHoleForRound(stage)),
        partners: mine.playerIds
          .filter((id) => id !== playerId && (!cutField || cutField.has(id)))
          .map((id) => state.confirmed.find((p) => p.id === id)?.name)
          .filter((n): n is string => !!n),
      }
    : null;

  /**
   * Who I am PLAYING, which is a different question from who I am playing with.
   *
   * Read from the draw rather than from the tee sheet, so it is there the
   * moment flights are generated instead of waiting on a sheet the organizer
   * may never publish. In a round robin one player has several matches inside
   * one round, so all of theirs are returned.
   *
   * Names resolve through `state.confirmed`, the same list the board and the
   * tee group above read, so a withdrawn opponent falls back to the neutral
   * wording rather than surfacing a name the field no longer contains.
   */
  const nameOf = (id: string) => state.confirmed.find((p) => p.id === id)?.name ?? "";
  const myMatches = state.matches
    .filter((m) => m.stageId === stage.id && (m.playerAId === playerId || m.playerBId === playerId))
    .map((m) => {
      let holeResults: HoleResult[] = [];
      try {
        holeResults = JSON.parse(m.holes) as HoleResult[];
      } catch {
        // An unreadable row reads as a match not yet started rather than
        // throwing a player's whole screen away over one bad JSON blob.
        holeResults = [];
      }
      const view = myMatchView({
        meId: playerId,
        playerAId: m.playerAId,
        playerBId: m.playerBId,
        holes: holeResults,
        startHole: m.startHole,
        forfeitedBy: m.forfeitedBy,
        nameOf,
        roundClosed: stage.closedAt != null,
        // A single match goes on to extra holes and a cup's is halved: the countback is the round robins' (`levelMatchIs`).
        tiebreak: { sequence: levelMatchSteps(stage.type, parseMatchTiebreakers(state.event.matchTiebreakers)), strokeIndex: state.countbackCardFor },
        matchRef: { id: m.id, stageId: m.stageId, groupId: m.groupId, round: m.round },
      });
      return view ? { ...view, id: m.id } : null;
    })
    .filter((v): v is MyMatchView & { id: string } => v !== null);

  const cutOut = madeIt ? "" : await cutFeederName(state.event.id, stage.id);

  // And the knockout's version of the same question, read off the draw.
  let tie: MyTie | null = null;
  if (isKnockoutRound(stage.type)) {
    tie = myTie(bracketDraws(state.brackets), playerId, await bracketResults(state.event.id));
  }
  // Only a tie still to play can have a report waiting; once the organizer has
  // recorded it, the result above is the answer.
  let tieReport: MyRound["tieReport"] = null;
  if (tie?.state === "to-play" && tie.opponentId) {
    const r = await prisma.bracketReport.findUnique({
      where: { eventId_key: { eventId: state.event.id, key: tie.key } },
      select: { winnerId: true, result: true, reportedBy: true, reportedById: true },
    });
    if (r) {
      tieReport = {
        winnerName: r.winnerId === playerId ? "You" : r.winnerId === tie.opponentId ? tie.opponent : "",
        result: r.result,
        reportedBy: r.reportedBy,
        byMe: r.reportedById === playerId,
      };
    }
  }

  const row = await prisma.scorecard.findFirst({
    where: { eventId: state.event.id, stageId: stage.id, playerId },
    select: { strokes: true, pickUpMarks: true, status: true, writeNo: true, certifiedBy: true, certifiedAt: true },
  });
  let card: MyRound["card"] = null;
  // No card: what a Clear of this round left for it, so the page's first score says the number the card will start from. Read with
  // the rounds, in `state`'s one read of them (`clearedByRound`): no read of its own.
  const newCardNo = row ? 0 : numberOfANewCard(state.clearedByRound?.[stage.id] ?? "", cardKey({ playerId }));
  if (row) {
    let strokes: (number | null)[] = [];
    try {
      strokes = JSON.parse(row.strokes) as (number | null)[];
    } catch {
      // Unreadable strokes are treated as an empty card rather than throwing:
      // a player should still be able to open the screen and re-enter the
      // round. The count below then honestly reports 0 of 18.
      strokes = [];
    }
    // Normalised to the round's length so the entry grid and the saved array
    // always agree — a 9-hole round must not be handed an 18-slot card.
    const sized: (number | null)[] = Array.from({ length: holes }, (_, i) => strokes[i] ?? null);
    const kept = keptCard(sized, storedPickUpMarks(row.pickUpMarks, holes), holes);
    card = {
      strokes: sized,
      kept,
      filled: filledHoles(sized, holes),
      status: row.status,
      // From the STORED card, sized the same way the client holds it and hashed
      // on its answers ("P" for a pick-up) as the server does, so the two sides
      // hash the same array rather than two shapes of it.
      revision: cardRevision(answersOf(kept)),
      writeNo: row.writeNo,
      opens: cardOpensAsDrawn(row, {
        staffApproves: !allowsAutoConfirm(settingsOf(state.event)),
        roundClosed: stage.closedAt != null || isFinished(state.event.status),
        now: new Date(),
      }),
    };
  }
  // A closed round with nothing of this player's on it — see the field. Not
  // for a player the cut left out: no card was ever owed, and "There's no
  // Round 2 card from you" read as a card they had failed to hand in.
  // Named in a SENTENCE — "Round 1 is closed", "You're not playing Round 2" —
  // so by its number even in a one-round event, as the board names it ("didn't
  // play Round 1"). `roundNumberLabel` drops the number there and fell back to
  // the TYPE: "Stroke Play Round is closed" (grid cell T48, 2026-10-08).
  const inSentence = roundKicker(stage.description, roundLabel(state.stages, stage.id) || "This round");
  // A round of CARDS only: match play and a side's round file no card of the
  // player's own, so a player who played two matches was told "There's no
  // Round 1 card from you" and My card hid their matches (grid cell T50).
  const filesOwnCard = roundIsStroke(stage.type, stage.format) && !needsTeams(stage.format);
  // Out of this league week with nothing on its card — see the field. Asked
  // BEFORE the closed-round case (2026-10-09, grid cell L4): a player who said
  // they could not make a week the committee has since closed did nothing
  // wrong, and "There's no Round 2 card from you" read as a card they failed
  // to hand in.
  const outThisWeek =
    !cutOut && state.outOn(stage.id).has(playerId) && (card?.filled ?? 0) === 0 ? inSentence : "";
  const closedWithout =
    !cutOut && !outThisWeek && filesOwnCard && stage.closedAt != null && (card?.filled ?? 0) === 0
      ? inSentence
      : "";

  /**
   * Position from the same standingRows the leaderboard renders — never a
   * second calculation, which is how two screens come to disagree about who is
   * winning.
   *
   * And only for a round that HAS individual positions. `standingRows` refuses
   * a hand-scored round and nothing else, deliberately — its own note says
   * refusing team and engine rounds there would be "a behaviour change dressed
   * as a guard", because every other caller returns early for those. This one
   * did not. So a skins player was handed a stroke-play "Position T1" in
   * forty-point type, beside a leaderboard that will not print one at all, and
   * a Nassau player the same. A skins round pays holes and a Nassau is three
   * bets; neither has a finishing order to be first in.
   */
  const ranked = ranksIndividuals(stage.format);
  // Once the final is over his place is the one it gave him, as the board has it.
  const placedOn = afterItsFinal(state);
  const rows = ranked ? standingRows(placedOn) : [];
  const standing = rows.find((r) => r.id === playerId) ?? null;
  // "T2" when the position is shared. Whether it IS shared is a fact about the
  // field, so it cannot be read off one row — which is exactly how the screen
  // came to tell a player they were second while two others were equally
  // second. This function had the whole list in hand and passed on one row.
  const held = !canSeeLeaderboard(settingsOf(state.event), (typeof who === "string" ? undefined : who.viewRole) ?? "player");
  const position = held ? "" : positionLabel(rows, playerId);
  const figureOf = placedOn.tableIs === "overall" || placedOn.tableIs === "so-far" ? overallView(placedOn) : placedOn;

  return {
    playerId,
    name: player?.name ?? "",
    standing: standing
      ? {
          rank: held ? 0 : standing.rank,
          position,
          toPar: standing.toPar,
          thru: standing.thru,
          // What the counted cards add up to, so "Final" is a fact about this
          // player's own card rather than a guess from the round's hole count.
          // A round robin gives one player three matches inside one round, so
          // "eighteen holes returned" is not the end of their round.
          holesOwed: standing.holesOwed,
          points: standing.points,
          // Through the one reader, so this screen and the board cannot
          // disagree about what number a player is ranked on.
          scoreText: rankedScore(standing, {
            isStroke: placedOn.boardIsStroke,
            isStableford: boardIsStableford(placedOn),
          }).text,
          record: placedOn.boardIsStroke ? "" : standing.record,
          scoreLabel: withStrokeBasis(
            rankedScore(standing, {
              isStroke: placedOn.boardIsStroke,
              isStableford: boardIsStableford(placedOn),
            }),
            placedOn.boardIsStroke && !boardIsStableford(placedOn),
            placedOn.strokeUnitLabel,
          ),
          // The board's own progress, through the rule `/reports` reads. See
          // the note on the field.
          note: snapshotStanding({
            status: state.event.status,
            // Of the rounds the figure is made of: a medal in play that is not in the total does not change it.
            done: cardsIn(figureOf.boardProgress, isMatch(state.event.shape)),
            total: figureOf.boardProgress.total,
            unit: figureOf.boardProgress.unit,
            casual: isMatch(state.event.shape),
            roundClosed: figureOf.boardStage?.closedAt != null,
          }).note,
          flightPlace: playerId && !held ? flightPlaceFor(placedOn, playerId) : "",
          held,
        }
      : null,
    round: {
      stageId: stage.id,
      // A player has to be able to tell WHICH round this is. The fallback was
      // the stage type, so an undescribed round read "Stroke Play" — true of
      // every round in the tournament and therefore useless for telling them
      // apart, and worse than useless while this screen was showing the wrong
      // one. The number is what the play shell and the score-entry picker
      // already call it.
      //
      // And on a ONE-round event, where there is no number, the FORMAT before
      // the type (2026-10-10): a society's Saturday Stableford told every
      // member "You're in · Stroke Play Round" — the stage's internal type,
      // which is "Stroke Play Round" for a Stableford, a scramble and a medal
      // alike. The format is the thing they are about to play.
      label: roundKicker(stage.description, roundNumberLabel(state, stage.id) || stage.format || stage.type || "This round"),
      // The same fallbacks WITHOUT the description — see the note on the field.
      // "This round" last, because a sentence needs a noun and every other
      // candidate here may legitimately be empty.
      name: roundNumberLabel(state, stage.id) || stage.format || stage.type || "This round",
      holes,
      /**
       * A match is scored against an opponent and a team round on the side's
       * card; neither is a card this player owns or can return alone.
       *
       * AND the tournament has to let players report at all. This asked only
       * about the format and the stage type, so in a committee-scored
       * tournament Today rendered the primary "Start my card" link and
       * `/me/card` answered "Scores for this tournament are entered by the
       * organizer" — which is exactly what the comment on this field says
       * cannot happen: "Today cannot offer a card that My card then refuses to
       * show". The contract was violated on its own terms.
       *
       * Asked as a PLAYER deliberately, not with the viewer's own role. This
       * is the player app, its audience is players, and the honest question is
       * whether a player may return this card. An organizer previewing /me
       * therefore sees the same thing their field sees, which is the point of
       * a preview — and if they navigate to `/me/card` anyway it still works
       * for them, so the failure is toward showing less rather than promising
       * more.
       */
      /**
       * AND THE SAME TEST `/me/card` APPLIES, which `generatesPairings` is not.
       *
       * That asks whether a stage type DRAWS pairings, which is true only of a
       * Round Robin — so a BRACKET STAGE answered false and Today offered
       * "Start my card" on a knockout, while `/me/card` said "Round 2 is match
       * play, so your score is recorded against your opponent rather than as
       * your own card". The contract this field exists to keep, broken in the
       * same way a second time and by the same field. Read off the seeded
       * club's Summer Knockout as a player on 2026-09-20.
       *
       * It was wrong in the other direction too: a legacy medal — a Round
       * Robin set to Stroke Play, which this app still has — is a card the
       * player DOES own, `/me/card` shows it, and Today refused to offer it
       * because of the stage type alone.
       *
       * `roundIsStroke(type, format)` is the rule `/me/card` gates on and it
       * gets both directions right, which is why it is the one to share.
       */
      ownCard:
        !cutOut &&
        !closedWithout &&
        !outThisWeek &&
        !needsTeams(stage.format) &&
        roundIsStroke(stage.type, stage.format) &&
        playersMayEnter(settingsOf(state.event), stage),
      cutOut,
      closedWithout,
      outThisWeek,
      closed: stage.closedAt != null,
      venue: stage.courseId ? (await venueNameFor(stage.courseId)) : "",
      group,
      // Not somebody the cut left out: nobody is going to add them to a group.
      offSheet: madeIt && !!sheet && sheet.groups.length > 0 && !mine,
      matches: myMatches,
      tie,
      tieReport,
      knockout: isKnockoutRound(stage.type),
      card,
      newCardNo,
    },
    otherCards,
  };
}
