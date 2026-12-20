import "dotenv/config";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE ROUNDS ROUND A KNOCKOUT, AND ITS DRAW (QA's rows of 20 Dec 2026), on real rows, pressed through the app's own doors.
 * Beside `the-knockout-draw-stays.audit.test.ts` and `a-corrected-card-and-the-knockout-draw.audit.test.ts`, and written by
 * somebody who did not build the fix. Five things those two do not ask:
 *
 *   a  a round played AFTER the knockout does not make the draw provisional again: it sends nobody into it. CONTROLS: the
 *      medal before it opened again does, and so does a second medal before it that is still open;
 *   b  a cut that was set and never made takes nobody out of the second round: the draw is made from all six;
 *   c  a tie's result saved while a correction is being worked out is not left standing in somebody else's tie;
 *   d  how many qualify is changed once the draw is out (the Golf Product Lead's ruling, 20 Dec 2026): until a tie has a result
 *      the knockout is drawn again, after a round scored by hand too. Where the scores of a round the app scores have all been
 *      cleared, nobody holds a place and the draw is kept;
 *   h  after a round scored by hand the players go by handicap, lowest first, level handicaps in their order of entry, and
 *      somebody with no handicap last (the same Lead's second ruling, 20 Dec 2026): eight whose handicaps do NOT rise as entered.
 *
 * THE FIGURES ARE WORKED BY HAND from the Rules and not from the app. Strokes: a round is the strokes taken on its eighteen
 * holes, and two rounds are added (Rule 3.3b). Stableford, off scratch: two points for a hole in par, one for one over, three
 * for one under (Rule 21.1b). First plays fourth and second plays third.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/the-knockout-draw-and-the-rounds-around-it.audit.test.ts
 */

/** For c: the other phone's press, run once, just before the app writes the draw down, with the scores already read. */
const meanwhile = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0 }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const { landsFreely } = await import("./lands-in-between");
  return {
    prisma: new Client().$extends({
      query: {
        event: {
          async updateMany({ args, query }) {
            const run = meanwhile.run;
            if (run && "bracketDraw" in args.data) {
              meanwhile.run = null;
              await landsFreely(run);
              meanwhile.ran += 1;
            }
            return query(args);
          },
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
import { openCorrection, saveScorecard, setBracketWinner, setQualifyMode, setRoundClosed, setRoundHandicapOverride } from "@/app/actions/tournament";
import { parseBracketDraw } from "@/lib/domain/bracket";
import { clubToday } from "@/lib/domain/club-clock";
import { bracketViewFor } from "../services/bracket-view";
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
/** A whole card `n` over the par of 72 (or under, for a minus), the difference one stroke a hole from the 1st. */
const over = (n: number) => PARS.map((par, hole) => par + (hole < Math.abs(n) ? Math.sign(n) : 0));

/** THE FIRST MEDAL, strokes over par. Four qualify on it: Six, Tomas, Bea, Five, so SIX v FIVE and TOMAS v BEA. */
const FIRST: Record<Who, number> = { Six: 0, Tomas: 1, Bea: 2, Five: 3, Kiri: 4, Ffion: 5 };
const ON_THE_FIRST = { ties: ["Six v Five", "Tomas v Bea"], stored: ["Six", "Tomas", "Bea", "Five"] };
/** THE SECOND ROUND, which all six play although a cut to five was set for it. Ffion was sixth: a cut would leave her out. */
const SECOND: Record<Who, number> = { Six: 9, Tomas: 6, Bea: 3, Five: 1, Kiri: 4, Ffion: -2 };

/** Said to the organizer, written out here and not imported: the words are what is being tested. */
const HELD = "Who qualified has changed, but the draw is kept because a tie has a result.";

const clubDayFrom = (days: number) => {
  const [y, m, d] = clubToday(ZONE).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days, 12)).toISOString().slice(0, 10);
};
const closedYesterday = () => ({ closedAt: new Date(Date.now() - 24 * 60 * 60 * 1000) });

interface Round {
  type: string;
  format: string;
  scoringBasis: string;
  playedOn?: string;
  closedAt?: Date;
  cutEnabled?: boolean;
  cutScope?: string;
  cutMode?: string;
  cutCount?: number;
  cutTies?: string;
}
const medal = (more: Partial<Round> = {}): Round => ({ type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross", ...more });
const knockout = (days: number): Round => ({ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross", playedOn: clubDayFrom(days) });

let organizationId = "";
let n = 0;

interface Made {
  eventId: string;
  stages: string[];
  /** Everybody in it, by the short name. */
  id: Record<string, string>;
}

/**
 * One tournament for four qualifiers: its rounds, and its players in their order of entry, whose handicaps rise in that order
 * unless `figures` gives each of them one (a plus below nought, null for none).
 */
async function tournament(format: Format, rounds: Round[], o: { scratch?: boolean; field?: readonly string[]; figures?: Record<string, number | null> } = {}): Promise<Made> {
  const { id: eventId } = await rows.event.create({
    data: {
      organizationId, name: `${TAG} ${++n}`, status: "live", shape: "series", dates: "", course: "", city: "", address: "", regDeadline: "",
      format, qualifyMode: "overall", qualifyOverall: 4, qualifyPerGroup: 2, bracketMode: "single", shareToken: `${TAG}-${process.pid}-${n}`,
      customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(STROKE_INDEX),
    },
    select: { id: true },
  });
  const groupId = (await rows.group.create({ data: { eventId, name: "A", position: 0 } })).id;
  const stages: string[] = [];
  for (const [position, round] of rounds.entries()) stages.push((await rows.stage.create({ data: { eventId, position, holes: 18, ...round } })).id);
  const id: Record<string, string> = {};
  for (const [i, w] of (o.field ?? WHO).entries()) {
    const email = `${TAG}.${n}.${w}@example.invalid`.toLowerCase();
    const figure: number | null = o.figures ? o.figures[w] : o.scratch ? 0 : 6 + i * 3.4;
    const index = { handicap: figure ?? 0, handicapSource: figure === null ? "none" : "manual" };
    const row = { eventId, groupId, name: `${TAG} ${w}`, email, ...index, seed: i + 1, status: "confirmed" };
    id[w] = (await rows.player.create({ data: row })).id;
  }
  session = { eventId, email: `${TAG}.staff@example.invalid`, viewRole: "admin", name: "zz staff", role: "admin", userId: "zz", accountId: "" };
  return { eventId, stages, id };
}

const cards = async (t: Made, round: number, scores: Partial<Record<Who, number>>) => {
  for (const [w, strokes] of Object.entries(scores) as [Who, number][])
    await rows.scorecard.create({ data: { eventId: t.eventId, stageId: t.stages[round], playerId: t.id[w], strokes: JSON.stringify(over(strokes)) } });
};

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
 * c. TOMAS IS CORRECTED TO ONE UNDER, which would put him first and make it Tomas v Five and Six v Bea. Between the app reading
 * that no tie has a result and its writing the new draw, the organizer's other screen records that Six beat Five. From then
 * on a tie has a result and the draw is kept: a result left in a tie Five is not in, or Six is not, is a false result.
 */
describe("a tie's result saved while a correction is being worked out", () => {
  it("c: Six beats Five between the app's look and its write: the draw is kept, his result is in his own tie, and the organizer is told why", async () => {
    const t = await tournament("stroke", [medal({ playedOn: clubDayFrom(-1) }), knockout(3)]);
    await cards(t, 0, FIRST);
    await close(t, 0);
    expect(await drawn(t), "the draw is out before the correction").toEqual(ON_THE_FIRST);
    const lines = () => rows.auditLog.findMany({ where: { eventId: t.eventId }, orderBy: { createdAt: "asc" }, select: { id: true, action: true, detail: true } });
    const before = new Set((await lines()).map((l) => l.id));

    let result: unknown = null;
    meanwhile.run = async () => {
      result = await setBracketWinner("winners-0-0", t.id.Six);
    };
    const answer = await saveScorecard(t.stages[0], t.id.Tomas, over(-1));
    expect(meanwhile.ran, "the result never landed between the two: this row did not run").toBe(1);
    expect(result, "Six's win over Five is taken").toEqual({ ok: true });
    expect(answer.ok, "the corrected card is taken").toBe(true);

    // The card's own line, the tie's own line and the app's note that a score went on are other records (by name).
    const others = ["card.correct", "knockout.result", SCORE_DAY_ACTION];
    const tie = await rows.bracketWinner.findMany({ where: { eventId: t.eventId }, select: { key: true, winnerId: true } });
    expect({
      ...(await drawn(t)),
      results: tie.map((r) => `${r.key} ${WHO.find((w) => t.id[w] === r.winnerId)}`),
      said: answer.ok ? (answer.said ?? "") : "",
      recorded: (await lines()).filter((l) => !before.has(l.id) && !others.includes(l.action)).map((l) => l.detail),
    }).toEqual({ ...ON_THE_FIRST, results: ["winners-0-0 Six"], said: HELD, recorded: [HELD] });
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
