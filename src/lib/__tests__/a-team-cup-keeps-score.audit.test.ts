import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { openCorrectionOn } from "./correction-fixture";

/**
 * THE TEAM CUP (2026-09-28), driven through the real actions and read back
 * through the one board every screen shows.
 *
 * Two teams (two flights), a four-ball session and a singles session. The
 * lineup must come from the right teams, nobody plays twice in a session, and
 * the score counts decided matches only — including a match stored the other
 * way round, which must still be credited to the right team.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

let session: { eventId: string; email: string; name: string; role: string; viewRole: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { addCupMatch, addCupPoint, removeCupMatch, setCupSettings, publishCupLineup } = await import("@/app/actions/cup");
const { cupBoard } = await import("@/lib/services/cup");

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-CUP";
let orgId = "";

async function seed() {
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
      shareToken: `audit-cup-${stamp}`,
    },
  });
  const eventId = event.id;
  const eur = await prisma.group.create({ data: { eventId, name: `${TAG} Europe`, position: 0 } });
  const usa = await prisma.group.create({ data: { eventId, name: `${TAG} USA`, position: 1 } });
  const fourball = await prisma.stage.create({
    data: { eventId, position: 0, type: "Team Session", format: "Four-Ball", holes: 18, description: "Friday fourballs" },
  });
  const singles = await prisma.stage.create({
    data: { eventId, position: 1, type: "Team Session", format: "Match Play", holes: 18, description: "Sunday singles" },
  });
  let seedNo = 0;
  const mk = async (name: string, groupId: string, status = "confirmed") =>
    (
      await prisma.player.create({
        data: {
          eventId,
          name: `${TAG} ${name}`,
          email: `${TAG.toLowerCase()}-${name}-${stamp}@example.invalid`,
          handicap: 10,
          seed: ++seedNo,
          status,
          groupId,
        },
      })
    ).id;
  const e = [await mk("E1", eur.id), await mk("E2", eur.id), await mk("E3", eur.id), await mk("E4", eur.id)];
  const u = [await mk("U1", usa.id), await mk("U2", usa.id), await mk("U3", usa.id), await mk("U4", usa.id)];
  const waiting = await mk("Ewait", eur.id, "waitlisted");
  session = { eventId, email: `${TAG.toLowerCase()}-staff@example.invalid`, name: `${TAG} staff`, role: "admin", viewRole: "admin" };
  return { eventId, eur: eur.id, usa: usa.id, fourball: fourball.id, singles: singles.id, e, u, waiting };
}

/**
 * The board everybody reads — players, the public link. Since 2026-10-06 it
 * shows a session's matches only once its lineup is ANNOUNCED, so the score
 * tests below announce the sessions they line up, as an organizer would.
 */
const board = async (eventId: string) => {
  const r = await cupBoard(eventId);
  if (!r.ok) throw new Error(`no board: ${r.reason}`);
  return r.board;
};
/** The organizer's own board on the Team cup screen: drafts included. */
const staffBoard = async (eventId: string) => {
  const r = await cupBoard(eventId, { staff: true });
  if (!r.ok) throw new Error(`no board: ${r.reason}`);
  return r.board;
};
const announce = async (...stageIds: string[]) => {
  for (const id of stageIds) expect(await publishCupLineup(id)).toEqual({ ok: true });
};
const holes = (s: string) => JSON.stringify([...s.padEnd(18, "-")].map((c) => (c === "-" ? null : c)));

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  orgId = (await prisma.organization.create({ data: { name: `${TAG} org`, kind: "society" } })).id;
});
afterAll(async () => {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.$disconnect();
});

describe("setting the lineup", () => {
  it("adds a four-ball pair v pair and a singles match, each on the right team", async () => {
    const f = await seed();
    expect(await addCupMatch(f.fourball, [f.e[0], f.e[1]], [f.u[0], f.u[1]])).toEqual({ ok: true });
    expect(await addCupMatch(f.singles, [f.e[0]], [f.u[0]])).toEqual({ ok: true });
    // A draft: nobody but staff sees it, and it counts for nobody.
    const pub = await board(f.eventId);
    expect(pub.sessions.map((s) => [s.published, s.matches.length])).toEqual([[false, 0], [false, 0]]);
    expect(pub.tally.total).toBe(0);
    const b = await staffBoard(f.eventId);
    expect(b.teams.map((t) => t.name)).toEqual([`${TAG} Europe`, `${TAG} USA`]);
    expect(b.sessions.map((s) => [s.name, s.kind, s.matches.length])).toEqual([
      ["Friday fourballs", "Four-Ball", 1],
      ["Sunday singles", "Singles", 1],
    ]);
    expect(b.sessions[0].matches[0].a).toEqual([`${TAG} E1`, `${TAG} E2`]);
    // Listed for staff, and still not in the score until announced.
    expect(b.tally.total).toBe(0);
    await announce(f.fourball, f.singles);
    expect((await board(f.eventId)).tally).toMatchObject({ a: 0, b: 0, total: 2, notStarted: 2 });
  });

  it("refuses a side from the wrong team, a player twice in a session, and an unconfirmed player", async () => {
    const f = await seed();
    expect((await addCupMatch(f.singles, [f.u[0]], [f.e[0]])).ok, "teams swapped").toBe(false);
    expect((await addCupMatch(f.fourball, [f.e[0]], [f.u[0]])).ok, "one player in a pair format").toBe(false);
    expect((await addCupMatch(f.singles, [f.waiting], [f.u[0]])).ok, "not confirmed").toBe(false);
    expect((await addCupMatch(f.singles, [f.e[0]], [f.u[0]])).ok).toBe(true);
    expect((await addCupMatch(f.singles, [f.e[0]], [f.u[1]])).ok, "E1 twice in the singles").toBe(false);
    // CONTROL: E1 may still play in a different session.
    expect((await addCupMatch(f.fourball, [f.e[0], f.e[1]], [f.u[0], f.u[1]])).ok).toBe(true);
  });

  it("a player cannot set the lineup", async () => {
    const f = await seed();
    session = { ...session!, role: "player", viewRole: "player" };
    await expect(addCupMatch(f.singles, [f.e[0]], [f.u[0]])).rejects.toThrow();
  });
});

describe("the score", () => {
  it("counts decided matches only, a halve as half each, and credits a reversed match to the right team", async () => {
    const f = await seed();
    await addCupMatch(f.singles, [f.e[0]], [f.u[0]]);
    await addCupMatch(f.singles, [f.e[1]], [f.u[1]]);
    await addCupMatch(f.singles, [f.e[2]], [f.u[2]]);
    const ms = await prisma.match.findMany({ where: { stageId: f.singles }, orderBy: { round: "asc" } });
    // Europe wins the first 4&3; the second is halved; the third is 2 UP to Europe thru 14 (not a point yet).
    await prisma.match.update({ where: { id: ms[0].id }, data: { holes: holes("AAAA" + "H".repeat(11)) } });
    await prisma.match.update({ where: { id: ms[1].id }, data: { holes: holes("AB" + "H".repeat(16)) } });
    await prisma.match.update({ where: { id: ms[2].id }, data: { holes: holes("AA" + "H".repeat(12)) } });
    // A fourth singles stored the OTHER way round — USA in the A columns — won by USA 5&4.
    const carrier = ms[0].groupId;
    await prisma.match.create({
      data: { eventId: f.eventId, stageId: f.singles, groupId: carrier, round: 4, playerAId: f.u[3], playerBId: f.e[3], holes: holes("AAAAA" + "H".repeat(9)) },
    });
    await announce(f.singles);

    const b = await board(f.eventId);
    expect(b.tally).toEqual({ a: 1.5, b: 1.5, total: 4, decided: 3, inPlay: 1, notStarted: 0, outside: 0, outsideDecided: 0 });
    const reversed = b.sessions[1].matches.find((m) => m.b.includes(`${TAG} U4`))!;
    expect(reversed.a).toEqual([`${TAG} E4`]);
    expect(reversed.state).toMatchObject({ points: [0, 1], leader: "B", label: "5&4" });
    // The four-ball session has no lineup yet, so "more than half" has no
    // total to be half of: no target, nothing decided.
    expect(b.target).toBe(0);
    expect(b.verdict).toEqual({ kind: "open", needA: null, needB: null });

    // Line the four-balls up: still a draft, so still no total.
    await addCupMatch(f.fourball, [f.e[0], f.e[1]], [f.u[0], f.u[1]]);
    expect((await board(f.eventId)).verdict).toEqual({ kind: "open", needA: null, needB: null });
    // Announced: 5 matches → 3 to win outright.
    await announce(f.fourball);
    const lined = await board(f.eventId);
    expect(lined.target).toBe(3);
    expect(lined.verdict).toEqual({ kind: "open", needA: 1.5, needB: 1.5 });
  });

  it("with no target set, a lead over a part-made lineup is not a win", async () => {
    const f = await seed();
    await addCupMatch(f.singles, [f.e[0]], [f.u[0]]);
    await addCupMatch(f.singles, [f.e[1]], [f.u[1]]);
    const ms = await prisma.match.findMany({ where: { stageId: f.singles }, orderBy: { round: "asc" } });
    for (const x of ms) await prisma.match.update({ where: { id: x.id }, data: { holes: holes("AAAA" + "H".repeat(11)) } });
    await announce(f.singles);
    // Europe 2 of 2 — "more than half" of the two matches that exist.
    expect((await board(f.eventId)).verdict).toMatchObject({ kind: "open" });
    // CONTROL: once the four-balls are lined up and announced (3 matches, 2 to win) it is won.
    await addCupMatch(f.fourball, [f.e[2], f.e[3]], [f.u[2], f.u[3]]);
    await announce(f.fourball);
    expect((await board(f.eventId)).verdict).toEqual({ kind: "won", by: "A" });
  });

  it("a named holder retains on a tie; the holder must be one of the teams", async () => {
    const f = await seed();
    await addCupMatch(f.singles, [f.e[0]], [f.u[0]]);
    await addCupMatch(f.singles, [f.e[1]], [f.u[1]]);
    const ms = await prisma.match.findMany({ where: { stageId: f.singles }, orderBy: { round: "asc" } });
    await prisma.match.update({ where: { id: ms[0].id }, data: { holes: holes("AAAA" + "H".repeat(11)) } });
    await prisma.match.update({ where: { id: ms[1].id }, data: { holes: holes("BBBB" + "H".repeat(11)) } });
    // And a halved four-ball, so every session is lined up and every match in.
    await addCupMatch(f.fourball, [f.e[2], f.e[3]], [f.u[2], f.u[3]]);
    const fb = await prisma.match.findFirstOrThrow({ where: { stageId: f.fourball } });
    await prisma.match.update({ where: { id: fb.id }, data: { holes: holes("H".repeat(18)) } });
    await announce(f.singles, f.fourball);
    // The holder is how the cup is DECIDED, so on a launched cup it is the rounds' (PR L; TD Q5): refused in words with the
    // committee correction as the way out, and saved once the Organizer has opened the rounds for one.
    const shut = await setCupSettings(0, f.usa);
    expect(shut).toMatchObject({ ok: false, lock: { scope: "rounds", by: "launch" } });
    expect(shut.error).toBe("Locked because the tournament is live. Make a committee correction to change how the cup is decided.");
    await openCorrectionOn(prisma, f.eventId, "rounds");
    expect((await setCupSettings(0, "not-a-team")).ok).toBe(false);
    expect(await setCupSettings(0, f.usa)).toEqual({ ok: true });
    expect((await board(f.eventId)).verdict).toEqual({ kind: "retained", by: "B" });
  });

  /**
   * POINTS TO WIN IS MORE THAN HALF (the target finding after #1601, and the Golf Pro's ruling of 8 Dec 2026). The save
   * and the board ask ONE function (`cupTargetFor`) with ONE count: the ANNOUNCED board's points in play and whether every
   * lineup is out. Drafts count for neither. By hand:
   *   Singles (4) announced, four-balls (2) a draft, one point outside: 5 points so far, lineups still to come. Above half
   *   of 5 is 3 at least: 2½ refused; 3 saved (drafts counted, it would be 7 points and 3 refused); 10 saved (the
   *   organizer may know the planned total).
   *   Four-balls announced: 7 points, every lineup out. More than half is 4, and only 4: the stored 10 gives way (the
   *   board decides at 4), 10, 3½ and 4½ are refused naming 4, 4 and the empty box are saved.
   *   A cup holding 3½ (saved before the rule): Europe 3½–½ with the four-balls and the outside point to come is open at
   *   4, Europe need ½, USA 3½ — never "needs 0".
   */
  it("points to win is more than half of the announced points: the save and the board count the same thing", async () => {
    const f = await seed();
    for (let i = 0; i < 4; i += 1) await addCupMatch(f.singles, [f.e[i]], [f.u[i]]);
    await addCupMatch(f.fourball, [f.e[0], f.e[1]], [f.u[0], f.u[1]]);
    await addCupMatch(f.fourball, [f.e[2], f.e[3]], [f.u[2], f.u[3]]);
    expect(await addCupPoint(`${TAG} team net total`, 1)).toEqual({ ok: true });
    await announce(f.singles);
    await openCorrectionOn(prisma, f.eventId, "rounds");
    const stored = async () => (await prisma.event.findUniqueOrThrow({ where: { id: f.eventId }, select: { cupPointsToWin: true } })).cupPointsToWin;

    expect(await setCupSettings(2.5, "")).toEqual({
      ok: false,
      error: "Points to win must be more than half of the 5 points lined up so far: 3 at least. Or leave it empty.",
    });
    expect(await stored()).toBe(0);
    expect(await setCupSettings(3, "")).toEqual({ ok: true });
    expect(await setCupSettings(10, "")).toEqual({ ok: true });
    expect(await stored()).toBe(10);

    await announce(f.fourball);
    expect((await board(f.eventId)).target, "the stored 10 gives way to more than half").toBe(4);
    const refusal = { ok: false, error: "Points to win for 7 points is 4, more than half. Type 4, or leave it empty." };
    expect(await setCupSettings(10, "")).toEqual(refusal);
    expect(await setCupSettings(3.5, "")).toEqual(refusal);
    expect(await setCupSettings(4.5, "")).toEqual(refusal);
    expect(await stored()).toBe(10);
    expect(await setCupSettings(4, "")).toEqual({ ok: true });
    expect(await setCupSettings(0, "")).toEqual({ ok: true });

    await prisma.event.update({ where: { id: f.eventId }, data: { cupPointsToWin: 3.5 } });
    const ms = await prisma.match.findMany({ where: { stageId: f.singles }, orderBy: { round: "asc" } });
    for (const m of ms.slice(0, 3)) await prisma.match.update({ where: { id: m.id }, data: { holes: holes("AAAA" + "H".repeat(11)) } });
    await prisma.match.update({ where: { id: ms[3].id }, data: { holes: holes("H".repeat(18)) } });
    const b = await board(f.eventId);
    expect([b.tally.a, b.tally.b]).toEqual([3.5, 0.5]);
    expect(b.target).toBe(4);
    expect(b.verdict).toEqual({ kind: "open", needA: 0.5, needB: 3.5 });
  });

  it("a match with scores in it cannot be removed from the lineup; an unplayed one can", async () => {
    const f = await seed();
    await addCupMatch(f.singles, [f.e[0]], [f.u[0]]);
    await addCupMatch(f.singles, [f.e[1]], [f.u[1]]);
    const ms = await prisma.match.findMany({ where: { stageId: f.singles }, orderBy: { round: "asc" } });
    await prisma.match.update({ where: { id: ms[0].id }, data: { holes: holes("A") } });
    expect((await removeCupMatch(ms[0].id)).ok).toBe(false);
    expect(await removeCupMatch(ms[1].id)).toEqual({ ok: true });
    expect(await prisma.match.count({ where: { stageId: f.singles } })).toBe(1);
  });

  it("a match added after a removal goes to the end of the lineup, not above older ones", async () => {
    const f = await seed();
    await addCupMatch(f.singles, [f.e[0]], [f.u[0]]);
    await addCupMatch(f.singles, [f.e[1]], [f.u[1]]);
    await addCupMatch(f.singles, [f.e[2]], [f.u[2]]);
    const first = await prisma.match.findFirst({ where: { stageId: f.singles }, orderBy: { round: "asc" } });
    await removeCupMatch(first!.id);
    await addCupMatch(f.singles, [f.e[3]], [f.u[3]]);
    const b = await staffBoard(f.eventId);
    expect(b.sessions[1].matches.map((m) => m.a[0])).toEqual([`${TAG} E2`, `${TAG} E3`, `${TAG} E4`]);
    // The numbers themselves stay distinct — a count would reuse 3, and the
    // order above would then rest on a tie-break by id.
    const rounds = (await prisma.match.findMany({ where: { stageId: f.singles }, select: { round: true } })).map((m) => m.round);
    expect(new Set(rounds).size).toBe(rounds.length);
  });
});
