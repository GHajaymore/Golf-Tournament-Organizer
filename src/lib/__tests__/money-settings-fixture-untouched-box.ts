import type { PrismaClient } from "@prisma/client";
import { absenceWritten, type AbsentPairAnswer } from "@/lib/domain/absent-pair";
import { saw, type Seen } from "./a-press-says-what-it-saw";

/**
 * THE THROWAWAY CLUB FOR PIECE D OF D19-UNTOUCHED-BOX (the five money and settings doors the Principal Engineer's design, section 7,
 * leaves for later: `saveSideGame`, `saveSkinsPot`, `setCupSettings`, `setLeagueSettings`, `setStageAllowance`). Shared by the red
 * rows and their controls, each under its own mark, so the two files never see each other's rows. Invented names, `zz-` marks,
 * `@example.invalid`; found and dropped by the mark, before and after.
 *
 * What the secretary's screen was drawn with, put back before every row (`drawn`):
 *   a net stroke round, the committee's allowance 100% (the arithmetic rows price a player off `TEE`: 71.2 / 131, par 71)
 *   three players in the field, each index 12.4, each in both side games and the skins pot
 *   the Birdie pot at $10 a head, Low net at $5 a head, net skins over all eighteen at $5 a head
 *   the cup: 14½ points to win, nobody holding it (a tie is shared), two teams, Larch and Rowan
 * and, in a second club of its own, a league already on: holes and match, 2 points for winning the match, 4 pairs, no play-offs.
 * The tournament is a draft with no tee sheet, so Larch four and zz Friday four are names no group holds until a row draws one
 * (`teeSheetOf`); a casual round of the same club stands beside it (SB-1d). Games under a name are made by the row that needs them.
 */
export const DRAWN = {
  allowance: 100,
  birdies: 1000,
  lowNet: 500,
  skins: 500,
  cupPoints: 14.5,
  holder: "",
  league: { points: "holes-and-match", matchBonus: 2, pairs: 4, playoffs: 0 },
} as const;
export const INDEX = 12.4;
export const TEE = { courseRating: 71.2, slopeRating: 131, par: 71 };
/** A fourball's own game, started on the start form (`SideBetStart`): its name is its group key. Two of the three are in it. */
export const LARCH_FOUR = "Larch four";
/** An ad-hoc name: friends across fourballs, no group on the tee sheet (Golf, "Stake on Money", SB-1e; "Piece D: consent and wording"). */
export const FRIDAY_FOUR = "zz Friday four";

/**
 * WHAT A PERSON SAW OF A STAKE OR A BUY-IN IS THE STAKE AND ITS NOTE (the Golf Product Lead's ruling, "Piece D, Fable, 23 Dec", 1):
 * a game carries money or a note ("for a pint"), never both, so the two are ONE fact, "what it is played for", and a figure in cents
 * alone cannot say "saw a pint". Every press of the two money doors says what it saw through this, in the door's own units (cents,
 * the note as stored). The builder changes this and `NOTHING_THERE` to the shape chosen, and no row changes.
 */
export const stakeSeen = (buyInCents: number, stakeNote = ""): Seen => ({ buyInCents, stakeNote });
/**
 * What a `saw` press says when its card showed no game there: another nine chosen on the skins card (ruling 2, SK-S1 to SK-S4), a
 * stake typed again after "Removed on another screen" (SG-RM2). The design's `NOTHING_SEEN` (`game-press.ts`), as a `saw`. The START
 * FORM never says it: a start is `{ start: { playerIds } }` (`starting`, below; the Principal Engineer's design, 1.1).
 */
export const NOTHING_THERE: Seen = { buyInCents: null, stakeNote: null };
/**
 * WHAT THE START FORM SENDS (Golf, "Gaps decided" (a); the design, 1.1 and A1): ONE press that carries the people ticked, always, even
 * when empty, and never a `saw`. Who presses is the session's, never the press's. The one place the shape is written: if the build
 * chose another, change it here, never in a row.
 */
export const starting = (playerIds: readonly string[]) => ({ start: { playerIds: [...playerIds] } });

export interface Club {
  org: string;
  event: string;
  stage: string;
  players: string[];
  birdies: string;
  lowNet: string;
  pot: string;
  larch: string;
  rowan: string;
  leagueOrg: string;
  league: string;
  session: Record<string, string>;
  leagueSession: Record<string, string>;
  /** The first of the three, a player in Larch four's own game: the person who starts a fourball's game on the start form. */
  playerSession: Record<string, string>;
  /** The third (Lettice Varrow, p2): in the field, in no game under any name unless a row puts her there. */
  outsiderSession: Record<string, string>;
  /** A casual round of the same club (`shape: "match"`): its own round, two players, its organizer's session (SB-1d). */
  casual: { event: string; stage: string; players: string[]; session: Record<string, string> };
}

export async function scrubClub(prisma: PrismaClient, mark: string) {
  await prisma.event.deleteMany({ where: { name: { startsWith: mark } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: mark } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: mark } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: mark } } });
}

export async function makeClub(prisma: PrismaClient, mark: string, run: string): Promise<Club> {
  await scrubClub(prisma, mark);
  const email = `${mark}-${run}@example.invalid`;
  const user = await prisma.user.create({ data: { email, name: `${mark} secretary`, emailVerifiedAt: new Date() } });
  const org = (await prisma.organization.create({ data: { name: `${mark} club`, kind: "club", members: { create: [{ userId: user.id, role: "owner" }] } } })).id;
  const event = (
    await prisma.event.create({
      data: {
        organizationId: org, name: `${mark} Spring Medal`, status: "draft", shape: "single", format: "stroke", formationRule: "balanced",
        dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${mark}-${run}`,
      },
    })
  ).id;
  await prisma.account.create({ data: { eventId: event, email, name: `${mark} secretary`, role: "admin" } });
  const stage = (
    await prisma.stage.create({
      data: { eventId: event, position: 0, type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "net", holes: 18, handicapAllowance: DRAWN.allowance },
    })
  ).id;
  const players: string[] = [];
  for (const [seed, name] of ["Perpetua Hollowell", "Ambrose Quennell", "Lettice Varrow"].entries()) {
    players.push(
      (
        await prisma.player.create({
          data: { eventId: event, name: `${mark} ${name}`, email: `${mark}-p${seed}-${run}@example.invalid`, handicap: INDEX, seed: seed + 1, status: "confirmed" },
        })
      ).id,
    );
  }
  const entrants = players.map((playerId) => ({ playerId }));
  const birdies = (await prisma.sideGame.create({ data: { eventId: event, stageId: stage, kind: "birdies", buyInCents: DRAWN.birdies, entrants: { create: entrants } } })).id;
  const lowNet = (await prisma.sideGame.create({ data: { eventId: event, stageId: stage, kind: "low-net", buyInCents: DRAWN.lowNet, entrants: { create: entrants } } })).id;
  const pot = (await prisma.skinsPot.create({ data: { eventId: event, stageId: stage, net: true, scope: "full", buyInCents: DRAWN.skins, entrants: { create: entrants } } })).id;
  const larch = (await prisma.group.create({ data: { eventId: event, name: `${mark} Larch`, position: 0 } })).id;
  const rowan = (await prisma.group.create({ data: { eventId: event, name: `${mark} Rowan`, position: 1 } })).id;

  // The league: its own club with nobody on its plan, as `league-settings.audit.test.ts` keeps one, so switching nothing on is asked of no limit.
  const leagueOrg = (await prisma.organization.create({ data: { name: `${mark} league club`, kind: "club" } })).id;
  const league = (
    await prisma.event.create({
      data: {
        organizationId: leagueOrg, name: `${mark} Interclub League`, status: "live", shape: "series", format: "stroke", formationRule: "balanced",
        dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 0, shareToken: `${mark}-league-${run}`,
        leaguePoints: DRAWN.league.points, leagueMatchBonus: DRAWN.league.matchBonus, leaguePairs: DRAWN.league.pairs, leaguePlayoffClubs: DRAWN.league.playoffs,
      },
    })
  ).id;

  // A casual round in the same club: never sent to Winners & money, a room a casual round does not have (SB-1d; the MOVES row is `notCasual`).
  const casualEvent = (
    await prisma.event.create({
      data: {
        organizationId: org, name: `${mark} Sunday Fourball`, status: "live", shape: "match", format: "stroke", formationRule: "balanced",
        dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${mark}-casual-${run}`,
      },
    })
  ).id;
  await prisma.account.create({ data: { eventId: casualEvent, email, name: `${mark} secretary`, role: "admin" } });
  const casualStage = (
    await prisma.stage.create({ data: { eventId: casualEvent, position: 0, type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "net", holes: 18 } })
  ).id;
  const casualPlayers: string[] = [];
  for (const [seed, name] of ["Oriel Penhaligon", "Tamsin Wraxall"].entries()) {
    casualPlayers.push(
      (
        await prisma.player.create({
          data: { eventId: casualEvent, name: `${mark} ${name}`, email: `${mark}-c${seed}-${run}@example.invalid`, handicap: INDEX, seed: seed + 1, status: "confirmed" },
        })
      ).id,
    );
  }
  return {
    org, event, stage, players, birdies, lowNet, pot, larch, rowan, leagueOrg, league,
    outsiderSession: { eventId: event, email: `${mark}-p2-${run}@example.invalid`, viewRole: "player", name: `${mark} Lettice Varrow`, role: "player", userId: "", accountId: "" },
    casual: {
      event: casualEvent, stage: casualStage, players: casualPlayers,
      session: { eventId: casualEvent, email, viewRole: "admin", name: `${mark} secretary`, role: "admin", userId: user.id, accountId: "" },
    },
    session: { eventId: event, email, viewRole: "admin", name: `${mark} secretary`, role: "admin", userId: user.id, accountId: "" },
    leagueSession: { eventId: league, email: `${mark}-league-${run}@example.invalid`, viewRole: "admin", name: `${mark} organizer`, role: "admin" },
    playerSession: { eventId: event, email: `${mark}-p0-${run}@example.invalid`, viewRole: "player", name: `${mark} Perpetua Hollowell`, role: "player", userId: "", accountId: "" },
  };
}

/** Larch four's own game of `kind`, standing as another screen started it: the first two players in it. */
export async function larchFourGame(prisma: PrismaClient, c: Club, kind: "birdies" | "low-net", buyInCents: number, stakeNote = "") {
  return (
    await prisma.sideGame.create({
      data: {
        eventId: c.event, stageId: c.stage, kind, groupKey: LARCH_FOUR, buyInCents, stakeNote,
        entrants: { create: c.players.slice(0, 2).map((playerId) => ({ playerId })) },
      },
    })
  ).id;
}

/** A game of `kind` under Larch four's name on this round, as stored (null when there is none). */
export async function larchFourHeld(prisma: PrismaClient, c: Club, kind: "birdies" | "low-net") {
  const game = await prisma.sideGame.findFirst({
    where: { stageId: c.stage, kind, groupKey: LARCH_FOUR },
    select: { buyInCents: true, stakeNote: true, entrants: { select: { playerId: true } } },
  });
  return game ? { buyInCents: game.buyInCents, stakeNote: game.stakeNote, entrants: game.entrants.length } : null;
}

/** The field's net skins pot at these holes, as stored (null when there is none). */
export async function potAt(prisma: PrismaClient, c: Club, scope: "full" | "front" | "back") {
  const pot = await prisma.skinsPot.findFirst({
    where: { stageId: c.stage, net: true, scope, groupKey: "" },
    select: { buyInCents: true, stakeNote: true, entrants: { select: { playerId: true } } },
  });
  return pot ? { buyInCents: pot.buyInCents, stakeNote: pot.stakeNote, entrants: pot.entrants.length } : null;
}

/** Where a game under a name sits: this tournament's round unless a row says the casual round's. */
export type Under = { name?: string; event?: string; round?: string };
const spot = (c: Club, at: Under = {}) => ({ name: at.name ?? LARCH_FOUR, event: at.event ?? c.event, round: at.round ?? c.stage });

/**
 * A GAME OF `kind` UNDER A NAME, AS ANOTHER SCREEN STARTED IT, with these people in it (confirmed, as a tick puts them; an empty list
 * is a game nobody is named in yet, SB-1j). Larch four on this tournament's round unless `at` says otherwise.
 */
export async function gameNamed(
  prisma: PrismaClient,
  c: Club,
  game: { kind: string; cents: number; note?: string; people: readonly string[] },
  at: Under = {},
) {
  const w = spot(c, at);
  return (
    await prisma.sideGame.create({
      data: {
        eventId: w.event, stageId: w.round, kind: game.kind, groupKey: w.name, buyInCents: game.cents, stakeNote: game.note ?? "",
        entrants: { create: game.people.map((playerId) => ({ playerId })) },
      },
    })
  ).id;
}

/** A net skins pot over all eighteen under a name, as another screen started it, with these people in it (confirmed). */
export async function skinsNamed(prisma: PrismaClient, c: Club, pot: { cents: number; note?: string; people: readonly string[] }, at: Under = {}) {
  const w = spot(c, at);
  return (
    await prisma.skinsPot.create({
      data: {
        eventId: w.event, stageId: w.round, net: true, scope: "full", groupKey: w.name, buyInCents: pot.cents, stakeNote: pot.note ?? "",
        entrants: { create: pot.people.map((playerId) => ({ playerId })) },
      },
    })
  ).id;
}

/** Player ids in the order a set has none of: sorted, so two lists of the same people compare equal. */
export const people = (ids: readonly string[]) => [...ids].sort();

/**
 * THE GAME OF `kind` UNDER A NAME, AS STORED, or null when there is none: its stake, its note, who is IN (confirmed), who has only
 * asked, who made it and when it was last written (so "nothing written" is read from the row, never from the answer).
 */
export async function gameUnder(prisma: PrismaClient, c: Club, kind: string, at: Under = {}) {
  const w = spot(c, at);
  const g = await prisma.sideGame.findFirst({
    where: { stageId: w.round, kind, groupKey: w.name },
    select: { id: true, buyInCents: true, stakeNote: true, createdBy: true, updatedAt: true, entrants: { select: { playerId: true, confirmed: true } } },
  });
  if (!g) return null;
  return {
    id: g.id, buyInCents: g.buyInCents, stakeNote: g.stakeNote, createdBy: g.createdBy, updatedAt: g.updatedAt.getTime(),
    in: people(g.entrants.filter((e) => e.confirmed).map((e) => e.playerId)),
    asked: people(g.entrants.filter((e) => !e.confirmed).map((e) => e.playerId)),
  };
}

/** The net skins pot over all eighteen under a name, as stored, or null; and how many skins pots of any holes stand under it. */
export async function potUnder(prisma: PrismaClient, c: Club, at: Under = {}) {
  const w = spot(c, at);
  const [p, all] = await Promise.all([
    prisma.skinsPot.findFirst({
      where: { stageId: w.round, net: true, scope: "full", groupKey: w.name },
      select: { id: true, buyInCents: true, stakeNote: true, updatedAt: true, entrants: { select: { playerId: true, confirmed: true } } },
    }),
    prisma.skinsPot.count({ where: { stageId: w.round, groupKey: w.name } }),
  ]);
  if (!p) return { pot: null, pots: all };
  return {
    pot: { id: p.id, buyInCents: p.buyInCents, stakeNote: p.stakeNote, updatedAt: p.updatedAt.getTime(), in: people(p.entrants.filter((e) => e.confirmed).map((e) => e.playerId)) },
    pots: all,
  };
}

/** How many audit lines of `action` the tournament holds: a start writes ONE (`sidegame.save` / `skins.pot`), a resend none. */
export async function lines(prisma: PrismaClient, eventId: string, action: string) {
  return prisma.auditLog.count({ where: { eventId, action } });
}

/** The round's tee sheet holds these groups (stored and published), as the draw writes it. */
export async function teeSheetOf(prisma: PrismaClient, c: Club, groups: Array<{ name: string; playerIds: string[] }>) {
  await prisma.stage.update({
    where: { id: c.stage },
    data: {
      teeSheetPublished: true,
      teeSheet: JSON.stringify({ savedAt: "", startType: "tee", groups: groups.map((g, i) => ({ ...g, startHole: 1, time: `8:${String(i * 10).padStart(2, "0")} AM` })) }),
    },
  });
}

/** The tournament completed (the money lock: the offer side is shut), or reopened ("live" again), as the dashboard's presses leave it. */
export async function tournamentIs(prisma: PrismaClient, c: Club, status: "completed" | "live") {
  await prisma.event.update({ where: { id: c.event }, data: { status } });
}

/** Everything back to what the secretary's screen was drawn with. */
export async function drawn(prisma: PrismaClient, c: Club) {
  // What a row made beside the drawn ones goes first: a fourball's game, a pot at other holes, a card, a frozen handicap, a re-score line.
  await prisma.sideGame.deleteMany({ where: { stageId: c.stage, groupKey: { not: "" } } });
  await prisma.skinsPot.deleteMany({ where: { stageId: c.stage, id: { not: c.pot } } });
  await prisma.sideGame.deleteMany({ where: { stageId: c.casual.stage } });
  await prisma.skinsPot.deleteMany({ where: { stageId: c.casual.stage } });
  await prisma.stage.update({ where: { id: c.stage }, data: { teeSheet: "", teeSheetPublished: false } });
  await prisma.event.update({ where: { id: c.event }, data: { status: "draft" } });
  await prisma.scorecard.deleteMany({ where: { stageId: c.stage } });
  await prisma.roundHandicap.deleteMany({ where: { stageId: c.stage } });
  await prisma.auditLog.deleteMany({ where: { eventId: c.event, action: "round.recomputed" } });
  await prisma.stage.update({ where: { id: c.stage }, data: { handicapAllowance: DRAWN.allowance } });
  await prisma.sideGame.update({ where: { id: c.birdies }, data: { buyInCents: DRAWN.birdies, stakeNote: "" } });
  await prisma.sideGame.update({ where: { id: c.lowNet }, data: { buyInCents: DRAWN.lowNet, stakeNote: "" } });
  await prisma.skinsPot.update({ where: { id: c.pot }, data: { buyInCents: DRAWN.skins, stakeNote: "" } });
  await prisma.event.update({ where: { id: c.event }, data: { cupPointsToWin: DRAWN.cupPoints, cupHolderGroupId: DRAWN.holder } });
  // The league's week, its clubs, pairs, match and prize are made by the one row that needs them (`leagueWeek`), and go here.
  await prisma.prize.deleteMany({ where: { eventId: c.league } });
  await prisma.stage.deleteMany({ where: { eventId: c.league } });
  await prisma.player.deleteMany({ where: { eventId: c.league } });
  await prisma.group.deleteMany({ where: { eventId: c.league } });
  await prisma.event.update({
    where: { id: c.league },
    data: {
      leaguePoints: DRAWN.league.points, leagueMatchBonus: DRAWN.league.matchBonus, leaguePairs: DRAWN.league.pairs, leaguePlayoffClubs: DRAWN.league.playoffs,
      leagueAbsentPair: "",
    },
  });
}

/**
 * A LEAGUE WEEK WITH A MATCH MARKED "DID NOT TURN UP" AND A PRIZE AWARDED (LG-R6): two clubs, a pair each, one match between them
 * whose second pair did not turn up, written as the league's answer `absentAs` writes it (`absenceWritten`, the app's own writer, so
 * the match reads back as the app reads it), and a prize given to a player of the first club. The week is still going, so a change
 * of the answer would judge this match again.
 */
export async function leagueWeek(prisma: PrismaClient, c: Club, mark: string, absentAs: AbsentPairAnswer) {
  const week = (
    await prisma.stage.create({ data: { eventId: c.league, position: 0, type: "Round Robin", format: "Four-Ball", holes: 18, scoringBasis: "gross", matchKeptBy: "holes" } })
  ).id;
  const clubs: string[] = [];
  const players: string[] = [];
  const pairs: string[] = [];
  for (const n of [0, 1]) {
    const club = (await prisma.group.create({ data: { eventId: c.league, name: `${mark} league club ${n}`, position: n } })).id;
    clubs.push(club);
    players.push(
      (
        await prisma.player.create({
          data: { eventId: c.league, name: `${mark} Oriel Fenwick ${n}`, email: `${mark}-league-p${n}@example.invalid`, handicap: 10, seed: n + 1, status: "confirmed", groupId: club },
        })
      ).id,
    );
    pairs.push((await prisma.team.create({ data: { eventId: c.league, stageId: week, name: `${mark} pair ${n}`, clubGroupId: club } })).id);
  }
  const match = (
    await prisma.match.create({
      data: { eventId: c.league, stageId: week, groupId: clubs[0], round: 1, playerAId: players[0], playerBId: players[1], teamAId: pairs[0], teamBId: pairs[1], ...absenceWritten(pairs[1], absentAs, 18) },
    })
  ).id;
  const prize = (await prisma.prize.create({ data: { eventId: c.league, category: "Pair of the night", amount: 20, winnerId: players[0] } })).id;
  return { week, match, prize };
}

/** What the club holds now, read straight from the rows. */
export async function held(prisma: PrismaClient, c: Club) {
  const [stage, birdies, lowNet, pot, event, league, birdieIn, potIn] = await Promise.all([
    prisma.stage.findUniqueOrThrow({ where: { id: c.stage }, select: { handicapAllowance: true, format: true, type: true } }),
    prisma.sideGame.findUniqueOrThrow({ where: { id: c.birdies }, select: { buyInCents: true, stakeNote: true } }),
    prisma.sideGame.findUniqueOrThrow({ where: { id: c.lowNet }, select: { buyInCents: true } }),
    prisma.skinsPot.findUniqueOrThrow({ where: { id: c.pot }, select: { buyInCents: true, stakeNote: true } }),
    prisma.event.findUniqueOrThrow({ where: { id: c.event }, select: { cupPointsToWin: true, cupHolderGroupId: true } }),
    prisma.event.findUniqueOrThrow({ where: { id: c.league }, select: { leaguePoints: true, leagueMatchBonus: true, leaguePairs: true, leaguePlayoffClubs: true } }),
    prisma.sideGameEntry.count({ where: { sideGameId: c.birdies, confirmed: true, excluded: false } }),
    prisma.skinsEntry.count({ where: { potId: c.pot, confirmed: true } }),
  ]);
  return {
    allowance: stage.handicapAllowance,
    round: { format: stage.format, type: stage.type },
    birdies: birdies.buyInCents,
    birdieNote: birdies.stakeNote,
    lowNet: lowNet.buyInCents,
    skins: pot.buyInCents,
    skinsNote: pot.stakeNote,
    birdieEntrants: birdieIn,
    potEntrants: potIn,
    cup: { points: event.cupPointsToWin, holder: event.cupHolderGroupId },
    league: { points: league.leaguePoints, matchBonus: league.leagueMatchBonus, pairs: league.leaguePairs, playoffs: league.leaguePlayoffClubs },
  };
}

/**
 * HOW EACH PRESS REACHES ITS DOOR, IN ONE PLACE (the design, section 0.1: "a door with positional arguments takes it as one more
 * trailing object"). Three of the five doors take their facts by position, so a fact a person did not touch cannot be left out of the
 * press by leaving out a key; these say a fact NOT SENT as `undefined` in its place. The builder changes these to the shape chosen,
 * and no row changes. `seen` goes through `saw` (`a-press-says-what-it-saw.ts`), the one place that knows how a press says it.
 */
export interface Answer {
  ok: boolean;
  error?: string;
  needsConfirm?: boolean;
  /** The game a start made, or the one standing that it found was its own (rule 4): the design's `{ ok: true, id }`. */
  id?: string;
  /** The room the sentence ends with, as a link (Golf, "Stake on Money" 1; the design, section 5: the lock's `WayOut` shape). */
  where?: { says: string; href: string };
  /** The lock a refusal came from (`refuseIfLocked`): `{ scope: "money", by: "completed" }` on a completed tournament. */
  lock?: { scope: string; by: string };
}
type Door = (...args: unknown[]) => Promise<Answer>;
const trailing = (seen: Seen | undefined): unknown[] => (seen ? [saw({}, seen)] : []);

export const presses = (c: Club, doors: { saveSideGame: unknown; saveSkinsPot: unknown; setCupSettings: unknown; setLeagueSettings: unknown; setStageAllowance: unknown }) => ({
  /** A stake box on Money, left: `saveSideGame(round, kind, cents, group, note)`. The note is not sent (the box has none). */
  stake: (kind: "birdies" | "low-net", cents: number, seen?: Seen) => (doors.saveSideGame as Door)(c.stage, kind, cents, "", undefined, ...trailing(seen)),
  /** The stake box on a NAMED game's card (`Larch four — side game`, on Side games): the same press under the game's name. */
  groupStake: (kind: "birdies" | "low-net", cents: number, seen?: Seen, name: string = LARCH_FOUR) =>
    (doors.saveSideGame as Door)(c.stage, kind, cents, name, undefined, ...trailing(seen)),
  /** The field's game played for something else ("Something else", a note and no money): `saveSideGame(round, kind, 0, "", note)`. */
  note: (kind: "birdies" | "low-net", note: string, seen?: Seen) => (doors.saveSideGame as Door)(c.stage, kind, 0, "", note, ...trailing(seen)),
  /**
   * The start form (`SideBetStart`) starting a side game under a name (Larch four unless `at` says otherwise): a stake, or a note with
   * none, and the people ticked, in ONE press (`starting`). The design's sixth place, after the note.
   */
  start: (kind: string, cents: number, note: string, playerIds: readonly string[], at: Under = {}) =>
    (doors.saveSideGame as Door)(at.round ?? c.stage, kind, cents, at.name ?? LARCH_FOUR, note, starting(playerIds)),
  /** The start form starting a net skins game over all eighteen under a name, as `SideBetStart` sends it, with the people in the same press. */
  startSkins: (cents: number, note: string, playerIds: readonly string[], at: Under = {}) =>
    (doors.saveSkinsPot as Door)(at.round ?? c.stage, { buyInCents: cents, net: true, scope: "full", groupKey: at.name ?? LARCH_FOUR, stakeNote: note, ...starting(playerIds) }),
  /**
   * A press of the side game door that says NEITHER what it saw nor that it starts (Golf, "Gaps decided" (d)): what an old page open
   * across a release sends. `extra` is what rides in the sixth place: nothing at all, `{}`, or both words at once.
   */
  neither: (kind: string, cents: number, extra: unknown[] = [], name: string = LARCH_FOUR) =>
    (doors.saveSideGame as Door)(c.stage, kind, cents, name, "", ...extra),
  /** The same at the skins door: the start form's skins press with neither word in it, or with `extra` (`{}`, or both) spread in. */
  neitherSkins: (cents: number, extra: object = {}, name: string = LARCH_FOUR) =>
    (doors.saveSkinsPot as Door)(c.stage, { buyInCents: cents, net: true, scope: "full", groupKey: name, stakeNote: "", ...extra }),
  /** The skins card's Save: the field's net pot, over all eighteen unless the card's Holes say otherwise; no buy-in key when none is sent. */
  buyIn: (cents: number | undefined, seen?: Seen, scope: "full" | "front" | "back" = "full") => {
    const press = { net: true, scope, ...(cents === undefined ? {} : { buyInCents: cents }) };
    return (doors.saveSkinsPot as Door)(c.stage, seen ? saw(press, seen) : press);
  },
  /** The cup tile's Save: points to win and the holder, either of them left out when not sent. */
  cup: (sent: { pointsToWin?: number; holderGroupId?: string }, seen?: Seen) =>
    (doors.setCupSettings as Door)(sent.pointsToWin, sent.holderGroupId, ...trailing(seen)),
  /** The league's Save league settings: only the keys sent. */
  league: (sent: { points?: string; matchBonus?: number; pairs?: number; playoffs?: number; absentPair?: string }, seen?: Seen) =>
    (doors.setLeagueSettings as Door)(seen ? saw(sent, seen) : sent),
  /** The allowance line's Save (`force` is the answer to "cards are in", nothing else). */
  allowance: (percent: number, force: boolean, seen?: Seen) => (doors.setStageAllowance as Door)(c.stage, percent, force, ...trailing(seen)),
});
