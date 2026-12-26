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
  Course: { eventId: false },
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
  "Event.fromCourseId": {
    kind: "outlives",
    to: ["Course"],
    why: "copied-course.ts: the club course a kept card came from, by id; it outlives the course so a copy can say the course is no longer in the club's courses",
  },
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

// ═════════════════════════════════════════════════════════════════════════════
// PART TWO: ids kept INSIDE a JSON (or text) column.
//
// `Match.attestedBy` is a JSON array of player ids in a String column; no
// `…Id` name, no `String[]`, so the sweep above cannot see it. Same guarantee:
// the list is the schema's (a new JSON column fails BY NAME), every id inside a
// listed one names a row (of the same tournament) or its column says why it may
// not, and a planted dangling id is named. Read-only.
// ═════════════════════════════════════════════════════════════════════════════

type Ref = { to: Target; id: string };
type JsonRule =
  | {
      kind: "points";
      /** The ids a stored value holds, with the table each names. Never throws. */
      refs: (value: string) => Ref[];
      /** The value written when nothing is stored (not swept). */
      empty: readonly string[];
      why: string;
    }
  /** Ids inside, but kept when their row goes, on purpose. Listed, not swept. */
  | { kind: "outlives"; why: string }
  /** Nothing in it is a row id of this database. */
  | { kind: "no-ids"; why: string };

const asJson = (value: string): unknown => {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : []);
const players = (ids: string[]): Ref[] => ids.map((id) => ({ to: "Player" as const, id }));
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

const NO_NUMBERS = (what: string): JsonRule => ({ kind: "no-ids", why: `${what}: numbers / words, no row id` });

/**
 * Per hole a write number and what it wrote; per page a key and its last press on each hole. The key is made of who sent it (a user's
 * or a player's id, or an address), but only as a short digest (`pageOf`, services/save-order.ts): it is compared, and leads to no row.
 */
const PRESSES: JsonRule = { kind: "no-ids", why: "domain/save-order.ts: write numbers, hole figures and press numbers, and a page's key, which is a digest of who sent it and not an id" };

const JSON_COLUMNS: Record<string, JsonRule> = {
  "Match.attestedBy": {
    kind: "points",
    empty: ["", "[]"],
    why: "schema.prisma: the players who signed a result off, a JSON array of PLAYER ids",
    refs: (v) => players(strings(asJson(v))),
  },
  "Stage.cutTieDecisions": {
    kind: "points",
    empty: ["", "[]"],
    why: "domain/cut.ts CutTieDecision: [{ tied: [playerId…], through: [playerId…] }]",
    refs: (v) => {
      const list = asJson(v);
      return Array.isArray(list) ? list.flatMap((d) => players([...strings(obj(d).tied), ...strings(obj(d).through)])) : [];
    },
  },
  "Stage.teeSheet": {
    kind: "points",
    empty: ["", "[]"],
    why: "domain/tee-sheet.ts: { groups: [{ playerIds }] }, saved as drawn",
    refs: (v) => {
      const groups = obj(asJson(v)).groups;
      return Array.isArray(groups) ? groups.flatMap((g) => players(strings(obj(g).playerIds))) : [];
    },
  },
  "Stage.singleMatchRule": {
    kind: "points",
    empty: ["", "[]"],
    why: "domain/single-match.ts: stage-winners names two STAGES, named names two PLAYERS, seeds names positions",
    refs: (v) => {
      const r = obj(asJson(v));
      const ab = [r.a, r.b].filter((x): x is string => typeof x === "string" && x.trim() !== "");
      if (r.kind === "stage-winners") return ab.map((id) => ({ to: "Stage" as const, id }));
      if (r.kind === "named") return players(ab);
      return [];
    },
  },
  "Event.bracketDraw": {
    kind: "points",
    empty: ["", "[]"],
    why: "domain/bracket.ts / bracket-flights.ts: an array of PLAYER ids (seeding order) or { flights: [{ playerIds }] }",
    refs: (v) => {
      const raw = asJson(v);
      if (Array.isArray(raw)) return players(strings(raw));
      const flights = obj(raw).flights;
      return Array.isArray(flights) ? flights.flatMap((f) => players(strings(obj(f).playerIds))) : [];
    },
  },
  "Event.firstPlacePlayoffs": {
    kind: "points",
    empty: ["", "[]"],
    // Its rounds and its flight are compared with what is there now, never looked up: one that has gone makes the fact drop out.
    why: "domain/first-place.ts: the PLAYER who won a play-off for first place, and the players who were level; a side is its players' ids joined (`sideIdOf`)",
    refs: (v) => {
      const raw = asJson(v);
      return Array.isArray(raw) ? raw.flatMap((f) => players([...strings(obj(f).level), ...strings([obj(f).winner])].flatMap((id) => id.split("|")))) : [];
    },
  },

  "Event.leagueAbsentPair": { kind: "outlives", why: "domain/absent-pair.ts: the answer each week already over was played under, by STAGE id; a week removed, or last season's in a copy, is asked for by nobody" },

  "Match.drawnFrom": { kind: "outlives", why: "schema.prisma (A075): the sides the match was drawn with before, by PLAYER id; kept when a player's entry is deleted, so a save made for that pair is still known for one and answered in words" },

  // A mark is asked for by the key of a card that is being made (`numberOfANewCard`), and by nothing else. A player or a side that is
  // deleted can have no card made again (an id is never given twice), so its mark is read by nobody and leads to no row: it is left.
  "Stage.cleared": { kind: "outlives", why: "schema.prisma (A082): the number a Clear left for each card it took, keyed by `cardKey` (a PLAYER's id, or a TEAM's with its player); kept when the player or the side is deleted, where no card can be made under that key again" },
  "Stage.teeGroupsWas": { kind: "outlives", why: "schema.prisma (A083): the groups a change to a shown sheet left behind, by PLAYER id; kept when a player's entry is deleted, so the others of that group are still known to have been drawn together. The id that went is looked up by nobody: a send names a player the club has, asked first (services/scores-not-taken.ts)" },

  "Match.under": {
    kind: "points",
    empty: [""],
    // Its `forfeitedBy` and `absentSide` are this row's own columns as they were, and go back on the same two sides: a match given
    // other players keeps nothing. Who entered it may be anybody in the field.
    why: "domain/entry-under.ts EntryUnder: the PLAYER who entered what is kept, or \"\" for staff",
    refs: (v) => players(strings([obj(obj(asJson(v)).entry).enteredById])),
  },

  // ── JSON columns that hold no row id ─────────────────────────────────────
  "Stage.printLog": { kind: "no-ids", why: "domain/print-kit.ts: sheet keys (kind:name) with a fingerprint and a time; goneSheets() already ignores a key whose sheet is gone" },
  "Stage.knockoutPlayBy": { kind: "no-ids", why: "domain/knockout-play-by.ts: rounds-from-the-final to an ISO day" },
  "Scorecard.pickUpMarks": { kind: "no-ids", why: "domain/pick-up-mark.ts: each hole's mark (true, false or not said), no row id" },
  "EmailCode.pending": { kind: "no-ids", why: "services/email-code.ts PendingProof: the sign-up or claim waiting on a code (an email, a hashed password), not a row id" },
  "Subscription.featureOverrides": { kind: "no-ids", why: "plans.ts: feature keys and booleans" },
  "Integration.settings": { kind: "no-ids", why: "an association's club number or region code (opaque to this app)" },
  "Match.holes": NO_NUMBERS("one 'A' | 'B' | 'H' | null per hole"),
  "Match.resultOnly": { kind: "no-ids", why: "domain/result-only.ts: the card a Final result wrote ('A' | 'B' | 'H' | null per hole) and who won each nine, or the card its stroke cards made" },
  "Stage.pinSheet": NO_NUMBERS("where the hole is cut on each green"),
  "Event.customPars": NO_NUMBERS("par per hole"),
  "Event.matchTiebreakers": { kind: "no-ids", why: "domain/match-tiebreak.ts: tiebreak KEYS in order" },
  "Series.pointsTable": NO_NUMBERS("points for 1st, 2nd, 3rd…"),
  "SkinsPot.groupKey": { kind: "no-ids", why: "a tee-sheet group's NAME (\"Group 3\"), deliberately not an id (schema.prisma)" },
  "Course.pars": NO_NUMBERS("par per hole"),
  "CourseCatalog.pars": NO_NUMBERS("par per hole"),
  "CourseCatalog.tees": NO_NUMBERS("{ name, gender, ratings, par, yards }"),
  "Tee.yards": NO_NUMBERS("yards per hole"),
  "Scorecard.strokes": NO_NUMBERS("gross strokes per hole"),
  "MatchScorecard.strokes": NO_NUMBERS("gross strokes per hole"),
  "TeamScorecard.strokes": NO_NUMBERS("gross strokes per hole"),
  "TeamScorecard.pickedUp": NO_NUMBERS("booleans per hole"),
  "Match.sends": PRESSES,
  "MatchScorecard.sends": PRESSES,
  "Scorecard.sends": PRESSES,
  "TeamScorecard.sends": PRESSES,
};

/**
 * JSON-held ids the sweep finds that are KNOWN: `"Model.column": { ids: [row ids], why }`.
 * Empty: see the hand-back of the pull request that added this (counts read 2026-12-05).
 */
const JSON_KNOWN_DANGLING: Record<string, { ids: readonly string[]; why: string }> = {};

/**
 * "Model.column" for every column that stores JSON in a String (or a Json): a
 * `Json` type, a `"[]"` / `"{}"` default, or a doc comment (above the column or
 * beside it) that says JSON. Read from the schema WITH its comments, because
 * the comment is how a column says what it holds.
 */
function jsonColumns(schema: string): string[] {
  const out: string[] = [];
  for (const [, model, body] of schema.replace(/\r/g, "").matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
    let comment = "";
    for (const raw of body.split("\n")) {
      const t = raw.trim();
      if (t === "") {
        comment = "";
        continue;
      }
      if (/^(\/\/|\/\*|\*)/.test(t)) {
        comment += ` ${t}`;
        continue;
      }
      const m = /^(\w+)\s+(Json|String)(\[\])?\??(\s|$)/.exec(t);
      if (m && !t.startsWith("@@") && !/@id\b/.test(t) && !/@relation/.test(t)) {
        const says = /\bjson\b/i.test(`${comment} ${t.includes("//") ? t.slice(t.indexOf("//")) : ""}`);
        if (m[2] === "Json" || /@default\("(\[\]|\{\})"\)/.test(t) || says) out.push(`${model}.${m[1]}`);
      }
      comment = "";
    }
  }
  return out.sort();
}

/**
 * The rows of `key` whose stored JSON holds an id that names no row of the
 * table it belongs to, or one of ANOTHER tournament (a Player/Stage of the same
 * event, always: these columns sit on a tournament's own row). Read-only.
 * `onlyEvents` narrows to the control's own tournaments.
 */
async function danglingInJson(
  db: PrismaClient,
  key: string,
  rule: Extract<JsonRule, { kind: "points" }>,
  onlyEvents: readonly string[] = [],
): Promise<{ count: number; rows: Array<{ id: string; missing: string[] }> }> {
  const [model, column] = key.split(".");
  const eventCol = model === "Event" ? "id" : "eventId";
  const empties = rule.empty.map((e) => `'${e}'`).join(", ");
  const scope = onlyEvents.length ? ` AND ${ident(eventCol)} = ANY($1)` : "";
  const sql = `SELECT id::text AS id, ${ident(eventCol)}::text AS ev, ${ident(column)} AS v FROM ${ident(model)} WHERE ${ident(column)} IS NOT NULL AND ${ident(column)} NOT IN (${empties})${scope}`;
  const stored = await db.$queryRawUnsafe<Array<{ id: string; ev: string; v: string }>>(sql, ...(onlyEvents.length ? [[...onlyEvents]] : []));
  const wanted = new Map<Target, Set<string>>();
  const perRow = stored.map((r) => ({ ...r, refs: rule.refs(r.v) }));
  for (const r of perRow) for (const ref of r.refs) (wanted.get(ref.to) ?? wanted.set(ref.to, new Set()).get(ref.to)!).add(ref.id);
  // table -> id -> its tournament ("" for a table with none)
  const found = new Map<string, string>();
  for (const [table, ids] of wanted) {
    const list = [...ids];
    for (let i = 0; i < list.length; i += 5000) {
      const chunk = list.slice(i, i + 5000);
      const sel = TARGETS[table].eventId ? `id::text AS id, "eventId"::text AS ev` : `id::text AS id, ''::text AS ev`;
      const hit = await db.$queryRawUnsafe<Array<{ id: string; ev: string }>>(`SELECT ${sel} FROM ${ident(table)} WHERE id = ANY($1)`, chunk);
      for (const h of hit) found.set(`${table}:${h.id}`, h.ev);
    }
  }
  const rows: Array<{ id: string; missing: string[] }> = [];
  for (const r of perRow) {
    const missing = [...new Set(r.refs.filter((ref) => found.get(`${ref.to}:${ref.id}`) !== r.ev).map((ref) => ref.id))];
    if (missing.length) rows.push({ id: r.id, missing });
  }
  rows.sort((a, b) => a.id.localeCompare(b.id));
  return { count: rows.length, rows: rows.slice(0, 20) };
}

const jsonSwept = Object.entries(JSON_COLUMNS).filter((e): e is [string, Extract<JsonRule, { kind: "points" }>] => e[1].kind === "points");

describe("PART TWO: the list of JSON id columns is the schema's", () => {
  it("every JSON column is listed (ids, or why none), and nothing listed has gone", () => {
    const found = jsonColumns(SCHEMA);
    expect(found.filter((k) => !(k in JSON_COLUMNS)), "say whether each new JSON column holds row ids").toEqual([]);
    expect(Object.keys(JSON_COLUMNS).filter((k) => !found.includes(k)), "listed but no longer a JSON column").toEqual([]);
    expect(found).toEqual(expect.arrayContaining(["Match.attestedBy", "Stage.cutTieDecisions", "Stage.teeSheet", "Event.bracketDraw"]));
    expect(jsonSwept.length).toBeGreaterThanOrEqual(5);
  });

  it("CONTROL: the reader names a new JSON column, and the new-column check cannot pass on a short list", () => {
    const planted = SCHEMA.replace(
      /^model Match \{/m,
      "model Match {\n  /** who else saw it, as a JSON array of player ids */\n  witnessedBy String @default(\"\")\n  seenBy Json?",
    );
    expect(planted).not.toBe(SCHEMA);
    expect(jsonColumns(planted).filter((k) => !(k in JSON_COLUMNS))).toEqual(["Match.seenBy", "Match.witnessedBy"]);
  });

  it("every JSON rule names real columns and tables, and every swept one's refs read what the writers write", () => {
    const has = (m: string, c: string) => FIELDS.some((f) => f.model === m && f.name === c);
    for (const key of Object.keys(JSON_COLUMNS)) expect(has(key.split(".")[0], key.split(".")[1]), key).toBe(true);
    for (const [key] of jsonSwept) expect(has(key.split(".")[0], key.split(".")[0] === "Event" ? "id" : "eventId"), `${key} carries a tournament`).toBe(true);
    // The extractors, against the shapes the writers store (an id never read is a column never checked).
    const sample = (k: string, v: string) => JSON_COLUMNS[k].kind === "points" && (JSON_COLUMNS[k] as Extract<JsonRule, { kind: "points" }>).refs(v);
    expect(sample("Match.attestedBy", '["p1","p2"]')).toEqual(players(["p1", "p2"]));
    expect(sample("Match.under", '{"by":"cards","entry":{"enteredBy":"Zz Ann","enteredById":"p1"},"cards":{},"over":null}')).toEqual(players(["p1"]));
    expect(sample("Match.under", '{"by":"cards","entry":{"enteredBy":"Zz staff","enteredById":""},"cards":{},"over":null}')).toEqual([]);
    expect(sample("Stage.cutTieDecisions", '[{"tied":["a","b"],"through":["a"]}]')).toEqual(players(["a", "b", "a"]));
    expect(sample("Stage.teeSheet", '{"groups":[{"playerIds":["x"]},{"playerIds":["y","z"]}]}')).toEqual(players(["x", "y", "z"]));
    expect(sample("Stage.singleMatchRule", '{"kind":"stage-winners","a":"s1","b":"s2"}')).toEqual([{ to: "Stage", id: "s1" }, { to: "Stage", id: "s2" }]);
    expect(sample("Stage.singleMatchRule", '{"kind":"named","a":"p1","b":"p2"}')).toEqual(players(["p1", "p2"]));
    expect(sample("Stage.singleMatchRule", '{"kind":"seeds","a":1,"b":2}')).toEqual([]);
    expect(sample("Event.bracketDraw", '["p1","p2"]')).toEqual(players(["p1", "p2"]));
    expect(sample("Event.bracketDraw", '{"v":2,"flights":[{"name":"A","playerIds":["p1","p2"]}]}')).toEqual(players(["p1", "p2"]));
    expect(sample("Event.firstPlacePlayoffs", '[{"group":"g1","winner":"p2","level":["p1","p2"],"rounds":["s1"],"ended":"2nd extra hole"}]')).toEqual(players(["p1", "p2", "p2"]));
    expect(sample("Event.firstPlacePlayoffs", '[{"group":"","winner":"p3|p4","level":["p1|p2","p3|p4"],"rounds":["s1"],"ended":""}]')).toEqual(players(["p1", "p2", "p3", "p4", "p3", "p4"]));
    for (const [k] of jsonSwept) expect(sample(k, "not json {"), `${k} on garbage`).toEqual([]);
  });
});

describe("PART TWO: every id inside a JSON column names a row of its own tournament (read-only)", () => {
  it.each(jsonSwept)("%s", async (key, rule) => {
    const { count, rows } = await danglingInJson(prisma, key, rule);
    const known = new Set(JSON_KNOWN_DANGLING[key]?.ids ?? []);
    const fresh = rows.filter((r) => !known.has(r.id));
    expect(
      { key, count: count - (rows.length - fresh.length), rows: fresh.map((r) => `${r.id} -> ${r.missing.length} id(s)`) },
      `${key} holds an id that names no row (${rule.why})`,
    ).toEqual({ key, count: 0, rows: [] });
  });

  it("JSON_KNOWN_DANGLING lists only swept columns", () => {
    expect(Object.keys(JSON_KNOWN_DANGLING).filter((k) => JSON_COLUMNS[k]?.kind !== "points")).toEqual([]);
  });
});

describe("PART TWO CONTROL: the sweep names an id planted inside JSON", () => {
  it("names a missing player, another tournament's player and a wrong-table stage, and not the correct ones", async () => {
    await collect();
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const org = await prisma.organization.create({ data: { name: `${TAG} jsonclub ${stamp}`, kind: "club" } });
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
            shareToken: `${TAG}-j${label}-${stamp}`,
          },
        });
      const [home, away] = [await event("jhome"), await event("jaway")];
      const player = (eventId: string, name: string) =>
        prisma.player.create({
          data: { eventId, name: `${TAG} ${name}`, email: `${TAG}-${name}-${stamp}@example.invalid`, handicap: 10, seed: 1, status: "confirmed" },
        });
      const [ada, cy] = [await player(home.id, "ada"), await player(home.id, "cy")];
      const bo = await player(away.id, "bo");
      const stage = (eventId: string, data: Record<string, string>) => prisma.stage.create({ data: { eventId, position: 0, type: "Round Robin", ...data } });
      const flight = await prisma.group.create({ data: { eventId: home.id, name: `${TAG} flight`, position: 0 } });
      const ours = [home.id, away.id];
      const rule = (k: string) => JSON_COLUMNS[k] as Extract<JsonRule, { kind: "points" }>;

      // Stage.cutTieDecisions: one good row, one holding a ghost, one holding another tournament's player.
      const good = await stage(home.id, { description: `${TAG} good`, cutTieDecisions: JSON.stringify([{ tied: [ada.id, cy.id], through: [ada.id] }]) });
      const ghost = await stage(home.id, { description: `${TAG} ghost`, cutTieDecisions: JSON.stringify([{ tied: [ada.id, `${TAG}-no-such-player`], through: [] }]) });
      const elsewhere = await stage(home.id, { description: `${TAG} elsewhere`, cutTieDecisions: JSON.stringify([{ tied: [ada.id], through: [bo.id] }]) });
      const cut = await danglingInJson(prisma, "Stage.cutTieDecisions", rule("Stage.cutTieDecisions"), ours);
      expect(cut.rows.map((r) => r.id).sort()).toEqual([ghost.id, elsewhere.id].sort());
      expect(cut.rows.find((r) => r.id === ghost.id)!.missing).toEqual([`${TAG}-no-such-player`]);
      expect(cut.rows.map((r) => r.id)).not.toContain(good.id);

      // Stage.teeSheet.
      await prisma.stage.update({ where: { id: ghost.id }, data: { teeSheet: JSON.stringify({ groups: [{ name: "G1", startHole: 1, time: "8:00 AM", playerIds: [ada.id, "zz-gone"] }] }) } });
      await prisma.stage.update({ where: { id: good.id }, data: { teeSheet: JSON.stringify({ groups: [{ name: "G1", startHole: 1, time: "8:00 AM", playerIds: [ada.id, cy.id] }] }) } });
      expect((await danglingInJson(prisma, "Stage.teeSheet", rule("Stage.teeSheet"), ours)).rows.map((r) => r.id)).toEqual([ghost.id]);

      // Stage.singleMatchRule: a PLAYER's id where a STAGE's belongs is the wrong table.
      await prisma.stage.update({ where: { id: good.id }, data: { singleMatchRule: JSON.stringify({ kind: "stage-winners", a: ghost.id, b: good.id }) } });
      await prisma.stage.update({ where: { id: elsewhere.id }, data: { singleMatchRule: JSON.stringify({ kind: "stage-winners", a: ghost.id, b: ada.id }) } });
      const rules = await danglingInJson(prisma, "Stage.singleMatchRule", rule("Stage.singleMatchRule"), ours);
      expect(rules.rows.map((r) => r.id)).toEqual([elsewhere.id]);
      expect(rules.rows[0].missing).toEqual([ada.id]);

      // Event.bracketDraw, both shapes.
      await prisma.event.update({ where: { id: home.id }, data: { bracketDraw: JSON.stringify({ v: 2, criterion: "handicap", flights: [{ name: "A", playerIds: [ada.id, "zz-gone"] }] }) } });
      await prisma.event.update({ where: { id: away.id }, data: { bracketDraw: JSON.stringify([bo.id, ada.id]) } });
      const draws = await danglingInJson(prisma, "Event.bracketDraw", rule("Event.bracketDraw"), ours);
      expect(draws.rows.map((r) => ({ id: r.id, missing: r.missing }))).toEqual(
        [{ id: home.id, missing: ["zz-gone"] }, { id: away.id, missing: [ada.id] }].sort((a, b) => a.id.localeCompare(b.id)),
      );

      // Match.attestedBy.
      const match = (playerAId: string, playerBId: string, attestedBy: string[]) =>
        prisma.match.create({ data: { eventId: home.id, stageId: good.id, groupId: flight.id, round: 1, playerAId, playerBId, attestedBy: JSON.stringify(attestedBy) } });
      const okMatch = await match(ada.id, cy.id, [ada.id, cy.id]);
      const badMatch = await match(ada.id, cy.id, [ada.id, "zz-gone"]);
      const att = await danglingInJson(prisma, "Match.attestedBy", rule("Match.attestedBy"), ours);
      expect(att.rows.map((r) => r.id)).toEqual([badMatch.id]);
      expect(att.rows.map((r) => r.id)).not.toContain(okMatch.id);

      // Put right, the same sweep is quiet.
      await prisma.match.update({ where: { id: badMatch.id }, data: { attestedBy: JSON.stringify([cy.id]) } });
      expect((await danglingInJson(prisma, "Match.attestedBy", rule("Match.attestedBy"), ours)).count).toBe(0);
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
