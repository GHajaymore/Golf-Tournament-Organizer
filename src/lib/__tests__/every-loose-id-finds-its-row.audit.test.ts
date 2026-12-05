import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { readVerbatim, stripComments } from "./source";

/**
 * EVERY ID COLUMN WITH NO FOREIGN KEY HOLDS AN ID THAT EXISTS (backlog 2 Nov).
 *
 * A column such as `Match.teamAId`, `Event.cupHolderGroupId` or
 * `HonoursEntry.playerId` holds a row's id with no `@relation` behind it, so
 * the database never refuses a wrong one and never clears it when the row it
 * names goes. The only things that said so were comments in two audit tests
 * (`a-team-cup-has-one-result`, `casual-feeds-nothing`); nothing looked.
 *
 * Three parts, one guarantee:
 *   1. THE LIST IS THE SCHEMA. Every `String` column named `…Id` / `…Ids` that
 *      no `@relation(fields: […])` covers — plus the few that hold an id under
 *      another name (`NAMED_OTHERWISE`) — is in `NO_FK` below, and nothing is
 *      listed that the schema no longer has. A new loose id column fails here
 *      BY NAME until its author says where it points (or why it is not ours).
 *   2. THE SWEEP. For each column that `points`, every non-empty value names a
 *      row of its table (and, where both rows carry an event, a row of the SAME
 *      tournament) in the whole database. Read-only.
 *   3. THE CONTROL. A `zz-` club whose rows point at nothing, at the wrong
 *      table and at another tournament's player; the sweep must name each one,
 *      and must not name the row that points correctly.
 *
 * A column whose value may outlive its row BY DESIGN is `outlives`, with the
 * schema's or the code's own reason quoted; it is listed (so the list is
 * whole) but not swept. An id from outside this database is `external`.
 *
 *   npx vitest run --config vitest.audit.config.ts every-loose-id-finds-its-row
 */

const prisma = new PrismaClient();
const TAG = "zz-nofk";

/** A table a loose id may name. `eventId: true` when it has an `eventId` column (a tournament's rows). */
const TARGETS = {
  Player: { eventId: true },
  Team: { eventId: true },
  Group: { eventId: true },
  Stage: { eventId: true },
  Match: { eventId: true },
  Account: { eventId: true },
  Event: { eventId: false },
  Organization: { eventId: false },
  Thread: { eventId: true },
} as const;
type Target = keyof typeof TARGETS;

type Rule =
  /**
   * Swept. `to` is the table (two for a column that holds either, by the
   * round's kind). `sameEvent` names the column on THIS row that carries its
   * tournament (`id` on Event itself), so the row named must be that
   * tournament's. `whileEventExists`: swept only while the row's own event is
   * still there (its event may go and leave the row on purpose).
   */
  | { kind: "points"; to: readonly Target[]; sameEvent?: "eventId" | "id"; whileEventExists?: true; why: string }
  /** Listed, not swept: the value is kept when its row goes, on purpose. */
  | { kind: "outlives"; to: readonly Target[]; why: string }
  /** Not a row id of this database at all. */
  | { kind: "external"; why: string };

/** Hold an id but are not named `…Id`, so the schema reader is told about them. */
const NAMED_OTHERWISE = ["Match.forfeitedBy", "Expense.paidBy", "Player.playWith"] as const;

const P = (why: string, to: Target, sameEvent?: "eventId" | "id"): Rule => ({ kind: "points", to: [to], sameEvent, why });
const LEDGER =
  "Expense's note in schema.prisma: a Player id deliberately NOT a relation — a player with no scores can be hard-deleted and the ledger keeps their side (domain/expenses.ts)";

const NO_FK: Record<string, Rule> = {
  // ── the tournament's own rows ────────────────────────────────────────────
  "Event.cupHolderGroupId": P("a team cup's holder: one of its flights, or \"\"", "Group", "id"),
  "Match.playerAId": P("an individual round's side", "Player", "eventId"),
  "Match.playerBId": P("an individual round's side", "Player", "eventId"),
  "Match.teamAId": P("a team round's side", "Team", "eventId"),
  "Match.teamBId": P("a team round's side", "Team", "eventId"),
  "Match.enteredById": P("who wrote the score down, as a PLAYER id; \"\" for staff", "Player", "eventId"),
  "Match.confirmedById": P("who signed it off: the session's accountId (actions/tournament.ts)", "Account", "eventId"),
  "Match.forfeitedBy": {
    kind: "points",
    to: ["Player", "Team"],
    sameEvent: "eventId",
    why: "the side that forfeited: a player id in an individual round, a team id in a team round",
  },
  "BracketWinner.winnerId": P("one of the two players in the tie (setBracketWinner refuses anyone else)", "Player", "eventId"),
  "BracketReport.winnerId": P("the winner a player reported, keyed like BracketWinner", "Player", "eventId"),
  "BracketReport.reportedById": P("the Player row of whoever reported it", "Player", "eventId"),
  "Prize.winnerId": P("optional Player id once awarded", "Player", "eventId"),
  "TeamScorecard.stageId": P("the round", "Stage", "eventId"),
  "TeamScorecard.matchId": P("the match a team card belongs to, or \"\"", "Match", "eventId"),
  "TeamScorecard.playerId": P("the player whose ball it is, or \"\"", "Player", "eventId"),
  "Scorecard.stageId": P("the round", "Stage", "eventId"),
  "Scorecard.playerId": P("the player", "Player", "eventId"),
  "RoundHandicap.stageId": P("the round", "Stage", "eventId"),
  "LeaguePlayoffHole.clubLowId": P("a league club is a flight (services/league.ts reads Group)", "Group", "eventId"),
  "LeaguePlayoffHole.clubHighId": P("a league club is a flight", "Group", "eventId"),
  "LeaguePlayoffHole.winnerId": P("always one of the two clubs above", "Group", "eventId"),
  "Expense.stageId": P("the round, or \"\" for the whole outing", "Stage", "eventId"),
  "Contest.stageId": P("the round, or \"\" for the whole outing", "Stage", "eventId"),
  "ContestEntry.playerId": P("the player in the contest", "Player"),
  "SideGame.stageId": P("the round", "Stage", "eventId"),
  "SideGameEntry.playerId": P("the player in the side game", "Player"),
  "TournamentFund.stageId": P("the round, or \"\" for the whole outing", "Stage", "eventId"),
  "HandicapPost.stageId": P("the round posted", "Stage", "eventId"),
  "HandicapPost.playerId": P("the player posted", "Player", "eventId"),
  "CupPoint.groupId": P("the team (flight) it went to, or \"\"", "Group", "eventId"),
  "HonoursEntry.playerId": {
    kind: "points",
    to: ["Player"],
    sameEvent: "eventId",
    whileEventExists: true,
    why: "a PLAYER's id or \"\" — never a team's; checked while its tournament stands (the line outlives an automatic sweep)",
  },
  // ── club-level logs ──────────────────────────────────────────────────────
  "SmsDelivery.organizationId": P("the club that sent it (purge.ts never removes a club)", "Organization"),
  "SmsDelivery.eventId": P("purge.ts deletes these with their event (EVENT_ROWS_WITHOUT_A_CASCADE)", "Event"),
  "SmsDelivery.threadId": P("the Thread it went out for", "Thread"),
  "EmailFailure.organizationId": P("the club", "Organization"),
  "EmailFailure.eventId": P("purge.ts deletes these with their event", "Event"),

  // ── kept when their row goes, on purpose ────────────────────────────────
  "HonoursEntry.eventId": {
    kind: "outlives",
    to: ["Event"],
    why: "HONOURS_GO_WITH = deliberate-delete-only (purge.ts, ruled 2026-11-08): the board line stays when an automatic sweep removes its tournament",
  },
  "RoundHandicap.playerId": {
    kind: "outlives",
    to: ["Player"],
    why: "playing-history.ts: derived from the roster, it survives a never-played entry's delete as a plain column",
  },
  "AuditLog.matchId": {
    kind: "outlives",
    to: ["Match"],
    why: "an audit line is a record of what happened; a redraw deletes the round's matches (regroup.ts, teams.ts, league.ts) and the line stays",
  },
  "Expense.paidBy": { kind: "outlives", to: ["Player"], why: LEDGER },
  "ExpenseShare.playerId": { kind: "outlives", to: ["Player"], why: LEDGER },
  "ExpensePayment.playerId": { kind: "outlives", to: ["Player"], why: LEDGER },
  "Settlement.fromPlayerId": { kind: "outlives", to: ["Player"], why: LEDGER },
  "Settlement.toPlayerId": { kind: "outlives", to: ["Player"], why: LEDGER },
  "Player.playWith": {
    kind: "outlives",
    to: ["Player"],
    why: "schema.prisma: a request for somebody who has since left is ignored where it is read",
  },

  // ── not a row of this database ──────────────────────────────────────────
  "Organization.handicapAuthorityId": { kind: "external", why: "an association's key, e.g. \"ghin\" (integrations/registry.ts)" },
  "Organization.scoreReporterId": { kind: "external", why: "an association's key, e.g. \"ghin\"" },
  "Member.handicapBodyId": { kind: "external", why: "the visitor's handicap body's key" },
  "Subscription.providerCustomerId": { kind: "external", why: "the payment provider's customer id" },
  "Subscription.providerSubscriptionId": { kind: "external", why: "the payment provider's subscription id" },
  "SmsDelivery.providerId": { kind: "external", why: "the SMS provider's message id" },
  "Integration.providerId": { kind: "external", why: "an association's key, e.g. \"ghin\"" },
  "HandicapPost.providerId": { kind: "external", why: "an association's key, e.g. \"ghin\"" },
  "InterestRequest.notifyId": { kind: "external", why: "the email provider's message id" },
};

/**
 * Rows the sweep finds that are KNOWN, each with the date it was seen and why
 * it is left: `"Model.column": { ids: [...], why }`. Empty: on 2026-12-05 the
 * development database had no dangling id in any swept column.
 */
const KNOWN_DANGLING: Record<string, { ids: readonly string[]; why: string }> = {};

// ── the schema reader ───────────────────────────────────────────────────────

type Field = { model: string; name: string; type: string; line: string };

/** Every field line of every model, comments removed. */
function schemaFields(schema: string): Field[] {
  // The schema's comments are `//`, `///` and `/* */` with `"` strings: the one stripper reads them.
  const bare = stripComments(schema).replace(/\r/g, "");
  const out: Field[] = [];
  for (const [, model, body] of bare.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
    for (const raw of body.split("\n")) {
      const line = raw.trim();
      const m = /^(\w+)\s+(\w+(?:\[\])?\??)/.exec(line);
      if (m && !line.startsWith("@@")) out.push({ model, name: m[1], type: m[2], line });
    }
  }
  return out;
}

/** "Model.column" for every String column that holds an id with no foreign key behind it. */
function looseIdColumns(schema: string, namedOtherwise: readonly string[]): string[] {
  const fields = schemaFields(schema);
  const keyed = new Set<string>();
  for (const f of fields) {
    const m = /@relation\([^)]*fields:\s*\[([^\]]*)\]/.exec(f.line);
    if (m) for (const c of m[1].split(",")) keyed.add(`${f.model}.${c.trim()}`);
  }
  const isString = (t: string) => /^String(\[\])?\??$/.test(t);
  return fields
    .filter((f) => isString(f.type) && !keyed.has(`${f.model}.${f.name}`) && !/@id\b/.test(f.line))
    .filter((f) => /Ids?$/.test(f.name) || namedOtherwise.includes(`${f.model}.${f.name}`))
    .map((f) => `${f.model}.${f.name}`)
    .sort();
}

// ── the sweep ───────────────────────────────────────────────────────────────

const ident = (s: string) => {
  if (!/^\w+$/.test(s)) throw new Error(`not an identifier: ${s}`);
  return `"${s}"`;
};

/**
 * The rows of `key` ("Model.column") whose value names no row of its table (in
 * its tournament, when `sameEvent`). Read-only. `onlyEvents` narrows the sweep
 * to rows of those tournaments (the control's own club); empty means everywhere.
 */
async function danglingRows(
  db: PrismaClient,
  key: string,
  rule: Extract<Rule, { kind: "points" }>,
  onlyEvents: readonly string[] = [],
): Promise<{ count: number; ids: string[] }> {
  const [model, column] = key.split(".");
  const col = `x.${ident(column)}`;
  const scope = rule.sameEvent ? `x.${ident(rule.sameEvent)}` : "";
  const misses = rule.to.map((t) => {
    const same = scope && TARGETS[t].eventId ? ` AND y."eventId" = ${scope}` : "";
    return `NOT EXISTS (SELECT 1 FROM ${ident(t)} y WHERE y.id = ${col}${same})`;
  });
  const where = [`${col} IS NOT NULL`, `${col} <> ''`, ...misses];
  if (rule.whileEventExists) where.push(`EXISTS (SELECT 1 FROM "Event" e WHERE e.id = x."eventId")`);
  const params: string[][] = [];
  if (onlyEvents.length) {
    where.push(`x.${ident(model === "Event" ? "id" : "eventId")} = ANY($1)`);
    params.push([...onlyEvents]);
  }
  const sql = `SELECT x.id::text AS id, count(*) OVER ()::int AS n FROM ${ident(model)} x WHERE ${where.join(" AND ")} ORDER BY x.id LIMIT 20`;
  const rows = await db.$queryRawUnsafe<Array<{ id: string; n: number }>>(sql, ...params);
  return { count: rows[0]?.n ?? 0, ids: rows.map((r) => r.id) };
}

const SCHEMA = readVerbatim("prisma", "schema.prisma");
const FIELDS = schemaFields(SCHEMA);
// A control row a dead run left behind is this file's, not a finding: collect it before the sweep reads.
beforeAll(async () => {
  await collect();
});

const swept = Object.entries(NO_FK).filter((e): e is [string, Extract<Rule, { kind: "points" }>] => e[1].kind === "points");

describe("the list of loose id columns is the schema's", () => {
  it("every String id column with no @relation is listed, and nothing listed has gone", () => {
    const found = looseIdColumns(SCHEMA, NAMED_OTHERWISE);
    expect(found.filter((k) => !(k in NO_FK)), "say where each new column points, or why it need not").toEqual([]);
    expect(Object.keys(NO_FK).filter((k) => !found.includes(k)), "listed but no longer a loose id column").toEqual([]);
    // Not a list that passes by being short: the brief's three examples are on it.
    expect(found).toEqual(expect.arrayContaining(["HonoursEntry.playerId", "Event.cupHolderGroupId", "Match.teamAId", "Match.teamBId"]));
    expect(swept.length).toBeGreaterThanOrEqual(30);
  });

  it("CONTROL: the reader names a new loose id column, and passes over one with a relation", () => {
    const planted = `${SCHEMA}\nmodel ZzNofk {\n  id String @id\n  /** a comment fooId String */\n  ghostId String @default("")\n  // barId String\n  eventId String\n  event Event @relation(fields: [eventId], references: [id])\n  ghostIds String[]\n}\n`;
    const found = looseIdColumns(planted, NAMED_OTHERWISE);
    expect(found.filter((k) => !(k in NO_FK))).toEqual(["ZzNofk.ghostId", "ZzNofk.ghostIds"]);
    // And the listed ones are all still there, so the planted model added exactly two.
    expect(found.length).toBe(looseIdColumns(SCHEMA, NAMED_OTHERWISE).length + 2);
  });

  it("every rule names real tables and real columns", () => {
    const models = new Set(FIELDS.map((f) => f.model));
    const has = (model: string, col: string) => FIELDS.some((f) => f.model === model && f.name === col);
    for (const [key, rule] of Object.entries(NO_FK)) {
      const [model, column] = key.split(".");
      expect(has(model, column), key).toBe(true);
      if (rule.kind === "external") continue;
      for (const t of rule.to) {
        expect(models.has(t), `${key} -> ${t}`).toBe(true);
        expect(has(t, "eventId"), `${t} carries a tournament`).toBe(TARGETS[t].eventId);
      }
      if (rule.kind !== "points") continue;
      expect(FIELDS.find((f) => f.model === model && f.name === column)!.type, `${key} is a scalar`).toMatch(/^String\??$/);
      if (rule.sameEvent) expect(has(model, rule.sameEvent), `${key} scope ${rule.sameEvent}`).toBe(true);
      if (rule.whileEventExists) expect(has(model, "eventId"), key).toBe(true);
    }
  });
});

describe("every loose id names a row that exists (the whole database, read-only)", () => {
  it.each(swept)("%s", async (key, rule) => {
    const { count, ids } = await danglingRows(prisma, key, rule);
    const known = new Set(KNOWN_DANGLING[key]?.ids ?? []);
    const fresh = ids.filter((id) => !known.has(id));
    expect(
      { key, count: count - (ids.length - fresh.length), rows: fresh },
      `${key} names no row of ${rule.to.join(" or ")}${rule.sameEvent ? " in its own tournament" : ""}`,
    ).toEqual({ key, count: 0, rows: [] });
  });

  it("KNOWN_DANGLING lists only columns that are swept", () => {
    expect(Object.keys(KNOWN_DANGLING).filter((k) => NO_FK[k]?.kind !== "points")).toEqual([]);
  });
});

describe("CONTROL: the sweep names a planted dangling id", () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("names a missing player, the wrong table and another tournament's player, and not a correct one", async () => {
    await collect();
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const org =await prisma.organization.create({ data: { name: `${TAG} club ${stamp}`, kind: "club" } });
    try {
      const event = (label: string) =>
        prisma.event.create({
          data: {
            organizationId: org.id,
            name: `${TAG} ${label}`,
            status: "draft",
            format: "stroke",
            dates: "2026",
            course: "",
            city: "",
            address: "",
            regDeadline: "",
            capacity: 0,
            shareToken: `${TAG}-${label}-${stamp}`,
          },
        });
      const [home, away] = [await event("home"), await event("away")];
      const player = (eventId: string, name: string) =>
        prisma.player.create({
          data: { eventId, name: `${TAG} ${name}`, email: `${TAG}-${name}-${stamp}@example.invalid`, handicap: 10, seed: 1, status: "confirmed" },
        });
      const [ada, bo] = [await player(home.id, "ada"), await player(away.id, "bo")];
      const flight = await prisma.group.create({ data: { eventId: home.id, name: `${TAG} flight`, position: 0 } });

      const prize = (category: string, winnerId: string) =>
        prisma.prize.create({ data: { eventId: home.id, category: `${TAG} ${category}`, winnerId } });
      const missing = await prize("missing", `${TAG}-no-such-player`);
      const elsewhere = await prize("elsewhere", bo.id);
      const right = await prize("right", ada.id);
      // The wrong TABLE: a player's id where a flight's belongs. It exists — just not as a Group.
      await prisma.event.update({ where: { id: home.id }, data: { cupHolderGroupId: ada.id } });
      await prisma.event.update({ where: { id: away.id }, data: { cupHolderGroupId: "" } });

      const ours = [home.id, away.id];
      const prizes = await danglingRows(prisma, "Prize.winnerId", NO_FK["Prize.winnerId"] as Extract<Rule, { kind: "points" }>, ours);
      expect(prizes.ids.sort()).toEqual([missing.id, elsewhere.id].sort());
      expect(prizes.ids).not.toContain(right.id);

      const holder = NO_FK["Event.cupHolderGroupId"] as Extract<Rule, { kind: "points" }>;
      expect((await danglingRows(prisma, "Event.cupHolderGroupId", holder, ours)).ids).toEqual([home.id]);
      // Put right, the same sweep is quiet: it was the wrong table, not the event, it named.
      await prisma.event.update({ where: { id: home.id }, data: { cupHolderGroupId: flight.id } });
      expect((await danglingRows(prisma, "Event.cupHolderGroupId", holder, ours)).count).toBe(0);
    } finally {
      await collect();
    }
  });
});

/** Every `zz-nofk` club and its tournaments, found by the mark (a run that died is collected by the next). */
async function collect() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  const ids = orgs.map((o) => o.id);
  await prisma.event.deleteMany({ where: { OR: [{ organizationId: { in: ids } }, { name: { startsWith: TAG } }] } });
  await prisma.organization.deleteMany({ where: { id: { in: ids } } });
}
