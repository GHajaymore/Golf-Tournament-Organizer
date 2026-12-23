import "dotenv/config";
import { isValidElement, type ReactElement } from "react";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * AN UNSENT SCORE FOR A MATCH THE PAGE NO LONGER DRAWS, ON REAL ROWS (Test Engineer, 23 Dec 2026, before the build).
 *
 * Two halves the phone's own file (the same name, `.test.tsx`) cannot hold:
 *
 *   1. WHAT THE CLUB IS TOLD. The block only sends the copy as it was made; that the club then writes a line, and tells Bea
 *      she is no longer in the final, is the doors' own work and is there already. CONTROL: green on the base, at all four
 *      doors a copy can go through. If one of them asked "is she in this match?" first, every stranded copy would end as a
 *      card kept on her phone and the committee would never hear of it.
 *   2. WHICH MATCHES THE PAGE SAYS ARE BEA'S (`mine`). Every one it knows of, not the one it draws and not only those it
 *      may show: a copy for a match she still has is its own card's to send. RED on the base: the pages say nothing.
 *
 * Bea keeps the final, Ann v Bea (Ann side A). The rule then names Cat and Ann, and the secretary draws it again.
 * Invented names, `@example.invalid`, every row under one mark and deleted after.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/an-unsent-match-score-finds-the-club-after-a-new-draw.audit.test.ts
 */

const TAG = "zz-unsent-redraw";
const at = (who: string) => `${TAG}.${who}@example.invalid`;
const session = { eventId: "", email: at("secretary"), viewRole: "admin", name: `${TAG} secretary`, role: "admin", userId: `${TAG}-user`, accountId: "" };
let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/auth", async (original) => ({ ...(await original<object>()), getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", async (original) => ({ ...(await original<object>()), getPlaySession: async () => play, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/page-helpers", async (original) => ({ ...(await original<object>()), requirePlayingViewer: async () => ({ ...session, guest: null }) }));

const { createSingleMatch, keepMyMatchHoles, keepMyMatchCard } = await import("@/app/actions/tournament");
const { savePlayMatchHoles, savePlayMatchCard } = await import("@/app/actions/play");
const { default: MyMatchPage } = await import("@/app/(player)/me/match/page");
const { default: PlayPage } = await import("@/app/play/page");
const { KeptCards } = await import("@/components/KeptCards");
const { PlayClient } = await import("@/components/PlayClient");

const prisma = new PrismaClient();
type Won = "A" | "B" | "H" | null;
type Answer = { ok: boolean; error?: string; forGood?: true };
const PARS = new Array(18).fill(4);
const NONE: Won[] = new Array(18).fill(null);
const BLANK: (number | null)[] = new Array(18).fill(null);

const asStaff = () => void Object.assign(session, { email: at("secretary"), role: "admin", viewRole: "admin", name: `${TAG} secretary` });
const asBea = () => void Object.assign(session, { email: at("bea"), role: "player", viewRole: "player", name: `${TAG} bea` });

async function cleanup() {
  const clubs = await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  await prisma.event.deleteMany({ where: { organizationId: { in: clubs.map((c) => c.id) } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
beforeAll(cleanup, 60_000);
beforeEach(() => {
  play = null;
  asStaff();
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

let n = 0;
/** A live tournament whose one round is the final, made Ann v Bea by the secretary's own press. */
async function final(keptBy: "holes" | "cards" = "holes") {
  n += 1;
  asStaff();
  const org = await prisma.organization.create({ data: { name: `${TAG} ${n} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${TAG} ${n}`, status: "live", launchedAt: new Date(), shape: "single", format: "match",
      dates: "", course: `${TAG} course`, city: "", address: "", regDeadline: "", shareToken: `${TAG}-${process.pid}-${n}-${Date.now()}`,
      scoreEntryBy: "players", scoreEntryWindow: "during", playerAccess: "code",
      customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(PARS.map((_, i) => i + 1)),
    },
  });
  const eventId = event.id;
  session.eventId = eventId;
  const group = await prisma.group.create({ data: { eventId, name: "Flight 1", position: 0 } });
  const ids = {} as Record<"ann" | "bea" | "cat", string>;
  for (const [i, who] of (["ann", "bea", "cat"] as const).entries()) {
    ids[who] = (await prisma.player.create({ data: { eventId, groupId: group.id, name: `${TAG} ${who}`, email: at(who), seed: i + 1, handicap: 10, status: "confirmed" } })).id;
    await prisma.account.create({ data: { eventId, email: at(who), name: `${TAG} ${who}`, role: "player" } });
  }
  await prisma.account.create({ data: { eventId, email: at("secretary"), name: `${TAG} secretary`, role: "admin" } });
  const rule = (a: string, b: string) => JSON.stringify({ kind: "named", a, b });
  const stage = await prisma.stage.create({
    data: {
      eventId, position: 0, type: "Single Match Stage", format: "Match Play", holes: 18, scoringBasis: "gross",
      scoreInput: keptBy === "cards" ? "gross-cards" : "hole-results", singleMatchRule: rule(ids.ann, ids.bea),
    },
  });
  expect(await createSingleMatch(stage.id)).toEqual({ ok: true });
  const match = await prisma.match.findFirstOrThrow({ where: { eventId, stageId: stage.id } });
  expect([match.playerAId, match.playerBId], "CONTROL: the final is Ann v Bea, Ann side A").toEqual([ids.ann, ids.bea]);
  const drawAgain = async () => {
    asStaff();
    await prisma.stage.update({ where: { id: stage.id }, data: { singleMatchRule: rule(ids.cat, ids.ann) } });
    expect(await createSingleMatch(stage.id, true)).toEqual({ ok: true });
    const now = await prisma.match.findUniqueOrThrow({ where: { id: match.id } });
    expect([now.playerAId, now.playerBId], "CONTROL: drawn again as Cat v Ann").toEqual([ids.cat, ids.ann]);
  };
  /** Another round of the same tournament, with matches in it. */
  const round = async (type: string, lineupPublished: boolean, pairs: Array<[string, string]>) => {
    const s = await prisma.stage.create({ data: { eventId, position: 1, type, format: "Match Play", holes: 18, scoringBasis: "gross", scoreInput: "hole-results", lineupPublished } });
    const matches: string[] = [];
    for (const [a, b] of pairs) matches.push((await prisma.match.create({ data: { eventId, stageId: s.id, groupId: group.id, round: 1, playerAId: a, playerBId: b, holes: JSON.stringify(NONE) } })).id);
    return { stageId: s.id, matches };
  };
  const beaAtTheCode = (stageId = stage.id) => void (play = { eventId, stageId, playerId: ids.bea, playerName: `${TAG} bea`, roundLabel: "Final" });
  return { eventId, stageId: stage.id, matchId: match.id, ids, drawAgain, round, beaAtTheCode };
}
type Final = Awaited<ReturnType<typeof final>>;

const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const [ANN, BEA, CAT] = ["ann", "bea", "cat"].map((who) => literal(`${TAG} ${who}`));
/** The ruling's sentence for a player no longer in it, and the club's line for a send that says its pair. */
const toldBea = (what: string) => new RegExp(`^This final was drawn again and you are no longer in it: it is now ${CAT} v ${ANN}\\. ${what} not saved, and the club has been told\\.$`, "i");
const clubsLine = (what: string, ends: string) => new RegExp(`^${BEA}['’]s phone sent ${what} for ${ANN} v ${BEA}, after the final was drawn again as ${CAT} v ${ANN}\\. ${ends} not saved\\.$`, "i");
const HOLES = { told: toldBea(`Your ["“]hole 1 won by ${ANN}["”] was`), line: clubsLine(`hole 1 won by ${ANN}`, "It was") };
const SCORES = { told: toldBea("Your scores for holes 1 and 2 were"), line: clubsLine(`${BEA}['’]s scores, hole 1: 5, hole 2: 4,`, "They were") };
const ONE_WON: Won[] = NONE.map((_, i) => (i === 0 ? "A" : null));
const TWO_SCORES = BLANK.map((_, i) => (i === 0 ? 5 : i === 1 ? 4 : null));

describe("the copy as it was made, sent by Bea after the redraw (CONTROL: green on the base, at all four doors)", () => {
  type Row = { door: string; keptBy: "holes" | "cards"; says: { told: RegExp; line: RegExp }; send: (w: Final, seen: [string, string]) => Promise<Answer> };
  const ROWS: Row[] = [
    { door: "My match, tapped", keptBy: "holes", says: HOLES, send: (w, seen) => keepMyMatchHoles(w.matchId, ONE_WON, NONE, seen, w.eventId) as Promise<Answer> },
    { door: "My match, her strokes", keptBy: "cards", says: SCORES, send: (w, seen) => keepMyMatchCard(w.matchId, TWO_SCORES, BLANK, seen, w.eventId) as Promise<Answer> },
    { door: "the round code, tapped", keptBy: "holes", says: HOLES, send: (w, seen) => savePlayMatchHoles(w.matchId, ONE_WON, { readHoles: NONE, seen, madeIn: `${w.eventId}|${w.stageId}` }) as Promise<Answer> },
    { door: "the round code, her strokes", keptBy: "cards", says: SCORES, send: (w, seen) => savePlayMatchCard(w.matchId, TWO_SCORES, { read: BLANK, seen, madeIn: `${w.eventId}|${w.stageId}` }) as Promise<Answer> },
  ];
  it.each(ROWS)("$door: told she is no longer in it, for good; ONE club line naming her phone, what it held and Ann v Bea; nothing on Cat v Ann; the same send again adds no line", async ({ keptBy, says, send }) => {
    const w = await final(keptBy);
    await w.drawAgain();
    asBea();
    w.beaAtTheCode();
    for (const time of ["first", "second"]) {
      const res = await send(w, [w.ids.ann, w.ids.bea]);
      expect(res.ok, `the ${time} send was TAKEN for a pair that is no longer drawn`).toBe(false);
      expect(res.error, `the ${time} send is not answered in the ruling's words`).toMatch(says.told);
      expect(res.forGood, `the ${time} send is not marked as the last word: the phone would keep the card and say nobody was told`).toBe(true);
    }
    const lines = (await prisma.auditLog.findMany({ where: { eventId: w.eventId }, select: { detail: true } })).map((l) => l.detail).filter((d) => /phone sent/i.test(d));
    expect(lines, "not ONE line in Recent changes").toHaveLength(1);
    expect(lines[0]).toMatch(says.line);
    const now = await prisma.match.findUniqueOrThrow({ where: { id: w.matchId } });
    expect(JSON.parse(now.holes), "Bea's hole is on Cat v Ann").toEqual(NONE);
    const cards = await prisma.matchScorecard.findMany({ where: { matchId: w.matchId }, select: { strokes: true } });
    expect(cards.filter((c) => (JSON.parse(c.strokes) as unknown[]).some((v) => v !== null)), "Bea's strokes are on Cat v Ann").toEqual([]);
  });
});

/** Every element of a drawn page, however deep. */
function partsOf(node: unknown, out: ReactElement<Record<string, unknown>>[] = []): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) for (const one of node) partsOf(one, out);
  else if (isValidElement(node)) {
    const part = node as ReactElement<Record<string, unknown>>;
    out.push(part);
    partsOf(part.props.children, out);
  }
  return out;
}
/** THE ONE ADAPTER: what each page tells the block of whose matches it knows (`mine`), sorted; it fails where the page says nothing. */
function mineOf(drawn: unknown, door: "me" | "code"): string[] {
  const parts = partsOf(drawn);
  const block = door === "me" ? parts.find((p) => p.type === KeptCards)?.props : (parts.find((p) => p.type === PlayClient)?.props.keptCards as Record<string, unknown> | undefined);
  expect(block, "CONTROL: the page draws the kept cards").toBeDefined();
  expect(Array.isArray(block?.mine), "the page does not tell the block which matches are Bea's (design, section 1: `mine`)").toBe(true);
  return [...(block?.mine as string[])].sort();
}
const myMatch = (m?: string) => MyMatchPage({ searchParams: Promise.resolve(m ? { m } : {}) });
const playPage = (m?: string) => PlayPage({ searchParams: Promise.resolve(m ? { m } : {}) });

describe("which matches each page says are Bea's (RED on the base: neither page says)", () => {
  it("My match: every match of hers in the tournament, not only the one on the screen; the final she has left is not one", async () => {
    const w = await final();
    const pool = await w.round("Round Robin", true, [[w.ids.bea, w.ids.cat], [w.ids.bea, w.ids.ann], [w.ids.ann, w.ids.cat]]);
    asBea();
    expect(mineOf(await myMatch(pool.matches[0]), "me")).toEqual([w.matchId, pool.matches[0], pool.matches[1]].sort());
    await w.drawAgain();
    asBea();
    expect(mineOf(await myMatch(pool.matches[0]), "me"), "the final, drawn again without her, is still called hers").toEqual([pool.matches[0], pool.matches[1]].sort());
  });

  it("My match, and no match left at all: an empty list, so the final's copy is found", async () => {
    const w = await final();
    await w.drawAgain();
    asBea();
    expect(mineOf(await myMatch(), "me")).toEqual([]);
  });

  it("the round code: every match of hers in the round, not only the one on the screen", async () => {
    const w = await final();
    const pool = await w.round("Round Robin", true, [[w.ids.bea, w.ids.cat], [w.ids.bea, w.ids.ann], [w.ids.ann, w.ids.cat]]);
    w.beaAtTheCode(pool.stageId);
    expect(mineOf(await playPage(pool.matches[0]), "code")).toEqual([pool.matches[0], pool.matches[1]].sort());
  });

  it("the round code, the final drawn again: an empty list, over 'No match for you in …'", async () => {
    const w = await final();
    await w.drawAgain();
    w.beaAtTheCode();
    expect(mineOf(await playPage(), "code")).toEqual([]);
  });

  it("a cup lineup taken back: her match is off the screen and still hers, at both doors; sent now it would be refused, and put away as not saved", async () => {
    const w = await final();
    const cup = await w.round("Team Session", false, [[w.ids.ann, w.ids.bea]]);
    await w.drawAgain();
    asBea();
    expect(mineOf(await myMatch(), "me"), "My match calls a match she still has nobody's").toEqual(cup.matches);
    w.beaAtTheCode(cup.stageId);
    expect(mineOf(await playPage(), "code"), "the round code calls a match she still has nobody's").toEqual(cup.matches);
  });
});
