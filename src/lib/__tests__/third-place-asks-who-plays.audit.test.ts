import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { thirdPlaceCard } from "../domain/knockout-ties";
import { loadEventState } from "../services/tournament";

/**
 * STROKES BELONG TO THE PLAYER WHO PLAYED THEM, NEVER TO WHOEVER TAKES HIS PLACE (QA's question 8, 20 Dec 2026).
 *
 * The play-off for third is made from the two beaten semi-finalists. With a score on it and no hole decided yet, a
 * semi-final could still be changed under it: the other player came in, and the card stayed with the place. His first hole
 * was then worked against strokes somebody else had played.
 *
 * The figures are QA's and are worked by hand: a, b, c and d are the four players; a beat b, c beat d, so the play-off is
 * b v d, on gross scores. b has a 4 on hole 1 and d has nothing.
 *
 * Below them, the rest of the rule: every other thing that can be on the play-off, the same play-off with nothing on it
 * (it follows, as it always did), and the phone that still shows the player who has gone.
 *
 * Needs a live DATABASE_URL:
 *   npx vitest run --config vitest.audit.config.ts
 */

let session: { eventId: string; email: string; viewRole: string; name: string; role: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { recordTieResult, setBracketWinner, createThirdPlaceMatch, clearMatch, saveMatchScorecard, saveMatchHoles, disputeMatch } = await import("@/app/actions/tournament");
const { undoTieResult } = await import("@/app/actions/knockout-results");

const prisma = new PrismaClient();
/** A second connection: a player's phone, saving at the same moment. */
const racer = new PrismaClient();
const TAG = "ZZ-AUDIT-THIRD-WHO";
let orgId = "";

/** A card with these scores on its first holes, and nothing after them. */
const card = (...first: number[]): (number | null)[] => [...first, ...new Array<null>(18 - first.length).fill(null)];

/** Four players, both semi-finals in (a beat b, c beat d) and the play-off for third made: b v d. */
async function bPlaysD(basis: "gross" | "net" = "gross") {
  const stamp = `${Date.now()}-${Math.random()}`;
  const event = await prisma.event.create({
    data: {
      organizationId: orgId, name: `${TAG} ${stamp}`, dates: "", course: "Home", city: "", address: "", regDeadline: "", capacity: 0,
      status: "live", shareToken: `audit-third-who-${stamp}`, bracketMode: "single",
      customPars: JSON.stringify(new Array(18).fill(4)), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      customYards: JSON.stringify(new Array(18).fill(400)),
    },
  });
  const stage = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Bracket Stage", format: "Match Play", holes: 18, scoringBasis: basis, thirdPlace: true },
  });
  for (let i = 0; i < 4; i += 1) {
    await prisma.player.create({
      data: { eventId: event.id, name: `${TAG} P${i + 1}`, email: `${TAG.toLowerCase()}-${i}-${stamp}@example.invalid`, handicap: 5 + i, seed: i + 1, status: "confirmed" },
    });
  }
  session = { eventId: event.id, email: `${TAG.toLowerCase()}-staff@example.invalid`, viewRole: "admin", name: `${TAG} Secretary`, role: "admin" };
  const [semi1, semi2] = (await loadEventState(event.id))!.brackets.winners.rounds[0].matches;
  const [a, b, c, d] = [semi1.a, semi1.b, semi2.a, semi2.b].map((s) => ({ id: s.playerId!, name: s.name }));
  for (const [key, players, winnerId] of [[semi1.key, [a.id, b.id], a.id], [semi2.key, [c.id, d.id], c.id]] as const) {
    expect((await recordTieResult({ key, players: [...players], winnerId, how: "played" })).ok).toBe(true);
  }
  expect(await createThirdPlaceMatch(stage.id)).toEqual({ ok: true });
  /** The play-off as it is stored: who is in it, the holes decided, and each player's strokes by name. */
  const playoff = async () => {
    const m = await prisma.match.findFirst({ where: { eventId: event.id, round: 0 }, include: { matchScorecards: { orderBy: { slot: "asc" } } } });
    if (!m) return null;
    const who = (slot: string) => [a, b, c, d].find((p) => p.id === (slot === "A" ? m.playerAId : m.playerBId))!.name;
    return {
      id: m.id,
      players: [m.playerAId, m.playerBId],
      decided: (JSON.parse(m.holes) as unknown[]).filter((h) => h !== null),
      cards: m.matchScorecards.map((s) => [who(s.slot), (JSON.parse(s.strokes) as (number | null)[]).filter((n) => n !== null)]),
    };
  };
  const winners = async () => prisma.bracketWinner.findMany({ where: { eventId: event.id }, orderBy: { key: "asc" }, select: { key: true, winnerId: true } });
  return { eventId: event.id, stageId: stage.id, semi1, semi2, a, b, c, d, playoff, winners };
}

/** The same, with b's 4 on hole 1 saved on the play-off's card. d has nothing. */
async function bHasAFour(basis: "gross" | "net" = "gross") {
  const f = await bPlaysD(basis);
  const made = (await f.playoff())!;
  expect(made.players, "the play-off is b v d").toEqual([f.b.id, f.d.id]);
  expect(await saveMatchScorecard(made.id, "A", card(4))).toEqual({ ok: true });
  return { ...f, matchId: made.id };
}

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  orgId = (await prisma.organization.create({ data: { name: `${TAG} org`, kind: "club" } })).id;
});

afterAll(async () => {
  try {
    await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  } finally {
    await prisma.$disconnect();
    await racer.$disconnect();
  }
});

/** The sentence a semi-final is held with while the play-off has scores on it and nobody has won it. */
const scoresIn = (one: string, two: string) =>
  `Play-off for third: ${one} v ${two} has scores in, between this tie's loser and the other semi-final's. Clear them first with Change result on the play-off's card, then change this one.`;

describe("QA's question 8: the play-off b v d, with b's 4 on hole 1 and nothing for d", () => {
  it("1. the semi-final changed so that a, not b, is its loser: refused, naming the play-off, and b's 4 is still b's", async () => {
    const { semi1, b, d, playoff, winners } = await bHasAFour();
    const before = await winners();
    const r = await setBracketWinner(semi1.key, b.id);
    expect(r.ok).toBe(false);
    expect(r.error).toContain(`Play-off for third: ${b.name} v ${d.name}`);
    expect(await winners(), "the semi-final is as it was").toEqual(before);
    expect(await playoff()).toMatchObject({ players: [b.id, d.id], cards: [[b.name, [4]]] });
  });

  it("2. the play-off cleared, and the semi-final changed again: a v d, with no cards", async () => {
    const { semi1, matchId, a, b, d, playoff } = await bHasAFour();
    await setBracketWinner(semi1.key, b.id);
    expect(await clearMatch(matchId)).toEqual({ ok: true });
    expect(await setBracketWinner(semi1.key, b.id)).toEqual({ ok: true });
    expect(await playoff()).toMatchObject({ players: [a.id, d.id], cards: [], decided: [] });
  });

  it("3. then d's 5 on hole 1: no hole is won, because a has played none", async () => {
    const { semi1, matchId, a, b, d, playoff } = await bHasAFour();
    // The press that gave a the 4, where it is not refused; then the way the refusal names.
    if (!(await setBracketWinner(semi1.key, b.id)).ok) {
      expect(await clearMatch(matchId)).toEqual({ ok: true });
      expect(await setBracketWinner(semi1.key, b.id)).toEqual({ ok: true });
    }
    const now = (await playoff())!;
    expect(now.players).toEqual([a.id, d.id]);
    expect(await saveMatchScorecard(now.id, "B", card(5))).toEqual({ ok: true });
    expect(await playoff()).toMatchObject({ decided: [], cards: [[d.name, [5]]] });
  });

  it("the semi-final taken back instead (Undo, on Score entry): refused the same way, and the 4 is not thrown away with the play-off", async () => {
    const { semi1, a, b, d, playoff, winners } = await bHasAFour();
    const before = await winners();
    const r = await undoTieResult({ key: semi1.key, players: [a.id, b.id] });
    expect(r.ok).toBe(false);
    expect(r.error).toContain(`Play-off for third: ${b.name} v ${d.name}`);
    expect(await winners()).toEqual(before);
    expect(await playoff()).toMatchObject({ players: [b.id, d.id], cards: [[b.name, [4]]] });
  });
});

describe("whatever is on the play-off holds both semi-finals, at every door, and is cleared from its own card", () => {
  it("either semi-final, changed or taken back on the draw, or taken back on Score entry: one sentence, and nothing moves", async () => {
    const { semi1, semi2, a, b, c, d, playoff, winners } = await bHasAFour();
    const [before, made] = [await winners(), await playoff()];
    const said = scoresIn(b.name, d.name);
    expect(await setBracketWinner(semi1.key, b.id)).toEqual({ ok: false, error: said });
    expect(await setBracketWinner(semi1.key, a.id), "his winner tapped again takes him back").toEqual({ ok: false, error: said });
    expect(await setBracketWinner(semi2.key, d.id), "the other semi-final, whose loser has no score yet").toEqual({ ok: false, error: said });
    expect(await undoTieResult({ key: semi2.key, players: [c.id, d.id] })).toEqual({ ok: false, error: said, heldBy: "third-place", undoes: 1 });
    expect(await winners()).toEqual(before);
    expect(await playoff()).toEqual(made);
  });

  it("one stroke makes the card under way", async () => {
    const { eventId } = await bHasAFour();
    const state = (await loadEventState(eventId))!;
    expect(thirdPlaceCard(state.matches, (id) => id, false, state.matchCards)?.state).toBe("under-way");
  });

  it("on net scores too: refused, cleared, a v d, and d's 5 wins no hole from a player who has none", async () => {
    const { semi1, matchId, a, b, d, playoff } = await bHasAFour("net");
    expect(await setBracketWinner(semi1.key, b.id)).toEqual({ ok: false, error: scoresIn(b.name, d.name) });
    expect(await clearMatch(matchId)).toEqual({ ok: true });
    expect(await setBracketWinner(semi1.key, b.id)).toEqual({ ok: true });
    const now = (await playoff())!;
    expect(now.players).toEqual([a.id, d.id]);
    expect(await saveMatchScorecard(now.id, "B", card(5))).toEqual({ ok: true });
    expect(await playoff()).toMatchObject({ decided: [], cards: [[d.name, [5]]] });
  });

  it("one hole tapped, with no strokes: held, and the hole is still b's", async () => {
    const { semi1, b, d, playoff } = await bPlaysD();
    expect(await saveMatchHoles((await playoff())!.id, ["A", ...new Array<null>(17).fill(null)])).toMatchObject({ ok: true });
    expect(await setBracketWinner(semi1.key, b.id)).toEqual({ ok: false, error: scoresIn(b.name, d.name) });
    expect(await playoff()).toMatchObject({ players: [b.id, d.id], decided: ["A"] });
  });

  it("a result the committee is settling: held, though no score is on it", async () => {
    const { semi1, b, d, playoff } = await bPlaysD();
    const made = (await playoff())!;
    expect(await disputeMatch(made.id)).toEqual({ ok: true });
    expect(await setBracketWinner(semi1.key, b.id)).toEqual({ ok: false, error: scoresIn(b.name, d.name) });
    expect(await playoff()).toEqual(made);
  });
});

describe("with nothing on it the play-off follows, as a match of its own", () => {
  it("a v d where it was played, with the card b had opened gone; the line on the record names them", async () => {
    const { eventId, semi1, a, b, d, playoff } = await bPlaysD();
    const made = (await playoff())!;
    // Its own course, tees and nine: a Course and a Tee of this tournament, named on the match and nowhere else.
    const { id: courseId } = await prisma.course.create({
      data: {
        organizationId: orgId, name: `${TAG} away`, pars: JSON.stringify(new Array(18).fill(4)), yards: JSON.stringify(new Array(18).fill(380)),
        strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)), events: { create: { eventId } },
      },
    });
    const { id: teeId } = await prisma.tee.create({ data: { courseId, name: "White", courseRating: 72, slopeRating: 113, par: 72 } });
    await prisma.match.update({ where: { id: made.id }, data: { courseId, teeId, nine: "back" } });
    // A card opened and never written on is nobody's score, and holds nothing.
    await prisma.matchScorecard.create({ data: { eventId, matchId: made.id, slot: "A", strokes: JSON.stringify(card()) } });
    const kept = { stageId: true, groupId: true, courseId: true, teeId: true, nine: true, holes: true } as const;
    const stood = await prisma.match.findUniqueOrThrow({ where: { id: made.id }, select: kept });
    expect(stood).toMatchObject({ courseId, teeId, nine: "back" });
    expect(await setBracketWinner(semi1.key, b.id)).toEqual({ ok: true });
    const now = (await playoff())!;
    expect(now).toMatchObject({ players: [a.id, d.id], cards: [], decided: [] });
    expect(await prisma.match.findUniqueOrThrow({ where: { id: now.id }, select: kept }), "played where the old one was to be").toEqual(stood);
    expect(await prisma.match.count({ where: { eventId, round: 0 } }), "one play-off, not two").toBe(1);
    const lines = await prisma.auditLog.findMany({ where: { eventId, action: "third-place" }, orderBy: { createdAt: "asc" }, select: { detail: true } });
    expect(lines.at(-1)?.detail).toBe(`The play-off for third is now ${a.name} v ${d.name}, after a semi-final was changed`);
  });

  it("b's phone, still open on the match he has gone out of: his 4 and his hole are refused, and a is given neither", async () => {
    const { semi1, a, b, d, playoff } = await bPlaysD();
    const old = (await playoff())!;
    expect(await setBracketWinner(semi1.key, b.id)).toEqual({ ok: true });
    await expect(saveMatchScorecard(old.id, "A", card(4))).rejects.toThrow();
    await expect(saveMatchHoles(old.id, ["A", ...new Array<null>(17).fill(null)])).rejects.toThrow();
    expect(await playoff()).toMatchObject({ players: [a.id, d.id], cards: [], decided: [] });
  });

  it("the same two beaten again: the same match, untouched", async () => {
    const { eventId, playoff } = await bPlaysD();
    const { syncThirdPlace } = await import("../services/knockout-result");
    const made = await playoff();
    expect(await prisma.$transaction((tx) => syncThirdPlace(eventId, tx))).toBe("");
    expect(await playoff()).toEqual(made);
  });
});

describe("b's 4 and the semi-final's correction at the same moment", () => {
  // Each door asks for itself inside its own write, so each is pressed.
  it.each(["the winner changed on the draw", "his winner tapped again on the draw", "Undo on Score entry"])("%s: the 4 is waited for, then seen; refused in the same words, and a prize given on the result is still a's", async (door) => {
    const { eventId, semi1, a, b, d, playoff, winners } = await bPlaysD();
    const [before, made] = [await winners(), (await playoff())!];
    await prisma.prize.create({ data: { eventId, position: 1, category: "Winner", winnerId: a.id } });
    // His card is open and blank, so his 4 is written on a row that is there: that save takes no hold on the event at all.
    const { id: blank } = await prisma.matchScorecard.create({ data: { eventId, matchId: made.id, slot: "A", strokes: JSON.stringify(card()) } });

    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let saving!: (pid: number) => void;
    const inFlight = new Promise<number>((r) => (saving = r));
    const save = racer.$transaction(
      async (t) => {
        const [{ pid }] = await t.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
        await t.matchScorecard.update({ where: { id: blank }, data: { strokes: JSON.stringify(card(4)) } });
        saving(pid);
        await gate;
      },
      { timeout: 20_000 },
    );
    save.catch(() => saving(0));
    try {
      const pid = await inFlight;
      expect(pid).toBeGreaterThan(0);
      const press: Promise<{ ok: boolean; error?: string }> =
        door === "Undo on Score entry"
          ? undoTieResult({ key: semi1.key, players: [a.id, b.id] })
          : setBracketWinner(semi1.key, door === "the winner changed on the draw" ? b.id : a.id);
      // The press is SEEN to wait on the phone's save (3 s at most, then this fails), and only then does the save land.
      const end = Date.now() + 3000;
      let waiting = 0;
      while (waiting === 0 && Date.now() < end) {
        const [row] = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity x WHERE ${pid}::int = ANY(pg_blocking_pids(x.pid))`;
        waiting = row.n;
        if (waiting === 0) await new Promise((r) => setTimeout(r, 25));
      }
      release();
      await save;
      expect(await press).toMatchObject({ ok: false, error: scoresIn(b.name, d.name) });
      expect(waiting, "the correction did not wait for the stroke on its way to the play-off").toBeGreaterThan(0);
    } finally {
      release();
      await save.catch(() => {});
    }
    expect(await winners()).toEqual(before);
    expect(await playoff()).toMatchObject({ id: made.id, players: [b.id, d.id], cards: [[b.name, [4]]] });
    expect((await prisma.prize.findFirstOrThrow({ where: { eventId } })).winnerId, "nothing moved, so nothing is confirmed again").toBe(a.id);
  }, 30_000);
});
