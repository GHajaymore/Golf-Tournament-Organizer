import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

// The board is `unstable_cache`d in production. Identity here, so each read is the rows as they stand.
vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));

import { liveBoard } from "@/lib/services/live-board";
import { loadEventState } from "@/lib/services/tournament";
import { roundOutcomesFor } from "@/lib/services/tournament-result";
import { reportStandings } from "@/lib/services/event-report";
import { weekViewFor } from "@/lib/services/week-view";
import { teamStandings } from "@/lib/services/teams";

/**
 * THE ROUND'S NAMED WINNER IS THE BOARD'S WINNER (probe FC1, the Golf Product Lead's row 1, 8 Dec 2026;
 * fixed on the Golf Pro's five rulings of the same day).
 *
 * Two readers name who won a stroke round:
 *
 *   the board        `liveBoard` -> `reportStandings(board).rows`: places by the score, then the
 *                    countback (last 9, 6, 3, 1 on the round's basis; a net round by FRACTIONS of the
 *                    playing handicap, Committee Procedures 5A(6)), then shared
 *   the round line   `roundOutcomesFor` (services/tournament-result.ts): the "what happened" sentence
 *                    and the final report's each-round table and best round
 *
 * The round line named EVERY complete card on the best figure, "Tied: A and B", and asked no countback, so
 * a one-round event printed two winners under a board that printed one. The rulings it now follows:
 *
 *   1. A round that is a competition in its own right (a one-round event, a league week, a round not added
 *      to another) names exactly the players the board places 1st after the countback.
 *   2. A LEG of a multi-round medal shares a level score: it awards nothing, so nothing is counted back.
 *   3. A tie the countback cannot break is shared, never settled by name, entry or list order.
 *   4. Net with par strokes: the countback's fraction is of the handicap played off, par strokes included.
 *      Modified Stableford counts back on its own points table.
 *   5. Who MAY win (#1467: WD/DQ never, a short card only in standard Stableford, a card out = no winner)
 *      is asked FIRST; the countback chooses among those who may.
 *
 * Each cell asserts the board places who the Rules place (worked here on paper, by the route below, not the
 * code's) separately from the round line naming exactly the board's 1st, so a broken fixture cannot hide.
 *
 * The working, every cell: a card of eighteen 4s (par 72), stroke index 1..18 in hole order, no rating
 * (a Course Handicap IS the index), allowance 100%. A nine is the front nine, its index halved.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/round-winner-is-the-boards.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-fc1-round-winner";
const PARS = new Array(18).fill(4);
const SI = Array.from({ length: 18 }, (_, i) => i + 1);

type Hole = number | null;
/** Fours on every hole of the round, with the holes named (1-based) changed; null is a hole left blank. */
const card = (holes: 9 | 18, changed: Record<number, Hole> = {}): Hole[] =>
  Array.from({ length: holes }, (_, i) => (i + 1 in changed ? changed[i + 1] : 4));
const sum = (xs: Hole[]) => xs.reduce<number>((a, b) => a + (b ?? 0), 0);
const last = (xs: Hole[], n: number) => sum(xs.slice(xs.length - n));
const fives = (holes: number[]) => Object.fromEntries(holes.map((h) => [h, 5]));
const blanks = (holes: number[]) => Object.fromEntries(holes.map((h) => [h, null]));
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

type Player = { who: string; index: number; cards: Hole[][]; tee?: "white" | "gold"; status?: string };
type Cell = {
  key: string;
  holes: 9 | 18;
  format: "Stroke Play" | "Stableford" | "Modified Stableford";
  basis: "gross" | "net";
  field: Player[];
  /** On a course with rated tees (the par-strokes cells) rather than the event's own card. */
  rated?: boolean;
  /** "completed" unless said: a live event's round is unofficial until it is closed. */
  status?: "live" | "completed";
  /** The committee has closed every round. */
  closed?: boolean;
  /** `Event.standingsOver`: "" (never asked), "competition" or "season". */
  standingsOver?: string;
};

const built = new Map<string, { eventId: string; stageIds: string[]; idOf: Record<string, string> }>();
let orgId = "";
let courseId = "";
const tee = { white: "", gold: "" };

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function makeEvent(key: string, o: { rated?: boolean; status?: string; standingsOver?: string }) {
  const event = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} ${key}`,
      status: o.status ?? "completed",
      shape: "single",
      format: "stroke",
      dates: "",
      course: o.rated ? `${TAG} links` : "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${key}-${process.pid}-${Date.now()}`,
      leaderboardVisibility: "public",
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(SI),
      standingsOver: o.standingsOver ?? "",
      ...(o.rated ? { courseId, defaultTeeId: tee.white, teePolicy: "own" } : {}),
    },
  });
  if (o.rated) await prisma.eventCourse.create({ data: { eventId: event.id, courseId } });
  return event;
}

async function build(cell: Cell) {
  const rounds = cell.field[0].cards.length;
  const event = await makeEvent(cell.key, cell);
  const stageIds: string[] = [];
  for (let r = 0; r < rounds; r += 1) {
    stageIds.push(
      (
        await prisma.stage.create({
          data: {
            eventId: event.id,
            position: r,
            description: `Round ${r + 1}`,
            type: "Stroke Play Round",
            format: cell.format,
            scoringBasis: cell.basis,
            handicapAllowance: 100,
            holes: cell.holes,
            ...(cell.holes === 9 ? { nine: "front" } : {}),
            ...(cell.closed ? { closedAt: new Date() } : {}),
          },
        })
      ).id,
    );
  }
  const idOf: Record<string, string> = {};
  for (const [i, p] of cell.field.entries()) {
    idOf[p.who] = (
      await prisma.player.create({
        data: {
          eventId: event.id,
          name: `${TAG} ${p.who}`,
          email: `${TAG}.${cell.key}.${p.who}@example.invalid`.toLowerCase(),
          seed: i + 1,
          status: p.status ?? "confirmed",
          handicap: p.index,
          ...(p.tee ? { teeId: tee[p.tee] } : {}),
        },
      })
    ).id;
    for (const [r, strokes] of p.cards.entries()) {
      await prisma.scorecard.create({
        data: { eventId: event.id, stageId: stageIds[r], playerId: idOf[p.who], strokes: JSON.stringify(strokes), status: "approved" },
      });
    }
  }
  built.set(cell.key, { eventId: event.id, stageIds, idOf });
}

/** The players the board places 1st, by name: `reportStandings` over the public board. */
async function boardFirst(key: string): Promise<string[]> {
  const board = await liveBoard(built.get(key)!.eventId);
  if (!board) throw new Error(`${key}: the board did not load`);
  return reportStandings(board).rows.filter((r) => r.ranked && r.rank === 1).map((r) => r.name).sort();
}

async function outcomeOf(key: string, round = 0) {
  const state = await loadEventState(built.get(key)!.eventId);
  if (!state) throw new Error(`${key}: the event did not load`);
  return (await roundOutcomesFor(state))[round]?.outcome;
}

/** The names the round line gives as that round's winner. */
async function roundWinners(key: string, round = 0): Promise<string[]> {
  const outcome = await outcomeOf(key, round);
  if (!outcome || (outcome.kind !== "stroke" && outcome.kind !== "team")) {
    throw new Error(`${key}: round ${round + 1} has no winner line (${outcome?.kind})`);
  }
  return outcome.winners.map((w) => w.name).sort();
}

const named = (...who: string[]) => who.map((w) => `${TAG} ${w}`).sort();

/* ------------------------------------------------------------------ the cells, worked on paper */

/** (g) CONTROL: a clear winner by two strokes. Ann 70 (birdies at 1 and 2), Bea 72, Cal 74. */
const CONTROL: Cell = {
  key: "control",
  holes: 18,
  format: "Stroke Play",
  basis: "gross",
  field: [
    { who: "Ann", index: 0, cards: [card(18, { 1: 3, 2: 3 })] },
    { who: "Bea", index: 0, cards: [card(18)] },
    { who: "Cal", index: 0, cards: [card(18, { 1: 5, 2: 5 })] },
  ],
};

/**
 * GROSS, 18, LEVEL ON 72 AND SPLIT ON THE LAST NINE. Ann: a 5 at the 1st, a 3 at the 10th (37 + 35);
 * Bea: all fours (36 + 36). Last nine 35 against 36: Ann. Cal 75 behind them.
 */
const GROSS_LAST9: Cell = {
  key: "gross-18-last9",
  holes: 18,
  format: "Stroke Play",
  basis: "gross",
  field: [
    { who: "Bea", index: 0, cards: [card(18)] },
    { who: "Ann", index: 0, cards: [card(18, { 1: 5, 10: 3 })] },
    { who: "Cal", index: 0, cards: [card(18, { 1: 5, 2: 5, 3: 5 })] },
  ],
};

/**
 * GROSS, 18, LEVEL THROUGH THE LAST NINE AND SPLIT ON THE LAST SIX. Ann: a 5 at the 10th, a 3 at the
 * 18th: 72, last nine 36, last six 23. Bea all fours: 72, 36, 24. Ann on the last six.
 */
const GROSS_LAST6: Cell = {
  key: "gross-18-last6",
  holes: 18,
  format: "Stroke Play",
  basis: "gross",
  field: [
    { who: "Bea", index: 0, cards: [card(18)] },
    { who: "Ann", index: 0, cards: [card(18, { 10: 5, 18: 3 })] },
  ],
};

/**
 * NET, 18, LEVEL ON 71 NET, SPLIT ON THE LAST NINE BY FRACTIONS. Ann 11.4 plays off 11, Bea 12.6 off 13.
 * Ann 82 (fives at 1-5 and 10-14: 41 + 41), net 71; Bea 84 (fives at 1-5 and 10-16: 41 + 43), net 71.
 * Last nine less half the playing handicap: Ann 41 - 5.5 = 35.5, Bea 43 - 6.5 = 36.5. Ann.
 * (Hole by hole the two are level on the last nine, 39 and 39: the method is the one that decides.)
 */
const NET_LAST9: Cell = {
  key: "net-18-last9",
  holes: 18,
  format: "Stroke Play",
  basis: "net",
  field: [
    { who: "Bea", index: 12.6, cards: [card(18, fives([1, 2, 3, 4, 5, 10, 11, 12, 13, 14, 15, 16]))] },
    { who: "Ann", index: 11.4, cards: [card(18, fives([1, 2, 3, 4, 5, 10, 11, 12, 13, 14]))] },
  ],
};

/**
 * STABLEFORD, 18, LEVEL ON 36 POINTS AND SPLIT ON THE LAST NINE. Both off scratch. Ann: a bogey at the
 * 1st (1 point), a birdie at the 10th (3): 17 + 19 = 36. Bea all pars: 18 + 18. Ann 19 to 18 on the
 * last nine, most points ahead.
 */
const STABLEFORD_LAST9: Cell = {
  key: "stableford-18-last9",
  holes: 18,
  format: "Stableford",
  basis: "net",
  field: [
    { who: "Bea", index: 0, cards: [card(18)] },
    { who: "Ann", index: 0, cards: [card(18, { 1: 5, 10: 3 })] },
  ],
};

/**
 * GROSS, NINE HOLES, LEVEL ON 36 AND SPLIT ON THE LAST SIX (a nine's ladder starts there). Ann: a 5 at
 * the 1st, a 3 at the 4th: 36, last six 23. Bea all fours: 36, 24. Ann.
 */
const GROSS_NINE: Cell = {
  key: "gross-9-last6",
  holes: 9,
  format: "Stroke Play",
  basis: "gross",
  field: [
    { who: "Bea", index: 0, cards: [card(9)] },
    { who: "Ann", index: 0, cards: [card(9, { 1: 5, 4: 3 })] },
  ],
};

/**
 * NET, NINE HOLES. A nine's index is half the eighteen's: Ann 11.4 -> 5.7, plays off 6; Bea 15.6 -> 7.8,
 * off 8. Ann 42 (fives at 1-6), net 36; Bea 44 (fives at 1-8), net 36. The last six less two-thirds of the
 * playing handicap: Ann 27 - 4 = 23, Bea 29 - 5.33 = 23.67. Ann.
 */
const NET_NINE: Cell = {
  key: "net-9-last6",
  holes: 9,
  format: "Stroke Play",
  basis: "net",
  field: [
    { who: "Bea", index: 15.6, cards: [card(9, fives([1, 2, 3, 4, 5, 6, 7, 8]))] },
    { who: "Ann", index: 11.4, cards: [card(9, fives([1, 2, 3, 4, 5, 6]))] },
  ],
};

/** SHARED: identical cards of 72. No countback can split them: T1, T1, and both are the winner. */
const SHARED: Cell = {
  key: "gross-18-shared",
  holes: 18,
  format: "Stroke Play",
  basis: "gross",
  field: [
    { who: "Ann", index: 0, cards: [card(18)] },
    { who: "Bea", index: 0, cards: [card(18)] },
    { who: "Cal", index: 0, cards: [card(18, { 1: 5, 2: 5 })] },
  ],
};

/**
 * (d) NET WITH STROKES FOR THE PARS. The course card is eighteen 4s (72). The whites play it: CR 72.0,
 * Slope 113. The golds have a card of their own, the 18th a par 5 (73): CR 73.0, Slope 113. Ann, 11.4 off
 * the whites: 11.4 x 113/113 + (72.0 - 72) = 11.4, plays off 11. Bea, 12.6 off the golds: 12.6 + (73.0 -
 * 73) = 12.6 -> 13, and one more for tees of a par one higher than the field's lowest (Rule 6.2b): 14.
 * Both scored on the round's card. Ann 82 (fives at 1-10), net 71; Bea 84 (fives at 1-12), net 70.
 */
const PAR_STROKES: Cell = {
  key: "net-18-par-strokes",
  holes: 18,
  format: "Stroke Play",
  basis: "net",
  rated: true,
  field: [
    { who: "Ann", index: 11.4, tee: "white", cards: [card(18, fives(range(1, 10)))] },
    { who: "Bea", index: 12.6, tee: "gold", cards: [card(18, fives(range(1, 12)))] },
  ],
};

/**
 * (Golf Pro case 6) PAR STROKES, LEVEL AND SEPARATED. The same tees and handicaps: Ann off 11, Bea off
 * 13 + 1 = 14. Ann 82 (fives at 1-6 and 10-13: 42 + 40), net 71. Bea 85 (fives at 1-8 and 10-14: 44 +
 * 41), net 71. Last nine less half the handicap PLAYED OFF: Ann 40 - 5.5 = 34.5; Bea 41 - 7 = 34. Bea.
 * The wrong route, half of 13: Bea 41 - 6.5 = 34.5, level, and the last six (Ann 25 - 11/3 = 21.33, Bea
 * 26 - 13/3 = 21.67) would give it to Ann.
 */
const PAR_STROKES_LEVEL: Cell = {
  key: "net-18-par-strokes-level",
  holes: 18,
  format: "Stroke Play",
  basis: "net",
  rated: true,
  field: [
    { who: "Ann", index: 11.4, tee: "white", cards: [card(18, fives([...range(1, 6), ...range(10, 13)]))] },
    { who: "Bea", index: 12.6, tee: "gold", cards: [card(18, fives([...range(1, 8), ...range(10, 14)]))] },
  ],
};

/**
 * (Golf Pro case 7) MODIFIED STABLEFORD, LEVEL AND SEPARATED ON ITS OWN TABLE. Both scratch. Eagle +5,
 * birdie +2, par 0, bogey -1, double or worse -3. Ann: 2 at the 10th (+5), 6 at the 11th (-3), 5 at the
 * 12th (-1): +1, the last nine +1. Bea: 3 at the 1st (+2), 5 at the 2nd (-1): +1, the last nine 0. Ann.
 * On the STANDARD table Ann is 35 (last nine 4 + 0 + 1 + 12 = 17) and Bea 36 (18 + 18): Bea outright.
 */
const MODIFIED: Cell = {
  key: "modified-18",
  holes: 18,
  format: "Modified Stableford",
  basis: "net",
  field: [
    { who: "Bea", index: 0, cards: [card(18, { 1: 3, 2: 5 })] },
    { who: "Ann", index: 0, cards: [card(18, { 10: 2, 11: 6, 12: 5 })] },
  ],
};

/**
 * (Golf Pro case 8, strokes) WHO MAY WIN, THEN THE COUNTBACK. A closed stroke round: Wes WITHDRAWN on 69,
 * Kit's fourteen-hole card (birdies at 1 and 2, blank 15-18: 54 strokes), and Ann and Bea level on 72 with
 * Ann ahead on the last nine (35 to 36). Wes is no contender, Kit's card is no score (Rule 3.3c): Ann alone.
 */
const ELIGIBLE_STROKES: Cell = {
  key: "eligible-strokes",
  holes: 18,
  format: "Stroke Play",
  basis: "gross",
  closed: true,
  field: [
    { who: "Wes", index: 0, status: "withdrawn", cards: [card(18, { 1: 3, 2: 3, 3: 3 })] },
    { who: "Kit", index: 0, cards: [card(18, { 1: 3, 2: 3, ...blanks(range(15, 18)) })] },
    { who: "Bea", index: 0, cards: [card(18)] },
    { who: "Ann", index: 0, cards: [card(18, { 1: 5, 10: 3 })] },
  ],
};

/**
 * (Golf Pro case 8, Stableford) A SHORT CARD MAY WIN STANDARD STABLEFORD, AND IS COUNTED BACK. Closed. Cy
 * left the first four holes blank (zero points, Rule 21.1b) and made birdies at 5-12, pars 13-18: 24 + 12
 * = 36, the last nine 9 + 12 = 21. Dee all pars: 36, the last nine 18. Level on 36: Cy on the last nine.
 */
const ELIGIBLE_POINTS: Cell = {
  key: "eligible-stableford",
  holes: 18,
  format: "Stableford",
  basis: "net",
  closed: true,
  field: [
    { who: "Dee", index: 0, cards: [card(18)] },
    {
      who: "Cy",
      index: 0,
      cards: [card(18, { ...blanks(range(1, 4)), ...Object.fromEntries(range(5, 12).map((h) => [h, 3])) })],
    },
  ],
};

/**
 * (Golf Pro case 8, a card out) GROSS_LAST9's level pair, and Cal ten holes in, the round open: nobody has
 * won it yet, whatever the countback would say.
 */
const CARD_OUT: Cell = {
  key: "card-out",
  holes: 18,
  format: "Stroke Play",
  basis: "gross",
  status: "live",
  field: [
    { who: "Bea", index: 0, cards: [card(18)] },
    { who: "Ann", index: 0, cards: [card(18, { 1: 5, 10: 3 })] },
    { who: "Cal", index: 0, cards: [card(18, blanks(range(11, 18)))] },
  ],
};

/** (Golf Pro case 10) GROSS_LAST9's level pair, every card in, the round NOT closed: Ann, still unofficial. */
const UNOFFICIAL: Cell = {
  key: "unofficial",
  holes: 18,
  format: "Stroke Play",
  basis: "gross",
  status: "live",
  field: [
    { who: "Bea", index: 0, cards: [card(18)] },
    { who: "Ann", index: 0, cards: [card(18, { 1: 5, 10: 3 })] },
  ],
};

/**
 * (e) A 36-HOLE MEDAL. Round 1: GROSS_LAST9's cards (Ann and Bea level on 72, Ann on the last nine).
 * Round 2: Ann 72, Bea 70. Bea wins the event on 142 to 144.
 */
const TWO_ROUNDS: Cell = {
  key: "gross-36",
  holes: 18,
  format: "Stroke Play",
  basis: "gross",
  field: [
    { who: "Bea", index: 0, cards: [card(18), card(18, { 1: 3, 2: 3 })] },
    { who: "Ann", index: 0, cards: [card(18, { 1: 5, 10: 3 }), card(18)] },
  ],
};

/**
 * (Golf Pro case 5) A SEASON: the Committee said each round stands alone (`standingsOver` "season"). Week 1
 * is GROSS_LAST9's level pair (Ann on the last nine); week 2 both all fours. Week 1 is a competition of its
 * own however the season adds the weeks up: Ann alone, as the week sheet places her.
 */
const SEASON: Cell = {
  key: "season-weeks",
  holes: 18,
  format: "Stroke Play",
  basis: "gross",
  standingsOver: "season",
  field: [
    { who: "Bea", index: 0, cards: [card(18), card(18)] },
    { who: "Ann", index: 0, cards: [card(18, { 1: 5, 10: 3 }), card(18)] },
  ],
};

/**
 * (Golf Pro case 9, checks the BOARD) TWO PLAYERS LEVEL ON 144 OVER 36 HOLES.
 *
 * LOWER: Ann 74 (fives at 1, 2) then 70 (threes at 1, 2: 34 + 36); Bea 70 then 74 (fives at 1, 2: 38 + 36).
 * Ann has the lower last round. Both last rounds read 36, 24, 12, 4 over the last 9, 6, 3, 1.
 *
 * INVERTED: Ann 74 then 70 (threes at 1-3, a five at the 10th: 33 + 37); Bea 70 then 74 (fives at 1-3, a
 * three at the 10th: 39 + 35). Ann has the lower last round, Bea the lower last nine of it.
 *
 * The Golf Pro's ruling 2 (Committee Procedures 5A(6) as the Golf Pro reads it): a multi-round total is
 * counted back on the LAST ROUND'S SCORE first, then that round's last 9, 6, 3, 1. Ann both times.
 */
const LEVEL_144_LOWER: Cell = {
  key: "gross-36-level-lower-r2",
  holes: 18,
  format: "Stroke Play",
  basis: "gross",
  field: [
    { who: "Bea", index: 0, cards: [card(18, { 1: 3, 2: 3 }), card(18, { 1: 5, 2: 5 })] },
    { who: "Ann", index: 0, cards: [card(18, { 1: 5, 2: 5 }), card(18, { 1: 3, 2: 3 })] },
  ],
};
const LEVEL_144_INVERTED: Cell = {
  key: "gross-36-level-inverted",
  holes: 18,
  format: "Stroke Play",
  basis: "gross",
  field: [
    { who: "Bea", index: 0, cards: [card(18, { 1: 3, 2: 3 }), card(18, { 1: 5, 2: 5, 3: 5, 10: 3 })] },
    { who: "Ann", index: 0, cards: [card(18, { 1: 5, 2: 5 }), card(18, { 1: 3, 2: 3, 3: 3, 10: 5 })] },
  ],
};

/**
 * (#1653, the third reads) A BACK-NINE PICK-UP ON A CLOSED ONE-ROUND STANDARD STABLEFORD: the Golf Pro's case 2.
 * Both off scratch, par 4 everywhere, so a 3 is 3 points, a 4 is 2, a blank 0 (Rule 21.1b).
 *   Pat   3 at the 1st, 3 at the 10th, NO SCORE at the 17th, 4s elsewhere: 3 + 3 + 0 + 15 x 2 = 36;
 *         last nine 3 + 6 x 2 + 0 + 2 = 17.
 *   Quinn all 4s: 36; last nine 18.
 * Closed, so the cards are returned and the 17th is a 0 in the last nine too: Quinn alone, 18 to 17. The board
 * placed Quinn 1st while the round line (and the week sheet) read the blank as "cannot be read" and said Tied.
 */
const PICKUP_CLOSED: Cell = {
  key: "stableford-pickup-17-closed",
  holes: 18,
  format: "Stableford",
  basis: "net",
  closed: true,
  field: [
    { who: "Pat", index: 0, cards: [card(18, { 1: 3, 10: 3, 17: null })] },
    { who: "Quinn", index: 0, cards: [card(18)] },
  ],
};

/**
 * (#1653, `cardsReturned` on the board) TWO ROUNDS OF STANDARD STABLEFORD, LEVEL ON THE RUNNING TOTAL, ONE PLAYER
 * STILL OUT. Both off scratch. A board of several rounds ranks on the raw points (every round charged in full).
 *   Pat   round 1: 3s at 1-9 (3 points each), 4s at 10-18: 27 + 18 = 45. Round 2: 4s at 1-9, holes 10-18 not
 *         played yet: 18. Running total 63.
 *   Quinn round 1: all 4s, 36. Round 2 finished: 5s at 1-9 (1 point each), 4s at 10-18: 9 + 18 = 27. Total 63.
 * LIVE (round 2 open): Pat is still on the course, so nothing on his card can be counted back: shared for now.
 * CLOSED (the same cards, the committee closed the rounds): Pat's 10-18 are returned without a score, 0 points,
 * so Quinn is ahead on the last round, 27 to 18.
 */
const LIVE_TWO_ROUNDS_FIELD: Player[] = [
  { who: "Pat", index: 0, cards: [card(18, Object.fromEntries(range(1, 9).map((h) => [h, 3]))), card(18, blanks(range(10, 18)))] },
  { who: "Quinn", index: 0, cards: [card(18), card(18, fives(range(1, 9)))] },
];
const LIVE_TWO_ROUNDS: Cell = { key: "stableford-36-live-out", holes: 18, format: "Stableford", basis: "net", status: "live", field: LIVE_TWO_ROUNDS_FIELD };
const CLOSED_TWO_ROUNDS: Cell = { key: "stableford-36-closed-short", holes: 18, format: "Stableford", basis: "net", closed: true, field: LIVE_TWO_ROUNDS_FIELD };

const CELLS = [
  PICKUP_CLOSED,
  LIVE_TWO_ROUNDS,
  CLOSED_TWO_ROUNDS,
  CONTROL,
  GROSS_LAST9,
  GROSS_LAST6,
  NET_LAST9,
  STABLEFORD_LAST9,
  GROSS_NINE,
  NET_NINE,
  SHARED,
  PAR_STROKES,
  PAR_STROKES_LEVEL,
  MODIFIED,
  ELIGIBLE_STROKES,
  ELIGIBLE_POINTS,
  CARD_OUT,
  UNOFFICIAL,
  TWO_ROUNDS,
  SEASON,
  LEVEL_144_LOWER,
  LEVEL_144_INVERTED,
];

/**
 * A SCRAMBLE (one ball per side), gross, one round: Side A's card is GROSS_LAST9's Ann (a 5 at the 1st, a 3
 * at the 10th), Side B's all fours. Level on 72; Side A on the last nine, 35 to 36.
 */
const SCRAMBLE = { key: "scramble-gross", eventId: "", stageId: "" };

async function buildScramble() {
  const event = await makeEvent(SCRAMBLE.key, {});
  const stage = await prisma.stage.create({
    data: {
      eventId: event.id,
      position: 0,
      description: "Round 1",
      type: "Stroke Play Round",
      format: "Scramble",
      scoringBasis: "gross",
      holes: 18,
    },
  });
  const sides: Array<{ side: string; members: string[]; strokes: Hole[] }> = [
    { side: "B", members: ["Cal", "Dot"], strokes: card(18) },
    { side: "A", members: ["Ann", "Bea"], strokes: card(18, { 1: 5, 10: 3 }) },
  ];
  for (const [s, { side, members, strokes }] of sides.entries()) {
    const team = await prisma.team.create({ data: { eventId: event.id, name: `${TAG} side ${side}`, seed: s + 1 } });
    for (const [i, who] of members.entries()) {
      const p = await prisma.player.create({
        data: {
          eventId: event.id,
          name: `${TAG} ${who}`,
          email: `${TAG}.${SCRAMBLE.key}.${who}@example.invalid`.toLowerCase(),
          seed: s * 2 + i + 1,
          status: "confirmed",
          handicap: 0,
        },
      });
      await prisma.teamMember.create({ data: { teamId: team.id, playerId: p.id, position: i } });
    }
    await prisma.teamScorecard.create({
      data: { eventId: event.id, stageId: stage.id, teamId: team.id, strokes: JSON.stringify(strokes) },
    });
  }
  SCRAMBLE.eventId = event.id;
  SCRAMBLE.stageId = stage.id;
}

beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } })).id;
  const course = await prisma.course.create({
    data: {
      organizationId: orgId,
      name: `${TAG} links`,
      city: "",
      pars: JSON.stringify(PARS),
      yards: JSON.stringify(new Array(18).fill(400)),
      strokeIndex: JSON.stringify(SI),
    },
  });
  courseId = course.id;
  tee.white = (
    await prisma.tee.create({ data: { courseId, name: `${TAG} white`, courseRating: 72.0, slopeRating: 113, par: 72, position: 0 } })
  ).id;
  tee.gold = (
    await prisma.tee.create({
      data: {
        courseId,
        name: `${TAG} gold`,
        courseRating: 73.0,
        slopeRating: 113,
        par: 73,
        pars: JSON.stringify([...new Array(17).fill(4), 5]),
        position: 1,
      },
    })
  ).id;
  for (const cell of CELLS) await build(cell);
  await buildScramble();
  await buildSidesPoints();
  await buildBestTwo();
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the fixture's own facts, worked on paper", () => {
  it("the paper totals: level where a cell says level", () => {
    const totals = (c: Cell, r = 0) => c.field.map((p) => sum(p.cards[r]));
    expect(totals(GROSS_LAST9).slice(0, 2)).toEqual([72, 72]);
    expect(GROSS_LAST9.field.slice(0, 2).map((p) => last(p.cards[0], 9))).toEqual([36, 35]);
    expect(totals(GROSS_LAST6)).toEqual([72, 72]);
    expect(GROSS_LAST6.field.map((p) => [last(p.cards[0], 9), last(p.cards[0], 6)])).toEqual([[36, 24], [36, 23]]);
    expect(totals(NET_LAST9)).toEqual([84, 82]);
    expect(totals(GROSS_NINE)).toEqual([36, 36]);
    expect(totals(NET_NINE)).toEqual([44, 42]);
    expect(totals(PAR_STROKES)).toEqual([82, 84]);
    expect(totals(PAR_STROKES_LEVEL)).toEqual([82, 85]);
    expect(PAR_STROKES_LEVEL.field.map((p) => last(p.cards[0], 9))).toEqual([40, 41]);
    expect(totals(ELIGIBLE_STROKES)).toEqual([69, 54, 72, 72]);
    expect(totals(LEVEL_144_LOWER, 0).map((t, i) => t + totals(LEVEL_144_LOWER, 1)[i])).toEqual([144, 144]);
    expect(totals(LEVEL_144_LOWER, 1)).toEqual([74, 70]);
    expect(LEVEL_144_LOWER.field.map((p) => last(p.cards[1], 9))).toEqual([36, 36]);
    expect(totals(LEVEL_144_INVERTED, 0).map((t, i) => t + totals(LEVEL_144_INVERTED, 1)[i])).toEqual([144, 144]);
    expect(totals(LEVEL_144_INVERTED, 1)).toEqual([74, 70]);
    expect(LEVEL_144_INVERTED.field.map((p) => last(p.cards[1], 9))).toEqual([35, 37]);
  });

  it("each player plays off the handicap worked by hand (index halved for a nine; +1 for the par-73 golds)", async () => {
    const hcp = async (key: string, who: string) => {
      const b = built.get(key)!;
      return (await loadEventState(b.eventId))!.strokeHandicapFor(b.idOf[who], b.stageIds[0]);
    };
    expect([await hcp(NET_LAST9.key, "Ann"), await hcp(NET_LAST9.key, "Bea")]).toEqual([11, 13]);
    expect([await hcp(NET_NINE.key, "Ann"), await hcp(NET_NINE.key, "Bea")]).toEqual([6, 8]);
    expect([await hcp(PAR_STROKES.key, "Ann"), await hcp(PAR_STROKES.key, "Bea")]).toEqual([11, 14]);
    expect([await hcp(PAR_STROKES_LEVEL.key, "Ann"), await hcp(PAR_STROKES_LEVEL.key, "Bea")]).toEqual([11, 14]);
  });
});

describe("(g) CONTROL: a clear winner by two strokes", () => {
  it("the board and the round line both name Ann alone", async () => {
    expect(await boardFirst(CONTROL.key)).toEqual(named("Ann"));
    expect(await roundWinners(CONTROL.key)).toEqual(named("Ann"));
  });
});

describe("RULING 3: a tie the countback cannot break is shared, by both readers", () => {
  it("identical 72s: the board places both 1st", async () => {
    expect(await boardFirst(SHARED.key)).toEqual(named("Ann", "Bea"));
  });
  it("and the round line names both, on the same score", async () => {
    expect(await roundWinners(SHARED.key)).toEqual(await boardFirst(SHARED.key));
    const outcome = await outcomeOf(SHARED.key);
    expect(outcome?.kind === "stroke" ? outcome.winners.map((w) => w.score) : []).toEqual(["72", "72"]);
  });
});

/**
 * A ONE-ROUND EVENT, LEVEL ON THE SCORE, SEPARATED BY THE COUNTBACK. The board places Ann 1st alone; the
 * round line names Ann alone (Ruling 1: a one-round event's round winner IS the event's winner, and an
 * event names one winner where its own tie rule separated them).
 */
const SEPARATED: Array<{ cell: Cell; how: string }> = [
  { cell: GROSS_LAST9, how: "gross 18, last nine 35 to 36" },
  { cell: GROSS_LAST6, how: "gross 18, level through nine, last six 23 to 24" },
  { cell: NET_LAST9, how: "net 18 by fractions, last nine 35.5 to 36.5" },
  { cell: STABLEFORD_LAST9, how: "Stableford 18, last nine 19 points to 18" },
  { cell: GROSS_NINE, how: "gross 9, last six 23 to 24" },
  { cell: NET_NINE, how: "net 9 by fractions, last six 23 to 23.67" },
];

describe("a one-round event separated by countback: the board's winner", () => {
  for (const { cell, how } of SEPARATED) {
    it(`${how}: the board places Ann 1st alone`, async () => {
      expect(await boardFirst(cell.key)).toEqual(named("Ann"));
    });
  }
});

/** FC1, found 8 Dec 2026 as six `it.fails` cells (draft #1638); fixed by Ruling 1. */
describe("RULING 1 (FC1): the round line names the board's winner", () => {
  for (const { cell, how } of SEPARATED) {
    it(`${how}: the round line names Ann alone, as the board does`, async () => {
      expect(await roundWinners(cell.key)).toEqual(await boardFirst(cell.key));
    });
  }
});

describe("(d) net with strokes for the pars: one figure in every reader", () => {
  it("the board's net is 71 for Ann and 70 for Bea, and Bea is 1st", async () => {
    const board = (await liveBoard(built.get(PAR_STROKES.key)!.eventId))!;
    const rows = reportStandings(board).rows;
    const net = (who: string) => rows.find((r) => r.name === `${TAG} ${who}`)?.net;
    expect([net("Ann"), net("Bea")]).toEqual([71, 70]);
    expect(await boardFirst(PAR_STROKES.key)).toEqual(named("Bea"));
  });

  it("the round line names Bea on the board's figure, 70 net", async () => {
    const outcome = await outcomeOf(PAR_STROKES.key);
    expect(outcome?.kind).toBe("stroke");
    if (outcome?.kind !== "stroke") return;
    expect(outcome.winners).toEqual([{ name: `${TAG} Bea`, score: "70" }]);
    expect(outcome.unit).toBe("net");
  });
});

describe("RULING 4: level on 71 net with par strokes, counted back on the handicap played off (14, not 13)", () => {
  it("the board's net is 71 for both, and Bea is 1st alone (34 to 34.5 on the last nine)", async () => {
    const board = (await liveBoard(built.get(PAR_STROKES_LEVEL.key)!.eventId))!;
    const rows = reportStandings(board).rows;
    const net = (who: string) => rows.find((r) => r.name === `${TAG} ${who}`)?.net;
    expect([net("Ann"), net("Bea")]).toEqual([71, 71]);
    expect(await boardFirst(PAR_STROKES_LEVEL.key)).toEqual(named("Bea"));
  });
  it("the round line names Bea alone, as the board does", async () => {
    expect(await roundWinners(PAR_STROKES_LEVEL.key)).toEqual(named("Bea"));
  });
});

describe("RULING 4: Modified Stableford counts back on its own table", () => {
  it("the board places Ann 1st alone (+1 each, the last nine +1 to 0)", async () => {
    expect(await boardFirst(MODIFIED.key)).toEqual(named("Ann"));
  });
  it("the round line names Ann alone on +1 (the standard table would name Bea)", async () => {
    const outcome = await outcomeOf(MODIFIED.key);
    expect(outcome?.kind).toBe("stroke");
    if (outcome?.kind !== "stroke") return;
    expect(outcome.winners).toEqual([{ name: `${TAG} Ann`, score: "1" }]);
  });
});

describe("RULING 5: who may win is asked first, then the countback", () => {
  it("strokes, closed: the withdrawn 69 and the fourteen-hole card are passed over; Ann alone on the countback", async () => {
    expect(await boardFirst(ELIGIBLE_STROKES.key)).toEqual(named("Ann"));
    expect(await roundWinners(ELIGIBLE_STROKES.key)).toEqual(named("Ann"));
  });
  it("standard Stableford, closed: the short card is level on 36 and ahead on the last nine, so Cy alone", async () => {
    expect(await roundWinners(ELIGIBLE_POINTS.key)).toEqual(named("Cy"));
    expect(await boardFirst(ELIGIBLE_POINTS.key)).toEqual(named("Cy"));
  });
  it("a card still out and the round open: no winner yet, whatever the countback would say", async () => {
    const outcome = await outcomeOf(CARD_OUT.key);
    expect(outcome?.kind, JSON.stringify(outcome)).toBe("pending");
  });
});

describe("case 10: every card in and the round not closed", () => {
  it("names the countback's one winner, still unofficial", async () => {
    const outcome = await outcomeOf(UNOFFICIAL.key);
    expect(outcome?.kind).toBe("stroke");
    if (outcome?.kind !== "stroke") return;
    expect(outcome.winners.map((w) => w.name)).toEqual(named("Ann"));
    expect(outcome.unofficial).toBe(true);
  });
});

describe("RULING 2: a round inside a 36-hole medal is a leg, and a leg shares", () => {
  it("the board places Bea 1st on the 36 holes (142 to 144)", async () => {
    expect(await boardFirst(TWO_ROUNDS.key)).toEqual(named("Bea"));
  });

  it("round 1 (level on 72, Ann ahead on the last nine) is shared: both named, nobody counted back", async () => {
    expect(await roundWinners(TWO_ROUNDS.key, 0)).toEqual(named("Ann", "Bea"));
  });

  it("round 2 names Bea alone, 70", async () => {
    expect(await roundWinners(TWO_ROUNDS.key, 1)).toEqual(named("Bea"));
  });
});

describe("case 5: a season's week is a competition of its own", () => {
  it("week 1 (level on 72, Ann on the last nine): the week sheet places Ann 1st alone", async () => {
    const b = built.get(SEASON.key)!;
    const week = await weekViewFor(b.eventId, b.stageIds[0]);
    expect(week?.results.filter((r) => r.position === 1).map((r) => r.name).sort()).toEqual(named("Ann"));
  });
  it("and the round line names Ann alone, as the week sheet does", async () => {
    expect(await roundWinners(SEASON.key, 0)).toEqual(named("Ann"));
  });
});

describe("a round played by sides follows the same rulings against the team board", () => {
  it("the team board places Side A 1st alone (72 each, the last nine 35 to 36)", async () => {
    const rows = await teamStandings(SCRAMBLE.eventId, SCRAMBLE.stageId, "Scramble", PARS, SI, "gross");
    expect(rows.filter((r) => r.place === 1).map((r) => r.name)).toEqual([`${TAG} side A`]);
  });
  it("and the round line names Side A alone", async () => {
    const state = (await loadEventState(SCRAMBLE.eventId))!;
    const outcome = (await roundOutcomesFor(state))[0].outcome;
    expect(outcome.kind).toBe("team");
    if (outcome.kind !== "team") return;
    expect(outcome.winners.map((w) => w.name)).toEqual([`${TAG} side A`]);
  });
});

/**
 * A CLOSED TEAM STABLEFORD ROUND, A BACK-NINE BLANK (#1653 merge-gate measurement: the sides).
 * The round line reads cards as RETURNED once the stage is closed; the team board must name the same winner.
 *
 * The working, from the Rules of Golf (Rule 21.1b: a hole with no score is no points; Committee Procedures 5A(6):
 * the countback on the last 9, 6, 3, 1). Par 4 everywhere, off scratch (a Scramble side of two scratch players),
 * so a 3 is 3 points, a 4 is 2, a blank 0.
 *   Side P  3 at the 1st, 3 at the 10th, NO SCORE at the 17th, 4s elsewhere:
 *           3 + 3 + 0 + 15 x 2 = 36; last 9 = 3 + 6 x 2 + 0 + 2 = 17.
 *   Side Q  all 4s: 36; last 9 = 18.
 * Level on 36; cards returned (closed), so the 17th is 0 in the last nine too: Q 18 to 17, Q alone.
 * Asserted here: the two readers agree (the same sides 1st), and Q alone is the paper answer.
 */
type SidesPointsFixture = {
  key: string;
  status: string;
  closed: boolean;
  eventId: string;
  stageId: string;
  /** The round's basis: "stableford" unless said ("gross" for the strokes control). */
  basis?: "stableford" | "gross";
  /** Side P's and side Q's cards, when not the cell above's. */
  p?: Hole[];
  q?: Hole[];
};
const SIDES_POINTS: SidesPointsFixture = { key: "sides-stableford-blank", status: "completed", closed: true, eventId: "", stageId: "" };
/** The same cards, the event live and the round closed: the stage's own closing is enough to return the cards. */
const SIDES_POINTS_CLOSED_LIVE: SidesPointsFixture = { key: "sides-stableford-blank-closed-live", status: "live", closed: true, eventId: "", stageId: "" };
/** The CONTROL: the same cards, the event live and the round still open, so the 17th may be a hole not yet played. */
const SIDES_POINTS_OPEN: SidesPointsFixture = { key: "sides-stableford-blank-open", status: "live", closed: false, eventId: "", stageId: "" };

/**
 * B65 FOR SIDES (9 Dec 2026): WHO MAY WIN A ROUND PLAYED BY SIDES. The round line kept only a side with every hole
 * (`played >= sideHoles`, since #842), so on standard Stableford a side with a pick-up was left off the line while
 * the team board placed it. Worked from the Rules, by hand, on the same course (par 4s, scratch Scramble sides, so a
 * 3 is 3 points, a 4 is 2, a blank 0; strokes: the total of the holes, Rule 3.3a):
 *
 *   SIDES_38_BLANK, standard Stableford, closed, event completed
 *     Side P  3s at the 1st, 2nd, 10th and 11th, NO SCORE at the 17th, 4s elsewhere:
 *             4 x 3 + 13 x 2 + 0 = 12 + 26 + 0 = 38.
 *     Side Q  all 4s: 18 x 2 = 36.
 *     A blank is 0 points and the card stands (Rule 21.1b; a side takes its form of play's scoring, Rule 23.2):
 *     P 38 beats Q 36 by two, no countback asked. P alone, on the board and the line.
 *
 *   SIDES_36_BLANK_FRONT, standard Stableford, closed, event completed
 *     Side P  NO SCORE at the 2nd, 3s at the 1st and 10th, 4s elsewhere:
 *             front 3 + 0 + 7 x 2 = 17; back 3 + 8 x 2 = 19; total 36.
 *     Side Q  all 4s: 36; last nine 18.
 *     Level on 36; the countback's last nine, 19 to 18 (Committee Procedures 5A(6)). P alone.
 *
 *   SIDES_STROKES_SHORT, gross strokes, closed, event completed (the CONTROL: the reading kept)
 *     Side P  3s at the 1st, 2nd and 10th, NO SCORE at the 17th, 4s elsewhere: 3 x 3 + 14 x 4 = 65 over SEVENTEEN
 *             holes (3 under the 68 par of the seventeen).
 *     Side Q  a 3 at the 1st, 4s elsewhere: 3 + 17 x 4 = 71 over eighteen.
 *     A side must hole out at every hole (Rule 3.3c); seventeen holes are no score for the round, however few
 *     strokes they hold. Q alone, 71 gross; P is not named.
 */
const SIDES_38_BLANK: SidesPointsFixture = {
  key: "sides-stableford-38-blank",
  status: "completed",
  closed: true,
  eventId: "",
  stageId: "",
  p: card(18, { 1: 3, 2: 3, 10: 3, 11: 3, 17: null }),
};
const SIDES_36_BLANK_FRONT: SidesPointsFixture = {
  key: "sides-stableford-36-blank-front",
  status: "completed",
  closed: true,
  eventId: "",
  stageId: "",
  p: card(18, { 1: 3, 2: null, 10: 3 }),
};
const SIDES_STROKES_SHORT: SidesPointsFixture = {
  key: "sides-strokes-short",
  status: "completed",
  closed: true,
  eventId: "",
  stageId: "",
  basis: "gross",
  p: card(18, { 1: 3, 2: 3, 10: 3, 17: null }),
  q: card(18, { 1: 3 }),
};
/** The live CONTROL for the board: the same cards, the event live and the round still open (the 17th may be unplayed). */
const SIDES_STROKES_SHORT_OPEN: SidesPointsFixture = { ...SIDES_STROKES_SHORT, key: "sides-strokes-short-open", status: "live", closed: false };

async function buildSidesPoints() {
  for (const fx of [SIDES_POINTS, SIDES_POINTS_CLOSED_LIVE, SIDES_POINTS_OPEN, SIDES_38_BLANK, SIDES_36_BLANK_FRONT, SIDES_STROKES_SHORT, SIDES_STROKES_SHORT_OPEN]) {
    await buildSidesPointsOne(fx);
  }
}

async function buildSidesPointsOne(fx: SidesPointsFixture) {
  const event = await makeEvent(fx.key, { status: fx.status });
  const stage = await prisma.stage.create({
    data: {
      eventId: event.id,
      position: 0,
      description: "Round 1",
      type: "Stroke Play Round",
      format: "Scramble",
      scoringBasis: fx.basis ?? "stableford",
      handicapAllowance: 100,
      holes: 18,
      closedAt: fx.closed ? new Date() : null,
    },
  });
  const sides: Array<{ side: string; members: string[]; strokes: Hole[] }> = [
    { side: "Q", members: ["Cal", "Dot"], strokes: fx.q ?? card(18) },
    { side: "P", members: ["Ann", "Bea"], strokes: fx.p ?? card(18, { 1: 3, 10: 3, 17: null }) },
  ];
  for (const [s, { side, members, strokes }] of sides.entries()) {
    const team = await prisma.team.create({ data: { eventId: event.id, name: `${TAG} pts side ${side}`, seed: s + 1 } });
    for (const [i, who] of members.entries()) {
      const p = await prisma.player.create({
        data: {
          eventId: event.id,
          name: `${TAG} ${who} pts`,
          email: `${TAG}.${fx.key}.${who}@example.invalid`.toLowerCase(),
          seed: s * 2 + i + 1,
          status: "confirmed",
          handicap: 0,
        },
      });
      await prisma.teamMember.create({ data: { teamId: team.id, playerId: p.id, position: i } });
    }
    await prisma.teamScorecard.create({
      data: { eventId: event.id, stageId: stage.id, teamId: team.id, strokes: JSON.stringify(strokes) },
    });
  }
  fx.eventId = event.id;
  fx.stageId = stage.id;
}

describe("a closed team Stableford round with a back-nine blank: the team board and the round line agree", () => {
  const pts = (h: Hole[]) => h.map((s) => (s == null ? 0 : Math.max(0, 6 - s)));
  const p = card(18, { 1: 3, 10: 3, 17: null });
  const q = card(18);

  it("the paper: 36 each, last nines 17 and 18 (the blank 0)", () => {
    expect([sum(pts(p)), sum(pts(q))]).toEqual([36, 36]);
    expect([last(pts(p), 9), last(pts(q), 9)]).toEqual([17, 18]);
  });

  it("the team board and the round line name the same side(s) 1st", async () => {
    const rows = await teamStandings(SIDES_POINTS.eventId, SIDES_POINTS.stageId, "Scramble", PARS, SI, "stableford");
    const boardFirst1 = rows.filter((r) => r.place === 1).map((r) => r.name).sort();
    const state = (await loadEventState(SIDES_POINTS.eventId))!;
    const outcome = (await roundOutcomesFor(state))[0].outcome;
    expect(outcome.kind).toBe("team");
    if (outcome.kind !== "team") return;
    const lineFirst = outcome.winners.map((w) => w.name).sort();
    expect({ board: boardFirst1, line: lineFirst }).toEqual({ board: lineFirst, line: lineFirst });
  });

  // P's blank stands (B65 for sides), so P enters the line level on 36 and Q is named on the board's countback,
  // not because P was dropped: with `teams.ts` back on the open reading the board shares and this goes red.
  it("and the round line names the paper's answer: P enters on 36 and Q alone wins, 18 to 17 on the last nine", async () => {
    const state = (await loadEventState(SIDES_POINTS.eventId))!;
    const outcome = (await roundOutcomesFor(state))[0].outcome;
    expect(outcome.kind).toBe("team");
    if (outcome.kind !== "team") return;
    expect(outcome.winners.map((w) => w.name)).toEqual([`${TAG} pts side Q`]);
  });

  const boardFirst = async (fx: SidesPointsFixture) =>
    (await teamStandings(fx.eventId, fx.stageId, "Scramble", PARS, SI, "stableford"))
      .filter((r) => r.place === 1)
      .map((r) => r.name)
      .sort();

  it("the team board places Q alone on the round's own closing, the event still live", async () => {
    expect(await boardFirst(SIDES_POINTS_CLOSED_LIVE)).toEqual([`${TAG} pts side Q`]);
  });

  it("CONTROL, the round still open: the team board shares (the 17th may be unplayed) and the line waits for the side out", async () => {
    expect(await boardFirst(SIDES_POINTS_OPEN)).toEqual([`${TAG} pts side P`, `${TAG} pts side Q`]);
    const state = (await loadEventState(SIDES_POINTS_OPEN.eventId))!;
    expect((await roundOutcomesFor(state))[0].outcome.kind).toBe("pending");
  });
});

describe("B65 for sides: a side's blank on standard Stableford stands, on strokes it does not", () => {
  const pts = (h: Hole[]) => h.map((s) => (s == null ? 0 : Math.max(0, 6 - s)));
  const sideBoardFirst = async (fx: SidesPointsFixture) =>
    (await teamStandings(fx.eventId, fx.stageId, "Scramble", PARS, SI, fx.basis ?? "stableford"))
      .filter((r) => r.place === 1)
      .map((r) => r.name)
      .sort();
  const sideLine = async (fx: SidesPointsFixture) => {
    const state = (await loadEventState(fx.eventId))!;
    const outcome = (await roundOutcomesFor(state))[0].outcome;
    if (outcome.kind !== "team") throw new Error(`${fx.key}: the round line is ${outcome.kind}, not a side's win`);
    return { names: outcome.winners.map((w) => w.name).sort(), scores: outcome.winners.map((w) => w.score) };
  };

  it("the paper: P 38 with the 17th blank, Q 36; P 36 with the 2nd blank (last nine 19), Q 36 (18); P 65 over 17 holes, Q 71", () => {
    expect([sum(pts(SIDES_38_BLANK.p!)), sum(pts(card(18)))]).toEqual([38, 36]);
    expect([sum(pts(SIDES_36_BLANK_FRONT.p!)), last(pts(SIDES_36_BLANK_FRONT.p!), 9), last(pts(card(18)), 9)]).toEqual([36, 19, 18]);
    expect([sum(SIDES_STROKES_SHORT.p!), SIDES_STROKES_SHORT.p!.filter((s) => s != null).length, sum(SIDES_STROKES_SHORT.q!)]).toEqual([65, 17, 71]);
  });

  it("38 with a pick-up beats 36: the team board places P 1st alone", async () => {
    expect(await sideBoardFirst(SIDES_38_BLANK)).toEqual([`${TAG} pts side P`]);
  });
  it("and the round line names P alone on 38 pts, never Q on 36", async () => {
    expect(await sideLine(SIDES_38_BLANK)).toEqual({ names: [`${TAG} pts side P`], scores: ["38 pts"] });
  });

  it("36 with a front-nine pick-up, 19 to 18 on the last nine: the board places P 1st alone", async () => {
    expect(await sideBoardFirst(SIDES_36_BLANK_FRONT)).toEqual([`${TAG} pts side P`]);
  });
  it("and the round line names P alone on the countback", async () => {
    expect(await sideLine(SIDES_36_BLANK_FRONT)).toEqual({ names: [`${TAG} pts side P`], scores: ["36 pts"] });
  });

  it("CONTROL, gross strokes: a side with an unfinished hole has no score, so the round line names Q alone on 71", async () => {
    expect(await sideLine(SIDES_STROKES_SHORT)).toEqual({ names: [`${TAG} pts side Q`], scores: ["71 gross"] });
  });
});

/**
 * A CLOSED STROKE ROUND GIVES A SIDE WITH NO SCORE NO PLACE ON THE TEAM BOARD (9 Dec 2026; QA gate on #1682, Fable's
 * read of the same day). The board ordered SIDES_STROKES_SHORT on to-par over the holes played, so P (65 over seventeen
 * holes, 68 par: -3) was placed 1st while the round line named Q on 71 (-1 over eighteen: 3 + 17 x 4 = 71, par 72).
 * A side must hole out at every hole or it has no score for the round (Rule 3.3c; a four-ball side, Rule 23.2b), so
 * once the cards are in P has no place, beneath the placed sides, and Q is 1st alone, on the board and the line.
 * While the round is open the seventeenth may simply be unplayed, so P keeps its provisional place, thru 17, -3 to -1.
 *
 * BEST TWO OF THREE, ON STROKES: A HOLE WITH ONE BALL IS NOT COMPLETE FOR THE SIDE. "Best Ball", sides of three,
 * the round counting two balls (`Stage.countBest` 2), gross, scratch, par 4s (a side's par is 8 a hole, 144):
 *   Side P  Ann 3 at the 1st, 4s elsewhere; Bea 4s at 1-17, NO SCORE at the 18th; Cy 5s at 1-17, NO SCORE at the 18th.
 *           Holes 1-17, the best two: 3 + 4 = 7, then 16 x (4 + 4) = 128: 135 over seventeen holes (par 136, -1).
 *           The 18th: Ann's 4 alone, ONE ball where the round counts two, so the side has no score there.
 *   Side Q  Dot, Eve 4s everywhere, Fay 5s everywhere: 18 x (4 + 4) = 144, level par.
 * P did not complete the 18th, so P has no score for the round: Q alone, 144 gross, on the board and the line. Read
 * the old way (any ball holed = a complete hole) P had eighteen holes on 139 (135 + Ann's 4) and was named on the line,
 * 139 to 144, and placed 1st on the board (-1 to E). P has still BEGUN eighteen holes (`played`, the thru); it has
 * COMPLETED seventeen (`complete`), and only the closed card asks that.
 *
 * BEGUN IS NOT COMPLETE (QA gate and Fable on #1686, 9 Dec 2026). The same Q, against a side Y whose partners are
 * entering their own cards, so for a while only one ball is in on each hole:
 *   BEST_TWO_LIVE (round open)  Y  Ann 3 at the 1st, 4s at 2-6, nothing after; Bea and Cy nothing yet.
 *           Y has begun six holes and completed none. Its to-par is charged par only for the balls that counted:
 *           3 + 5 x 4 = 23 against 6 x 4 = 24, -1. So Y shows thru 6 and its place on -1 (1st, Q 2nd on E), and the
 *           round line waits: "1 side still on the course". Y is on the course; it has not "not started".
 *   BEST_TWO_CLOSED_SHORT (closed)  Y  holes 1-6 as above (Ann alone), holes 7-18 Ann 4, Bea 4, Cy 5 (two balls, 8).
 *           Begun 18, complete 12. Y has no score for the round: no place, not named; Q alone, 144 gross. Read on
 *           the thru, Y would be placed 1st on 23 + 12 x 8 = 119 against a par of 24 + 96 = 120, -1, and named on 119.
 *   BEST_TWO_CONTROL (closed)  Y  Ann 3 at the 1st and 4s, Bea 4s, Cy 5s: every hole two balls, 7 + 17 x 8 = 143.
 *           Complete 18: Y is placed 1st on -1 and named on 143 gross, Q 2nd on 144.
 */
type BestTwoSide = { side: string; players: Array<{ who: string; strokes: Hole[] }> };
type BestTwoFixture = { key: string; status: string; closed: boolean; sides: BestTwoSide[]; eventId: string; stageId: string };
const fivesEverywhere = (): Hole[] => Array.from({ length: 18 }, () => 5);
const BEST_TWO_SIDES: BestTwoSide[] = [
  {
    side: "Q",
    players: [
      { who: "Dot", strokes: card(18) },
      { who: "Eve", strokes: card(18) },
      { who: "Fay", strokes: Array.from({ length: 18 }, () => 5) },
    ],
  },
  {
    side: "P",
    players: [
      { who: "Ann", strokes: card(18, { 1: 3 }) },
      { who: "Bea", strokes: card(18, { 18: null }) },
      { who: "Cy", strokes: [...Array.from({ length: 17 }, () => 5), null] },
    ],
  },
];
/** The same side Q, 144 level par, in every best-two cell. */
const SIDE_Q = BEST_TWO_SIDES[0];
/** Y's holes 1-6 with Ann's ball alone: a 3, then 4s; null from the 7th unless `rest` fills them. */
const annAloneThenRest = (rest: (h: number) => Hole): Hole[] =>
  Array.from({ length: 18 }, (_, i) => (i === 0 ? 3 : i < 6 ? 4 : rest(i + 1)));
const fromSeventh = (v: number): Hole[] => Array.from({ length: 18 }, (_, i) => (i < 6 ? null : v));
const BEST_TWO: BestTwoFixture = { key: "sides-best-two-one-ball", status: "completed", closed: true, sides: BEST_TWO_SIDES, eventId: "", stageId: "" };
const BEST_TWO_LIVE: BestTwoFixture = {
  key: "sides-best-two-live",
  status: "live",
  closed: false,
  sides: [
    SIDE_Q,
    {
      side: "Y",
      players: [
        { who: "Ann", strokes: annAloneThenRest(() => null) },
        { who: "Bea", strokes: new Array(18).fill(null) },
        { who: "Cy", strokes: new Array(18).fill(null) },
      ],
    },
  ],
  eventId: "",
  stageId: "",
};
const BEST_TWO_CLOSED_SHORT: BestTwoFixture = {
  key: "sides-best-two-closed-short",
  status: "completed",
  closed: true,
  sides: [
    SIDE_Q,
    {
      side: "Y",
      players: [
        { who: "Ann", strokes: annAloneThenRest(() => 4) },
        { who: "Bea", strokes: fromSeventh(4) },
        { who: "Cy", strokes: fromSeventh(5) },
      ],
    },
  ],
  eventId: "",
  stageId: "",
};
const BEST_TWO_CONTROL: BestTwoFixture = {
  key: "sides-best-two-control",
  status: "completed",
  closed: true,
  sides: [
    SIDE_Q,
    {
      side: "Y",
      players: [
        { who: "Ann", strokes: card(18, { 1: 3 }) },
        { who: "Bea", strokes: card(18) },
        { who: "Cy", strokes: fivesEverywhere() },
      ],
    },
  ],
  eventId: "",
  stageId: "",
};

async function buildBestTwo() {
  for (const fx of [BEST_TWO, BEST_TWO_LIVE, BEST_TWO_CLOSED_SHORT, BEST_TWO_CONTROL]) await buildBestTwoOne(fx);
}

async function buildBestTwoOne(fx: BestTwoFixture) {
  const event = await makeEvent(fx.key, { status: fx.status });
  const stage = await prisma.stage.create({
    data: {
      eventId: event.id,
      position: 0,
      description: "Round 1",
      type: "Stroke Play Round",
      format: "Best Ball",
      scoringBasis: "gross",
      handicapAllowance: 100,
      countBest: 2,
      holes: 18,
      closedAt: fx.closed ? new Date() : null,
    },
  });
  for (const [s, { side, players }] of fx.sides.entries()) {
    const team = await prisma.team.create({ data: { eventId: event.id, name: `${TAG} best-two side ${side}`, seed: s + 1 } });
    for (const [i, { who, strokes }] of players.entries()) {
      const p = await prisma.player.create({
        data: {
          eventId: event.id,
          name: `${TAG} ${who} best-two`,
          email: `${TAG}.${fx.key}.${who}@example.invalid`.toLowerCase(),
          seed: s * 3 + i + 1,
          status: "confirmed",
          handicap: 0,
        },
      });
      await prisma.teamMember.create({ data: { teamId: team.id, playerId: p.id, position: i } });
      await prisma.teamScorecard.create({
        data: { eventId: event.id, stageId: stage.id, teamId: team.id, playerId: p.id, strokes: JSON.stringify(strokes) },
      });
    }
  }
  fx.eventId = event.id;
  fx.stageId = stage.id;
}

describe("a side with no score for a closed stroke round has no place on the team board, as on the round line", () => {
  const board = (fx: SidesPointsFixture) => teamStandings(fx.eventId, fx.stageId, "Scramble", PARS, SI, "gross");
  const row = async (fx: SidesPointsFixture, side: string) => (await board(fx)).find((r) => r.name === `${TAG} pts side ${side}`)!;

  it("the paper: P 65 over seventeen holes (-3 on 68), Q 71 over eighteen (-1 on 72)", () => {
    const p = SIDES_STROKES_SHORT.p!;
    const q = SIDES_STROKES_SHORT.q!;
    expect([sum(p), p.filter((s) => s != null).length, sum(p) - 4 * 17]).toEqual([65, 17, -3]);
    expect([sum(q), q.length, sum(q) - 72]).toEqual([71, 18, -1]);
  });

  it("closed, gross: the board places Q 1st alone, and P (thru 17) has no place, beneath Q", async () => {
    const rows = await board(SIDES_STROKES_SHORT);
    expect(rows.map((r) => [r.name, r.place, r.played])).toEqual([
      [`${TAG} pts side Q`, 1, 18],
      [`${TAG} pts side P`, null, 17],
    ]);
    expect((await row(SIDES_STROKES_SHORT, "P")).ranked).toBe(false);
  });

  it("and the round line names the same side the board places 1st: Q on 71, never P", async () => {
    const state = (await loadEventState(SIDES_STROKES_SHORT.eventId))!;
    const outcome = (await roundOutcomesFor(state))[0].outcome;
    if (outcome.kind !== "team") throw new Error(`the round line is ${outcome.kind}`);
    const boardFirstNames = (await board(SIDES_STROKES_SHORT)).filter((r) => r.place === 1).map((r) => r.name);
    expect(outcome.winners.map((w) => w.name)).toEqual(boardFirstNames);
  });

  it("CONTROL, the round open: P keeps its provisional place, 1st thru 17 on -3, Q 2nd on -1; the line waits", async () => {
    const rows = await board(SIDES_STROKES_SHORT_OPEN);
    expect(rows.map((r) => [r.name, r.place, r.played, r.toPar])).toEqual([
      [`${TAG} pts side P`, 1, 17, -3],
      [`${TAG} pts side Q`, 2, 18, -1],
    ]);
    const state = (await loadEventState(SIDES_STROKES_SHORT_OPEN.eventId))!;
    const outcome = (await roundOutcomesFor(state))[0].outcome;
    expect(outcome).toMatchObject({ kind: "pending", note: "1 side still on the course" });
  });
});

describe("best two balls on strokes: a hole with one ball holed is begun, not complete, for the side", () => {
  const board = (fx: BestTwoFixture) => teamStandings(fx.eventId, fx.stageId, "Best Ball", PARS, SI, "gross", 100, null, 2);
  const lineOf = async (fx: BestTwoFixture) => (await roundOutcomesFor((await loadEventState(fx.eventId))!))[0].outcome;
  const lineNames = async (fx: BestTwoFixture) => {
    const outcome = await lineOf(fx);
    if (outcome.kind !== "team") throw new Error(`${fx.key}: the round line is ${outcome.kind}`);
    return { names: outcome.winners.map((w) => w.name), scores: outcome.winners.map((w) => w.score) };
  };
  const side = (s: string) => `${TAG} best-two side ${s}`;
  /** The paper: per hole, the two best balls added, or null where fewer than two were holed; and the balls begun. */
  const best2 = (players: BestTwoSide["players"], hole: number) => {
    const balls = players.map((p) => p.strokes[hole]).filter((s): s is number => s != null).sort((a, b) => a - b);
    return balls.length >= 2 ? balls[0] + balls[1] : null;
  };
  const begun = (players: BestTwoSide["players"]) => range(0, 17).filter((h) => players.some((p) => p.strokes[h] != null)).length;
  const completeHoles = (players: BestTwoSide["players"]) => range(0, 17).filter((h) => best2(players, h) != null).length;

  it("the paper: P 135 over seventeen complete holes, the 18th one ball; Q 144 over eighteen", () => {
    const [q, p] = BEST_TWO_SIDES.map((s) => s.players);
    const pHoles = range(0, 17).map((h) => best2(p, h));
    const qHoles = range(0, 17).map((h) => best2(q, h));
    expect([pHoles.filter((h) => h != null).length, sum(pHoles), pHoles[17]]).toEqual([17, 135, null]);
    expect([qHoles.filter((h) => h != null).length, sum(qHoles)]).toEqual([18, 144]);
  });

  it("the paper: Y live begun 6, complete 0 (23 on a par of 24); Y closed-short begun 18, complete 12; the control 143", () => {
    const y = (fx: BestTwoFixture) => fx.sides[1].players;
    expect([begun(y(BEST_TWO_LIVE)), completeHoles(y(BEST_TWO_LIVE)), sum(y(BEST_TWO_LIVE)[0].strokes)]).toEqual([6, 0, 23]);
    expect([begun(y(BEST_TWO_CLOSED_SHORT)), completeHoles(y(BEST_TWO_CLOSED_SHORT))]).toEqual([18, 12]);
    expect(sum(range(0, 17).map((h) => best2(y(BEST_TWO_CONTROL), h)))).toBe(143);
  });

  it("closed: P has begun 18 holes but completed 17, so P has no place and Q is 1st alone", async () => {
    const rows = await board(BEST_TWO);
    expect(rows.map((r) => [r.name, r.place, r.played, r.complete])).toEqual([
      [side("Q"), 1, 18, 18],
      [side("P"), null, 18, 17],
    ]);
  });

  it("and the round line names Q alone on 144 gross, never P on a total one ball short", async () => {
    expect(await lineNames(BEST_TWO)).toEqual({ names: [side("Q")], scores: ["144 gross"] });
  });

  // `played` is what the live board's thru, the player's home ("Thru N", never "not started": me/page.tsx reads
  // `played > 0`) and the round line's still-out count read; with it narrowed to complete holes, Y read as never begun.
  it("LIVE: a lone partner's six balls are a side on the course: thru 6, placed on -1, Q 2nd on E", async () => {
    const rows = await board(BEST_TWO_LIVE);
    expect(rows.map((r) => [r.name, r.place, r.played, r.complete, r.toPar])).toEqual([
      [side("Y"), 1, 6, 0, -1],
      [side("Q"), 2, 18, 18, 0],
    ]);
  });

  it("LIVE: and the round line waits for that side, never naming Q while Y is out", async () => {
    expect(await lineOf(BEST_TWO_LIVE)).toMatchObject({ kind: "pending", note: "1 side still on the course" });
  });

  it("CLOSED: Y with one ball on holes 1-6 (begun 18, complete 12) has no place; Q 1st alone", async () => {
    const rows = await board(BEST_TWO_CLOSED_SHORT);
    expect(rows.map((r) => [r.name, r.place, r.played, r.complete])).toEqual([
      [side("Q"), 1, 18, 18],
      [side("Y"), null, 18, 12],
    ]);
  });

  it("CLOSED: and the round line names Q on 144 gross, never Y on 119", async () => {
    expect(await lineNames(BEST_TWO_CLOSED_SHORT)).toEqual({ names: [side("Q")], scores: ["144 gross"] });
  });

  it("CONTROL, closed, every hole two balls: Y is placed 1st on -1 and named on 143 gross", async () => {
    const rows = await board(BEST_TWO_CONTROL);
    expect(rows.map((r) => [r.name, r.place, r.complete, r.toPar])).toEqual([
      [side("Y"), 1, 18, -1],
      [side("Q"), 2, 18, 0],
    ]);
    expect(await lineNames(BEST_TWO_CONTROL)).toEqual({ names: [side("Y")], scores: ["143 gross"] });
  });
});

/**
 * CASE 9, THE BOARD'S OWN MULTI-ROUND TIE-BREAK (not the round line's). Found 8 Dec 2026 as FC1-c: the
 * board counted a 36-hole tie back over the LAST ROUND'S last 9, 6, 3 and 1 and never compared the last
 * round's own score first, so a lower last round did not decide a level total. Fixed by #1653 (row 12):
 * a board summing several stroke rounds compares the last round's score first (Committee Procedures 5A,
 * `CountbackRounds` in domain/stroke-countback.ts), then its last 9, 6, 3, 1.
 */
describe("case 9: a 36-hole total level on 144", () => {
  it("LOWER: Ann's lower last round (70 to 74) places her 1st alone", async () => {
    expect(await boardFirst(LEVEL_144_LOWER.key)).toEqual(named("Ann"));
  });
  it("INVERTED: Ann's lower last round places her 1st alone, whatever its last nine", async () => {
    expect(await boardFirst(LEVEL_144_INVERTED.key)).toEqual(named("Ann"));
  });
});

describe("#1653: a returned Stableford pick-up is read the same way by the board, the round line and the week sheet", () => {
  it("the paper: Pat and Quinn 36 each, last nines 17 and 18 (Pat's 17th a 0)", () => {
    const pts = (h: Hole[]) => h.map((s) => (s == null ? 0 : Math.max(0, 6 - s)));
    const [pat, quinn] = PICKUP_CLOSED.field.map((p) => pts(p.cards[0]));
    expect([sum(pat), sum(quinn)]).toEqual([36, 36]);
    expect([last(pat, 9), last(quinn, 9)]).toEqual([17, 18]);
  });
  it("closed, one round: the board places Quinn 1st alone", async () => {
    expect(await boardFirst(PICKUP_CLOSED.key)).toEqual(named("Quinn"));
  });
  it("and the round line names Quinn alone, never Tied", async () => {
    expect(await roundWinners(PICKUP_CLOSED.key)).toEqual(named("Quinn"));
  });
  it("and the week sheet places Quinn 1st alone", async () => {
    const b = built.get(PICKUP_CLOSED.key)!;
    const week = await weekViewFor(b.eventId, b.stageIds[0]);
    expect(week?.results.filter((r) => r.position === 1).map((r) => r.name).sort()).toEqual(named("Quinn"));
  });
});

describe("#1653: the board reads a blank as 0 only once the cards are in (`cardsReturned`)", () => {
  it("the paper: level on 63 over the two rounds; round 2 Pat 18 (nine holes) and Quinn 27", () => {
    const pts = (h: Hole[]) => h.map((s) => (s == null ? 0 : Math.max(0, 6 - s)));
    const total = (p: Player) => sum(pts(p.cards[0])) + sum(pts(p.cards[1]));
    expect(LIVE_TWO_ROUNDS_FIELD.map(total)).toEqual([63, 63]);
    expect(LIVE_TWO_ROUNDS_FIELD.map((p) => sum(pts(p.cards[1])))).toEqual([18, 27]);
  });
  it("live, round 2 open, Pat still out: the board shares the place (nothing is counted back over unplayed holes)", async () => {
    expect(await boardFirst(LIVE_TWO_ROUNDS.key)).toEqual(named("Pat", "Quinn"));
  });
  it("CONTROL, the same cards closed: Quinn 1st alone on the last round, 27 to 18", async () => {
    expect(await boardFirst(CLOSED_TWO_ROUNDS.key)).toEqual(named("Quinn"));
  });
});
