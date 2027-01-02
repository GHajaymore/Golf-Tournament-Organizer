"use server";
import { myPlayerIds } from "@/lib/services/me";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { parseTeeSheet } from "@/lib/domain/tee-sheet";
import { getSession } from "@/lib/auth";
import { CARD_SIDE_GAMES, paysWhen } from "@/lib/domain/money-layout";
import { perPlayerPotRefusal } from "@/lib/domain/shared-ball";
import { MAX_EXPENSE_CENTS } from "@/lib/domain/expenses";
import { agreedPeopleUnder, requirePotAccess, type GameChange } from "@/lib/services/game-access";
import {
  NAME_TAKEN, NOT_IN_THIS_GAME, UNCLEAR_GAME_PRESS, alreadyHas, gamePressOf, groupNameIsTheirs, judgeStake, nameHeldByAGame, sameStart, sideGameLabel, stakeRefusal, stakeSent,
  type GamePress, type WhereToChange,
} from "@/lib/domain/game-press";
import { consentRefusal, isUniqueViolation, stakeFromTheFieldRefusal, whereToChange, whoMayBeNamed } from "@/lib/services/game-people";
import type { ScopeLock } from "@/lib/domain/tournament-status";
import { archiveRefusalFor } from "@/lib/services/club-archive";
import { groupOfGame, potAudience } from "@/lib/domain/pot-audience";
import { STAKE_NOTE_MAX } from "@/lib/domain/quick-match";
import { namesTouched, shownLists, type PotPress } from "@/lib/domain/who-is-in";
import { logAudit } from "@/lib/services/action-shared";
import { refuseIfLocked } from "@/lib/services/tournament-status";
import { isHeadToHead } from "@/lib/stage-types";
import { money } from "@/lib/domain/money-format";
import { oneId } from "@/lib/domain/one-id";
import { isMatch } from "@/lib/tournament-shape";
import { currencyForEvent } from "@/lib/services/organization";
import { enteredCardCount } from "@/lib/services/round-cards";
import { gameHasStarted } from "@/lib/services/playing-history";
import { GAME_HAS_STARTED } from "@/lib/domain/pot-entry";

/**
 * The side bets the cards settle: low gross, low net, birdies, eagles, Nassau.
 *
 * Note what is missing on purpose — there is no "set the winner" action. These
 * are DERIVED, so a winner comes from the scores and nothing else; an action
 * that let one be typed would let a stored result contradict the cards it was
 * supposed to come from. All anyone decides is that the bet exists, what it
 * costs, and who is in.
 *
 * WHO decides is `requirePotAccess`, the same reader the skins pot uses. The
 * organizer runs the tournament's money; a fourball runs its own. Two players
 * agreeing a bet on the first tee should not have to find the organizer, and
 * until this shared the skins rule they did — a group could run its own skins
 * and not its own birdie pot, which was the same money under two rules.
 *
 * Every write is audited. Records money, never moves it.
 */

export interface SideGameResult {
  ok: boolean;
  error?: string;
  /** The game a press made or changed, or the one standing that a start found was its own (rule 4). */
  id?: string;
  /** A start over a standing game: the room this person has its box in, as a link (the lock's `WayOut` shape). */
  where?: WhereToChange;
  /** A refusal from the money lock: the lock, for the screen to draw. */
  lock?: ScopeLock;
  /** A stake box refused under rule 2: what the club holds now, for the box to take as the figure now seen. */
  changed?: { buyInCents: number; stakeNote: string };
}

/** The signed-in caller's display name, for the audit trail. */
async function actorName(): Promise<string> {
  const session = await getSession();
  return session?.name || session?.email || "";
}

/**
 * One game, and the proof that this caller may write it.
 *
 * The row is fetched by id ALONE, because the question `requirePotAccess`
 * answers needs the game's own stage and group key — facts from the database,
 * not a claim from the caller, who over HTTP will send whatever they like.
 * Scoping the query to a claimed event first would ask the wrong question.
 *
 * The ownership check is INSIDE this function rather than left to each caller.
 * Three actions need it, and a check you must remember to write after every
 * lookup is a check that will eventually be missed — the difference between
 * this and a plain `gameById` is that forgetting is no longer possible.
 *
 * A refusal comes back as a RESULT, not a throw. "That fourball is not yours"
 * is an ordinary thing to tell a player, and the screens already know how to
 * show `{ ok: false, error }`; thrown, it reached the browser as a crash.
 *
 * A game that does not exist and a game that is somebody else's give the same
 * message on purpose. Telling a stranger that a game exists but is not theirs
 * is itself a disclosure.
 */
type GameAccess =
  | {
      ok: true;
      game: { id: string; kind: string; stageId: string; groupKey: string; agreedWith: string[] };
      eventId: string;
      /**
       * Carried through from `requirePotAccess`: who is asking, and whether
       * they are staff. The entrant setter needs both to bound an ad-hoc list,
       * and this wrapper used to drop them on the floor.
       */
      isStaff: boolean;
      playerId: string | null;
      group: readonly string[] | null;
    }
  | { ok: false; error: string };

const NOT_YOURS = "That side game isn't in this tournament.";

async function requireGameAccess(sideGameId: string, changes: GameChange): Promise<GameAccess> {
  const game = await prisma.sideGame.findUnique({
    where: { id: sideGameId },
    select: { id: true, kind: true, eventId: true, stageId: true, groupKey: true, agreedWith: true },
  });
  if (!game) return { ok: false, error: NOT_YOURS };

  // The refusal is carried out rather than thrown, so a player told "that
  // fourball is not yours" gets a sentence instead of a crashed screen.
  const access = await requirePotAccess(game.stageId, game.groupKey, { games: [game], changes });
  if (!access.ok) return { ok: false, error: access.error };
  if (game.eventId !== access.eventId) return { ok: false, error: NOT_YOURS };

  return {
    ok: true,
    game,
    eventId: access.eventId,
    isStaff: access.isStaff,
    playerId: access.playerId,
    group: access.group,
  };
}


/**
 * A Nassau and a match bet are wagers BETWEEN two sides rather than pots, so
 * neither is in DERIVED_KINDS — but both are stored as side games and both
 * have to be settable here.
 */
// The side games a round's cards or matches settle — from the one table that
// also says when each pays (`SIDE_GAME_PAYS`), so a kind offered here is a kind
// the settle-up knows how to wait for.
const KINDS: readonly string[] = CARD_SIDE_GAMES;

/** The ones settled by the match rather than out of a pot: they pay as each bet is decided. */
const MATCH_BETS = new Set(KINDS.filter((k) => paysWhen(k) === "as-each-bet-is-decided"));

/**
 * START, OR CHANGE WHAT IT IS PLAYED FOR, ONE SIDE GAME ON A ROUND (piece D: the Principal Engineer's "one press" design and its
 * Amendment; Golf's "Stake on Money", "Gaps decided", "Piece D: consent and wording" and "Piece D: four more", 23 Dec 2026).
 *
 * One game per (stageId, kind, groupKey): one birdie pot per group per round. Two at the same key would be two prices for one bet
 * and the cards could not tell them apart; two at DIFFERENT keys are two fourballs each running their own.
 *
 * Every press is exactly ONE of two things (`press`, REQUIRED, read by `gamePressOf` and nothing else of it trusted):
 *
 *   { saw }     a stake box: what the person saw of the stake and its note when they began typing. Judged by rule 2 (`judgeStake`):
 *               a figure typed over one the club no longer holds is refused naming what it holds, nothing written. The write is
 *               guarded on the figure read, so another phone's stake landing between the read and the write is refused too.
 *   { start }   the start form: the game AND its people, in one nested create, all or nothing. A start never re-prices a game
 *               standing under that name, his own included: the same start again is Started (rule 4), anything else is refused in
 *               one sentence ending with the room this person has the box in (`where`).
 *
 * The order, the same for every press (the design, section 2): who is pressing (`requirePotAccess`), THE LOCK, the press clear,
 * the figures, whose the name is, the standing game, the people, the write.
 */
export async function saveSideGame(
  stageId: string,
  kind: string,
  buyInCents: number,
  /** The field's game, or one fourball's, or a name the players gave it. Empty is the field's. */
  groupKeyInput: string,
  /**
   * What it is being played for, when that is not money. Ignored the moment a stake is passed (see `stakeSent`); undefined from a
   * stake box, which has no note, so a stake box never touches one.
   */
  stakeNote: string | undefined,
  /** What the press is: `{ saw }` or `{ start }` (`GamePress`). Required: a press that says neither is refused in words. */
  press: GamePress,
): Promise<SideGameResult> {
  stageId = oneId(stageId) ?? "";
  const groupKey = typeof groupKeyInput === "string" ? groupKeyInput.trim() : "";
  const asked = gamePressOf(press);

  // Staff for the field's game; the group itself for a group's (`gameNets` resolves each game's AUDIENCE from the round's tee
  // sheet, so a fourball's opt-out birdie pot enters those four rather than the whole field). Between who is pressing and whose
  // the name is: the lock, then whether the press is clear (Golf, "Gaps decided" (c) and (d)).
  const access = await requirePotAccess(stageId, groupKey, {
    games: [{ kind: String(kind) }],
    changes: asked?.kind === "start" ? null : "stake",
    first: async (eventId) => {
      // The game's definition is what was OFFERED: shut at completion, Reopen the way out (PR L). Who is in it and who has paid are not.
      if (asked?.kind === "start") {
        const locked = await refuseIfLocked(eventId, "money", "start a side game");
        if (locked) return locked;
      } else {
        const locked = await refuseIfLocked(eventId, "money", "change a side game");
        if (locked) return locked;
      }
      return asked ? null : { ok: false, error: UNCLEAR_GAME_PRESS };
    },
  });
  if (!access.ok) {
    if (access.lock) return { ok: false, error: access.error, lock: access.lock };
    if (asked?.kind !== "start" || !access.whose) return { ok: false, error: access.error, changed: access.changed };
    // The start form's own two sentences, said at the door too ("Stake on Money" 1): nothing of anybody's game, no link.
    if (access.whose === "a-group-not-his") return { ok: false, error: groupNameIsTheirs(groupKey) };
    if (!KINDS.includes(kind)) return { ok: false, error: "Unknown side game." };
    const ofThatKind = await prisma.sideGame.findUnique({ where: { stageId_kind_groupKey: { stageId, kind, groupKey } }, select: { id: true } });
    return { ok: false, error: ofThatKind ? nameHeldByAGame(sideGameLabel(kind)) : NAME_TAKEN };
  }
  const eventId = access.eventId;
  if (!asked) return { ok: false, error: UNCLEAR_GAME_PRESS };
  const name = await actorName();

  if (!KINDS.includes(kind)) return { ok: false, error: "Unknown side game." };

  const stage = await prisma.stage.findFirst({
    where: { id: stageId, eventId },
    select: { id: true, format: true, type: true, scoreInput: true, scoringBasis: true },
  });
  if (!stage) return { ok: false, error: "That round isn't in this tournament." };
  /**
   * NOT ON A ROUND WHERE THE SIDE PLAYS ONE BALL — the same rule the skins pot
   * keeps, and for the same reason.
   *
   * Every derived game here is decided per PLAYER: whose birdie, whose low
   * net, who won the hole alone. A foursomes has one card per side and no
   * individual score, so `roundStrokes` returns nothing for it — deliberately,
   * because "inventing an individual score would pay a skin to a player who
   * never hit the shot". The stake would be taken and could never be settled.
   *
   * NOT THE TWO BETS BETWEEN SIDES. A Nassau and "the match" read who won the
   * hole, never anybody's own score, so the question does not arise for them
   * — and they were refused with the rest anyway, on the ground that a
   * side-by-side bet on a foursomes "is a match, which this app already scores
   * as one". It is; and playing that match for a tenner is how a foursomes is
   * played for money, which is why the casual-round form offers both on one
   * and setup writes them. The money screen then showed a stake box for a
   * bet that existed, and changing it was refused for want of "individual
   * scores" (sweep 1, a3, 2026-10-10).
   *
   * Only TURNING ONE ON is refused, as a match bet is below: a pot staked
   * before the round was set to one card for the side must still come off.
   */
  const refusal = MATCH_BETS.has(kind) ? null : perPlayerPotRefusal(stage);

  const cents = Math.round(Number(buyInCents));
  if (!Number.isFinite(cents) || cents < 0 || cents > MAX_EXPENSE_CENTS) {
    return { ok: false, error: "Enter a stake, or zero to switch it off." };
  }

  /**
   * MONEY OR A NOTE, DECIDED HERE, so no reader has to know the rule (`stakeSent`).
   *
   * A game carries either a stake in currency or a note saying what is being
   * played for instead — a pint, lunch, the next green fee. Never both: both
   * is two different agreements about the same bet, and there is no honest way
   * to resolve it afterwards. A stake replaces the note; a note takes the
   * stake off; a zero stake with no note never touches a note (Golf, "Piece D,
   * Fable" 1: a press that sends no note keeps the note). `planMatch` refuses
   * the combination where it IS a contradiction: one form, both boxes, one
   * submit.
   *
   * Same shape as `standingRows` returning `[]` on its first line for a manual
   * format: a rule enforced where the data is built cannot be forgotten by a
   * caller written later.
   */
  const note = cents > 0 ? "" : (typeof stakeNote === "string" ? stakeNote : "").trim().slice(0, STAKE_NOTE_MAX);
  if (refusal && (cents > 0 || note)) return { ok: false, error: refusal };

  /**
   * A MATCH BET NEEDS A MATCH (2026-09-29). A Nassau is three bets on one
   * match and "the match" is one; `nassauLedger` reads the round's matches, and
   * a stroke round has none — a stake there is money in with nothing that can
   * ever come out. The screen already hides both on such a round
   * (`ContestsClient`, `isHeadToHead`); this is the same question asked where
   * the bet is written, since a `"use server"` export is a public endpoint.
   * Found when seed data put a Nassau on a medal and on a four-ball stroke
   * round, and neither ever settled.
   *
   * Only TURNING ONE ON is refused. A stake already on a round whose format
   * later changed must still be removable — the screen keeps that row visible
   * for exactly this — so a zero stake with no note always goes through.
   */
  if (MATCH_BETS.has(kind) && !isHeadToHead(stage.type) && (cents > 0 || note)) {
    return {
      ok: false,
      error:
        "A Nassau and a game on the match need a match, and nobody in this round is playing one — they could never be settled. Use low gross, low net, birdies or skins on a stroke round.",
    };
  }

  const currency = await currencyForEvent(eventId);
  const said = (c: number) => money(c, currency);
  const label = sideGameLabel(kind);
  /** The game of this kind standing under this name, read AFTER the lock and whose the name is, never before. */
  const standingNow = () =>
    prisma.sideGame.findUnique({
      where: { stageId_kind_groupKey: { stageId, kind, groupKey } },
      select: { id: true, buyInCents: true, stakeNote: true, entrants: { where: { confirmed: true, excluded: false }, select: { playerId: true } } },
    });

  /**
   * A CASUAL ROUND'S GAME IS EVERYONE'S, HOWEVER LATE IT IS STARTED
   * (2026-10-07). Setup creates them "everyone in" (`match-setup.ts`), and the
   * money screen says "Everyone in this round is in". A game added from that
   * screen mid-round took the column default — opt-in — and sat at "In the pot
   * (0)": a $10 low net agreed on the 5th tee settled nothing. Only on CREATE,
   * inside the create itself, so a mode somebody chose is never overwritten by
   * re-pricing the game.
   */
  const casualRound = groupKey === "" && isMatch((await prisma.event.findUnique({ where: { id: eventId }, select: { shape: true } }))?.shape);

  if (asked.kind === "start") {
    const sent = { buyInCents: cents, stakeNote: note, playerIds: asked.playerIds };
    /** A game standing under the name: the same start is Started, nothing written; anything else is refused in one sentence. */
    const overStanding = async (g: NonNullable<Awaited<ReturnType<typeof standingNow>>>): Promise<SideGameResult> => {
      if (sameStart({ ...g, confirmed: g.entrants.map((e) => e.playerId) }, sent)) return { ok: true, id: g.id };
      const where = await whereToChange(eventId, stageId);
      return { ok: false, error: alreadyHas(groupKey || "This round", label, g, where, said), where };
    };
    const standing = await standingNow();
    if (standing) return overStanding(standing);

    const people = await whoMayBeNamed({ eventId, stageId, groupKey, store: "side", isStaff: access.isStaff, playerId: access.playerId, ids: asked.playerIds });
    if (people) return { ok: false, error: people };

    // ONE nested create: the game and its people, or neither. Its groupKey in the create too (omitted, a fourball's game was
    // written as the field's).
    let made: { id: string };
    try {
      made = await prisma.sideGame.create({
        data: {
          eventId,
          stageId,
          kind,
          groupKey,
          buyInCents: cents,
          stakeNote: note,
          createdBy: name,
          // Written down as agreed between the people the name's games were agreed between, so a sheet saved later never writes the sheet's on it.
          agreedWith: (await agreedPeopleUnder(eventId, stageId, groupKey)).written,
          ...(casualRound ? { entryMode: "opt-out" } : {}),
          entrants: { createMany: { data: asked.playerIds.map((playerId) => ({ playerId, confirmed: true })) } },
        },
        select: { id: true },
      });
    } catch (e) {
      // Somebody's start landed first on the same key: read once more and judged as standing. One read, never a loop.
      if (!isUniqueViolation(e)) throw e;
      const first = await standingNow();
      if (!first) throw e;
      return overStanding(first);
    }
    await logAudit(eventId, "sidegame.save", `${label} ${note ? `for ${note}` : `at ${said(cents)}`}, started with ${asked.playerIds.length} in`);
    revalidatePath("/", "layout");
    return { ok: true, id: made.id };
  }

  // A STAKE BOX: rule 2 on what it is played for, the stake and its note one fact.
  const sent = stakeSent(cents, note);
  const standing = await standingNow();
  const held = standing ? { buyInCents: standing.buyInCents, stakeNote: standing.stakeNote } : { buyInCents: 0, stakeNote: "" };
  const refused = (now: typeof standing): SideGameResult => {
    const holds = now ? { buyInCents: now.buyInCents, stakeNote: now.stakeNote } : null;
    return { ok: false, error: stakeRefusal(holds, sent, said), changed: holds ?? { buyInCents: 0, stakeNote: "" } };
  };
  const judged = judgeStake(held, sent, asked.saw);
  if (!judged.ok) return refused(standing);
  if (judged.write.length === 0) return { ok: true, ...(standing ? { id: standing.id } : {}) };

  let id: string;
  if (standing) {
    // Guarded on the figure read: another phone's stake landing between the read and the write writes nothing here.
    const wrote = await prisma.sideGame.updateMany({ where: { id: standing.id, buyInCents: held.buyInCents, stakeNote: held.stakeNote }, data: sent });
    if (wrote.count === 0) {
      const now = await standingNow();
      const again = now ? judgeStake({ buyInCents: now.buyInCents, stakeNote: now.stakeNote }, sent, asked.saw) : null;
      if (now && again?.ok && again.write.length === 0) return { ok: true, id: now.id };
      return refused(now);
    }
    id = standing.id;
  } else {
    try {
      const made = await prisma.sideGame.create({
        data: {
          eventId,
          stageId,
          kind,
          groupKey,
          buyInCents: sent.buyInCents ?? 0,
          stakeNote: sent.stakeNote ?? "",
          createdBy: name,
          ...(casualRound ? { entryMode: "opt-out" } : {}),
        },
        select: { id: true },
      });
      id = made.id;
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      const now = await standingNow();
      const again = now ? judgeStake({ buyInCents: now.buyInCents, stakeNote: now.stakeNote }, sent, asked.saw) : null;
      if (now && again?.ok && again.write.length === 0) return { ok: true, id: now.id };
      return refused(now);
    }
  }

  const stored = { buyInCents: sent.buyInCents ?? held.buyInCents, stakeNote: sent.stakeNote ?? held.stakeNote };
  await logAudit(
    eventId,
    "sidegame.save",
    // The audit line says what was actually agreed. "at £0.00" for a game
    // played for a pint is a record of the wrong thing, and this log is what
    // anybody reconstructing a settle-up reads. In the round's own currency
    // (2026-10-07): it printed a bare "5.00", and a match bet as "Nassau".
    `${label} ${stored.stakeNote ? `for ${stored.stakeNote}` : `at ${said(stored.buyInCents)}`}`,
  );
  revalidatePath("/", "layout");
  return { ok: true, id };
}

/**
 * Who is in the pot.
 *
 * Re-queried against this event's field rather than trusted, the way
 * setSkinsEntrants does it: an id the client invented would otherwise stake a
 * stranger and move everybody else's number to pay them.
 *
 * It changes only the names this press ticked or unticked (`namesTouched`):
 * `press` says who the page showed as in. Without it, the whole list is taken
 * against who is in now.
 */
export async function setSideGameEntrants(
  sideGameId: string,
  playerIds: string[],
  press?: PotPress,
): Promise<SideGameResult> {
  const found = await requireGameAccess(sideGameId, { who: playerIds });
  if (!found.ok) return { ok: false, error: found.error };
  const { game, eventId } = found;

  const rows = await prisma.player.findMany({
    where: { eventId, id: { in: [...new Set(playerIds.filter(Boolean))] } },
    select: { id: true },
  });
  const entered = await prisma.sideGameEntry.findMany({
    where: { sideGameId, confirmed: true, excluded: false },
    select: { playerId: true },
  });
  const inNow = entered.map((e) => e.playerId);
  const { added, takenOut } = namesTouched(playerIds, shownLists(press) ?? [inNow]);
  const known = new Set(rows.map((r) => r.id));
  const ids = added.filter((id) => known.has(id));
  // The two questions below are asked of the names this press brings in, never of a payer who is in already: his stake is
  // in, and it stays there whatever has happened to him since.
  const broughtIn = ids.filter((id) => !inNow.includes(id));

  /**
   * AND ONLY PEOPLE THE GAME IS ACTUALLY OFFERED TO.
   *
   * Being in the field is not enough for a group's game. `potAudience` is the
   * same reader the settle-up uses to decide who a group's pot may charge, so
   * the two cannot disagree about who is in it — and without this, one player
   * in a fourball could stake three strangers in a bet they never heard of,
   * which is money appearing in somebody else's settle-up.
   *
   * For the field's game and for an ad-hoc name it returns the whole field, so
   * this narrows nothing there. It is refused rather than silently dropped: a
   * picker that quietly loses two of the six names you ticked is worse than
   * one that says so.
   */
  const stage = await prisma.stage.findUnique({
    where: { id: game.stageId },
    select: { teeSheet: true },
  });
  const field = await prisma.player.findMany({
    where: { eventId, status: "confirmed" },
    select: { id: true },
  });
  // Somebody the sheet has drawn into the group since is out until ticked in, and is the desk's to tick in.
  const drawnIn = found.isStaff ? (groupOfGame({ groupKey: game.groupKey, agreedWith: [] }, stage?.teeSheet ?? "") ?? []) : [];
  const fieldIds = field.map((p) => p.id);
  const allowed = new Set([...potAudience(game, stage?.teeSheet ?? "", fieldIds), ...drawnIn.filter((id) => fieldIds.includes(id))]);
  if (broughtIn.some((id) => !allowed.has(id))) {
    return { ok: false, error: NOT_IN_THIS_GAME };
  }

  /**
   * And for an AD-HOC name, only the people who asked.
   *
   * `potAudience` returns the whole field for an ad-hoc key BY DESIGN — the
   * comment above says so — which means the check above refuses nothing there.
   * A player could invent a name, price it at £500, and enter every confirmed
   * player in the tournament into a birdie pot they had never heard of. The
   * same hole `setSkinsEntrants` had, for the same reason, in the pot beside
   * it.
   *
   * Confirming a stake somebody asked for is fine; creating one on their
   * behalf is not. `requestSideGameEntry` only ever writes its own caller, so
   * a row on this game is that player's own word for it. The rule is `consentRefusal`'s, the one copy the start asks too.
   */
  const onSheet = parseTeeSheet(stage?.teeSheet ?? "")?.groups.some((g) => g.name === game.groupKey);
  // Two agreements under one name ask as the start does: a game written with both is no word of the other's people.
  const between = onSheet && found.group && (await agreedPeopleUnder(eventId, game.stageId, game.groupKey)).sets <= 1;
  if (game.groupKey && !between && !found.isStaff) {
    const notAsked = await consentRefusal("side", game.stageId, game.groupKey, game.id, found.playerId, broughtIn);
    if (notAsked) return { ok: false, error: notAsked };
  }

  /**
   * Writes the names this press touched and no others.
   *
   * It used to replace the whole list, so a page drawn before somebody else's
   * tick took that person's stake out again unseen. Before that it deleted
   * every row, and an organizer nudging one chip marked every outstanding
   * self-signup as paid, or lost the ask with nothing to show it was made.
   *
   * An id ticked in IS confirmed — an organizer ticking somebody in is the
   * confirmation, the same rule ContestEntry documents. Anyone pending and not
   * named keeps their unconfirmed row and stays on the collect list.
   *
   * `skipDuplicates` because another desk may have made the row since: the same
   * person ticked in twice is in once. The record says who is in when this has
   * been written, not how many names were sent.
   */
  const [, , , inPot] = await prisma.$transaction([
    prisma.sideGameEntry.deleteMany({
      where: { sideGameId, playerId: { in: takenOut }, confirmed: true, excluded: false },
    }),
    prisma.sideGameEntry.updateMany({
      where: { sideGameId, playerId: { in: ids } },
      data: { confirmed: true, excluded: false },
    }),
    prisma.sideGameEntry.createMany({
      data: ids.map((id) => ({ sideGameId, playerId: id, confirmed: true })),
      skipDuplicates: true,
    }),
    prisma.sideGameEntry.count({ where: { sideGameId, confirmed: true, excluded: false } }),
  ]);

  await logAudit(eventId, "sidegame.entrants", `${game.kind}: ${inPot} in`);
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * A player putting their own name down for a derived pot, from the app.
 *
 * Same rule as a contest, and the same reason: this is an INTENTION, not a
 * stake. The pot is cash, and until the organizer says they have it the entry
 * counts for nothing — it must neither charge the player nor let them win a
 * pot they are not in.
 *
 * Only ever themselves, matched on the registration email, and not once the
 * money is in.
 */
export async function requestSideGameEntry(
  sideGameId: string,
  join: boolean,
): Promise<SideGameResult> {
  sideGameId = oneId(sideGameId) ?? "";
  const session = await getSession();
  if (!session?.eventId) throw new Error("Not signed in");
  const archived = await archiveRefusalFor(session.eventId, "player");
  if (archived) return { ok: false, error: archived };

  const game = await prisma.sideGame.findFirst({
    where: { id: sideGameId, eventId: session.eventId },
    // `stageId` and `groupKey` come with it because the audience check below
    // needs both — the round's tee sheet, and which group the game is for.
    select: { id: true, kind: true, entryMode: true, stageId: true, groupKey: true, agreedWith: true, entrants: { where: { confirmed: true }, select: { playerId: true } } },
  });
  if (!game) return { ok: false, error: "That side game isn't in this tournament." };
  if (MATCH_BETS.has(game.kind)) {
    /**
     * A match bet is between the two SIDES, not a pot with a membership. You
     * are in it because you are playing the match — there is nothing to join
     * and nobody to add.
     */
    return {
      ok: false,
      error:
        game.kind === "nassau"
          ? "The Nassau applies to your match — there's nothing to join."
          : "That game is on your match — you're in it because you're playing.",
    };
  }

  // In the field is `myPlayerIds`, the one answer: a confirmed entry at the caller's own address.
  const mine = [...(await myPlayerIds(session.eventId, session.email))];
  const me = mine.length
    ? await prisma.player.findFirst({ where: { id: { in: mine }, eventId: session.eventId }, orderBy: { id: "asc" }, select: { id: true, name: true } })
    : null;
  if (!me) return { ok: false, error: "You aren't in this tournament's field." };
  const existing = await prisma.sideGameEntry.findUnique({
    where: { sideGameId_playerId: { sideGameId, playerId: me.id } },
  });

  /**
   * BEING IN THE FIELD IS NOT BEING IN THE GROUP, and this door did not ask.
   *
   * The checks above prove the game is in the caller's tournament and that the
   * caller is in its field. Neither proves the game was OFFERED to them — and
   * a `groupKey` game belongs to one fourball, not to the event.
   *
   * `requestSkinsEntry` has asked this since it was written, in these words:
   * "Without this a player could put their name down on any fourball's
   * private game and appear on their collect list." It is pinned by
   * `skins-join.audit.test.ts`. Side games are the same shape through a
   * different door and had neither the check nor the test.
   *
   * What it cost: a confirmed entry is also STANDING. `requirePotAccess`
   * admits anyone holding a confirmed row on the group's games, so an
   * uninvited entry that somebody waved through also handed them the right to
   * re-price, rename and delete that fourball's bets.
   *
   * `setSideGameEntrants` twenty lines above already resolves the audience
   * exactly this way — the organizer's door was guarded and the player's was
   * not, which is the wrong way round for the one a stranger can call.
   */
  const stage = await prisma.stage.findUnique({
    where: { id: game.stageId },
    select: { teeSheet: true },
  });
  const field = await prisma.player.findMany({
    where: { eventId: session.eventId, status: "confirmed" },
    select: { id: true },
  });
  const audience = potAudience(game, stage?.teeSheet ?? "", field.map((p) => p.id));
  if (!audience.includes(me.id) && (join || !existing)) {
    // The same sentence the skins door gives, so two refusals of one rule do
    // not read as two different rules. A name already down is its owner's to take off.
    return { ok: false, error: "That game belongs to another group." };
  }

  /**
   * Opt-out: everybody is in already, so both taps mean the opposite thing.
   * The same inversion as a contest, and the same reason — an unconfirmed row
   * reads as "not paid", which in this mode moves the player OUT. See
   * `requestContestEntry`.
   */
  if (game.entryMode === "opt-out") {
    // A named game starts with the first score of one of its own people (`gameHasStarted`), one who has left since and one the desk ticked in included; the field's, with the round's first.
    const started = session.role === "player" && (game.groupKey ? await gameHasStarted(session.eventId, game.stageId, [...(groupOfGame(game, stage?.teeSheet ?? "") ?? audience), ...game.entrants.map((e) => e.playerId)]) : (await enteredCardCount(session.eventId, game.stageId)) > 0);
    if (join) {
      if (existing?.excluded) {
        if (started) return { ok: false, error: GAME_HAS_STARTED };
        await prisma.sideGameEntry.delete({ where: { id: existing.id } });
        await logAudit(session.eventId, "sidegame.request", `${me.name} opted back into ${game.kind}`);
      }
      revalidatePath("/", "layout");
      return { ok: true };
    }
    if (existing?.confirmed && !existing.excluded) {
      return { ok: false, error: "The organizer has your money for this one — ask them to take you out." };
    }
    if (started && !existing?.excluded) return { ok: false, error: GAME_HAS_STARTED };
    await prisma.sideGameEntry.upsert({
      where: { sideGameId_playerId: { sideGameId, playerId: me.id } },
      update: { excluded: true, confirmed: false },
      create: { sideGameId, playerId: me.id, excluded: true, confirmed: false },
    });
    await logAudit(session.eventId, "sidegame.request", `${me.name} opted out of ${game.kind}`);
    revalidatePath("/", "layout");
    return { ok: true };
  }

  if (!join) {
    if (existing?.confirmed) {
      return { ok: false, error: "The organizer has your money for this one — ask them to take you out." };
    }
    if (existing) await prisma.sideGameEntry.delete({ where: { id: existing.id } });
    revalidatePath("/", "layout");
    return { ok: true };
  }

  if (existing) return { ok: true };
  await prisma.sideGameEntry.create({
    data: { sideGameId, playerId: me.id, confirmed: false },
  });
  await logAudit(session.eventId, "sidegame.request", `${me.name} asked to join ${game.kind}`);
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Somebody says the cash is in. This is what puts a stake in the pot.
 *
 * The organizer for the field's game; anyone in the group for a group's,
 * because a fourball settling a £5 birdie pot between themselves has no
 * organizer standing over it and should not need one.
 */
export async function confirmSideGameEntry(
  sideGameId: string,
  playerId: string,
  paid: boolean,
): Promise<SideGameResult> {
  sideGameId = oneId(sideGameId) ?? "";
  playerId = oneId(playerId) ?? "";
  // Read as yes or no, once: what is asked below and what is written are the same answer.
  paid = paid === true;
  const found = await requireGameAccess(sideGameId, { who: [playerId] });
  if (!found.ok) return { ok: false, error: found.error };
  const { game, eventId } = found;

  const entry = await prisma.sideGameEntry.findUnique({
    where: { sideGameId_playerId: { sideGameId, playerId } },
  });
  if (!entry) return { ok: false, error: "They haven't put their name down." };
  // A stake is taken only from a player in the field; one handed back is always taken (`stakeFromTheFieldRefusal`).
  if (paid === true) {
    const gone = await stakeFromTheFieldRefusal(eventId, playerId);
    if (gone) return { ok: false, error: gone };
    if (found.group && !found.group.includes(playerId)) return { ok: false, error: NOT_IN_THIS_GAME };
  }

  await prisma.sideGameEntry.update({ where: { id: entry.id }, data: { confirmed: paid } });
  await logAudit(eventId, "sidegame.confirm", `${game.kind}: ${paid ? "took" : "un-took"} a stake`);
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function removeSideGame(sideGameId: string): Promise<SideGameResult> {
  const found = await requireGameAccess(sideGameId, "stake");
  if (!found.ok) return { ok: false, error: found.error };
  const { game, eventId } = found;
  const locked = await refuseIfLocked(eventId, "money", "remove a side game");
  if (locked) return locked;

  /**
   * A POT WITH MONEY IN IT IS NOT DELETED, IT IS EMPTIED FIRST.
   *
   * `SideGameEntry.sideGameId` cascades, so removing the game removes every
   * stake with it — including the confirmed ones, which are the record that
   * somebody handed over cash. One tap and there is nothing left saying who
   * paid what, on a screen four friends share.
   *
   * This action had no screen at all until now, so the hazard was theoretical.
   * Giving it a button is what makes it real, and the guard belongs HERE
   * rather than beside the button: the rule is about the data, and a caller
   * written later cannot forget a rule it never has to remember. Same shape as
   * `standingRows` returning [] on its first line for a manual format.
   *
   * The remedy is in the refusal and it is two taps away: un-tick whoever has
   * paid — which is what actually returns their money — and the pot is then
   * an empty one that can go. Making the destruction deliberate is the whole
   * point, not an obstacle.
   *
   * An UNCONFIRMED entry is an intention rather than a stake, which this file
   * and the pot screens already agree about, so it does not hold the pot open.
   */
  const staked = await prisma.sideGameEntry.count({
    where: { sideGameId: game.id, confirmed: true, excluded: false },
  });
  if (staked > 0) {
    return {
      ok: false,
      error:
        `${staked} ${staked === 1 ? "player has" : "players have"} paid into this one. ` +
        `Take them out of the pot first — that is what hands the money back — and then it can go.`,
    };
  }

  await prisma.sideGame.delete({ where: { id: game.id } });
  await logAudit(eventId, "sidegame.remove", `Removed ${game.kind}`);
  revalidatePath("/", "layout");
  return { ok: true };
}
