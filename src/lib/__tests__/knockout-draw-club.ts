import type { PrismaClient } from "@prisma/client";
import { parseBracketDraw } from "@/lib/domain/bracket";
import { clubToday } from "@/lib/domain/club-clock";
import { levelForTheLastPlace } from "../services/bracket-view";
import { loadEventStateUncached } from "../services/tournament";

/**
 * A KNOCKOUT AND THE ROUND BEFORE IT, ON REAL ROWS, for the tests of the second knockout draw change (the Golf Product Lead's two
 * rulings of 20 Dec 2026). Invented people only. It sets a tournament up and reads its draw back: every press is the test's own.
 *
 * A player's ENTRY is his place in the list he is given in (`seed`). The rows are written in the opposite order, so an order that
 * only happens to be the order of the rows is never taken for the order of entry.
 */
export const ZONE = "Europe/London";
export const BY_HAND = "Other (scored by hand)";
export const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
const STROKE_INDEX = [7, 3, 15, 11, 1, 9, 17, 5, 13, 8, 4, 16, 12, 2, 10, 18, 6, 14];
/** A whole card `n` strokes over the par of 72, one a hole from the 1st. Up to eighteen. */
export const over = (n: number) => PARS.map((par, hole) => par + (hole < n ? 1 : 0));

export const dayFromNow = (days: number) => {
  const [y, m, d] = clubToday(ZONE).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days, 12)).toISOString().slice(0, 10);
};

/** A handicap as it is stored: the figure (a plus below nought), over nine holes, or null for nobody gave one. */
export type Figure = number | { overNine: number } | null;
export interface Round {
  type: string;
  format: string;
  scoringBasis: string;
  playedOn: string;
  holes?: number;
  description?: string;
  closedAt?: Date;
}
export const medal = (more: Partial<Round> = {}): Round => ({ type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross", playedOn: dayFromNow(-1), ...more });
export const byHand = (more: Partial<Round> = {}): Round => medal({ format: BY_HAND, ...more });
export const knockout = (): Round => ({ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross", playedOn: dayFromNow(3) });

export interface SetUp {
  format: "stroke" | "match";
  rounds: Round[];
  field: Record<string, Figure>;
  /** Who is in which flight of the tournament, by name; everybody in one where left out. */
  flights?: Record<string, readonly string[]>;
  /** How many go through: so many overall, or so many from each flight. */
  top?: number;
  each?: number;
  inFlights?: boolean;
}
export interface Club {
  eventId: string;
  stages: string[];
  id: Record<string, string>;
}

/** What anybody sees of one draw's first round: who plays whom, and who has nobody to play. */
export interface FirstRound {
  ties: string[];
  byes: string[];
}

export function knockoutDrawClub(rows: PrismaClient, tag: string) {
  let organizationId = "";
  let n = 0;

  const open = async () => {
    await rows.organization.deleteMany({ where: { name: { startsWith: tag } } });
    organizationId = (await rows.organization.create({ data: { name: `${tag} org`, kind: "club", timeZone: ZONE } })).id;
  };
  const close = async () => {
    await rows.event.deleteMany({ where: { name: { startsWith: tag } } });
    await rows.organization.deleteMany({ where: { name: { startsWith: tag } } });
    await rows.$disconnect();
  };

  const tournament = async (o: SetUp): Promise<Club> => {
    n += 1;
    const { id: eventId } = await rows.event.create({
      data: {
        organizationId, name: `${tag} ${n}`, status: "live", shape: "series", dates: "", course: "", city: "", address: "", regDeadline: "",
        format: o.format, qualifyMode: o.each ? "perFlight" : "overall", qualifyOverall: o.top ?? 4, qualifyPerGroup: o.each ?? 2,
        bracketMode: o.inFlights ? "flights" : "single", shareToken: `${tag}-${process.pid}-${n}`,
        customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(STROKE_INDEX),
      },
      select: { id: true },
    });
    const names = Object.keys(o.field);
    const flightOf: Record<string, string> = {};
    for (const [position, [name, who]] of Object.entries(o.flights ?? { A: names }).entries()) {
      const { id } = await rows.group.create({ data: { eventId, name, position } });
      for (const w of who) flightOf[w] = id;
    }
    const stages: string[] = [];
    for (const [position, round] of o.rounds.entries()) stages.push((await rows.stage.create({ data: { eventId, position, holes: 18, ...round } })).id);
    const id: Record<string, string> = {};
    for (const w of [...names].reverse()) {
      const figure = o.field[w];
      const index =
        figure === null
          ? { handicap: 0, handicapSource: "none" }
          : typeof figure === "number"
            ? { handicap: figure, handicapSource: "manual" }
            : { handicap: figure.overNine, handicapSource: "manual", handicapType: "9" };
      const email = `${tag}.${n}.${w}@example.invalid`.toLowerCase();
      id[w] = (await rows.player.create({ data: { eventId, groupId: flightOf[w], name: `${tag} ${w}`, email, ...index, seed: names.indexOf(w) + 1, status: "confirmed" } })).id;
    }
    return { eventId, stages, id };
  };

  /** Whole cards, gross, by strokes over par. */
  const cards = async (t: Club, round: number, scores: Record<string, number>) => {
    for (const [w, strokes] of Object.entries(scores))
      await rows.scorecard.create({ data: { eventId: t.eventId, stageId: t.stages[round], playerId: t.id[w], strokes: JSON.stringify(over(strokes)) } });
  };

  const short = (name: string) => name.replace(`${tag} `, "");
  const nameOf = (t: Club, id: string) => Object.keys(t.id).find((w) => t.id[w] === id) ?? id;

  /** The draw written down, in its order, or nobody where there is none. */
  const stored = async (t: Club): Promise<string[]> => {
    const { bracketDraw } = await rows.event.findUniqueOrThrow({ where: { id: t.eventId }, select: { bracketDraw: true } });
    return (parseBracketDraw(bracketDraw) ?? []).map((id) => nameOf(t, id));
  };

  type View = { rounds: { matches: { a: { playerId: string | null; name: string }; b: { playerId: string | null; name: string } }[] }[] };
  const firstRoundOf = (view: View): FirstRound => {
    const matches = view.rounds[0]?.matches ?? [];
    return {
      ties: matches.filter((m) => m.a.playerId && m.b.playerId).map((m) => `${short(m.a.name)} v ${short(m.b.name)}`).sort(),
      byes: matches.filter((m) => !m.a.playerId !== !m.b.playerId).map((m) => short(m.a.playerId ? m.a.name : m.b.name)).sort(),
    };
  };
  /** One bracket: what is on the Bracket, and what is written down. */
  const draw = async (t: Club): Promise<FirstRound & { stored: string[] }> => {
    const state = (await loadEventStateUncached(t.eventId))!;
    return { ...firstRoundOf(state.brackets.winners), stored: await stored(t) };
  };
  /** Who the Bracket says are level for a last qualifying place. */
  const level = async (t: Club): Promise<string[][]> => {
    const state = (await loadEventStateUncached(t.eventId))!;
    return levelForTheLastPlace(state).filter((g) => g.length > 1).map((g) => g.map(short).sort());
  };
  /** Everything the tournament holds, to be the same before and after a press that is refused. */
  const everything = async (t: Club) => {
    const where = { eventId: t.eventId };
    const orderBy = { id: "asc" } as const;
    return {
      event: await rows.event.findUniqueOrThrow({ where: { id: t.eventId } }),
      flights: await rows.group.findMany({ where, orderBy }),
      rounds: await rows.stage.findMany({ where, orderBy }),
      players: await rows.player.findMany({ where, orderBy }),
      cards: await rows.scorecard.findMany({ where, orderBy }),
      matches: await rows.match.findMany({ where, orderBy }),
      results: await rows.bracketWinner.findMany({ where, orderBy }),
      reports: await rows.bracketReport.findMany({ where, orderBy }),
      record: await rows.auditLog.findMany({ where, orderBy }),
    };
  };
  /** The lines of Recent changes added since `seen`, of these two kinds: the arrangement's, and a round closed or asked again. */
  const linesNow = async (t: Club) => (await rows.auditLog.findMany({ where: { eventId: t.eventId }, select: { id: true } })).map((l) => l.id);
  const recorded = async (t: Club, seen: string[]) =>
    (await rows.auditLog.findMany({ where: { eventId: t.eventId, id: { notIn: seen }, action: { in: ["knockout.arrangement", "round-closed"] } }, select: { action: true, detail: true } }))
      .map((l) => `${l.action}: ${l.detail}`)
      .sort();

  return { open, close, tournament, cards, stored, firstRoundOf, draw, level, everything, linesNow, recorded, short, nameOf };
}
