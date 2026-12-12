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
import { prizeFieldFor } from "@/lib/services/prize-field";
import { BOARD_RULES_FROM } from "@/lib/domain/rule-dates";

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
      // Completed since the corrected board rules (`boardRulesFor`), as every fixture is but the two written for them.
      // Completed once the corrected rules had begun, whatever day this runs (before it, an event keeps the places it was published on).
      completedAt: (o.status ?? "completed") === "completed" ? BOARD_RULES_FROM : null,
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

/**
 * (11 Dec 2026) A PLAYER STILL OUT, LEVEL WITH TWO WHO ARE IN. One live gross round, all three level par: Ann all in on
 * 72 (a 5 at the 1st, a 3 at the 10th: last nine 35), Bea in on 72 (last nine 36), Cal level through twelve. Cal's card
 * cannot be counted back yet, so he shares the lead with Ann, who is ahead of Bea; two ahead of her, Bea is 3rd.
 * Whatever order they entered in: the board used to read neighbours, and Ann, Cal, Bea came out all three 1st.
 */
const OUT_ANN: Player = { who: "Ann", index: 0, cards: [card(18, { 1: 5, 10: 3 })] };
const OUT_BEA: Player = { who: "Bea", index: 0, cards: [card(18)] };
const OUT_CAL: Player = { who: "Cal", index: 0, cards: [card(18, blanks(range(13, 18)))] };
const ONE_OUT = (key: string, field: Player[]): Cell => ({ key, holes: 18, format: "Stroke Play", basis: "gross", status: "live", field });
const ONE_OUT_ORDERS = [
  ONE_OUT("one-out-ann-cal-bea", [OUT_ANN, OUT_CAL, OUT_BEA]),
  ONE_OUT("one-out-cal-ann-bea", [OUT_CAL, OUT_ANN, OUT_BEA]),
  ONE_OUT("one-out-bea-cal-ann", [OUT_BEA, OUT_CAL, OUT_ANN]),
];

/**
 * (11 Dec 2026) NET OVER 36 HOLES, AND EVERY OTHER ORDER OF THE SAME CARDS. Course Handicap is the index, 100%.
 *   Ann (10)  81 + 82 = 163, net 71 + 72 = 143.
 *   Bea (20)  92 + 91 = 183, net 72 + 71 = 143.
 *   Cal (5)   82 + 81 = 163, net 77 + 76 = 153.
 *   Dot (0)   90 + 90 = 180, net 180.
 * NET: level on 143, Bea's last round is 71 to Ann's 72, the WHOLE handicap off a whole round: Bea. (Half of it, as for
 * a last nine, would be 91 - 10 = 81 to 82 - 5 = 77: Ann.) GROSS prize: level on 163, Cal's last round 81 to 82: Cal.
 * Flights: A is Ann and Bea (Bea 1st), B is Cal and Dot (Cal 1st).
 */
const nOver = (n: number) => fives(range(1, n));
const NET_36: Cell = {
  key: "net-36-level-143",
  holes: 18,
  format: "Stroke Play",
  basis: "net",
  closed: true,
  field: [
    { who: "Ann", index: 10, cards: [card(18, nOver(9)), card(18, nOver(10))] },
    { who: "Bea", index: 20, cards: [card(18, { ...nOver(18), 1: 6, 2: 6 }), card(18, { ...nOver(18), 1: 6 })] },
    { who: "Cal", index: 5, cards: [card(18, nOver(10)), card(18, nOver(9))] },
    { who: "Dot", index: 0, cards: [card(18, nOver(18)), card(18, nOver(18))] },
  ],
};

/**
 * (11 Dec 2026) A STABLEFORD SEASON, LEVEL ON 54, ONE MEMBER AWAY FOR THE LAST WEEK. Pat: week 1 all 3s, 18 x 3 = 54, and
 * no card in week 2. Quinn: week 1 all 5s, 18; week 2 all 4s, 36. The last round is closed and Pat scored nothing in it,
 * 36 to 0: Quinn. (A season keeps Pat on the table; one competition would not, Rule 3.3a.)
 */
const SEASON_AWAY: Cell = {
  key: "season-stableford-away",
  holes: 18,
  format: "Stableford",
  basis: "net",
  closed: true,
  standingsOver: "season",
  field: [
    { who: "Quinn", index: 0, cards: [card(18, nOver(18)), card(18)] },
    { who: "Pat", index: 0, cards: [card(18, Object.fromEntries(range(1, 18).map((h) => [h, 3])))] },
  ],
};

const CELLS = [
  ...ONE_OUT_ORDERS,
  NET_36,
  SEASON_AWAY,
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
  await flightsFor36();
  await buildSides36();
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
type SidesPointsFixture = { key: string; status: string; closed: boolean; eventId: string; stageId: string };
const SIDES_POINTS: SidesPointsFixture = { key: "sides-stableford-blank", status: "completed", closed: true, eventId: "", stageId: "" };
/** The same cards, the event live and the round closed: the stage's own closing is enough to return the cards. */
const SIDES_POINTS_CLOSED_LIVE: SidesPointsFixture = { key: "sides-stableford-blank-closed-live", status: "live", closed: true, eventId: "", stageId: "" };
/** The CONTROL: the same cards, the event live and the round still open, so the 17th may be a hole not yet played. */
const SIDES_POINTS_OPEN: SidesPointsFixture = { key: "sides-stableford-blank-open", status: "live", closed: false, eventId: "", stageId: "" };

async function buildSidesPoints() {
  for (const fx of [SIDES_POINTS, SIDES_POINTS_CLOSED_LIVE, SIDES_POINTS_OPEN]) await buildSidesPointsOne(fx);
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
      scoringBasis: "stableford",
      handicapAllowance: 100,
      holes: 18,
      closedAt: fx.closed ? new Date() : null,
    },
  });
  const sides: Array<{ side: string; members: string[]; strokes: Hole[] }> = [
    { side: "Q", members: ["Cal", "Dot"], strokes: card(18) },
    { side: "P", members: ["Ann", "Bea"], strokes: card(18, { 1: 3, 10: 3, 17: null }) },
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

  it("and the round line names the paper's answer: Q alone, 18 to 17 on the last nine", async () => {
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

/** Every row the board places, "place name", in the board's order. */
async function boardPlaces(key: string): Promise<string[]> {
  const board = await liveBoard(built.get(key)!.eventId);
  if (!board) throw new Error(`${key}: the board did not load`);
  return reportStandings(board).rows.filter((r) => r.ranked).map((r) => `${r.rank} ${r.name.replace(`${TAG} `, "")}`);
}

describe("a player still out shares with the leader, and who entered first decides nothing", () => {
  for (const cell of ONE_OUT_ORDERS) {
    it(`${cell.key}: Ann and Cal 1st, Bea 3rd`, async () => {
      const places = await boardPlaces(cell.key);
      expect([...places].sort()).toEqual(["1 Ann", "1 Cal", "3 Bea"]);
      expect(places[2]).toBe("3 Bea");
    });
  }
});

async function flightsFor36() {
  const { eventId, idOf } = built.get(NET_36.key)!;
  for (const [position, [name, who]] of ([["Flight A", ["Ann", "Bea"]], ["Flight B", ["Cal", "Dot"]]] as const).entries()) {
    const flight = await prisma.group.create({ data: { eventId, name, position } });
    await prisma.player.updateMany({ where: { id: { in: who.map((w) => idOf[w]) } }, data: { groupId: flight.id } });
  }
}

describe("net over 36 holes, level on 143: the last round less the WHOLE handicap, and the prizes in the same order", () => {
  const order = (rows: { name: string; place: number | null }[] | null | undefined) => (rows ?? []).map((r) => `${r.place} ${r.name.replace(`${TAG} `, "")}`);

  it("the paper: net 143 and 143, last rounds 72 and 71; gross 163 and 163, last rounds 82 and 81", () => {
    const net = (p: Player, r: number) => sum(p.cards[r]) - p.index;
    const [ann, bea, cal] = NET_36.field;
    expect([net(ann, 0), net(ann, 1), net(bea, 0), net(bea, 1)]).toEqual([71, 72, 72, 71]);
    expect([sum(ann.cards[0]), sum(ann.cards[1]), sum(cal.cards[0]), sum(cal.cards[1])]).toEqual([81, 82, 82, 81]);
  });
  it("the board: Bea, Ann, Cal, Dot", async () => {
    expect(await boardPlaces(NET_36.key)).toEqual(["1 Bea", "2 Ann", "3 Cal", "4 Dot"]);
  });
  it("the prizes: overall and Best net as the board, Best gross to Cal on the gross last round, and each flight's winner", async () => {
    const state = (await loadEventState(built.get(NET_36.key)!.eventId))!;
    const field = prizeFieldFor(state, { step: "completed" });
    expect(order(field.players)).toEqual(["1 Bea", "2 Ann", "3 Cal", "4 Dot"]);
    expect(order(field.byScore.net)).toEqual(["1 Bea", "2 Ann", "3 Cal", "4 Dot"]);
    expect(order(field.byScore.gross)).toEqual(["1 Cal", "2 Ann", "3 Dot", "4 Bea"]);
    expect(field.flights.map((f) => order(f.players))).toEqual([["1 Bea", "2 Ann"], ["1 Cal", "2 Dot"]]);
  });
});

describe("a Stableford season level on 54, one member away for the last week", () => {
  it("the board keeps both and places Quinn, who played it, 1st", async () => {
    expect(await boardPlaces(SEASON_AWAY.key)).toEqual(["1 Quinn", "2 Pat"]);
  });
});

/**
 * A PAIRS EVENT OVER TWO ROUNDS, LEVEL ON 144 (Scramble, gross, all sides scratch; sides entered Bees first).
 *   Ants  74 (fives at 1, 2), then 70 (threes at 1-3, a five at the 10th: last nine 37).
 *   Bees  70 (threes at 1, 2), then 74 (fives at 1-3, a three at the 10th: last nine 35).
 *   Cubs  66 (threes at 1-6), then twelve 4s and six holes with no score: six under, and not a round (Rule 3.3c).
 * Both rounds closed. The last round first: Ants 70 to 74. Cubs hold no place, in the total or in round 2.
 */
const SIDES_36 = { key: "sides-gross-36", eventId: "", stageIds: [] as string[] };

async function buildSides36() {
  const event = await makeEvent(SIDES_36.key, {});
  SIDES_36.eventId = event.id;
  for (const r of [0, 1]) {
    const stage = await prisma.stage.create({
      data: { eventId: event.id, position: r, description: `Round ${r + 1}`, type: "Stroke Play Round", format: "Scramble", scoringBasis: "gross", holes: 18, closedAt: new Date() },
    });
    SIDES_36.stageIds.push(stage.id);
  }
  const sides: Array<{ side: string; members: string[]; cards: Hole[][] }> = [
    { side: "Bees", members: ["Cal", "Dot"], cards: [card(18, { 1: 3, 2: 3 }), card(18, { 1: 5, 2: 5, 3: 5, 10: 3 })] },
    { side: "Cubs", members: ["Eve", "Fay"], cards: [card(18, Object.fromEntries(range(1, 6).map((h) => [h, 3]))), card(18, blanks(range(13, 18)))] },
    { side: "Ants", members: ["Ann", "Bea"], cards: [card(18, { 1: 5, 2: 5 }), card(18, { 1: 3, 2: 3, 3: 3, 10: 5 })] },
  ];
  for (const [s, { side, members, cards }] of sides.entries()) {
    const players: string[] = [];
    for (const [i, who] of members.entries()) {
      const p = await prisma.player.create({
        data: { eventId: event.id, name: `${TAG} ${who} 36`, email: `${TAG}.${SIDES_36.key}.${who}@example.invalid`.toLowerCase(), seed: s * 2 + i + 1, status: "confirmed", handicap: 0 },
      });
      players.push(p.id);
    }
    const team = await prisma.team.create({ data: { eventId: event.id, name: `${TAG} ${side}`, seed: s + 1 } });
    for (const [position, playerId] of players.entries()) await prisma.teamMember.create({ data: { teamId: team.id, playerId, position } });
    for (const [r, strokes] of cards.entries()) {
      await prisma.teamScorecard.create({ data: { eventId: event.id, stageId: SIDES_36.stageIds[r], teamId: team.id, strokes: JSON.stringify(strokes) } });
    }
  }
}

describe("a pairs event over two rounds, level on the total", () => {
  it("the board's totals and the report: Ants 1st on the last round, Bees 2nd, and the side that did not finish unplaced", async () => {
    const board = (await liveBoard(SIDES_36.eventId))!;
    const short = (n: string) => n.replace(`${TAG} `, "");
    expect(board.pairTotals?.rows.map((r) => [short(r.name), r.gross, r.place])).toEqual([["Ants", 144, 1], ["Bees", 144, 2], ["Cubs", 114, null]]);
    const report = reportStandings(board);
    expect(report.sides.map((r, i) => [short(r.name), report.sidePlaces[i]])).toEqual([["Ants", "1"], ["Bees", "2"], ["Cubs", ""]]);
  });
  it("round 2's own board: Ants, then Bees; the twelve-hole card holds no place in a closed round", async () => {
    const rows = await teamStandings(SIDES_36.eventId, SIDES_36.stageIds[1], "Scramble", PARS, SI, "gross");
    expect(rows.map((r) => [r.name.replace(`${TAG} `, ""), r.place])).toEqual([["Ants", 1], ["Bees", 2], ["Cubs", null]]);
  });
});
