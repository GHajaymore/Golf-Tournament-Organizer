import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * NOBODY WHO MISSED A CUT THAT WAS MADE IS DRAWN INTO THE KNOCKOUT: THE HARDER CASES (the Golf Product Lead's ruling of
 * 20 Dec 2026, section 2; the QA Director's list of tests owed before the cure is built, items 1 to 9). The first 26 rows
 * are in `a-cut-player-is-never-drawn.audit.test.ts`; this file is the rest, on real rows, pressed through the app's own
 * doors.
 *
 * EVERY DRAW IS WORKED BY HAND from the ruling, never from the app: cross out whoever a cut that was made left out and
 * whoever has gone, read the order down (the medal's, the medals' total, or the round robin's table), stop at the number
 * (overall, or flight by flight with no flight filled from another), first plays last and the byes go to the top. A short
 * draw is never made up with somebody who was cut. The working of each row is in the hard-cases table that goes with
 * this file.
 *
 *   1  a knockout by flight after a cut, one flight short (and one empty), divided by flights, split by place
 *   2  a round robin cut by flight, and cut overall
 *   3  a percentage cut
 *   4  a cut line settled by countback and by lot, the number to qualify equal to the cut's
 *   5  walkovers: somebody who made the cut and played nothing stays in
 *   6  two cuts; two rounds by hand after one cut
 *   7  a cut that is set but never made puts nobody out; one made larger brings a player back
 *   8  the second medal still open
 *   9  the second medal (or round robin) closed with nothing in it
 *
 *   and, at the foot, the doors the redraw brought (23 Dec): a report waiting, the first result, a press that waited for the lock,
 *   and a cut set, made again or left owing after the draw is out
 *
 *   and what the review of 24 Dec asked for: a round that can always be closed once a tie is played (F1), the press the words name
 *   is there and works, for every way of dividing (F2), a draw that could not be asked is said to be (F3), and the draw published
 *   by the very close that makes the cut (F4)
 *
 * Two questions a row, kept apart: whether anybody who missed the cut is drawn, and whether the whole draw is right.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-cut-player-is-never-drawn-more.audit.test.ts
 */
let session: Record<string, unknown> | null = null;
/** The draw cannot be asked at all: the database went away after the round was deleted, say. Off unless a row turns it on. */
const drawAsk = vi.hoisted(() => ({ fails: false, screensTold: 0 }));
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => void (drawAsk.screensTold += 1), revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: () => {} }),
  useSearchParams: () => null,
}));
vi.mock("@/lib/services/knockout-result", async (original) => {
  const real = await original<typeof import("@/lib/services/knockout-result")>();
  return {
    ...real,
    drawAgainAfterACut: async (eventId: string, stageId: string) => {
      if (drawAsk.fails) throw new Error("zz the draw was not asked");
      return real.drawAgainAfterACut(eventId, stageId);
    },
  };
});
vi.mock("@/lib/services/push", async (original) => ({ ...(await original<typeof import("@/lib/services/push")>()), sendPushTo: async () => {} }));

import {
  divideIntoFlights,
  generateNextRound,
  moveFlightPlayer,
  openCorrection,
  recordTieResult,
  rejectBracketReport,
  removeSignup,
  removeStage,
  setEventStatus,
  setRoundClosed,
  setStageCut,
  settleCutTie,
} from "@/app/actions/tournament";
import { checkTheDraw } from "@/app/actions/knockout-results";
import { parseBracketDraw } from "@/lib/domain/bracket";
import { parseFlightPlan } from "@/lib/domain/bracket-flights";
import { clubToday } from "@/lib/domain/club-clock";
import { bracketDraws } from "@/lib/domain/my-tie";
import { cutMadeAgainWords, inNoFlightWords } from "@/lib/domain/who-may-be-drawn";
import { levelForTheLastPlace, playOffAtTheCutWords } from "../services/bracket-view";
import { bracketFlightsPropsOf } from "../services/bracket-flights-props";
import { divisionFollowsTheCut } from "../services/cut-record";
import { loadEventStateUncached } from "../services/tournament";
import { reportOnThePage } from "./report-on-the-page";
import { completeAnyway } from "./complete-anyway";

const prisma = new PrismaClient();
const TAG = "zz-cut-more";
const ZONE = "Europe/London";

const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
const STROKE_INDEX = [7, 3, 15, 11, 1, 9, 17, 5, 13, 8, 4, 16, 12, 2, 10, 18, 6, 14];
/** A whole card `n` strokes over the par of 72, one a hole from the 1st. */
const over = (n: number) => PARS.map((par, hole) => par + (hole < n ? 1 : 0));
/** Four over too, but one of the four on the 18th: a worse last nine than `over(4)`, so the countback puts it behind. */
const FOUR_OVER_LATE = PARS.map((par, hole) => par + (hole < 3 || hole === 17 ? 1 : 0));
const LEVEL_ON_76: Record<string, number | number[]> = { Ann: 0, Ben: 2, Cal: 3, Dee: over(4), Eve: FOUR_OVER_LATE, Fay: 7 };
const dayFromNow = (days: number) => {
  const [y, m, d] = clubToday(ZONE).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days, 12)).toISOString().slice(0, 10);
};

/** In their order of entry, which is their order by handicap too: the two who miss most cuts lead it. */
const ENTRY = ["Fay", "Eve", "Dee", "Ann", "Cal", "Ben"];
const HANDICAPS: Record<string, number> = { Fay: 2, Eve: 4, Dee: 12, Ann: 14, Cal: 16, Ben: 18 };
/** Inside each of the two flights the handicaps follow the medal, so a draw divided by flights is seeded the same either way; Fay, who is cut, has the lowest. */
const FLIGHT_HANDICAPS: Record<string, number> = { Ann: 2, Ben: 4, Cal: 12, Dee: 14, Eve: 16, Fay: 1 };
/** Strokes over par in the medal, gross. */
const MEDAL: Record<string, number> = { Ann: 0, Ben: 2, Cal: 3, Dee: 4, Eve: 6, Fay: 7 };
const LEVEL: Record<string, number> = { ...MEDAL, Eve: 4 };
const LEVEL_THREE: Record<string, number> = { ...MEDAL, Eve: 4, Fay: 4 };
/** Golf's two flights: everybody in A is ahead of everybody in B. */
const BY_FLIGHT: Record<string, number> = { Ann: 0, Ben: 2, Cal: 3, Dee: 6, Eve: 8, Fay: 9 };
const TWO_FLIGHTS: Record<string, string[]> = { A: ["Ann", "Ben", "Cal"], B: ["Dee", "Eve", "Fay"] };
/** A second medal that changes the order: over 36 holes Ann 1, Dee 5, Ben 7, Cal 9, Eve 10. */
const SECOND_MEDAL: Record<string, number> = { Ann: 1, Ben: 5, Cal: 6, Dee: 1, Eve: 4 };

interface Round {
  type: string;
  format: string;
  scoringBasis: string;
  playedOn: string;
  cutEnabled?: boolean;
  cutScope?: string;
  cutMode?: string;
  cutCount?: number;
  cutPercent?: number;
  cutTies?: string;
}
const medal = (more: Partial<Round> = {}): Round => ({ type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross", playedOn: dayFromNow(-1), ...more });
const byHand = (more: Partial<Round> = {}): Round => medal({ format: "Other (scored by hand)", ...more });
const roundRobin = (more: Partial<Round> = {}): Round => medal({ type: "Round Robin", format: "Match Play", ...more });
const knockout = (): Round => ({ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross", playedOn: dayFromNow(3) });
const cutTo = (cutCount: number, more: Partial<Round> = {}): Partial<Round> => ({ cutEnabled: true, cutMode: "count", cutCount, ...more });
/** The count is left at the app's default of 16 on purpose: a cut read as a count would send everybody through. */
const cutToPercent = (cutPercent: number, more: Partial<Round> = {}): Partial<Round> => ({ cutEnabled: true, cutMode: "percent", cutPercent, ...more });

interface SetUp {
  rounds: Round[];
  /** How many go through: so many overall, or so many from each flight. */
  top?: number;
  each?: number;
  format?: "stroke" | "match";
  flights?: Record<string, string[]>;
  handicaps?: Record<string, number>;
  /** How the knockout is arranged: one draw, split in two by place, or one draw a flight. */
  mode?: "single" | "split" | "flights";
}
interface Tournament {
  eventId: string;
  stages: string[];
  id: Record<string, string>;
  flightOf: Record<string, string>;
}

let organizationId = "";
let made = 0;

const staffOf = (eventId: string) => {
  session = { eventId, email: `${TAG}.staff@example.invalid`, viewRole: "admin", name: "zz staff", role: "admin", userId: "zz", accountId: "" };
};

const tournament = async (o: SetUp): Promise<Tournament> => {
  made += 1;
  const { id: eventId } = await prisma.event.create({
    data: {
      organizationId, name: `${TAG} ${made}`, status: "live", shape: "series", dates: "", course: "", city: "", address: "", regDeadline: "",
      format: o.format ?? "stroke", qualifyMode: o.each ? "perFlight" : "overall", qualifyOverall: o.top ?? 4, qualifyPerGroup: o.each ?? 2,
      bracketMode: o.mode ?? "single", shareToken: `${TAG}-${process.pid}-${made}`,
      customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(STROKE_INDEX),
    },
    select: { id: true },
  });
  const flightOf: Record<string, string> = {};
  for (const [position, [name, who]] of Object.entries(o.flights ?? { A: ENTRY }).entries()) {
    const { id } = await prisma.group.create({ data: { eventId, name, position } });
    for (const w of who) flightOf[w] = id;
  }
  const stages: string[] = [];
  for (const [position, round] of o.rounds.entries()) stages.push((await prisma.stage.create({ data: { eventId, position, holes: 18, ...round } })).id);
  const id: Record<string, string> = {};
  for (const [at, w] of ENTRY.entries()) {
    const email = `${TAG}.${made}.${w}@example.invalid`.toLowerCase();
    const handicap = (o.handicaps ?? HANDICAPS)[w];
    id[w] = (await prisma.player.create({ data: { eventId, groupId: flightOf[w], name: `${TAG} ${w}`, email, handicap, handicapSource: "manual", seed: at + 1, status: "confirmed" } })).id;
  }
  staffOf(eventId);
  return { eventId, stages, id, flightOf };
};

const nameOf = (t: Tournament, id: string) => Object.keys(t.id).find((w) => t.id[w] === id) ?? "somebody else";
/** Whole cards, approved, over the blank ones a cut gave out: so many over par, or the card itself. */
const cards = async (t: Tournament, round: number, scores: Record<string, number | number[]>) => {
  for (const [w, s] of Object.entries(scores)) {
    const of = { stageId: t.stages[round], playerId: t.id[w] };
    const card = { strokes: JSON.stringify(Array.isArray(s) ? s : over(s)), status: "approved" };
    await prisma.scorecard.upsert({ where: { stageId_playerId: of }, create: { eventId: t.eventId, ...of, ...card }, update: card });
  }
};
const only = (scores: Record<string, number>, who: string[]) => Object.fromEntries(who.map((w) => [w, scores[w]]));
/** Won 10 and 8 by the one whose name comes first in the alphabet, so the table reads Ann, Ben, Cal and so on down. */
const wonBy = (side: "A" | "B") => JSON.stringify(PARS.map((_, hole) => (hole < 10 ? side : null)));
/**
 * Everybody meets everybody, the earlier name always winning: 5, 4, 3, 2, 1 and 0 wins. Each match in its players' flight
 * where they share one. `walkovers`: every match of this player is a walkover, no hole played, the later name conceding.
 */
const everybodyMeets = async (t: Tournament, round: number, walkovers = "") => {
  const first = Object.values(t.flightOf)[0];
  const who = [...ENTRY].sort();
  for (const [i, a] of who.entries())
    for (const [j, b] of who.entries()) {
      if (i >= j) continue;
      const groupId = t.flightOf[a] === t.flightOf[b] ? t.flightOf[a] : first;
      const walkedOver = walkovers === a || walkovers === b;
      await prisma.match.create({
        data: {
          eventId: t.eventId, stageId: t.stages[round], groupId, round: ((i + j) % 5) + 1, playerAId: t.id[a], playerBId: t.id[b],
          holes: walkedOver ? "[]" : wonBy("A"), forfeitedBy: walkedOver ? t.id[b] : "", scoreStatus: "approved",
        },
      });
    }
};
/**
 * A round robin played inside each flight, as a club plays one by flight: the earlier name always wins, A's ties by more.
 * Ann beats Ben 6&5 and Cal 10&8, Ben beats Cal 10&8; Dee beats Eve and Fay 6&5, Eve beats Fay 6&5. So the table reads
 * Ann (2 won, +16), Dee (2, +12), Ben (1, +4), Eve (1, 0), Fay (0, -12), Cal (0, -20).
 */
const meetsInEachFlight = async (t: Tournament, round: number) => {
  const won = (margin: 6 | 10) => JSON.stringify(PARS.map((_, hole) => (hole < margin ? "A" : margin === 6 && hole < 13 ? "H" : null)));
  const ties: [string, string, 6 | 10][] = [["Ann", "Ben", 6], ["Ann", "Cal", 10], ["Ben", "Cal", 10], ["Dee", "Eve", 6], ["Dee", "Fay", 6], ["Eve", "Fay", 6]];
  for (const [at, [a, b, margin]] of ties.entries())
    await prisma.match.create({
      data: { eventId: t.eventId, stageId: t.stages[round], groupId: t.flightOf[a], round: (at % 3) + 1, playerAId: t.id[a], playerBId: t.id[b], holes: won(margin), scoreStatus: "approved" },
    });
};
/** The matches the app drew, each won by the earlier name; every match of `concedes` given away by him, no hole played. */
const playTheDrawnMatches = async (t: Tournament, round: number, concedes = "") => {
  const drawn = await prisma.match.findMany({ where: { stageId: t.stages[round] }, select: { id: true, playerAId: true, playerBId: true } });
  for (const m of drawn) {
    const [a, b] = [nameOf(t, m.playerAId), nameOf(t, m.playerBId)];
    const data = concedes === a || concedes === b ? { holes: "[]", forfeitedBy: t.id[concedes] } : { holes: wonBy(a < b ? "A" : "B") };
    await prisma.match.update({ where: { id: m.id }, data: { ...data, scoreStatus: "approved" } });
  }
};

/** THE PRESSES. Each must be taken: a refused press would prove nothing. */
const close = async (t: Tournament, round: number) => {
  const answer = await setRoundClosed(t.stages[round], true, true);
  expect(answer.ok, `SET-UP: round ${round + 1} closes: ${answer.error ?? ""}`).toBe(true);
};
const reopen = async (t: Tournament, round: number) => expect((await setRoundClosed(t.stages[round], false)).ok, `SET-UP: round ${round + 1} opens again`).toBe(true);
const correction = async () => expect(await openCorrection("rounds", "The committee set it up wrongly"), "SET-UP: the correction opens").toEqual({ ok: true });
const cutSet = async (t: Tournament, round: number, count: number) => {
  const answer = await setStageCut(t.stages[round], true, "count", count, 50);
  expect(answer.ok, `SET-UP: the cut is set: ${answer.error ?? ""}`).toBe(true);
};
const takesTheNextRoundsField = async (t: Tournament, round: number) =>
  expect(await generateNextRound(t.stages[round]), "SET-UP: the cut out of the round robin is made").toEqual({ ok: true });
const withdraws = async (t: Tournament, who: string) => expect(await removeSignup(t.id[who]), `SET-UP: ${who} withdraws`).toMatchObject({ ok: true, outcome: "withdrawn" });
const settled = async (t: Tournament, round: number, tied: string[], through: string[]) => {
  const answer = await settleCutTie(t.stages[round], tied.map((w) => t.id[w]), through.map((w) => t.id[w]));
  expect(answer.ok, `SET-UP: ${through.join(" and ")} go through on the tie: ${answer.error ?? ""}`).toBe(true);
};
const dividedByFlights = async () => expect(await divideIntoFlights("flights", []), "SET-UP: the knockout is divided by the flights").toEqual({ ok: true });
/** The cut WAS made, and these are who it sent on: without this a draw with a cut player in it would prove nothing. */
const sentOn = async (t: Tournament, round: number, who: string[]) => {
  const stageId = t.stages[round];
  const held = await prisma.scorecard.findMany({ where: { stageId }, select: { playerId: true } });
  const matches = await prisma.match.findMany({ where: { stageId }, select: { playerAId: true, playerBId: true } });
  const inIt = new Set([...held.map((c) => c.playerId), ...matches.flatMap((m) => [m.playerAId, m.playerBId])]);
  const { cutMadeAt } = await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { cutMadeAt: true } });
  expect({ recorded: matches.length > 0 || cutMadeAt !== null, sentOn: [...inIt].map((id) => nameOf(t, id)).sort() }, "SET-UP: the cut is made, and these go on").toEqual({ recorded: true, sentOn: [...who].sort() });
};
/** The cut was NOT made: nothing recorded, and nobody handed a card or a match for the round. */
const neverMade = async (t: Tournament, round: number) => {
  const stageId = t.stages[round];
  const { cutMadeAt } = await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { cutMadeAt: true } });
  const given = (await prisma.scorecard.count({ where: { stageId } })) + (await prisma.match.count({ where: { stageId } }));
  expect({ recorded: cutMadeAt !== null, given }, "SET-UP: the cut was never made").toEqual({ recorded: false, given: 0 });
};

interface Drawn {
  /** Everybody the draw has a place for: on the Bracket, written down, or qualified. */
  inTheDraw: string[];
  /** Each tie, and each bye, with the number of its draw in front ("2: Dee v Eve") where there is more than one draw. */
  ties: string[];
  byes: string[];
  writtenDown: string[];
  level: string[][];
  /** A knockout in flights: who may be drawn and is in no flight yet. */
  unplaced: string[];
}
const short = (name: string) => name.replace(`${TAG} `, "");
const drawOf = async (t: Tournament): Promise<Drawn> => {
  const state = (await loadEventStateUncached(t.eventId))!;
  const { bracketDraw } = await prisma.event.findUniqueOrThrow({ where: { id: t.eventId }, select: { bracketDraw: true } });
  // One bracket's draw is a list of seeds; a knockout in flights keeps the organizer's division instead.
  const plan = parseFlightPlan(bracketDraw);
  const ids = plan ? plan.brackets.flatMap((b) => b.playerIds) : (parseBracketDraw(bracketDraw) ?? []);
  const writtenDown = ids.map((id) => nameOf(t, id)).sort();
  const draws = bracketDraws(state.brackets);
  const firstRound = draws.flatMap((d, i) =>
    (d.view.rounds[0]?.matches ?? []).map((m) => ({ at: draws.length > 1 ? `${i + 1}: ` : "", who: [m.a, m.b].filter((s) => s.playerId).map((s) => short(s.name)).sort() })),
  );
  return {
    inTheDraw: [...new Set([...firstRound.flatMap((m) => m.who), ...writtenDown, ...state.qualifiers.map((p) => short(p.name))])].sort(),
    ties: firstRound.filter((m) => m.who.length === 2).map((m) => `${m.at}${m.who.join(" v ")}`).sort(),
    byes: firstRound.filter((m) => m.who.length === 1).map((m) => `${m.at}${m.who[0]}`).sort(),
    writtenDown,
    level: levelForTheLastPlace(state).filter((g) => g.length > 1).map((g) => g.map(short).sort()),
    unplaced: (state.flights?.unplaced ?? []).map((p) => short(p.name)).sort(),
  };
};

/** The rounds whose draw is owed a check (`Stage.drawOwedAt`), by id. */
const owed = async (t: Tournament) => (await prisma.stage.findMany({ where: { eventId: t.eventId, drawOwedAt: { not: null } }, select: { id: true } })).map((s) => s.id);

const FOUR = ["Ann", "Ben", "Cal", "Dee"];
const FIVE = [...FOUR, "Eve"];
const TWO_OF_EACH = ["Ann", "Ben", "Dee", "Eve"];
const THE_FOUR = { ties: ["Ann v Dee", "Ben v Cal"], byes: [] as string[] };
const THE_TWO_OF_EACH = { ties: ["Ann v Eve", "Ben v Dee"], byes: [] as string[] };
const ALL_SIX = { ties: ["Cal v Fay", "Dee v Eve"], byes: ["Ann", "Ben"] };
const CAL_GONE = { ties: ["Ben v Dee"], byes: ["Ann"] };
const FIVE_IN = { ties: ["Dee v Eve"], byes: ["Ann", "Ben", "Cal"] };

/** A medal, a cut of it, and the round the cut is into: the medal is in, closed, and the cut is made. */
const afterTheCut = async (o: { into: (more: Partial<Round>) => Round; cut: Partial<Round>; then?: Round[]; scores?: Record<string, number | number[]>; on: string[] } & Omit<SetUp, "rounds">) => {
  const { into, cut, then = [], scores = MEDAL, on, ...setUp } = o;
  const t = await tournament({ ...setUp, rounds: [medal(), into(cut), ...then, knockout()] });
  await cards(t, 0, scores);
  await close(t, 0);
  await sentOn(t, 1, on);
  return t;
};
/** A round robin, everybody meeting everybody, closed, and its cut made by giving out (or drawing) the round after it. */
const afterTheRoundRobin = async (o: { into: (more: Partial<Round>) => Round; cut?: Partial<Round>; on?: string[]; walkovers?: string; inEachFlight?: boolean } & Omit<SetUp, "rounds">) => {
  const { into, cut = cutTo(4), on = FOUR, walkovers = "", inEachFlight = false, ...setUp } = o;
  const t = await tournament({ top: 6, ...setUp, rounds: [roundRobin(), into(cut), knockout()], format: "match" });
  if (inEachFlight) await meetsInEachFlight(t, 0);
  else await everybodyMeets(t, 0, walkovers);
  await close(t, 0);
  await takesTheNextRoundsField(t, 1);
  await sentOn(t, 1, on);
  return t;
};
/**
 * G4: flights of BY_FLIGHT, cut to 5 (Fay out), the knockout divided by the flights; then the medal opened, Eve's card put
 * right to 10, and the cut made again (Fay in, Eve out). `published`: the round by hand was closed before the correction, so
 * the draw was out. `divideAgain`: the organizer then divides the field again, and the round is closed if it was not.
 */
const dividedThenCutAgain = async (published: boolean, divideAgain: boolean) => {
  const t = await afterTheCut({ into: byHand, cut: cutTo(5), scores: BY_FLIGHT, flights: TWO_FLIGHTS, handicaps: FLIGHT_HANDICAPS, each: 3, mode: "flights", on: FIVE });
  await dividedByFlights();
  if (published) await close(t, 1);
  await reopen(t, 0);
  await cards(t, 0, { Eve: 10 });
  await close(t, 0);
  await sentOn(t, 1, ["Ann", "Ben", "Cal", "Dee", "Fay"]);
  if (!divideAgain) return t;
  await dividedByFlights();
  if (!published) await close(t, 1);
  return t;
};

interface Row {
  called: string;
  play: () => Promise<Tournament>;
  /** Who a cut that was made left out. */
  cut: string[];
  /** The draw, worked by hand; or, where two who made the cut are level for the last place, who they are and nothing written down. */
  draw?: { ties: string[]; byes: string[] };
  level?: string[][];
  /** A knockout in flights: who made the cut and is in no flight yet. With no `draw` and no `level`, this is all the second question asks. */
  unplaced?: string[];
  /** Nothing is written down while a round before the knockout is open. */
  open?: boolean;
}
const ROWS: Row[] = [
  // 1. BY FLIGHT, with a flight short.
  {
    called: "1a: cut to 4 overall, Top 2 of each flight: flight B has one left, and A is not drawn from to fill it",
    cut: ["Eve", "Fay"], draw: CAL_GONE,
    play: async () => {
      const t = await afterTheCut({ into: byHand, cut: cutTo(4), scores: BY_FLIGHT, flights: TWO_FLIGHTS, each: 2, on: FOUR });
      await close(t, 1);
      return t;
    },
  },
  {
    called: "1b: cut to 3 overall, Top 2 of each flight: nobody in flight B made it",
    cut: ["Dee", "Eve", "Fay"], draw: { ties: ["Ann v Ben"], byes: [] },
    play: async () => {
      const t = await afterTheCut({ into: byHand, cut: cutTo(3), scores: BY_FLIGHT, flights: TWO_FLIGHTS, each: 2, on: ["Ann", "Ben", "Cal"] });
      await close(t, 1);
      return t;
    },
  },
  {
    called: "1c: cut to 5 overall, Top 3 of each flight, the knockout divided by the flights: flight B's draw has two",
    cut: ["Fay"], draw: { ties: ["1: Ben v Cal", "2: Dee v Eve"], byes: ["1: Ann"] },
    play: async () => {
      const t = await afterTheCut({ into: byHand, cut: cutTo(5), scores: BY_FLIGHT, flights: TWO_FLIGHTS, handicaps: FLIGHT_HANDICAPS, each: 3, mode: "flights", on: FIVE });
      await close(t, 1);
      await dividedByFlights();
      return t;
    },
  },
  {
    called: "1e: as 1c, flight A's handicaps against the medal (Ann 16, Ben 4, Cal 2): each flight is seeded by the medal",
    cut: ["Fay"], draw: { ties: ["1: Ben v Cal", "2: Dee v Eve"], byes: ["1: Ann"] },
    play: async () => {
      const handicaps = { ...FLIGHT_HANDICAPS, Ann: 16, Ben: 4, Cal: 2 };
      const t = await afterTheCut({ into: byHand, cut: cutTo(5), scores: BY_FLIGHT, flights: TWO_FLIGHTS, handicaps, each: 3, mode: "flights", on: FIVE });
      await close(t, 1);
      await dividedByFlights();
      return t;
    },
  },
  {
    called: "1d: cut to 4, Top 6, the knockout split in two by qualifying place",
    cut: ["Eve", "Fay"], draw: { ties: ["1: Ann v Ben", "2: Cal v Dee"], byes: [] },
    play: async () => {
      const t = await afterTheCut({ into: byHand, cut: cutTo(4), top: 6, mode: "split", on: FOUR });
      await close(t, 1);
      return t;
    },
  },
  // 2. A ROUND ROBIN cut by flight, and cut overall.
  {
    called: "2a: a round robin in each flight, cut to 2 a flight, a round by hand, Top 6 overall",
    cut: ["Cal", "Fay"], draw: THE_TWO_OF_EACH,
    play: async () => {
      const t = await afterTheRoundRobin({ into: byHand, cut: cutTo(2, { cutScope: "perFlight" }), flights: TWO_FLIGHTS, inEachFlight: true, on: TWO_OF_EACH });
      await close(t, 1);
      return t;
    },
  },
  {
    called: "2b: a round robin cut to 4 overall, a round by hand, Top 4, Cal withdraws after the cut",
    cut: ["Eve", "Fay"], draw: CAL_GONE,
    play: async () => {
      const t = await afterTheRoundRobin({ into: byHand, top: 4 });
      await withdraws(t, "Cal");
      await close(t, 1);
      return t;
    },
  },
  // 3. A PERCENTAGE CUT.
  {
    called: "3a: a cut to the top 60% (four of six), a round by hand, Top 6",
    cut: ["Eve", "Fay"], draw: THE_FOUR,
    play: async () => {
      const t = await afterTheCut({ into: byHand, cut: cutToPercent(60), top: 6, on: FOUR });
      await close(t, 1);
      return t;
    },
  },
  {
    called: "3b: a cut to the top 50% (three of six), Top 4, Cal withdraws after it: the cut is not worked out again on five",
    cut: ["Dee", "Eve", "Fay"], draw: { ties: ["Ann v Ben"], byes: [] },
    play: async () => {
      const t = await afterTheCut({ into: byHand, cut: cutToPercent(50), top: 4, on: ["Ann", "Ben", "Cal"] });
      await withdraws(t, "Cal");
      await close(t, 1);
      return t;
    },
  },
  {
    called: "3c: a cut to the top 50% of each flight (two of three), Top 4 overall",
    cut: ["Cal", "Fay"], draw: THE_TWO_OF_EACH,
    play: async () => {
      const t = await afterTheCut({ into: byHand, cut: cutToPercent(50, { cutScope: "perFlight" }), scores: BY_FLIGHT, flights: TWO_FLIGHTS, top: 4, on: TWO_OF_EACH });
      await close(t, 1);
      return t;
    },
  },
  // 4. THE CUT LINE SETTLED BY COUNTBACK AND BY LOT, the number to qualify equal to the cut's.
  {
    called: "4a CONTROL: Dee and Eve level on 76 at the cut to 4, Dee through on the last nine, Top 4",
    cut: ["Eve", "Fay"], draw: THE_FOUR,
    play: async () => {
      const t = await afterTheCut({ into: byHand, cut: cutTo(4, { cutTies: "countback" }), scores: LEVEL_ON_76, top: 4, on: FOUR });
      await close(t, 1);
      return t;
    },
  },
  {
    called: "4b: Dee and Eve level at the cut to 4 and on every countback, Dee through by lot, Top 4",
    cut: ["Eve", "Fay"], draw: THE_FOUR,
    play: async () => {
      const t = await tournament({ rounds: [medal(), byHand(cutTo(4, { cutTies: "countback" })), knockout()], top: 4 });
      await cards(t, 0, LEVEL);
      await settled(t, 0, ["Dee", "Eve"], ["Dee"]);
      await close(t, 0);
      await sentOn(t, 1, FOUR);
      await close(t, 1);
      return t;
    },
  },
  {
    called: "4c: Dee, Eve and Fay level at the cut to 5, Dee and Eve through on the play-off, Top 4: only those two are level",
    cut: ["Fay"], level: [["Dee", "Eve"]],
    play: async () => {
      const t = await tournament({ rounds: [medal(), byHand(cutTo(5, { cutTies: "playoff" })), knockout()], top: 4 });
      await cards(t, 0, LEVEL_THREE);
      await settled(t, 0, ["Dee", "Eve", "Fay"], ["Dee", "Eve"]);
      await close(t, 0);
      await sentOn(t, 1, FIVE);
      await close(t, 1);
      return t;
    },
  },
  {
    called: "4d: as 4c with Top 5: Dee and Eve are both in, nobody is level for a last place, and the draw does not wait",
    cut: ["Fay"], draw: FIVE_IN,
    play: async () => {
      const t = await tournament({ rounds: [medal(), byHand(cutTo(5, { cutTies: "playoff" })), knockout()], top: 5 });
      await cards(t, 0, LEVEL_THREE);
      await settled(t, 0, ["Dee", "Eve", "Fay"], ["Dee", "Eve"]);
      await close(t, 0);
      await sentOn(t, 1, FIVE);
      await close(t, 1);
      return t;
    },
  },
  // 5. WALKOVERS.
  {
    called: "5a: a round robin in which every match of Cal's is a walkover, cut to 4, a round by hand, Top 6",
    cut: ["Eve", "Fay"], draw: THE_FOUR,
    play: async () => {
      const t = await afterTheRoundRobin({ into: byHand, walkovers: "Cal" });
      await close(t, 1);
      return t;
    },
  },
  {
    called: "5b: a round robin cut to 4, a second round robin in which Dee concedes every match, Top 6",
    cut: ["Eve", "Fay"], draw: THE_FOUR,
    play: async () => {
      const t = await afterTheRoundRobin({ into: roundRobin });
      await playTheDrawnMatches(t, 1, "Dee");
      await close(t, 1);
      return t;
    },
  },
  // 6. TWO CUTS, and two rounds by hand after one cut.
  {
    called: "6a: a medal cut to 5, a second medal cut to 4 on the 36 holes, a round by hand, Top 6",
    cut: ["Eve", "Fay"], draw: { ties: ["Ann v Cal", "Ben v Dee"], byes: [] },
    play: async () => {
      const t = await afterTheCut({ into: medal, cut: cutTo(5), then: [byHand(cutTo(4))], top: 6, on: FIVE });
      await cards(t, 1, SECOND_MEDAL);
      await close(t, 1);
      await sentOn(t, 2, FOUR);
      await close(t, 2);
      return t;
    },
  },
  {
    called: "6b: cut to 4, then two rounds by hand, Top 6",
    cut: ["Eve", "Fay"], draw: THE_FOUR,
    play: async () => {
      const t = await afterTheCut({ into: byHand, cut: cutTo(4), then: [byHand()], top: 6, on: FOUR });
      await close(t, 1);
      await close(t, 2);
      return t;
    },
  },
  {
    called: "6c: a round robin cut to 5 into a medal, the medal cut to 4, a round by hand, Top 6",
    cut: ["Eve", "Fay"], draw: THE_FOUR,
    play: async () => {
      const t = await tournament({ rounds: [roundRobin(), medal(cutTo(5)), byHand(cutTo(4)), knockout()], format: "match", top: 6 });
      await everybodyMeets(t, 0);
      await close(t, 0);
      await takesTheNextRoundsField(t, 1);
      await sentOn(t, 1, FIVE);
      await cards(t, 1, only(MEDAL, FIVE));
      await close(t, 1);
      await sentOn(t, 2, FOUR);
      await close(t, 2);
      return t;
    },
  },
  {
    called: "6d: cut to 4 into a round by hand, then a medal the four play, Top 6",
    cut: ["Eve", "Fay"], draw: THE_FOUR,
    play: async () => {
      const t = await afterTheCut({ into: byHand, cut: cutTo(4), then: [medal()], top: 6, on: FOUR });
      await close(t, 1);
      await cards(t, 2, only(MEDAL, FOUR));
      await close(t, 2);
      return t;
    },
  },
  // 7. A CUT SET AND NEVER MADE PUTS NOBODY OUT; ONE MADE LARGER BRINGS A PLAYER BACK.
  {
    called: "7a CONTROL: a cut set by a correction after the medal closed, held on a play-off nobody recorded, Top 6",
    cut: [], draw: ALL_SIX,
    play: async () => {
      const t = await tournament({ rounds: [medal(), byHand({ cutTies: "playoff" }), knockout()], top: 6 });
      await cards(t, 0, LEVEL);
      await close(t, 0);
      await correction();
      await cutSet(t, 1, 4);
      await neverMade(t, 1);
      await close(t, 1);
      return t;
    },
  },
  {
    called: "7b: cut to 4, then the medal opened, the cut made 5 and the medal closed again before the round by hand, Top 6",
    cut: ["Fay"], draw: FIVE_IN,
    play: async () => {
      const t = await afterTheCut({ into: byHand, cut: cutTo(4), top: 6, on: FOUR });
      await reopen(t, 0);
      await correction();
      await cutSet(t, 1, 5);
      await close(t, 0);
      await sentOn(t, 1, FIVE);
      await close(t, 1);
      return t;
    },
  },
  {
    called: "7c CONTROL: a round robin with a cut into a round by hand that was never made, Top 6",
    cut: [], draw: ALL_SIX,
    play: async () => {
      const t = await tournament({ rounds: [roundRobin(), byHand(cutTo(4)), knockout()], format: "match", top: 6 });
      await everybodyMeets(t, 0);
      await close(t, 0);
      await neverMade(t, 1);
      await close(t, 1);
      return t;
    },
  },
  {
    called: "7d-i: divided into flights, then the cut made again before the draw is out: Eve drops out of her flight at once, Fay is in none",
    cut: ["Eve"], unplaced: ["Fay"],
    play: () => dividedThenCutAgain(false, false),
  },
  {
    called: "7d: the same, then the field divided again and the round closed: flight B follows the corrected cut",
    cut: ["Eve"], draw: { ties: ["1: Ben v Cal", "2: Dee v Fay"], byes: ["1: Ann"] },
    play: () => dividedThenCutAgain(false, true),
  },
  {
    called: "7e-i: divided, the draw out, no tie played, then the cut made again: Eve is not left in her flight",
    cut: ["Eve"], unplaced: ["Fay"],
    play: () => dividedThenCutAgain(true, false),
  },
  {
    called: "7e: the same, then the field divided again: the corrected draw",
    cut: ["Eve"], draw: { ties: ["1: Ben v Cal", "2: Dee v Fay"], byes: ["1: Ann"] },
    play: () => dividedThenCutAgain(true, true),
  },
  // 8. THE SECOND MEDAL STILL OPEN: the draw so far.
  {
    called: "8a: cut to 4, a second medal nobody has started, Top 6",
    cut: ["Eve", "Fay"], draw: THE_FOUR, open: true,
    play: () => afterTheCut({ into: medal, cut: cutTo(4), top: 6, on: FOUR }),
  },
  {
    called: "8b: cut to 4, a second medal with only Ann's card in, Top 6",
    cut: ["Eve", "Fay"], draw: THE_FOUR, open: true,
    play: async () => {
      const t = await afterTheCut({ into: medal, cut: cutTo(4), top: 6, on: FOUR });
      await cards(t, 1, { Ann: 0 });
      return t;
    },
  },
  // 9. THE ROUND AFTER THE CUT CLOSED WITH NOTHING IN IT: rained off, and the cut still stands.
  {
    called: "9a: cut to 4, the second medal closed with no card in it, Top 6",
    cut: ["Eve", "Fay"], draw: THE_FOUR,
    play: async () => {
      const t = await afterTheCut({ into: medal, cut: cutTo(4), top: 6, on: FOUR });
      await close(t, 1);
      return t;
    },
  },
  {
    called: "9b: a round robin cut to 4, a medal for the four closed with no card in it, Top 6",
    cut: ["Eve", "Fay"], draw: THE_FOUR,
    play: async () => {
      const t = await afterTheRoundRobin({ into: medal });
      await close(t, 1);
      return t;
    },
  },
  {
    called: "9c: a round robin cut to 4, a second round robin drawn and closed with nothing played, Top 6",
    cut: ["Eve", "Fay"], draw: THE_FOUR,
    play: async () => {
      const t = await afterTheRoundRobin({ into: roundRobin });
      await close(t, 1);
      return t;
    },
  },
  // 10. MADE THE CUT, NO CARD IN THE NEXT MEDAL (G2, 22 Dec): no total, so no place; the next who made the cut takes it.
  {
    called: "10a: cut to 4 into a second medal, closed with Ben's card not returned, Top 4",
    cut: ["Eve", "Fay"], draw: { ties: ["Cal v Dee"], byes: ["Ann"] },
    play: async () => {
      const t = await afterTheCut({ into: medal, cut: cutTo(4), top: 4, on: FOUR });
      await cards(t, 1, { Ann: 2, Cal: 0, Dee: 3 });
      await close(t, 1);
      return t;
    },
  },
  {
    called: "10b CONTROL: the same with Ben's card in",
    cut: ["Eve", "Fay"], draw: THE_FOUR,
    play: async () => {
      const t = await afterTheCut({ into: medal, cut: cutTo(4), top: 4, on: FOUR });
      await cards(t, 1, { Ann: 2, Ben: 2, Cal: 0, Dee: 3 });
      await close(t, 1);
      return t;
    },
  },
  {
    called: "10c: cut to 5, Ben's card not returned, Top 4: Eve, who made the cut, takes the place",
    cut: ["Fay"], draw: { ties: ["Ann v Eve", "Cal v Dee"], byes: [] },
    play: async () => {
      const t = await afterTheCut({ into: medal, cut: cutTo(5), top: 4, on: FIVE });
      await cards(t, 1, { Ann: 2, Cal: 0, Dee: 3, Eve: 2 });
      await close(t, 1);
      return t;
    },
  },
];

const scrub = async () => {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
};
beforeAll(async () => {
  await scrub();
  organizationId = (await prisma.organization.create({ data: { name: `${TAG} org`, kind: "club", timeZone: ZONE } })).id;
});
afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

/** "2: Dee v Eve" to Dee and Eve. */
const playersOf = (draw: { ties: string[]; byes: string[] }) =>
  [...draw.ties.flatMap((m) => m.replace(/^\d+: /, "").split(" v ")), ...draw.byes.map((b) => b.replace(/^\d+: /, ""))].sort();

describe.each(ROWS)("$called", ({ play, cut, draw, level, unplaced, open }) => {
  let drawn: Drawn | null = null;
  beforeAll(async () => {
    drawn = await drawOf(await play());
  });

  it("nobody who missed the cut is in the draw", () => {
    const { inTheDraw } = drawn!;
    expect(inTheDraw.length, "somebody is drawn, or this would prove nothing").toBeGreaterThan(0);
    expect(inTheDraw.filter((w) => cut.includes(w)), `missed the cut and drawn, in a draw of ${inTheDraw.join(", ")}`).toEqual([]);
    if (cut.length === 0) expect(inTheDraw, "nobody was cut, so everybody is in it").toEqual([...ENTRY].sort());
  });

  it("the whole draw is right", () => {
    const { ties, byes, writtenDown, level: levelNow, unplaced: unplacedNow } = drawn!;
    // Two who made the cut, level for the last place: the draw waits for the committee, and nothing is written down.
    if (level) expect({ writtenDown, level: levelNow }).toEqual({ writtenDown: [], level });
    // A division the cut has changed under: who the organizer still has to place (G4). Nobody cut is in it is the first question.
    else if (!draw) expect({ unplaced: unplacedNow }).toEqual({ unplaced: unplaced ?? [] });
    else
      expect({ ties, byes, writtenDown, level: levelNow, unplaced: unplacedNow }).toEqual({
        ...draw,
        writtenDown: open ? [] : playersOf(draw),
        level: [],
        unplaced: unplaced ?? [],
      });
  });
});

/**
 * G4 AND G1, PRESSED AS THE ORGANIZER (22 Dec 2026): what the secretary is told, and the close that is refused. Worked by hand
 * from the ruling, never from the app: on BY_FLIGHT cut to 5 and divided by the flights, Eve's card put right to 10 makes the
 * cut again with Fay in and Eve out. Eve never qualified, so she is out of flight B at once and said to be; Fay made the cut
 * and is in no flight, so the close of the round by hand, which would publish the draw, is refused naming her, and nothing is
 * closed; "Divide again" puts her in flight B and the same close is taken. Once the draw is out, one sentence says both halves.
 * The words a staff screen shows are read off the same props the screen is handed (`bracketFlightsPropsOf`).
 */
describe("G4 and G1, as the organizer meets them", () => {
  const EVE_OUT = `${TAG} Eve missed the cut as it now stands, so ${TAG} Eve is no longer in Flight B's draw.`;
  const panelSays = async (t: Tournament) => {
    const state = (await loadEventStateUncached(t.eventId))!;
    const p = bracketFlightsPropsOf(state, { isAdmin: true, drawLock: null });
    return cutMadeAgainWords({ out: p.cutOut, comeIn: p.unplaced.map((u) => u.name), published: p.published, canChange: true, again: p.again! });
  };
  const roundOne = async (t: Tournament) => prisma.stage.findUniqueOrThrow({ where: { id: t.stages[1] }, select: { closedAt: true } });

  it("7d: the close that would publish the draw is refused while Fay is in no flight, and is taken after Divide again", async () => {
    const t = await dividedThenCutAgain(false, false);
    const stored = (await prisma.event.findUniqueOrThrow({ where: { id: t.eventId }, select: { bracketDraw: true } })).bracketDraw;
    expect(parseFlightPlan(stored)?.brackets.map((b) => [b.name, b.playerIds.map((id) => nameOf(t, id)), (b.cutOut ?? []).map((id) => nameOf(t, id))]), "the division as the cut left it").toEqual([
      // The stored bracket carries the flight's label (`flightLabel`: a group named "A" is "Flight A"), as divide-by-flights writes it.
      ["Flight A", ["Ann", "Ben", "Cal"], []],
      ["Flight B", ["Dee"], ["Eve"]],
    ]);
    expect(await panelSays(t), "the flights panel, before the draw is out").toEqual([EVE_OUT]);
    // G3: after a medal, "By the flights you already have" says the flights are seeded by it.
    const props = bracketFlightsPropsOf((await loadEventStateUncached(t.eventId))!, { isAdmin: true, drawLock: null });
    expect(props.criteria.find((c) => c.key === "flights")?.blurb).toBe("Each of your flights is its own knockout, seeded by the qualifying scores.");

    const refused = await setRoundClosed(t.stages[1], true, true);
    expect(refused).toEqual({ ok: false, error: `${TAG} Fay made the cut and is in no flight. Put ${TAG} Fay in one, or divide the field again, before the draw is published.` });
    expect((await roundOne(t)).closedAt, "the round was closed over the refusal").toBeNull();
    expect((await prisma.event.findUniqueOrThrow({ where: { id: t.eventId }, select: { bracketDraw: true } })).bracketDraw, "the refusal wrote the draw").toBe(stored);

    await dividedByFlights();
    expect(await panelSays(t), "Divide again leaves nothing to say").toEqual([]);
    await close(t, 1);
    expect((await roundOne(t)).closedAt, "CONTROL: with everybody in a flight the close is taken").not.toBeNull();
  });

  it("7e: once the draw is out, the panel says the cut was made again after it was published, both halves in one sentence", async () => {
    const t = await dividedThenCutAgain(true, false);
    expect(await panelSays(t)).toEqual([
      `The cut was made again after the draw was published. ${TAG} Eve is out and ${TAG} Fay is in: divide the field again, so the players see the corrected draw.`,
    ]);
    await dividedByFlights();
    expect(await panelSays(t), "the corrected draw leaves nothing to say").toEqual([]);
  });

  /**
   * F4 (24 Dec 2026): the close that makes the cut again publishes the draw in the same press, where the round after it is finished
   * already. It is taken, not refused: until it is, nobody made the cut as it will stand, so nobody could be named or placed.
   */
  it("the close that makes the cut again over a finished round is taken with Fay in no flight, and the panel says so with a press that is there", async () => {
    const t = await dividedThenCutAgain(true, false);
    const { closedAt } = await prisma.stage.findUniqueOrThrow({ where: { id: t.stages[0] }, select: { closedAt: true } });
    expect({ closed: closedAt !== null, unplaced: (await drawOf(t)).unplaced }, "the medal is closed, its cut is made, and Fay waits for a flight").toEqual({ closed: true, unplaced: ["Fay"] });
    const state = (await loadEventStateUncached(t.eventId))!;
    expect(bracketFlightsPropsOf(state, { isAdmin: true, drawLock: null })).toMatchObject({ published: true, again: { press: "divide" } });
    expect((await panelSays(t))[0]).toContain("divide the field again, so the players see the corrected draw.");
  });

  /**
   * F2 (24 Dec 2026): THE PRESS THE WORDS NAME IS THERE, AND WORKS, HOWEVER THE FIELD WAS DIVIDED. Five in the field (Fay cut), divided
   * into the shape given; then Eve's card put right to 10 lets Fay in and Eve out, and the field is five again. Worked by hand:
   * by handicap Fay 1, Ann 2, Ben 4, Cal 12, Dee 14; by the medal Ann, Ben, Cal, Dee, Fay.
   */
  const FAY_WAITS = `${TAG} Fay made the cut as it now stands and is in no flight yet.`;
  const HOLDS = `${TAG} Fay made the cut and is in no flight. Put ${TAG} Fay in one, or `;
  const dividedAnd = async (criterion: "handicap" | "qualifying" | "random", counts: number[]) => {
    const t = await afterTheCut({ into: byHand, cut: cutTo(5), scores: BY_FLIGHT, flights: TWO_FLIGHTS, handicaps: FLIGHT_HANDICAPS, each: 3, mode: "flights", on: FIVE });
    expect(await divideIntoFlights(criterion, counts), "SET-UP: the five are divided").toEqual({ ok: true });
    await reopen(t, 0);
    await cards(t, 0, { Eve: 10 });
    await close(t, 0);
    await sentOn(t, 1, ["Ann", "Ben", "Cal", "Dee", "Fay"]);
    return t;
  };
  /** What the panel offers and says of Fay, and what the close says that would publish the draw. */
  const offered = async (t: Tournament) => {
    const p = bracketFlightsPropsOf((await loadEventStateUncached(t.eventId))!, { isAdmin: true, drawLock: null });
    const refused = await setRoundClosed(t.stages[1], true, true);
    return { again: p.again!, words: inNoFlightWords(p.unplaced.map((u) => u.name), { madeTheCut: p.madeTheCut, canChange: true, again: p.again! }), refused };
  };

  it.each([
    {
      called: "by handicap, 3 and 2", by: "handicap" as const, counts: [3, 2],
      says: "Divide the field again as the cut now stands", draw: { ties: ["1: Ann v Ben", "2: Cal v Dee"], byes: ["1: Fay"] },
    },
    {
      called: "by qualifying score, 3 and 2", by: "qualifying" as const, counts: [3, 2],
      says: "Divide the field again so the flights follow the qualifying scores", draw: { ties: ["1: Ben v Cal", "2: Dee v Fay"], byes: ["1: Ann"] },
    },
    {
      called: "the club's own shape, 2 and 3", by: "handicap" as const, counts: [2, 3],
      says: "Divide the field again as the cut now stands", draw: { ties: ["1: Ann v Fay", "2: Cal v Dee"], byes: ["2: Ben"] },
    },
  ])("divided $called: Divide again keeps the shape, is what the words and the refusal name, and lets the round close", async ({ by, counts, says, draw }) => {
    const t = await dividedAnd(by, counts);
    expect(await offered(t)).toEqual({
      again: { press: "divide", criterion: by, counts },
      words: `${FAY_WAITS} ${says}, or put ${TAG} Fay in one below.`,
      refused: { ok: false, error: `${HOLDS}divide the field again, before the draw is published.` },
    });
    expect(await divideIntoFlights(by, counts), "the press is taken").toEqual({ ok: true });
    await close(t, 1);
    const { ties, byes, unplaced } = await drawOf(t);
    expect({ ties, byes, unplaced }).toEqual({ ...draw, unplaced: [] });
  });

  it("divided at random: Draw again is the press named, in the shape it had, and lets the round close", async () => {
    const t = await dividedAnd("random", [3, 2]);
    expect(await offered(t)).toEqual({
      again: { press: "draw", criterion: "random", counts: [3, 2] },
      words: `${FAY_WAITS} Press Draw again, or put ${TAG} Fay in one below.`,
      refused: { ok: false, error: `${HOLDS}press Draw again, before the draw is published.` },
    });
    expect(await divideIntoFlights("random", [3, 2]), "the press is taken").toEqual({ ok: true });
    await close(t, 1);
    const { writtenDown, unplaced } = await drawOf(t);
    expect({ writtenDown, unplaced }).toEqual({ writtenDown: ["Ann", "Ben", "Cal", "Dee", "Fay"], unplaced: [] });
  });

  it("the cut made 5 instead of 4, so no shape of two and two fits: Divide again is not named, and the place by hand that is lets the round close", async () => {
    const t = await afterTheCut({ into: byHand, cut: cutTo(4), scores: BY_FLIGHT, flights: TWO_FLIGHTS, handicaps: FLIGHT_HANDICAPS, each: 3, mode: "flights", on: FOUR });
    expect(await divideIntoFlights("handicap", [2, 2]), "SET-UP: the four are divided").toEqual({ ok: true });
    await reopen(t, 0);
    await correction();
    await cutSet(t, 1, 5);
    await close(t, 0);
    await sentOn(t, 1, FIVE);
    const eve = `${TAG} Eve`;
    expect(await offered(t)).toEqual({
      again: { press: "start", criterion: "handicap", counts: [] },
      words: `${eve} made the cut as it now stands and is in no flight yet. Put ${eve} in one below, or press Start again and divide the field again.`,
      refused: { ok: false, error: `${eve} made the cut and is in no flight. Put ${eve} in one, or press Start again and divide the field again, before the draw is published.` },
    });
    expect((await divideIntoFlights("handicap", [2, 2])).ok, "CONTROL: the old shape is refused").toBe(false);
    expect(await moveFlightPlayer(t.id.Eve, 1), "the place by hand is taken").toEqual({ ok: true });
    await close(t, 1);
    const { ties, byes, unplaced } = await drawOf(t);
    expect({ ties, byes, unplaced }).toEqual({ ties: ["1: Ann v Ben", "2: Dee v Eve"], byes: ["2: Cal"], unplaced: [] });
  });

  it("4c: two who both came through one play-off at the cut and are level for the last place are told so; a level pair with no play-off is not", async () => {
    const playedOff = await tournament({ rounds: [medal(), byHand(cutTo(5, { cutTies: "playoff" })), knockout()], top: 4 });
    await cards(playedOff, 0, LEVEL_THREE);
    await settled(playedOff, 0, ["Dee", "Eve", "Fay"], ["Dee", "Eve"]);
    await close(playedOff, 0);
    await close(playedOff, 1);
    const said = playOffAtTheCutWords((await loadEventStateUncached(playedOff.eventId))!);
    expect(said.map((w) => w.split(`${TAG} `).join("")), "the play-off settled the cut, not their order").toEqual([
      expect.stringMatching(/^(Dee and Eve|Eve and Dee) both came through the play-off at the cut; it did not decide between them\.$/),
    ]);

    // CONTROL: the same two level for the last place on the medal alone, every tie at the cut going through.
    const noPlayOff = await tournament({ rounds: [medal(), byHand(cutTo(5)), knockout()], top: 4 });
    await cards(noPlayOff, 0, LEVEL);
    await close(noPlayOff, 0);
    await close(noPlayOff, 1);
    const state = (await loadEventStateUncached(noPlayOff.eventId))!;
    expect(levelForTheLastPlace(state).filter((g) => g.length > 1).map((g) => g.map(short).sort()), "CONTROL: Dee and Eve are level here too").toEqual([["Dee", "Eve"]]);
    expect(playOffAtTheCutWords(state), "no play-off, so nothing is said of one").toEqual([]);
  });
});

/**
 * THE DOORS THE REDRAW BROUGHT (23 Dec 2026): since the draw is asked under the tournament's lock, a report waiting counts as a
 * tie played (Q3), and a published draw is written down, more presses decide who is in it. Each is pressed here as the
 * secretary would, and each is worked by hand: BY_FLIGHT cut to 5 sends on all but Fay; Eve's card put right to 10 sends on
 * all but Eve. Medal, cut to 4: Ann, Ben, Cal and Dee, so Ann v Dee and Ben v Cal.
 */
describe("the cut, and the doors of the draw under the tournament's lock", () => {
  const inFlights = () => afterTheCut({ into: byHand, cut: cutTo(5), scores: BY_FLIGHT, flights: TWO_FLIGHTS, handicaps: FLIGHT_HANDICAPS, each: 3, mode: "flights", on: FIVE });
  const FLIGHTS_OF_FIVE = { ties: ["1: Ben v Cal", "2: Dee v Eve"], byes: ["1: Ann"] };
  /** The first-round tie of these two, as the page draws it. */
  const tieOf = async (t: Tournament, a: string, b: string) => {
    const state = (await loadEventStateUncached(t.eventId))!;
    const tie = bracketDraws(state.brackets)
      .flatMap((d) => d.view.rounds[0]?.matches ?? [])
      .find((m) => [m.a.playerId, m.b.playerId].sort().join() === [t.id[a], t.id[b]].sort().join());
    expect(tie, `SET-UP: ${a} v ${b} is drawn`).toBeDefined();
    return { key: tie!.key, players: [tie!.a.playerId!, tie!.b.playerId!] };
  };

  it("a flight with a report waiting stands when the cut is made again; the report turned down, the cut player is out, and out of what is written down", async () => {
    const t = await inFlights();
    await dividedByFlights();
    await close(t, 1);
    const tie = await tieOf(t, "Dee", "Eve");
    await prisma.bracketReport.create({
      data: { eventId: t.eventId, key: tie.key, winnerId: t.id.Dee, result: "3&2", reportedById: t.id.Dee, reportedBy: `${TAG} Dee`, players: tie.players.join("|") },
    });
    await reopen(t, 0);
    await cards(t, 0, { Eve: 10 });
    await close(t, 0);
    await sentOn(t, 1, ["Ann", "Ben", "Cal", "Dee", "Fay"]);
    const waiting = await drawOf(t);
    expect({ ties: waiting.ties, byes: waiting.byes, writtenDown: waiting.writtenDown }, "they say they have played it, so it is kept").toEqual({ ...FLIGHTS_OF_FIVE, writtenDown: FIVE });

    expect((await rejectBracketReport(tie.key, await reportOnThePage(prisma, t.eventId, tie.key))).ok, "the report is turned down").toBe(true);
    const after = await drawOf(t);
    expect(after.writtenDown, "Eve is still in the division written down").toEqual(FOUR);
    expect(after.inTheDraw, "Eve is still drawn").not.toContain("Eve");
    expect(after.unplaced).toEqual(["Fay"]);
  });

  it("a cut first made by the press that sets it, after the field was divided: the cut player is out of what is written down", async () => {
    const t = await tournament({ rounds: [medal(), byHand(), knockout()], flights: TWO_FLIGHTS, handicaps: FLIGHT_HANDICAPS, each: 3, mode: "flights" });
    await cards(t, 0, BY_FLIGHT);
    await close(t, 0);
    await dividedByFlights();
    expect((await drawOf(t)).writtenDown, "SET-UP: no cut, so all six are in the division").toEqual([...ENTRY].sort());
    await correction();
    await cutSet(t, 1, 5);
    await sentOn(t, 1, FIVE);
    const after = await drawOf(t);
    expect({ ties: after.ties, byes: after.byes, writtenDown: after.writtenDown }).toEqual({ ...FLIGHTS_OF_FIVE, writtenDown: FIVE });
  });

  it("the first result in a flight writes the flight down as the page drew it: a player the cut leaves out does not come back with it", async () => {
    const t = await inFlights();
    await correction();
    // The cut taken off, the field divided with everybody in it, and the cut put back: Fay is stored in flight B and drawn nowhere.
    expect((await setStageCut(t.stages[1], false, "count", 5, 50)).ok, "SET-UP: the cut is taken off").toBe(true);
    await dividedByFlights();
    await cutSet(t, 1, 5);
    const before = await drawOf(t);
    expect({ ties: before.ties, byes: before.byes, writtenDown: before.writtenDown }, "SET-UP: Fay is written down and not drawn").toEqual({ ...FLIGHTS_OF_FIVE, writtenDown: [...ENTRY].sort() });
    // The round by hand closed with nothing asked of the flights: a first result waits for an open round, and the press's own close would
    // put them right before the result could.
    await prisma.stage.update({ where: { id: t.stages[1] }, data: { closedAt: new Date() } });

    const tie = await tieOf(t, "Dee", "Eve");
    expect((await recordTieResult({ key: tie.key, players: tie.players, winnerId: t.id.Dee, how: "played", margin: "3&2", showed: "" })).ok, "the result is taken").toBe(true);
    const after = await drawOf(t);
    expect({ ties: after.ties, byes: after.byes, writtenDown: after.writtenDown }, "the tie that was played is the tie that is kept").toEqual({ ...FLIGHTS_OF_FIVE, writtenDown: FIVE });
  });

  /**
   * F1 (24 Dec 2026): Ben v Cal is played; the medal is opened, Eve put right and the medal closed, so Fay is in no flight for good
   * (the flights are fixed by the result). The round by hand opened for a typo must close again: nobody could do what a refusal asks.
   */
  it("once a tie has a result, a round opened again closes, with somebody in no flight that nobody can place", async () => {
    const t = await inFlights();
    await dividedByFlights();
    await close(t, 1);
    const tie = await tieOf(t, "Ben", "Cal");
    expect((await recordTieResult({ key: tie.key, players: tie.players, winnerId: t.id.Ben, how: "played", margin: "3&2", showed: "" })).ok, "SET-UP: the result is taken").toBe(true);
    await reopen(t, 0);
    await cards(t, 0, { Eve: 10 });
    await close(t, 0);
    await sentOn(t, 1, ["Ann", "Ben", "Cal", "Dee", "Fay"]);
    expect((await drawOf(t)).unplaced, "SET-UP: Fay is in no flight").toEqual(["Fay"]);
    expect((await moveFlightPlayer(t.id.Fay, 1)).ok, "SET-UP: and the result keeps her out of one").toBe(false);
    await reopen(t, 1);
    // A draw owed a check holds the close no more than somebody in no flight does.
    await prisma.stage.update({ where: { id: t.stages[1] }, data: { drawOwedAt: new Date() } });

    const answer = await setRoundClosed(t.stages[1], true, true);
    expect(answer.ok, `the round cannot be closed: ${answer.error ?? ""}`).toBe(true);
    expect(await owed(t), "and the close asked").toEqual([]);
    const winners = await prisma.bracketWinner.findMany({ where: { eventId: t.eventId }, select: { key: true, winnerId: true } });
    expect(winners, "the result stands").toEqual([{ key: tie.key, winnerId: t.id.Ben }]);
  });

  /** A colleague holds the tournament while this press waits for it, and makes the cut again: Eve out, Fay in, as closing the medal again would. */
  const whileTheCutIsMadeAgain = async <A extends { ok: boolean; error?: string }>(t: Tournament, press: () => Promise<A>): Promise<A> => {
    const started: { press?: Promise<A> } = {};
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${t.eventId} FOR UPDATE`;
        const [me] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid()::int AS pid`;
        started.press = press();
        started.press.catch(() => {});
        let waits = false;
        for (const end = Date.now() + 2_500; !waits && Date.now() < end; ) {
          const [row] = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE ${me.pid}::int = ANY(pg_blocking_pids(pid))`;
          waits = row.n > 0;
          if (!waits) await new Promise((next) => setTimeout(next, 25));
        }
        expect(waits, "SET-UP: the press has read the flights and waits for the tournament").toBe(true);
        await tx.scorecard.deleteMany({ where: { stageId: t.stages[1], playerId: t.id.Eve } });
        await tx.scorecard.create({ data: { eventId: t.eventId, stageId: t.stages[1], playerId: t.id.Fay, strokes: JSON.stringify(PARS.map(() => null)) } });
        await divisionFollowsTheCut(tx, t.eventId);
      },
      { maxWait: 5_000, timeout: 15_000 },
    );
    return started.press!;
  };

  it("a player moved between flights as the cut is made again: the move is kept, and the cut player is not written back", async () => {
    const t = await inFlights();
    await dividedByFlights();
    const moved = await whileTheCutIsMadeAgain(t, () => moveFlightPlayer(t.id.Cal, 1));
    expect(moved.ok, `the move is taken: ${moved.error ?? ""}`).toBe(true);
    await sentOn(t, 1, ["Ann", "Ben", "Cal", "Dee", "Fay"]);
    const after = await drawOf(t);
    expect({ ties: after.ties, byes: after.byes, writtenDown: after.writtenDown, unplaced: after.unplaced }).toEqual({ ties: ["1: Ann v Ben", "2: Cal v Dee"], byes: [], writtenDown: FOUR, unplaced: ["Fay"] });
  });

  it("the field divided as the cut is made again: the cut player is not written down in the new division", async () => {
    const t = await inFlights();
    const divided = await whileTheCutIsMadeAgain(t, () => divideIntoFlights("flights", []));
    expect(divided.ok, `the division is taken: ${divided.error ?? ""}`).toBe(true);
    const after = await drawOf(t);
    expect({ writtenDown: after.writtenDown, unplaced: after.unplaced }).toEqual({ writtenDown: FOUR, unplaced: ["Fay"] });
  });

  it("a cut set after the draw is out, on a round already finished: the draw is made again without who it leaves out, and the press says so", async () => {
    const t = await tournament({ rounds: [medal(), byHand(), knockout()], top: 6 });
    await cards(t, 0, MEDAL);
    await close(t, 0);
    await close(t, 1);
    expect((await drawOf(t)).writtenDown, "SET-UP: no cut, so all six are in the draw the players see").toEqual([...ENTRY].sort());
    await correction();
    const answer = await setStageCut(t.stages[1], true, "count", 4, 50);
    expect(answer.ok, answer.error ?? "").toBe(true);
    await sentOn(t, 1, FOUR);
    const { ties, byes, writtenDown } = await drawOf(t);
    expect({ ties, byes, writtenDown }).toEqual({ ...THE_FOUR, writtenDown: FOUR });
    expect(answer.said ?? "", "the secretary is told the draw moved").toContain("The draw has changed.");
  });

  it("the cut on a round robin made again after the draw is out: the player it now leaves out is not left in it", async () => {
    const t = await afterTheRoundRobin({ into: byHand });
    await close(t, 1);
    expect((await drawOf(t)).writtenDown, "SET-UP: the four are in the draw the players see").toEqual(FOUR);
    await correction();
    await cutSet(t, 1, 3);
    expect(await generateNextRound(t.stages[1], true), "the cut is made again, and the press says what it did").toEqual({ ok: true, said: expect.stringContaining("The draw has changed.") });
    await sentOn(t, 1, ["Ann", "Ben", "Cal"]);
    const { ties, byes, writtenDown } = await drawOf(t);
    expect({ ties, byes, writtenDown }).toEqual({ ties: ["Ben v Cal"], byes: ["Ann"], writtenDown: ["Ann", "Ben", "Cal"] });
  });

  it("a round removed, and the cut its going leaves owing is made: the draw it lets out is written down without who was cut", async () => {
    const t = await tournament({ rounds: [medal(), medal(), byHand(cutTo(4)), knockout()], top: 6 });
    await cards(t, 0, MEDAL);
    await close(t, 0);
    await close(t, 2);
    await neverMade(t, 2);
    const gone = await removeStage(t.stages[1], true);
    expect(gone.ok, `the round is removed: ${gone.refused ?? gone.error ?? ""}`).toBe(true);
    await sentOn(t, 2, FOUR);
    const { ties, byes, writtenDown } = await drawOf(t);
    expect({ ties, byes, writtenDown }).toEqual({ ...THE_FOUR, writtenDown: FOUR });
    expect(gone.said, "and the press says the draw is made").toBe("The draw is made. Look at the Bracket and tell the players.");
  });

  /**
   * F3 (24 Dec 2026): THE CUT IS SAVED AND THE DRAW COULD NOT BE ASKED. A colleague's save queues behind the press's own and holds the
   * tournament until the press has answered, so its question of the draw runs out of time. It takes the lock a colleague's update of
   * the tournament takes (`FOR NO KEY UPDATE`), which the line in Recent changes does not wait for.
   */
  const whileAnotherSaveGoesOn = async <A,>(t: Tournament, press: () => Promise<A>): Promise<A> => {
    const going: { press?: Promise<A>; other?: Promise<unknown>; otherPid?: number } = {};
    const until = async (what: string, isSo: () => Promise<boolean>) => {
      let so = false;
      for (const end = Date.now() + 2_000; !so && Date.now() < end; ) {
        so = await isSo();
        if (!so) await new Promise((next) => setTimeout(next, 25));
      }
      expect(so, `SET-UP: ${what}`).toBe(true);
    };
    const count = async (rows: Promise<{ n: number }[]>) => (await rows)[0].n > 0;
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${t.eventId} FOR UPDATE`;
        const [me] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid()::int AS pid`;
        going.press = press();
        going.press.catch(() => {});
        await until("the press waits to save", () => count(prisma.$queryRaw`SELECT count(*)::int AS n FROM pg_stat_activity WHERE ${me.pid}::int = ANY(pg_blocking_pids(pid))`));
        going.other = prisma.$transaction(
          async (other) => {
            going.otherPid = (await other.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid()::int AS pid`)[0].pid;
            await other.$queryRaw`SELECT id FROM "Event" WHERE id = ${t.eventId} FOR NO KEY UPDATE`;
            await going.press!.catch(() => {});
          },
          { maxWait: 5_000, timeout: 20_000 },
        );
        going.other.catch(() => {});
        await until("the colleague's save is next in the queue", async () => going.otherPid !== undefined && (await count(prisma.$queryRaw`SELECT cardinality(pg_blocking_pids(${going.otherPid}::int))::int AS n`)));
      },
      { maxWait: 5_000, timeout: 15_000 },
    );
    const answer = await going.press!;
    await going.other;
    return answer;
  };
  /** Six in a draw the players see, and the cut of a round finished already, set and not made: the round between them is open again. */
  const aCutWaitsOnTheRoundBetween = async () => {
    const t = await tournament({ rounds: [medal(), medal(), byHand(), knockout()], top: 6 });
    await cards(t, 0, MEDAL);
    for (const round of [0, 1, 2]) await close(t, round);
    await reopen(t, 1);
    await correction();
    await cutSet(t, 2, 4);
    await neverMade(t, 2);
    return t;
  };

  it("a round removed under a draw the players see: the cut it leaves owing is made, and the press says the draw has changed", async () => {
    const t = await aCutWaitsOnTheRoundBetween();
    expect((await drawOf(t)).writtenDown, "SET-UP: six in the draw the players see").toEqual([...ENTRY].sort());
    expect(await removeStage(t.stages[1], true)).toEqual({ ok: true, said: expect.stringContaining("The draw has changed.") });
    expect((await drawOf(t)).writtenDown).toEqual(FOUR);
  });

  it.each([
    {
      called: "the cut set on a finished round", into: 1, was: [...ENTRY].sort(), now: FOUR,
      ready: async () => {
        const t = await tournament({ rounds: [medal(), byHand(), knockout()], top: 6 });
        await cards(t, 0, MEDAL);
        await close(t, 0);
        await close(t, 1);
        await correction();
        return t;
      },
      press: (t: Tournament) => setStageCut(t.stages[1], true, "count", 4, 50),
    },
    {
      called: "the cut on a round robin made again", into: 1, was: FOUR, now: ["Ann", "Ben", "Cal"],
      ready: async () => {
        const t = await afterTheRoundRobin({ into: byHand });
        await close(t, 1);
        await correction();
        await cutSet(t, 1, 3);
        return t;
      },
      press: (t: Tournament) => generateNextRound(t.stages[1], true),
    },
    { called: "a round removed", into: 2, was: [...ENTRY].sort(), now: FOUR, ready: aCutWaitsOnTheRoundBetween, press: (t: Tournament) => removeStage(t.stages[1], true) },
  ])("$called while the tournament is busy: the person is told the draw was not checked, and the press named checks it", async ({ into, was, now, ready, press }) => {
    const t = await ready();
    expect((await drawOf(t)).writtenDown, "SET-UP: the draw the players see").toEqual(was);
    const answer = await whileAnotherSaveGoesOn<{ ok: boolean; said?: string }>(t, () => press(t));
    expect(answer).toEqual({
      ok: true,
      said: "The knockout draw could not be checked just now, so the Bracket may be out of date. Press Check the draw on the Bracket.",
    });
    await sentOn(t, into, now);
    expect((await drawOf(t)).writtenDown, "CONTROL: the old draw is what is written down").toEqual(was);
    const line = "The knockout draw could not be checked after the cut into Round 2 was changed. It is checked before the next knockout result is recorded.";
    expect(await prisma.auditLog.count({ where: { eventId: t.eventId, detail: line } }), "and it is on the record").toBe(1);
    expect(await owed(t), "the round the cut is into is owed a check, so the Bracket has the press").toEqual([t.stages[into]]);

    expect(await checkTheDraw()).toEqual({ ok: true, said: expect.stringContaining("The draw has changed.") });
    expect((await drawOf(t)).writtenDown, "the press the words name puts it right").toEqual(now);
    expect(await owed(t), "and the check is not owed any more").toEqual([]);
  });

  it("the cut set while the tournament is busy, and a result pressed before anybody checks: refused on the old tie, and the draw is without who was cut", async () => {
    const t = await tournament({ rounds: [medal(), byHand(), knockout()], top: 6 });
    await cards(t, 0, MEDAL);
    await close(t, 0);
    await close(t, 1);
    const old = await tieOf(t, "Dee", "Eve");
    await correction();
    expect((await whileAnotherSaveGoesOn(t, () => setStageCut(t.stages[1], true, "count", 4, 50))).ok, "SET-UP: the cut is taken").toBe(true);
    expect((await drawOf(t)).writtenDown, "SET-UP: the draw was not asked, so all six are in it").toEqual([...ENTRY].sort());

    const pressed = await recordTieResult({ key: old.key, players: old.players, winnerId: t.id.Eve, how: "played", margin: "3&2", showed: "" });
    expect(pressed, "a result for Eve, who missed the cut").toMatchObject({ ok: false, error: expect.stringMatching(/^The draw has changed/) });
    expect(await prisma.bracketWinner.count({ where: { eventId: t.eventId } })).toBe(0);
    const { ties, byes, writtenDown } = await drawOf(t);
    expect({ ties, byes, writtenDown }, "the refusal keeps the draw it made").toEqual({ ...THE_FOUR, writtenDown: FOUR });
    expect(await owed(t)).toEqual([]);

    const now = await tieOf(t, "Ann", "Dee");
    expect(await recordTieResult({ key: now.key, players: now.players, winnerId: t.id.Ann, how: "played", margin: "3&2", showed: "" }), "CONTROL: the tie drawn now takes its result").toMatchObject({ ok: true });
  });

  it("completed with the round after the cut open, then reopened: the first result asks the draw, and who was cut is still not in it", async () => {
    // Top 6 of a field cut to four. Over the two medals: Ann 0, Ben 2, Cal 3, Dee 4; and once Ann's second card is put right, Ben 2, Cal 3, Dee 4, Ann 9.
    const t = await afterTheCut({ into: medal, cut: cutTo(4), top: 6, on: FOUR });
    await cards(t, 1, only({ Ann: 0, Ben: 0, Cal: 0, Dee: 0 }, FOUR));
    await close(t, 1);
    const old = await tieOf(t, "Ann", "Dee");
    await reopen(t, 1);
    await cards(t, 1, { Ann: 9 });
    expect(await completeAnyway((yes) => setEventStatus(t.eventId, "completed", true, yes)), "SET-UP: completed, the knockout not played").toMatchObject({ ok: true });
    expect(await owed(t), "SET-UP: closed by Complete, which asks no draw").toEqual([t.stages[1]]);
    expect(await setEventStatus(t.eventId, "live"), "SET-UP: reopened").toMatchObject({ ok: true });

    const pressed = await recordTieResult({ key: old.key, players: old.players, winnerId: t.id.Ann, how: "played", margin: "3&2", showed: "" });
    expect(pressed).toMatchObject({ ok: false, error: expect.stringMatching(/^The draw has changed/) });
    const { ties, byes, writtenDown } = await drawOf(t);
    expect({ ties, byes, writtenDown }).toEqual({ ties: ["Ann v Ben", "Cal v Dee"], byes: [], writtenDown: FOUR });
    expect(await owed(t)).toEqual([]);
  });

  it("flights: a cut set while the tournament is busy names no press, for there is none; the next result asks, is taken, and clears it", async () => {
    const t = await tournament({ rounds: [medal(), byHand(), knockout()], flights: TWO_FLIGHTS, handicaps: FLIGHT_HANDICAPS, each: 3, mode: "flights" });
    await cards(t, 0, BY_FLIGHT);
    await close(t, 0);
    await dividedByFlights();
    await close(t, 1);
    await correction();
    expect(await whileAnotherSaveGoesOn(t, () => setStageCut(t.stages[1], true, "count", 5, 50)), "nothing is said of a draw").toEqual({ ok: true });
    await sentOn(t, 1, FIVE);
    expect(await owed(t), "CONTROL: the question was not answered").toEqual([t.stages[1]]);
    expect(await prisma.auditLog.count({ where: { eventId: t.eventId, detail: { contains: "could not be checked" } } }), "nor put on the record").toBe(0);
    const { ties, byes } = await drawOf(t);
    expect({ ties, byes }, "the Bracket draws the flights as the cut stands").toEqual(FLIGHTS_OF_FIVE);

    const tie = await tieOf(t, "Dee", "Eve");
    expect(await recordTieResult({ key: tie.key, players: tie.players, winnerId: t.id.Dee, how: "played", margin: "3&2", showed: "" }), "a check that is owed holds up no result here").toMatchObject({ ok: true });
    expect(await owed(t)).toEqual([]);
    expect((await drawOf(t)).writtenDown).toEqual(FIVE);
  });

  it("the draw's question fails after a round is removed: the round is gone, its cut made, the flights' default followed and the screens told", async () => {
    // A round robin makes the flights balanced; with it gone two medals are left, which are divided by handicap (`defaultFormationRule`).
    const t = await tournament({ rounds: [medal(), roundRobin(), medal(cutTo(4))] });
    await prisma.group.deleteMany({ where: { eventId: t.eventId } });
    await cards(t, 0, MEDAL);
    await close(t, 0);
    await neverMade(t, 2);
    const rule = async () => (await prisma.event.findUniqueOrThrow({ where: { id: t.eventId }, select: { formationRule: true } })).formationRule;
    expect(await rule(), "SET-UP: nobody has chosen a rule").toBe("balanced");
    drawAsk.fails = true;
    drawAsk.screensTold = 0;
    try {
      await expect(removeStage(t.stages[1], true)).rejects.toThrow("zz the draw was not asked");
    } finally {
      drawAsk.fails = false;
    }
    await sentOn(t, 2, FOUR);
    expect({ left: await prisma.stage.count({ where: { eventId: t.eventId } }), rule: await rule(), screensTold: drawAsk.screensTold > 0 }).toEqual({ left: 2, rule: "divisions", screensTold: true });
  });
});
