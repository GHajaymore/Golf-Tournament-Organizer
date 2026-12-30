import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE KNOCKOUT'S DRAW IS WHO QUALIFIED, WHATEVER DAY IT IS AND WHATEVER IS SCORED NEXT (20 Dec 2026), on real rows, read
 * through the app's own loader and changed through its own doors (close a round, correct a card, publish a tee sheet).
 *
 * The rule, from golf and not from the code. A knockout is drawn from the round or rounds played BEFORE it, best against
 * worst: first v fourth and second v third for four. So the knockout's own day, its tee sheet, its own matches and
 * play-offs, and every round after it say nothing about who plays whom. A draw the players have been told is replaced by
 * another draw or by nothing at all, and only when who qualified, or their order, has changed.
 *
 * Every expected pairing below is worked by hand from the scores beside it. Rows whose name starts CONTROL were right when
 * this file was written and must stay right.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/the-knockout-draw-stays.audit.test.ts
 */
let session: Record<string, unknown> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));
vi.mock("@/lib/services/push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/push")>()),
  sendPushTo: async () => {},
}));

import {
  createSingleMatch,
  createThirdPlaceMatch,
  divideIntoFlights,
  removeSignup,
  saveScorecard,
  setBracketWinner,
  setRoundClosed,
} from "@/app/actions/tournament";
import { disqualifyPlayer } from "@/app/actions/disqualify";
import { setTeeSheetPublished } from "@/app/actions/tee-sheet";
import { serializeBracketDraw } from "@/lib/domain/bracket";
import { clubToday } from "@/lib/domain/club-clock";
import { bracketViewFor, levelForTheLastPlace } from "../services/bracket-view";
import { loadEventStateUncached } from "../services/tournament";

const prisma = new PrismaClient();
const TAG = "zz-draw-stays";
const ZONE = "Europe/London";
const WHO = ["Ffion", "Tomas", "Kiri", "Bea", "Five", "Six"] as const;
type Who = (typeof WHO)[number];
const FORMATS = ["stroke", "match"] as const;
type Format = (typeof FORMATS)[number];

const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
const STROKE_INDEX = [7, 3, 15, 11, 1, 9, 17, 5, 13, 8, 4, 16, 12, 2, 10, 18, 6, 14];
/** A whole card `n` over the par of 72 (or under, for a minus), the difference one stroke a hole from the 1st. */
const over = (n: number) => PARS.map((par, hole) => par + (hole < Math.abs(n) ? Math.sign(n) : 0));
const WON_BY_A = JSON.stringify(Array(18).fill("A"));
/** The first holes of a card, the rest not played. */
const soFar = (...holes: (number | string)[]) => JSON.stringify([...holes, ...Array(18 - holes.length).fill(null)]);

/**
 * THE MEDAL, strokes over par:  Six 0 · Tomas 1 · Bea 2 · Five 3 · Kiri 4 · Ffion 5.
 * Four qualify: Six, Tomas, Bea, Five. First v fourth, second v third: SIX v FIVE and TOMAS v BEA. By the order they were
 * entered it would be Ffion v Bea and Tomas v Kiri, so a draw made from the entry list, or from nobody, cannot pass.
 */
const MEDAL: Record<Who, number> = { Ffion: 5, Tomas: 1, Kiri: 4, Bea: 2, Five: 3, Six: 0 };
const QUALIFIED: Who[] = ["Six", "Tomas", "Bea", "Five"];
const DRAW = ["Six v Five", "Tomas v Bea"];
/** A knockout with nothing before it, four entered in the order Ffion, Tomas, Kiri, Bea: first v fourth, second v third. */
const ENTRY_DRAW = ["Ffion v Bea", "Tomas v Kiri"];

const clubDayFrom = (days: number) => {
  const [y, m, d] = clubToday(ZONE).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days, 12)).toISOString().slice(0, 10);
};
const YESTERDAY = () => clubDayFrom(-1);
const TODAY = () => clubDayFrom(0);
const closedYesterday = () => ({ closedAt: new Date(Date.now() - 24 * 60 * 60 * 1000) });

interface Round {
  type: string;
  format: string;
  scoringBasis: string;
  playedOn?: string;
  closedAt?: Date;
  thirdPlace?: boolean;
  singleMatchRule?: string;
  cutEnabled?: boolean;
  cutScope?: string;
  cutMode?: string;
  cutCount?: number;
  cutTies?: string;
  cutMadeAt?: Date;
}
const medal = (more: Partial<Round> = {}): Round => ({ type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross", ...more });
const knockout = (more: Partial<Round> = {}): Round => ({ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross", ...more });
const roundRobin = (more: Partial<Round> = {}): Round => ({ type: "Round Robin", format: "Match Play", scoringBasis: "net", ...more });

let organizationId = "";
let n = 0;

interface Made {
  eventId: string;
  stages: string[];
  id: Record<Who, string>;
  groupId: string;
  /** Flight A, and B where there are two. */
  groups: string[];
}

/** One tournament: its rounds, and its players in their order of entry, whose handicaps rise in that order. */
async function tournament(format: Format, rounds: Round[], o: { players?: number; status?: string; flights?: boolean; scratch?: boolean; event?: { qualifyOverall?: number; bracketMode?: string } } = {}): Promise<Made> {
  const { id: eventId } = await prisma.event.create({
    data: {
      organizationId, name: `${TAG} ${++n}`, status: o.status ?? "live", shape: "series", dates: "", course: "", city: "", address: "", regDeadline: "",
      format, qualifyMode: o.flights ? "perGroup" : "overall", qualifyOverall: 4, qualifyPerGroup: 2, bracketMode: "single", shareToken: `${TAG}-${process.pid}-${n}`,
      customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(STROKE_INDEX),
      ...o.event,
    },
    select: { id: true },
  });
  const groups: string[] = [];
  for (const [position, name] of (o.flights ? ["A", "B"] : ["A"]).entries()) groups.push((await prisma.group.create({ data: { eventId, name, position } })).id);
  const stages: string[] = [];
  for (const [position, round] of rounds.entries()) stages.push((await prisma.stage.create({ data: { eventId, position, holes: 18, ...round } })).id);
  const id = {} as Record<Who, string>;
  for (const [i, w] of WHO.slice(0, o.players ?? 6).entries()) {
    // In flights: Ffion, Tomas and Kiri in A, Bea, Five and Six in B.
    const groupId = groups[o.flights && i > 2 ? 1 : 0];
    id[w] = (
      await prisma.player.create({
        data: { eventId, groupId, name: `${TAG} ${w}`, email: `${TAG}.${n}.${w}@example.invalid`.toLowerCase(), handicap: o.scratch ? 0 : 6 + i * 3.4, seed: i + 1, status: "confirmed" },
      })
    ).id;
  }
  session = { eventId, email: `${TAG}.staff@example.invalid`, viewRole: "admin", name: "zz staff", role: "admin", userId: "zz", accountId: "" };
  return { eventId, stages, id, groupId: groups[0], groups };
}

const cards = async (t: Made, round: number, scores: Partial<Record<Who, number>>) => {
  for (const [w, strokes] of Object.entries(scores) as [Who, number][])
    await prisma.scorecard.create({ data: { eventId: t.eventId, stageId: t.stages[round], playerId: t.id[w], strokes: JSON.stringify(over(strokes)) } });
};
const match = async (t: Made, round: number, a: Who, b: Who, o: { holes?: string; number?: number; cardA?: string; cardB?: string; groupId?: string } = {}) => {
  const { id: matchId } = await prisma.match.create({
    data: { eventId: t.eventId, stageId: t.stages[round], groupId: o.groupId ?? t.groupId, round: o.number ?? 1, playerAId: t.id[a], playerBId: t.id[b], holes: o.holes ?? soFar() },
  });
  if (o.cardA) await prisma.matchScorecard.create({ data: { eventId: t.eventId, matchId, slot: "A", strokes: o.cardA } });
  if (o.cardB) await prisma.matchScorecard.create({ data: { eventId: t.eventId, matchId, slot: "B", strokes: o.cardB } });
};
/** The knockout's tee sheet, saved and not yet shown: the two ties, and the two who are entered and in neither, as Tee times draws everybody entered. */
const sheetSaved = (t: Made, round: number) =>
  prisma.stage.update({
    where: { id: t.stages[round] },
    data: {
      teeSheet: JSON.stringify({
        savedAt: "2026-12-19T18:00:00.000Z",
        startType: "tee",
        groups: [["Six", "Five"], ["Tomas", "Bea"], ["Kiri", "Ffion"]].map((pair, i) => ({ name: `Group ${i + 1}`, startHole: 1, time: `9:${i}0 AM`, half: "", playerIds: pair.map((w) => t.id[w as Who]) })),
      }),
    },
  });
const dayIs = (t: Made, round: number, playedOn: string) => prisma.stage.update({ where: { id: t.stages[round] }, data: { playedOn } });

/** THE PRESSES. Each must be taken: a refused press leaves the draw as it was and would prove nothing. */
const close = async (t: Made, round: number) => expect((await setRoundClosed(t.stages[round], true, true)).ok, "the round closes").toBe(true);
const publishSheet = async (t: Made, round: number) => expect((await setTeeSheetPublished(t.stages[round], true)).ok, "the tee sheet is published").toBe(true);
const correct = async (t: Made, round: number, w: Who, strokes: number) => expect((await saveScorecard(t.stages[round], t.id[w], over(strokes))).ok, "the card is corrected").toBe(true);

/** What anybody sees of the first round of the draw, and what is written down, in the order of the draw. */
async function drawn(t: Made) {
  const state = (await loadEventStateUncached(t.eventId))!;
  const short = (name: string) => name.replace(`${TAG} `, "");
  const { bracketDraw } = await prisma.event.findUniqueOrThrow({ where: { id: t.eventId }, select: { bracketDraw: true } });
  const ids = bracketDraw ? (JSON.parse(bracketDraw) as string[]) : [];
  return {
    ties: (state.brackets.winners.rounds[0]?.matches ?? []).map((m) => `${short(m.a.name)} v ${short(m.b.name)}`),
    stored: ids.map((playerId) => WHO.find((w) => t.id[w] === playerId) ?? playerId),
  };
}
const AS_DRAWN = { ties: DRAW, stored: QUALIFIED };
const named = (w: Who) => `${TAG} ${w}`;
/** The two in a tie as the Bracket draws it, which its press sends with the winner. */
async function tieOnTheBracket(t: Made, key: string): Promise<string[]> {
  const { winners, consolation, draws } = (await loadEventStateUncached(t.eventId))!.brackets;
  const views = [winners, consolation, ...(draws ?? []).map((d) => d.view)];
  const tie = views.flatMap((view) => view.rounds.flatMap((round) => round.matches)).find((m) => m.key === key);
  return [tie?.a.playerId ?? "", tie?.b.playerId ?? ""];
}
/** The organizer's press that records who won a tie, with its answer, for rows where today's answer is the fault. */
const wins = async (t: Made, key: string, w: Who) => setBracketWinner(key, t.id[w], await tieOnTheBracket(t, key), "");
const reopen = async (t: Made, round: number) => expect((await setRoundClosed(t.stages[round], false)).ok, "the round re-opens").toBe(true);
/** The play-off for third as it is stored: its two players, in no order. */
const forThird = async (t: Made, round: number) => {
  const row = await prisma.match.findFirst({ where: { eventId: t.eventId, stageId: t.stages[round], round: 0 }, select: { playerAId: true, playerBId: true } });
  return row ? WHO.filter((w) => t.id[w] === row.playerAId || t.id[w] === row.playerBId) : [];
};

/** The medal closed by the organizer's press while the knockout is three days off: the draw is out, and written down. */
async function drawIsOut(format: Format): Promise<Made> {
  const t = await tournament(format, [medal({ playedOn: YESTERDAY() }), knockout({ playedOn: clubDayFrom(3) })]);
  await cards(t, 0, MEDAL);
  await close(t, 0);
  expect(await drawn(t), "the draw is out before the knockout's day").toEqual(AS_DRAWN);
  return t;
}

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  organizationId = (await prisma.organization.create({ data: { name: `${TAG} org`, kind: "club", timeZone: ZONE } })).id;
});
afterAll(async () => {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.$disconnect();
});

describe.each(FORMATS)("a medal, then a knockout of four (a %s tournament)", (format) => {
  it("CONTROL: the cards add up as said, whole, on a par of 72", () => {
    const total = (card: number[]) => card.reduce((a, b) => a + b, 0);
    expect(total(PARS)).toBe(72);
    for (const strokes of Object.values(MEDAL)) expect(total(over(strokes))).toBe(72 + strokes);
    expect(total(over(-2))).toBe(70);
  });

  it("case 1: the medal closed yesterday, the knockout today, no draw written down: the four who qualified are drawn", async () => {
    const t = await tournament(format, [medal({ playedOn: YESTERDAY(), ...closedYesterday() }), knockout({ playedOn: TODAY() })]);
    await cards(t, 0, MEDAL);
    expect((await drawn(t)).ties).toEqual(DRAW);
  });

  it("case 1b: the same day, the line the last of the four got in on is still said: Five's three over", async () => {
    const t = await tournament(format, [medal({ playedOn: YESTERDAY(), ...closedYesterday() }), knockout({ playedOn: TODAY() })]);
    await cards(t, 0, MEDAL);
    expect((await loadEventStateUncached(t.eventId))!.qualifyingCutoff).toEqual({ kind: "toPar", value: 3 });
  });

  /**
   * Off scratch a hole in par is two points and one over is one, so a card over par by `n` strokes, one a hole, is 36 less n:
   * Six 36, Tomas 35, Bea 34, Five 33, Kiri 32, Ffion 31 (Rule 21.1b). The same four in the same order.
   */
  it("case 1c: the qualifier a Stableford, everybody off scratch: the same four, most points first", async () => {
    const t = await tournament(format, [medal({ format: "Stableford", playedOn: YESTERDAY(), ...closedYesterday() }), knockout({ playedOn: TODAY() })], { scratch: true });
    await cards(t, 0, MEDAL);
    expect((await drawn(t)).ties).toEqual(DRAW);
  });

  it("case 2: medal in the morning, knockout in the afternoon: closing the medal makes the draw and writes it down", async () => {
    const t = await tournament(format, [medal({ playedOn: TODAY() }), knockout({ playedOn: TODAY() })]);
    await cards(t, 0, MEDAL);
    await close(t, 0);
    expect(await drawn(t)).toEqual(AS_DRAWN);
  });

  /** Ffion six over in place of five: last before and last after, so nobody's place has changed. */
  it("case 3: on the knockout's day a medal card is corrected and no place changes: the draw they were told stands", async () => {
    const t = await drawIsOut(format);
    await dayIs(t, 1, TODAY());
    expect((await drawn(t)).ties, "the day arrives and nothing is pressed").toEqual(DRAW);
    await correct(t, 0, "Ffion", 6);
    expect(await drawn(t)).toEqual(AS_DRAWN);
  });

  it("case 3b: the same the evening before, with the knockout's tee sheet out", async () => {
    const t = await drawIsOut(format);
    await sheetSaved(t, 1);
    await publishSheet(t, 1);
    expect((await drawn(t)).ties, "the times go out and the draw is as it was").toEqual(DRAW);
    await correct(t, 0, "Ffion", 6);
    expect(await drawn(t)).toEqual(AS_DRAWN);
  });

  /** Kiri two under in place of four over: Kiri -2, Six 0, Tomas 1, Bea 2, and Five, 3, is now fifth and out. */
  it("case 4: on the knockout's day a correction changes who qualified: it is drawn again, with the right four", async () => {
    const t = await drawIsOut(format);
    await dayIs(t, 1, TODAY());
    await correct(t, 0, "Kiri", -2);
    expect(await drawn(t)).toEqual({ ties: ["Kiri v Bea", "Six v Tomas"], stored: ["Kiri", "Six", "Tomas", "Bea"] });
  });

  /** The same correction as case 4, after Six has beaten Five: a draw with a tie played in it moves for nobody. */
  it("CONTROL case 5: one tie already recorded, then the correction: the draw stands", async () => {
    const t = await drawIsOut(format);
    await dayIs(t, 1, TODAY());
    expect((await wins(t, "winners-0-0", "Six")).ok, "Six's win is recorded").toBe(true);
    await correct(t, 0, "Kiri", -2);
    expect(await drawn(t)).toEqual(AS_DRAWN);
  });

  it("case 6: the medal closed, the knockout undated: publishing its tee sheet does not empty the draw", async () => {
    const t = await tournament(format, [medal({ playedOn: YESTERDAY(), ...closedYesterday() }), knockout()]);
    await cards(t, 0, MEDAL);
    expect((await drawn(t)).ties, "before the tee sheet").toEqual(DRAW);
    await sheetSaved(t, 1);
    await publishSheet(t, 1);
    expect((await drawn(t)).ties).toEqual(DRAW);
  });

  it("case 6b: the tee sheet published first and the medal closed after it: the draw is made and written down", async () => {
    const t = await tournament(format, [medal({ playedOn: YESTERDAY() }), knockout()]);
    await cards(t, 0, MEDAL);
    await sheetSaved(t, 1);
    await publishSheet(t, 1);
    await close(t, 0);
    expect(await drawn(t)).toEqual(AS_DRAWN);
  });

  it("case 7: the knockout began yesterday and is still being played, no draw written down: the same four", async () => {
    const t = await tournament(format, [medal({ playedOn: clubDayFrom(-2), ...closedYesterday() }), knockout({ playedOn: YESTERDAY() })]);
    await cards(t, 0, MEDAL);
    expect((await drawn(t)).ties).toEqual(DRAW);
  });

  /**
   * Over par, first day and second, the strokes dropped one a hole from the 1st:
   *   Kiri 4+3 = 7 · Tomas 2+6 = 8 · Bea 6+2 = 8 · Ffion 0+9 = 9 · Five 8+1 = 9 · Six 9+0 = 9.
   * Level on 8: Bea's last round is the better, 2 to 6. Level on 9 for the last place: Six's last round 0, Five's 1,
   * Ffion's 9. (Matching scorecards over more than one round start with the last round: Committee Procedures 5A(6).)
   * So Kiri, Bea, Tomas, Six: first v fourth Kiri v Six, second v third Bea v Tomas.
   * On the second medal alone it would be Six, Five, Bea, Kiri; on the first alone Ffion, Tomas, Kiri, Bea.
   */
  it("case 8: two medals, the knockout today: drawn on the two together, level totals parted on the last round", async () => {
    const t = await tournament(format, [medal({ playedOn: clubDayFrom(-2), ...closedYesterday() }), medal({ playedOn: YESTERDAY(), ...closedYesterday() }), knockout({ playedOn: TODAY() })]);
    await cards(t, 0, { Ffion: 0, Tomas: 2, Kiri: 4, Bea: 6, Five: 8, Six: 9 });
    await cards(t, 1, { Ffion: 9, Tomas: 6, Kiri: 3, Bea: 2, Five: 1, Six: 0 });
    expect((await drawn(t)).ties).toEqual(["Kiri v Six", "Bea v Tomas"]);
  });

  /**
   * Flight A: Tomas 1, Kiri 4, Ffion 5, so Tomas and Kiri. Flight B: Six 0, Bea 2, Five 3, so Six and Bea.
   * In order of score Six 0, Tomas 1, Bea 2, Kiri 4: Six v Kiri and Tomas v Bea. Five, fourth of the field, is out.
   */
  it("case 9: two from each flight, the knockout today", async () => {
    const t = await tournament(format, [medal({ playedOn: YESTERDAY(), ...closedYesterday() }), knockout({ playedOn: TODAY() })], { flights: true });
    await cards(t, 0, MEDAL);
    expect((await drawn(t)).ties).toEqual(["Six v Kiri", "Tomas v Bea"]);
  });

  it("CONTROL case 17: the medal closed by the press, the knockout three days off, no tee sheet: drawn and written down", async () => {
    await drawIsOut(format);
  });

  /**
   * The medal is re-opened, its cards are cleared and it is closed again with none in it. There is nobody to put in the draw's
   * place, so the draw the players were told is not taken from them. (The cards go as rows: once a tournament is launched the
   * Clear scores press is refused without a committee correction, which is not what this case is about.)
   */
  it("case 18: the only medal is re-opened, cleared and closed empty: the draw written down is still there", async () => {
    const t = await tournament(format, [medal({ playedOn: YESTERDAY() }), knockout()]);
    await cards(t, 0, MEDAL);
    await close(t, 0);
    expect(await drawn(t), "the draw is out").toEqual(AS_DRAWN);
    expect((await setRoundClosed(t.stages[0], false)).ok, "the round re-opens").toBe(true);
    await prisma.scorecard.deleteMany({ where: { eventId: t.eventId, stageId: t.stages[0] } });
    expect((await drawn(t)).stored, "clearing a round says nothing about the draw").toEqual(QUALIFIED);
    await close(t, 0);
    expect(await drawn(t)).toEqual(AS_DRAWN);
  });

  /**
   * A MEDAL RAINED OFF: closed with no card in it, so the Committee cancelled it. A round that does not count
   * seeds nobody. The qualifying is the medal that was played, so it is the draw of that one.
   */
  it("case 19: the second of two medals rained off and closed empty, the knockout today: drawn on the first", async () => {
    const t = await tournament(format, [medal({ playedOn: clubDayFrom(-2), ...closedYesterday() }), medal({ playedOn: YESTERDAY() }), knockout({ playedOn: TODAY() })]);
    await cards(t, 0, MEDAL);
    await close(t, 1);
    expect(await drawn(t)).toEqual(AS_DRAWN);
  });

  it("CONTROL case 19b: the same with the knockout three days off", async () => {
    const t = await tournament(format, [medal({ playedOn: clubDayFrom(-2), ...closedYesterday() }), medal({ playedOn: YESTERDAY() }), knockout({ playedOn: clubDayFrom(3) })]);
    await cards(t, 0, MEDAL);
    await close(t, 1);
    expect(await drawn(t)).toEqual(AS_DRAWN);
  });

  /** Never the order of entry: nobody has qualified, and a draw of the first four entered would be made of nothing. */
  it("CONTROL case 19c: the ONLY medal rained off: nobody has qualified, so nobody is drawn", async () => {
    const t = await tournament(format, [medal({ playedOn: YESTERDAY() }), knockout({ playedOn: TODAY() })]);
    await close(t, 0);
    const { ties, stored } = await drawn(t);
    expect(stored).toEqual([]);
    for (const tie of ties) expect(tie).toBe("TBD v TBD");
  });
});

describe("a knockout with nothing before it: four entered, drawn in that order", () => {
  /**
   * Begun before draws were written down (12 Dec 2026), so the results are there and the draw is not. Ffion beat Bea and Tomas
   * lost to Kiri. Bea and Tomas then play off for third, and their cards are a stored match of the knockout itself.
   */
  it.each([
    { name: "case 10: Bea four shots into the play-off for third", play: { number: 0, cardA: soFar(4) } },
    { name: "case 11: the play-off for third played out, won by Bea", play: { number: 0, holes: WON_BY_A, cardA: JSON.stringify(over(0)), cardB: JSON.stringify(over(18)) } },
  ])("$name: both ties keep their players and their winners", async ({ play }) => {
    const t = await tournament("stroke", [knockout()], { players: 4 });
    await prisma.bracketWinner.create({ data: { eventId: t.eventId, key: "winners-0-0", winnerId: t.id.Ffion } });
    await prisma.bracketWinner.create({ data: { eventId: t.eventId, key: "winners-0-1", winnerId: t.id.Kiri } });
    expect((await drawn(t)).ties, "before the play-off").toEqual(ENTRY_DRAW);
    await match(t, 0, "Bea", "Tomas", play);
    expect((await drawn(t)).ties).toEqual(ENTRY_DRAW);
    const final = (await loadEventStateUncached(t.eventId))!.brackets.winners.rounds[1].matches[0];
    expect([final.a.playerId, final.b.playerId]).toEqual([t.id.Ffion, t.id.Kiri]);
  });

  /** Off the card: 1st and 2nd to Kiri, 3rd to Tomas, 4th and 5th to Kiri. */
  it("case 12: Tomas and Kiri five holes into their tie, scored by strokes: they are still playing each other", async () => {
    const t = await tournament("stroke", [knockout()], { players: 4 });
    await match(t, 0, "Tomas", "Kiri", { holes: soFar("B", "B", "A", "B", "B"), cardA: soFar(5, 5, 3, 6, 5), cardB: soFar(4, 4, 4, 5, 4) });
    expect((await drawn(t)).ties).toEqual(ENTRY_DRAW);
  });

  // Cases 13 and 14 are drafts: nothing is written down before the launch, so the draw on the screen is the one worked out.
  it("case 13: a medal comes after the knockout and Bea has a card in it: the knockout's draw does not hear of it", async () => {
    const t = await tournament("stroke", [knockout(), medal()], { players: 4, status: "draft" });
    expect((await drawn(t)).ties, "before the medal").toEqual(ENTRY_DRAW);
    await cards(t, 1, { Bea: 0 });
    expect((await drawn(t)).ties).toEqual(ENTRY_DRAW);
  });

  it("case 14: a round robin comes after the knockout and Bea wins a match in it (a match tournament)", async () => {
    const t = await tournament("match", [knockout(), roundRobin()], { players: 4, status: "draft" });
    expect((await drawn(t)).ties, "before the round robin").toEqual(ENTRY_DRAW);
    await match(t, 1, "Bea", "Tomas", { holes: WON_BY_A });
    expect((await drawn(t)).ties).toEqual(ENTRY_DRAW);
  });
});

describe.each(FORMATS)("a round robin, then a knockout of four (a %s tournament)", (format) => {
  /**
   * Each match won by the first named, every hole:
   *   Six beat Ffion, Tomas · Five beat Ffion, Kiri · Bea beat Kiri, Tomas · Kiri beat Ffion.
   * Won 2: Bea, Five, Six, level on everything they played and none of them met, so the app's last tie-break, the lower handicap, parts them: Bea, Five, Six.
   * Won 1: Kiri. Won none: Tomas, Ffion. First v fourth Bea v Kiri, second v third Five v Six.
   */
  const PLAYED: [Who, Who][] = [["Six", "Ffion"], ["Six", "Tomas"], ["Five", "Ffion"], ["Five", "Kiri"], ["Bea", "Kiri"], ["Bea", "Tomas"], ["Kiri", "Ffion"]];
  const ROBIN_DRAW = ["Bea v Kiri", "Five v Six"];
  const robin = async (after: Round[]) => {
    const t = await tournament(format, [roundRobin(closedYesterday()), knockout(), ...after]);
    for (const [i, [a, b]] of PLAYED.entries()) await match(t, 0, a, b, { holes: WON_BY_A, number: i + 1 });
    expect((await drawn(t)).ties, "CONTROL: drawn on the round robin before it").toEqual(ROBIN_DRAW);
    return t;
  };

  it("case 15: a second round robin after the knockout, and Ffion beats Tomas in it: the draw is as it was", async () => {
    const t = await robin([roundRobin()]);
    await match(t, 2, "Ffion", "Tomas", { holes: WON_BY_A });
    expect((await drawn(t)).ties).toEqual(ROBIN_DRAW);
  });

  /** The same second round robin, asked of the two other answers read off a table: who is level for the last place, and the line. */
  it("QA: that second round robin makes nobody level for the last place, and does not move the line", async () => {
    const t = await robin([roundRobin()]);
    const before = (await loadEventStateUncached(t.eventId))!;
    expect(levelForTheLastPlace(before).flat(), "Kiri, fourth, has one win and the next has none").toEqual([]);
    await match(t, 2, "Ffion", "Tomas", { holes: WON_BY_A });
    const after = (await loadEventStateUncached(t.eventId))!;
    expect({ level: levelForTheLastPlace(after).flat(), line: after.qualifyingCutoff }).toEqual({ level: [], line: before.qualifyingCutoff });
  });

  it("QA: the first result after that second round robin is taken, and writes down the four who qualified", async () => {
    const t = await robin([roundRobin()]);
    await match(t, 2, "Ffion", "Tomas", { holes: WON_BY_A });
    const took = await wins(t, "winners-0-0", "Bea");
    expect({ took, ...(await drawn(t)) }).toEqual({ took: { ok: true }, ties: ROBIN_DRAW, stored: ["Bea", "Five", "Six", "Kiri"] });
  });

  /**
   * Two from each flight. A: Tomas beat both, Kiri beat Ffion. B: Six beat both, Bea beat Five. Two wins each, Tomas (the
   * lower handicap) and Six; one each, Kiri (the lower) and Bea. First v fourth Tomas v Bea, second v third Six v Kiri.
   */
  it("QA: two from each flight of a round robin, and a second round robin after the knockout: the draw is as it was", async () => {
    const t = await tournament(format, [roundRobin(closedYesterday()), knockout(), roundRobin()], { flights: true });
    const inFlights: [Who, Who][][] = [[["Tomas", "Ffion"], ["Kiri", "Ffion"], ["Tomas", "Kiri"]], [["Six", "Bea"], ["Six", "Five"], ["Bea", "Five"]]];
    for (const [flight, played] of inFlights.entries())
      for (const [i, [a, b]] of played.entries()) await match(t, 0, a, b, { holes: WON_BY_A, number: i + 1, groupId: t.groups[flight] });
    const FLIGHTS_DRAW = ["Tomas v Bea", "Six v Kiri"];
    expect((await drawn(t)).ties, "CONTROL: drawn on the round robin before it").toEqual(FLIGHTS_DRAW);
    await match(t, 2, "Ffion", "Tomas", { holes: WON_BY_A, groupId: t.groups[0] });
    await match(t, 2, "Five", "Six", { holes: WON_BY_A, groupId: t.groups[1] });
    expect((await drawn(t)).ties).toEqual(FLIGHTS_DRAW);
  });

  it("CONTROL case 16: a card in the knockout's own play-off for third: the draw is as it was", async () => {
    const t = await robin([]);
    await match(t, 1, "Bea", "Tomas", { number: 0, cardA: soFar(4) });
    expect((await drawn(t)).ties).toEqual(ROBIN_DRAW);
  });
});

/**
 * THE QA DIRECTOR'S EXTRA CASES (20 Dec 2026): what else happens on the morning of a knockout that a medal fed. The same
 * medal and the same draw as above, Six v Five and Tomas v Bea.
 */
describe.each(FORMATS)("QA's extra cases, the knockout's day (a %s tournament)", (format) => {
  /** The medal closed yesterday, the knockout `days` from today (none: undated), and no draw written down. */
  const notWrittenDown = async (days: number | null, o: { knockout?: Partial<Round>; event?: { qualifyOverall?: number; bracketMode?: string }; after?: Round[] } = {}) => {
    const rounds = [medal({ playedOn: YESTERDAY(), ...closedYesterday() }), knockout({ ...(days === null ? {} : { playedOn: clubDayFrom(days) }), ...o.knockout }), ...(o.after ?? [])];
    const t = await tournament(format, rounds, { event: o.event });
    await cards(t, 0, MEDAL);
    return t;
  };
  /** The draw out before its day, then the knockout `days` from today: 0 is its day, 3 the control. */
  const told = async (days = 0) => {
    const t = await drawIsOut(format);
    await dayIs(t, 1, clubDayFrom(days));
    return t;
  };
  const level = async (t: Made) => levelForTheLastPlace((await loadEventStateUncached(t.eventId))!).flat().sort();

  describe("a withdrawal", () => {
    it("CONTROL QA 1a: Bea withdraws on the day, the draw written down: nobody else has a new opponent", async () => {
      const t = await told();
      expect((await removeSignup(t.id.Bea)).ok).toBe(true);
      expect(await drawn(t)).toEqual(AS_DRAWN);
    });

    it("QA 1b: then Ffion's card is corrected and no place changes: still nobody has a new opponent", async () => {
      const t = await told();
      expect((await removeSignup(t.id.Bea)).ok).toBe(true);
      await correct(t, 0, "Ffion", 6);
      expect(await drawn(t)).toEqual(AS_DRAWN);
    });

    /** She qualified, so she was in the draw on the screen: her tie is Tomas's walkover, and Kiri, fifth, is not in it. */
    it("QA 1c: no draw written down when Bea withdraws: the four who qualified are written down, her among them", async () => {
      const t = await notWrittenDown(0);
      expect((await removeSignup(t.id.Bea)).ok).toBe(true);
      expect(await drawn(t)).toEqual(AS_DRAWN);
    });

    /** Kiri two under, so he is in and it is drawn again, from the players still here: Kiri -2, Six 0, Tomas 1, Five 3. */
    it.each([{ row: "QA 1d: on the day", days: 0 }, { row: "CONTROL QA 1d: three days before", days: 3 }])("$row, Bea has withdrawn and Kiri's correction changes who qualified", async ({ days }) => {
      const t = await told(days);
      expect((await removeSignup(t.id.Bea)).ok).toBe(true);
      await correct(t, 0, "Kiri", -2);
      expect(await drawn(t)).toEqual({ ties: ["Kiri v Five", "Six v Tomas"], stored: ["Kiri", "Six", "Tomas", "Five"] });
    });
  });

  /** A player disqualified for his medal card has no score in it (Rule 1.3c), so Six 0, Tomas 1, Five 3 and Kiri 4 are the four. */
  describe("a disqualification", () => {
    it("CONTROL QA 2a: Bea is disqualified on the day: the draw does not move by that alone", async () => {
      const t = await told();
      expect((await disqualifyPlayer(t.id.Bea, "zz signed for a wrong score")).ok).toBe(true);
      expect(await drawn(t)).toEqual(AS_DRAWN);
    });

    it.each([{ row: "QA 2b: on the day", days: 0 }, { row: "CONTROL QA 2b: three days before", days: 3 }])("$row, the Committee is told who comes in if the round is closed again", async ({ days }) => {
      const t = await told(days);
      expect(await disqualifyPlayer(t.id.Bea, "zz signed for a wrong score")).toMatchObject({
        ok: true, inDraw: { playerId: t.id.Bea, said: expect.stringContaining(`close it again: ${named("Kiri")} comes in and the draw is made again.`) },
      });
    });

    it.each([{ row: "QA 2c: on the day", days: 0 }, { row: "CONTROL QA 2c: three days before", days: 3 }])("$row, the medal is closed again: Kiri is in for her, and it is said", async ({ days }) => {
      const t = await told(days);
      expect((await disqualifyPlayer(t.id.Bea, "zz signed for a wrong score")).ok).toBe(true);
      await reopen(t, 0);
      const closed = await setRoundClosed(t.stages[0], true, true);
      expect({ closed, ...(await drawn(t)) }).toEqual({
        closed: { ok: true, said: `The draw has changed: ${named("Kiri")} is in for ${named("Bea")}. Look at the Bracket and tell the players.` },
        ties: ["Six v Kiri", "Tomas v Five"], stored: ["Six", "Tomas", "Five", "Kiri"],
      });
    });

    it("QA 2d: on the day, Bea disqualified and Ffion's card corrected, no place changed: the draw stands", async () => {
      const t = await told();
      expect((await disqualifyPlayer(t.id.Bea, "zz signed for a wrong score")).ok).toBe(true);
      await correct(t, 0, "Ffion", 6);
      expect(await drawn(t)).toEqual(AS_DRAWN);
    });
  });

  /** Kiri three over: Five's card hole for hole, so no matching of cards parts them, and who is fourth is the Committee's to settle. */
  describe("two level for the last place", () => {
    const LEVEL = [named("Five"), named("Kiri")];

    it.each([{ row: "QA 3a: on the day", days: 0 }, { row: "CONTROL QA 3a: three days before", days: 3 }])("$row, a correction leaves Kiri and Five level: no draw is written down, and the two are named", async ({ days }) => {
      const t = await told(days);
      await correct(t, 0, "Kiri", 3);
      expect({ level: await level(t), stored: (await drawn(t)).stored }).toEqual({ level: LEVEL, stored: [] });
    });

    it.each([{ row: "QA 3b: on the day", days: 0 }, { row: "CONTROL QA 3b: three days before", days: 3 }])("$row, Kiri's card is put back to four over: the first draw is back", async ({ days }) => {
      const t = await told(days);
      await correct(t, 0, "Kiri", 3);
      await correct(t, 0, "Kiri", 4);
      expect(await drawn(t)).toEqual(AS_DRAWN);
    });

    it.each([{ row: "QA 3c: on the day", days: 0 }, { row: "CONTROL QA 3c: three days before", days: 3 }])("$row, the medal is closed again with the two level: the organizer is told the draw waits", async ({ days }) => {
      const t = await told(days);
      await reopen(t, 0);
      await correct(t, 0, "Kiri", 3);
      const closed = await setRoundClosed(t.stages[0], true, true);
      expect({ closed, level: await level(t), stored: (await drawn(t)).stored }).toEqual({
        closed: { ok: true, said: "Players are level for the last qualifying place, so the draw waits until that is settled." }, level: LEVEL, stored: [],
      });
    });
  });

  it.each([{ row: "QA 4a: on the day", days: 0 }, { row: "CONTROL QA 4a: the knockout undated", days: null }])("$row, no draw written down: the first result is taken, and writes down the four in their order", async ({ days }) => {
    const t = await notWrittenDown(days);
    const took = await wins(t, "winners-0-0", "Six");
    expect({ took, ...(await drawn(t)) }).toEqual({ took: { ok: true }, ...AS_DRAWN });
  });

  /** Six and Tomas win, so the beaten two, Five and Bea, play for third. */
  it.each([{ row: "QA 5a: on the day", days: 0 }, { row: "CONTROL QA 5a: the knockout undated", days: null }])("$row, no draw written down: the play-off for third is the two who lost", async ({ days }) => {
    const t = await notWrittenDown(days, { knockout: { thirdPlace: true } });
    const took = [await wins(t, "winners-0-0", "Six"), await wins(t, "winners-0-1", "Tomas"), await createThirdPlaceMatch(t.stages[1])];
    expect({ took, forThird: await forThird(t, 1) }).toEqual({ took: [{ ok: true }, { ok: true }, { ok: true }], forThird: ["Bea", "Five"] });
  });

  it("CONTROL QA 5b: on the day, the draw written down: the play-off for third is the two who lost", async () => {
    const t = await notWrittenDown(0, { knockout: { thirdPlace: true } });
    await prisma.event.update({ where: { id: t.eventId }, data: { bracketDraw: serializeBracketDraw(QUALIFIED.map((w) => t.id[w])) } });
    const took = [await wins(t, "winners-0-0", "Six"), await wins(t, "winners-0-1", "Tomas"), await createThirdPlaceMatch(t.stages[1])];
    expect({ took, forThird: await forThird(t, 1) }).toEqual({ took: [{ ok: true }, { ok: true }, { ok: true }], forThird: ["Bea", "Five"] });
  });

  /** All six qualify, in their order: Six, Tomas, Bea, Five, Kiri, Ffion. Best against worst in each flight. */
  describe("a knockout in flights, divided by qualifying order", () => {
    const IN_FLIGHTS = { event: { bracketMode: "flights", qualifyOverall: 6 } };
    const FOUR_AND_TWO = [DRAW, ["Kiri v Ffion"]];
    const flights = async (t: Made) => {
      const state = (await loadEventStateUncached(t.eventId))!;
      return {
        ties: (state.brackets.draws ?? []).map((d) => d.view.rounds[0].matches.map((m) => [m.a.name, m.b.name].map((x) => x.replace(`${TAG} `, "")).join(" v "))),
        departed: state.flights?.departedIds,
        unplaced: state.flights?.unplaced.map((p) => p.name),
      };
    };

    it.each([
      { row: "QA 6a: on the day, a four and a two", days: 0, sizes: [4, 2], ties: FOUR_AND_TWO },
      { row: "QA 6b: on the day, three twos", days: 0, sizes: [2, 2, 2], ties: [["Six v Tomas"], ["Bea v Five"], ["Kiri v Ffion"]] },
      { row: "CONTROL QA 6a: three days before, a four and a two", days: 3, sizes: [4, 2], ties: FOUR_AND_TWO },
      { row: "CONTROL QA 6b: three days before, three twos", days: 3, sizes: [2, 2, 2], ties: [["Six v Tomas"], ["Bea v Five"], ["Kiri v Ffion"]] },
    ])("$row: the organizer divides the field, best first", async ({ days, sizes, ties }) => {
      const t = await notWrittenDown(days, IN_FLIGHTS);
      const took = await divideIntoFlights("qualifying", sizes);
      expect({ took, ...(await flights(t)) }).toEqual({ took: { ok: true }, ties, departed: [], unplaced: [] });
    });

    it("QA 6c: divided three days before, and the day arrives: the same flights, and nobody in them is said to have left", async () => {
      const t = await notWrittenDown(3, IN_FLIGHTS);
      expect(await divideIntoFlights("qualifying", [4, 2])).toEqual({ ok: true });
      await dayIs(t, 1, TODAY());
      expect(await flights(t)).toEqual({ ties: FOUR_AND_TWO, departed: [], unplaced: [] });
    });
  });

  /** Six and Tomas win in the first round, so Five and Bea, who lost, are the plate. */
  it.each([
    { row: "QA 7a: on the day, no draw written down", days: 0, written: false },
    { row: "CONTROL QA 7a: undated, no draw written down", days: null, written: false },
    { row: "CONTROL QA 7b: on the day, the draw written down", days: 0, written: true },
  ])("$row: a plate is the two who lost in the first round", async ({ days, written }) => {
    const t = await notWrittenDown(days, { event: { bracketMode: "plate" } });
    if (written) await prisma.event.update({ where: { id: t.eventId }, data: { bracketDraw: serializeBracketDraw(QUALIFIED.map((w) => t.id[w])) } });
    const took = [await wins(t, "winners-0-0", "Six"), await wins(t, "winners-0-1", "Tomas")];
    const plate = (await loadEventStateUncached(t.eventId))!.brackets.consolation.rounds[0]?.matches[0];
    expect({ took, plate: plate && [plate.a.playerId, plate.b.playerId] }).toEqual({ took: [{ ok: true }, { ok: true }], plate: [t.id.Five, t.id.Bea] });
  });

  /**
   * The medal, then a cut to the first five (Ffion, 5 over, is out), then a second medal, over par:
   *   Five 3+1 = 4 · Bea 2+3 = 5 · Tomas 1+6 = 7 · Kiri 4+4 = 8 · Six 0+9 = 9.
   * Four go through: Five v Kiri and Bea v Tomas. Six, first at the cut, is out; the cut is not who qualified.
   */
  it.each([{ row: "QA 8: on the day", days: 0 }, { row: "CONTROL QA 8: three days before", days: 3 }])("$row, a cut between two medals: drawn on both, from those who made it", async ({ days }) => {
    const cut = { cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: 5, cutTies: "ties", cutMadeAt: closedYesterday().closedAt };
    const t = await tournament(format, [medal({ playedOn: clubDayFrom(-2), ...closedYesterday() }), medal({ playedOn: YESTERDAY(), ...closedYesterday(), ...cut }), knockout({ playedOn: clubDayFrom(days) })]);
    await cards(t, 0, MEDAL);
    await cards(t, 1, { Six: 9, Tomas: 6, Bea: 3, Five: 1, Kiri: 4 });
    expect((await drawn(t)).ties).toEqual(["Five v Kiri", "Bea v Tomas"]);
  });

  /** What Home counts, what the board lights, what Reports prints as Advancing, and the Bracket's qualifying panel: four, at three over. */
  it.each([{ row: "QA 9: on the day", days: 0 }, { row: "CONTROL QA 9: three days before", days: 3 }])("$row, every screen that says who is through says the same four", async ({ days }) => {
    const t = await told(days);
    const state = (await loadEventStateUncached(t.eventId))!;
    const panel = (await bracketViewFor(state, { isStaff: true })).qualification;
    const four = (ids: ReadonlySet<string>) => WHO.filter((w) => ids.has(t.id[w]));
    expect({
      home: four(state.qualifierIds), lit: four(state.advancingIds), reports: state.advancingCount, line: state.qualifyingCutoff,
      panel: panel && { count: panel.advancingCount, line: "cutoffText" in panel ? panel.cutoffText : "", who: panel.qualifiers.map((q) => q.name) },
    }).toEqual({
      home: ["Tomas", "Bea", "Five", "Six"], lit: ["Tomas", "Bea", "Five", "Six"], reports: 4, line: { kind: "toPar", value: 3 },
      panel: { count: 4, line: "+3", who: QUALIFIED.map(named) },
    });
  });

  /**
   * One correction changes who qualified (Kiri two under) and one does not (Ffion six over), saved together, and then both
   * put back together. Whichever is stored last, the two cards give one answer each time.
   */
  it("QA 10: on the day, two phones save corrections at the same moment: the draw is the one the two cards give", async () => {
    const t = await told();
    await Promise.all([correct(t, 0, "Ffion", 6), correct(t, 0, "Kiri", -2)]);
    expect(await drawn(t), "both corrected").toEqual({ ties: ["Kiri v Bea", "Six v Tomas"], stored: ["Kiri", "Six", "Tomas", "Bea"] });
    await Promise.all([correct(t, 0, "Kiri", 4), correct(t, 0, "Ffion", 5)]);
    expect(await drawn(t), "both put back").toEqual(AS_DRAWN);
  });

  describe("what the organizer is told on closing the medal again", () => {
    it.each([{ row: "QA 11a: on the day", days: 0 }, { row: "CONTROL QA 11a: three days before", days: 3 }])("$row, who qualified has changed: to look at the Bracket and tell the players", async ({ days }) => {
      const t = await told(days);
      await reopen(t, 0);
      await correct(t, 0, "Kiri", -2);
      const closed = await setRoundClosed(t.stages[0], true, true);
      expect({ closed, ties: (await drawn(t)).ties }).toEqual({ closed: { ok: true, said: "The draw has changed. Look at the Bracket and tell the players." }, ties: ["Kiri v Bea", "Six v Tomas"] });
    });

    /** Case 18's close, with no card in the medal. The words are the ruling's (question 3, 20 Dec 2026). */
    it("QA 11b: nobody qualified, so the draw is kept: the close says so, and why", async () => {
      const t = await told();
      await reopen(t, 0);
      await prisma.scorecard.deleteMany({ where: { eventId: t.eventId, stageId: t.stages[0] } });
      const closed = await setRoundClosed(t.stages[0], true, true);
      expect(closed.ok, "the round closes").toBe(true);
      expect(closed.said).toBe("Fewer than two players hold a qualifying place on the scores as they stand, so the draw is kept as it was. It is checked again as scores go in.");
    });
  });

  /** First v second of the medal, Six v Tomas: this round has always read the medal before it, whatever day it is. */
  it("CONTROL QA 12: a final seeded first v second from the standings does not move on its own day", async () => {
    const final: Round = { type: "Single Match Stage", format: "Match Play", scoringBasis: "gross", playedOn: TODAY(), singleMatchRule: JSON.stringify({ kind: "seeds", a: 1, b: 2 }) };
    const t = await tournament(format, [medal({ playedOn: YESTERDAY(), ...closedYesterday() }), final]);
    await cards(t, 0, MEDAL);
    await correct(t, 0, "Ffion", 6);
    expect(await createSingleMatch(t.stages[1])).toEqual({ ok: true });
    const made = await prisma.match.findFirstOrThrow({ where: { eventId: t.eventId, stageId: t.stages[1] }, select: { playerAId: true, playerBId: true } });
    expect([made.playerAId, made.playerBId]).toEqual([t.id.Six, t.id.Tomas]);
  });

  /** A third round after the knockout, begun early: it fed nobody into the knockout. The knockout itself is three days off. */
  describe("a round after the knockout that a medal fed", () => {
    const answer = async (t: Made) => ({ ties: (await drawn(t)).ties, line: (await loadEventStateUncached(t.eventId))!.qualifyingCutoff });
    const RIGHT = { ties: DRAW, line: { kind: "toPar", value: 3 } };

    it("QA 13a: a second medal, and Ffion's card of three under is in: the draw and the line are as they were", async () => {
      const t = await notWrittenDown(3, { after: [medal()] });
      expect(await answer(t), "CONTROL: before the card").toEqual(RIGHT);
      await cards(t, 2, { Ffion: -3 });
      expect(await answer(t)).toEqual(RIGHT);
    });

    it("QA 13b: a round robin, and Ffion has beaten Kiri in it: the draw and the line are as they were", async () => {
      const t = await notWrittenDown(3, { after: [roundRobin()] });
      expect(await answer(t), "CONTROL: before the match").toEqual(RIGHT);
      await match(t, 2, "Ffion", "Kiri", { holes: WON_BY_A });
      expect(await answer(t)).toEqual(RIGHT);
    });
  });
});

/**
 * NOTHING BEFORE THE KNOCKOUT, AND A ROUND AFTER IT THAT HAS BEGUN: Ffion v Bea and Tomas v Kiri, as entered. Live, and begun
 * before draws were written down (12 Dec 2026).
 */
describe.each([
  { format: "stroke" as const, after: medal(), what: "a medal, Bea's card in", plays: (t: Made) => cards(t, 1, { Bea: 0 }) },
  { format: "match" as const, after: roundRobin(), what: "a round robin, Bea the winner of a match", plays: (t: Made) => match(t, 1, "Bea", "Tomas", { holes: WON_BY_A }) },
])("QA's extra cases, a straight knockout and then $what (a $format tournament)", ({ format, after, plays }) => {
  it("QA 4c: the first result is taken, and writes down the four in their order of entry", async () => {
    const t = await tournament(format, [knockout(), after], { players: 4 });
    await plays(t);
    const took = await wins(t, "winners-0-0", "Ffion");
    expect({ took, ...(await drawn(t)) }).toEqual({ took: { ok: true }, ties: ENTRY_DRAW, stored: ["Ffion", "Tomas", "Kiri", "Bea"] });
  });

  it("QA 5c: Ffion and Kiri have won: the play-off for third is Tomas and Bea", async () => {
    const t = await tournament(format, [knockout({ thirdPlace: true }), after], { players: 4 });
    await prisma.bracketWinner.create({ data: { eventId: t.eventId, key: "winners-0-0", winnerId: t.id.Ffion } });
    await prisma.bracketWinner.create({ data: { eventId: t.eventId, key: "winners-0-1", winnerId: t.id.Kiri } });
    await plays(t);
    const took = await createThirdPlaceMatch(t.stages[0]);
    expect({ took, forThird: await forThird(t, 0) }).toEqual({ took: { ok: true }, forThird: ["Tomas", "Bea"] });
  });
});
