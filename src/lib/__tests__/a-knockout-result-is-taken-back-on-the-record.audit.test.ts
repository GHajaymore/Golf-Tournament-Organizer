import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { loadEventState } from "../services/tournament";

/**
 * A KNOCKOUT RESULT IS TAKEN BACK ON THE RECORD, AND NEVER FROM UNDER A LATER ONE
 * (simplicity review, cut 3, 2026-11-14).
 *
 * The draw is rebuilt from its stored winners by position, so a result taken
 * back after its winner had played on took the later result off the draw too,
 * silently, and the bracket's tap wrote no audit line when it took one back.
 * These drive the real actions against real rows:
 *
 *   - Undo (`undoTieResult`, Score entry's Undo and Change result) takes a result
 *     back, re-opens the tie, and writes who, when and what;
 *   - it is REFUSED, in words naming the later tie, once that tie has a result,
 *     and nothing is deleted or written;
 *   - the bracket's tap (`setBracketWinner`) is refused under the same rule, for
 *     taking back AND for changing, and its taking back is on the record now;
 *   - Change result is Undo and then the tie's own record (`recordTieResult`);
 *   - it is sent the tie's two players, and refuses a place that holds another tie;
 *   - a player cannot call it.
 *
 * Needs a live DATABASE_URL:
 *   npx vitest run --config vitest.audit.config.ts
 */

let session: { eventId: string; email: string; viewRole: string; name: string; role: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { recordTieResult, setBracketWinner, setBracketResult, createThirdPlaceMatch, clearMatch } = await import("@/app/actions/tournament");
const { undoTieResult } = await import("@/app/actions/knockout-results");
const { SCORE_DAY_ACTION } = await import("../services/score-day");

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-TIE-UNDO";
let orgId = "";

async function seed(n = 4, thirdPlace = false) {
  const stamp = `${Date.now()}-${Math.random()}`;
  const event = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} ${stamp}`,
      dates: "",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      capacity: 0,
      status: "live",
      shareToken: `audit-undo-${stamp}`,
      bracketMode: "single",
    },
  });
  const stage = await prisma.stage.create({ data: { eventId: event.id, position: 0, type: "Bracket Stage", format: "Match Play", holes: 18, thirdPlace } });
  for (let i = 0; i < n; i += 1) {
    await prisma.player.create({
      data: { eventId: event.id, name: `${TAG} P${i + 1}`, email: `${TAG.toLowerCase()}-${i}-${stamp}@example.invalid`, handicap: 5 + i, seed: i + 1, status: "confirmed" },
    });
  }
  session = { eventId: event.id, email: `${TAG.toLowerCase()}-staff@example.invalid`, viewRole: "admin", name: `${TAG} Secretary`, role: "admin" };
  const state = await loadEventState(event.id);
  return { eventId: event.id, stageId: stage.id, view: state!.brackets.winners };
}

const rows = (eventId: string) =>
  prisma.bracketWinner.findMany({ where: { eventId }, select: { key: true, winnerId: true, result: true }, orderBy: { key: "asc" } });
const undoLines = (eventId: string) =>
  prisma.auditLog.findMany({ where: { eventId, action: "knockout.undo" }, select: { actor: true, detail: true, createdAt: true } });
const pairOf = (m: { a: { playerId: string | null }; b: { playerId: string | null } }) => [m.a.playerId!, m.b.playerId!];

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  orgId = (await prisma.organization.create({ data: { name: `${TAG} org`, kind: "club" } })).id;
});

afterAll(async () => {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.$disconnect();
});

describe("Undo on Score entry", () => {
  it("takes a result back, re-opens the tie, and puts who, when and what on the record", async () => {
    const { eventId, view } = await seed();
    const [first] = view.rounds[0].matches;
    const pair = pairOf(first);
    expect((await recordTieResult({ key: first.key, players: pair, winnerId: pair[1], how: "played", margin: "3&2", showed: "" })).ok).toBe(true);
    const from = new Date(Date.now() - 1000);
    // A prize given on that result goes back to be confirmed again (fix group 5, U1).
    const prize = await prisma.prize.create({ data: { eventId, position: 1, category: "Winner", winnerId: pair[1] } });

    const r = await undoTieResult({ key: first.key, players: pair, showed: pair[1] });
    expect(r).toEqual({ ok: true, said: `Semi-finals: ${first.b.name} beat ${first.a.name} 3&2` });
    expect((await prisma.prize.findUniqueOrThrow({ where: { id: prize.id } })).winnerId).toBeNull();
    expect(await rows(eventId)).toEqual([]);
    const lines = await undoLines(eventId);
    expect(lines.map((l) => [l.actor, l.detail])).toEqual([
      [`${TAG} Secretary`, `Semi-finals: ${first.b.name} beat ${first.a.name} 3&2: taken back on Score entry`],
    ]);
    expect(lines[0].createdAt.getTime()).toBeGreaterThanOrEqual(from.getTime());
    // The tie waits on a result again, and the final waits on it.
    const after = await loadEventState(eventId);
    expect(after!.brackets.winners.rounds[0].matches[0].winnerId).toBeNull();
    expect(after!.brackets.winners.rounds[1].matches[0].a.playerId).toBeNull();
  });

  it("is refused once the tie it fed has a result, naming that tie, and deletes and writes nothing", async () => {
    const { eventId, view } = await seed();
    const [first, second] = view.rounds[0].matches;
    await recordTieResult({ key: first.key, players: pairOf(first), winnerId: first.a.playerId!, how: "played", margin: "2 up", showed: "" });
    await recordTieResult({ key: second.key, players: pairOf(second), winnerId: second.b.playerId!, how: "conceded", showed: "" });
    const final = (await loadEventState(eventId))!.brackets.winners.rounds[1].matches[0];
    expect((await recordTieResult({ key: final.key, players: pairOf(final), winnerId: first.a.playerId!, how: "played", margin: "1 up", showed: "" })).ok).toBe(true);
    const before = await rows(eventId);

    const r = await undoTieResult({ key: first.key, players: pairOf(first), showed: first.a.playerId! });
    expect(r).toEqual({
      ok: false,
      error: `Final: ${first.a.name} v ${second.b.name} already has a result, and this tie's winner played in it. Take that result back first with Change result on its card (on the Bracket, tap its winner again), then change this one.`,
      heldBy: final.key,
      undoes: 1,
    });
    expect(await rows(eventId)).toEqual(before);
    expect(await undoLines(eventId)).toEqual([]);

    // The way out works: the final first, then the semi-final.
    expect((await undoTieResult({ key: final.key, players: pairOf(final), showed: first.a.playerId! })).ok).toBe(true);
    expect((await undoTieResult({ key: first.key, players: pairOf(first), showed: first.a.playerId! })).ok).toBe(true);
    expect((await undoLines(eventId)).length).toBe(2);
  });

  it("Change result is Undo and then the tie's own record, both on the record", async () => {
    const { eventId, view } = await seed();
    const [first] = view.rounds[0].matches;
    const pair = pairOf(first);
    await recordTieResult({ key: first.key, players: pair, winnerId: pair[0], how: "played", margin: "", showed: "" });
    expect((await undoTieResult({ key: first.key, players: pair, showed: pair[0] })).ok).toBe(true);
    expect((await recordTieResult({ key: first.key, players: pair, winnerId: pair[1], how: "walkover", showed: "" })).ok).toBe(true);
    expect(await rows(eventId)).toEqual([{ key: first.key, winnerId: pair[1], result: "W/O" }]);
    const actions = (await prisma.auditLog.findMany({ where: { eventId, action: { not: SCORE_DAY_ACTION } }, orderBy: { createdAt: "asc" }, select: { action: true } })).map((a) => a.action);
    expect(actions).toEqual(["knockout.result", "knockout.undo", "knockout.result"]);
  });

  it("refuses a place that holds a different tie, and a tie with no result", async () => {
    const { eventId, view } = await seed();
    const [first, second] = view.rounds[0].matches;
    expect((await undoTieResult({ key: first.key, players: pairOf(first), showed: first.a.playerId! })).error).toBe("That tie has no result to take back.");
    await recordTieResult({ key: first.key, players: pairOf(first), winnerId: first.a.playerId!, how: "played", showed: "" });
    const r = await undoTieResult({ key: first.key, players: [first.a.playerId!, second.a.playerId!], showed: first.a.playerId! });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/draw has changed/);
    expect((await rows(eventId)).length).toBe(1);
  });

  it("is the committee's: a player cannot take a result back", async () => {
    const { eventId, view } = await seed();
    const [first] = view.rounds[0].matches;
    await recordTieResult({ key: first.key, players: pairOf(first), winnerId: first.a.playerId!, how: "played", showed: "" });
    session = { ...session!, viewRole: "player", role: "player" };
    await expect(undoTieResult({ key: first.key, players: pairOf(first), showed: first.a.playerId! })).rejects.toThrow();
    expect((await rows(eventId)).length).toBe(1);
  });
});

describe("every knockout result is on the record, from what to what", () => {
  it("a result recorded from a list says the tie had none, not which screen", async () => {
    const { eventId, view } = await seed();
    const [first] = view.rounds[0].matches;
    await recordTieResult({ key: first.key, players: pairOf(first), winnerId: first.a.playerId!, how: "played", margin: "4&3", showed: "" });
    const line = await prisma.auditLog.findFirstOrThrow({ where: { eventId, action: "knockout.result" }, select: { actor: true, detail: true } });
    expect(line).toEqual({ actor: `${TAG} Secretary`, detail: `Semi-finals: ${first.a.name} beat ${first.b.name} 4&3, recorded (it had no result)` });
  });

  it("the bracket's tap records, changes and takes back on the record: who, and from what to what", async () => {
    const { eventId, view } = await seed();
    const [first] = view.rounds[0].matches;
    expect((await setBracketWinner(first.key, first.a.playerId!, [first.a.playerId!, first.b.playerId!], "")).ok).toBe(true);
    expect((await setBracketWinner(first.key, first.b.playerId!, [first.a.playerId!, first.b.playerId!], first.a.playerId!)).ok).toBe(true);
    expect((await setBracketWinner(first.key, first.b.playerId!, [first.a.playerId!, first.b.playerId!], first.b.playerId!)).ok).toBe(true);
    expect(await rows(eventId)).toEqual([]);
    const lines = await prisma.auditLog.findMany({ where: { eventId, action: { not: SCORE_DAY_ACTION } }, orderBy: { createdAt: "asc" }, select: { actor: true, action: true, detail: true } });
    expect(lines).toEqual([
      { actor: `${TAG} Secretary`, action: "knockout.result", detail: `Semi-finals: ${first.a.name} beat ${first.b.name}, recorded on the draw (it had no result)` },
      {
        actor: `${TAG} Secretary`,
        action: "knockout.result",
        detail: `Semi-finals: ${first.b.name} beat ${first.a.name}, changed on the draw (was: Semi-finals: ${first.a.name} beat ${first.b.name})`,
      },
      { actor: `${TAG} Secretary`, action: "knockout.undo", detail: `Semi-finals: ${first.b.name} beat ${first.a.name}: taken back on the draw` },
    ]);
  });
});

describe("a margin belongs to its winner", () => {
  it("a winner changed on the draw does not inherit the other player's margin, and a margin edit is on the record", async () => {
    const { eventId, view } = await seed();
    const [first] = view.rounds[0].matches;
    await recordTieResult({ key: first.key, players: pairOf(first), winnerId: first.a.playerId!, how: "played", margin: "3&2", showed: "" });
    // "B beat A 3&2" would be a false result: 3&2 was A's.
    expect((await setBracketWinner(first.key, first.b.playerId!, [first.a.playerId!, first.b.playerId!], first.a.playerId!)).ok).toBe(true);
    expect(await rows(eventId)).toEqual([{ key: first.key, winnerId: first.b.playerId, result: "" }]);

    expect(await setBracketResult(first.key, "2 up", first.b.playerId!, { saw: { result: "" } })).toEqual({ ok: true });
    expect(await setBracketResult(first.key, "2 up", first.b.playerId!, { saw: { result: "2 up" } })).toEqual({ ok: true }); // the same again writes nothing
    const lines = await prisma.auditLog.findMany({ where: { eventId, action: "knockout.margin" }, select: { actor: true, detail: true } });
    expect(lines).toEqual([{ actor: `${TAG} Secretary`, detail: "Semi-finals: the result's margin was none, now 2 up, changed on the draw" }]);
  });

  it("a margin typed for a winner since changed, or taken back, is refused and writes nothing: a yes is believed, and the screen says Saved", async () => {
    const { eventId, view } = await seed();
    const [first] = view.rounds[0].matches;
    const refused = { ok: false, error: expect.stringContaining("changed or taken back after this page was drawn") };
    // Nobody has won it: there is no row to write on.
    expect(await setBracketResult(first.key, "3&2", first.a.playerId!, { saw: { result: "" } })).toEqual(refused);
    await recordTieResult({ key: first.key, players: pairOf(first), winnerId: first.b.playerId!, how: "played", margin: "1 up", showed: "" });
    // "B beat A 3&2" would be a false result: 3&2 was typed for A.
    expect(await setBracketResult(first.key, "3&2", first.a.playerId!, { saw: { result: "" } })).toEqual(refused);
    // Not a name at all, which a request can send: never read as "any winner", and it does not say beside whom.
    expect(await setBracketResult(first.key, "3&2", { not: "" } as unknown as string, { saw: { result: "1 up" } })).toEqual({
      ok: false, error: "This page is out of date, so nothing was recorded. Reload it to see the draw as it is.",
    });
    expect(await rows(eventId)).toEqual([{ key: first.key, winnerId: first.b.playerId, result: "1 up" }]);
    expect(await prisma.auditLog.count({ where: { eventId, action: "knockout.margin" } })).toBe(0);
  });
});

describe("the play-off for third holds the semi-finals that fed it", () => {
  /** Both semi-finals in (1 beats 4, 3 beats 2) and the play-off for third made: 4 v 2. */
  async function withPlayoff() {
    const f = await seed(4, true);
    const [first, second] = f.view.rounds[0].matches;
    await recordTieResult({ key: first.key, players: pairOf(first), winnerId: first.a.playerId!, how: "played", showed: "" });
    await recordTieResult({ key: second.key, players: pairOf(second), winnerId: second.b.playerId!, how: "played", showed: "" });
    expect(await createThirdPlaceMatch(f.stageId)).toEqual({ ok: true });
    const playoff = () => prisma.match.findFirst({ where: { eventId: f.eventId, round: 0 }, select: { id: true, playerAId: true, playerBId: true } });
    return { ...f, first, second, playoff };
  }

  it("refuses Undo and the tap on a semi-final once the play-off has been played, naming it and linking its card", async () => {
    const { eventId, first, second, playoff } = await withPlayoff();
    const made = (await playoff())!;
    // A concession settles it (Rule 3.2b): it has happened.
    await prisma.match.update({ where: { id: made.id }, data: { forfeitedBy: made.playerAId } });
    const before = await rows(eventId);
    const said = `Play-off for third: ${first.b.name} v ${second.a.name} has been played, between this tie's loser and the other semi-final's. Take its result back first with Change result on the play-off's card, then change this one.`;
    expect(await undoTieResult({ key: first.key, players: pairOf(first), showed: first.a.playerId! })).toEqual({ ok: false, error: said, heldBy: "third-place", undoes: 1 });
    expect(await undoTieResult({ key: second.key, players: pairOf(second), showed: second.b.playerId! })).toEqual({ ok: false, error: said, heldBy: "third-place", undoes: 1 });
    expect(await setBracketWinner(second.key, second.a.playerId!, [second.a.playerId!, second.b.playerId!], second.b.playerId!)).toEqual({ ok: false, error: said });
    expect(await rows(eventId)).toEqual(before);

    // The way out, by the play-off card's Change result (`clearMatch`): then the semi-final can be put right.
    // It names all its card shows: who conceded, and so who won.
    expect(await clearMatch(made.id, [made.playerAId, made.playerBId], undefined, made.playerAId, undefined, made.playerBId)).toMatchObject({ ok: true, match: { forfeitedBy: "" } });
    expect((await undoTieResult({ key: second.key, players: pairOf(second), showed: second.b.playerId! })).ok).toBe(true);
  });

  it("Clear the result on a play-off a colleague has changed since: his stands, and a card that does not say what it showed clears nothing", async () => {
    const { eventId, first, second, playoff } = await withPlayoff();
    const made = (await playoff())!;
    const pair = [made.playerAId, made.playerBId];
    const nameOf = (id: string) => (id === first.b.playerId ? first.b.name : second.a.name);
    const beat = (winner: string) => (winner === first.b.playerId ? `${first.b.name} beat ${second.a.name}` : `${second.a.name} beat ${first.b.name}`);
    const stored = () => prisma.match.findUniqueOrThrow({ where: { id: made.id }, select: { forfeitedBy: true } });
    const cleared = () => prisma.auditLog.count({ where: { eventId, action: "match.clear" } });
    /** What every answer carries beside its words: the match as the club holds it, for the screen to show. */
    const held = expect.objectContaining({ forfeitedBy: made.playerBId });
    // Drawn with side A conceding, so side B won; since then a colleague has put it right: side B conceded, and A won.
    await prisma.match.update({ where: { id: made.id }, data: { forfeitedBy: made.playerBId } });
    expect(await clearMatch(made.id, pair, undefined, made.playerAId, undefined, made.playerBId)).toEqual({
      ok: false,
      writeNo: expect.any(Number), match: held,
      error: `That result has changed since this page was loaded: ${beat(made.playerAId)}, so nothing was taken back. Reload to see the draw as it is.`,
    });
    const OUT_OF_DATE = "This page is out of date, so nothing was recorded. Reload it to see the draw as it is.";
    expect(await clearMatch(made.id, pair)).toEqual({ ok: false, error: OUT_OF_DATE, writeNo: expect.any(Number), match: held });
    expect(await clearMatch(made.id, pair, undefined, made.playerBId), "who conceded is said, and not who won").toEqual({ ok: false, error: OUT_OF_DATE, writeNo: expect.any(Number), match: held });
    // And the other half: who won is said and is so, and the concession it was won by is not said.
    expect(await clearMatch(made.id, pair, undefined, undefined, undefined, made.playerAId)).toEqual({
      ok: false,
      error: `This match has a result you have not seen: ${nameOf(made.playerAId)} won by concession. Nothing was cleared. Reload to see it, then clear it if that is right.`,
      writeNo: expect.any(Number), match: held,
    });
    expect(await stored(), "the colleague's result was cleared").toEqual({ forfeitedBy: made.playerBId });
    expect(await cleared()).toBe(0);
    // CONTROL: the card that shows it clears it, once.
    const none = expect.objectContaining({ forfeitedBy: "" });
    expect(await clearMatch(made.id, pair, undefined, made.playerBId, undefined, made.playerAId)).toEqual({ ok: true, writeNo: expect.any(Number), match: none });
    expect(await clearMatch(made.id, pair, undefined, made.playerBId, undefined, made.playerAId)).toEqual({ ok: false, error: "That tie has no result to take back.", writeNo: expect.any(Number), match: none });
    expect([await stored(), await cleared()]).toEqual([{ forfeitedBy: "" }, 1]);
  });

  it("an unplayed play-off follows a CHANGED semi-final, and is taken down when a semi-final is taken back", async () => {
    const { eventId, stageId, first, second, playoff } = await withPlayoff();
    // What was kept under scores on it is another two players' (domain/entry-under.ts).
    await prisma.match.update({ where: { id: (await playoff())!.id }, data: { under: "{}" } });
    // Semi-final 1 changed on the draw: 4 beats 1, so the play-off is 1 v 2.
    expect((await setBracketWinner(first.key, first.b.playerId!, [first.a.playerId!, first.b.playerId!], first.a.playerId!)).ok).toBe(true);
    const redrawn = (await playoff())!;
    expect((await prisma.match.findUniqueOrThrow({ where: { id: redrawn.id }, select: { under: true } })).under).toBe("");
    expect([redrawn.playerAId, redrawn.playerBId].sort()).toEqual([first.a.playerId!, second.a.playerId!].sort());
    // Taken back on Score entry: no beaten semi-finalist from it, so no play-off.
    expect((await undoTieResult({ key: second.key, players: pairOf(second), showed: second.b.playerId! })).ok).toBe(true);
    expect(await playoff()).toBeNull();
    const lines = (await prisma.auditLog.findMany({ where: { eventId, action: "third-place" }, orderBy: { createdAt: "asc" }, select: { detail: true } })).map((l) => l.detail);
    expect(lines.slice(1)).toEqual([
      `The play-off for third is now ${first.a.name} v ${second.a.name}, after a semi-final was changed`,
      "Took down the play-off for third: a semi-final has no result now. Make it again on Rounds once both are played",
    ]);
    // And it can be made again once both are in.
    await recordTieResult({ key: second.key, players: pairOf(second), winnerId: second.a.playerId!, how: "played", showed: "" });
    expect(await createThirdPlaceMatch(stageId)).toEqual({ ok: true });
  });
});

describe("the bracket's tap, under the same rule", () => {
  it("takes a result back on the record while its winner has not played on", async () => {
    const { eventId, view } = await seed();
    const [first] = view.rounds[0].matches;
    expect((await setBracketWinner(first.key, first.a.playerId!, [first.a.playerId!, first.b.playerId!], "")).ok).toBe(true);
    expect((await setBracketWinner(first.key, first.a.playerId!, [first.a.playerId!, first.b.playerId!], first.a.playerId!)).ok).toBe(true);
    expect(await rows(eventId)).toEqual([]);
    expect((await undoLines(eventId)).map((l) => l.detail)).toEqual([
      `Semi-finals: ${first.a.name} beat ${first.b.name}: taken back on the draw`,
    ]);
  });

  it("refuses to take back or change a result once the tie it fed has one", async () => {
    const { eventId, view } = await seed();
    const [first, second] = view.rounds[0].matches;
    await setBracketWinner(first.key, first.a.playerId!, [first.a.playerId!, first.b.playerId!], "");
    await setBracketWinner(second.key, second.a.playerId!, [second.a.playerId!, second.b.playerId!], "");
    const final = (await loadEventState(eventId))!.brackets.winners.rounds[1].matches[0];
    await setBracketWinner(final.key, second.a.playerId!, [final.a.playerId!, final.b.playerId!], "");
    const before = await rows(eventId);

    const back = await setBracketWinner(first.key, first.a.playerId!, [first.a.playerId!, first.b.playerId!], first.a.playerId!);
    expect(back.ok).toBe(false);
    expect(back.error).toMatch(/^Final: .* already has a result, and this tie's winner played in it\. Take that result back first with Change result/);
    const change = await setBracketWinner(first.key, first.b.playerId!, [first.a.playerId!, first.b.playerId!], first.a.playerId!);
    expect(change.ok).toBe(false);
    expect(await rows(eventId)).toEqual(before);
    expect(await undoLines(eventId)).toEqual([]);
  });
});
