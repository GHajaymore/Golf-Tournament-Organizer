import { byAddress } from "../domain/my-entry";
import "server-only";
import { prisma } from "../db";
import { sessionOrRefusal } from "@/lib/services/shown-event";
import { parseTeeSheet } from "../domain/tee-sheet";
import { agreedUnderTheName, groupOfGame } from "../domain/pot-audience";
import { archiveRefusalFor } from "./club-archive";
import { LEFT_THE_FIELD } from "../domain/left-the-field";
import { paysWhen } from "../domain/money-layout";
import type { SkinsScope } from "../domain/skins-pot";
import { potScopeOn } from "./skins-pot";
import type { ScopeLock } from "../domain/tournament-status";
import { GAME_HAS_STARTED, STAKE_IS_SETTLED, stakeOfALeaver } from "../domain/pot-entry";
import { gameHasStarted } from "./playing-history";

/**
 * Who may run WHICH game — the one reader for every player-money pot.
 *
 * It lives here rather than in an action file because BOTH the skins pot and
 * the derived games (birdies, low net, Nassau) ask exactly this question, and
 * a "use server" file cannot export a helper without publishing it as an HTTP
 * endpoint. Two copies of this rule would be two answers to "may this player
 * touch that fourball's money", and one rule with more than one reader is the
 * fault this codebase keeps paying for.
 *
 * Two different answers, because these are two different pots:
 *
 *  - The FIELD's game (`groupKey` empty) is the tournament's money and stays
 *    organizer-or-assistant, exactly as it always was. The organizer sets up
 *    the tournament's money; players do not.
 *  - A GROUP's game belongs to the players playing it. A casual $20 skins or a
 *    $5 birdie pot between four friends should not need the organizer, so any
 *    player in that group may set it up — AND ONLY THAT GROUP. This is the
 *    check that matters: without it, "players may create group games" would
 *    let any player in the field create or overwrite any other group's game,
 *    which is strictly worse than staff-only.
 *
 * Membership is read from the stage's published tee sheet, not from anything
 * the caller sent. A `"use server"` export is a public HTTP endpoint and will
 * be called with whatever the caller likes, including somebody else's group
 * name.
 */

/**
 * How long an ad-hoc bet's name may be.
 *
 * It is a label a player types and it becomes part of a unique key, so it is
 * bounded here rather than truncated: silently shortening two different names
 * to the same forty characters would merge two groups' money.
 */
export const AD_HOC_NAME_MAX = 40;

/**
 * The answer, not an exception.
 *
 * A refusal here is not an exceptional condition — "that fourball is not
 * yours" is an ordinary thing to tell a player, and it arrives at a screen
 * that already knows how to show `{ ok: false, error }`. Thrown, it escaped
 * the server action and reached the browser as a runtime error overlay: the
 * player had picked the game, named it, ticked the people and pressed the
 * button, and the app crashed at them.
 *
 * A discriminated union rather than a boolean, so the compiler will not let
 * a caller read `eventId` without first handling the refusal. That is what
 * keeps this as safe as a throw: forgetting to check is a type error, not a
 * silent pass.
 */
export type PotAccess =
  | {
      ok: true;
      eventId: string;
      /** An organizer or assistant, who may name anyone. */
      isStaff: boolean;
      /**
       * Which player is asking, when it is a player.
       *
       * Carried out because permission to WRITE a pot is not permission to
       * enter other people into it, and the entrant setter cannot tell those
       * apart without knowing who is asking. It was computed here and thrown
       * away, so `setSkinsEntrants` had no way to bound an ad-hoc list and
       * bounded nothing: any player in the field could invent a name, which
       * this guard deliberately allows, and then stake the ENTIRE field in it
       * at any buy-in. Null for staff, who may not be in the field at all.
       */
      playerId: string | null;
      /** The group he runs the one game asked about for: he ticks in nobody outside it. Null: the desk, or only a payer, who needs their word. */
      group: readonly string[] | null;
    }
  | PotRefusal;

/**
 * WHOSE THE NAME IS, when it is not the caller's (piece D: the start form's two sentences are said at the door too). A tee-sheet
 * group he is not in, or a name other people's games hold. Carried beside the sentence so a door can say the start form's words
 * without reading them back out of this one.
 */
export type NameNotHis = "a-group-not-his" | "not-in-it";

/** A refusal: in words, and, where it came from the lock or the name, which (`lock`, `whose`); of a stake now settled, the stake the club holds. */
export type PotRefusal = { ok: false; error: string; lock?: ScopeLock; whose?: NameNotHis; changed?: { buyInCents: number; stakeNote: string } };

/**
 * WHAT A DOOR ASKS BETWEEN WHO IS PRESSING AND WHOSE THE NAME IS (the Principal Engineer's "one press" design, section 2; Golf,
 * "Gaps decided" (c)): the lock, then whether the press is clear. Asked only of somebody this gate has shown is staff or a confirmed
 * player of the event in his own session, and never of anything he sent, so it tells an outsider nothing about any game.
 */
export type BeforeTheName = (eventId: string) => Promise<PotRefusal | null>;

const no = (error: string, whose?: NameNotHis): PotRefusal => ({ ok: false, error, ...(whose ? { whose } : {}) });
const yes = (eventId: string, playerId: string | null, isStaff = false): PotAccess => ({
  ok: true,
  eventId,
  isStaff,
  playerId,
  group: null,
});

/** Whether this round belongs to the caller's tournament. */
async function stageInEvent(eventId: string, stageId: string): Promise<boolean> {
  const stage = await prisma.stage.findUnique({ where: { id: stageId }, select: { eventId: true } });
  return !!stage && stage.eventId === eventId;
}

/**
 * THE PEOPLE THE GAMES UNDER A NAME WERE AGREED BETWEEN, on this round, read once for a door (`agreedUnderTheName` holds the
 * rule). `sets` 0: nothing under the name was agreed between people, and the door asks the tee sheet as before. `written`: the same people
 * as the games hold them, whoever has left since, for a game written down between them: cut to the field it would be a second agreement.
 */
export async function agreedPeopleUnder(eventId: string, stageId: string, groupKey: string): Promise<{ people: string[]; sets: number; written: string[] }> {
  const key = (groupKey ?? "").trim();
  if (!key) return { people: [], sets: 0, written: [] };
  const games = await prisma.sideGame.findMany({ where: { eventId, stageId, groupKey: key }, select: { stageId: true, groupKey: true, agreedWith: true } });
  if (!games.some((g) => g.agreedWith.length > 0)) return { people: [], sets: 0, written: [] };
  const field = await prisma.player.findMany({ where: { eventId, status: "confirmed" }, select: { id: true } });
  return { ...agreedUnderTheName(games, { stageId, groupKey: key }, field.map((p) => p.id)), written: [...new Set(games.flatMap((g) => g.agreedWith))] };
}

const THEIRS_TO_RUN = "Only somebody in that group can run its game";

/** Which game a door is about: a side game by its kind, a skins game by its pot; and what its press changes: the stake (or takes the game off), who is in it with the ids it names, or nothing play settles. */
export type GameAsked = { kind: string } | { net: boolean; scope: string };
export type GameChange = "stake" | { who: readonly string[] } | null;

/**
 * WHOSE ONE GAME IS: the one check every player's door asks after the name. A game is run by its people, whatever its name: those
 * it was agreed between, else the group out under the name now, so long as every stake in it is one of theirs, a leaver's too; and
 * by whoever has a stake in it. Under a name that is no group, a game with no stake yet is open.
 * A game that takes in everybody unasked (a Nassau, the match, an everyone-in pot) is its group's or the desk's, never a payer's. `people` is whose score starts it, whoever asks: the group that holds every stake in it, else those ticked in, with its group where everyone is in. `held`: its stake, if it stands.
 */
async function whoseGame(eventId: string, stageId: string, groupKey: string, asked: GameAsked, me: string, box = false): Promise<{ refusal: PotRefusal | null; group: readonly string[] | null; people: readonly string[]; staked: readonly string[]; held: PotRefusal["changed"] }> {
  const stake = { buyInCents: true, stakeNote: true, entrants: { where: { confirmed: true }, select: { playerId: true } } };
  const stage = await prisma.stage.findUnique({ where: { id: stageId }, select: { teeSheet: true } });
  const side = "kind" in asked ? await prisma.sideGame.findFirst({ where: { stageId, kind: asked.kind, groupKey }, select: { agreedWith: true, entryMode: true, ...stake } }) : null;
  const scope = "kind" in asked ? "" : await potScopeOn(stageId, asked.net, groupKey, asked.scope as SkinsScope);
  const pot = "kind" in asked ? null : await prisma.skinsPot.findFirst({ where: { stageId, net: asked.net, scope, groupKey }, select: stake });
  // A skins game, and a side game being started with its people named, go by the people who agreed a side game under the name: ONE agreement holds him and every stake, never two between them.
  // A stake typed into an empty box (`box`) names nobody: that game is the group's that is out under the name now, and theirs to price.
  const under = side || (box && "kind" in asked) ? [side] : await prisma.sideGame.findMany({ where: { stageId, groupKey }, select: { agreedWith: true } });
  const agreed = under.flatMap((g) => (g && g.agreedWith.length > 0 ? [g.agreedWith] : []));
  const sheet = groupOfGame({ groupKey, agreedWith: [] }, stage?.teeSheet ?? "");
  const groups: (readonly string[])[] = agreed.length > 0 ? agreed : sheet ? [sheet] : [];
  const named = groups.length > 0;
  const row = side ?? pot;
  const staked = (row?.entrants ?? []).map((e) => e.playerId);
  const holds = groups.filter((g) => staked.every((id) => g.includes(id)));
  const group = holds.some((g) => g.includes(me)) ? groups.flat() : null;
  const unasked = side?.entryMode === "opt-out" || ("kind" in asked && paysWhen(asked.kind) === "as-each-bet-is-decided");
  const his = group || (!unasked && (staked.includes(me) || (!named && staked.length === 0)));
  const refusal = his ? null : no(THEIRS_TO_RUN, named ? "a-group-not-his" : staked.length > 0 ? "not-in-it" : undefined);
  return { refusal, group, people: [...(holds.length > 0 ? holds : unasked ? groups : []).flat(), ...staked], staked, held: row ? { buyInCents: row.buyInCents, stakeNote: row.stakeNote } : undefined };
}

/** Whether a game's own people have begun, for the screen that draws it to a player: the answer its doors give (`requirePotAccess`). */
export async function startedForPlayers(eventId: string, stageId: string, groupKey: string, asked: GameAsked): Promise<boolean> {
  return gameHasStarted(eventId, stageId, (await whoseGame(eventId, stageId, groupKey.trim(), asked, "")).people);
}

/** Who may run the games a door is about: whose the name is, whose each game is, and, of a player, whether its people have begun (a stake where no game stands is a new game, and open). `games` and `changes` are required, so no door can forget. */
export async function requirePotAccess(stageId: string, groupKey: string, ask: { games: GameAsked[]; changes: GameChange; first?: BeforeTheName }): Promise<PotAccess> {
  const access = await nameAccess(stageId, groupKey, ask);
  if (!access.ok || !access.playerId) return access;
  for (const game of ask.games) {
    const whose = await whoseGame(access.eventId, stageId, (groupKey ?? "").trim(), game, access.playerId, ask.changes === "stake");
    if (whose.refusal) return whose.refusal;
    const named = ask.changes === "stake" ? (whose.held ? [] : null) : ask.changes && (ask.changes.who ?? []);
    if (named && (await gameHasStarted(access.eventId, stageId, [...whose.people, ...named]))) return ask.changes === "stake" ? { ...no(STAKE_IS_SETTLED), changed: whose.held } : no(GAME_HAS_STARTED);
    // A price is agreed by everybody in the game: while a stake of somebody who has left the field is in it, its players change neither the stake nor whether the game stands.
    const left = ask.changes === "stake" && whose.held ? await prisma.player.findFirst({ where: { id: { in: [...whose.staked] }, status: { in: LEFT_THE_FIELD } }, orderBy: { id: "asc" }, select: { name: true } }) : null;
    if (left) return { ...no(stakeOfALeaver(left.name)), changed: whose.held };
    access.group = whose.group;
  }
  return access;
}

async function nameAccess(
  stageId: string,
  groupKey: string,
  /**
   * `first`: what the two money doors ask between who is pressing and whose the name is (`BeforeTheName`). Every other door asks
   * nothing there, as before.
   */
  opts: { first?: BeforeTheName },
): Promise<PotAccess> {
  const press = await sessionOrRefusal();
  if ("refused" in press) return no(press.refused);
  const { session } = press;
  if (!session?.eventId) return no("Not signed in");
  const eventId = session.eventId;
  if (!(await stageInEvent(eventId, stageId))) return no("Round not found");

  const isStaff = session.viewRole === "admin" || session.viewRole === "assistant";
  // Every pot and side game is written through here: none of them in a lapsed
  // club's read-only archive (2026-10-21), and the refusal said in words.
  const archived = await archiveRefusalFor(eventId, isStaff ? "organizer" : "player");
  if (archived) return no(archived);
  if (isStaff) {
    const staffFirst = await opts.first?.(eventId);
    if (staffFirst) return staffFirst;
    return yes(eventId, null, true);
  }

  const key = (groupKey ?? "").trim();
  if (!key) return no("Only an organizer or assistant can run the field's pot");

  const email = (session.email ?? "").trim().toLowerCase();
  if (!email) return no("Only an organizer or assistant can do that");

  // One address can hold two entries (a parent and a child): the lowest id, the same one every other players' door picks.
  const me = await prisma.player.findFirst({
    where: { eventId, ...byAddress(email), status: "confirmed" },
    orderBy: { id: "asc" },
    select: { id: true },
  });
  if (!me) return no("Only a player in that group can run its game");

  // A confirmed player of this event, pressing a name: the lock and the press are asked now, before anything of the name is read.
  const before = await opts.first?.(eventId);
  if (before) return before;

  if (key.length > AD_HOC_NAME_MAX) {
    return no(`Keep the name under ${AD_HOC_NAME_MAX} characters`);
  }

  /**
   * WHO IS ALREADY IN IT, across every game under this name on this round.
   *
   * Across ALL of them, not the first one found. A name can carry four skins
   * pots — front and back, gross and net — plus a birdie pot and a Nassau, and
   * deciding access from whichever row turned up first answered about a
   * different game than the one being written.
   *
   * Skins and side games are read TOGETHER on purpose. They are the same
   * people's money under the same name, so paying into the group's skins is
   * what earns the right to start that group's birdie pot. Asking only about
   * the kind being written would make a fourball's first birdie pot look
   * ad-hoc, and somebody else's look like their own.
   *
   * And checked FIRST, before the tee sheet, which is what stops a redraw
   * taking a game away from the people who paid into it. The key is a group
   * NAME, so republishing the sheet with different fourballs makes "Group 1"
   * mean four other players — under a membership-only rule the original four
   * would be locked out of their own money while four strangers inherited it.
   * Having a stake in a game is the one claim a redraw cannot revoke.
   */
  const [pots, games] = await Promise.all([
    /**
     * CONFIRMED stakes only, in both tables.
     *
     * A player in another fourball can ask to join a bet, which writes an
     * unconfirmed row. If that counted here, asking to join would BE the way
     * in: put your name down on somebody else's game and you may then re-price
     * it, empty it, or rename it. A request is an intention, and an intention
     * must not be a permission.
     */
    prisma.skinsPot.findMany({
      where: { stageId, groupKey: key },
      select: { entrants: { where: { confirmed: true }, select: { playerId: true } } },
    }),
    prisma.sideGame.findMany({
      where: { stageId, groupKey: key },
      select: { entrants: { where: { confirmed: true }, select: { playerId: true } } },
    }),
  ]);
  const entrants = new Set(
    [...pots, ...games].flatMap((p) => p.entrants.map((e) => e.playerId)),
  );
  if (entrants.has(me.id)) return yes(eventId, me.id);

  /**
   * A NAME WHOSE GAME WAS AGREED BETWEEN PEOPLE: those people, wherever they tee off now, and nobody else (Golf Pro, 8 Dec 2026:
   * a redraw moves tee times and never the game; Golf Product Lead, 28 Dec 2026: one name is one set of people, for the skins
   * under it too). Asked BEFORE the sheet, so the game is run by the people who agreed it, wherever a redraw has put them
   * since.
   */
  const agreed = await agreedPeopleUnder(eventId, stageId, key);
  if (agreed.sets > 0) {
    if (agreed.people.includes(me.id)) return yes(eventId, me.id);
    return no(THEIRS_TO_RUN, "a-group-not-his");
  }

  /**
   * A TEE-SHEET GROUP: the fourball currently playing together, and NOBODY
   * else — this branch never falls through to the ad-hoc one below.
   *
   * That fall-through was a real hole. A group's game that did not exist yet
   * had no entrants, so the "nobody is in it" branch let any player in the
   * field create it — and `potAudience` then resolved its audience to the
   * group named on the sheet. In opt-out mode that enters those players and
   * charges them the stake. A player in Group 2 could put Group 1 in a £50
   * birdie pot they had never heard of, which is the exact harm this rule
   * exists to prevent, reached through the door left open for a different
   * case.
   *
   * So a name the tee sheet vouches for is answered ONLY by membership of it.
   * Being unclaimed is not a way in when the name already means somebody.
   */
  const stage = await prisma.stage.findUnique({ where: { id: stageId }, select: { teeSheet: true } });
  const sheet = parseTeeSheet(stage?.teeSheet ?? "");
  const group = sheet?.groups.find((g) => g.name === key);
  if (group) {
    if (group.playerIds.includes(me.id)) return yes(eventId, me.id);
    return no(THEIRS_TO_RUN, "a-group-not-his");
  }

  /**
   * A NAME NOBODY IS IN YET, and that names no group: anyone in the field may
   * start it.
   *
   * Six friends spread across three fourballs want a game between the six of
   * them — neither the club's pot nor any one group's. Before this it took an
   * organizer setting up a field pot and ticking six of forty names, so in
   * practice it was done on paper. The gap between creating a game and naming
   * its entrants is the one moment nobody is in it.
   *
   * Safe here in a way it was not above, because an ad-hoc name resolves its
   * audience to the whole field rather than to a group: there is no set of
   * players it can silently enter.
   */
  if (entrants.size === 0) return yes(eventId, me.id);

  return no("Only somebody in this game can change it", "not-in-it");
}
