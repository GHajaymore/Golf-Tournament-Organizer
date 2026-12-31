import { beforeEach, describe, expect, it, vi } from "vitest";
import { BLANK_KEEPS_WORDS, HOLES_REPLACE_RESULT_WORDS, noHolesWords, notScoresWords, parseScoreCsv, RESULT_REPLACES_WORDS } from "@/lib/domain/score-import";
import { act, pressable } from "./pressable";

/**
 * A BLANK IN A SCORE FILE LEAVES THE SAVED SCORE ALONE (H9 F9, 13 Dec 2026).
 *
 * A player keeps the 12th on their phone; the night's file has that hole blank. The file was written over the card whole,
 * so the 12th went, and the check before Import said only "1 of 1 row ready". Here the file is read by the screen's own
 * parser and imported by the real action, on a stand-in database holding what the club had, for each kind of card a file
 * can hold: a player's, one that scores a match, a side's, and a match's holes.
 */
type Row = Record<string, unknown>;
const fake = vi.hoisted(() => {
  const state = { format: "Stroke Play", type: "Stroke Play Round", card: null as Record<string, unknown> | null, side: null as Record<string, unknown> | null, matchCard: null as Record<string, unknown> | null, match: null as Record<string, unknown> | null };
  const answers: Record<string, (a: never) => unknown> = {
    "stage.findFirst": () => ({ id: "s", eventId: "e", position: 0, type: state.type, format: state.format, holes: 9, nine: "front", scoringBasis: "gross", scoreInput: "", matchKeptBy: "", closedAt: null }),
    "stage.findUnique": () => answers["stage.findFirst"](undefined as never),
    "player.findMany": () => [{ id: "ann", name: "Ann Zz", status: "confirmed" }, { id: "ben", name: "Ben Zz", status: "confirmed" }],
    "team.findMany": () => [{ id: "t", name: "Oaks", stageId: "s", members: [{ playerId: "ann", player: { name: "Ann Zz" } }, { playerId: "ben", player: { name: "Ben Zz" } }], rounds: [] }],
    "match.findMany": () => (state.match ? [state.match] : []),
    "match.findFirst": () => state.match,
    "scorecard.findMany": () => (state.card ? [state.card] : []),
    "scorecard.findUnique": () => state.card,
    "teamScorecard.findUnique": () => state.side,
    // The card read again just before the file's write, for what is kept of its presses (27 Dec 2026).
    "scorecard.findFirst": () => state.card,
    "teamScorecard.findFirst": () => state.side,
    "matchScorecard.findUnique": () => state.matchCard,
    "scorecard.upsert": (a: { update: object; create: object }) => (state.card = state.card ? { ...state.card, ...a.update } : { ...a.create }),
    "teamScorecard.upsert": (a: { update: object; create: object }) => (state.side = state.side ? { ...state.side, ...a.update } : { ...a.create }),
    "matchScorecard.upsert": (a: { update: object; create: object }) => (state.matchCard = state.matchCard ? { ...state.matchCard, ...a.update } : { ...a.create }),
    "match.updateMany": (a: { data: object }) => ((state.match = { ...state.match!, ...a.data }), { count: 1 }),
    // A file writes only over the card it read (D19): the swap lands while the row still holds what was read, and a first card is an insert.
    "scorecard.updateMany": (a: { where: { status?: unknown; strokes?: unknown }; data: object }) =>
      state.card && state.card.status === a.where.status && state.card.strokes === a.where.strokes ? ((state.card = { ...state.card, ...a.data }), { count: 1 }) : { count: 0 },
    "scorecard.createMany": (a: { data: object[] }) => (state.card ? { count: 0 } : ((state.card = { ...a.data[0] }), { count: 1 })),
    "teamScorecard.updateMany": (a: { where: { strokes?: unknown }; data: object }) =>
      state.side && state.side.strokes === a.where.strokes ? ((state.side = { ...state.side, ...a.data }), { count: 1 }) : { count: 0 },
    "teamScorecard.createMany": (a: { data: object[] }) => (state.side ? { count: 0 } : ((state.side = { ...a.data[0] }), { count: 1 })),
  } as never;
  const model = (name: string) =>
    new Proxy({}, { get: (_t, op: string) => async (a: never) => (answers[`${name}.${op}`] ? answers[`${name}.${op}`](a) : op === "findMany" ? [] : op.endsWith("Many") ? { count: 0 } : op === "count" ? 0 : null) });
  const prisma: object = new Proxy({}, { get: (_t, name: string) => (name === "$transaction" ? async (f: ((db: object) => unknown) | unknown[]) => (typeof f === "function" ? f(prisma) : Promise.all(f)) : name === "$queryRaw" ? async () => [] : name === "$executeRaw" ? async () => 1 : name === "then" ? undefined : model(name)) });
  return { state, prisma };
});
// Held for later (29 Dec 2026): this file is about score files, so their door is open here (`domain/held-for-later.ts`).
vi.mock("@/lib/domain/held-for-later", async (original) => ({ ...(await original<object>()), SCORE_FILES_HELD: false }));
vi.mock("@/lib/services/course-not-chosen", async (orig) => ({ ...(await orig<object>()), courseNotChosenRefusal: async () => null }));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("@/lib/auth", () => ({ getSession: async () => ({ eventId: "e", email: "zz-desk@example.invalid", name: "Desk", role: "admin", viewRole: "admin", userId: "", accountId: "" }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/services/tournament-status", async (orig) => ({ ...(await orig<object>()), refuseScoreWriteIfCompleted: async () => null }));
vi.mock("@/lib/services/round-handicap", async (orig) => ({ ...(await orig<object>()), freezeRoundHandicaps: async () => {}, handicapsFollowAgain: async () => false }));
vi.mock("@/lib/services/match-from-cards", async (orig) => ({ ...(await orig<object>()), deriveMatchFromItsCards: async () => true, recomputeTeamMatch: async () => true }));
const { importScores, importTeamScores } = await import("@/app/actions/tournament");
const { ScoreImport } = await import("@/components/ScoreImport");

const FIELD = [{ id: "ann", name: "Ann Zz" }, { id: "ben", name: "Ben Zz" }];
const n = null;
/** The round is nine holes: what is asked about is the first four, and the other five are 4s in the file and at the club. */
const REST = [4, 4, 4, 4, 4];
const saved = (v: unknown) => {
  const card = JSON.parse((v as { strokes: string }).strokes) as (number | null)[];
  expect(card.slice(4)).toEqual(REST);
  return card.slice(0, 4);
};
const file = (line: string) => parseScoreCsv(`Player,1,2,3,4,5,6,7,8,9\n${line},4,4,4,4,4`, "strokes", FIELD, 9).strokeRows.map((r) => ({ playerId: r.playerId, strokes: r.strokes }));
const held = (strokes: (number | null)[], status = "entered"): Row => ({ id: "c", eventId: "e", stageId: "s", playerId: "ann", strokes: JSON.stringify([...strokes, ...REST]), status, pickUpMarks: null, pickedUp: "" });

beforeEach(() => {
  Object.assign(fake.state, { format: "Stroke Play", type: "Stroke Play Round", card: null, side: null, matchCard: null, match: null });
});

describe("a player's card", () => {
  it("keeps the hole a phone saved where the file has it blank or a dash, and takes the file's on the rest", async () => {
    for (const line of ["Ann Zz,4,5,,3", "Ann Zz,4,5,-,3"]) {
      fake.state.card = held([4, 6, 7, n]);
      expect((await importScores("s", "strokes", file(line))).ok).toBe(true);
      expect(saved(fake.state.card)).toEqual([4, 5, 7, 3]);
    }
  });
  it("a file in two halves makes one whole card, returned", async () => {
    await importScores("s", "strokes", file("Ann Zz,4,5,,"));
    expect([saved(fake.state.card), fake.state.card!.status ?? "entered"]).toEqual([[4, 5, n, n], "entered"]);
    await importScores("s", "strokes", file("Ann Zz,,,6,3"));
    expect([saved(fake.state.card), fake.state.card!.status]).toEqual([[4, 5, 6, 3], "certified"]);
  });
  it("a row that says nothing new of a card signs nothing and changes no approval", async () => {
    fake.state.card = held([4, 5, 6, 3]);
    await importScores("s", "strokes", [{ playerId: "ann", strokes: new Array(9).fill(n) }]);
    expect([saved(fake.state.card), fake.state.card!.status]).toEqual([[4, 5, 6, 3], "entered"]);
    fake.state.card = held([4, 5, 6, 3], "approved");
    await importScores("s", "strokes", file("Ann Zz,4,,6,3"));
    expect([saved(fake.state.card), fake.state.card!.status]).toEqual([[4, 5, 6, 3], "approved"]);
  });
  it("CONTROL: a card the file changes is changed, and an approved one goes back to returned", async () => {
    fake.state.card = held([4, 5, 6, 3], "approved");
    await importScores("s", "strokes", file("Ann Zz,4,5,6,4"));
    expect([saved(fake.state.card), fake.state.card!.status]).toEqual([[4, 5, 6, 4], "certified"]);
  });
});

describe("a figure that cannot be a score is not a blank", () => {
  const junk = [{ playerId: "ann", strokes: [4, 31, n, 3, ...REST] }];
  const said = 'Ann Zz: hole 2 reads "31". No card can hold that, so this row was not taken. Scores already saved stay.';
  it("a player's row is left out and named, over a saved card and over none", async () => {
    for (const card of [held([4, 6, 7, 5], "approved"), null]) {
      fake.state.card = card && { ...card };
      expect(await importScores("s", "strokes", junk)).toMatchObject({ ok: false, written: 0, problems: [said] });
      expect(fake.state.card).toEqual(card);
    }
  });
  it("and so is a partner's, on a side's card", async () => {
    const side = held([4, 6, 7, 5]);
    Object.assign(fake.state, { format: "Four-Ball", side: { ...side } });
    expect(await importTeamScores("s", junk)).toMatchObject({ ok: false, written: 0, problems: [said] });
    expect(fake.state.side).toEqual(side);
  });
  it("a net score is asked as the gross it makes, and a blank is never a fault", () => {
    const shot = (v: number, i: number) => v + (i === 1 ? 1 : 0);
    expect(notScoresWords("Ann Zz", [30, 30, n], shot)).toContain("Ann Zz: hole 2 is 30 net, which is 31 gross. ");
    expect(notScoresWords("Ann Zz", [30, 29, n, undefined, ""], shot)).toBeNull();
  });
  it("the check before Import names the player and the hole, and says the saved scores stay", () => {
    const res = parseScoreCsv("Player,1,2,3\nAnn Zz,4,99,\nBen Zz,4,5,", "net-strokes", FIELD, 3);
    expect([res.ready, res.problems]).toEqual([1, [{ row: 2, message: 'Hole 2 reads "99" — that isn\'t a stroke count. Ann Zz\'s row is not taken, and scores already saved stay.' }]]);
  });
});

describe("the other cards a file can hold", () => {
  it("a card that scores a match", async () => {
    Object.assign(fake.state, { format: "Match Play", type: "Round Robin", match: { id: "m", eventId: "e", stageId: "s", playerAId: "ann", playerBId: "ben", holes: "[]", resultOnly: "" }, matchCard: held([4, 6, 7, n]) });
    const res = await importScores("s", "strokes", file("Ann Zz,4,5,,3"));
    expect(res.problems ?? []).toEqual([]);
    expect(saved(fake.state.matchCard)).toEqual([4, 5, 7, 3]);
  });
  it("a side's card", async () => {
    Object.assign(fake.state, { format: "Four-Ball", side: held([4, 6, 7, n]) });
    const res = await importTeamScores("s", file("Ann Zz,4,5,,3"));
    expect(res.problems ?? []).toEqual([]);
    expect(saved(fake.state.side)).toEqual([4, 5, 7, 3]);
  });
  it("who won each hole: a tapped hole stays, but never the holes a final result was written out as", async () => {
    const tapped = () => (JSON.parse(fake.state.match!.holes as string) as unknown[]).slice(0, 4);
    const match = { id: "m", eventId: "e", stageId: "s", playerAId: "ann", playerBId: "ben", holes: JSON.stringify(["A", "B", "H", n, n, n, n, n, n]), resultOnly: "" };
    Object.assign(fake.state, { format: "Match Play", type: "Round Robin", match });
    const row = { aId: "ben", bId: "ann", holes: ["B", n, n, "A"] as ("A" | "B" | "H" | null)[] };
    await importScores("s", "hole-results", [row]);
    expect(tapped()).toEqual(["A", "B", "H", "B"]);
    const written = ["A", "H", "H", "H", "H", "H", "H", "H", "H"];
    fake.state.match = { ...match, holes: JSON.stringify(written), resultOnly: JSON.stringify({ card: written, front: null, back: null }) };
    await importScores("s", "hole-results", [row]);
    expect(tapped()).toEqual(["A", n, n, "B"]);
  });

  const written = ["A", "H", "H", "H", "H", "H", "H", "H", "H"];
  const finalResult = { id: "m", eventId: "e", stageId: "s", playerAId: "ann", playerBId: "ben", holes: JSON.stringify(written), resultOnly: JSON.stringify({ card: written, front: n, back: n }), forfeitedBy: "", scoreStatus: "pending", confirmedById: n, confirmedBy: "", scoredAt: new Date(0), enteredBy: "Desk" };
  const HELD: Record<string, Row> = {
    "a final result": finalResult,
    "a result signed off": { ...finalResult, scoreStatus: "confirmed", confirmedById: "u", confirmedBy: "Desk" },
    "a match conceded": { ...finalResult, holes: JSON.stringify(["A", "B", n, n, n, n, n, n, n]), resultOnly: "", forfeitedBy: "ben" },
  };
  it.each(Object.entries(HELD))("who won each hole, a row with every hole blank, over %s: the match is as it was, and that is said", async (_what, held) => {
    Object.assign(fake.state, { format: "Match Play", type: "Round Robin", match: { ...held } });
    const rows = parseScoreCsv("Player A,Player B,1,2,3,4,5,6,7,8,9\nAnn Zz,Ben Zz,,,,,,,,,", "hole-results", FIELD, 9).matchRows;
    expect(rows).toHaveLength(1);
    const res = await importScores("s", "hole-results", rows.map((r) => ({ aId: r.aId, bId: r.bId, holes: r.holes })));
    expect(fake.state.match).toEqual(held);
    expect(res).toMatchObject({ ok: false, written: 0, problems: [noHolesWords(1)] });
  });
});

describe("what the importer says before Import is pressed", () => {
  const check = async (format: string, text: string, shape = "") => {
    const phone = await pressable(<ScoreImport stageId="s" format={format} holes={9} field={FIELD} />);
    if (shape) phone.press(phone.button(new RegExp(shape)));
    const box = phone.box.all().find((x) => x.nodeName === "TEXTAREA")!;
    phone.fire(box, "onChange", { target: { value: text } });
    const said = phone.text();
    phone.close();
    return said;
  };
  it("a file with a blank hole says the saved score stays; a full one says nothing of it", async () => {
    const head = "Player,1,2,3,4,5,6,7,8,9\n";
    expect(await check("Stroke Play", `${head}Ann Zz,4,5,,3,4,4,4,4,4`)).toContain(BLANK_KEEPS_WORDS);
    const full = await check("Stroke Play", `${head}Ann Zz,4,5,6,3,4,4,4,4,4`);
    expect(full).toContain("1 of 1 row ready to import");
    expect(full).not.toContain(BLANK_KEEPS_WORDS);
  });
  it("a file of holes says they replace a final result, and one with no hole filled in says nothing of it", async () => {
    const head = "Player A,Player B,1,2,3,4,5,6,7,8,9\nAnn Zz,Ben Zz,";
    const some = await check("Match Play", `${head}A,H,,,,,,,`, "Who won each hole");
    expect(some).toContain(HOLES_REPLACE_RESULT_WORDS);
    expect(some).toContain(BLANK_KEEPS_WORDS);
    expect(await check("Match Play", `${head},,,,,,,,`, "Who won each hole")).not.toContain(HOLES_REPLACE_RESULT_WORDS);
  });
  it("another file chosen that cannot be read: the first one's scores are gone from the box, and there is nothing to import", async () => {
    const phone = await pressable(<ScoreImport stageId="s" format="Stroke Play" holes={9} field={FIELD} />);
    const choose = async (bytes: Uint8Array) => {
      await phone.fire(phone.box.all().find((x) => x.nodeName === "INPUT" && x.props.type === "file")!, "onChange", { target: { files: [{ arrayBuffer: async () => bytes.slice().buffer }] } });
      await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
    };
    await choose(new TextEncoder().encode("Player,1,2,3,4,5,6,7,8,9\nAnn Zz,4,5,6,3,4,4,4,4,4"));
    // CONTROL: the first file is there, ready to go in.
    expect(phone.text()).toContain("1 of 1 row ready to import");
    await choose(Uint8Array.from([0x50, 0x4b, 0, 0]));
    expect(phone.text()).toContain("That file could not be read as text, so nothing was imported.");
    expect(phone.text()).not.toContain("ready to import");
    phone.close();
  });
  it("a card inside another line's quoted cell: she is told which line to look at before Import, and again after it", async () => {
    fake.state.card = held([4, 6, 7, n]);
    const LOOK = "Check line 2 (Ann Zz): a cell in quotes runs on to line 3, which looks like a line of its own. If it is, take the quote marks out and import the file again.";
    const phone = await pressable(<ScoreImport stageId="s" format="Stroke Play" holes={9} field={FIELD} />);
    phone.fire(phone.box.all().find((x) => x.nodeName === "TEXTAREA")!, "onChange", { target: { value: 'Player,1,2,3,4,5,6,7,8,9,Total\nAnn Zz,4,5,6,3,4,4,4,4,4,"38\nBen Zz,5,5,5,5,5,5,5,5,5,45"' } });
    expect(phone.text()).toContain("1 of 1 row ready to import");
    expect(phone.text()).toContain(LOOK);
    await act(async () => void phone.press(phone.button(/Import 1 row/)));
    await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
    expect(phone.text()).toContain("Imported 1 row.");
    expect(phone.text()).toContain(LOOK);
    phone.close();
  });
  it("a file of results says they replace what is there", async () => {
    expect(await check("Match Play", "Player A,Player B,Winner,Margin\nAnn Zz,Ben Zz,Ann Zz,3&2", "Final results only")).toContain(RESULT_REPLACES_WORDS);
  });
});
