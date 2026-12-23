import { Prisma, type PrismaClient } from "@prisma/client";

/**
 * EVERY ROW A CLUB HAS (20 Dec 2026), for the audit tests that ask whether a refusal wrote anything at all: every table that carries one
 * of its tournaments or the club, found from the schema so a table added later is read too, with the club, its tees and the entrants of
 * each pot. Two readings are compared with `tablesWritten`, the audit log and each round's frozen strokes among them.
 *
 * `club` is the start of the name of a throwaway club, which a test makes for itself: the members' own games are kept under names that
 * begin with it, so they are read with it.
 */
type Reader = { findMany: (args: { where: object }) => Promise<object[]> };

/** Each row as its table's name and the whole of it. */
export async function everyRowOf(prisma: PrismaClient, club: string): Promise<Set<string>> {
  const orgs = (await prisma.organization.findMany({ where: { name: { startsWith: club } }, select: { id: true } })).map((o) => o.id);
  const events = (await prisma.event.findMany({ where: { organizationId: { in: orgs } }, select: { id: true } })).map((e) => e.id);
  const tables: Record<string, object> = {
    Organization: { id: { in: orgs } },
    Tee: { course: { organizationId: { in: orgs } } },
    TeamMember: { team: { eventId: { in: events } } },
    SkinsEntry: { pot: { eventId: { in: events } } },
    SideGameEntry: { sideGame: { eventId: { in: events } } },
  };
  for (const { name, fields } of Prisma.dmmf.datamodel.models) {
    const has = (column: string) => fields.some((field) => field.name === column);
    const theirs = [...(has("eventId") ? [{ eventId: { in: events } }] : []), ...(has("organizationId") ? [{ organizationId: { in: orgs } }] : [])];
    if (theirs.length > 0) tables[name] = { OR: theirs };
  }
  const found = new Set<string>();
  for (const [table, where] of Object.entries(tables)) {
    const reader = (prisma as unknown as Record<string, Reader>)[table.charAt(0).toLowerCase() + table.slice(1)];
    for (const row of await reader.findMany({ where })) found.add(`${table} ${JSON.stringify(row)}`);
  }
  return found;
}

/** The tables in which a row was added, changed or taken away. */
export function tablesWritten(was: Set<string>, now: Set<string>): string[] {
  const changed = [...[...was].filter((row) => !now.has(row)), ...[...now].filter((row) => !was.has(row))];
  return [...new Set(changed.map((row) => row.slice(0, row.indexOf(" "))))].sort();
}
