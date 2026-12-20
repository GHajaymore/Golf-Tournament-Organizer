import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * NOBODY WHO MISSED A CUT THAT WAS MADE IS DRAWN INTO THE KNOCKOUT (the Golf Product Lead's ruling of 20 Dec 2026), on real rows,
 * pressed through the app's own doors: the rounds are closed, the cut made, the tie settled, the player withdrawn or ruled out,
 * the number changed, all by the actions the committee presses.
 *
 * EVERY DRAW IS WORKED BY HAND from the ruling: cross out whoever the cut left out and whoever has gone, read the medal (or the
 * round robin) down, stop at the number, first plays last, and the byes go to the top. A short draw is never made up with
 * somebody who was cut. The handicaps and the order of entry both disagree with the scores, so a draw made from either
 * shows itself.
 *
 * Two questions a row, kept apart because they fail for different reasons: whether anybody who missed the cut is drawn, and
 * whether the whole draw is right. The set-up says for itself that the cut was made, and who it sent on, before either is asked.
 *
 * And one question of its own at the foot: whether a Four-Ball Knockout draws pairs.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-cut-player-is-never-drawn.audit.test.ts
 */
let session: Record<string, unknown> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: () => {} }),
  useSearchParams: () => null,
}));
vi.mock("@/lib/services/push", async (original) => ({ ...(await original<typeof import("@/lib/services/push")>()), sendPushTo: async () => {} }));

import { disqualifyPlayer } from "@/app/actions/disqualify";
import { addTeamMember, createTeam } from "@/app/actions/teams";
import {
  createEventFromAnswers,
  generateNextRound,
  openCorrection,
  removeSignup,
  setQualifyMode,
  setRoundClosed,
  setStageCut,
  settleCutTie,
} from "@/app/actions/tournament";
import { parseBracketDraw } from "@/lib/domain/bracket";
import { clubToday } from "@/lib/domain/club-clock";
import { levelForTheLastPlace } from "../services/bracket-view";
import { loadEventStateUncached } from "../services/tournament";

const prisma = new PrismaClient();
const TAG = "zz-missed-cut";
const ZONE = "Europe/London";
const SECRETARY = `${TAG}.secretary@example.invalid`;

const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
const STROKE_INDEX = [7, 3, 15, 11, 1, 9, 17, 5, 13, 8, 4, 16, 12, 2, 10, 18, 6, 14];
/** A whole card `n` strokes over the par of 72, one a hole from the 1st. */
const over = (n: number) => PARS.map((par, hole) => par + (hole < n ? 1 : 0));
const dayFromNow = (days: number) => {
  const [y, m, d] = clubToday(ZONE).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days, 12)).toISOString().slice(0, 10);
};

/** In their order of entry, which is their order by handicap too: the two who miss most cuts lead it, and any four of them drawn in it meet somebody else. */
const ENTRY = ["Fay", "Eve", "Dee", "Ann", "Cal", "Ben"];
const HANDICAPS: Record<string, number> = { Fay: 2, Eve: 4, Dee: 12, Ann: 14, Cal: 16, Ben: 18 };
/** Strokes over par in the medal, gross. */
const MEDAL: Record<string, number> = { Ann: 0, Ben: 2, Cal: 3, Dee: 4, Eve: 6, Fay: 7 };
const LEVEL: Record<string, number> = { ...MEDAL, Eve: 4 };
/** Golf's two flights: everybody in A is ahead of everybody in B, so a cut by flight takes out somebody who beat B's two. */
const BY_FLIGHT: Record<string, number> = { Ann: 0, Ben: 2, Cal: 3, Dee: 6, Eve: 8, Fay: 9 };
const TWO_FLIGHTS: Record<string, string[]> = { A: ["Ann", "Ben", "Cal"], B: ["Dee", "Eve", "Fay"] };

interface Round {
  type: string;
  format: string;
  scoringBasis: string;
  playedOn: string;
  cutEnabled?: boolean;
  cutScope?: string;
  cutMode?: string;
  cutCount?: number;
  cutTies?: string;
}
const medal = (more: Partial<Round> = {}): Round => ({ type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross", playedOn: dayFromNow(-1), ...more });
const byHand = (more: Partial<Round> = {}): Round => medal({ format: "Other (scored by hand)", ...more });
const stableford = (more: Partial<Round> = {}): Round => medal({ format: "Stableford", scoringBasis: "net", ...more });
const roundRobin = (more: Partial<Round> = {}): Round => medal({ type: "Round Robin", format: "Match Play", ...more });
const knockout = (): Round => ({ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross", playedOn: dayFromNow(3) });
const cutTo = (cutCount: number, more: Partial<Round> = {}): Partial<Round> => ({ cutEnabled: true, cutMode: "count", cutCount, ...more });

interface SetUp {
  rounds: Round[];
  /** How many go through: so many overall, or so many from each flight. */
  top?: number;
  each?: number;
  format?: "stroke" | "match";
  flights?: Record<string, string[]>;
  handicaps?: Record<string, number>;
}
interface Tournament {
  eventId: string;
  stages: string[];
  id: Record<string, string>;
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
      bracketMode: "single", shareToken: `${TAG}-${process.pid}-${made}`,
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
  return { eventId, stages, id };
};

const nameOf = (t: Tournament, id: string) => Object.keys(t.id).find((w) => t.id[w] === id) ?? "somebody else";
/** Whole cards, approved, over the blank ones a cut gave out. */
const cards = async (t: Tournament, round: number, scores: Record<string, number>) => {
  for (const [w, strokes] of Object.entries(scores)) {
    const of = { stageId: t.stages[round], playerId: t.id[w] };
    const card = { strokes: JSON.stringify(over(strokes)), status: "approved" };
    await prisma.scorecard.upsert({ where: { stageId_playerId: of }, create: { eventId: t.eventId, ...of, ...card }, update: card });
  }
};
const only = (scores: Record<string, number>, who: string[]) => Object.fromEntries(who.map((w) => [w, scores[w]]));
/** Won 10 and 8 by the one whose name comes first in the alphabet, so the order at the end is Ann, Ben, Cal and so on down. */
const wonBy = (side: "A" | "B") => JSON.stringify(PARS.map((_, hole) => (hole < 10 ? side : null)));
const everybodyMeets = async (t: Tournament, round: number) => {
  const { id: groupId } = await prisma.group.findFirstOrThrow({ where: { eventId: t.eventId } });
  const who = [...ENTRY].sort();
  for (const [i, a] of who.entries())
    for (const [j, b] of who.entries())
      if (i < j) await prisma.match.create({ data: { eventId: t.eventId, stageId: t.stages[round], groupId, round: ((i + j) % 5) + 1, playerAId: t.id[a], playerBId: t.id[b], holes: wonBy("A"), scoreStatus: "approved" } });
};
/** The matches the app drew, each won by the earlier name. */
const playTheDrawnMatches = async (t: Tournament, round: number) => {
  const drawn = await prisma.match.findMany({ where: { stageId: t.stages[round] }, select: { id: true, playerAId: true, playerBId: true } });
  for (const m of drawn) await prisma.match.update({ where: { id: m.id }, data: { holes: wonBy(nameOf(t, m.playerAId) < nameOf(t, m.playerBId) ? "A" : "B"), scoreStatus: "approved" } });
};

/** THE PRESSES. Each must be taken: a refused press would prove nothing. */
const close = async (t: Tournament, round: number) => {
  const answer = await setRoundClosed(t.stages[round], true, true);
  expect(answer.ok, `SET-UP: round ${round + 1} closes: ${answer.error ?? ""}`).toBe(true);
};
const reopen = async (t: Tournament, round: number) => expect((await setRoundClosed(t.stages[round], false)).ok, `SET-UP: round ${round + 1} opens again`).toBe(true);
const correction = async () => expect(await openCorrection("rounds", "The committee set it up wrongly"), "SET-UP: the correction opens").toEqual({ ok: true });
const takesTheNextRoundsField = async (t: Tournament, round: number) =>
  expect(await generateNextRound(t.stages[round]), "SET-UP: the cut out of the round robin is made").toEqual({ ok: true });
const withdraws = async (t: Tournament, who: string) => expect(await removeSignup(t.id[who]), `SET-UP: ${who} withdraws`).toMatchObject({ ok: true, outcome: "withdrawn" });
const ruledOut = async (t: Tournament, who: string) => expect(await disqualifyPlayer(t.id[who], "Signed for a wrong score"), `SET-UP: ${who} is disqualified`).toMatchObject({ ok: true });
/** The cut WAS made, and these are who it sent on: without this a draw with a cut player in it would prove nothing. */
const sentOn = async (t: Tournament, round: number, who: string[]) => {
  const stageId = t.stages[round];
  const held = await prisma.scorecard.findMany({ where: { stageId }, select: { playerId: true } });
  const matches = await prisma.match.findMany({ where: { stageId }, select: { playerAId: true, playerBId: true } });
  const inIt = new Set([...held.map((c) => c.playerId), ...matches.flatMap((m) => [m.playerAId, m.playerBId])]);
  const { cutMadeAt } = await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { cutMadeAt: true } });
  expect({ recorded: matches.length > 0 || cutMadeAt !== null, sentOn: [...inIt].map((id) => nameOf(t, id)).sort() }, "SET-UP: the cut is made, and these go on").toEqual({ recorded: true, sentOn: who });
};

interface Drawn {
  /** Everybody the draw has a place for: on the Bracket, written down, or qualified. */
  inTheDraw: string[];
  ties: string[];
  byes: string[];
  writtenDown: string[];
  level: string[][];
}
const short = (name: string) => name.replace(`${TAG} `, "");
const drawOf = async (t: Tournament): Promise<Drawn> => {
  const state = (await loadEventStateUncached(t.eventId))!;
  const { bracketDraw } = await prisma.event.findUniqueOrThrow({ where: { id: t.eventId }, select: { bracketDraw: true } });
  const writtenDown = (parseBracketDraw(bracketDraw) ?? []).map((id) => nameOf(t, id)).sort();
  const matches = (state.brackets.winners.rounds[0]?.matches ?? []).map((m) => [m.a, m.b].filter((s) => s.playerId).map((s) => short(s.name)).sort());
  return {
    inTheDraw: [...new Set([...matches.flat(), ...writtenDown, ...state.qualifiers.map((p) => short(p.name))])].sort(),
    ties: matches.filter((m) => m.length === 2).map((m) => m.join(" v ")).sort(),
    byes: matches.filter((m) => m.length === 1).map((m) => m[0]).sort(),
    writtenDown,
    level: levelForTheLastPlace(state).filter((g) => g.length > 1).map((g) => g.map(short).sort()),
  };
};

const FOUR = ["Ann", "Ben", "Cal", "Dee"];
const THE_FOUR = { ties: ["Ann v Dee", "Ben v Cal"], byes: [] as string[] };
const THE_TWO_OF_EACH = { ties: ["Ann v Eve", "Ben v Dee"], byes: [] as string[] };
const ALL_SIX = { ties: ["Cal v Fay", "Dee v Eve"], byes: ["Ann", "Ben"] };
const CAL_GONE = { ties: ["Ben v Dee"], byes: ["Ann"] };

/** A medal, a cut of it, and the round the cut is into: the medal is in, closed, and the cut is made. */
const afterTheCut = async (o: { into: (more: Partial<Round>) => Round; cut: Partial<Round>; then?: Round[]; scores?: Record<string, number>; on: string[] } & Omit<SetUp, "rounds">) => {
  const { into, cut, then = [], scores = MEDAL, on, ...setUp } = o;
  const t = await tournament({ ...setUp, rounds: [medal(), into(cut), ...then, knockout()] });
  await cards(t, 0, scores);
  await close(t, 0);
  await sentOn(t, 1, on);
  return t;
};
const afterTheRoundRobin = async (into: (more: Partial<Round>) => Round) => {
  const t = await tournament({ rounds: [roundRobin(), into(cutTo(4)), knockout()], format: "match", top: 6 });
  await everybodyMeets(t, 0);
  await close(t, 0);
  await takesTheNextRoundsField(t, 1);
  await sentOn(t, 1, FOUR);
  return t;
};

interface Row {
  called: string;
  play: () => Promise<Tournament>;
  /** Who a cut that was made left out. */
  cut: string[];
  draw: { ties: string[]; byes: string[] };
  /** Nothing is written down while a round before the knockout is open. */
  open?: boolean;
}
const ROWS: Row[] = [
  {
    called: "1: cut to 4, a round by hand, Top 6",
    cut: ["Eve", "Fay"], draw: THE_FOUR,
    play: async () => { const t = await afterTheCut({ into: byHand, cut: cutTo(4), top: 6, on: FOUR }); await close(t, 1); return t; },
  },
  {
    called: "1b: the same in a match play tournament",
    cut: ["Eve", "Fay"], draw: THE_FOUR,
    play: async () => { const t = await afterTheCut({ into: byHand, cut: cutTo(4), top: 6, format: "match", on: FOUR }); await close(t, 1); return t; },
  },
  {
    called: "1c: the same while the round by hand is still being played",
    cut: ["Eve", "Fay"], draw: THE_FOUR, open: true,
    play: () => afterTheCut({ into: byHand, cut: cutTo(4), top: 6, on: FOUR }),
  },
  {
    called: "1d: the cut set by a correction once the medal was closed",
    cut: ["Eve", "Fay"], draw: THE_FOUR,
    play: async () => {
      const t = await tournament({ rounds: [medal(), byHand(), knockout()], top: 6 });
      await cards(t, 0, MEDAL);
      await close(t, 0);
      await correction();
      expect((await setStageCut(t.stages[1], true, "count", 4, 50)).ok, "SET-UP: the cut is set").toBe(true);
      await sentOn(t, 1, FOUR);
      await close(t, 1);
      return t;
    },
  },
  {
    called: "2: cut to 4, Top 4, Cal withdraws after the cut",
    cut: ["Eve", "Fay"], draw: CAL_GONE,
    play: async () => { const t = await afterTheCut({ into: byHand, cut: cutTo(4), top: 4, on: FOUR }); await withdraws(t, "Cal"); await close(t, 1); return t; },
  },
  {
    called: "2b: Cal withdraws before the cut, Top 6",
    cut: ["Fay"], draw: THE_TWO_OF_EACH,
    play: async () => {
      const t = await tournament({ rounds: [medal(), byHand(cutTo(4)), knockout()], top: 6 });
      await cards(t, 0, MEDAL);
      await withdraws(t, "Cal");
      await close(t, 0);
      await sentOn(t, 1, ["Ann", "Ben", "Dee", "Eve"]);
      await close(t, 1);
      return t;
    },
  },
  {
    called: "3: cut to 2 a flight, Top 4 overall",
    cut: ["Cal", "Fay"], draw: THE_TWO_OF_EACH,
    play: async () => {
      const t = await afterTheCut({ into: byHand, cut: cutTo(2, { cutScope: "perFlight" }), scores: BY_FLIGHT, flights: TWO_FLIGHTS, top: 4, on: ["Ann", "Ben", "Dee", "Eve"] });
      await close(t, 1);
      return t;
    },
  },
  {
    called: "4: cut to 2 a flight, Top 3 of each flight",
    cut: ["Cal", "Fay"], draw: THE_TWO_OF_EACH,
    play: async () => {
      const t = await afterTheCut({ into: byHand, cut: cutTo(2, { cutScope: "perFlight" }), scores: BY_FLIGHT, flights: TWO_FLIGHTS, each: 3, on: ["Ann", "Ben", "Dee", "Eve"] });
      await close(t, 1);
      return t;
    },
  },
  {
    called: "5: Dee and Eve level on the cut line, Dee wins the play-off, Top 4",
    cut: ["Eve", "Fay"], draw: THE_FOUR,
    play: async () => {
      const t = await tournament({ rounds: [medal(), byHand(cutTo(4, { cutTies: "playoff" })), knockout()], top: 4 });
      await cards(t, 0, LEVEL);
      const settled = await settleCutTie(t.stages[0], [t.id.Dee, t.id.Eve], [t.id.Dee]);
      expect(settled.ok, `SET-UP: the play-off is recorded: ${settled.error ?? ""}`).toBe(true);
      await close(t, 0);
      await sentOn(t, 1, FOUR);
      await close(t, 1);
      return t;
    },
  },
  {
    called: "5b: Dee and Eve level on the cut line, both through, Top 6",
    cut: ["Fay"], draw: { ties: ["Dee v Eve"], byes: ["Ann", "Ben", "Cal"] },
    play: async () => {
      const t = await afterTheCut({ into: byHand, cut: cutTo(4, { cutTies: "ties" }), scores: LEVEL, top: 6, on: [...FOUR, "Eve"] });
      await close(t, 1);
      return t;
    },
  },
  {
    called: "6 CONTROL: a cut set and never made puts nobody out",
    cut: [], draw: ALL_SIX, open: true,
    play: async () => {
      const t = await tournament({ rounds: [medal(), byHand(cutTo(4)), knockout()], top: 6 });
      await cards(t, 0, MEDAL);
      return t;
    },
  },
  {
    called: "6b CONTROL: no cut, then a round by hand",
    cut: [], draw: ALL_SIX,
    play: async () => {
      const t = await tournament({ rounds: [medal(), byHand(), knockout()], top: 6 });
      await cards(t, 0, MEDAL);
      await close(t, 0);
      await close(t, 1);
      return t;
    },
  },
  {
    called: "6c CONTROL: no cut, then a second medal",
    cut: [], draw: ALL_SIX,
    play: async () => {
      const t = await tournament({ rounds: [medal(), medal(), knockout()], top: 6 });
      await cards(t, 0, MEDAL);
      await close(t, 0);
      await cards(t, 1, MEDAL);
      await close(t, 1);
      return t;
    },
  },
  {
    called: "7: cut to 4, a second medal, Top 6",
    cut: ["Eve", "Fay"], draw: THE_FOUR,
    play: async () => {
      const t = await afterTheCut({ into: medal, cut: cutTo(4), top: 6, on: FOUR });
      await cards(t, 1, only(MEDAL, FOUR));
      await close(t, 1);
      return t;
    },
  },
  {
    called: "7b: cut to 4, a second medal, Top 4, Cal withdraws after it",
    cut: ["Eve", "Fay"], draw: CAL_GONE,
    play: async () => {
      const t = await afterTheCut({ into: medal, cut: cutTo(4), top: 4, on: FOUR });
      await cards(t, 1, only(MEDAL, FOUR));
      await withdraws(t, "Cal");
      await close(t, 1);
      return t;
    },
  },
  {
    called: "7c: cut to 2 a flight, a second medal, Top 4 overall",
    cut: ["Cal", "Fay"], draw: THE_TWO_OF_EACH,
    play: async () => {
      const on = ["Ann", "Ben", "Dee", "Eve"];
      const t = await afterTheCut({ into: medal, cut: cutTo(2, { cutScope: "perFlight" }), scores: BY_FLIGHT, flights: TWO_FLIGHTS, top: 4, on });
      await cards(t, 1, only(BY_FLIGHT, on));
      await close(t, 1);
      return t;
    },
  },
  {
    called: "7d: cut to 4, a Stableford, Top 6",
    cut: ["Eve", "Fay"], draw: THE_FOUR,
    play: async () => {
      const scratch = Object.fromEntries(ENTRY.map((w) => [w, 0]));
      const t = await afterTheCut({ into: stableford, cut: cutTo(4), top: 6, handicaps: scratch, on: FOUR });
      await cards(t, 1, only(MEDAL, FOUR));
      await close(t, 1);
      return t;
    },
  },
  {
    called: "7e: cut to 4, a second medal, then a round by hand, Top 6",
    cut: ["Eve", "Fay"], draw: THE_FOUR,
    play: async () => {
      const t = await afterTheCut({ into: medal, cut: cutTo(4), then: [byHand()], top: 6, on: FOUR });
      await cards(t, 1, only(MEDAL, FOUR));
      await close(t, 1);
      await close(t, 2);
      return t;
    },
  },
  {
    called: "8: a round robin, cut to 4, a round by hand, Top 6",
    cut: ["Eve", "Fay"], draw: THE_FOUR,
    play: async () => { const t = await afterTheRoundRobin(byHand); await close(t, 1); return t; },
  },
  {
    called: "8b: a round robin, cut to 4, a medal, Top 6",
    cut: ["Eve", "Fay"], draw: THE_FOUR,
    play: async () => { const t = await afterTheRoundRobin(medal); await cards(t, 1, only(MEDAL, FOUR)); await close(t, 1); return t; },
  },
  {
    called: "8c: a round robin, cut to 4, a second round robin, Top 6",
    cut: ["Eve", "Fay"], draw: THE_FOUR,
    play: async () => { const t = await afterTheRoundRobin(roundRobin); await playTheDrawnMatches(t, 1); await close(t, 1); return t; },
  },
  {
    called: "9: Dee withdraws once the draw is out, and it stands",
    cut: ["Eve", "Fay"], draw: THE_FOUR,
    play: async () => { const t = await afterTheCut({ into: byHand, cut: cutTo(4), top: 4, on: FOUR }); await close(t, 1); await withdraws(t, "Dee"); return t; },
  },
  {
    called: "9b: Dee is disqualified once the draw is out, and the round is closed again",
    cut: ["Eve", "Fay"], draw: { ties: ["Ben v Cal"], byes: ["Ann"] },
    play: async () => {
      const t = await afterTheCut({ into: byHand, cut: cutTo(4), top: 4, on: FOUR });
      await close(t, 1);
      await ruledOut(t, "Dee");
      await reopen(t, 1);
      await close(t, 1);
      return t;
    },
  },
  {
    called: "10: the medal opened, Dee's card put right, and the cut made again",
    cut: ["Dee", "Fay"], draw: { ties: ["Ann v Eve", "Ben v Cal"], byes: [] },
    play: async () => {
      const t = await afterTheCut({ into: byHand, cut: cutTo(4), top: 6, on: FOUR });
      await reopen(t, 0);
      await cards(t, 0, { Dee: 8 });
      await close(t, 0);
      await sentOn(t, 1, ["Ann", "Ben", "Cal", "Eve"]);
      await close(t, 1);
      return t;
    },
  },
  {
    called: "11: the number made 6 once the draw of 4 is out",
    cut: ["Eve", "Fay"], draw: THE_FOUR,
    play: async () => {
      const t = await afterTheCut({ into: byHand, cut: cutTo(4), top: 4, on: FOUR });
      await close(t, 1);
      await correction();
      expect((await setQualifyMode("overall", 6)).ok, "SET-UP: the number is taken").toBe(true);
      return t;
    },
  },
  {
    called: "12: cut to 3, Top 4: a bye, never somebody who was cut",
    cut: ["Dee", "Eve", "Fay"], draw: { ties: ["Ben v Cal"], byes: ["Ann"] },
    play: async () => { const t = await afterTheCut({ into: byHand, cut: cutTo(3), top: 4, on: ["Ann", "Ben", "Cal"] }); await close(t, 1); return t; },
  },
];

const scrub = async () => {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: SECRETARY } });
};
beforeAll(async () => {
  await scrub();
  organizationId = (await prisma.organization.create({ data: { name: `${TAG} org`, kind: "club", timeZone: ZONE } })).id;
});
afterAll(async () => {
  await scrub();
  await prisma.$disconnect();
});

describe.each(ROWS)("$called", ({ play, cut, draw, open }) => {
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
    const { ties, byes, writtenDown, level } = drawn!;
    const everybody = [...draw.ties.flatMap((m) => m.split(" v ")), ...draw.byes].sort();
    expect({ ties, byes, writtenDown, level }).toEqual({ ...draw, writtenDown: open ? [] : everybody, level: [] });
  });
});

/**
 * A FOUR-BALL KNOCKOUT IS PAIR AGAINST PAIR (Rule 23: two partners a side). Made by the create door's own answers, "A knockout"
 * played "In pairs", and its two pairs made on Teams and pairs. Four players in two pairs are ONE match. Entered Ann, Cal, Dee,
 * Ben, so a draw that seats them one by one, first against last, puts Ann against her own partner.
 */
it("Four-Ball Knockout: two pairs are one tie, and nobody is drawn on their own or against their partner", async () => {
  const { id: userId } = await prisma.user.create({ data: { email: SECRETARY, name: `${TAG} Rowan` }, select: { id: true } });
  const { id: clubId } = await prisma.organization.create({ data: { name: `${TAG} pairs club`, kind: "club", timeZone: ZONE }, select: { id: true } });
  await prisma.subscription.create({ data: { organizationId: clubId, plan: "society", planTermsApply: false } });
  await prisma.organizationMember.create({ data: { organizationId: clubId, userId, role: "owner" } });
  session = { email: SECRETARY, name: `${TAG} Rowan`, eventId: "", role: "admin" };
  const name = `${TAG} pairs knockout`;
  const answers = {
    running: "knockout", sides: "pairs", scoring: "match", basis: "net", firstDay: dayFromNow(14), count: 1, keeper: "players",
    courseId: "", teeId: "", cardChecked: false, fixCard: false, name,
  };
  expect(await createEventFromAnswers({ answers }), "SET-UP: the knockout is made").toMatchObject({ ok: true });
  const { id: eventId, stages } = await prisma.event.findFirstOrThrow({ where: { name }, select: { id: true, stages: { select: { id: true, type: true, format: true } } } });
  expect(stages.map((s) => [s.type, s.format]), "SET-UP: one round, a bracket of four-balls").toEqual([["Bracket Stage", "Four-Ball"]]);
  staffOf(eventId);

  const PAIRS: Record<string, string[]> = { "Ann and Ben": ["Ann", "Ben"], "Cal and Dee": ["Cal", "Dee"] };
  const id: Record<string, string> = {};
  for (const [at, w] of ["Ann", "Cal", "Dee", "Ben"].entries())
    id[w] = (await prisma.player.create({ data: { eventId, name: `${TAG} ${w}`, email: `${TAG}.pairs.${w}@example.invalid`.toLowerCase(), handicap: 10, handicapSource: "manual", seed: at + 1, status: "confirmed" } })).id;
  for (const [pair, partners] of Object.entries(PAIRS)) {
    expect(await createTeam(`${TAG} ${pair}`, stages[0].id), `SET-UP: the pair ${pair} is made`).toEqual({ ok: true });
    const { id: teamId } = await prisma.team.findFirstOrThrow({ where: { eventId, name: `${TAG} ${pair}` }, select: { id: true } });
    for (const w of partners) expect(await addTeamMember(teamId, id[w]), `SET-UP: ${w} is in it`).toMatchObject({ ok: true });
  }

  const state = (await loadEventStateUncached(eventId))!;
  const ties = (state.brackets.winners.rounds[0]?.matches ?? []).map((m) => [m.a, m.b].map((s) => short(s.name)).sort());
  const partnersMeet = ties.filter((tie) => Object.values(PAIRS).some((p) => p.join() === tie.join())).map((tie) => tie.join(" v "));
  expect({ tiesInTheFirstRound: ties.length, partnersDrawnAgainstEachOther: partnersMeet }, `the first round as drawn: ${ties.map((tie) => tie.join(" v ")).join("; ")}`).toEqual({
    tiesInTheFirstRound: 1,
    partnersDrawnAgainstEachOther: [],
  });
});
