import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A CARD CORRECTED, OR A ROUND CLOSED WITH NOTHING IN IT, AND THE KNOCKOUT'S DRAW (the golf ruling of 20 Dec 2026), on real
 * rows, pressed through the app's own doors. Beside `the-knockout-draw-stays.audit.test.ts`, which holds what must not move
 * the draw; this file holds what the organizer is TOLD when something does, and what is put on the record.
 *
 * The rule, from the ruling and not from the code:
 *   - a round closed with no card is cancelled and counts for nobody; while it is open, the order before it is provisional;
 *   - a corrected card makes the draw again where who qualified OR THEIR ORDER changed and no tie has a result, and the
 *     organizer is told in one of five sentences, with exactly one line on the record;
 *   - a change that moves nobody says nothing and records nothing;
 *   - the words go to staff, never to a player.
 *
 * Every draw below is worked by hand from the scores beside it: first v fourth and second v third. Rows whose name starts
 * CONTROL were right when this file was written and must stay right; each says why it is.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-corrected-card-and-the-knockout-draw.audit.test.ts
 */
let session: Record<string, unknown> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));
vi.mock("@/lib/services/push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/push")>()),
  sendPushTo: async () => {},
}));

import { divideIntoFlights, removeSignup, saveScorecard, saveScorecards, setBracketWinner, setRoundClosed } from "@/app/actions/tournament";
import { PROVISIONAL_WORDS } from "@/lib/domain/bracket-board-words";
import { clubToday } from "@/lib/domain/club-clock";
import { bracketViewFor } from "../services/bracket-view";
import { SCORE_DAY_ACTION } from "../services/score-day";
import { loadEventStateUncached } from "../services/tournament";

const prisma = new PrismaClient();
const TAG = "zz-draw-corrected";
const ZONE = "Europe/London";
const WHO = ["Ffion", "Tomas", "Kiri", "Bea", "Five", "Six", "Owen", "Nia", "Rhys"] as const;
type Who = (typeof WHO)[number];
const THE_SIX: Who[] = ["Ffion", "Tomas", "Kiri", "Bea", "Five", "Six"];
const FORMATS = ["stroke", "match"] as const;
type Format = (typeof FORMATS)[number];

const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
const STROKE_INDEX = [7, 3, 15, 11, 1, 9, 17, 5, 13, 8, 4, 16, 12, 2, 10, 18, 6, 14];
/** A whole card `n` over the par of 72 (or under, for a minus), the difference one stroke a hole from the 1st. */
const over = (n: number) => PARS.map((par, hole) => par + (hole < Math.abs(n) ? Math.sign(n) : 0));
/** The same card with nothing on the 18th: not a whole card, so in a closed medal it holds no place. */
const noLastHole = (n: number): (number | null)[] => [...over(n).slice(0, 17), null];
const WON_BY_A = JSON.stringify(Array(18).fill("A"));
const NOT_PLAYED = JSON.stringify(Array(18).fill(null));

/**
 * THE MEDAL, strokes over par:  Six 0, Tomas 1, Bea 2, Five 3, Kiri 4, Ffion 5.
 * Four qualify: Six, Tomas, Bea, Five, so SIX v FIVE and TOMAS v BEA. By the order they were entered it would be Ffion v Bea
 * and Tomas v Kiri, so a draw made from the entry list, or from nobody, cannot pass.
 */
const MEDAL: Partial<Record<Who, number>> = { Ffion: 5, Tomas: 1, Kiri: 4, Bea: 2, Five: 3, Six: 0 };
const AS_DRAWN = { ties: ["Six v Five", "Tomas v Bea"], stored: ["Six", "Tomas", "Bea", "Five"] };
/** Kiri two under in place of four over: Kiri -2, Six 0, Tomas 1, Bea 2, and Five, 3, is out. */
const KIRI_IN = { ties: ["Kiri v Bea", "Six v Tomas"], stored: ["Kiri", "Six", "Tomas", "Bea"] };
/**
 * THE ROUND ROBIN, the first named winning: Six beat Ffion and Tomas, Five beat Ffion and Kiri, Bea beat Kiri and Tomas, Kiri
 * beat Ffion. Two wins each for Bea, Five and Six, one for Kiri, none for Tomas or Ffion. Level on two, the lower handicap
 * first, and handicaps rise in the order of entry: Bea, Five, Six, then Kiri.
 */
const ROBIN: [Who, Who][] = [["Six", "Ffion"], ["Six", "Tomas"], ["Five", "Ffion"], ["Five", "Kiri"], ["Bea", "Kiri"], ["Bea", "Tomas"], ["Kiri", "Ffion"]];
const ROBIN_DRAWN = { ties: ["Bea v Kiri", "Five v Six"], stored: ["Bea", "Five", "Six", "Kiri"] };

/** THE RULING'S SENTENCES, written out here and not imported: the words are what is being tested. */
const CHANGED = "The draw has changed. Look at the Bracket and tell the players.";
const HELD = "Who qualified has changed, but the draw is kept because a tie has a result.";
const LEVEL = "Players are level for the last qualifying place, so the draw waits until that is settled.";
const KEPT = "Fewer than two players hold a qualifying place on the scores as they stand, so the draw is kept as it was. It is checked again as scores go in.";
const MADE = "The draw is made. Look at the Bracket and tell the players.";
const QUALIFYING_STILL_OPEN = "Provisional: qualifying is still being played, and this draw changes with every score.";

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
}
const medal = (more: Partial<Round> = {}): Round => ({ type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross", ...more });
const knockout = (days: number): Round => ({ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross", playedOn: clubDayFrom(days) });
const roundRobin = (more: Partial<Round> = {}): Round => ({ type: "Round Robin", format: "Match Play", scoringBasis: "net", ...more });

let organizationId = "";
let n = 0;

interface Made {
  eventId: string;
  stages: string[];
  id: Partial<Record<Who, string>>;
  groupId: string;
}

const emailOf = (made: number, w: Who) => `${TAG}.${made}.${w}@example.invalid`.toLowerCase();
const asStaff = (eventId: string) => {
  session = { eventId, email: `${TAG}.staff@example.invalid`, viewRole: "admin", name: "zz staff", role: "admin", userId: "zz", accountId: "" };
};

/** One tournament: its rounds, and its players flight by flight in their order of entry, whose handicaps rise in that order. */
async function tournament(format: Format, rounds: Round[], o: { flights?: Who[][]; event?: { qualifyMode?: string; qualifyOverall?: number; bracketMode?: string; scoreEntryBy?: string } } = {}): Promise<Made> {
  const { id: eventId } = await prisma.event.create({
    data: {
      organizationId, name: `${TAG} ${++n}`, status: "live", shape: "series", dates: "", course: "", city: "", address: "", regDeadline: "",
      format, qualifyMode: "overall", qualifyOverall: 4, qualifyPerGroup: 2, bracketMode: "single", shareToken: `${TAG}-${process.pid}-${n}`,
      customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(STROKE_INDEX),
      ...o.event,
    },
    select: { id: true },
  });
  const stages: string[] = [];
  for (const [position, round] of rounds.entries()) stages.push((await prisma.stage.create({ data: { eventId, position, holes: 18, ...round } })).id);
  const id: Made["id"] = {};
  const groups: string[] = [];
  let entered = 0;
  for (const [position, names] of (o.flights ?? [THE_SIX]).entries()) {
    const groupId = (await prisma.group.create({ data: { eventId, name: "ABC"[position], position } })).id;
    groups.push(groupId);
    for (const w of names) {
      const row = { eventId, groupId, name: `${TAG} ${w}`, email: emailOf(n, w), handicap: 6 + entered * 3.4, seed: entered + 1, status: "confirmed" };
      id[w] = (await prisma.player.create({ data: row })).id;
      entered += 1;
    }
  }
  asStaff(eventId);
  return { eventId, stages, id, groupId: groups[0] };
}

const playerId = (t: Made, w: Who) => {
  const found = t.id[w];
  if (!found) throw new Error(`${w} is not in this fixture`);
  return found;
};
const named = (w: Who) => `${TAG} ${w}`;

const cards = async (t: Made, round: number, scores: Partial<Record<Who, number>>) => {
  for (const [w, strokes] of Object.entries(scores) as [Who, number][])
    await prisma.scorecard.create({ data: { eventId: t.eventId, stageId: t.stages[round], playerId: playerId(t, w), strokes: JSON.stringify(over(strokes)) } });
};
const robinPlayed = async (t: Made, round: number) => {
  for (const [i, [a, b]] of ROBIN.entries())
    await prisma.match.create({
      data: { eventId: t.eventId, stageId: t.stages[round], groupId: t.groupId, round: i + 1, playerAId: playerId(t, a), playerBId: playerId(t, b), holes: WON_BY_A },
    });
};

/** What anybody sees of the first round of the draw, the ties with two players in them, and what is written down. */
async function drawn(t: Made) {
  const state = (await loadEventStateUncached(t.eventId))!;
  const short = (name: string) => name.replace(`${TAG} `, "");
  const { bracketDraw } = await prisma.event.findUniqueOrThrow({ where: { id: t.eventId }, select: { bracketDraw: true } });
  const ids = bracketDraw ? (JSON.parse(bracketDraw) as string[]) : [];
  return {
    ties: (state.brackets.winners.rounds[0]?.matches ?? []).filter((m) => m.a.playerId && m.b.playerId).map((m) => `${short(m.a.name)} v ${short(m.b.name)}`),
    stored: ids.map((one) => WHO.find((w) => t.id[w] === one) ?? one),
  };
}

/**
 * The words a save answered with, read off whatever it gave: the answer itself, or the last card of a batch that has any.
 * Read as unknown on purpose, so this file says what the words must be and not how the answer is typed.
 */
const saidOf = (answer: unknown): string => {
  const one = (a: unknown) => {
    const said = a && typeof a === "object" ? (a as Record<string, unknown>).said : undefined;
    return typeof said === "string" ? said : "";
  };
  return Array.isArray(answer) ? (answer.map(one).filter(Boolean).pop() ?? "") : one(answer);
};

/**
 * ONE PRESS BY THE ORGANIZER: what he is told, and what it put on the record about the draw. The corrected card's own line and
 * the round's own "Closed ..." line are other records, and are left out; so is the app's own note that a score went on today
 * (`score-day`, its detail the round's id), by its name, so any other line still counts. A refused press proves nothing: it fails.
 */
async function press(t: Made, run: () => Promise<unknown>) {
  const lines = () => prisma.auditLog.findMany({ where: { eventId: t.eventId }, orderBy: { createdAt: "asc" }, select: { id: true, action: true, detail: true } });
  const before = new Set((await lines()).map((l) => l.id));
  const answer = await run();
  for (const a of Array.isArray(answer) ? (answer as unknown[]) : [answer]) expect((a as { ok?: boolean }).ok, "the press is taken").toBe(true);
  const added = (await lines()).filter((l) => !before.has(l.id) && l.action !== "card.correct" && l.action !== SCORE_DAY_ACTION && !l.detail.startsWith("Closed "));
  return { said: saidOf(answer), recorded: added.map((l) => l.detail) };
}
const told = (words: string) => ({ said: words, recorded: [words] });
const NOTHING = { said: "", recorded: [] };

const close = (t: Made, round: number) => press(t, () => setRoundClosed(t.stages[round], true, true));
const reopen = async (t: Made, round: number) => expect((await setRoundClosed(t.stages[round], false)).ok, "the round re-opens").toBe(true);
const correct = (t: Made, w: Who, strokes: number | (number | null)[]) =>
  press(t, () => saveScorecard(t.stages[0], playerId(t, w), typeof strokes === "number" ? over(strokes) : strokes));
const sixHasWon = async (t: Made) =>
  expect((await setBracketWinner("winners-0-0", playerId(t, "Six"), [playerId(t, "Six"), playerId(t, "Five")], "")).ok, "Six's win over Five is recorded").toBe(true);

/** The medal closed by the organizer's press, the knockout three days off: the draw is out, and written down. */
async function drawIsOut(format: Format): Promise<Made> {
  const t = await tournament(format, [medal({ playedOn: clubDayFrom(-1) }), knockout(3)]);
  await cards(t, 0, MEDAL);
  await close(t, 0);
  expect(await drawn(t), "the draw is out before the correction").toEqual(AS_DRAWN);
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

describe.each(FORMATS)("a second qualifying round nobody has a card in (a %s tournament)", (format) => {
  /**
   * The first medal stands as the order while the second may still be played. CONTROL three days off: the field is read off the
   * two medals together, and the second has no card to add.
   */
  it.each([{ row: "19d: on the knockout's day", days: 0 }, { row: "CONTROL 19d: three days before", days: 3 }])("$row, the second medal still open: the first medal's draw, provisional, and not written down", async ({ days }) => {
    const t = await tournament(format, [medal({ playedOn: clubDayFrom(-2), ...closedYesterday() }), medal({ playedOn: clubDayFrom(-1) }), knockout(days)]);
    await cards(t, 0, MEDAL);
    const view = await bracketViewFor((await loadEventStateUncached(t.eventId))!, { isStaff: true });
    expect({ ...(await drawn(t)), words: view.provisional ? PROVISIONAL_WORDS : "" }).toEqual({ ties: AS_DRAWN.ties, stored: [], words: QUALIFYING_STILL_OPEN });
  });

  /** A medal, then a Stableford rained off: strokes and points do not add, and the cancelled round is nobody's. */
  const rainedOffStableford = async (days: number) => {
    const t = await tournament(format, [medal({ playedOn: clubDayFrom(-2), ...closedYesterday() }), medal({ format: "Stableford", playedOn: clubDayFrom(-1) }), knockout(days)]);
    await cards(t, 0, MEDAL);
    await close(t, 1);
    return t;
  };

  /** CONTROL three days off: the app already leaves a round nobody has a card in out of the table of the two. */
  it.each([{ row: "19e: on the knockout's day", days: 0 }, { row: "CONTROL 19e: three days before", days: 3 }])("$row, a Stableford closed with no card: the medal's draw, written down on that close", async ({ days }) => {
    expect(await drawn(await rainedOffStableford(days))).toEqual(AS_DRAWN);
  });

  it("19e: the line the last of the four got in on is the medal's, three over par, and not a number of points", async () => {
    const t = await rainedOffStableford(3);
    expect((await loadEventStateUncached(t.eventId))!.qualifyingCutoff).toEqual({ kind: "toPar", value: 3 });
  });

  it.each([{ row: "on the knockout's day", days: 0 }, { row: "three days before", days: 3 }])("19f: $row, a round robin and then a medal closed with no card: the round robin's draw, written down", async ({ days }) => {
    const t = await tournament(format, [roundRobin({ playedOn: clubDayFrom(-2), ...closedYesterday() }), medal({ playedOn: clubDayFrom(-1) }), knockout(days)]);
    await robinPlayed(t, 0);
    await close(t, 1);
    expect(await drawn(t)).toEqual(ROBIN_DRAWN);
  });
});

describe.each(FORMATS)("the round that qualified them closed again with nothing in it (a %s tournament)", (format) => {
  it("11b: the medal's cards are gone: the draw is kept, and the organizer is told why, once on the record", async () => {
    const t = await drawIsOut(format);
    await reopen(t, 0);
    await prisma.scorecard.deleteMany({ where: { eventId: t.eventId, stageId: t.stages[0] } });
    const answer = await close(t, 0);
    expect({ ...answer, stored: (await drawn(t)).stored }).toEqual({ ...told(KEPT), stored: AS_DRAWN.stored });
  });

  /** By the order they were entered it would be Ffion, Tomas, Kiri, Bea. */
  it("18 twin: the round robin's results are cleared: its draw is kept, never the order of entry", async () => {
    const t = await tournament(format, [roundRobin({ playedOn: clubDayFrom(-1) }), knockout(3)]);
    await robinPlayed(t, 0);
    await close(t, 0);
    expect(await drawn(t), "the round robin's draw is out").toEqual(ROBIN_DRAWN);
    await reopen(t, 0);
    await prisma.match.updateMany({ where: { eventId: t.eventId, stageId: t.stages[0] }, data: { holes: NOT_PLAYED } });
    const answer = await close(t, 0);
    expect({ ...answer, stored: (await drawn(t)).stored }).toEqual({ ...told(KEPT), stored: ROBIN_DRAWN.stored });
  });
});

describe.each(FORMATS)("a card corrected in the closed medal (a %s tournament)", (format) => {
  /** Ffion six over in place of five: last before and last after. Green today because nothing is said of any correction. */
  it("CONTROL 4a: nobody's place changes: the draw stands, nothing is said and nothing is recorded", async () => {
    const t = await drawIsOut(format);
    const answer = await correct(t, "Ffion", 6);
    expect({ ...answer, ...(await drawn(t)) }).toEqual({ ...NOTHING, ...AS_DRAWN });
  });

  /** Tomas one under in place of one over: Tomas -1, Six 0, Bea 2, Five 3. The same four, so first v fourth is Tomas v Five. */
  it("4b: the same four in another order: the draw is made again, and it is said and recorded once", async () => {
    const t = await drawIsOut(format);
    const answer = await correct(t, "Tomas", -1);
    expect({ ...answer, ...(await drawn(t)) }).toEqual({ ...told(CHANGED), ties: ["Tomas v Five", "Six v Bea"], stored: ["Tomas", "Six", "Bea", "Five"] });
  });

  it("4b: somebody else qualifies: the draw is made again, and it is said and recorded once", async () => {
    const t = await drawIsOut(format);
    const answer = await correct(t, "Kiri", -2);
    expect({ ...answer, ...(await drawn(t)) }).toEqual({ ...told(CHANGED), ...KIRI_IN });
  });

  it("4c: the order changes after Six has beaten Five: the draw is kept, and the organizer is told why", async () => {
    const t = await drawIsOut(format);
    await sixHasWon(t);
    const answer = await correct(t, "Tomas", -1);
    expect({ ...answer, ...(await drawn(t)) }).toEqual({ ...told(HELD), ...AS_DRAWN });
  });

  /** Two players saying they have played a tie is as good as a result (Golf Product Lead, 22 Dec 2026), until the club answers. */
  it("4c: the order changes while Six's report of his win over Five waits: the draw is kept, and the organizer is told which report", async () => {
    const t = await drawIsOut(format);
    const [six, five] = [playerId(t, "Six"), playerId(t, "Five")];
    await prisma.bracketReport.create({
      data: { eventId: t.eventId, key: "winners-0-0", winnerId: six, result: "3&2", reportedById: six, reportedBy: named("Six"), players: `${six}|${five}` },
    });
    const answer = await correct(t, "Tomas", -1);
    const kept = `The draw was kept: a result has been reported for ${named("Six")} v ${named("Five")}. Approve or set aside the report first if the draw should change.`;
    expect({ ...answer, ...(await drawn(t)) }).toEqual({ ...told(kept), ...AS_DRAWN });
  });

  /** Bea has gone and her tie with Tomas is still to be played, so it is his walkover. */
  it("4c: the same with Bea withdrawn since: her opponent's walkover is in the same words", async () => {
    const t = await drawIsOut(format);
    await sixHasWon(t);
    expect((await removeSignup(playerId(t, "Bea"))).ok, "Bea withdraws").toBe(true);
    const answer = await correct(t, "Kiri", -2);
    expect({ ...answer, ...(await drawn(t)) }).toEqual({ ...told(`${HELD} ${named("Bea")} withdrew, so ${named("Tomas")} has a walkover.`), ...AS_DRAWN });
  });

  /** Kiri three over is level with Five, and a tie has a result. The result is asked first, so the draw is kept and does not wait. */
  it("4c: two level for the last place after Six has beaten Five: kept for the result, not emptied to wait", async () => {
    const t = await drawIsOut(format);
    await sixHasWon(t);
    const answer = await correct(t, "Kiri", 3);
    expect({ ...answer, ...(await drawn(t)) }).toEqual({ ...told(HELD), ...AS_DRAWN });
  });

  /** Kiri three over is Five's card hole for hole, so no matching of cards parts them. */
  it("4d: two level for the last place: the draw is taken down, and the organizer is told it waits", async () => {
    const t = await drawIsOut(format);
    const answer = await correct(t, "Kiri", 3);
    expect({ ...answer, stored: (await drawn(t)).stored }).toEqual({ ...told(LEVEL), stored: [] });
  });

  it("4e: the two parted again: the draw that was waiting is made, and it is said and recorded once", async () => {
    const t = await drawIsOut(format);
    await correct(t, "Kiri", 3);
    expect((await drawn(t)).stored, "the draw is waiting").toEqual([]);
    const answer = await correct(t, "Kiri", 4);
    expect({ ...answer, ...(await drawn(t)) }).toEqual({ ...told(MADE), ...AS_DRAWN });
  });

  /** Only Six and Tomas have cards, so the draw is the two of them. Each then has the 18th taken off his card. */
  describe("nobody left holding a place", () => {
    const TWO_IN = { ties: ["Six v Tomas"], stored: ["Six", "Tomas"] };
    const onlyTwoIn = async () => {
      const t = await tournament(format, [medal({ playedOn: clubDayFrom(-1) }), knockout(3)]);
      await cards(t, 0, { Six: 0, Tomas: 1 });
      await close(t, 0);
      expect(await drawn(t), "the draw of two is out").toEqual(TWO_IN);
      return t;
    };

    it("4f: one of the two is left: the draw is kept, and the organizer is told why", async () => {
      const t = await onlyTwoIn();
      const answer = await correct(t, "Tomas", noLastHole(1));
      expect({ ...answer, stored: (await drawn(t)).stored }).toEqual({ ...told(KEPT), stored: TWO_IN.stored });
    });

    it("4f: neither is left: the draw is kept, and the organizer is told why", async () => {
      const t = await onlyTwoIn();
      await correct(t, "Tomas", noLastHole(1));
      const answer = await correct(t, "Six", noLastHole(0));
      expect({ ...answer, stored: (await drawn(t)).stored }).toEqual({ ...told(KEPT), stored: TWO_IN.stored });
    });

    /** Tomas has gone and the tie is still to be played, so it is Six's walkover, whatever his card now says. */
    it("4f: the other has withdrawn since: the walkover is in the same words", async () => {
      const t = await onlyTwoIn();
      expect((await removeSignup(playerId(t, "Tomas"))).ok, "Tomas withdraws").toBe(true);
      const answer = await correct(t, "Six", noLastHole(0));
      expect({ ...answer, stored: (await drawn(t)).stored }).toEqual({ ...told(`${KEPT} ${named("Tomas")} withdrew, so ${named("Six")} has a walkover.`), stored: TWO_IN.stored });
    });
  });

  /** Kiri's card changes the draw and Ffion's, saved after it, changes nobody's place: the last answer with words in it is shown. */
  it("two cards in one save, the second moving nobody: the words of the first are not lost, and there is one line", async () => {
    const t = await drawIsOut(format);
    const answer = await press(t, () =>
      saveScorecards(t.stages[0], [
        { playerId: playerId(t, "Kiri"), strokes: over(-2) },
        { playerId: playerId(t, "Ffion"), strokes: over(6) },
      ]),
    );
    expect({ ...answer, ...(await drawn(t)) }).toEqual({ ...told(CHANGED), ...KIRI_IN });
  });
});

describe.each(FORMATS)("a player's own save (a %s tournament)", (format) => {
  /** Two medals, the second in par for everybody, both closed: the same four in the same order. Then one is opened again. */
  const bothMedalsIn = async () => {
    const t = await tournament(format, [medal({ playedOn: clubDayFrom(-2), ...closedYesterday() }), medal({ playedOn: clubDayFrom(-1) }), knockout(3)], { event: { scoreEntryBy: "players" } });
    await cards(t, 0, MEDAL);
    await cards(t, 1, { Ffion: 0, Tomas: 0, Kiri: 0, Bea: 0, Five: 0, Six: 0 });
    await close(t, 1);
    expect(await drawn(t), "the draw is out").toEqual(AS_DRAWN);
    return t;
  };
  const asPlayer = async (t: Made, w: Who) => {
    const email = emailOf(n, w);
    await prisma.account.create({ data: { eventId: t.eventId, name: `zz ${w}`, email, role: "player" } });
    session = { eventId: t.eventId, email, viewRole: "player", name: `zz ${w}`, role: "player", userId: "zz", accountId: "" };
  };
  const recorded = (t: Made) => prisma.auditLog.count({ where: { eventId: t.eventId } });

  /** Ffion nine under in the second medal would put her first. Green today because no save says anything of the draw. */
  it("CONTROL: in the round the committee opened again: her card is taken, and her answer carries no word of the draw", async () => {
    const t = await bothMedalsIn();
    await reopen(t, 1);
    await asPlayer(t, "Ffion");
    const answer = await saveScorecard(t.stages[1], playerId(t, "Ffion"), over(-9));
    expect(answer.ok, "her card is taken").toBe(true);
    expect(answer).not.toHaveProperty("said");
    const [batch] = await saveScorecards(t.stages[1], [{ playerId: playerId(t, "Ffion"), strokes: over(-8) }]);
    expect(batch.ok, "and taken by the save of several cards").toBe(true);
    expect(batch).not.toHaveProperty("said");
    expect((await drawn(t)).stored, "nobody has a new opponent").toEqual(AS_DRAWN.stored);
  });

  /** Green today because a closed round takes no card from a player, so no press of hers can reach the draw. */
  it("CONTROL: in a closed round: refused at the door, the draw and the record as they were", async () => {
    const t = await bothMedalsIn();
    const before = await recorded(t);
    await asPlayer(t, "Ffion");
    await expect(saveScorecard(t.stages[1], playerId(t, "Ffion"), over(-9))).rejects.toThrow("The committee has closed this round");
    expect({ ...(await drawn(t)), recorded: await recorded(t) }).toEqual({ ...AS_DRAWN, recorded: before });
  });
});

describe.each(FORMATS)("three flights, and the order changes in one (a %s tournament)", (format) => {
  /**
   * Two from each flight. A: Tomas 0, Ffion 1, Kiri 7. B: Bea 3, Six 4, Five 10. C: Nia 5, Owen 6, Rhys 9.
   * The six in order of score: Tomas 0, Ffion 1, Bea 3, Six 4, Nia 5, Owen 6. A draw of eight gives the first two no tie, then
   * third v sixth and fourth v fifth: Bea v Owen, Six v Nia.
   * Six two over in place of four changes flight B alone: Tomas, Ffion, Six 2, Bea 3, Nia, Owen, so Six v Owen and Bea v Nia.
   */
  it("two through from each flight, and flight B's two change places: the draw is made again, the other flights' order as it was", async () => {
    const t = await tournament(format, [medal({ playedOn: clubDayFrom(-1) }), knockout(3)], {
      flights: [["Ffion", "Tomas", "Kiri"], ["Bea", "Five", "Six"], ["Owen", "Nia", "Rhys"]],
      event: { qualifyMode: "perGroup", qualifyOverall: 6 },
    });
    await cards(t, 0, { Tomas: 0, Ffion: 1, Kiri: 7, Bea: 3, Six: 4, Five: 10, Nia: 5, Owen: 6, Rhys: 9 });
    await close(t, 0);
    const sorted = async () => {
      const { ties, stored } = await drawn(t);
      return { ties: [...ties].sort(), stored };
    };
    expect(await sorted(), "the draw is out").toEqual({ ties: ["Bea v Owen", "Six v Nia"], stored: ["Tomas", "Ffion", "Bea", "Six", "Nia", "Owen"] });
    const answer = await correct(t, "Six", 2);
    expect({ ...answer, ...(await sorted()) }).toEqual({ ...told(CHANGED), ties: ["Bea v Nia", "Six v Owen"], stored: ["Tomas", "Ffion", "Six", "Bea", "Nia", "Owen"] });
  });

  /**
   * The organizer has divided the six into three flights of two, best first: Six and Tomas, Bea and Five, Kiri and Ffion. Tomas
   * one under would put him above Six in the first. Green today because flights the organizer made are never drawn again by a
   * score; the ruling does not speak of them, so this holds what the app does now.
   */
  it("CONTROL: a knockout the organizer divided into three flights: the division is as they made it, and nothing is said", async () => {
    const t = await tournament(format, [medal({ playedOn: clubDayFrom(-1), ...closedYesterday() }), knockout(3)], { event: { bracketMode: "flights", qualifyOverall: 6 } });
    await cards(t, 0, MEDAL);
    expect(await divideIntoFlights("qualifying", [2, 2, 2])).toEqual({ ok: true });
    const stored = async () => (await prisma.event.findUniqueOrThrow({ where: { id: t.eventId }, select: { bracketDraw: true } })).bracketDraw;
    const divided = await stored();
    expect((JSON.parse(divided) as { v?: number }).v, "the division is written down").toBe(2);
    const answer = await correct(t, "Tomas", -1);
    expect({ ...answer, stored: await stored() }).toEqual({ ...NOTHING, stored: divided });
  });
});
