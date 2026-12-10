import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readVerbatim } from "./source";
import { PrismaClient } from "@prisma/client";

/**
 * A062's BACKFILL, ON REAL ROWS (GPL ruling 10 Dec 2026; PE design section 1): on migration day a Best Ball side
 * is stamped as BEGUN only where it has a member AND holds a returned card in the round (on the side's card or a
 * member's own). Every other side stays unstamped: an empty side with old cards, a membered side with none (or
 * with a card of blanks or noughts), any round not Best Ball, and a tournament-wide side in a round that has
 * sides of its own (`sidesOfRound`: never both). `beganAt` is the round's earliest frozen instant, or the side's
 * creation where a carded round has none. Never now().
 *
 * READ-ONLY, and needs nothing applied: the migration's own SELECT is read out of the file and run over this
 * file's zz- events only, so the development database's other rows are never written and the backfill is proved
 * before the migration runs anywhere. The run-once guard and "no figure moves" are read from the file's text.
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-A062-BACKFILL";
/** SQL, not TypeScript: the file IS the subject, read whole (its `--` lines hold no clause the backfill uses). */
const SQL = readVerbatim("prisma/migrations/A062_a_side_says_when_it_began_its_round/migration.sql");
/** The same, with its `--` lines out, for the checks of what it DOES (the prose names what it never does). */
const CODE = SQL.replace(/--.*$/gm, "");

/** The backfill's SELECT exactly as the file has it, from the SELECT after the INSERT to ON CONFLICT. */
function backfillSelect(): string {
  const insert = SQL.indexOf('INSERT INTO "SideInRound"');
  const from = SQL.indexOf("SELECT", insert);
  const end = SQL.indexOf("ON CONFLICT DO NOTHING", from);
  return insert < 0 || from < 0 || end < 0 ? "" : SQL.slice(from, end);
}

const eventIds: string[] = [];
const team: Record<string, string> = {};
const created: Record<string, Date> = {};
const FROZE_AT = new Date("2026-06-14T08:05:00.000Z");
const LATER = new Date("2026-06-14T09:40:00.000Z");

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  const club = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const played = JSON.stringify([5, 4, ...new Array(16).fill(null)]);

  const event = async (key: string) => {
    const e = await prisma.event.create({
      data: { organizationId: club.id, name: `${TAG} ${key}`, dates: "", course: "Home", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${key}-${process.pid}-${Date.now()}` },
    });
    eventIds.push(e.id);
    let seed = 0;
    const person = async (who: string) =>
      (await prisma.player.create({ data: { eventId: e.id, name: `${TAG} ${key} ${who}`, email: `${TAG}.${key}.${who}@example.invalid`.toLowerCase(), seed: ++seed, status: "confirmed", handicap: 10 } })).id;
    let position = 0;
    const round = async (format = "Best Ball") =>
      (await prisma.stage.create({ data: { eventId: e.id, position: position++, type: "Stroke Play Round", format, scoringBasis: "net", holes: 18 } })).id;
    const side = async (name: string, stageId: string | null, members: string[]) => {
      const t = await prisma.team.create({ data: { eventId: e.id, stageId, name: `${TAG} ${key} ${name}`, seed: 1 } });
      if (members.length) await prisma.teamMember.createMany({ data: members.map((playerId, i) => ({ teamId: t.id, playerId, position: i })) });
      team[`${key}.${name}`] = t.id;
      created[`${key}.${name}`] = t.createdAt;
      return t.id;
    };
    const sideCard = (stageId: string, teamId: string, strokes: string, playerId = "") =>
      prisma.teamScorecard.create({ data: { eventId: e.id, stageId, teamId, playerId, strokes } });
    const ownCard = (stageId: string, playerId: string, strokes: string) => prisma.scorecard.create({ data: { eventId: e.id, stageId, playerId, strokes } });
    const froze = (stageId: string, playerId: string, at: Date) =>
      prisma.roundHandicap.create({ data: { eventId: e.id, stageId, playerId, frozen: 10, frozenExact: 10, frozenAt: at } });
    return { id: e.id, person, round, side, sideCard, ownCard, froze };
  };

  // A Best Ball round with its own sides, frozen twice (the earliest instant is the round's).
  const own = await event("own");
  const [p1, p2, p3, p4, p5, p6] = await Promise.all(["p1", "p2", "p3", "p4", "p5", "p6"].map((w) => own.person(w)));
  const r = await own.round();
  await own.froze(r, p1, LATER);
  await own.froze(r, p2, FROZE_AT);
  // Played on the side's card: stamped.
  await own.sideCard(r, await own.side("played", r, [p1, p2]), played, p1);
  // Played on a member's own card only: stamped (a pre-join card cannot be told apart on migration day).
  await own.side("ownCard", r, [p3]);
  await own.ownCard(r, p3, played);
  // Emptied, its old side cards still under it: not stamped.
  await own.sideCard(r, await own.side("emptied", r, []), played);
  // Members, no card: not stamped. Members with a card of blanks, and one of noughts: not stamped.
  await own.side("noCard", r, [p4]);
  await own.sideCard(r, await own.side("blanks", r, [p5]), JSON.stringify(new Array(18).fill(null)), p5);
  await own.sideCard(r, await own.side("noughts", r, [p6]), JSON.stringify([0, 0, null]), p6);
  // A tournament-wide side, in a round that has sides of its own: not this round's side, card or not.
  await own.sideCard(r, await own.side("wide", null, [p1]), played, p1);

  // A round with no sides of its own plays the tournament's; carded, never frozen (an A060-pinned round): the
  // side's creation is its start. And the same event's medal round is never stamped.
  const wide = await event("wide");
  const [w1, w2] = await Promise.all(["w1", "w2"].map((w) => wide.person(w)));
  const wr = await wide.round();
  const medal = await wide.round("Stroke Play");
  const t = await wide.side("tournament", null, [w1, w2]);
  await wide.sideCard(wr, t, played, w1);
  await wide.ownCard(medal, w1, played);
  await wide.sideCard(medal, t, played, w2);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("A062's backfill: only a side with a member and a returned card is stamped", () => {
  it("stamps exactly those sides, at the round's earliest frozen instant or the side's creation", async () => {
    const select = backfillSelect();
    expect(select, "the backfill's SELECT was not found in the file").toMatch(/^SELECT\s+'a062' \|\| md5/);
    expect(select).toMatch(/WHERE lower\(trim\(s\."format"\)\) = 'best ball'/);
    const picked = await prisma.$queryRawUnsafe<{ id: string; eventId: string; stageId: string; teamId: string; beganAt: Date }[]>(
      `WITH picked ("id", "eventId", "stageId", "teamId", "beganAt") AS (${select} AND s."eventId" = ANY($1::text[])) SELECT * FROM picked`,
      eventIds,
    );
    const byKey = Object.fromEntries(Object.entries(team).map(([k, id]) => [k, picked.filter((p) => p.teamId === id).map((p) => new Date(p.beganAt).toISOString())]));
    expect(byKey).toEqual({
      "own.played": [FROZE_AT.toISOString()],
      "own.ownCard": [FROZE_AT.toISOString()],
      "own.emptied": [],
      "own.noCard": [],
      "own.blanks": [],
      "own.noughts": [],
      "own.wide": [],
      // The tournament's side in the Best Ball round only (never the medal), at its creation.
      "wide.tournament": [created["wide.tournament"].toISOString()],
    });
    // One row per side per round, and the opaque id is the same on every run (ON CONFLICT DO NOTHING holds it).
    expect(new Set(picked.map((p) => `${p.stageId}:${p.teamId}`)).size).toBe(picked.length);
    expect(picked.every((p) => /^a062[0-9a-f]{32}$/.test(p.id))).toBe(true);
  });

  it("runs once: the whole file returns if the table exists, before it creates or stamps anything", () => {
    const guard = CODE.indexOf("IF EXISTS (");
    const leave = CODE.indexOf("RETURN;");
    const create = CODE.indexOf('CREATE TABLE "SideInRound"');
    const insert = CODE.indexOf('INSERT INTO "SideInRound"');
    expect(guard, "the table check must come first").toBeGreaterThan(-1);
    expect(guard < leave && leave < create && create < insert, "check, leave, create, then stamp: in that order").toBe(true);
    expect(CODE.slice(guard, leave)).toMatch(/table_name = 'SideInRound'/);
    expect(CODE.trimEnd().endsWith("END $$;"), "everything is inside the one guarded block").toBe(true);
    expect(CODE.slice(0, CODE.indexOf("DO $$")).replace(/^--.*$/gm, "").trim(), "nothing runs outside the guarded block").toBe("");
  });

  it("moves no figure: it writes one table, and no frozen row, card or allowance", () => {
    const writes = [...CODE.matchAll(/\b(INSERT INTO|UPDATE|DELETE FROM)\s+"(\w+)"/g)].map((m) => `${m[1]} ${m[2]}`);
    expect(writes).toEqual(['INSERT INTO SideInRound']);
    expect(CODE).not.toMatch(/frozenAllowance/);
    expect(CODE).not.toMatch(/now\(\)|CURRENT_TIMESTAMP/i);
  });

  it("CONTROL: the fixture is in the database the SELECT read (eight sides, three rounds across two events)", async () => {
    expect(eventIds).toHaveLength(2);
    expect(await prisma.team.count({ where: { eventId: { in: eventIds } } })).toBe(8);
    expect(await prisma.stage.count({ where: { eventId: { in: eventIds } } })).toBe(3);
  });
});
