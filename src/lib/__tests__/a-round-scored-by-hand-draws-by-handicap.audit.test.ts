import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * A ROUND SCORED BY HAND SENDS ITS PLAYERS INTO THE KNOCKOUT BY HANDICAP (the Golf Product Lead's rulings of 20 Dec 2026), on
 * real rows, pressed through the app's own doors. Beside rows h of `the-knockout-draw-and-the-rounds-around-it.audit.test.ts`,
 * which ask the order with the tie-breakers as a new tournament has them. Asked here:
 *
 *   o  the club's tie-breakers never decide the order: each one, none, with "Lower handicap index" and without it, set before
 *      the draw is out and after;
 *   e  level handicaps, a plus, a real scratch player, an index over nine holes, strokes given, and nobody's handicap at all;
 *   f  so many from each flight of the tournament, and a knockout of three flights, each its own draw;
 *   g  somebody who withdrew, or was disqualified, before the draw and after it;
 *   i  an index changed, or strokes given, once the draw is out moves nobody, the round opened and closed again or not; a new
 *      number, or a disqualification and a close, draws on the handicaps of that moment;
 *   m  a medal and a round scored by hand, in either order: the MEDAL decides. A round scored by hand decides only where no
 *      round before the knockout is scored in the app, so a medal closed with no card in it leaves it to the handicaps;
 *   w  what the Bracket says the draw is made by.
 *
 * EVERY ORDER IS WORKED BY HAND from the ruling: the handicap to one decimal, lowest first, a plus below scratch; level ones in
 * their order of entry; with no handicap the strokes the committee gave; with none given, last. A name's place in `field` is
 * his order of entry, and no order expected here is that one. First plays last, second plays last but one.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-round-scored-by-hand-draws-by-handicap.audit.test.ts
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
import { divideIntoFlights, openCorrection, saveTiebreakers, setQualifyMode, setRoundClosed, setRoundHandicapOverride } from "@/app/actions/tournament";
import { BracketView } from "@/components/boards/BracketView";
import { drawMadeWith } from "@/lib/domain/bracket";
import { parseFlightPlan } from "@/lib/domain/bracket-flights";
import { TIEBREAKER_KEYS } from "@/lib/domain/types";
import { bracketViewFor } from "../services/bracket-view";
import { loadEventStateUncached } from "../services/tournament";
import { byHand, dayFromNow, knockout, knockoutDrawClub, medal, type Club, type Figure, type SetUp } from "./knockout-draw-club";

const TAG = "zz-by-hand";
const rows = new PrismaClient();
const club = knockoutDrawClub(rows, TAG);

const staff = (t: Club) => {
  session = { eventId: t.eventId, email: `${TAG}.staff@example.invalid`, viewRole: "admin", name: "zz staff", role: "admin", userId: "zz", accountId: "" };
  return t;
};
const made = async (o: SetUp) => staff(await club.tournament(o));

/** THE PRESSES. Each must be taken: a refused press would prove nothing. */
const close = async (t: Club, round = 0): Promise<string> => {
  const answer = await setRoundClosed(t.stages[round], true, true);
  expect(answer.ok, `the round closes: ${answer.error ?? ""}`).toBe(true);
  return answer.said ?? "";
};
const reopen = async (t: Club, round = 0) => expect((await setRoundClosed(t.stages[round], false)).ok, "the round re-opens").toBe(true);
const correction = async () => expect(await openCorrection("rounds", "The committee set it up wrongly"), "the correction opens").toEqual({ ok: true });
const tieBreakers = async (chain: readonly string[]) => expect((await saveTiebreakers([...chain])).ok, "the tie-breakers are saved").toBe(true);
const takeTop = async (howMany: number) => expect((await setQualifyMode("overall", howMany)).ok, "the number is taken").toBe(true);
const indexNow = (t: Club, who: string, handicap: number) => rows.player.update({ where: { id: t.id[who] }, data: { handicap } });

const FORMATS = ["stroke", "match"] as const;
type Chain = readonly string[] | null;
/** As a new tournament has them, and with every one of them taken out. */
const CHAINS: { chain: Chain; called: string }[] = [
  { chain: null, called: "the tie-breakers as set up" },
  { chain: [], called: "no tie-breaker at all" },
];
const EACH_WAY = FORMATS.flatMap((format) => CHAINS.map((c) => ({ format, ...c })));

beforeAll(club.open);
afterAll(club.close);

/** THE LEAD'S HARD CASE, eight in their order of entry. By handicap: Fay, Bea, Hal, Eve, Gus, Cal, Ann, Dot. */
const EIGHT: Record<string, Figure> = { Ann: 18.4, Bea: 0.8, Cal: 18.1, Dot: null, Eve: 12.6, Fay: -1.3, Gus: 12.6, Hal: 9.9 };
const FOUR = { ties: ["Bea v Hal", "Fay v Eve"], byes: [], stored: ["Fay", "Bea", "Hal", "Eve"] };
const eight = (format: SetUp["format"], more: Partial<SetUp> = {}) => made({ format, rounds: [byHand(), knockout()], field: EIGHT, ...more });

/** o. Every tie-breaker a club can tick, written out here and not imported, so that one added later is seen to be missing. */
const LOWER = "lower-handicap";
const OTHERS = ["head-to-head", "most-wins", "win-percentage", "holes-won-ratio", "fewest-holes-lost", "toughest-6", "toughest-3"];
const SET_UP = ["head-to-head", "holes-won-ratio", "fewest-holes-lost", LOWER];
const SWEEP: { called: string; chain: string[] }[] = [
  { called: "none", chain: [] },
  { called: "the four as set up, less the handicap", chain: SET_UP.slice(0, 3) },
  { called: "every one but the handicap", chain: OTHERS },
  ...OTHERS.map((k) => ({ called: `${k} alone`, chain: [k] })),
  { called: "CONTROL the four as set up", chain: SET_UP },
  { called: "CONTROL the handicap alone", chain: [LOWER] },
  { called: "CONTROL the handicap first, then the rest", chain: [LOWER, ...OTHERS] },
  ...OTHERS.map((k) => ({ called: `CONTROL ${k}, then the handicap`, chain: [k, LOWER] })),
];

it("CONTROL: the sweep presses every tie-breaker the app has", () => expect([...OTHERS, LOWER].sort()).toEqual([...TIEBREAKER_KEYS].sort()));

describe.each(FORMATS)("o: the club's tie-breakers never decide the order (a %s tournament)", (format) => {
  it.each(SWEEP)("$called: the four lowest handicaps, in that order", async ({ chain }) => {
    const t = await eight(format);
    await correction();
    await tieBreakers(chain);
    await close(t);
    expect(await club.draw(t)).toEqual(FOUR);
  });

  it.each(SWEEP.slice(0, 3))("$called, set after the draw is out: the draw stands", async ({ chain }) => {
    const t = await eight(format);
    await close(t);
    expect(await club.draw(t), "Top 4 is published").toEqual(FOUR);
    await correction();
    await tieBreakers(chain);
    const changed = await club.draw(t);
    await reopen(t);
    const said = await close(t);
    expect({ changed, closedAgain: await club.draw(t), said }).toEqual({ changed: FOUR, closedAgain: FOUR, said: "" });
  });

  it("stored as a round robin scored by hand, with no tie-breaker: the same four", async () => {
    const t = await eight(format, { rounds: [byHand({ type: "Round Robin" }), knockout()] });
    await correction();
    await tieBreakers([]);
    await close(t);
    expect(await club.draw(t)).toEqual(FOUR);
  });
});

/** e. Each field in its order of entry; the order beside it is worked by hand, and what a wrong reading would give is said. */
interface Field {
  called: string;
  field: Record<string, Figure>;
  top: number;
  want: { ties: string[]; byes: string[]; stored: string[] };
  holes?: number;
  strokes?: Record<string, number>;
}
const FIELDS: Field[] = [
  {
    // Flo 1.0 · Bob and Dee 4.2 · Abe, Cyd and Eli 9.4. Fourth place is between three level players, and nobody waits for it.
    called: "level handicaps, one of them across the last place: the earlier entry first",
    field: { Abe: 9.4, Bob: 4.2, Cyd: 9.4, Dee: 4.2, Eli: 9.4, Flo: 1 },
    top: 4,
    want: { ties: ["Bob v Dee", "Flo v Abe"], byes: [], stored: ["Flo", "Bob", "Dee", "Abe"] },
  },
  {
    // 12.64, 12.6 and 12.56 are all 12.6 to one decimal. Told apart on the hundredths it would be Cyd, Eli, Bob, Abe.
    called: "level to one decimal",
    field: { Abe: 12.64, Bob: 12.6, Cyd: 3, Dee: 20, Eli: 12.56 },
    top: 4,
    want: { ties: ["Abe v Bob", "Cyd v Eli"], byes: [], stored: ["Cyd", "Abe", "Bob", "Eli"] },
  },
  {
    // Cyd is scratch; Abe and Dee have no handicap, so they are last and Abe was entered first. Taken for nought they would lead.
    called: "a scratch player, and two with no handicap",
    field: { Abe: null, Bob: 5, Cyd: 0, Dee: null, Eli: 0.4, Flo: 28.3 },
    top: 6,
    want: { ties: ["Bob v Dee", "Flo v Abe"], byes: ["Cyd", "Eli"], stored: ["Cyd", "Eli", "Bob", "Flo", "Abe", "Dee"] },
  },
  {
    // +2.1, +0.4 and +0.4, scratch, 1.2, 2.0. Read without the plus, Dee on 2.1 would be last.
    called: "pluses, two of them level",
    field: { Abe: 0, Bob: -0.4, Cyd: 1.2, Dee: -2.1, Eli: -0.4, Flo: 2 },
    top: 4,
    want: { ties: ["Bob v Eli", "Dee v Abe"], byes: [], stored: ["Dee", "Bob", "Eli", "Abe"] },
  },
  {
    // Over eighteen: Cyd 7.5 · Eli 5.0 over nine is 10.0 · Bob 13.0 · Abe 6.8 over nine is 13.6 · Dee 14.0.
    called: "an index over nine holes, doubled",
    field: { Abe: { overNine: 6.8 }, Bob: 13, Cyd: 7.5, Dee: 14, Eli: { overNine: 5 } },
    top: 4,
    want: { ties: ["Cyd v Abe", "Eli v Bob"], byes: [], stored: ["Cyd", "Eli", "Bob", "Abe"] },
  },
  {
    // Bob 9.9 · Abe is given 10 · Dee 10.2 · Flo has an index, 12.0, so the 2 strokes he was given are not it · Eli 30 · Cyd none.
    called: "strokes given by the committee count only where there is no index",
    field: { Abe: null, Bob: 9.9, Cyd: null, Dee: 10.2, Eli: 30, Flo: 12 },
    strokes: { Abe: 10, Flo: 2 },
    top: 4,
    want: { ties: ["Abe v Dee", "Bob v Flo"], byes: [], stored: ["Bob", "Abe", "Dee", "Flo"] },
  },
  {
    // Over eighteen: Dee 8.0 · Bob 11.0 · Abe is given 6 over nine, so 12 · Cyd 13.0 · Eli 20.0.
    called: "strokes given over a round of nine holes, doubled",
    field: { Abe: null, Bob: 11, Cyd: 13, Dee: 8, Eli: 20 },
    holes: 9,
    strokes: { Abe: 6 },
    top: 4,
    want: { ties: ["Bob v Abe", "Dee v Cyd"], byes: [], stored: ["Dee", "Bob", "Abe", "Cyd"] },
  },
];

describe.each(EACH_WAY)("e: whose handicap is lowest (a $format tournament, $called)", ({ format, chain }) => {
  it.each(FIELDS)("$called", async ({ field, top, want, holes, strokes }) => {
    const t = await made({ format, rounds: [byHand(holes ? { holes } : {}), knockout()], field, top });
    for (const [who, given] of Object.entries(strokes ?? {})) expect(await setRoundHandicapOverride(t.stages[0], t.id[who], given), "the strokes are given").toEqual({ ok: true });
    if (chain) {
      await correction();
      await tieBreakers(chain);
    }
    await close(t);
    expect(await club.draw(t)).toEqual(want);
  });
});

/**
 * f. NINE IN THREE FLIGHTS OF THE TOURNAMENT, in this order of entry: Ann 14.0, Ben 3.0, Cat 14.0 · Dan 8.0, Eve 22.0, Fin 6.0 ·
 * Gil 1.5, Hap none, Ida 30.0. All nine by handicap: Gil, Ben, Fin, Dan, Ann, Cat, Eve, Ida, Hap.
 *
 * TOP 2 IN EACH: Ben and Ann (level with Cat, entered first) · Fin and Dan · Gil and Ida (Hap has no handicap). The six of them by
 * handicap: Gil 1.5, Ben 3.0, Fin 6.0, Dan 8.0, Ann 14.0, Ida 30.0, so Gil and Ben have byes, Fin plays Ida and Dan plays Ann.
 *
 * TOP 8 IN THREE FLIGHTS OF THE KNOCKOUT, of four, two and two: Gil, Ben, Fin, Dan · Ann, Cat · Eve, Ida. Hap is ninth.
 */
const NINE: Record<string, Figure> = { Ann: 14, Ben: 3, Cat: 14, Dan: 8, Eve: 22, Fin: 6, Gil: 1.5, Hap: null, Ida: 30 };
const THREES = { A: ["Ann", "Ben", "Cat"], B: ["Dan", "Eve", "Fin"], C: ["Gil", "Hap", "Ida"] };

describe.each(EACH_WAY)("f: in flights (a $format tournament, $called)", ({ format, chain }) => {
  it("the top 2 of each of three flights: the two lowest of each, and all six drawn by handicap", async () => {
    const t = await made({ format, rounds: [byHand(), knockout()], field: NINE, flights: THREES, each: 2 });
    if (chain) {
      await correction();
      await tieBreakers(chain);
    }
    await close(t);
    expect(await club.draw(t)).toEqual({ ties: ["Dan v Ann", "Fin v Ida"], byes: ["Ben", "Gil"], stored: ["Gil", "Ben", "Fin", "Dan", "Ann", "Ida"] });
  });

  it("a knockout of three flights, divided by the qualifying: each is its own draw, by handicap, and an index changed since moves nobody", async () => {
    const t = await made({ format, rounds: [byHand(), knockout()], field: NINE, flights: THREES, top: 8, inFlights: true });
    if (chain) {
      await correction();
      await tieBreakers(chain);
    }
    await close(t);
    expect(await divideIntoFlights("qualifying", [4, 2, 2]), "the field is divided").toEqual({ ok: true });
    const draws = async () => {
      const state = (await loadEventStateUncached(t.eventId))!;
      const plan = parseFlightPlan((await rows.event.findUniqueOrThrow({ where: { id: t.eventId }, select: { bracketDraw: true } })).bracketDraw);
      return {
        in: (plan?.brackets ?? []).map((b) => b.playerIds.map((id) => club.nameOf(t, id))),
        ties: (state.brackets.draws ?? []).map((d) => club.firstRoundOf(d.view).ties),
      };
    };
    const want = { in: [["Gil", "Ben", "Fin", "Dan"], ["Ann", "Cat"], ["Eve", "Ida"]], ties: [["Ben v Fin", "Gil v Dan"], ["Ann v Cat"], ["Eve v Ida"]] };
    const divided = await draws();
    await indexNow(t, "Gil", 25);
    await reopen(t);
    await close(t);
    expect({ divided, closedAgain: await draws() }).toEqual({ divided: want, closedAgain: want });
  });
});

/** g. THE EIGHT AGAIN, less Hal (9.9, third): Fay, Bea, Eve, Gus go through, so Fay v Gus and Bea v Eve. */
const LESS_HAL = { ties: ["Bea v Eve", "Fay v Gus"], byes: [], stored: ["Fay", "Bea", "Eve", "Gus"] };
const goes = async (t: Club, who: string, how: "withdrawn" | "disqualified") => {
  if (how === "withdrawn") await rows.player.update({ where: { id: t.id[who] }, data: { status: "withdrawn" } });
  else expect((await disqualifyPlayer(t.id[who], "zz signed for a wrong score")).ok, "the disqualification is taken").toBe(true);
};
describe.each(["withdrawn", "disqualified"] as const)("g: Hal is %s", (how) => {
  it.each(EACH_WAY)("before the round is closed, so Gus is in (a $format tournament, $called)", async ({ format, chain }) => {
    const t = await eight(format);
    if (chain) {
      await correction();
      await tieBreakers(chain);
    }
    await goes(t, "Hal", how);
    await close(t);
    expect(await club.draw(t)).toEqual(LESS_HAL);
  });

  it.each(FORMATS)("after the draw is out, and then the tie-breakers are taken out: he keeps his place, and nobody moves (a %s tournament)", async (format) => {
    const t = await eight(format);
    await close(t);
    await goes(t, "Hal", how);
    await correction();
    await tieBreakers([]);
    expect(await club.draw(t)).toEqual(FOUR);
  });
});

/**
 * i. AN INDEX CHANGED. With Hal on 14.0 the eight are Fay, Bea, Eve, Gus, Hal, Cal, Ann, Dot, and with Cal on 2.0 they are Fay, Bea,
 * Cal, Hal and then the rest. Neither moves a draw that is out; both are what the next draw is made on.
 */
describe.each(FORMATS)("i: an index changed (a %s tournament)", (format) => {
  const published = async () => {
    const t = await eight(format);
    await close(t);
    expect(await club.draw(t), "Top 4 is published").toEqual(FOUR);
    return t;
  };

  it.each([
    { who: "Hal", to: 14, means: "who would now be fifth" },
    { who: "Cal", to: 2, means: "who would now be third" },
    { who: "Fay", to: 11, means: "who would now be third and not first" },
  ])("$who, $means, the draw out and the round opened and closed twice: nobody moves, and nothing is said", async ({ who, to }) => {
    const t = await published();
    await indexNow(t, who, to);
    await reopen(t);
    const first = { said: await close(t), ...(await club.draw(t)) };
    await reopen(t);
    expect({ first, second: { said: await close(t), ...(await club.draw(t)) } }).toEqual({ first: { said: "", ...FOUR }, second: { said: "", ...FOUR } });
  });

  it("changed while the round is open again: nobody moves when it is closed", async () => {
    const t = await published();
    await reopen(t);
    await indexNow(t, "Hal", 14);
    expect({ said: await close(t), ...(await club.draw(t)) }).toEqual({ said: "", ...FOUR });
  });

  it("and the same number sent again: nobody moves", async () => {
    const t = await published();
    await indexNow(t, "Hal", 14);
    await correction();
    await takeTop(4);
    expect(await club.draw(t)).toEqual(FOUR);
  });

  it("CONTROL: changed before the round is first closed, the draw is made on the new one", async () => {
    const t = await eight(format);
    await indexNow(t, "Hal", 14);
    await close(t);
    expect(await club.draw(t)).toEqual(LESS_HAL);
  });

  /** Dot has no handicap, so she is last. Given one stroke she would be third: Fay -1.3, Bea 0.8, Dot 1. */
  const dotIsGivenOne = async () => {
    const t = await published();
    const seen = await club.linesNow(t);
    expect((await setRoundHandicapOverride(t.stages[0], t.id.Dot, 1)).ok, "the stroke is given").toBe(true);
    return { t, seen };
  };

  it("strokes given once the draw is out: it stands, and closing the round again moves nobody and says nothing", async () => {
    const { t, seen } = await dotIsGivenOne();
    const given = { ...(await club.draw(t)), record: await club.recorded(t, seen) };
    await reopen(t);
    const said = await close(t);
    expect({ given, closedAgain: { said, ...(await club.draw(t)) } }).toEqual({ given: { ...FOUR, record: [] }, closedAgain: { said: "", ...FOUR } });
  });

  it("CONTROL: strokes given, and then a new number, Top 8: drawn on the strokes of now", async () => {
    const { t } = await dotIsGivenOne();
    await correction();
    await takeTop(8);
    // Fay -1.3 · Bea 0.8 · Dot 1 · Hal 9.9 · Eve 12.6 · Gus 12.6 · Cal 18.1 · Ann 18.4.
    expect(await club.draw(t)).toEqual({
      ties: ["Bea v Cal", "Dot v Gus", "Fay v Ann", "Hal v Eve"], byes: [], stored: ["Fay", "Bea", "Dot", "Hal", "Eve", "Gus", "Cal", "Ann"],
    });
  });

  it("CONTROL: and then a new number, Top 8: drawn on the indexes of now", async () => {
    const t = await published();
    await indexNow(t, "Hal", 14);
    await correction();
    await takeTop(8);
    // Fay -1.3 · Bea 0.8 · Eve 12.6 · Gus 12.6 · Hal 14.0 · Cal 18.1 · Ann 18.4 · Dot none.
    expect(await club.draw(t)).toEqual({
      ties: ["Bea v Ann", "Eve v Cal", "Fay v Dot", "Gus v Hal"], byes: [], stored: ["Fay", "Bea", "Eve", "Gus", "Hal", "Cal", "Ann", "Dot"],
    });
  });

  it("CONTROL: and then Bea is disqualified and the round closed again: drawn on the indexes of now", async () => {
    const t = await published();
    await indexNow(t, "Hal", 14);
    await goes(t, "Bea", "disqualified");
    await reopen(t);
    await close(t);
    // Fay -1.3 · Eve 12.6 · Gus 12.6 · Hal 14.0.
    expect(await club.draw(t)).toEqual({ ties: ["Eve v Gus", "Fay v Hal"], byes: [], stored: ["Fay", "Eve", "Gus", "Hal"] });
  });
});

/**
 * m. A MEDAL, AND THEN A ROUND SCORED BY HAND: THE MEDAL DECIDES. Read off the last round, nobody has a score, everybody is 1st, the
 * whole field is level for the last place and no score can ever part them: the draw would wait for good.
 *
 * First a field in which the handicaps and the medal agree, so that what is asked is only that a draw is made. In this order of
 * entry, the handicap and the gross medal in strokes over par:
 *   Ann 20.1 and 10 · Bea 5.0 and 2 · Cal 16.0 and 8 · Dan 24.0 and 12 · Eve 9.0 and 4 · Fay 1.0 and 0 · Gus 28.0 and 14 · Hal 12.0 and 6
 * Either way: Fay, Bea, Eve, Hal, Cal, Ann, Dan, Gus. Then, below, the same field with a medal that turns the handicaps round.
 */
const BOTH_AGREE: Record<string, Figure> = { Ann: 20.1, Bea: 5, Cal: 16, Dan: 24, Eve: 9, Fay: 1, Gus: 28, Hal: 12 };
const THE_MEDAL = { Ann: 10, Bea: 2, Cal: 8, Dan: 12, Eve: 4, Fay: 0, Gus: 14, Hal: 6 };
const AGREED = { ties: ["Bea v Eve", "Fay v Hal"], byes: [], stored: ["Fay", "Bea", "Eve", "Hal"] };
const TWO_FLIGHTS = { A: ["Ann", "Cal", "Eve", "Gus"], B: ["Bea", "Dan", "Fay", "Hal"] };
const MEDAL_THEN_HAND = () => [medal({ playedOn: dayFromNow(-2), closedAt: new Date(Date.now() - 24 * 60 * 60 * 1000) }), byHand(), knockout()];
const HAND_THEN_MEDAL = () => [byHand({ playedOn: dayFromNow(-2), closedAt: new Date(Date.now() - 24 * 60 * 60 * 1000) }), medal(), knockout()];
const medalThenHand = async (format: SetUp["format"], chain: Chain, more: Partial<SetUp> = {}, scores: Record<string, number> = THE_MEDAL) => {
  const t = await made({ format, rounds: MEDAL_THEN_HAND(), field: BOTH_AGREE, ...more });
  await club.cards(t, 0, scores);
  if (chain) {
    await correction();
    await tieBreakers(chain);
  }
  return t;
};
/** As before, and with the tie-breakers in another order: the app takes those for a club's own choice. */
const M_CHAINS = [...CHAINS, { chain: [LOWER, "head-to-head"], called: "the handicap put first" }];
const M_EACH_WAY = FORMATS.flatMap((format) => M_CHAINS.map((c) => ({ format, ...c })));

describe.each(M_EACH_WAY)("m: a medal and then a round scored by hand (a $format tournament, $called)", ({ format, chain }) => {
  it("the second round is closed: the draw is made, and nobody is called level for the last place", async () => {
    const t = await medalThenHand(format, chain);
    await close(t, 1);
    expect({ ...(await club.draw(t)), level: await club.level(t) }).toEqual({ ...AGREED, level: [] });
  });

  it("the second round is closed, opened and closed again: the same draw, and nothing is said of it", async () => {
    const t = await medalThenHand(format, chain);
    await close(t, 1);
    await reopen(t, 1);
    const said = await close(t, 1);
    expect({ said, ...(await club.draw(t)) }).toEqual({ said: "", ...AGREED });
  });

  /** A: Eve and Cal before Ann and Gus. B: Fay and Bea before Hal and Dan. The four: Fay, Bea, Eve, Cal. */
  it("the top 2 of each flight of the tournament: the draw is made", async () => {
    const t = await medalThenHand(format, chain, { flights: TWO_FLIGHTS, each: 2 });
    await close(t, 1);
    expect({ ...(await club.draw(t)), level: await club.level(t) }).toEqual({ ties: ["Bea v Eve", "Fay v Cal"], byes: [], stored: ["Fay", "Bea", "Eve", "Cal"], level: [] });
  });

  it("a knockout of two flights: nobody is called level before it is divided, and each flight is its own draw", async () => {
    const t = await medalThenHand(format, chain, { inFlights: true });
    await close(t, 1);
    const level = await club.level(t);
    expect(await divideIntoFlights("qualifying", [2, 2]), "the field is divided").toEqual({ ok: true });
    const state = (await loadEventStateUncached(t.eventId))!;
    expect({ level, ties: (state.brackets.draws ?? []).map((d) => club.firstRoundOf(d.view).ties) }).toEqual({ level: [], ties: [["Fay v Bea"], ["Eve v Hal"]] });
  });
});

describe.each(FORMATS)("m: the controls (a %s tournament)", (format) => {
  it("CONTROL: the round scored by hand alone, the same eight: the draw is made", async () => {
    const t = await made({ format, rounds: [byHand(), knockout()], field: BOTH_AGREE });
    await close(t);
    expect({ ...(await club.draw(t)), level: await club.level(t) }).toEqual({ ...AGREED, level: [] });
  });

  it("CONTROL: a medal and then a round scored by hand, and as many places as players: the draw is made", async () => {
    const t = await medalThenHand(format, null, { top: 8 });
    await close(t, 1);
    expect(await club.draw(t)).toEqual({
      ties: ["Bea v Dan", "Eve v Ann", "Fay v Gus", "Hal v Cal"], byes: [], stored: ["Fay", "Bea", "Eve", "Hal", "Cal", "Ann", "Dan", "Gus"],
    });
  });
});

/**
 * THE TWO ORDERS DISAGREE, and the medal decides whichever round is last. Strokes over par: Gus 0, Dan 2, Ann 4, Cal 6, Hal 8, Eve 10,
 * Bea 12, Fay 14. Four go through: Gus v Cal, Dan v Ann. By handicap it would be Fay v Hal and Bea v Eve, not one of them the same.
 * Two from each flight: Gus and Ann of A, Dan and Hal of B, and the four by the medal are Gus, Dan, Ann, Hal.
 */
const LAST_FIRST = { Gus: 0, Dan: 2, Ann: 4, Cal: 6, Hal: 8, Eve: 10, Bea: 12, Fay: 14 };
describe.each(EACH_WAY)("m: a medal and then a round scored by hand, and the two orders disagree (a $format tournament, $called)", ({ format, chain }) => {
  it("Top 4: the four best in the medal, in its order", async () => {
    const t = await medalThenHand(format, chain, {}, LAST_FIRST);
    await close(t, 1);
    expect(await club.draw(t)).toEqual({ ties: ["Dan v Ann", "Gus v Cal"], byes: [], stored: ["Gus", "Dan", "Ann", "Cal"] });
  });

  it("the top 2 of each flight of the tournament: the two best in the medal of each", async () => {
    const t = await medalThenHand(format, chain, { flights: TWO_FLIGHTS, each: 2 }, LAST_FIRST);
    await close(t, 1);
    expect(await club.draw(t)).toEqual({ ties: ["Dan v Ann", "Gus v Hal"], byes: [], stored: ["Gus", "Dan", "Ann", "Hal"] });
  });

  it("everybody level in the medal: the draw waits, as after any medal, and all eight are named", async () => {
    const t = await medalThenHand(format, chain, {}, Object.fromEntries(Object.keys(BOTH_AGREE).map((w) => [w, 5])));
    await close(t, 1);
    expect({ stored: await club.stored(t), level: await club.level(t) }).toEqual({ stored: [], level: [["Ann", "Bea", "Cal", "Dan", "Eve", "Fay", "Gus", "Hal"]] });
  });
});

/** Made on the handicaps before the medal counted, with nothing in it to say what it was made with: Fay, Bea, Eve, Hal. */
it.each(FORMATS)("m: a draw by handicap is out, and the medal beside it now decides: drawn again at the next close, and it is said (a %s tournament)", async (format) => {
  const t = await medalThenHand(format, null, {}, LAST_FIRST);
  await close(t, 1);
  await rows.event.update({ where: { id: t.eventId }, data: { bracketDraw: JSON.stringify(["Fay", "Bea", "Eve", "Hal"].map((w) => t.id[w])) } });
  await reopen(t, 1);
  const said = await close(t, 1);
  expect({ said, stored: await club.stored(t) }).toEqual({ said: "The draw has changed. Look at the Bracket and tell the players.", stored: ["Gus", "Dan", "Ann", "Cal"] });
});

/** A round finished with no card in it was cancelled, so the round scored by hand is the only one left, and the handicaps decide. */
it.each(FORMATS)("m: a medal closed with no card in it, and then a round scored by hand: by handicap (a %s tournament)", async (format) => {
  const t = await made({ format, rounds: MEDAL_THEN_HAND(), field: BOTH_AGREE });
  await close(t, 1);
  expect(await club.draw(t)).toEqual({ ties: ["Bea v Eve", "Fay v Hal"], byes: [], stored: ["Fay", "Bea", "Eve", "Hal"] });
});

/**
 * THE DRAW BY HANDICAP IS WRITTEN DOWN WITH ITS SETTING, AND THEN THE MEDAL'S CARDS COME IN (QA's survivor 19 on #1874, 22 Dec 2026).
 * The row above it, "a draw by handicap is out, and the medal beside it now decides", writes its draw with nothing in it to say what it
 * was made with, so it never asks what a draw that DOES say so does once a medal decides. This one is made by the app: the medal was
 * closed with no card in it, so the round scored by hand decided and the close wrote the draw down with the Top 4 in use. Then the
 * organizer opens the medal, its cards come in, and he closes it again, Top 4 still in use and nothing played in the knockout.
 *
 * The medal now decides (the rulings of 20 Dec 2026: a medal and a round scored by hand, in either order, and the MEDAL decides). "Nothing
 * but a press made to move it" holds a draw the HANDICAPS decide; this one they no longer decide, so it is made again on the medal.
 *
 * WORKED BY HAND. By handicap the four lowest are Fay 1.0, Bea 5.0, Eve 9.0 and Hal 12.0: Fay v Hal, Bea v Eve. On the medal, gross strokes
 * over par, the four best are Gus 0, Dan 2, Ann 4 and Cal 6: first plays fourth, second plays third, so Gus v Cal and Dan v Ann. Net of the
 * whole index the order is the same (Gus -28, Dan -22, Ann -16.1, Cal -10, then Hal -4), so the basis cannot be what parts them. Not one
 * tie is the same, and not one player.
 */
it.each(FORMATS)("m: a draw by handicap written down with its setting, then the medal's cards come in and it is closed again on the same Top 4: drawn again on the medal, and it is said (a %s tournament)", async (format) => {
  const t = await made({ format, rounds: MEDAL_THEN_HAND(), field: BOTH_AGREE });
  await close(t, 1);
  const { bracketDraw } = await rows.event.findUniqueOrThrow({ where: { id: t.eventId }, select: { bracketDraw: true } });
  expect({ ...(await club.draw(t)), madeWith: drawMadeWith(bracketDraw) }, "the draw by handicap is out, written down with the setting it was made with").toEqual({
    ties: ["Bea v Eve", "Fay v Hal"], byes: [], stored: ["Fay", "Bea", "Eve", "Hal"], madeWith: { by: "overall", top: 4 },
  });
  await reopen(t, 0);
  await club.cards(t, 0, LAST_FIRST);
  const said = await close(t, 0);
  expect({ said, ...(await club.draw(t)) }).toEqual({
    said: "The draw has changed. Look at the Bracket and tell the players.", ties: ["Dan v Ann", "Gus v Cal"], byes: [], stored: ["Gus", "Dan", "Ann", "Cal"],
  });
});

/** The other way round: the medal is played last. */
describe.each(EACH_WAY)("m: a round scored by hand and then a medal (a $format tournament, $called)", ({ format, chain }) => {
  const handThenMedal = async (scores: Record<string, number>, more: Partial<SetUp> = {}) => {
    const t = await made({ format, rounds: HAND_THEN_MEDAL(), field: BOTH_AGREE, ...more });
    await club.cards(t, 1, scores);
    if (chain) {
      await correction();
      await tieBreakers(chain);
    }
    return t;
  };

  it("the medal decides, and either round opened and closed again moves nobody", async () => {
    const want = { ties: ["Dan v Ann", "Gus v Cal"], byes: [], stored: ["Gus", "Dan", "Ann", "Cal"] };
    const t = await handThenMedal(LAST_FIRST);
    await close(t, 1);
    const first = await club.draw(t);
    for (const round of [1, 0]) {
      await reopen(t, round);
      await close(t, round);
    }
    expect({ first, again: await club.draw(t) }).toEqual({ first: want, again: want });
  });

  it("the top 2 of each flight of the tournament, on the medal", async () => {
    const t = await handThenMedal(LAST_FIRST, { flights: TWO_FLIGHTS, each: 2 });
    await close(t, 1);
    expect(await club.draw(t)).toEqual({ ties: ["Dan v Ann", "Gus v Hal"], byes: [], stored: ["Gus", "Dan", "Ann", "Hal"] });
  });

  it("everybody level in the medal: the draw waits, and all eight are named", async () => {
    const t = await handThenMedal(Object.fromEntries(Object.keys(BOTH_AGREE).map((w) => [w, 5])));
    await close(t, 1);
    expect({ stored: await club.stored(t), level: await club.level(t) }).toEqual({ stored: [], level: [["Ann", "Bea", "Cal", "Dan", "Eve", "Fay", "Gus", "Hal"]] });
  });
});

/** w. WHAT THE BRACKET SAYS THE DRAW IS MADE BY, as a player reads it: the whole of the screen's read half, in words. */
describe("w: the sentence over the draw", () => {
  /** The words of some markup: each tag becomes a space and a comment nothing, read a character at a time, so no pattern is left half-removed. */
  const wordsOf = (markup: string) => {
    let words = "";
    let tag = "";
    let inTag = false;
    for (const ch of markup) {
      if (!inTag && ch === "<") {
        inTag = true;
        tag = ch;
      } else if (inTag) {
        tag += ch;
        if (ch === ">") {
          words += tag.startsWith("<!--") ? "" : " ";
          inTag = false;
        }
      } else {
        words += ch;
      }
    }
    return words.replace(/\s+/g, " ");
  };
  const says = async (t: Club) => {
    const state = (await loadEventStateUncached(t.eventId))!;
    const drawn = await BracketView({ view: await bracketViewFor(state, { isStaff: false }), readOnly: true, isStaff: false, setupMoved: false });
    return wordsOf(renderToStaticMarkup(drawn));
  };
  const SENTENCES = {
    hand: "Round 1 is scored by hand, so the draw is by handicap, lowest first.",
    handicapForNow: "No scores are in yet for the rounds before the draw, so it is by handicap for now, lowest first.",
    nobodyYet: "No scores are in yet for the rounds before the draw, so nobody is in it yet.",
    entryOrder: "in entry order",
    qualified: "Seeded from qualification.",
    // It begins as the one above does, so where this is said both are found, and where it is not only that one is.
    notCounted: "Seeded from qualification. A round scored by hand does not count towards the draw.",
  };
  const which = (words: string) => Object.entries(SENTENCES).filter(([, s]) => words.includes(s)).map(([name]) => name);

  it.each([{ closed: false }, { closed: true }])("a round scored by hand, closed: $closed", async ({ closed }) => {
    const t = await eight("stroke");
    if (closed) await close(t);
    expect(which(await says(t))).toEqual(["hand"]);
  });

  it("a round with a name of its own is called by it", async () => {
    const t = await eight("stroke", { rounds: [byHand({ description: "zz Founders Day" }), knockout()] });
    await close(t);
    expect(await says(t)).toContain("zz Founders Day is scored by hand, so the draw is by handicap, lowest first.");
  });

  it.each(CHAINS)("a round robin nobody has played: by handicap for now, and so it is ($called)", async ({ chain }) => {
    const t = await eight("match", { rounds: [medal({ type: "Round Robin", format: "Match Play" }), knockout()] });
    if (chain) {
      await correction();
      await tieBreakers(chain);
    }
    expect({ says: which(await says(t)), ties: (await club.draw(t)).ties }).toEqual({ says: ["handicapForNow"], ties: FOUR.ties });
  });

  it("a medal nobody has played: nobody is in it yet, and no name is in it", async () => {
    const t = await eight("stroke", { rounds: [medal(), knockout()] });
    const { ties, byes } = await club.draw(t);
    expect({ says: which(await says(t)), ties, byes }).toEqual({ says: ["nobodyYet"], ties: [], byes: [] });
  });

  it("a round scored by hand, closed, and then a medal with no card yet: nobody is in it yet, and no name is in it", async () => {
    const t = await eight("stroke", { rounds: HAND_THEN_MEDAL() });
    const { ties, byes } = await club.draw(t);
    expect({ says: which(await says(t)), ties, byes }).toEqual({ says: ["nobodyYet"], ties: [], byes: [] });
  });

  it("a round scored by hand, and then a medal closed with no card: the handicaps decide, and it says so", async () => {
    const t = await eight("stroke", { rounds: HAND_THEN_MEDAL() });
    await close(t, 1);
    expect({ says: which(await says(t)), ...(await club.draw(t)) }).toEqual({ says: ["hand"], ...FOUR });
  });

  it("CONTROL: a medal that has been played: seeded from it, and not a word of a round scored by hand", async () => {
    const t = await made({ format: "stroke", rounds: [medal(), knockout()], field: BOTH_AGREE });
    await club.cards(t, 0, THE_MEDAL);
    await close(t);
    expect(which(await says(t))).toEqual(["qualified"]);
  });

  it("a medal that has been played and then a round scored by hand: seeded from the medal, and the other round was not counted", async () => {
    const t = await medalThenHand("stroke", null);
    await close(t, 1);
    expect(which(await says(t))).toEqual(["qualified", "notCounted"]);
  });

  it("a round scored by hand and then a medal that has been played: the same sentence", async () => {
    const t = await made({ format: "stroke", rounds: HAND_THEN_MEDAL(), field: BOTH_AGREE });
    await club.cards(t, 1, LAST_FIRST);
    await close(t, 1);
    expect(which(await says(t))).toEqual(["qualified", "notCounted"]);
  });
});
