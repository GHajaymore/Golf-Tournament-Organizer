import type { PrismaClient } from "@prisma/client";

/**
 * THE CUP THE "WORKED AGAIN" ROWS ARE PLAYED IN (#1603, 2 Jan 2027): a throwaway club and a live cup of two teams of two, Ann and
 * Bea (Aces) against Cal and Dee (Blues), one session kept on stroke cards, its one match added and announced on Team cup and
 * every card saved on Score entry. Par 4 all the way round, stroke index 1 to 18 in hole order, no tees: a player's course
 * handicap is the index given. Every row is marked with the caller's `zz-` tag, invented names and `@example.invalid`.
 *
 * The actions are HANDED IN: each test file mocks who is signed in before it loads them, and this file loads none.
 */
export type Won = "A" | "B" | "H" | null;
export type Who = "Ann" | "Bea" | "Cal" | "Dee";
export type Ball = { strokes: (number | null)[]; pickedUp: boolean[] };
export const HOLES = 18;
export const EVERYBODY: Who[] = ["Ann", "Bea", "Cal", "Dee"];

/** A card of one figure. The holes named, by their NUMBER, hold something else: a figure, null for nothing returned, "P" for picked up. */
export function ball(figure: number, over: Record<number, number | null | "P"> = {}): Ball {
  const strokes: (number | null)[] = [];
  const pickedUp: boolean[] = [];
  for (let n = 1; n <= HOLES; n += 1) {
    const cell: number | null | "P" = n in over ? over[n] : figure;
    strokes.push(cell === "P" ? null : cell);
    pickedUp.push(cell === "P");
  }
  return { strokes, pickedUp };
}

/** A match of eighteen holes: `rest` on every hole but the ones named by their NUMBER. */
export function holesAre(rest: Won, over: Record<number, Won> = {}): Won[] {
  return Array.from({ length: HOLES }, (_, i): Won => ((i + 1) in over ? over[i + 1] : rest));
}

export type CupDoors = {
  addCupMatch: typeof import("@/app/actions/cup").addCupMatch;
  publishCupLineup: typeof import("@/app/actions/cup").publishCupLineup;
  saveTeamScorecard: typeof import("@/app/actions/tournament").saveTeamScorecard;
  cupBoard: typeof import("@/lib/services/cup").cupBoard;
};

export type CupOptions = {
  /** Four-Ball: each partner plays a ball. Foursomes: one ball, and one card, a side. */
  format?: "Four-Ball" | "Foursomes";
  basis?: "gross" | "net";
  /** How many of a side's balls count on a hole; the format's own (one) when left out. */
  countBest?: number;
  /** The committee's allowance, in per cent; the format's own when left out. */
  allowance?: number;
  /** "cards" as the committee chose it, or "" where nobody has said. */
  keptBy?: "cards" | "";
  /** Handicap indexes; scratch when left out. */
  indexes?: Partial<Record<Who, number>>;
  /** An address other than the fixture's own, for a player who signs in. */
  emails?: Partial<Record<Who, string>>;
  /** Columns of the tournament beyond the fixture's. */
  event?: Record<string, unknown>;
};

const ok = (answer: unknown): boolean => typeof answer === "object" && answer !== null && (answer as { ok?: unknown }).ok === true;

export function cupOnCards(prisma: PrismaClient, doors: CupDoors, session: { eventId: string }, tag: string) {
  let organizationId = "";
  let made = 0;

  async function cleanup() {
    await prisma.event.deleteMany({ where: { name: { startsWith: tag } } });
    await prisma.organization.deleteMany({ where: { name: { startsWith: tag } } });
  }

  /** Before all: anything a stopped run left is taken away, and the club is made. */
  async function openClub() {
    await cleanup();
    organizationId = (await prisma.organization.create({ data: { name: `${tag} club`, kind: "club", timeZone: "UTC" } })).id;
  }

  /** A live cup and its one session; the match added and announced on Team cup. The signed-in desk is at this cup from here on. */
  async function makeCup(o: CupOptions = {}) {
    const format = o.format ?? "Four-Ball";
    made += 1;
    const { id: eventId } = await prisma.event.create({
      data: {
        organizationId, name: `${tag} ${made}`, status: "live", shape: "tournament", format: "match", dates: "", course: "Home", city: "", address: "", regDeadline: "",
        capacity: 0, shareToken: `${tag}-${process.pid}-${made}-${Date.now()}`, scoreEntryBy: "players", scoreEntryWindow: "during",
        customPars: JSON.stringify(new Array(HOLES).fill(4)), customYards: JSON.stringify(new Array(HOLES).fill(400)),
        customStrokeIndex: JSON.stringify(Array.from({ length: HOLES }, (_, i) => i + 1)),
        ...(o.event ?? {}),
      },
    });
    session.eventId = eventId;
    const p = {} as Record<Who, string>;
    const teams: string[] = [];
    for (const [position, [team, pair]] of ([["Aces", ["Ann", "Bea"]], ["Blues", ["Cal", "Dee"]]] as [string, Who[]][]).entries()) {
      const flight = await prisma.group.create({ data: { eventId, name: team, position } });
      teams.push(flight.id);
      for (const [i, who] of pair.entries()) {
        const email = o.emails?.[who] ?? `${tag}.${made}.${who}@example.invalid`.toLowerCase();
        p[who] = (
          await prisma.player.create({
            data: { eventId, name: `${tag} ${who}`, email, handicap: o.indexes?.[who] ?? 0, seed: position * 2 + i + 1, status: "confirmed", groupId: flight.id },
          })
        ).id;
      }
    }
    const stage = await prisma.stage.create({
      data: {
        eventId, position: 0, type: "Team Session", format, description: format === "Foursomes" ? "foursomes" : "fourball", holes: HOLES,
        scoringBasis: o.basis ?? "gross", matchKeptBy: o.keptBy ?? "cards",
        ...(o.countBest ? { countBest: o.countBest } : {}),
        ...(o.allowance ? { handicapAllowance: o.allowance } : {}),
      },
    });
    const added = await doors.addCupMatch(stage.id, [p.Ann, p.Bea], [p.Cal, p.Dee]);
    if (!ok(added)) throw new Error(`STAGING: Team cup did not add the match: ${JSON.stringify(added)}`);
    const announced = await doors.publishCupLineup(stage.id);
    if (!ok(announced)) throw new Error(`STAGING: Team cup did not announce the lineup: ${JSON.stringify(announced)}`);
    const match = await prisma.match.findFirstOrThrow({ where: { eventId, stageId: stage.id }, select: { id: true, teamAId: true, teamBId: true } });
    return { eventId, stageId: stage.id, teams, p, match };
  }
  type Cup = Awaited<ReturnType<typeof makeCup>>;

  const sideOf = (c: Cup, who: Who): string => (who === "Ann" || who === "Bea" ? c.match.teamAId : c.match.teamBId);

  /** Score entry saves one player's card, as the desk types it. */
  async function cardIn(c: Cup, who: Who, card: Ball) {
    const saved = await doors.saveTeamScorecard(sideOf(c, who), c.p[who], c.match.id, card.strokes, card.pickedUp);
    if (!ok(saved)) throw new Error(`STAGING: ${who}'s card was not saved: ${JSON.stringify(saved)}`);
  }

  /** Score entry saves the one card of a side that plays one ball (foursomes): filed under the side, and under nobody. */
  async function sideCardIn(c: Cup, side: "Aces" | "Blues", strokes: (number | null)[]) {
    const saved = await doors.saveTeamScorecard(side === "Aces" ? c.match.teamAId : c.match.teamBId, "", c.match.id, strokes);
    if (!ok(saved)) throw new Error(`STAGING: the ${side}' card was not saved: ${JSON.stringify(saved)}`);
  }

  /** The match as the staff's cup board shows it, with the holes it is stored with. */
  async function asItStands(c: Cup) {
    const read = await doors.cupBoard(c.eventId, { staff: true });
    if (!read.ok) throw new Error(`STAGING: the cup board did not read (${read.reason})`);
    const shown = read.board.sessions[0];
    const m = shown.matches[0];
    const row = await prisma.match.findUniqueOrThrow({ where: { id: c.match.id }, select: { holes: true } });
    return {
      m,
      announced: shown.published,
      holes: JSON.parse(row.holes) as Won[],
      point: { aces: m.state.points[0], blues: m.state.points[1], result: m.state.label, status: m.state.status, concededBy: m.conceded },
      cup: { aces: read.board.tally.a, blues: read.board.tally.b },
    };
  }

  /** Every card of the match as it is stored: what no leaving press may lose. */
  async function cardsStored(c: Cup) {
    const rows = await prisma.teamScorecard.findMany({ where: { eventId: c.eventId, stageId: c.stageId }, select: { teamId: true, playerId: true, strokes: true, pickedUp: true } });
    return rows.map((r) => `${r.teamId} ${r.playerId} ${r.strokes} ${r.pickedUp}`).sort();
  }

  return { cleanup, openClub, makeCup, cardIn, sideCardIn, asItStands, cardsStored };
}
export type Cup = Awaited<ReturnType<ReturnType<typeof cupOnCards>["makeCup"]>>;

export type DeskDoors = {
  removeSignup: typeof import("@/app/actions/tournament").removeSignup;
  disqualifyPlayer: typeof import("@/app/actions/disqualify").disqualifyPlayer;
};

/** The two ways the desk takes somebody out of the field; each answers what the desk is told. */
export function deskDoors(actions: DeskDoors): { gone: string; leave: (playerId: string) => Promise<string> }[] {
  return [
    {
      gone: "withdrawn",
      leave: async (playerId) => {
        const res = await actions.removeSignup(playerId);
        if (!ok(res) || (res as { outcome?: string }).outcome !== "withdrawn") throw new Error(`STAGING: the withdrawal: ${JSON.stringify(res)}`);
        return (res as { said?: string }).said ?? "";
      },
    },
    {
      gone: "disqualified",
      leave: async (playerId) => {
        const res = await actions.disqualifyPlayer(playerId, "zz did not come back for the afternoon singles");
        if (!ok(res)) throw new Error(`STAGING: the disqualification: ${JSON.stringify(res)}`);
        return (res as { said?: string }).said ?? "";
      },
    },
  ];
}
