import "server-only";
import { cache } from "react";
import { courseCalled, COURSE_REF, roundCard as roundCardOf } from "./course-resolution";
import { playedOnBy } from "./courses";
import { roundHandicapRows } from "./round-handicap";
import { roundCourseHandicaps, flightTeeByPlayer, FIELD_PLAYER, TEE_CARD } from "./handicaps";
import { prisma } from "../db";
import { playSkins, skinsRoundClosed } from "../domain/skins";
import { rankStrokeIndex, holeStrokesReceived } from "../domain/stroke";
import { holesPlayed } from "../domain/handicap";
import { playingHandicapInRound } from "../round-allowance";
import {
  skinsPot,
  settle,
  scopeRange,
  isSkinsScope,
  holesUnplayedIn,
  roundPotKey,
  type PotResult,
  type Transfer,
  type SkinsScope,
} from "../domain/skins-pot";
import { parseTeeSheet } from "../domain/tee-sheet";
import { roundStrokes } from "./round-cards";
import { combinedBalances } from "../domain/expenses";
import { stakesInHand, THE_POT, THE_POT_NAME } from "../domain/pot-in-hand";
import { BOARDS_NEED_AN_INDEX_FROM, completedBefore, SIDE_GAME_RULES_FROM } from "../domain/rule-dates";
import { netSkinsRefusedWords, whyNoStrokes, type GameNotWorkedOut } from "../domain/board-without-an-index";
import type { CourselessReader } from "../domain/round-without-a-course";
import { roundKicker, roundLabel, roundNumber, roundWordFor } from "../domain/round-label";
import { leagueOf } from "../domain/league-of";
import { notCountedYet, waitsForTheClose } from "../domain/pot-waits";
import { courseModeOf } from "../domain/venue";
import { isFinished } from "../domain/lifecycle-state";
import { isMatch, signsCards } from "../tournament-shape";
import { aLeaversCardCounts } from "../domain/left-the-field";
import { cardHoldsTheMoney } from "../domain/money-layout";
import { anyNotStarted, roundFieldFor } from "./round-field";
import { loadEventState } from "./tournament";
import { pickedUpHoles } from "../domain/card-points";
import { pointsTableOf } from "../domain/points-table";
import { storedPickUpMarks } from "../domain/pick-up-mark";
import { stakesKept, type StakeKept } from "../domain/who-is-in";

/**
 * A week's skins pot, resolved into money.
 *
 * The arithmetic lives in domain/skins-pot.ts and the golf in domain/skins.ts;
 * this only fetches, slices the right nine, and hands the two together.
 *
 * TourneyHQ calculates and records this money. It never moves it.
 */

/** One pot as one draw reads it. Everything the draw asks is handed the same one, so nobody may change it. */
export interface SkinsPotView {
  readonly potId: string | null;
  readonly buyInCents: number;
  /** What this pot is played for when it is not money. See the schema. */
  readonly stakeNote: string;
  readonly net: boolean;
  readonly scope: SkinsScope;
  /** How many holes the ROUND is. Nine means "Holes" is not a choice: there is only the nine. */
  readonly roundHoles: number;
  /**
   * Players whose STAKE is in the pot — confirmed entries only.
   *
   * A name put down in the app is an intention, not money. Since a player in
   * another fourball can now ask to join, an entry row is no longer proof of
   * cash, and paying the pot out across people who have not put anything in
   * leaves whoever holds it personally short the difference.
   */
  readonly entrantIds: readonly string[];
  /** The ones among them who are not in `field` below (left, or not in this group now): the picker gives them a box too. */
  readonly stakesKept: readonly StakeKept[];
  /**
   * Asked to join and not yet paid. Listed so somebody in the bet can see the
   * request and take the money — an ask nobody is shown is an ask that was
   * never made.
   */
  readonly pendingIds: readonly string[];
  /** Everyone who could be entered, for the picker. */
  readonly field: ReadonlyArray<{ id: string; name: string; playing: boolean }>;
  /** Null until at least one player is entered — there is no pot before that. */
  readonly result: PotResult | null;
  /**
   * The pot is provisional because an entrant's card is in dispute, for a screen
   * to say so: "some holes have no score yet" is not true of it.
   */
  readonly inDispute: boolean;
  /**
   * The pot is provisional only because a card in it is not RETURNED yet (Golf Product Lead, 22 Dec 2026, Q2): every hole
   * is in, but a counting card is only written down and can still change. For a screen to say what it waits on, and not
   * "some holes have no score yet". Never on a closed round, nor a casual one (nobody signs a casual card).
   */
  readonly cardsNotReturned: boolean;
  /**
   * The same wait on a round of SIDES' stroke-play cards (`PlayerStrokes.bySide`; Golf Product Lead, 24 Dec 2026): every
   * hole is in, and nobody can return a side's card, so the pot is final when the round is closed and the screen says
   * that. Never together with `cardsNotReturned`.
   */
  readonly finalAtTheClose: boolean;
  /**
   * A net pot on a round whose card has no stroke index, or no card (golf ruling, 24 Dec 2026): nobody can say on which hole a stroke
   * falls, so no skin of it is worked, live or completed, and `netSkinsWords` stands where its skins and its money would. REQUIRED:
   * a screen that draws the empty working instead says nobody won a hole. Null for a gross pot, and where the strokes can be given.
   */
  readonly notWorkedOut: GameNotWorkedOut | null;
  readonly transfers: readonly Transfer[];
  readonly nameById: Readonly<Record<string, string>>;
  /** Per-hole detail, so the working is visible rather than asserted. */
  readonly holes: ReadonlyArray<{ hole: number; playerId: string | null; value: number; carried: boolean }>;
}

/**
 * Everything the skins screen needs for one round.
 *
 * Returns a view even when no pot exists yet, so the screen can offer to
 * start one without a separate "does it exist" round-trip.
 */
/**
 * THE SCOPE A POT ON THIS ROUND IS ACTUALLY STORED UNDER.
 *
 * On an eighteen-hole round that is the scope asked for: front, back and all
 * eighteen are three different games. On a NINE-hole round they are one —
 * `scopeRange` plays the card the round has, whichever is named — and yet the
 * key still had the scope in it, so choosing "Front 9" and then "Back 9" on
 * a twilight nine saved two pots over the same holes, each with its own
 * entrants and money, and the first was left behind looking edited.
 *
 * So a nine-hole round's game (per gross/net, per group) lives under whatever
 * scope it was first saved with, or under the round's own (`roundPotKey`)
 * when there is none yet; every reader and writer asks here, and the scope a
 * caller names stops mattering exactly where it stops meaning anything.
 */
export async function potScopeOn(stageId: string, net: boolean, groupKey: string, asked: SkinsScope): Promise<SkinsScope> {
  const stage = await prisma.stage.findUnique({ where: { id: stageId }, select: { holes: true, nine: true, scoringBasis: true } });
  if (!stage || stage.holes !== 9) return asked;
  const existing = await prisma.skinsPot.findFirst({
    where: { stageId, net, groupKey },
    orderBy: { createdAt: "asc" },
    select: { scope: true },
  });
  if (existing && isSkinsScope(existing.scope)) return existing.scope;
  return roundPotKey(stage).scope;
}

/**
 * WHY NET SKINS MAY NOT BE PLAYED ON THIS ROUND, or null (golf ruling, 24 Dec 2026, item 2): its card has its pars and no stroke index.
 * Asked where a pot is started or given something to play for, on a draft and a live tournament alike. A round nobody has chosen a
 * course for, and one with no card at all, are let through: the card may still come, and the working holds the pot until it does.
 */
export async function netSkinsRefusal(stageId: string, reader: CourselessReader): Promise<string | null> {
  const stage = await prisma.stage.findUnique({
    where: { id: stageId },
    select: { eventId: true, holes: true, nine: true, courseId: true, description: true, event: { include: COURSE_REF } },
  });
  if (!stage || (!stage.courseId && courseModeOf(stage.event.courseMode) === "open")) return null;
  const venue = stage.courseId ? await prisma.course.findUnique({ where: { id: stage.courseId } }) : null;
  if (whyNoStrokes(roundCardOf(stage, stage.event, venue)) !== "no-index") return null;
  const stages = await prisma.stage.findMany({ where: { eventId: stage.eventId }, orderBy: { position: "asc" }, select: { id: true, position: true, type: true } });
  return netSkinsRefusedWords({
    round: roundKicker(stage.description, roundLabel(stages, stageId) || "this round"),
    course: courseCalled(stage.event, venue),
    reader,
  });
}

/** One pot, worked out once a draw: the round's line and the settle-up both ask for it. An action works it out afresh. */
const skinsPotThisDraw = cache((eventId: string, stageId: string, net: boolean, scope: SkinsScope, groupKey: string) =>
  readSkinsPot(eventId, stageId, net, scope, groupKey),
);

export async function skinsPotFor(
  eventId: string,
  stageId: string,
  /** Which game: gross for the low handicaps, net so everybody has a chance.
   *  A club commonly runs both on the same night, so they are separate pots
   *  with separate entrants and separate money. */
  net: boolean,
  /**
   * And over which holes: the front nine, the back nine, or all of them.
   *
   * Required rather than defaulted, because a default would read the wrong
   * game's money without complaining. A league night has four pots on one
   * round and only the pair (net, scope) tells them apart.
   */
  scope: SkinsScope,
  /**
   * And whose: "" for the field's pot, or a group / side-bet name.
   *
   * REQUIRED, and the default it replaces is the whole reason this argument
   * has to be. `scope` above is required for exactly this stated reason —
   * "a default would read the wrong game's money without complaining" — and
   * `groupKey` was added with a default anyway.
   *
   * Every one of the four callers then forgot it. Each enumerated the pots on
   * a round, including group ones, and re-read each row without a groupKey,
   * so all of them resolved to the FIELD's pot: the club's money counted once
   * per group pot, and every fourball's and side bet's money silently gone.
   * The settle-up, the season table, the week sheet and Prizes were all wrong
   * in the same way, and the ledger's own zero-sum check could not see it
   * because a doubled figure still sums to zero.
   *
   * A guard you must remember to pass is a guard that will be forgotten. This
   * one is now the compiler's to remember.
   */
  groupKey: string,
): Promise<SkinsPotView | null> {
  return skinsPotThisDraw(eventId, stageId, net, scope, groupKey);
}

/** `skinsPotFor`, read and worked out. */
async function readSkinsPot(eventId: string, stageId: string, net: boolean, scope: SkinsScope, groupKey: string): Promise<SkinsPotView | null> {
  // The scope the game is stored under — on a nine-hole round, not
  // necessarily the one asked for. See `potScopeOn`.
  const storedAs = await potScopeOn(stageId, net, groupKey, scope);
  const [pot, stage, event] = await Promise.all([
    prisma.skinsPot.findUnique({
      where: { stageId_net_scope_groupKey: { stageId, net, scope: storedAs, groupKey } },
      include: { entrants: true },
    }),
    prisma.stage.findUnique({
      where: { id: stageId },
      // `courseId`, because a league rotates venues. Without it the pot was
      // always scored against the EVENT's card — see the resolution below.
      // `teeId` for the same reason one level along: the card came from the
      // round and the RATING it is priced against came from the tournament, so
      // net skins on an away round paid on the home club's slope.
      // `format` and `handicapAllowance` because the strokes this pot pays on
      // are the ones on the player's CARD, which is the Course Handicap after
      // the round's allowance — see the note at the `playSkins` call below.
      select: {
        id: true,
        eventId: true,
        holes: true,
        teeSheet: true,
        courseId: true,
        teeId: true,
        nine: true,
        format: true,
        handicapAllowance: true,
        type: true,
        scoringBasis: true,
        // The committee's "this round is finished" — releases a pot held for
        // an entrant who never teed off. See `waitingToStart`.
        closedAt: true,
      },
    }),
    prisma.event.findUnique({ where: { id: eventId }, include: COURSE_REF }),
  ]);
  if (!stage || stage.eventId !== eventId || !event) return null;

  const [players, cards, tees] = await Promise.all([
    prisma.player.findMany({
      /**
       * EVERY entry, not only the confirmed ones.
       *
       * This filtered to `status: "confirmed"`, so a player who paid into the
       * pot and was later withdrawn disappeared from it entirely — their
       * stake with them. The pot shrank by £20 after the money had been
       * handed over: the Prizes screen printed "2 × £20.00 = £20.00", listed
       * the withdrawn entrant as "—" because no name could be found for them,
       * and the player who won every skin took nothing, because the pot they
       * won was one stake short. The player's own money card still said £40,
       * so the app disagreed with itself about a sum of cash.
       *
       * A stake is paid or it is not. Withdrawing from a tournament is not a
       * refund — CLAUDE.md rule 7 says this app records money rather than
       * moving it, which makes the record the only thing there is, and a
       * record that quietly drops a payment is worse than no record.
       *
       * `status` comes back so the two questions stay separate below: whose
       * money is in the pot, and who is still in the field to be offered one.
       */
      where: { eventId },
      /**
       * `teeId`, NOT `preferredTee`.
       *
       * They are different columns: `teeId` is the set this entry plays from,
       * a relation; `preferredTee` is free text a golfer typed at
       * registration ("white", "the blues"). This selected the text and
       * passed it where an id was wanted, into a map keyed by id — so it
       * never matched, every entrant silently fell back to the round's tees,
       * and net skins paid out on the wrong Course Handicap for anyone
       * assigned a different set. The same name-for-an-id fault that had a
       * tournament scoring against another course's stroke index.
       */
      select: { ...FIELD_PLAYER, name: true, status: true },
      orderBy: { seed: "asc" },
    }),
    // Every table this round's cards can be in — see `roundStrokes`, which
    // holds the three sources and the reasoning that used to live below.
    roundStrokes(eventId, stageId),
    prisma.tee.findMany({
      where: { course: playedOnBy(eventId) },
      include: TEE_CARD,
      orderBy: [{ position: "asc" }],
    }),
  ]);

  // The scope now comes from the CALLER, because it is part of which pot was
  // asked for rather than something read back off whichever row turned up.
  // Deriving it from the row was safe only while one row could exist per
  // (stage, net); with four games on a round it would answer about the wrong
  // one. The stored value is still checked, so a bad row cannot widen a nine
  // into an eighteen.
  const stored = pot && isSkinsScope(pot.scope) ? pot.scope : scope;
  const { from, to } = scopeRange(stored, stage.holes);

  /**
   * The card THIS ROUND was played on, not the event's.
   *
   * `Stage.courseId` is what the venue library exists for, and this file never
   * read it: a summer league playing week one at home and week three at
   * another course settled week three's pot against the home card. Course A's
   * stroke index 1 may be course B's 12, so the shot lands on the wrong hole
   * and somebody is paid for a skin they did not win — while the leaderboard
   * beside it, which DOES read `Stage.courseId`, shows the right answer.
   *
   * `loadEventState` records this exact bug class as already found once:
   * "`courseForRound` had zero callers — so every round of a two-course
   * tournament was scored against round one's par and stroke index." That fix
   * landed on the board and not on the money.
   */
  const roundCourse = stage.courseId
    ? await prisma.course.findUnique({ where: { id: stage.courseId } })
    : null;

  /**
   * The card the ROUND was played on, before the pot's scope narrows it again.
   *
   * `Stage.nine` was selected in the query above and never read. On a nine-hole
   * round `scopeRange` returns holes 0..9 whatever the scope, so a round played
   * on the BACK nine was priced off the FRONT nine's stroke index: the strokes
   * landed on the wrong holes, a different player won the skin, and the money
   * moved to them. `/live` shows the correct winner the whole time, because the
   * board resolves the card properly — so the two disagreed and only the pot
   * paid out.
   *
   * `roundCard` (course-resolution.ts) is the one sanctioned way to a round's
   * card, narrowed to the holes it was played on; this file was not among
   * those calling it.
   */
  const roundCard = roundCardOf(stage, event, roundCourse);

  /**
   * NET SKINS ARE NOT WORKED OFF A CARD THAT CANNOT SAY WHERE A STROKE FALLS (golf ruling, 24 Dec 2026, item 2 and A4). Eighteen
   * noughts ranked are 1 to 18 in hole order, and no index at all is an 18 on every hole: either pays somebody the Rules do not. So the
   * whole round's card is asked, whichever nine the pot is over, and closing the round does not end the wait. Completing it does, and
   * every stake goes back. A tournament completed before the day keeps the pot it was paid on.
   */
  const why = net && !completedBefore(event, BOARDS_NEED_AN_INDEX_FROM) ? whyNoStrokes(roundCard) : null;
  const notWorkedOut = why && { why, course: courseCalled(event, roundCourse), over: isFinished(event.status) };

  /**
   * Ranked 1..N for the holes actually being played.
   *
   * A slice of an eighteen-hole index still carries 1..18 values — the front
   * nine of a normal card is 1,3,5,…,17 — while the allocation compares them
   * against 1..9. See rankStrokeIndex for what that did to the pot.
   */
  const roundStrokeIndex = roundCard.strokeIndex;
  const strokeIndex = rankStrokeIndex(roundStrokeIndex.slice(from, to));

  const parse = (s: string): (number | null)[] => {
    try {
      return JSON.parse(s) as (number | null)[];
    } catch {
      return [];
    }
  };
  const strokesBy = new Map(cards.map((c) => [c.playerId, parse(c.strokes)]));
  const marksBy = new Map(cards.map((c) => [c.playerId, c.pickUpMarks]));

  const returned = (id: string) => (strokesBy.get(id) ?? []).some((s) => s != null);

  /**
   * WHO THIS POT CAN EVEN CONTAIN.
   *
   * The field for the club's pot; just the fourball for a group's. A group
   * pot offering all forty names is forty names to scroll past to find your
   * own three playing partners, and the wrong tick is somebody in a game they
   * never agreed to.
   *
   * Taken from the published tee sheet, which is the only record of who is
   * playing with whom. A groupKey that matches no current group falls back to
   * the whole field rather than to nobody — a redrawn sheet must not make an
   * existing pot unmanageable.
   */
  const groupIds = (() => {
    if (!groupKey) return null;
    const sheet = parseTeeSheet(stage.teeSheet ?? "");
    const g = sheet?.groups.find((x) => x.name === groupKey);
    return g && g.playerIds.length > 0 ? new Set(g.playerIds) : null;
  })();
  /**
   * Who may still be OFFERED the pot — the field, as it stands.
   *
   * Separate from whose stake is in it. A withdrawn player is not asked to
   * join anything; a withdrawn player who already paid keeps their money in.
   */
  const inField = players.filter((p) => p.status === "confirmed");
  const offered = groupIds ? inField.filter((p) => groupIds.has(p.id)) : inField;

  // Confirmed only. `pendingIds` is the asked-but-not-paid half, and the two
  // must not be added together anywhere: one is money and one is an intention.
  const entrantIds = (pot?.entrants ?? []).filter((e) => e.confirmed).map((e) => e.playerId);
  const pendingIds = (pot?.entrants ?? []).filter((e) => !e.confirmed).map((e) => e.playerId);
  const nameById = { [THE_POT]: THE_POT_NAME, ...Object.fromEntries(players.map((p) => [p.id, p.name])) };

  /**
   * Whose money is in. Someone can play the round and stay out of the pot,
   * which is exactly why entrants are stored rather than inferred — and
   * someone can pay in and then not play, which is why this reads the whole
   * field rather than only the players still in it.
   *
   * A withdrawn entrant keeps their STAKE in the prize. Their CARD is another
   * question, asked of `aLeaversCardCounts` below (`countedCard`): one never
   * finished is no card.
   */
  const inPot = players.filter((p) => entrantIds.includes(p.id));
  const holeCount = to - from;
  /** 9 or 18, never anything else — the round's own length, not the pot's. */
  const roundHoles = holesPlayed(stage.holes);

  /**
   * THE CARD THIS POT PLAYS FOR EACH ENTRANT (5 Dec 2026, s.1; Golf Product Lead, 22 Dec 2026, Q1): their card for this
   * round, or NO CARD for a leaver whose card does not count (`aLeaversCardCounts`: withdrawn with a hole of the round
   * blank). The card level comes first: asked before `playSkins`, before the holes still out and before the returned-card
   * rule alike, so such a card neither wins a hole, nor holds one open, nor waits to be signed. The stake stays.
   */
  const countedCard = (p: { id: string; status: string }): (number | null)[] => {
    const card = strokesBy.get(p.id) ?? [];
    return aLeaversCardCounts(p.status, card, roundHoles) ? card : [];
  };

  /**
   * A real Course Handicap, not the Index off the player row.
   *
   * `Player.handicap` is a Handicap Index — a portable number that means
   * nothing until it is put against a set of tees. Passing it straight in
   * charged everyone the same strokes whatever they played off, and got the
   * nine-hole case wrong twice over: an eighteen-hole Index allocated across
   * nine holes gives roughly double the strokes a nine-hole competition
   * should. `courseHandicapMap` is the conversion the stroke-play board,
   * the team scoring and the regrouper already share — it converts the Index
   * AND the tee to the holes being played, once each.
   */
  // Net skins are paid on these strokes, so a flight playing off a different
  // set has to be priced off that set.
  const flightTee = await flightTeeByPlayer(eventId);
  /**
   * THE ROUND'S OWN TEES, WHICH IS MONEY.
   *
   * This resolved the set through `teeSetupFor` — one `Event.defaultTeeId` for
   * the whole tournament — and built its ratings without `courseId`, so on an
   * away round net skins were paid on the HOME club's slope and course rating
   * while the board that names the winners priced the same cards off the away
   * club's. Skins are won outright and one differing stroke flips a hole and
   * carries onward, so that is not a rounding difference in a total, it is a
   * different player holding the pot.
   *
   * `roundCourseHandicaps` walks round then event then the first set on the
   * course being played, exactly as `loadEventState` does, and carries each
   * tee's `courseId` so a stored `Player.teeId` from another venue is stepped
   * past rather than honoured.
   *
   * THE HOLE COUNT IS THE ROUND'S, NOT THE POT'S, and that is a separate fix
   * this must not undo. It passed the pot's, so a front-nine pot on an
   * eighteen-hole round computed a nine-hole Course Handicap here — while the
   * FROZEN round handicap, which overrides it a few lines below, is an
   * eighteen-hole number (see `freezeRoundHandicaps`, which converts on
   * `stage.holes`). Two different bases feeding one comparison, and whichever
   * won decided how much money moved. Both are the round's basis now, and the
   * conversion to the pot's holes happens once, below, where it can be reasoned
   * about — so `roundHoles` is passed explicitly rather than left to the stage.
   */
  const courseHcp = roundCourseHandicaps({
    tees,
    players: inPot.map((p) => ({
      id: p.id,
      handicap: p.handicap,
      handicapType: p.handicapType,
      teeId: p.teeId,
      gender: p.gender,
    })),
    // The FIELD's lowest par, not the pot's (Rule 6.2b): a pot of players all
    // off the longer par would otherwise give none of them the stroke the
    // board gives every one, and a skin is won hole by hole.
    field: players
      .filter((p) => p.status === "confirmed")
      .map((p) => ({ id: p.id, handicap: p.handicap, handicapType: p.handicapType, teeId: p.teeId, gender: p.gender })),
    flightTeeOf: flightTee,
    stage,
    event,
    holes: roundHoles,
  });

  /**
   * What this ROUND says each player plays off.
   *
   * `round-handicap.ts` names the requirement this file missed: "Net match
   * play, the team engines and the net importer each convert their own
   * handicaps, so each of them needs this too — otherwise an organizer sets an
   * override and one round type quietly ignores it, which is worse than not
   * offering the control at all." Skins is the fourth such path, and it was
   * the one that did not comply.
   *
   * Two failures, both with money on them. An organizer giving a visitor a
   * round override saw the leaderboard price his card off it and the pot price
   * the identical card off the roster — he lost skins on holes he had a stroke
   * on. And because the FROZEN value was equally unread, editing a roster
   * index a week later re-computed a settled pot: different winners, a
   * different transfers list, for money already handed over in the bar. That
   * is verbatim what the freeze exists to prevent.
   */
  const round = await roundHandicapRows(eventId, stageId);

  /**
   * The strokes a player actually receives on THIS POT'S holes.
   *
   * A round handicap describes the whole round. A front- or back-nine pot
   * covers half of it, and the stroke index handed to `playSkins` has been
   * re-ranked 1..9 for those holes — so passing the round's number unchanged
   * allocated an eighteen-hole handicap across nine holes. A 14 received
   * fourteen strokes over nine, roughly double what he was owed, and the pot
   * paid out on it.
   *
   * Counted rather than halved. Halving looks right and is wrong on one of the
   * two nines whenever the handicap is odd: a 15 receives strokes on stroke
   * indexes 1..15, which on a standard card is eight holes out on the front
   * and seven on the back, and `Math.round(15 / 2)` is eight for both. Asking
   * the app's own allocator how many strokes land on each of these specific
   * holes is exact for any handicap and any stroke-index layout, including a
   * course whose odd indexes are on the back nine.
   *
   * The count is then correct to hand back as a handicap, because allocating
   * `k` strokes over the re-ranked 1..9 lands them on the `k` lowest original
   * indexes among those holes — the same set the full round would have given.
   */
  const potHoleIndexes = roundStrokeIndex.slice(from, to);
  const strokesForPot = (roundHandicap: number): number => {
    if (holeCount === roundHoles) return roundHandicap;
    return potHoleIndexes.reduce(
      (sum, si) => sum + holeStrokesReceived(roundHandicap, si, roundHoles),
      0,
    );
  };

  /**
   * THE ROUND'S ALLOWANCE, BECAUSE NET SKINS ARE PAID ON THE STROKES ON THE
   * CARD. Ajay's ruling, 2026-09-21: "just go with the standard way golf clubs
   * do."
   *
   * WHS runs Handicap Index -> Course Handicap -> (allowance) -> PLAYING
   * handicap, and the Playing Handicap is the number written on the scorecard —
   * the one figure a player plays off for that round. A club running a medal
   * with a skins pot alongside it does not compute a second handicap for the
   * skins; the strokes are the strokes on the card.
   *
   * This applied none, so the pot paid on the Course Handicap while the public
   * board — `skinsBoard`, through `strokeHandicapResolver`, whose last line is
   * `playingHandicapFrom` — showed the Playing Handicap. Measured on a
   * two-venue fixture with players on 12 and 20 at slope 105: Course 7 and 15,
   * Playing 7 and 14, so the gap shrank from 8 to 7 and hole 15 changed hands.
   * Skins are won OUTRIGHT and carry onward, so that is not a total shaded by a
   * stroke — it is a different player holding the pot from the one the club's
   * own board named. CLAUDE.md records this exact pair diverging once before.
   *
   * THE ORDER IS THE SAME ORDER `strokeHandicapResolver` USES, and it matters:
   *
   *   1  Course Handicap, off this round's tees and hole count
   *   2  `roundHandicapOf` — the committee's override or the frozen value,
   *      which `resolveRoundHandicap` deliberately resolves at COURSE handicap
   *      level so that the allowance still applies on top of it
   *   3  the allowance, giving the Playing Handicap
   *   4  `strokesForPot`, narrowing to the holes this pot actually covers
   *
   * Putting 3 before 4 is what makes a front-nine pot pay on the strokes the
   * player receives over those nine holes rather than on a re-derived number.
   *
   * NOT MERGED with the board's resolver, per `pin-two-readers-dont-merge-them`:
   * two readers that agree by construction agree whether or not they are right.
   * They are pinned to AGREE by
   * `every-reader-prices-the-away-round.audit.test.ts`, whose divergence test
   * became that agreement assertion when this landed.
   */
  /**
   * IS THE ROUND CLOSED: the committee closed it, or the event completed.
   * The one answer `waitingToStart` already asked, and what `expenses.ts` feeds
   * `roundMoneyIsFinal` as `roundComplete`. Once it is, a blank hole is no
   * score (a pick-up or no return) and the pot may settle; while it is open a
   * blank is "not yet" and the pot stays provisional.
   */
  const roundClosed = skinsRoundClosed(stage, event);

  const playingOff = (p: (typeof inPot)[number]): number =>
    playingHandicapInRound(stage, round.get(p.id), {
      whole: courseHcp.get(p.id) ?? p.handicap,
      exact: courseHcp.exact(p.id) ?? p.handicap,
      parStrokes: courseHcp.parStrokes(p.id),
    });

  /**
   * A STABLEFORD PICK-UP IS NO SCORE HERE, on either table (Golf Pro, 6 and 8 Dec 2026). It is
   * recorded as net double bogey (`stablefordPickUp`) so the card is complete,
   * but that is a handicap figure and not a score played: left in, it halved
   * a skin with somebody who really holed out at it and beat a worse score.
   * And a hole HOLED in that same figure is a score and can win (A063): what the
   * scorer said decides, and only a hole nothing was said about is read from its
   * figure (`pickedUpHoles`). Over the whole round, before the pot's holes are
   * cut out.
   */
  const table = pointsTableOf(stage.scoringBasis, stage.format);
  const cardFor = (p: (typeof inPot)[number]): (number | null)[] => {
    // No card is read, so no hole is won or carried and nobody has a skin.
    if (notWorkedOut) return [];
    // The leaver rule first, on the card as returned: a recorded pick-up is a score, so it leaves no hole blank.
    const full = countedCard(p);
    if (full.length === 0) return [];
    if (!table) return full.slice(from, to);
    const up = pickedUpHoles(full, roundCard.pars, roundStrokeIndex, playingOff(p), roundHoles, storedPickUpMarks(marksBy.get(p.id), roundHoles), table);
    return full.map((s, i) => (up[i] ? null : s)).slice(from, to);
  };

  /**
   * Holes at least one entrant has still to return — `holesUnplayedIn`, which
   * carries the reasoning.
   *
   * This asked whether ANY entrant had a score on a hole, so fifteen finished
   * cards made all eighteen read as played and the pot settled while the
   * sixteenth player was on the 12th tee.
   */
  /**
   * AND AN ENTRANT STILL TO COME HOLDS IT TOO (2026-10-08).
   *
   * `holesUnplayedIn` lets an entrant with no card at all through: a round that
   * files ONE card for the side leaves most entrants without one of their own,
   * and a card that never comes would hold the pot for ever. But an entrant
   * going out later can halve the skin somebody already holds. Found with a
   * field in two waves — a morning birdie on the 1st read "You're owed $70.00"
   * over four "Mark settled" buttons for players still in the clubhouse.
   *
   * WHO IS STILL TO COME IS `roundFieldFor`'S ANSWER, the one the derived pots
   * and the round's own card ask (11 Dec 2026, T3). This asked a rule of its
   * own — everybody with no card, unless the side keeps one — so a player
   * marked out that week, one a cut had left behind, or a conceded match held a
   * skins pot beside a birdie pot that had paid.
   *
   * A withdrawn entrant does not hold it (their stake stays, see above), and
   * the committee closing the round — or the tournament — releases it, which
   * is the answer for a no-show.
   */
  const somebodyNotStarted = inPot.some(
    (p) => p.status === "confirmed" && !(strokesBy.get(p.id) ?? []).slice(from, to).some((s) => s != null),
  );
  const state = !roundClosed && somebodyNotStarted ? await loadEventState(eventId) : null;
  const field = state ? await roundFieldFor(state, eventId, stageId, cards) : null;
  const waitingToStart =
    !!field && anyNotStarted(inPot.map((p) => p.id).filter((id) => field.has(id)), stageId, cards, { from, to });
  /**
   * AND AN ENTRANT'S CARD IN DISPUTE HOLDS IT (11 Dec 2026). Every hole can have
   * a score and the amount still change, because somebody says one of them is
   * wrong: the pot read final and said who pays whom while the committee was
   * still to settle it. Any entrant's, a withdrawn one included: their card
   * still counts here. The close releases it, as it does a blank.
   */
  const inDispute = !roundClosed && cards.some((c) => c.disputed && entrantIds.includes(c.playerId));
  // A closed round has no hole still to come: a blank is a pick-up, so the pot settles.
  const unplayed = roundClosed
    ? 0
    : waitingToStart
      ? holeCount
      : holesUnplayedIn(
          inPot.map((p) => countedCard(p).slice(from, to)),
          holeCount,
        );

  /**
   * AND EVERY COUNTING CARD IS RETURNED (Golf Product Lead, 22 Dec 2026, Q2): ONE finality rule for all round money,
   * `cardHoldsTheMoney`. An entrant's card with a score on this pot's holes that is only written down can still change,
   * so the pot is provisional until it is signed or approved, or the round is closed (which releases it, as above). A
   * card the leaver rule drops is no card and waits for nothing. A casual round is exempt: nobody signs its cards, so
   * there every hole in is final, as the 11 Dec rule has it. "Open pays what the close pays" still holds: once every
   * counting card is returned, this is the pot the close would pay. A side's stroke-play card is returned by the close
   * alone (`PlayerStrokes.bySide`), so a pot on one, the club's or a group's, waits for it.
   */
  const cardBy = new Map(cards.map((c) => [c.playerId, c]));
  const cardsSigned = signsCards(event.shape);
  const holdingThePot = roundClosed
    ? []
    : inPot.filter(
        (p) =>
          countedCard(p).slice(from, to).some((s) => s != null) &&
          cardHoldsTheMoney({ returned: cardBy.get(p.id)?.returned ?? false, cardsSigned }),
      );
  const waitsOnCards = holdingThePot.length > 0;
  const waitsOnASide = holdingThePot.some((p) => cardBy.get(p.id)?.bySide === true);

  /**
   * EVERY HOLE IS ANSWERED (11 Dec 2026): the round is closed, or every entrant has recorded every hole. A recorded
   * pick-up is an answer, so a hole it leaves one finisher on is won and one it leaves nobody on carries, NOW and not
   * at the close: a pot that reads final must already be the pot the close pays. A partner with no card of his own has
   * answered nothing; somebody the round is not waiting for (`field`) has nothing to answer.
   * `matrix-skins-final-is-the-close.test.ts`.
   */
  const everyHoleAnswered = roundClosed || (unplayed === 0 && (!somebodyNotStarted || !!field));

  const outcome = playSkins(
    inPot.map((p) => ({
      playerId: p.id,
      strokes: cardFor(p),
      // Falls back to the Index only when the course has no tees on file at
      // all, which is the old behaviour and the best available guess.
      // Steps 2 and 3, and the strokes for tees of a higher par (Rule 6.2b):
      // a skin is won on net strokes.
      courseHandicap: strokesForPot(playingOff(p)),
    })),
    holeCount,
    { net, strokeIndex, settled: everyHoleAnswered },
  );

  const result =
    inPot.length > 0
      ? skinsPot(outcome, pot?.buyInCents ?? 0, inPot.map((p) => p.id), unplayed, inDispute || waitsOnCards || (notWorkedOut !== null && !notWorkedOut.over))
      : null;

  return {
    potId: pot?.id ?? null,
    buyInCents: pot?.buyInCents ?? 0,
    stakeNote: pot?.stakeNote ?? "",
    net,
    scope: storedAs,
    // So the card can stop asking "which holes" of a round that has only nine.
    roundHoles: stage.holes,
    entrantIds,
    stakesKept: stakesKept(entrantIds, offered.map((p) => p.id), players),
    pendingIds,
    field: offered.map((p) => ({ id: p.id, name: p.name, playing: returned(p.id) })),
    result,
    inDispute: !!result && inDispute,
    // Only when that is ALL it waits on: a hole really blank, or a dispute, is said in its own words.
    cardsNotReturned: !!result && !notWorkedOut && !inDispute && unplayed === 0 && waitsOnCards && !waitsOnASide,
    finalAtTheClose: !!result && !notWorkedOut && !inDispute && unplayed === 0 && waitsOnASide,
    notWorkedOut,
    // No settle-up list while the pot can still change. A skin carries, so one
    // unplayed hole can move the whole pot — a "X pays Y £Z" list offered before
    // every hole is in invites a handover that the last group then overturns
    // (the bug the provisional flag was added for). The "Settling up" block gates
    // on transfers.length, so an empty list hides it while the provisional
    // warning and the skins so far stay, with no amount beside them. A pot nobody has won is handed back at the close and not before.
    transfers: result && !result.provisional && (stage.closedAt || result.shares.some((s) => s.netCents !== 0)) ? settle(combinedBalances([...result.shares], stakesInHand({ groupKey, entryMode: "opt-in", casual: isMatch(event.shape), corrected: !completedBefore(event, SIDE_GAME_RULES_FROM), stakeCents: pot?.buyInCents ?? 0, ticked: entrantIds }))) : [],
    nameById,
    holes: outcome.holes.map((h) => ({
      hole: h.hole + from,
      playerId: h.playerId,
      value: h.value,
      carried: h.carried,
    })),
  };
}

export interface SkinsSeasonRow {
  playerId: string;
  name: string;
  netCents: number;
  weeksPlayed: number;
}

/**
 * Where everybody stands across the season's skins.
 *
 * A league plays weekly and settles weekly, so this is a record of what
 * happened rather than a debt: the money has already changed hands each week.
 * It answers the question a league actually asks in the bar — who is up on
 * the year — and nothing more.
 *
 * Summed from each week's own result rather than recomputed from scratch, so
 * a week already settled cannot change because a later one was played.
 */
export async function skinsSeasonFor(eventId: string): Promise<SkinsSeasonRow[]> {
  return (await skinsSeasonSaid(eventId)).rows;
}

/**
 * THE SEASON'S SKINS, AND WHICH WEEKS IT HAS LEFT OUT FOR WANT OF A CLOSE (row M13). A week with every hole in whose pot waits
 * only for the round to be closed is in no total below, and the table said nothing of it: `notCounted` is the one line that
 * does ("Not counted yet: Week 3 and Week 5. They are not closed."), or "" when no such week is left out. Words only: the
 * totals are the settled weeks', exactly as before. The rounds are read for their numbers only when a week is left out.
 */
export async function skinsSeasonSaid(eventId: string): Promise<{ rows: SkinsSeasonRow[]; notCounted: string }> {
  const pots = await prisma.skinsPot.findMany({
    // THE CLUB'S POTS ONLY.
    //
    // A season table is the club's standing, so a private bet between four
    // friends does not belong in it — and the fourball that plays for £20 a
    // week would otherwise top the club's season table on money nobody else
    // was invited to play for.
    //
    // The filter is also what stops the arithmetic being wrong: this
    // enumerated EVERY pot on the round and then re-read the field's one for
    // each, so a round with two group pots counted the club's three times.
    where: { eventId, groupKey: "" },
    // The scope too: a league night runs four pots on one round, and reading
    // (stageId, net) alone asked for the same one twice and missed the rest —
    // which for a season total is money that never appears.
    select: { stageId: true, net: true, scope: true },
  });
  if (pots.length === 0) return { rows: [], notCounted: "" };

  const weeks = await Promise.all(
    pots.map((p) =>
      skinsPotFor(eventId, p.stageId, p.net, isSkinsScope(p.scope) ? p.scope : "full", ""),
    ),
  );
  // Settled weeks only. A season total is presented as a record already settled
  // on the night, so a week whose round is still in play must not be folded in:
  // skins carry, and one unplayed hole can move the whole pot, so a provisional
  // week's shares are still changeable. Same gate the per-round sink uses
  // (gameNets skips a provisional pot); without it a mid-round league night
  // shows "+£30 over 3 weeks" that can finish square. weeksPlayed counts only
  // settled weeks too, for the same reason.
  const results = weeks
    // Nor one that could not be worked out, live or completed: it was no week of skins (golf ruling, 24 Dec 2026).
    .filter((w): w is SkinsPotView => !!w && !!w.result && !w.result.provisional && !w.notWorkedOut)
    .map((w) => w.result!);
  const nameById: Readonly<Record<string, string>> = weeks.find((w) => w)?.nameById ?? {};

  const totals = new Map<string, { netCents: number; weeksPlayed: number }>();
  for (const week of results) {
    for (const s of week.shares) {
      const t = totals.get(s.playerId) ?? { netCents: 0, weeksPlayed: 0 };
      t.netCents += s.netCents;
      t.weeksPlayed += 1;
      totals.set(s.playerId, t);
    }
  }

  const rows = [...totals.entries()]
    .map(([playerId, t]) => ({ playerId, name: nameById[playerId] ?? "—", ...t }))
    .sort((a, b) => b.netCents - a.netCents || a.name.localeCompare(b.name));

  const leftOut = pots.filter((_, i) => {
    const week = weeks[i];
    return !!week && !!week.result?.provisional && !week.notWorkedOut && waitsForTheClose(week);
  });
  if (leftOut.length === 0) return { rows, notCounted: "" };
  const [event, stages] = await Promise.all([
    prisma.event.findUnique({ where: { id: eventId }, select: { playKind: true, leaguePoints: true, attendanceMode: true } }),
    prisma.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, type: true, position: true } }),
  ]);
  const numbers = leftOut.map((p) => roundNumber(stages, p.stageId)).filter((n) => n > 0);
  return { rows, notCounted: notCountedYet(roundWordFor(stages, !!event && leagueOf(event)), numbers) };
}
