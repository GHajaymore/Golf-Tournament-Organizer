import "dotenv/config";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE ROUNDS ROUND A KNOCKOUT, AND ITS DRAW (QA's rows of 20 Dec 2026), on real rows, pressed through the app's own doors.
 * Beside `the-knockout-draw-stays.audit.test.ts` and `a-corrected-card-and-the-knockout-draw.audit.test.ts`, and written by
 * somebody who did not build the fix. Ten things those two do not ask:
 *
 *   a  a round played AFTER the knockout does not make the draw provisional again: it sends nobody into it. CONTROLS: the
 *      medal before it opened again does, and so does a second medal before it that is still open;
 *   b  a cut that was set and never made takes nobody out of the second round: the draw is made from all six;
 *   c  a tie's result saved while a correction is being worked out is not left standing in somebody else's tie: refused once the round
 *      is owed a check, taken (and the draw kept for it) before that;
 *   d  how many qualify is changed once the draw is out (the Golf Product Lead's ruling, 20 Dec 2026): until a tie has a result
 *      the knockout is drawn again, after a round scored by hand too. Where the scores of a round the app scores have all been
 *      cleared, nobody holds a place and the draw is kept;
 *   h  after a round scored by hand the players go by handicap, lowest first, level handicaps in their order of entry, and
 *      somebody with no handicap last (the same Lead's second ruling, 20 Dec 2026): eight whose handicaps do NOT rise as entered;
 *   h5 a round robin that WAS played, players level on points parted on the lower handicap index against their order of entry,
 *      where the club's own tie-breakers say so; on the tie-breakers nobody has changed the index only orders them, and the draw waits;
 *   n1 a medal scored net, or gross and net, sends in its four lowest NET scores, whichever round the board stands on;
 *   n2 two corrections saved together: the draw is made on both, and one does not write over the other's with old scores;
 *   n3 after a round scored by hand, so many from EACH FLIGHT go through, drawn by handicap across the flights;
 *   n4 who is level for a flight's last place, and the Bracket's qualification panel by flight, are read on the round robin before
 *      the knockout, whatever is won in another after it.
 *
 * THE FIGURES ARE WORKED BY HAND from the Rules and not from the app. Strokes: a round is the strokes taken on its eighteen
 * holes, and two rounds are added (Rule 3.3b). Stableford, off scratch: two points for a hole in par, one for one over, three
 * for one under (Rule 21.1b). Net: the strokes taken less the whole handicap (an allowance of 100 per cent, and no tees on the
 * course, so the handicap is the index). First plays fourth and second plays third.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/the-knockout-draw-and-the-rounds-around-it.audit.test.ts
 */

/**
 * For c and n2: the other phone's press, run once and to its end, as the correction asks for the tournament's row to look at the
 * draw: its card is stored and nothing is locked yet. Whatever it read of the draw before that moment is out of date.
 * `at` "mark": one write sooner, as the correction marks the round owed a check (`Stage.drawOwedAt`), its card stored all the same.
 */
const meanwhile = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0, at: "look" as "look" | "mark" }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const { landsFreely, takesTheEventLock } = await import("./lands-in-between");
  const marksTheRound = (model: string | undefined, operation: string, args: unknown) =>
    model === "Stage" && operation === "updateMany" && (args as { data?: { drawOwedAt?: unknown } } | undefined)?.data?.drawOwedAt instanceof Date;
  return {
    prisma: new Client().$extends({
      query: {
        async $allOperations({ model, operation, args, query }) {
          const run = meanwhile.run;
          if (run && (meanwhile.at === "mark" ? marksTheRound(model, operation, args) : takesTheEventLock(operation, args))) {
            meanwhile.run = null;
            await landsFreely(run);
            meanwhile.ran += 1;
          }
          return query(args);
        },
      },
    }),
  };
});
let session: Record<string, unknown> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));
vi.mock("@/lib/services/push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/push")>()),
  sendPushTo: async () => {},
}));

import { disqualifyPlayer } from "@/app/actions/disqualify";
import { setTeeSheetPublished } from "@/app/actions/tee-sheet";
import {
  openCorrection,
  saveScorecard,
  setBracketWinner,
  setQualifyMode,
  setQualifyPerGroup,
  setRoundClosed,
  setRoundHandicapOverride,
} from "@/app/actions/tournament";
import { parseBracketDraw } from "@/lib/domain/bracket";
import { clubToday } from "@/lib/domain/club-clock";
import { bracketViewFor, levelForTheLastPlace } from "../services/bracket-view";
import { SCORE_DAY_ACTION } from "../services/score-day";
import { loadEventStateUncached } from "../services/tournament";

/** The test's own connection: what it writes and reads is never staged. */
const rows = new PrismaClient();
const TAG = "zz-draw-around";
const ZONE = "Europe/London";
const WHO = ["Ffion", "Tomas", "Kiri", "Bea", "Five", "Six"] as const;
type Who = (typeof WHO)[number];
/** For d: the eight in their order of entry. */
const EIGHT = ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"] as const;
const FORMATS = ["stroke", "match"] as const;
type Format = (typeof FORMATS)[number];

const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
const STROKE_INDEX = [7, 3, 15, 11, 1, 9, 17, 5, 13, 8, 4, 16, 12, 2, 10, 18, 6, 14];
/** A whole card `n` over the par of 72 (or under, for a minus), the difference one stroke a hole from the 1st, and round again past 18. */
const over = (n: number) =>
  PARS.map((par, hole) => par + Math.sign(n) * (Math.floor(Math.abs(n) / 18) + (hole < Math.abs(n) % 18 ? 1 : 0)));
const WON_BY_A = JSON.stringify(Array(18).fill("A"));

/** THE FIRST MEDAL, strokes over par. Four qualify on it: Six, Tomas, Bea, Five, so SIX v FIVE and TOMAS v BEA. */
const FIRST: Record<Who, number> = { Six: 0, Tomas: 1, Bea: 2, Five: 3, Kiri: 4, Ffion: 5 };
const ON_THE_FIRST = { ties: ["Six v Five", "Tomas v Bea"], stored: ["Six", "Tomas", "Bea", "Five"] };
/** THE SECOND ROUND, which all six play although a cut to five was set for it. Ffion was sixth: a cut would leave her out. */
const SECOND: Record<Who, number> = { Six: 9, Tomas: 6, Bea: 3, Five: 1, Kiri: 4, Ffion: -2 };

/** Said to the organizer, written out here and not imported: the words are what is being tested. */
const HELD = "Who qualified has changed, but the draw is kept because a tie has a result.";
const CHANGED = "The draw has changed. Look at the Bracket and tell the players.";
const HAND = "The draw has changed. Round 1 was scored by hand, so it takes the players by handicap, lowest first. Check on the Bracket that the right ones are in it, then tell the players.";

const clubDayFrom = (days: number) => {
  const [y, m, d] = clubToday(ZONE).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days, 12)).toISOString().slice(0, 10);
};
const closedYesterday = () => ({ closedAt: new Date(Date.now() - 24 * 60 * 60 * 1000) });

interface Round {
  type: string;
  format: string;
  scoringBasis: string;
  handicapAllowance?: number;
  playedOn?: string;
  closedAt?: Date;
  cutEnabled?: boolean;
  cutScope?: string;
  cutMode?: string;
  cutCount?: number;
  cutTies?: string;
}
const medal = (more: Partial<Round> = {}): Round => ({ type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross", ...more });
/** The knockout `days` from today, or with no day of its own. */
const knockout = (days?: number): Round => ({
  type: "Bracket Stage", format: "Match Play", scoringBasis: "gross", ...(days === undefined ? {} : { playedOn: clubDayFrom(days) }),
});
const roundRobin = (more: Partial<Round> = {}): Round => ({ type: "Round Robin", format: "Match Play", scoringBasis: "net", ...more });

let organizationId = "";
let n = 0;

interface Made {
  eventId: string;
  stages: string[];
  /** Everybody in it, by the short name. */
  id: Record<string, string>;
  /** Its flights in order: one, unless `flights` names more. */
  groups: string[];
}

/**
 * One tournament for four qualifiers: its rounds, and its players in their order of entry, whose handicaps rise in that order
 * unless `figures` gives each of them one (a plus below nought, null for none). With `flights`, who is in each, entered flight by
 * flight, and `fromEach` of them go through from every one.
 */
interface Asked {
  scratch?: boolean;
  field?: readonly string[];
  figures?: Record<string, number | null>;
  flights?: readonly (readonly string[])[];
  fromEach?: number;
}
async function tournament(format: Format, rounds: Round[], o: Asked = {}): Promise<Made> {
  const { id: eventId } = await rows.event.create({
    data: {
      organizationId, name: `${TAG} ${++n}`, status: "live", shape: "series", dates: "", course: "", city: "", address: "", regDeadline: "",
      format, qualifyMode: o.flights ? "perFlight" : "overall", qualifyOverall: 4, qualifyPerGroup: o.fromEach ?? 2, bracketMode: "single", shareToken: `${TAG}-${process.pid}-${n}`,
      customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(STROKE_INDEX),
    },
    select: { id: true },
  });
  const groups: string[] = [];
  for (const position of (o.flights ?? [WHO]).keys()) groups.push((await rows.group.create({ data: { eventId, name: "ABC"[position], position } })).id);
  const stages: string[] = [];
  for (const [position, round] of rounds.entries()) stages.push((await rows.stage.create({ data: { eventId, position, holes: 18, ...round } })).id);
  const id: Record<string, string> = {};
  for (const [i, w] of (o.flights?.flat() ?? o.field ?? WHO).entries()) {
    const groupId = groups[o.flights ? o.flights.findIndex((flight) => flight.includes(w)) : 0];
    const email = `${TAG}.${n}.${w}@example.invalid`.toLowerCase();
    const figure: number | null = o.figures ? o.figures[w] : o.scratch ? 0 : 6 + i * 3.4;
    const index = { handicap: figure ?? 0, handicapSource: figure === null ? "none" : "manual" };
    const row = { eventId, groupId, name: `${TAG} ${w}`, email, ...index, seed: i + 1, status: "confirmed" };
    id[w] = (await rows.player.create({ data: row })).id;
  }
  session = { eventId, email: `${TAG}.staff@example.invalid`, viewRole: "admin", name: "zz staff", role: "admin", userId: "zz", accountId: "" };
  return { eventId, stages, id, groups };
}

const cards = async (t: Made, round: number, scores: Partial<Record<Who, number>>) => {
  for (const [w, strokes] of Object.entries(scores) as [Who, number][])
    await rows.scorecard.create({ data: { eventId: t.eventId, stageId: t.stages[round], playerId: t.id[w], strokes: JSON.stringify(over(strokes)) } });
};

/** One match of a round robin, the first named winning every hole. */
const beat = (t: Made, round: number, flight: number, winner: string, loser: string, number = 1) =>
  rows.match.create({
    data: { eventId: t.eventId, stageId: t.stages[round], groupId: t.groups[flight], round: number, playerAId: t.id[winner], playerBId: t.id[loser], holes: WON_BY_A },
  });

/** THE PRESSES. Each must be taken: a refused press would prove nothing. */
const close = async (t: Made, round: number) => expect((await setRoundClosed(t.stages[round], true, true)).ok, "the round closes").toBe(true);
const reopen = async (t: Made, round: number) => expect((await setRoundClosed(t.stages[round], false)).ok, "the round re-opens").toBe(true);

const short = (name: string) => name.replace(`${TAG} `, "");
/** What anybody sees of the first round of the draw, and what is written down, in the order of the draw. */
async function drawn(t: Made) {
  const state = (await loadEventStateUncached(t.eventId))!;
  const { bracketDraw } = await rows.event.findUniqueOrThrow({ where: { id: t.eventId }, select: { bracketDraw: true } });
  const ids = parseBracketDraw(bracketDraw) ?? [];
  return {
    ties: (state.brackets.winners.rounds[0]?.matches ?? []).map((m) => `${short(m.a.name)} v ${short(m.b.name)}`),
    stored: ids.map((playerId) => Object.keys(t.id).find((w) => t.id[w] === playerId) ?? playerId),
  };
}
/** Whether the Bracket calls the draw provisional, to the organizer and to anybody else, and whether qualifying is over. */
async function asked(t: Made) {
  const state = (await loadEventStateUncached(t.eventId))!;
  const [organizer, anybody] = [await bracketViewFor(state, { isStaff: true }), await bracketViewFor(state, { isStaff: false })];
  return { organizer: organizer.provisional, anybody: anybody.provisional, settled: state.qualifyingSettled };
}
const PROVISIONAL = { organizer: true, anybody: true, settled: false };
const FINAL = { organizer: false, anybody: false, settled: true };

beforeAll(async () => {
  await rows.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  organizationId = (await rows.organization.create({ data: { name: `${TAG} org`, kind: "club", timeZone: ZONE } })).id;
});
afterEach(() => {
  meanwhile.run = null;
  meanwhile.ran = 0;
  meanwhile.at = "look";
});
afterAll(async () => {
  await rows.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await rows.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await rows.$disconnect();
});

describe.each(FORMATS)("a round after the knockout (a %s tournament)", (format) => {
  it("a: the medal closed, the knockout three days off, and a second medal after it under way: the draw is not provisional", async () => {
    const t = await tournament(format, [medal({ playedOn: clubDayFrom(-1) }), knockout(3), medal({ playedOn: clubDayFrom(5) })]);
    await cards(t, 0, FIRST);
    await close(t, 0);
    await cards(t, 2, { Bea: 1 });
    expect({ ...(await asked(t)), ...(await drawn(t)) }).toEqual({ ...FINAL, ...ON_THE_FIRST });
  });

  it("CONTROL a: the medal that made the draw opened again: provisional, whatever is played after the knockout", async () => {
    const t = await tournament(format, [medal({ playedOn: clubDayFrom(-1) }), knockout(3), medal({ playedOn: clubDayFrom(5) })]);
    await cards(t, 0, FIRST);
    await close(t, 0);
    await cards(t, 2, { Bea: 1 });
    await reopen(t, 0);
    expect(await asked(t)).toEqual(PROVISIONAL);
  });

  it("CONTROL a: two medals before the knockout, the second open with one card in: provisional", async () => {
    const t = await tournament(format, [medal({ playedOn: clubDayFrom(-2), ...closedYesterday() }), medal({ playedOn: clubDayFrom(-1) }), knockout(3)]);
    await cards(t, 0, FIRST);
    await cards(t, 1, { Bea: 1 });
    expect(await asked(t)).toEqual(PROVISIONAL);
  });
});

/**
 * b. A CUT SET FOR THE SECOND ROUND AND NEVER MADE. Nobody was told he was out and all six played, so all six count.
 *
 * Both medals, strokes over par, each round a whole card on a par of 72:
 *   Ffion 5-2 = 3 · Five 3+1 = 4 · Bea 2+3 = 5 · Tomas 1+6 = 7 · Kiri 4+4 = 8 · Six 0+9 = 9.
 *   Four go through: FFION v TOMAS, FIVE v BEA, the last of them in on seven over.
 *   With Ffion left out as a cut to five would: Five 4, Bea 5, Tomas 7, Kiri 8, so Five v Kiri and Bea v Tomas.
 * A medal and then a Stableford: strokes and points do not add, so the Stableford alone, off scratch, 36 less the strokes over:
 *   Ffion 38 · Five 35 · Bea 33 · Kiri 32 · Tomas 30 · Six 27.
 *   Four go through: FFION v KIRI, FIVE v BEA, the last of them in on 32 points.
 *   With Ffion left out: Five 35, Bea 33, Kiri 32, Tomas 30, so Five v Tomas and Bea v Kiri.
 */
const CUT_NEVER_MADE = { cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: 5, cutTies: "ties" };
const BOTH_MEDALS = { ties: ["Ffion v Tomas", "Five v Bea"], stored: ["Ffion", "Five", "Bea", "Tomas"], line: { kind: "toPar", value: 7 } };
const THE_STABLEFORD = { ties: ["Ffion v Kiri", "Five v Bea"], stored: ["Ffion", "Five", "Bea", "Kiri"], line: { kind: "stableford", value: 32 } };

describe("CONTROL b: the figures, added up hole by hole", () => {
  const strokes = (card: number[]) => card.reduce((a, b) => a + b, 0);
  const inOrder = (of: (w: Who) => number) => [...WHO].sort((a, b) => of(a) - of(b)).map((w) => [w, of(w)]);

  it("36 holes of strokes on a par of 144: Ffion 147, Five 148, Bea 149, Tomas 151, Kiri 152, Six 153", () => {
    expect(inOrder((w) => strokes(over(FIRST[w])) + strokes(over(SECOND[w])))).toEqual([["Ffion", 147], ["Five", 148], ["Bea", 149], ["Tomas", 151], ["Kiri", 152], ["Six", 153]]);
  });

  it("18 holes of points off scratch: Ffion 38, Five 35, Bea 33, Kiri 32, Tomas 30, Six 27", () => {
    const points = (w: Who) => over(SECOND[w]).map((took, hole): number => (took < PARS[hole] ? 3 : took === PARS[hole] ? 2 : 1));
    expect(inOrder((w) => -strokes(points(w))).map(([w, of]) => [w, -Number(of)])).toEqual([["Ffion", 38], ["Five", 35], ["Bea", 33], ["Kiri", 32], ["Tomas", 30], ["Six", 27]]);
  });
});

describe.each(FORMATS)("a cut that was set and never made (a %s tournament)", (format) => {
  describe.each([{ row: "on the knockout's day", days: 0 }, { row: "three days before", days: 3 }])("$row", ({ days }) => {
    it.each([
      { second: "a second medal", more: {}, scratch: false, want: BOTH_MEDALS },
      { second: "a Stableford", more: { format: "Stableford" }, scratch: true, want: THE_STABLEFORD },
    ])("b: $second all six played: the draw is made from all six, and written down on the close", async ({ more, scratch, want }) => {
      const t = await tournament(
        format,
        [medal({ playedOn: clubDayFrom(-2), ...closedYesterday() }), medal({ playedOn: clubDayFrom(-1), ...CUT_NEVER_MADE, ...more }), knockout(days)],
        { scratch },
      );
      await cards(t, 0, FIRST);
      await cards(t, 1, SECOND);
      await close(t, 1);
      const { cutMadeAt } = await rows.stage.findUniqueOrThrow({ where: { id: t.stages[1] }, select: { cutMadeAt: true } });
      expect(cutMadeAt, "the cut was never made").toBe(null);
      expect({ ...(await drawn(t)), line: (await loadEventStateUncached(t.eventId))!.qualifyingCutoff }).toEqual(want);
    });
  });
});

/**
 * c. TOMAS IS CORRECTED TO ONE UNDER, which puts him first and makes it Tomas v Five and Six v Bea. Between the card being stored
 * and the draw being looked at, the organizer's other screen records that Six beat Five. A result left in a tie Five is not in, or
 * Six is not, is a false result. Which of two things happens turns on whether the round is marked as owed a check by then:
 *
 *   after the mark   no result is recorded on a draw that was not checked against the scores (Golf Product Lead, 23 Dec 2026). The
 *                    result's own press asks the draw first, the draw is Tomas v Five, and the press is refused in words. This row
 *                    used to have the result taken here and the old draw kept for it: that was the fault, row 45.
 *   before the mark  nobody can know yet that the draw is to be asked, so the result is taken. From then on a tie has a result, and
 *                    the draw is kept.
 */
describe("a tie's result saved while a correction is being worked out", () => {
  /** Tomas's correction, Six's win over Five landing in it at `at`: everything that came of the two. */
  async function sixBeatsFiveMeanwhile(at: "look" | "mark") {
    const t = await tournament("stroke", [medal({ playedOn: clubDayFrom(-1) }), knockout(3)]);
    await cards(t, 0, FIRST);
    await close(t, 0);
    expect(await drawn(t), "the draw is out before the correction").toEqual(ON_THE_FIRST);
    const lines = () => rows.auditLog.findMany({ where: { eventId: t.eventId }, orderBy: { createdAt: "asc" }, select: { id: true, action: true, detail: true } });
    const before = new Set((await lines()).map((l) => l.id));

    let result: unknown = null;
    meanwhile.at = at;
    meanwhile.run = async () => {
      result = await setBracketWinner("winners-0-0", t.id.Six, [t.id.Six, t.id.Five], "");
    };
    const answer = await saveScorecard(t.stages[0], t.id.Tomas, over(-1));
    expect(meanwhile.ran, "the result never landed between the two: this row did not run").toBe(1);
    expect(answer.ok, "the corrected card is taken").toBe(true);

    // The card's own line, the tie's own line and the app's note that a score went on are other records (by name).
    const others = ["card.correct", "knockout.result", SCORE_DAY_ACTION];
    const tie = await rows.bracketWinner.findMany({ where: { eventId: t.eventId }, select: { key: true, winnerId: true } });
    const came = {
      ...(await drawn(t)),
      results: tie.map((r) => `${r.key} ${WHO.find((w) => t.id[w] === r.winnerId)}`),
      said: answer.ok ? (answer.said ?? "") : "",
      recorded: (await lines()).filter((l) => !before.has(l.id) && !others.includes(l.action)).map((l) => l.detail),
    };
    return { result, came };
  }

  it("c: Six beats Five once the round is owed a check: refused, no result is left in anybody's tie, and the draw is made on Tomas's corrected card, once on the record", async () => {
    const { result, came } = await sixBeatsFiveMeanwhile("look");
    expect(result, "Six's win over Five is refused: that place holds Tomas v Five on the scores").toMatchObject({ ok: false, error: expect.stringMatching(/^The draw has changed: /) });
    // The result's press asked the draw and put the change on the record. The correction then finds it standing, which is no news.
    expect(came).toEqual({ ties: ["Tomas v Five", "Six v Bea"], stored: ["Tomas", "Six", "Bea", "Five"], results: [], said: "", recorded: [CHANGED] });
  });

  it("c2: Six beats Five between the card being stored and the round being marked: the draw is kept, his result is in his own tie, and the organizer is told why", async () => {
    const { result, came } = await sixBeatsFiveMeanwhile("mark");
    expect(result, "Six's win over Five is taken").toEqual({ ok: true });
    expect(came).toEqual({ ...ON_THE_FIRST, results: ["winners-0-0 Six"], said: HELD, recorded: [HELD] });
  });
});

/**
 * d. HOW MANY QUALIFY IS CHANGED, ONCE THE DRAW IS OUT AND BEFORE A TIE HAS A RESULT (the ruling's rows 1 to 4, 7 and 8; 5 and 6
 * are for the refusal, a later change). The tournament is launched, so the organizer opens a committee correction first.
 *
 * Best plays worst, next best plays next worst, so in a draw of N the two in every tie add up to N + 1. The ties are compared
 * without regard to where each stands on the sheet. The eight's handicaps rise in their order of entry, so these rows do not
 * tell which of the two a draw nobody has a score for is made in: the rows h do.
 */
async function correctionOpened(t: Made) {
  expect(await openCorrection("rounds", "The committee put a wrong number through"), "the correction opens").toEqual({ ok: true });
  return t;
}
/** The Top N box: the press is taken and the number is kept. */
async function takeTop(t: Made, howMany: number) {
  expect((await setQualifyMode("overall", howMany)).ok, "the number is taken").toBe(true);
  const { qualifyOverall } = await rows.event.findUniqueOrThrow({ where: { id: t.eventId }, select: { qualifyOverall: true } });
  expect(qualifyOverall, "the number is saved").toBe(howMany);
}
/** The first round as anybody sees it: the ties with two players in them, those with nobody to play, and what is written down. */
async function firstRound(t: Made) {
  const state = (await loadEventStateUncached(t.eventId))!;
  const matches = state.brackets.winners.rounds[0]?.matches ?? [];
  return {
    ties: matches.filter((m) => m.a.playerId && m.b.playerId).map((m) => `${short(m.a.name)} v ${short(m.b.name)}`).sort(),
    byes: matches.filter((m) => !m.a.playerId !== !m.b.playerId).map((m) => short(m.a.playerId ? m.a.name : m.b.name)).sort(),
    stored: (await drawn(t)).stored,
  };
}

describe.each(FORMATS)("how many qualify is changed once the draw is out (a %s tournament)", (format) => {
  const TOP_FOUR = { ties: ["p1 v p4", "p2 v p3"], byes: [], stored: ["p1", "p2", "p3", "p4"] };
  const TOP_TWO = { ties: ["p1 v p2"], byes: [], stored: ["p1", "p2"] };
  const TOP_EIGHT = { ties: ["p1 v p8", "p2 v p7", "p3 v p6", "p4 v p5"], byes: [], stored: [...EIGHT] };

  /** Eight entered and Top 4 published, the round before it scored by hand: the app has no score for anybody, and never will. */
  const scoredByHand = async () => {
    const t = await tournament(format, [medal({ format: "Other (scored by hand)", playedOn: clubDayFrom(-1) }), knockout(3)], { field: EIGHT });
    await close(t, 0);
    expect(await firstRound(t), "Top 4 is published").toEqual(TOP_FOUR);
    return t;
  };

  it("d1: scored by hand, Top 4 to Top 2: the two, drawn again", async () => {
    const t = await correctionOpened(await scoredByHand());
    await takeTop(t, 2);
    expect(await firstRound(t)).toEqual(TOP_TWO);
  });

  it("d2: scored by hand, to Top 2 and back to Top 4: the two, then the first draw again", async () => {
    const t = await correctionOpened(await scoredByHand());
    await takeTop(t, 2);
    const two = await firstRound(t);
    await takeTop(t, 4);
    expect({ two, four: await firstRound(t) }).toEqual({ two: TOP_TWO, four: TOP_FOUR });
  });

  it("d3: scored by hand, Top 4 to Top 8: all eight, drawn again", async () => {
    const t = await correctionOpened(await scoredByHand());
    await takeTop(t, 8);
    expect(await firstRound(t)).toEqual(TOP_EIGHT);
  });

  it("d4: scored by hand, the round opened and closed again with nothing changed: the draw stands", async () => {
    const t = await scoredByHand();
    await reopen(t, 0);
    await close(t, 0);
    expect(await firstRound(t)).toEqual(TOP_FOUR);
  });

  /** The medal: Six 0, Tomas 1, Bea 2, Five 3, Kiri 4, Ffion 5. Six in a draw of eight: the first two have nobody to play. */
  it.each([
    { howMany: 2, want: { ties: ["Six v Tomas"], byes: [], stored: ["Six", "Tomas"] } },
    { howMany: 6, want: { ties: ["Bea v Ffion", "Five v Kiri"], byes: ["Six", "Tomas"], stored: ["Six", "Tomas", "Bea", "Five", "Kiri", "Ffion"] } },
  ])("d7: scored in the app, Top 4 to Top $howMany: drawn again on the medal", async ({ howMany, want }) => {
    const t = await tournament(format, [medal({ playedOn: clubDayFrom(-1) }), knockout(3)]);
    await cards(t, 0, FIRST);
    await close(t, 0);
    expect(await drawn(t), "Top 4 is published").toEqual(ON_THE_FIRST);
    await correctionOpened(t);
    await takeTop(t, howMany);
    expect(await firstRound(t)).toEqual(want);
  });

  /** The cards go as rows: the Clear scores press has a correction and a question of its own, which this row is not about. */
  it("d8: scored in the app and the scores since cleared, then Top 4 to Top 2: nobody holds a place, so the draw is kept", async () => {
    const t = await tournament(format, [medal({ playedOn: clubDayFrom(-1) }), knockout(3)]);
    await cards(t, 0, FIRST);
    await close(t, 0);
    expect(await drawn(t), "Top 4 is published").toEqual(ON_THE_FIRST);
    await rows.scorecard.deleteMany({ where: { eventId: t.eventId, stageId: t.stages[0] } });
    await correctionOpened(t);
    await takeTop(t, 2);
    expect(await drawn(t)).toEqual(ON_THE_FIRST);
  });
});

/**
 * h. THE ORDER OF A DRAW WHOSE QUALIFYING ROUND WAS SCORED BY HAND (the Golf Product Lead's hard case, rows 1 to 4; 5 and 6 are for
 * a later change). Entered in this order: Ann 18.4, Bea 0.8, Cal 18.1, Dot none, Eve 12.6, Fay a plus 1.3, Gus 12.6, Hal 9.9.
 *
 * BY HANDICAP, worked by hand: Fay, Bea, Hal, Eve, Gus, Cal, Ann, Dot. A plus is below scratch; Eve was entered before Gus; 18.1
 * comes before 18.4, and they are not both 18; nobody's handicap is taken for nought. Taken by entry the same presses would
 * give Ann v Dot and Bea v Cal; then Ann v Bea; then Ann v Hal, Dot v Eve, Bea v Gus and Cal v Fay.
 */
describe.each(FORMATS)("the order of a draw after a round scored by hand (a %s tournament)", (format) => {
  const FIGURES: Record<string, number | null> = { Ann: 18.4, Bea: 0.8, Cal: 18.1, Dot: null, Eve: 12.6, Fay: -1.3, Gus: 12.6, Hal: 9.9 };
  const FOUR = { ties: ["Bea v Hal", "Fay v Eve"], byes: [], stored: ["Fay", "Bea", "Hal", "Eve"] };
  const byHand = () =>
    tournament(format, [medal({ format: "Other (scored by hand)", playedOn: clubDayFrom(-1) }), knockout(3)], { field: Object.keys(FIGURES), figures: FIGURES });
  const published = async () => {
    const t = await byHand();
    await close(t, 0);
    expect(await firstRound(t), "Top 4 is published").toEqual(FOUR);
    return t;
  };

  it("h1: Top 4 overall: the four lowest, drawn in that order", async () => {
    const t = await byHand();
    await close(t, 0);
    expect(await firstRound(t)).toEqual(FOUR);
  });

  it("h2: then Top 2: the two lowest", async () => {
    const t = await correctionOpened(await published());
    await takeTop(t, 2);
    expect(await firstRound(t)).toEqual({ ties: ["Fay v Bea"], byes: [], stored: ["Fay", "Bea"] });
  });

  it("h3: then Top 8: all eight, Eve before Gus, Cal before Ann, and Dot last", async () => {
    const t = await correctionOpened(await published());
    await takeTop(t, 8);
    expect(await firstRound(t)).toEqual({
      ties: ["Bea v Ann", "Eve v Gus", "Fay v Dot", "Hal v Cal"], byes: [], stored: ["Fay", "Bea", "Hal", "Eve", "Gus", "Cal", "Ann", "Dot"],
    });
  });

  it("h4: the committee gives Dot ten strokes over the eighteen holes before the close: fourth, after Hal on 9.9 and before Eve", async () => {
    const t = await byHand();
    expect(await setRoundHandicapOverride(t.stages[0], t.id.Dot, 10), "the strokes are given").toEqual({ ok: true });
    await close(t, 0);
    expect(await firstRound(t)).toEqual({ ties: ["Bea v Hal", "Fay v Dot"], byes: [], stored: ["Fay", "Bea", "Hal", "Dot"] });
  });

  /** The first ruling: a player disqualified after a round scored by hand is out of it once the round is closed again (Rule 1.3c). */
  it("h, disqualified: Hal is disqualified and the round closed again: Gus, the fifth lowest, is in for him, and it is said", async () => {
    const t = await published();
    expect((await disqualifyPlayer(t.id.Hal, "zz signed for a wrong score")).ok, "the disqualification is taken").toBe(true);
    await reopen(t, 0);
    const closed = await setRoundClosed(t.stages[0], true, true);
    expect({ closed, ...(await firstRound(t)) }).toEqual({
      closed: { ok: true, said: `The draw has changed: ${TAG} Gus is in for ${TAG} Hal. Look at the Bracket and tell the players.` },
      ties: ["Bea v Eve", "Fay v Gus"], byes: [], stored: ["Fay", "Bea", "Eve", "Gus"],
    });
  });
});

/**
 * h5. LEVEL ON POINTS IN A ROUND ROBIN THAT WAS PLAYED, AND PARTED ON THE LOWER HANDICAP INDEX (QA's survivor 104 on #1874, 22 Dec 2026;
 * ruling 9, 14 Dec 2026: the Handicap Index to one decimal, the lower first). The rows h have nobody's result, and there the table is put
 * in handicap order before any tie-breaker is asked, so the club's "Lower handicap index" step is never what orders them. Row n4,
 * below, does reach that step, but its handicaps rise in the order of entry, so the step and the order of entry give one answer. Here the
 * matches are played and the handicaps run AGAINST the order of entry, and the close writes the draw down.
 *
 * Three flights of three, entered Ann, Bea, Cal, Dan, Eve, Fay, Gus, Hal, Ivy; Top 4 overall. In each flight the first named beats both
 * others and the second beats the third, every match won on every hole. A win is two points: Ann, Dan and Gus 4; Bea, Eve and Hal 2; the
 * rest 0.
 *
 * WHOSE TIE-BREAKERS. The index DECIDES only where the club has set its own steps (`rankPlayers` in `domain/standings.ts`, Ajay,
 * 2026-09-15): `lower-handicap` is the last of the column's own default, so a chain still equal to `DEFAULT_TIEBREAKERS` is one nobody
 * chose, and there the index ORDERS level players without parting them, and they share the place. So h5 is played twice: on the club's
 * own steps, the four a new tournament has with "most wins" put in (which parts none of these players), and, as its CONTROL, on the
 * four nobody has changed.
 *
 * WORKED BY HAND. Ann, Dan and Gus never met, and each won both his matches on every hole: level on every step but the index, and Gus
 * 4.1, Dan 9.4, Ann 15.2 puts them Gus, Dan, Ann. Bea, Eve and Hal never met, and each won one and lost one on every hole: level the same
 * way for the one place left. On the club's steps Hal on 7.7 takes it from Bea on 12.6 and Eve on 18.3; first plays fourth, second plays
 * third: Gus v Hal, Dan v Ann, and the close writes that draw down. Taken by the order of entry instead it would be Ann, Dan, Gus and Bea:
 * Ann v Bea, Dan v Gus, and Hal left out. On the steps nobody changed, Hal, Bea and Eve share fourth place in that order: they are level
 * for the last place, and the close writes no draw until it is settled (`keepPublishedDraw`), whatever the Bracket shows meanwhile.
 */
describe.each(FORMATS)("level on points in a round robin that was played, parted on the lower handicap index (a %s tournament)", (format) => {
  const FLIGHTS = [["Ann", "Bea", "Cal"], ["Dan", "Eve", "Fay"], ["Gus", "Hal", "Ivy"]] as const;
  const FIGURES: Record<string, number> = { Ann: 15.2, Bea: 12.6, Cal: 22.0, Dan: 9.4, Eve: 18.3, Fay: 26.5, Gus: 4.1, Hal: 7.7, Ivy: 30.1 };
  /** The club's own steps: written out here and not imported, as the committee would tick them. */
  const THE_CLUBS_STEPS = ["head-to-head", "most-wins", "holes-won-ratio", "fewest-holes-lost", "lower-handicap"];
  const NOBODY_CHANGED = ["head-to-head", "holes-won-ratio", "fewest-holes-lost", "lower-handicap"];

  /** The round robin played as above, Top 4 overall on `steps`, and closed. */
  async function playedAndClosed(steps: string[]) {
    const t = await tournament(format, [roundRobin({ playedOn: clubDayFrom(-1) }), knockout(3)], { flights: FLIGHTS, figures: FIGURES });
    await rows.event.update({ where: { id: t.eventId }, data: { qualifyMode: "overall", qualifyOverall: 4, tiebreakers: JSON.stringify(steps) } });
    for (const [flight, [first, second, third]] of FLIGHTS.entries()) {
      await beat(t, 0, flight, first, second, 1);
      await beat(t, 0, flight, first, third, 2);
      await beat(t, 0, flight, second, third, 3);
    }
    await close(t, 0);
    const state = (await loadEventStateUncached(t.eventId))!;
    const through: readonly { name: string; points: number | null }[] = (await bracketViewFor(state, { isStaff: true })).qualification?.qualifiers ?? [];
    return {
      through: through.map((r) => `${short(r.name)} ${r.points}`),
      level: levelForTheLastPlace(state).map((names) => names.map(short)),
      ...(await firstRound(t)),
    };
  }

  it("h5: on the club's own tie-breakers the round robin is closed: Gus, Dan, Ann and Hal go through in that order, and the draw is Gus v Hal and Dan v Ann", async () => {
    expect(await playedAndClosed(THE_CLUBS_STEPS)).toEqual({
      through: ["Gus 4", "Dan 4", "Ann 4", "Hal 2"],
      // Nobody is asked about once a draw is written down (`drawFrozen`): what is written down is the answer.
      level: [],
      ties: ["Dan v Ann", "Gus v Hal"], byes: [], stored: ["Gus", "Dan", "Ann", "Hal"],
    });
  });

  it("CONTROL h5: on the tie-breakers nobody changed, Hal, Bea and Eve share the last place in the index's order, and no draw is written down", async () => {
    expect(await playedAndClosed(NOBODY_CHANGED)).toEqual({
      through: ["Gus 4", "Dan 4", "Ann 4", "Hal 2"],
      level: [["Hal", "Bea", "Eve"]],
      ties: ["Dan v Ann", "Gus v Hal"], byes: [], stored: [],
    });
  });
});

/**
 * n1. A MEDAL SCORED NET, or gross and net. Strokes over par, less the handicap, worked by hand:
 *   Kiri 12-12 = 0 · Tomas 19-18 = 1 · Bea 22-20 = 2 · Ffion 8-5 = 3 · Five 4-0 = 4 · Six 5-0 = 5.
 *   Four go through: KIRI v FFION, TOMAS v BEA.
 * Then Bea is corrected to 19 over, 19-20 = one under: Bea, Kiri, Tomas, Ffion, so BEA v FFION and KIRI v TOMAS.
 * Gross it would be Five 4, Six 5, Ffion 8, Kiri 12 both times, so Five v Kiri and Six v Ffion; by entry, Ffion v Bea and
 * Tomas v Kiri. Gross and net on one round is a net competition with the gross shown beside it.
 */
const PLAYS_OFF: Record<Who, number> = { Ffion: 5, Tomas: 18, Kiri: 12, Bea: 20, Five: 0, Six: 0 };
const TOOK: Record<Who, number> = { Ffion: 8, Tomas: 19, Kiri: 12, Bea: 22, Five: 4, Six: 5 };
const ON_NET = { ties: ["Kiri v Ffion", "Tomas v Bea"], stored: ["Kiri", "Tomas", "Bea", "Ffion"] };
const ON_NET_CORRECTED = { ties: ["Bea v Ffion", "Kiri v Tomas"], stored: ["Bea", "Kiri", "Tomas", "Ffion"] };

describe("CONTROL n1: the cards and the handicaps", () => {
  it("net, on a par of 72: Kiri 72, Tomas 73, Bea 74, Ffion 75, Five 76, Six 77, and the gross order is another", () => {
    const gross = (w: Who) => over(TOOK[w]).reduce((a, b) => a + b, 0);
    const net = (w: Who) => gross(w) - PLAYS_OFF[w];
    const inOrder = (of: (w: Who) => number) => [...WHO].sort((a, b) => of(a) - of(b)).map((w) => `${w} ${of(w)}`);
    expect(inOrder(net)).toEqual(["Kiri 72", "Tomas 73", "Bea 74", "Ffion 75", "Five 76", "Six 77"]);
    expect(inOrder(gross)).toEqual(["Five 76", "Six 77", "Ffion 80", "Kiri 84", "Tomas 91", "Bea 94"]);
  });
});

describe.each(FORMATS)("a medal on handicap, then a knockout of four (a %s tournament)", (format) => {
  describe.each(["net", "both"])("the medal's scoring %s", (scoringBasis) => {
    const onHandicap = (more: Partial<Round> = {}) => medal({ scoringBasis, handicapAllowance: 100, playedOn: clubDayFrom(-1), ...more });
    const correctBea = async (t: Made) => expect((await saveScorecard(t.stages[0], t.id.Bea, over(19))).ok, "Bea's card is corrected").toBe(true);

    it("n1: the medal closed yesterday, the knockout today, no draw written down: the four lowest net", async () => {
      const t = await tournament(format, [onHandicap(closedYesterday()), knockout(0)], { figures: PLAYS_OFF });
      await cards(t, 0, TOOK);
      expect((await drawn(t)).ties).toEqual(ON_NET.ties);
    });

    it("n1: closed on the knockout's day, and then a card corrected: drawn on net, and drawn again on net", async () => {
      const t = await tournament(format, [onHandicap(), knockout(0)], { figures: PLAYS_OFF });
      await cards(t, 0, TOOK);
      await close(t, 0);
      expect(await drawn(t)).toEqual(ON_NET);
      await correctBea(t);
      expect(await drawn(t)).toEqual(ON_NET_CORRECTED);
    });

    it("n1: the knockout undated and its tee sheet already out: the same", async () => {
      const t = await tournament(format, [onHandicap(), knockout()], { figures: PLAYS_OFF });
      await cards(t, 0, TOOK);
      // Everybody entered has a group, as Tee times draws them: a sheet that leaves somebody out is not shown.
      const groups = [["Kiri", "Ffion"], ["Tomas", "Bea"], ["Six", "Five"]].map((pair, i) => ({
        name: `Group ${i + 1}`, startHole: 1, time: `9:${i}0 AM`, half: "", playerIds: pair.map((w) => t.id[w]),
      }));
      await rows.stage.update({ where: { id: t.stages[1] }, data: { teeSheet: JSON.stringify({ savedAt: "2026-12-19T18:00:00.000Z", startType: "tee", groups }) } });
      expect((await setTeeSheetPublished(t.stages[1], true)).ok, "the tee sheet is published").toBe(true);
      await close(t, 0);
      expect(await drawn(t)).toEqual(ON_NET);
      await correctBea(t);
      expect(await drawn(t)).toEqual(ON_NET_CORRECTED);
    });
  });
});

/**
 * n2. TWO CORRECTIONS CROSSING. The draw is out on the medal: Six 0, Tomas 1, Bea 2, Five 3, Kiri 4, Ffion 5. Kiri is corrected to
 * two under. Between his card being stored and the draw being looked at, the organizer's other screen corrects Tomas to six
 * over. On both: Kiri -2, Six 0, Bea 2, Five 3, so KIRI v FIVE and SIX v BEA, with Tomas out.
 * On scores read before that, it would be Kiri v Bea and Six v Tomas, over the top of the right one.
 *
 * The draw's change is said to the correction that wrote it, and is on the record. Whether the other is told too is not asked.
 */
describe("two corrections saved together", () => {
  it("n2: Tomas is corrected between Kiri's card being stored and the draw being looked at: the draw is made on both", async () => {
    const t = await tournament("stroke", [medal({ playedOn: clubDayFrom(-1) }), knockout(3)]);
    await cards(t, 0, FIRST);
    await close(t, 0);
    expect(await drawn(t), "the draw is out before the corrections").toEqual(ON_THE_FIRST);

    let other: Awaited<ReturnType<typeof saveScorecard>> | null = null;
    meanwhile.run = async () => {
      other = await saveScorecard(t.stages[0], t.id.Tomas, over(6));
    };
    const answer = await saveScorecard(t.stages[0], t.id.Kiri, over(-2));
    expect(meanwhile.ran, "the other correction never landed between the two: this row did not run").toBe(1);
    expect(answer.ok, "Kiri's corrected card is taken").toBe(true);
    expect(other, "Tomas's corrected card is taken, and what it did to the draw is said").toMatchObject({ ok: true, said: CHANGED });

    expect(await drawn(t)).toEqual({ ties: ["Kiri v Five", "Six v Bea"], stored: ["Kiri", "Six", "Bea", "Five"] });
    expect(await rows.auditLog.count({ where: { eventId: t.eventId, detail: CHANGED } }), "the change is on the record").toBeGreaterThan(0);
  });
});

/**
 * n3. A ROUND SCORED BY HAND, AND SO MANY FROM EACH FLIGHT. Entered flight by flight: A is Ann 18.4, Bea 0.8, Cal 18.1; B is Dot with
 * none, Eve 12.6, Fay a plus 1.3; C is Gus 12.6, Hal 9.9, Ida with none.
 *
 * The first from each is the lowest handicap in it: Bea, Fay, Hal. Across the flights Fay, Bea, Hal: three in a draw of four, so
 * Fay has nobody to play and BEA v HAL. By entry it would be Ann, Dot, Gus.
 * Two from each adds Cal (18.1 before 18.4), Eve and Gus: Fay, Bea, Hal, Eve, Gus, Cal, level on 12.6 in their order of entry. Six in
 * a draw of eight: Fay and Bea have nobody to play, HAL v CAL and EVE v GUS.
 */
describe.each(FORMATS)("so many from each flight after a round scored by hand (a %s tournament)", (format) => {
  it("n3: the first from each, then two from each by a committee correction: drawn by handicap across the flights", async () => {
    const figures = { Ann: 18.4, Bea: 0.8, Cal: 18.1, Dot: null, Eve: 12.6, Fay: -1.3, Gus: 12.6, Hal: 9.9, Ida: null };
    const flights = [["Ann", "Bea", "Cal"], ["Dot", "Eve", "Fay"], ["Gus", "Hal", "Ida"]];
    const t = await tournament(format, [medal({ format: "Other (scored by hand)", playedOn: clubDayFrom(-1) }), knockout(3)], { figures, flights, fromEach: 1 });
    await close(t, 0);
    expect(await firstRound(t), "the first from each flight").toEqual({ ties: ["Bea v Hal"], byes: ["Fay"], stored: ["Fay", "Bea", "Hal"] });

    await correctionOpened(t);
    expect(await setQualifyPerGroup(2), "the number is taken, and what the draw did is said").toEqual({ ok: true, said: HAND });
    const { qualifyPerGroup } = await rows.event.findUniqueOrThrow({ where: { id: t.eventId }, select: { qualifyPerGroup: true } });
    expect(qualifyPerGroup, "the number is saved").toBe(2);
    expect(await firstRound(t), "two from each flight").toEqual({
      ties: ["Eve v Gus", "Hal v Cal"], byes: ["Bea", "Fay"], stored: ["Fay", "Bea", "Hal", "Eve", "Gus", "Cal"],
    });
  });
});

/**
 * n4. TWO FROM EACH FLIGHT OF A ROUND ROBIN, a knockout, and another round robin after it. A is Ffion, Tomas and Kiri (handicaps 6,
 * 9.4 and 12.8), B is Bea, Five and Six. A win is 2 points. Every match is won on every hole, so nothing but the results parts them.
 *
 * PARTED. A: Tomas beat both, Kiri beat Ffion, so Tomas 4, Kiri 2, Ffion 0. B: Six beat both, Bea beat Five, so Six 4, Bea 2, Five 0.
 * Through: Tomas and Six on 4, level and never met, the lower handicap first; then Kiri and Bea on 2, the same way.
 * After the knockout Ffion beats Tomas and Five beats Six: on that round's own table Ffion and Five lead their flights.
 *
 * LEVEL. A: Ffion beat Tomas, Tomas beat Kiri, Kiri beat Ffion, so all three have one win, one loss and as many holes won as lost, for
 * two places: nobody is through until that is settled. B is parted as above. Then Ffion beats Tomas again after the knockout: on that
 * round's own table Ffion is first, Kiri second and Tomas last, and nobody would be level.
 */
describe.each(FORMATS)("two from each flight of a round robin, and another after the knockout (a %s tournament)", (format) => {
  const FLIGHTS = [["Ffion", "Tomas", "Kiri"], ["Bea", "Five", "Six"]];
  const B_PARTED: [string, string][] = [["Six", "Bea"], ["Six", "Five"], ["Bea", "Five"]];
  const played = async (inA: [string, string][]) => {
    const t = await tournament(format, [roundRobin(closedYesterday()), knockout(), roundRobin()], { flights: FLIGHTS, fromEach: 2 });
    for (const [flight, matches] of [inA, B_PARTED].entries())
      for (const [i, [winner, loser]] of matches.entries()) await beat(t, 0, flight, winner, loser, i + 1);
    return t;
  };
  const stateOf = async (t: Made) => (await loadEventStateUncached(t.eventId))!;
  const leadsTheBoard = (state: Awaited<ReturnType<typeof stateOf>>) => state.groupStandings.map((g) => short(g.ranked[0].player.name));

  interface PanelRow {
    name: string;
    rank?: number | null;
    points: number | null;
    advancing: boolean;
  }
  /** What the Bracket's qualification panel prints, to the organizer. */
  const panel = async (state: Awaited<ReturnType<typeof stateOf>>) => {
    const { qualification } = await bracketViewFor(state, { isStaff: true });
    const flights: readonly { label: string; rows: readonly PanelRow[] }[] = qualification?.flights ?? [];
    const through: readonly PanelRow[] = qualification?.qualifiers ?? [];
    return {
      rule: qualification?.rule,
      advancing: qualification?.advancingCount,
      through: through.map((r) => `${short(r.name)} ${r.points}`),
      flights: flights.map((f) => [f.label, ...f.rows.map((r) => `${r.rank} ${short(r.name)} ${r.points}${r.advancing ? " through" : ""}`)]),
    };
  };

  it("n4: the panel prints the first round robin's places and points, by flight, and nothing won after the knockout", async () => {
    const t = await played([["Tomas", "Ffion"], ["Kiri", "Ffion"], ["Tomas", "Kiri"]]);
    const PRINTED = {
      rule: "Top 2/flight",
      advancing: 4,
      through: ["Tomas 4", "Six 4", "Kiri 2", "Bea 2"],
      flights: [
        ["Flight A", "1 Tomas 4 through", "2 Kiri 2 through", "3 Ffion 0"],
        ["Flight B", "1 Six 4 through", "2 Bea 2 through", "3 Five 0"],
      ],
    };
    expect(await panel(await stateOf(t)), "before the round after the knockout").toEqual(PRINTED);
    await beat(t, 2, 0, "Ffion", "Tomas");
    await beat(t, 2, 1, "Five", "Six");
    const state = await stateOf(t);
    expect(leadsTheBoard(state), "CONTROL: the board has gone on to the later round robin").toEqual(["Ffion", "Five"]);
    expect(await panel(state)).toEqual(PRINTED);
    expect((await drawn(t)).ties).toEqual(["Tomas v Bea", "Six v Kiri"]);
  });

  it("n4: three level for a flight's two places are named, and a result after the knockout does not part them", async () => {
    const t = await played([["Ffion", "Tomas"], ["Tomas", "Kiri"], ["Kiri", "Ffion"]]);
    const LEVEL = [["Ffion", "Tomas", "Kiri"], []];
    const level = async (state: Awaited<ReturnType<typeof stateOf>>) => ({
      asked: levelForTheLastPlace(state).map((names) => names.map(short)),
      onTheBracket: (await bracketViewFor(state, { isStaff: false })).levelAtLine.map((names) => names.map(short)),
    });
    expect(await level(await stateOf(t)), "before the round after the knockout").toEqual({ asked: LEVEL, onTheBracket: LEVEL });
    await beat(t, 2, 0, "Ffion", "Tomas");
    await beat(t, 2, 1, "Five", "Six");
    const state = await stateOf(t);
    expect(leadsTheBoard(state), "CONTROL: the board has gone on to the later round robin").toEqual(["Ffion", "Five"]);
    expect(await level(state)).toEqual({ asked: LEVEL, onTheBracket: LEVEL });
  });
});
