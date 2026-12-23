import "dotenv/config";
import { afterAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

/**
 * THE DATABASE HOLDS THE TIE RULE (n14, migration A074, 23 Dec 2026; main's condition on accepting triggers).
 *
 * A074 gave the schema its first two triggers: `event_keeps_the_draw_it_had` keeps a replaced draw in
 * `Event.bracketDrawWas`, and `bracket_winner_names_its_tie` refuses (SQLSTATE TQ014) a knockout result written with no
 * tie on a tournament whose draw has changed, so a build that does not know the columns cannot record "Ann beat Cal"
 * either. Prisma does not model triggers: `prisma migrate diff` never shows one, and a drift fixed by hand from its output
 * could drop one with nothing red. So this asks the database itself, and reads the migration's own file to prove each
 * statement in it is safe to replay (an empty database, a populated one, twice). What the triggers DO is asked on real
 * rows in `a-first-result-and-a-new-draw-meet.audit.test.ts` (row 22).
 *
 * A075 (n13) added the match half the same day: `match_remembers_its_sides` keeps the pair a match had, and refuses (SQLSTATE
 * TQ013) a result that does not move `writeNo` on a match drawn again; `match_card_says_its_pair` does so for a stroke card.
 * What those two DO is asked on real rows in `a-final-drawn-again-takes-no-old-score.audit.test.ts`.
 *
 * Reads only: no fixture, nothing written.
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/the-database-holds-the-tie-rule.audit.test.ts
 */
const prisma = new PrismaClient();
afterAll(() => prisma.$disconnect());

const A074 = "A074_a_result_names_its_tie";
const A075 = "A075_a_redrawn_match_remembers_its_sides";
const TRIGGERS = [
  { name: "event_keeps_the_draw_it_had", table: "Event", fn: "tq_event_keeps_the_draw_it_had", by: A074 },
  { name: "bracket_winner_names_its_tie", table: "BracketWinner", fn: "tq_bracket_winner_names_its_tie", by: A074 },
  { name: "match_remembers_its_sides", table: "Match", fn: "tq_match_remembers_its_sides", by: A075 },
  { name: "match_card_says_its_pair", table: "MatchScorecard", fn: "tq_match_card_says_its_pair", by: A075 },
] as const;

/** The statements of the file, comments taken out (a `$$ … $$` body is one statement with its `;` inside). */
const statements = (migration: string): string[] => {
  const sql = readFileSync(join(process.cwd(), "prisma", "migrations", migration, "migration.sql"), "utf8");
  const bare = sql.replace(/--[^\n]*/g, "");
  const out: string[] = [];
  let at = 0;
  let inBody = false;
  for (let i = 0; i < bare.length; i += 1) {
    if (bare.startsWith("$$", i)) {
      inBody = !inBody;
      i += 1;
    } else if (bare[i] === ";" && !inBody) {
      out.push(bare.slice(at, i).trim());
      at = i + 1;
    }
  }
  return out.filter(Boolean);
};

describe("the database holds the tie rule (A074) and the match's (A075)", () => {
  it.each(TRIGGERS)("$name is on $table, enabled, and runs $fn", async ({ name, table, fn, by }) => {
    const rows = await prisma.$queryRaw<{ tbl: string; enabled: string; fn: string }[]>`
      SELECT c.relname AS tbl, t.tgenabled::text AS enabled, p.proname AS fn
      FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_proc p ON p.oid = t.tgfoid
      WHERE t.tgname = ${name} AND NOT t.tgisinternal`;
    expect(rows, `trigger ${name} does not exist: ${by} is not applied, or a hand-fixed drift dropped it`).toHaveLength(1);
    expect(rows[0].tbl).toBe(table);
    // "O" is enabled (origin); "D" would be a trigger left in place and switched off.
    expect(rows[0].enabled, `trigger ${name} is switched off`).toBe("O");
    expect(rows[0].fn).toBe(fn);
  });

  it("the columns the triggers read are there", async () => {
    const rows = await prisma.$queryRaw<{ table_name: string; column_name: string }[]>`
      SELECT table_name, column_name FROM information_schema.columns
      WHERE (table_name, column_name) IN (('Event', 'bracketDrawWas'), ('BracketWinner', 'players'), ('BracketReport', 'players'),
        ('Match', 'drawnFrom'), ('Match', 'writeNo'), ('MatchScorecard', 'writeNo'))`;
    expect(rows.map((r) => `${r.table_name}.${r.column_name}`).sort()).toEqual([
      "BracketReport.players", "BracketWinner.players", "Event.bracketDrawWas", "Match.drawnFrom", "Match.writeNo", "MatchScorecard.writeNo",
    ]);
  });

  it.each([[A074, 7], [A075, 10]] as const)("each statement of %s is safe to replay: on an empty database, a populated one, and twice", (migration, holds) => {
    const all = statements(migration);
    expect(all.length, "CONTROL: the file was read and split").toBeGreaterThanOrEqual(holds);
    for (const s of all) {
      if (/^ALTER TABLE/i.test(s)) expect(s, "a column is added only if it is not there").toMatch(/ADD COLUMN IF NOT EXISTS "\w+" (TEXT NOT NULL DEFAULT ''|INTEGER NOT NULL DEFAULT 0)/);
      // The one that writes rows: only those it has not marked, so a second run finds none.
      else if (/^UPDATE/i.test(s)) expect(s, "rows are marked once").toMatch(/^UPDATE "Match" m SET "drawnFrom" = '[^']+'\s+WHERE m\."drawnFrom" = ''\s+AND/);
      else if (/^CREATE (OR REPLACE )?FUNCTION/i.test(s)) expect(s, "a function is replaced, never created twice").toMatch(/^CREATE OR REPLACE FUNCTION/);
      else if (/^CREATE TRIGGER/i.test(s)) {
        const name = /^CREATE TRIGGER "(\w+)"/.exec(s)?.[1] ?? "";
        expect(all.slice(0, all.indexOf(s)).some((d) => d.startsWith(`DROP TRIGGER IF EXISTS "${name}"`)), `${name} is not dropped first`).toBe(true);
      } else expect(s, "a statement this test does not know").toMatch(/^DROP TRIGGER IF EXISTS "\w+" ON "\w+"$/);
    }
    // Both triggers are made by the file, and each is named in the list above.
    expect(all.filter((s) => /^CREATE TRIGGER/.test(s)).map((s) => /^CREATE TRIGGER "(\w+)"/.exec(s)?.[1])).toEqual(TRIGGERS.filter((t) => t.by === migration).map((t) => t.name));
  });

  it("CONTROL: the replay check refuses a statement that would fail the second time", () => {
    expect(/ADD COLUMN IF NOT EXISTS "\w+" TEXT NOT NULL DEFAULT ''/.test(`ALTER TABLE "Event" ADD COLUMN "bracketDrawWas" TEXT NOT NULL DEFAULT ''`)).toBe(false);
    expect(/^CREATE OR REPLACE FUNCTION/.test(`CREATE FUNCTION "x"() RETURNS trigger`)).toBe(false);
  });
});
