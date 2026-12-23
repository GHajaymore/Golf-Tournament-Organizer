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

/**
 * WHAT A PERSON SAW OF A STAKE OR A BUY-IN IS THE STAKE AND ITS NOTE (the Golf Product Lead's ruling, "Piece D, Fable, 23 Dec", 1):
 * a game carries money or a note ("for a pint"), never both, so the two are ONE fact, "what it is played for", and a figure in cents
 * alone cannot say "saw a pint". Every press of the two money doors says what it saw through this, in the door's own units (cents,
 * the note as stored). The builder changes this and `NOTHING_THERE` to the shape chosen, and no row changes.
 */
export const stakeSeen = (buyInCents: number, stakeNote = ""): Seen => ({ buyInCents, stakeNote });
/**
 * What a press that STARTS a game saw of it: nothing there (ruling 1, the start form; ruling 2, a skins card's new holes). Nothing is
 * held, so nothing is compared and the figure on screen travels as the create; a game that does stand there was not seen, and the
 * start is refused naming it. If the builder says "nothing there" as the absence of a saw, change it here, never in a row.
 */
export const NOTHING_THERE: Seen = { buyInCents: null, stakeNote: null };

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
  return {
    org, event, stage, players, birdies, lowNet, pot, larch, rowan, leagueOrg, league,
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

/** Everything back to what the secretary's screen was drawn with. */
export async function drawn(prisma: PrismaClient, c: Club) {
  // What a row made beside the drawn ones goes first: a fourball's game, a pot at other holes, a card, a frozen handicap, a re-score line.
  await prisma.sideGame.deleteMany({ where: { stageId: c.stage, groupKey: { not: "" } } });
  await prisma.skinsPot.deleteMany({ where: { stageId: c.stage, id: { not: c.pot } } });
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
}
type Door = (...args: unknown[]) => Promise<Answer>;
const trailing = (seen: Seen | undefined): unknown[] => (seen ? [saw({}, seen)] : []);

export const presses = (c: Club, doors: { saveSideGame: unknown; saveSkinsPot: unknown; setCupSettings: unknown; setLeagueSettings: unknown; setStageAllowance: unknown }) => ({
  /** A stake box on Money, left: `saveSideGame(round, kind, cents, group, note)`. The note is not sent (the box has none). */
  stake: (kind: "birdies" | "low-net", cents: number, seen?: Seen) => (doors.saveSideGame as Door)(c.stage, kind, cents, "", undefined, ...trailing(seen)),
  /** The field's game played for something else ("Something else", a note and no money): `saveSideGame(round, kind, 0, "", note)`. */
  note: (kind: "birdies" | "low-net", note: string, seen?: Seen) => (doors.saveSideGame as Door)(c.stage, kind, 0, "", note, ...trailing(seen)),
  /** The start form (`SideBetStart`) starting Larch four's own game: a stake, or a note with none, under the fourball's name. */
  start: (kind: "birdies" | "low-net", cents: number, note: string, seen?: Seen) =>
    (doors.saveSideGame as Door)(c.stage, kind, cents, LARCH_FOUR, note, ...trailing(seen)),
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
