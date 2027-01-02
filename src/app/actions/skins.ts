"use server";
import { byAddress } from "@/lib/domain/my-entry";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { isSkinsScope } from "@/lib/domain/skins-pot";
import { perPlayerPotRefusal } from "@/lib/domain/shared-ball";
import { parseTeeSheet } from "@/lib/domain/tee-sheet";
import { agreedPeopleUnder, requirePotAccess } from "@/lib/services/game-access";
import {
  NAME_TAKEN, NOT_IN_THIS_GAME, NO_SUCH_SKINS_GAME, UNCLEAR_GAME_PRESS, alreadyAPot, alreadyHas, enterABuyIn, gamePressOf, groupNameIsTheirs, judgeStake, nameHeldByAGame, sameStart, skinsGameLabel,
  stakeRefusal, stakeSent, type GamePress, type WhereToChange,
} from "@/lib/domain/game-press";
import { consentRefusal, isUniqueViolation, stakeFromTheFieldRefusal, whereToChange, whoMayBeNamed } from "@/lib/services/game-people";
import type { ScopeLock } from "@/lib/domain/tournament-status";
import { netSkinsRefusal, potScopeOn } from "@/lib/services/skins-pot";
import { scoreReader } from "@/lib/domain/round-without-a-course";
import { getSession } from "@/lib/auth";
import { archiveRefusalFor } from "@/lib/services/club-archive";
import { potAudience } from "@/lib/domain/pot-audience";
import { STAKE_NOTE_MAX } from "@/lib/domain/quick-match";
import { MAX_EXPENSE_CENTS } from "@/lib/domain/expenses";
import { logAudit } from "@/lib/services/action-shared";
import { refuseIfLocked } from "@/lib/services/tournament-status";
import { money } from "@/lib/domain/money-format";
import { isMatch } from "@/lib/tournament-shape";
import { namesTouched, shownLists, type PotPress } from "@/lib/domain/who-is-in";
import { oneId } from "@/lib/domain/one-id";
import { currencyForEvent } from "@/lib/services/organization";

/**
 * The skins pot on a league round.
 *
 * Every export in a "use server" file is a public HTTP endpoint, so each
 * action calls `requirePotAccess` first, which proves the round belongs to the
 * caller's tournament AND that they may write this particular pot. Hiding a
 * screen stops nobody from posting here.
 *
 * There is no plain staff check left: the field's pot and a fourball's own are
 * two different permissions, and one function answering both is what keeps a
 * caller from being asked the wrong question.
 *
 * EVERY WRITE IS AUDITED, which this file did not do for the whole of its
 * life. Its sibling says the rule in one line — "Every write is audited.
 * Records money, never moves it." — and the expense actions say why: "Money
 * actions in this app did not log, and the 2026-08-12 audit called that out. A
 * number that changed with nobody's name against it is a number a group cannot
 * resolve an argument about."
 *
 * Skins is the same money under a different name, and the commonest bet in
 * club golf: a pot that ran every Saturday could be re-priced, emptied or
 * deleted with nothing recording who did it. Found by sweeping every server
 * action that writes a money row for the audit line beside it, 2026-09-13.
 *
 * These actions record money. They never move it.
 */

export interface SkinsResult {
  ok: boolean;
  error?: string;
  /** The pot a press made or changed, or the one standing that a start found was its own (rule 4). */
  id?: string;
  /** A start over a standing pot: the room this person has its box in, as a link (the lock's `WayOut` shape). */
  where?: WhereToChange;
  /** A refusal from the money lock: the lock, for the screen to draw. */
  lock?: ScopeLock;
  /** The card's Save refused under rule 2: what the club holds now, for the card to take as the figure now seen. */
  changed?: { buyInCents: number; stakeNote: string };
}

function refresh() {
  revalidatePath("/", "layout");
}

/**
 * The pot, named the way a person would name it.
 *
 * "net front 9" rather than a row id, and the group when there is one — a
 * league night runs four of these and an audit line naming none of them is
 * only marginally better than no line at all.
 */
function potName(net: boolean, scope: string, groupKey: string): string {
  const holes = scope === "front" ? " front 9" : scope === "back" ? " back 9" : "";
  const who = groupKey ? `${groupKey} ` : "";
  return `${who}${net ? "net" : "gross"}${holes} skins`;
}

/**
 * This round's format, for the guard below. One line, but its own function:
 * the refusal is about golf and belongs next to the rule, not inlined into a
 * validation block where the next reader will not see it.
 */
async function potRefusalFor(stageId: string): Promise<string | null> {
  const stage = await prisma.stage.findUnique({ where: { id: stageId }, select: { format: true, scoreInput: true, scoringBasis: true } });
  return stage ? perPlayerPotRefusal(stage) : null;
}

/**
 * Start, or change what it is played for, the pot on a round (piece D: the Principal Engineer's "one press" design and its
 * Amendment; Golf's rulings of 23 Dec 2026). The same two presses as `saveSideGame`, read by the same `gamePressOf`:
 *
 *   { saw }     the skins card's Save: what the card showed of the buy-in and its note when typing began. A Save with the buy-in
 *               untouched sends no buy-in and writes nothing. Another nine is ANOTHER pot: the card sends the buy-in on screen and
 *               saw nothing there, so it starts that pot, is refused where one already stands, and is never started at nothing.
 *   { start }   the start form: the pot AND its people, in one nested create, all or nothing; never a re-price of a pot standing.
 *
 * Creates the pot on its first priced Save, so an organizer never has to "start a pot" as a separate step before setting a buy-in.
 */
export async function saveSkinsPot(
  stageId: string,
  input: {
    /** Absent: the card's buy-in box was not typed in, so nothing of it is sent (rule 1). */
    buyInCents?: number;
    net: boolean;
    scope: string;
    groupKey?: string;
    /**
     * What the pot is being played for, when that is not money. Ignored the moment a buy-in is passed (`stakeSent`); absent from
     * the card's Save, which has no note box, so the card never touches a note.
     */
    stakeNote?: string;
  } & GamePress,
): Promise<SkinsResult> {
  const groupKey = typeof input?.groupKey === "string" ? input.groupKey.trim() : "";
  const asked = gamePressOf(input);
  // Staff for the field's pot; a player in that fourball for the group's own. Between who is pressing and whose the name is: the
  // lock, then whether the press is clear (Golf, "Gaps decided" (c) and (d)).
  const access = await requirePotAccess(stageId, groupKey, {
    games: [{ net: input?.net === true, scope: String(input?.scope) }],
    changes: asked?.kind === "start" ? null : "stake",
    first: async (eventId) => {
      // The pot's definition is what was OFFERED: shut at completion, Reopen the way out (PR L). Who is in it and who has paid are not.
      if (asked?.kind === "start") {
        const locked = await refuseIfLocked(eventId, "money", "start a skins game");
        if (locked) return locked;
      } else {
        const locked = await refuseIfLocked(eventId, "money", "change a skins game");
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
    if (!isSkinsScope(input.scope)) return { ok: false, error: "Choose the front nine, the back nine, or all eighteen." };
    const scope = await potScopeOn(stageId, input.net === true, groupKey, input.scope);
    const ofThatKind = await prisma.skinsPot.findUnique({
      where: { stageId_net_scope_groupKey: { stageId, net: input.net === true, scope, groupKey } },
      select: { id: true },
    });
    return { ok: false, error: ofThatKind ? nameHeldByAGame(skinsGameLabel(input.net === true, scope, await nineHoles(stageId))) : NAME_TAKEN };
  }
  const eventId = access.eventId;
  if (!asked) return { ok: false, error: UNCLEAR_GAME_PRESS };

  const net = input.net === true;
  const sentCents = asked.kind === "start" ? (input.buyInCents ?? 0) : input.buyInCents;
  const buyIn = sentCents === undefined ? undefined : Math.round(Number(sentCents));
  // Bounded top AND bottom, the same ceiling every other money action uses
  // (side-games.ts, contests.ts). requirePotAccess lets a PLAYER set their own
  // fourball's pot, so an unbounded buy-in here is an untrusted number reaching
  // the settle-up maths — buyIn × entrants flows straight into the ledger.
  if (buyIn !== undefined && (!Number.isFinite(buyIn) || buyIn < 0 || buyIn > MAX_EXPENSE_CENTS)) {
    return { ok: false, error: "Enter a buy-in per player, or zero to switch it off." };
  }
  // Money and a "playing for a pint" note are two different agreements about the same pot, so a buy-in replaces the note.
  // Enforced at the write, for the reason `saveSideGame` gives at length (`stakeSent`).
  const note = (buyIn ?? 0) > 0 ? "" : (typeof input.stakeNote === "string" ? input.stakeNote : "").trim().slice(0, STAKE_NOTE_MAX);
  /**
   * NOT ON A ROUND WHERE THE SIDE PLAYS ONE BALL.
   *
   * Skins are decided hole by hole between PLAYERS, and a foursomes has no
   * individual score to decide them with — `round-cards.ts` keeps foursomes
   * out of the per-player cards for exactly that reason, and is right to.
   *
   * What that left was a pot an organizer could take £5 a head for and which
   * could never settle: no per-player cards, so no standings, so "Nothing
   * settled yet" over eight complete cards, for ever. Measured on a seeded
   * foursomes on 2026-09-20.
   *
   * At the WRITE, because a `"use server"` export is a public endpoint and the
   * screen hiding the control stops nobody.
   *
   * Only TURNING ONE ON is refused: a pot staked before the round was set to
   * one card for the side must still come off, so zero and no note goes through.
   */
  const refusal = (buyIn ?? 0) > 0 || note ? await potRefusalFor(stageId) : null;
  if (refusal) return { ok: false, error: refusal };
  /**
   * NOR NET, WHERE NOBODY CAN SAY ON WHICH HOLE A STROKE FALLS (golf ruling, 24 Dec 2026): a course with pars and no stroke index.
   * Asked of the same presses, for the same reason: a stake set to nothing is always taken, and so are the people in it.
   */
  const noStrokes = net && ((buyIn ?? 0) > 0 || note) ? await netSkinsRefusal(stageId, scoreReader((await getSession())?.viewRole ?? "player")) : null;
  if (noStrokes) return { ok: false, error: noStrokes };
  if (!isSkinsScope(input.scope)) {
    return { ok: false, error: "Choose the front nine, the back nine, or all eighteen." };
  }
  // On a nine-hole round all three name the same game, so a save under a
  // second one edits the pot there is rather than starting another beside it
  // — see `potScopeOn`. Asked here, after the lock and whose the name is.
  const scope = await potScopeOn(stageId, net, groupKey, input.scope);

  // Keyed on the round, the scoring, THE SCOPE and THE GROUP. A league night
  // runs four games — front and back, each gross and net — and without the
  // scope in the key, saving the back-nine pot upserted the front-nine one:
  // the same row, so the front game's entrants and their money silently became
  // the back game's and the front game vanished.
  //
  // `groupKey` is here for exactly the same reason one level up: two fourballs
  // each running their own net front-nine skins are two pots, and without it
  // the second one saved would overwrite the first — the same silent loss of
  // somebody's money, one scope wider.
  const key = { stageId_net_scope_groupKey: { stageId, net, scope, groupKey } };
  const standingNow = () =>
    prisma.skinsPot.findUnique({
      where: key,
      select: { id: true, buyInCents: true, stakeNote: true, entrants: { where: { confirmed: true }, select: { playerId: true } } },
    });
  const currency = await currencyForEvent(eventId);
  const said = (c: number) => money(c, currency);
  const label = skinsGameLabel(net, scope, await nineHoles(stageId));
  /**
   * A CASUAL ROUND'S SKINS ARE EVERYONE'S, HOWEVER LATE THEY START
   * (2026-10-07). Setup writes a stake for everybody playing
   * (`match-setup.ts`); a pot started later from the money screen — under a
   * heading saying "Everyone in this round is in" — sat at "In the pot — 0
   * players, nobody yet". So the first time it is given something to play for
   * with nobody in it, everybody playing goes in, as setup does. A pot that
   * already has entrants is somebody's decision and is left alone.
   */
  const everyoneIn = async (): Promise<string[]> => {
    if (groupKey !== "") return [];
    const event = await prisma.event.findUnique({ where: { id: eventId }, select: { shape: true } });
    if (!isMatch(event?.shape)) return [];
    return (await prisma.player.findMany({ where: { eventId, status: "confirmed" }, select: { id: true } })).map((p) => p.id);
  };

  if (asked.kind === "start") {
    const cents = buyIn ?? 0;
    const sent = { buyInCents: cents, stakeNote: note, playerIds: asked.playerIds };
    /** A pot standing under the name: the same start is Started, nothing written; anything else is refused in one sentence. */
    const overStanding = async (pot: NonNullable<Awaited<ReturnType<typeof standingNow>>>): Promise<SkinsResult> => {
      if (sameStart({ ...pot, confirmed: pot.entrants.map((e) => e.playerId) }, sent)) return { ok: true, id: pot.id };
      const where = await whereToChange(eventId, stageId);
      return { ok: false, error: alreadyHas(groupKey || "This round", label, pot, where, said), where };
    };
    const standing = await standingNow();
    if (standing) return overStanding(standing);

    const people = await whoMayBeNamed({ eventId, stageId, groupKey, store: "skins", isStaff: access.isStaff, playerId: access.playerId, ids: asked.playerIds });
    if (people) return { ok: false, error: people };

    // ONE nested create: the pot and its people, or neither.
    let made: { id: string };
    try {
      made = await prisma.skinsPot.create({
        data: {
          eventId,
          stageId,
          net,
          scope,
          groupKey,
          buyInCents: cents,
          stakeNote: note,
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
    await logAudit(
      eventId,
      "skins.pot",
      `${potName(net, scope, groupKey)} started at ${cents > 0 ? `${said(cents)} a head` : note || "no stake"}, ${asked.playerIds.length} in`,
    );
    refresh();
    return { ok: true, id: made.id };
  }

  // THE SKINS CARD'S SAVE: rule 2 on what the pot is played for, the buy-in and its note one fact.
  const sent = stakeSent(buyIn, note);
  const standing = await standingNow();
  const held = standing ? { buyInCents: standing.buyInCents, stakeNote: standing.stakeNote } : { buyInCents: 0, stakeNote: "" };
  // What the card SHOWED is the last record: any before it is this person's own figure, sent and never answered (Golf, R1).
  const showed = asked.saw[asked.saw.length - 1];
  const sawNothing = showed.buyInCents === null && showed.stakeNote === null;
  const refused = (now: typeof standing): SkinsResult => {
    const holds = now ? { buyInCents: now.buyInCents, stakeNote: now.stakeNote } : null;
    // A press that saw nothing there and finds a pot: another nine, or a first Save, over a pot this card never showed.
    const error = holds && sawNothing && (holds.buyInCents > 0 || holds.stakeNote.trim()) ? alreadyAPot(label, holds, said) : stakeRefusal(holds, sent, said);
    return { ok: false, error, changed: holds ?? { buyInCents: 0, stakeNote: "" } };
  };
  const judged = judgeStake(held, sent, asked.saw);
  if (!judged.ok) return refused(standing);
  // Another game with nothing on the card's buy-in: nothing is started (Golf, piece D 2). All 18 is another game too, from a nine's card,
  // which says so by having seen nothing there: answered yes, that card said the All 18 game was started.
  if (!standing && (scope !== "full" || sawNothing) && !(sent.buyInCents ?? 0) && !sent.stakeNote) return { ok: false, error: enterABuyIn(scope) };
  if (judged.write.length === 0) return { ok: true, ...(standing ? { id: standing.id } : {}) };

  let id: string;
  if (standing) {
    // Guarded on the figure read: another phone's buy-in landing between the read and the write writes nothing here.
    const wrote = await prisma.skinsPot.updateMany({ where: { id: standing.id, buyInCents: held.buyInCents, stakeNote: held.stakeNote }, data: sent });
    if (wrote.count === 0) {
      const now = await standingNow();
      const again = now ? judgeStake({ buyInCents: now.buyInCents, stakeNote: now.stakeNote }, sent, asked.saw) : null;
      if (now && again?.ok && again.write.length === 0) return { ok: true, id: now.id };
      return refused(now);
    }
    id = standing.id;
    const priced = (sent.buyInCents ?? held.buyInCents) > 0 || !!(sent.stakeNote ?? held.stakeNote);
    if (priced && standing.entrants.length === 0) {
      const all = await everyoneIn();
      if (all.length > 0 && (await prisma.skinsEntry.count({ where: { potId: id } })) === 0) {
        await prisma.skinsEntry.createMany({ data: all.map((playerId) => ({ potId: id, playerId })), skipDuplicates: true });
      }
    }
  } else {
    const all = (sent.buyInCents ?? 0) > 0 || sent.stakeNote ? await everyoneIn() : [];
    try {
      const made = await prisma.skinsPot.create({
        data: {
          eventId,
          stageId,
          net,
          scope,
          groupKey,
          buyInCents: sent.buyInCents ?? 0,
          stakeNote: sent.stakeNote ?? "",
          ...(all.length > 0 ? { entrants: { createMany: { data: all.map((playerId) => ({ playerId })) } } } : {}),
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
    "skins.pot",
    // In the round's currency: this printed "500c a head" (2026-10-07).
    `${potName(net, scope, groupKey)} set to ${stored.buyInCents > 0 ? `${said(stored.buyInCents)} a head` : stored.stakeNote || "no stake"}`,
  );
  refresh();
  return { ok: true, id };
}

/** Whether the round is nine holes: there the three scopes are one game, and a pot's name says no nine. */
async function nineHoles(stageId: string): Promise<boolean> {
  return (await prisma.stage.findUnique({ where: { id: stageId }, select: { holes: true } }))?.holes === 9;
}

/**
 * Who paid in.
 *
 * Entered by club staff rather than inferred from who is playing: attendance
 * answers "are you here this week", this answers "did you put money in", and
 * plenty of players do the first without the second. Entering someone who
 * never paid produces a settlement sheet that is wrong in the way that loses
 * a club's trust.
 *
 * The screen is a set of tick-boxes confirmed in one go, and it changes only the
 * names this person ticked or unticked (`namesTouched`): `press` says who the
 * page showed as in when the list was opened. Without it, the whole list is
 * taken against who is in now.
 */
export async function setSkinsEntrants(
  stageId: string,
  /** Which pot: the gross game or the net one. A club may run both. */
  net: boolean,
  /**
   * And over which holes. Required, not defaulted: a pot cannot be identified
   * without saying WHICH game, and defaulting to "full" here would attach a
   * league's front-nine entrants to a whole-round pot that nobody played.
   */
  scope: string,
  playerIds: string[],
  /** Which pot again: the field's, or one fourball's. Empty is the field's. */
  groupKey: string = "",
  press?: PotPress,
): Promise<SkinsResult> {
  net = net === true;
  const key = (groupKey ?? "").trim();
  const access = await requirePotAccess(stageId, key, { games: [{ net, scope: String(scope) }], changes: { who: playerIds } });
  if (!access.ok) return { ok: false, error: access.error };
  const eventId = access.eventId;
  if (!isSkinsScope(scope)) {
    return { ok: false, error: "Choose the front nine, the back nine, or all eighteen." };
  }
  // On a nine-hole round all three name the same game — see `potScopeOn`.
  scope = await potScopeOn(stageId, net, key, scope);

  // Only confirmed players of THIS tournament, deduplicated. Anything else in
  // the list is dropped rather than trusted — the ids arrive over HTTP, and a
  // foreign one would otherwise enter somebody else's player into this pot.
  //
  // `playerIds` is narrowed here in the query itself rather than through a
  // local, so the scope check is visible at the point of use.
  const valid = await prisma.player.findMany({
    where: { id: { in: [...new Set(playerIds)] }, eventId, status: "confirmed" },
    select: { id: true },
  });
  /**
   * WHO IS IN NOW (QA and Test Director with the Golf Pro, 5 Dec 2026, section 1).
   *
   * Withdrawing is not a refund: a stake is paid or it is not, and TourneyHQ only records it. So a payer who has left stays
   * in until somebody unticks them, which is the record of the money handed back. They are never added new (a player who
   * has left is asked into nothing): `valid` above is the field.
   */
  const entered = await prisma.skinsEntry.findMany({
    where: { confirmed: true, pot: { eventId, stageId, net, scope, groupKey: key } },
    select: { playerId: true },
  });
  const inNow = entered.map((e) => e.playerId);
  const { added, takenOut } = namesTouched(playerIds, shownLists(press) ?? [inNow]);
  const inField = new Set(valid.map((p) => p.id));
  const ids = added.filter((id) => inField.has(id));
  // The two questions below are asked of the names this press brings in, never of a payer who is in already: a sheet that no
  // longer holds him must not turn "Save who paid in" into a refusal, nor drop his stake.
  const broughtIn = ids.filter((id) => !inNow.includes(id));

  /**
   * And for a FOURBALL's pot, only that fourball.
   *
   * Being in the tournament is not consent to be staked in somebody else's
   * game. Without this, a player in Group 1 could enter every name in the
   * field into Group 1's pot: the others owe a buy-in they never agreed to,
   * and it lands in their settle-up looking exactly like a debt they did.
   *
   * Only when the key names a group on the sheet. An ad-hoc bet is
   * deliberately not a group — six friends across three fourballs is the case
   * it exists for — and is bounded instead by who may write it at all.
   */
  // The game being written, where it stands: a name put down is a word for the game it was put down on (`consentRefusal`).
  const existing = await prisma.skinsPot.findUnique({
    where: { stageId_net_scope_groupKey: { stageId, net, scope, groupKey: key } },
    select: { id: true },
  });
  if (key) {
    const stage = await prisma.stage.findUnique({ where: { id: stageId }, select: { teeSheet: true } });
    // The group is the people who agreed a game under the name, where one was agreed; else the sheet's (`agreedUnderTheName`).
    const agreed = await agreedPeopleUnder(eventId, stageId, key);
    const onSheet = parseTeeSheet(stage?.teeSheet ?? "")?.groups.find((g) => g.name === key)?.playerIds;
    const group = agreed.sets > 0 ? agreed.people : onSheet;
    if (group) {
      // Somebody the sheet has drawn into the group since is out until ticked in, and is the desk's to tick in.
      const inGroup = new Set([...group, ...(access.isStaff ? (onSheet ?? []) : [])]);
      const dropped = broughtIn.filter((id) => !inGroup.has(id));
      if (dropped.length > 0) {
        return {
          ok: false,
          error: `${dropped.length} of those players aren't in ${key}. A group's pot is for the group playing it.`,
        };
      }
      // Two games under the name agreed between different people: the name alone is nobody's word for the skins, so a player
      // ticks in only somebody whose own name is down on it, as under a name of the players' own (`consentRefusal`).
      // The same where he is not one of the group himself.
      if ((agreed.sets > 1 || !access.group) && !access.isStaff) {
        const notAsked = await consentRefusal("skins", stageId, key, existing?.id ?? null, access.playerId, broughtIn);
        if (notAsked) return { ok: false, error: notAsked };
      }
    } else if (!access.isStaff) {
      /**
       * AN AD-HOC NAME, and the caller is a player rather than the organizer.
       *
       * The comment above says an ad-hoc bet "is bounded instead by who may
       * write it at all" — and it was not bounded by anything. Inventing a
       * name is deliberately open to any player in the field, because six
       * friends across three fourballs is the case it exists for. So a player
       * could invent "Sunday Special" at £500 a head and then name EVERY
       * confirmed player in the tournament as an entrant. Forty stakes are
       * written, the settle-up charges all forty, and nobody agreed to any of
       * it. `requirePotAccess` claims in its own comment that an ad-hoc name
       * has "no set of players it can silently enter" — true of the opt-out
       * inference it was written about, and false of this setter beside it.
       *
       * A player may confirm a stake somebody ASKED for; they may not create
       * one on that person's behalf. So the names allowed here are the ones
       * who already have a row of their own on this game — put down by
       * `requestSkinsEntry`, which only ever writes the caller — plus the
       * caller themselves. Six friends each tap "I'm in" and one of them ticks
       * them off, which is exactly what the pending-and-confirm machinery is
       * for. An organizer is unaffected: staff may name anyone. The rule is
       * `consentRefusal`'s, the one copy the start asks too.
       */
      const notAsked = await consentRefusal("skins", stageId, key, existing?.id ?? null, access.playerId, broughtIn);
      if (notAsked) return { ok: false, error: notAsked };
    }
  }

  // Naming entrants for a pot that does not exist STARTS it: that is the offer's (shut at completion, PR L). Changing the
  // entrants of a pot that is there is the ledger's and stays open.
  if (!existing) {
    const locked = await refuseIfLocked(eventId, "money", "start a skins game");
    if (locked) return locked;
  }
  // A NINE IS NEVER STARTED BY NAMING PEOPLE ON EIGHTEEN HOLES. Every card offers All 18, so a card for a nine is of a game that stood
  // when it was drawn. It has since been taken off, or its round was made eighteen and the game with it: started here, the names went
  // into a second game at no buy-in, and the one they paid for did not have them.
  if (!existing && scope !== "full" && !(await nineHoles(stageId))) return { ok: false, error: NO_SUCH_SKINS_GAME };
  const pot = await prisma.skinsPot.upsert({
    where: { stageId_net_scope_groupKey: { stageId, net, scope, groupKey: key } },
    create: { eventId, stageId, net, scope, groupKey: key },
    update: {},
  });

  /**
   * Writes the names this press touched and no others, the same shape as
   * `setSideGameEntrants`.
   *
   * It used to replace the whole list, so a page drawn before somebody else's
   * tick took that person's stake out again unseen; and before that, every
   * outstanding request to join went with it.
   *
   * An id ticked in IS confirmed — ticking somebody in is the confirmation.
   * Anyone pending and not named keeps their unconfirmed row and stays on the
   * list of people to collect from.
   *
   * `skipDuplicates` because another desk may have made the row since: the same
   * person ticked in twice is in once. The record says who is in when this has
   * been written, not how many names were sent.
   */
  const [, , , inPot] = await prisma.$transaction([
    prisma.skinsEntry.deleteMany({
      where: { potId: pot.id, playerId: { in: takenOut }, confirmed: true },
    }),
    prisma.skinsEntry.updateMany({
      where: { potId: pot.id, playerId: { in: ids } },
      data: { confirmed: true },
    }),
    prisma.skinsEntry.createMany({
      data: ids.map((playerId) => ({ potId: pot.id, playerId, confirmed: true })),
      skipDuplicates: true,
    }),
    prisma.skinsEntry.count({ where: { potId: pot.id, confirmed: true } }),
  ]);
  await logAudit(eventId, "skins.entrants", `${potName(net, scope, key)}: ${inPot} in`);
  refresh();
  return { ok: true };
}

/**
 * Remove the pot entirely.
 *
 * Not the same as emptying it: a round with no pot never had a game, while a
 * pot with nobody in it is a game nobody joined. Entries go with it.
 */
export async function removeSkinsPot(
  stageId: string,
  net: boolean,
  /**
   * WHICH pot. Required for the same reason `setSkinsEntrants` requires it.
   *
   * This deleted on `{ stageId, eventId, net }` alone, so removing the net
   * front-nine pot also deleted the net back-nine and net full-round pots and
   * every entry in them. The scope went into the unique key when the front and
   * back pots were found to be overwriting each other; the DELETE was missed,
   * and a delete is the one operation where missing it cannot be noticed
   * afterwards.
   */
  scope: string,
  /** The field's pot, or one fourball's. Empty is the field's. */
  groupKey: string = "",
): Promise<SkinsResult> {
  net = net === true;
  const key = (groupKey ?? "").trim();
  const access = await requirePotAccess(stageId, key, { games: [{ net, scope: String(scope) }], changes: "stake" });
  if (!access.ok) return { ok: false, error: access.error };
  const eventId = access.eventId;
  const locked = await refuseIfLocked(eventId, "money", "remove a skins game");
  if (locked) return locked;
  if (!isSkinsScope(scope)) {
    return { ok: false, error: "Choose the front nine, the back nine, or all eighteen." };
  }
  // On a nine-hole round all three name the same game — see `potScopeOn`.
  scope = await potScopeOn(stageId, net, key, scope);
  // Exactly the pot named, and nothing beside it. Its paid stakes go with it, so how many there were is counted with the delete, for the record.
  const [paidIn, gone] = await prisma.$transaction([
    prisma.skinsEntry.count({ where: { confirmed: true, pot: { stageId, eventId, net, scope, groupKey: key } } }),
    prisma.skinsPot.deleteMany({ where: { stageId, eventId, net, scope, groupKey: key } }),
  ]);
  // A game the round does not have was "removed", and recorded as removed.
  // It says so now, and the record holds only what happened (2026-10-11).
  if (gone.count === 0) return { ok: false, error: NO_SUCH_SKINS_GAME };
  await logAudit(eventId, "skins.pot.remove", `Removed ${potName(net, scope, key)} (${paidIn} had paid in)`);
  refresh();
  return { ok: true };
}

/**
 * A player asking to get in on a skins pot, from their own phone.
 *
 * Skins was the only pot nobody could ask to join. Every other bet had an
 * `confirmed` flag, so a name could be put down as an INTENTION and turned
 * into a stake when the cash appeared; a skins entry was instantly real money,
 * which left no way to say "I want in" that did not also say "I have paid".
 * So the answer to "can I join your skins?" was to find somebody already in it
 * and ask them to tick you — on paper, in practice.
 *
 * Deliberately NOT gated by `requirePotAccess`. That rule answers "may you
 * change this bet", and the whole point here is somebody who cannot. What
 * gates it instead is the pot's AUDIENCE — the same `potAudience` the settle-up
 * uses — so a bet named after a fourball stays that fourball's, while an
 * ad-hoc bet is open to anyone in the field, which is what makes a game across
 * three groups possible without an organizer.
 *
 * It writes an unconfirmed row and nothing else. It cannot move money, cannot
 * enter anybody but the caller, and cannot take somebody out once their stake
 * is in — that would let a player pocket a losing bet by leaving it.
 */
export async function requestSkinsEntry(
  stageId: string,
  net: boolean,
  scope: string,
  groupKeyInput: string,
  join: boolean,
): Promise<SkinsResult> {
  net = net === true;
  const session = await getSession();
  if (!session?.eventId) return { ok: false, error: "Not signed in" };
  const eventId = session.eventId;
  const archived = await archiveRefusalFor(eventId, "player");
  if (archived) return { ok: false, error: archived };
  const key = (groupKeyInput ?? "").trim();

  if (!isSkinsScope(scope)) {
    return { ok: false, error: "Choose the front nine, the back nine, or all eighteen." };
  }
  // On a nine-hole round all three name the same game — see `potScopeOn`.
  scope = await potScopeOn(stageId, net, key, scope);

  const stage = await prisma.stage.findFirst({
    where: { id: stageId, eventId },
    select: { id: true, teeSheet: true },
  });
  if (!stage) return { ok: false, error: "That round isn't in this tournament." };

  const me = await prisma.player.findFirst({
    where: {
      eventId,
      ...byAddress((session.email ?? "").trim()),
      status: "confirmed",
    },
    // One address can hold two entries: the lowest id, the same one every other players' door picks.
    orderBy: { id: "asc" },
    select: { id: true },
  });
  if (!me) return { ok: false, error: "You aren't in this tournament's field." };

  const pot = await prisma.skinsPot.findUnique({
    where: { stageId_net_scope_groupKey: { stageId, net, scope, groupKey: key } },
    select: { id: true },
  });
  if (!pot) return { ok: false, error: "There's no pot like that on this round." };
  const existing = await prisma.skinsEntry.findUnique({
    where: { potId_playerId: { potId: pot.id, playerId: me.id } },
    select: { id: true, confirmed: true },
  });

  /**
   * WHO THIS POT IS EVEN OFFERED TO.
   *
   * The field for the club's pot and for an ad-hoc bet; that fourball for a
   * pot named after a tee-sheet group. Without this a player could put their
   * name down on any fourball's private game and appear on their collect list.
   */
  const field = await prisma.player.findMany({
    where: { eventId, status: "confirmed" },
    select: { id: true },
  });
  // A skins game under a group's name is offered to the people who agreed a game under that name, where one was agreed, and
  // otherwise to the sheet's group (`agreedUnderTheName`). Asking in is a name put down, never a stake; one already down is its owner's to take off, wherever she tees off now.
  const agreed = await agreedPeopleUnder(eventId, stageId, key);
  const audience = potAudience({ groupKey: key, agreedWith: agreed.people }, stage.teeSheet ?? "", field.map((p) => p.id));
  if (!audience.includes(me.id) && (join || !existing)) {
    return { ok: false, error: "That game belongs to another group." };
  }


  if (!join) {
    // Once the stake is in, leaving is not the player's call — otherwise a
    // losing bet could be walked out of on the last green.
    if (existing?.confirmed) {
      return { ok: false, error: "Your money is in this one — ask somebody in it to take you out." };
    }
    if (existing) await prisma.skinsEntry.delete({ where: { id: existing.id } });
    await logAudit(eventId, "skins.request", `Took their name out of ${potName(net, scope, key)}`);
    refresh();
    return { ok: true };
  }

  if (existing) return { ok: true };
  // upsert, not create: a double-tap on flaky course wifi fires two requests
  // that both pass the existence check above, and a second create then throws
  // P2002 out of the action as a 500. The unique (potId, playerId) makes the
  // second an idempotent no-op instead.
  await prisma.skinsEntry.upsert({
    where: { potId_playerId: { potId: pot.id, playerId: me.id } },
    update: {},
    create: { potId: pot.id, playerId: me.id, confirmed: false },
  });
  await logAudit(eventId, "skins.request", `Asked to join ${potName(net, scope, key)}`);
  refresh();
  return { ok: true };
}

/**
 * Somebody in the bet says the cash is in. This is what makes it a stake.
 *
 * `requirePotAccess`, so it is the people whose money it is who decide — staff
 * for the club's pot, the group for a group's, and whoever is in an ad-hoc bet
 * for that. A request that anybody in the field could confirm would make the
 * unconfirmed row pointless.
 */
export async function confirmSkinsEntry(
  stageId: string,
  net: boolean,
  scope: string,
  groupKeyInput: string,
  playerId: string,
  paid: boolean,
): Promise<SkinsResult> {
  net = net === true;
  // Read as yes or no, once: what is asked below and what is written are the same answer.
  paid = paid === true;
  playerId = oneId(playerId) ?? "";
  const key = (groupKeyInput ?? "").trim();
  const access = await requirePotAccess(stageId, key, { games: [{ net, scope: String(scope) }], changes: { who: [playerId] } });
  if (!access.ok) return { ok: false, error: access.error };

  if (!isSkinsScope(scope)) {
    return { ok: false, error: "Choose the front nine, the back nine, or all eighteen." };
  }
  // On a nine-hole round all three name the same game — see `potScopeOn`.
  scope = await potScopeOn(stageId, net, key, scope);

  const pot = await prisma.skinsPot.findUnique({
    where: { stageId_net_scope_groupKey: { stageId, net, scope, groupKey: key } },
    select: { id: true, eventId: true },
  });
  if (!pot || pot.eventId !== access.eventId) {
    return { ok: false, error: "There's no pot like that on this round." };
  }

  /**
   * The entry, with the tournament named in the query itself.
   *
   * `playerId` arrives over HTTP. Reading it by composite key alone would be
   * safe here — the pot is already proven to be this event's, so a foreign id
   * finds nothing — but safe *because of something proven three statements
   * ago* is exactly the shape that stops being true when somebody edits the
   * lines in between. The scope is written where the id is used.
   */
  const entry = await prisma.skinsEntry.findFirst({
    where: { playerId, pot: { id: pot.id, eventId: access.eventId } },
    select: { id: true },
  });
  if (!entry) return { ok: false, error: "They haven't put their name down." };
  // A stake is taken only from a player in the field; one handed back is always taken (`stakeFromTheFieldRefusal`).
  if (paid === true) {
    const gone = await stakeFromTheFieldRefusal(access.eventId, playerId);
    if (gone) return { ok: false, error: gone };
    if (access.group && !access.group.includes(playerId)) return { ok: false, error: NOT_IN_THIS_GAME };
  }

  await prisma.skinsEntry.update({ where: { id: entry.id }, data: { confirmed: paid } });
  /**
   * The line that matters most in this file. This is somebody recording that
   * cash did or did not change hands, and it decides whether that player is in
   * the pot when it settles — so "who said they had paid" is precisely the
   * question a group comes back to.
   */
  await logAudit(
    access.eventId,
    "skins.confirm",
    `${paid ? "Took" : "Un-took"} a stake in ${potName(net, scope, key)}`,
  );
  refresh();
  return { ok: true };
}
