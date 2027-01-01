import { beforeEach, describe, expect, it, vi } from "vitest";
import { readSends, sendsColumn } from "@/lib/domain/save-order";
import { CERTIFIED_CARD_REFUSAL } from "@/lib/domain/card-approval";
import { atTheCodeOf, clearTheMatch, HOLES, ids, prisma } from "./cleared-sent-again";

/**
 * A FIGURE A FILE PUTS THERE IS A WRITE LIKE ANY OTHER (27 Dec 2026), on real rows: a file of stroke cards, of sides' cards, of who won
 * each hole, of results, and of cards for a match. Each said nothing of the order, so a phone whose press was made on the figure from
 * before it was let over the file's, with nobody asked:
 *   (a) hole 2 is pressed on what stood; the file comes in; the page is opened again, drawn with the file's card and still holding that press.
 *   (b) the file's figure is on hole 2 and the question about it is up; hole 4 is scored, and the copy goes with both.
 * Each is asked about hole 2, nothing of it is written, and Keep mine, pressed once, puts it in.
 *
 * And what must not change: the same figure and a blank cell are no write, so nobody is asked; a certified card and a completed
 * tournament refuse in their own words.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-figure-the-club-puts-there-is-a-write.audit.test.ts
 */

/** A phone's press, made to land just before the app's next write of a card or a match. `ran` proves that it did. */
const meanwhile = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0 }));
// Held for later (29 Dec 2026): this file is about score files, so their door is open here (`domain/held-for-later.ts`).
vi.mock("@/lib/domain/held-for-later", async (original) => ({ ...(await original<object>()), SCORE_FILES_HELD: false }));
vi.mock("@/lib/db", async (original) => {
  const real = await original<typeof import("@/lib/db")>();
  const { landsFreely } = await import("./lands-in-between");
  const first = {
    async updateMany({ args, query }: { args: never; query: (args: never) => Promise<unknown> }) {
      const { run } = meanwhile;
      if (run) {
        meanwhile.run = null;
        await landsFreely(run);
        meanwhile.ran += 1;
      }
      return query(args);
    },
  };
  return { ...real, prisma: real.prisma.$extends({ query: { scorecard: first, teamScorecard: first, match: first } } as never) };
});

const { importScores, importTeamScores, saveTeamScorecard } = await import("@/app/actions/tournament");
const { savePlayCard, savePlayMatchHoles } = await import("@/app/actions/play");

type Cell = number | "A" | "B" | "H" | null;
type Cells = Cell[];
/** A card with these on it, by the number on the card. */
const card = (on: Record<number, Cell>, holes = HOLES): Cells => Array.from({ length: holes }, (_, i) => on[i + 1] ?? null);
/** The page: which press on each hole is its last, by the number on the card. */
const PAGE = "zzthephoneofann";
const said = (seen: number, presses: Record<number, number>, holes = HOLES) => ({ p: PAGE, seen, n: Array.from({ length: holes }, (_, i) => presses[i + 1] ?? null) });
type Answer = { ok: boolean; error?: string; writeNo?: number; disputed?: number[] };
interface Row {
  cells: Cells;
  writeNo: number;
  sends: string;
}
interface Door {
  name: string;
  /** What the club holds before the file, and after it. */
  before: Cells;
  after: Cells;
  begun: () => Promise<unknown>;
  file: () => Promise<{ ok: boolean; written: number; problems?: string[] }>;
  save: (cells: Cells, read: Cells, from: ReturnType<typeof said>) => Promise<Answer>;
  row: () => Promise<Row>;
  /** What is pressed on holes 2 and 4. */
  mine: Cell;
  other: Cell;
  /** A Final result is on every hole; anything else is on the ones whose figure it changes. */
  whole?: true;
}

const json = (cells: Cells) => JSON.stringify(cells);
const matchRow = async (): Promise<Row> => {
  const row = await prisma.match.findUniqueOrThrow({ where: { id: ids.match }, select: { holes: true, writeNo: true, sends: true } });
  return { cells: JSON.parse(row.holes) as Cells, writeNo: row.writeNo, sends: row.sends };
};
const tapped = async (cells: Cells, read: Cells, from: unknown): Promise<Answer> => {
  atTheCodeOf(ids.singles);
  return savePlayMatchHoles(ids.match, cells as ("A" | "B" | "H" | null)[], { readHoles: read as ("A" | "B" | "H" | null)[], from });
};
const TAPS = card({ 1: "A", 2: "A" });
const tapsAreIn = () => prisma.match.update({ where: { id: ids.match }, data: { holes: json(TAPS) } });
/** 5 and 4, written out: nine halved, the next five won, and four not played. */
const RESULT = [...new Array<Cell>(9).fill("H"), ...new Array<Cell>(5).fill("A"), ...new Array<Cell>(4).fill(null)];

const STROKES: Door = {
  name: "a file of stroke cards (importScores)",
  before: card({ 1: 4, 2: 5 }), after: card({ 1: 4, 2: 6 }), mine: 3, other: 4,
  begun: () => prisma.scorecard.create({ data: { eventId: ids.event, stageId: ids.medal, playerId: ids.ann, strokes: json(card({ 1: 4, 2: 5 })), writeNo: 7 } }),
  file: () => importScores(ids.medal, "strokes", [{ playerId: ids.ann, strokes: card({ 1: 4, 2: 6 }) as number[] }]),
  save: async (cells, read, from) => {
    atTheCodeOf(ids.medal);
    return savePlayCard(cells as number[], { read: read as number[], from });
  },
  row: async () => {
    const row = await prisma.scorecard.findFirstOrThrow({ where: { stageId: ids.medal, playerId: ids.ann }, select: { strokes: true, writeNo: true, sends: true } });
    return { cells: JSON.parse(row.strokes) as Cells, writeNo: row.writeNo, sends: row.sends };
  },
};
const SIDES: Door = {
  ...STROKES,
  name: "a file of sides' cards (importTeamScores)",
  begun: () =>
    prisma.teamScorecard.create({ data: { eventId: ids.event, stageId: ids.scramble, matchId: "", teamId: ids.pair, playerId: "", strokes: json(card({ 1: 4, 2: 5 })), writeNo: 7 } }),
  file: () => importTeamScores(ids.scramble, [{ teamId: ids.pair, strokes: card({ 1: 4, 2: 6 }) as number[] }]),
  save: (cells, read, from) => saveTeamScorecard(ids.pair, "", "", cells as number[], undefined, read as number[], undefined, from),
  row: async () => {
    const row = await prisma.teamScorecard.findFirstOrThrow({ where: { stageId: ids.scramble, teamId: ids.pair }, select: { strokes: true, writeNo: true, sends: true } });
    return { cells: JSON.parse(row.strokes) as Cells, writeNo: row.writeNo, sends: row.sends };
  },
};
const WHO_WON: Door = {
  name: "a file of who won each hole (importScores)",
  before: TAPS, after: card({ 1: "A", 2: "H" }), mine: "B", other: "B",
  begun: tapsAreIn,
  file: () => importScores(ids.singles, "hole-results", [{ aId: ids.ann, bId: ids.ben, holes: card({ 1: "A", 2: "H" }) as ("A" | "H")[] }]),
  save: tapped, row: matchRow,
};
const RESULTS: Door = {
  name: "a file of results (importScores)",
  before: TAPS, after: RESULT, mine: "B", other: "B", whole: true,
  begun: tapsAreIn,
  file: () => importScores(ids.singles, "match-results", [{ aId: ids.ann, bId: ids.ben, winner: "A", margin: "5&4" }]),
  save: tapped, row: matchRow,
};
const DOORS = [STROKES, SIDES, WHO_WON, RESULTS];

const put = (cells: Cells, on: Record<number, Cell>): Cells => cells.map((c, i) => (i + 1 in on ? on[i + 1] : c));
/** What a door holds once these presses are in: on what the file said, or, over a Final result, which nobody played hole by hole, alone. */
const withMine = (door: Door, on: Record<number, Cell>): Cells => put(door.whole ? card({}) : door.after, on);
/** Asked about these holes. A Final result is refused whole and names none. */
const askedAbout = (door: Door, ...holes: number[]) => ({ ok: false, ...(door.whole ? {} : { disputed: holes }) });
/** What the club keeps for a hole, by the number on the card. */
const stampOn = (row: Row, hole: number, holes = HOLES) => readSends(row.sends, holes).holes[hole - 1];

beforeEach(async () => {
  Object.assign(meanwhile, { run: null, ran: 0 });
  await prisma.event.update({ where: { id: ids.event }, data: { status: "live", completedAt: null } });
  await prisma.stage.updateMany({ where: { eventId: ids.event }, data: { holes: HOLES } });
});

describe.each(DOORS)("$name", (door) => {
  const { before, after, mine, other } = door;
  /** The page was told what the club held, and the file comes in after it. */
  const theFileIsIn = async () => {
    await door.begun();
    const was = await door.row();
    expect(was.cells, "CONTROL: what stood").toEqual(before);
    expect(await door.file(), "CONTROL: the file is in").toMatchObject({ ok: true, written: 1 });
    const now = await door.row();
    expect(now.cells, "CONTROL: the file's figures").toEqual(after);
    return { told: was.writeNo, now };
  };

  it("(a) the page opened again, with a press from before the file: asked, not written, and Keep mine puts it in once", async () => {
    const { told, now } = await theFileIsIn();
    const sent = put(after, { 2: mine });
    const asked = await door.save(sent, after, said(told, { 2: 1 }));
    expect(asked, "the press from before the file went over the file's figure, and nobody was asked").toMatchObject(askedAbout(door, 2));
    expect(await door.row(), "nothing is written").toEqual(now);
    expect(await door.save(sent, after, said(asked.writeNo!, { 2: 2 })), "Keep mine is asked about again").toMatchObject({ ok: true });
    expect((await door.row()).cells).toEqual(withMine(door, { 2: mine }));
  });

  it("(b) hole 4 scored with the question about hole 2 up: still asked, not written, and Keep mine puts both in", async () => {
    const { told, now } = await theFileIsIn();
    const sent = put(after, { 2: mine, 4: other });
    const asked = await door.save(sent, after, said(told, { 2: 1, 4: 2 }));
    expect(asked, "the press from before the file went over the file's figure, and nobody was asked").toMatchObject(askedAbout(door, 2));
    expect(await door.row(), "nothing is written").toEqual(now);
    expect(await door.save(sent, after, said(asked.writeNo!, { 2: 3, 4: 4 }))).toMatchObject({ ok: true });
    expect((await door.row()).cells).toEqual(withMine(door, { 2: mine, 4: other }));
  });

  it(`a hole the file ${door.whole ? "says too is asked about: a Final result is on every hole" : "left as it was goes in, and nobody is asked"}`, async () => {
    const { told } = await theFileIsIn();
    for (const hole of [1, 4]) {
      const sent = put((await door.row()).cells, { [hole]: hole === 1 ? mine : other });
      const answer = await door.save(sent, (await door.row()).cells, said(told, { [hole]: hole }));
      expect(answer.ok, `hole ${hole}`).toBe(!door.whole);
    }
  });

  it("the number goes up by one, and what is kept is the file's figure on the hole it changed", async () => {
    const { told, now } = await theFileIsIn();
    expect(now.writeNo).toBe(told + 1);
    expect(stampOn(now, 2)).toMatchObject({ no: told + 1, value: after[1] });
    expect(stampOn(now, 1)).toEqual(door.whole ? expect.objectContaining({ no: told + 1, value: after[0] }) : null);
  });

  it("the same file twice: the second changes nothing, says nothing, and a page told of the first is not asked", async () => {
    const { now } = await theFileIsIn();
    expect(await door.file()).toMatchObject({ ok: true, written: 1 });
    const again = await door.row();
    expect({ cells: again.cells, sends: again.sends }).toEqual({ cells: now.cells, sends: now.sends });
    const sent = put(after, { 2: mine });
    expect(await door.save(sent, after, said(now.writeNo, { 2: 1 }))).toMatchObject({ ok: true });
    expect((await door.row()).cells).toEqual(withMine(door, { 2: mine }));
  });

  it("a press that lands between the file's read and its write is kept: an older one still on its way is not written after it", async () => {
    await door.begun();
    const was = await door.row();
    // The page's third press on hole 1 says what is there already: only what is kept of the presses moves.
    meanwhile.run = () => door.save(before, before, said(was.writeNo, { 1: 3 }));
    expect(await door.file(), "the file is written all the same").toMatchObject({ ok: true, written: 1 });
    expect(meanwhile.ran, "CONTROL: the press landed in between").toBe(1);
    const now = await door.row();
    expect(now.cells).toEqual(after);
    // Its first press on that hole, late, and read with the file's card.
    const late = await door.save(put(after, { 1: mine }), after, said(now.writeNo, { 1: 1 }));
    expect(late.ok, "CONTROL: an older press of one page is no question").toBe(true);
    expect((await door.row()).cells, "the older press was written: the file had wiped the newer one from what is kept").toEqual(after);
  });

  it("a completed tournament refuses the file first, and nothing moves", async () => {
    await door.begun();
    const was = await door.row();
    await prisma.event.update({ where: { id: ids.event }, data: { status: "completed", completedAt: new Date() } });
    expect(await door.file()).toMatchObject({ ok: false, written: 0 });
    expect(await door.row()).toEqual(was);
  });
});

describe("a card a file begins", () => {
  it.each([STROKES, SIDES])("$name: its figures are the file's, and a press from before it on one of them is asked about", async (door) => {
    expect(await door.file()).toMatchObject({ ok: true, written: 1 });
    const now = await door.row();
    expect(stampOn(now, 2)).toMatchObject({ no: 1, value: 6 });
    const asked = await door.save(put(now.cells, { 2: 3 }), now.cells, said(0, { 2: 1 }));
    expect(asked).toMatchObject({ ok: false, disputed: [2] });
    expect(await door.save(put(now.cells, { 4: 4 }), now.cells, said(0, { 4: 2 })), "a hole the file left blank is nobody's").toMatchObject({ ok: true });
  });

  it("in a match, it starts from the match's number: a phone told that number is asked nothing about a hole the file left blank", async () => {
    await prisma.match.update({ where: { id: ids.sideMatch }, data: { writeNo: 5 } });
    const file = await importTeamScores(ids.sides, [{ teamId: ids.blues, strokes: card({ 2: 6 }) as number[] }]);
    expect(file).toMatchObject({ ok: true, written: 1 });
    const row = await prisma.teamScorecard.findFirstOrThrow({ where: { matchId: ids.sideMatch, teamId: ids.blues }, select: { writeNo: true, sends: true } });
    expect(row.writeNo).toBe(6);
    expect(readSends(row.sends, HOLES).holes.map((s) => s?.value ?? null)).toEqual(card({ 2: 6 }));
  });
});

describe("a file of cards for a match, which is worked from them", () => {
  const fours = new Array<number>(HOLES).fill(4);
  const cards = () => importScores(ids.singles, "strokes", [{ playerId: ids.ann, strokes: fours }, { playerId: ids.ben, strokes: fours.map((v, i) => (i === 1 ? 3 : v)) }]);

  it("each hole whose result changed is the file's; one that came out the same is nobody's", async () => {
    await prisma.match.update({ where: { id: ids.match }, data: { holes: json(card({ 1: "H", 2: "A" })) } });
    const was = await matchRow();
    expect(await cards()).toMatchObject({ ok: true, written: 2 });
    const now = await matchRow();
    expect(now.cells).toEqual(new Array(HOLES).fill("H").map((h, i) => (i === 1 ? "B" : h)));
    expect(now.writeNo).toBe(was.writeNo + 1);
    expect(stampOn(now, 1), "halved before, and halved by the cards").toBeNull();
    // Kept under no Clear (0): a match worked from its cards is a score written, whatever it holds after.
    expect(stampOn(now, 2)).toEqual({ no: was.writeNo + 1, value: "B", under: 0 });
    // The same file again works the same result.
    expect(await cards()).toMatchObject({ ok: true, written: 2 });
    expect((await matchRow()).sends).toBe(now.sends);
  });

  it("a press that lands between the match's read and its write is kept, and the match is worked all the same", async () => {
    const was = await matchRow();
    const pressed = sendsColumn({ holes: was.sends === "" ? new Array(HOLES).fill(null) : readSends(was.sends, HOLES).holes, pages: [{ key: "zz.press", last: card({}).map((_, i) => (i === 4 ? 3 : 0)) }] });
    meanwhile.run = () => prisma.match.update({ where: { id: ids.match }, data: { sends: pressed } });
    expect(await cards()).toMatchObject({ ok: true, written: 2 });
    expect(meanwhile.ran, "CONTROL: it landed in between").toBe(1);
    const now = await matchRow();
    expect(now.cells[1]).toBe("B");
    // Which press it was; the sign says only that the hole has changed since (`domain/save-order.ts`).
    expect(Math.abs(readSends(now.sends, HOLES).pages.find((p) => p.key === "zz.press")?.last[4] ?? 0)).toBe(3);
  });

  it("after a Clear, it stays under that Clear", async () => {
    await tapsAreIn();
    expect(await clearTheMatch(ids.match)).toMatchObject({ ok: true });
    const cleared = (await matchRow()).writeNo;
    expect(await cards()).toMatchObject({ ok: true, written: 2 });
    expect(stampOn(await matchRow(), 2)).toEqual({ no: cleared + 1, value: "B", under: cleared });
  });
});

describe("a card with pick-ups, a round of nine holes, and a certified card", () => {
  it("a stroke card: a pick-up the file scores is a hole it changed, and one it leaves keeps its mark and its place in the order", async () => {
    await prisma.scorecard.create({
      data: { eventId: ids.event, stageId: ids.medal, playerId: ids.ann, strokes: json(card({ 1: 4, 2: 7, 3: 7 })), pickUpMarks: JSON.stringify(card({}).map((_, i) => (i === 1 || i === 2 ? true : null))), writeNo: 7 },
    });
    expect(await importScores(ids.medal, "strokes", [{ playerId: ids.ann, strokes: card({ 2: 6, 3: 7 }) as number[] }])).toMatchObject({ ok: true, written: 1 });
    const now = await STROKES.row();
    expect(now.cells).toEqual(card({ 1: 4, 2: 6, 3: 7 }));
    expect([now.writeNo, stampOn(now, 2), stampOn(now, 3)]).toEqual([8, expect.objectContaining({ no: 8, value: 6 }), null]);
  });

  it("a side's card: a ball picked up stays picked up under a file, so that hole is no change and the card's number stays", async () => {
    await prisma.teamScorecard.create({
      data: { eventId: ids.event, stageId: ids.scramble, matchId: "", teamId: ids.pair, playerId: "", strokes: json(card({ 1: 4 })), pickedUp: JSON.stringify(card({}).map((_, i) => i === 2)), writeNo: 7 },
    });
    expect(await importTeamScores(ids.scramble, [{ teamId: ids.pair, strokes: card({ 1: 4, 3: 5 }) as number[] }])).toMatchObject({ ok: true, written: 1 });
    const now = await SIDES.row();
    expect([now.writeNo, stampOn(now, 3)]).toEqual([7, null]);
  });

  it("a round of nine holes, on a card stored eighteen long: what is kept is nine long, and the press from before is asked about", async () => {
    await STROKES.begun();
    await prisma.stage.update({ where: { id: ids.medal }, data: { holes: 9 } });
    expect(await STROKES.file()).toMatchObject({ ok: true, written: 1 });
    const now = await STROKES.row();
    const kept = readSends(now.sends, 9).holes;
    expect([now.writeNo, kept.length, kept[1]]).toEqual([8, 9, expect.objectContaining({ no: 8, value: 6 })]);
    const nine = now.cells.slice(0, 9);
    expect(await STROKES.save(put(nine, { 2: 3 }), nine, said(7, { 2: 1 }, 9))).toMatchObject({ ok: false, disputed: [2] });
  });

  it("a certified card: the file goes over it as it did, and a player's late press is refused as a certified card", async () => {
    await STROKES.begun();
    await prisma.scorecard.updateMany({ where: { stageId: ids.medal, playerId: ids.ann }, data: { status: "certified", certifiedBy: "zz-Ann", certifiedAt: new Date(Date.now() - 3_600_000) } });
    expect(await STROKES.file()).toMatchObject({ ok: true, written: 1 });
    const now = await STROKES.row();
    const late = await STROKES.save(put(now.cells, { 2: 3 }), now.cells, said(7, { 2: 1 }));
    // It names the hole that would have changed beside the certified card, as for any score written since (`certificate`).
    expect({ ok: late.ok, error: late.error, disputed: late.disputed }).toEqual({ ok: false, error: CERTIFIED_CARD_REFUSAL, disputed: [2] });
    expect(await STROKES.row()).toEqual(now);
  });
});
