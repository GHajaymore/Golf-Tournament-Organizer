import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE FIELD'S PLACES AT PUT BACK AND DELETE SELECTED: WHAT IS RIGHT TODAY (22 Dec 2026), ON REAL ROWS.
 *
 * Beside `entries-doors-count-the-field-in-the-lock.audit.test.ts`, which is red until the cure. These are green on main and
 * must stay green through it, in a file of their own so that a planted fault can prove them before the cure: Put back takes a
 * free place and waits when there is none; taking people off the waiting list moves nobody into the field and tells nobody;
 * and the staging's own question about the entry lock answers "taken" while a press holds it, so the other file's rows cannot
 * go green, or red, because the instrument is blind.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/entries-doors-count-the-field-controls.audit.test.ts
 */

const told = vi.hoisted(() => ({ notices: [] as { names: string[]; change: string }[] }));
vi.mock("@/lib/services/field-notify", () => ({
  notifyFieldChange: async (_eventId: string, players: { email: string; name: string }[], change: string) => {
    told.notices.push({ names: players.map((p) => p.name), change });
  },
}));

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));

import { reinstateWithdrawn, removeSignups } from "@/app/actions/tournament";
import { cleanup, secretary, club, asTheSecretary, seatField, confirmedIn, statusOf, type Club } from "./entries-doors-fixtures";

const prisma = new PrismaClient();
let organizerId = "";

interface Field extends Club {
  ids: Record<string, string>;
}

async function field(label: string, limit: number, entries: Array<[key: string, status: string]>): Promise<Field> {
  const c = await club(prisma, organizerId, label, limit);
  const ids = await seatField(prisma, c, label, entries);
  await asTheSecretary(jar, organizerId, c.eventId);
  return { ...c, ids };
}

beforeAll(async () => {
  await cleanup(prisma);
  organizerId = await secretary(prisma);
});

afterAll(async () => {
  try {
    await cleanup(prisma);
  } finally {
    await prisma.$disconnect();
  }
});

describe("the staging's question about the entry lock", () => {
  it("answers 'taken' while a press holds the lock, from another connection, and 'free' once it is let go", async () => {
    const c = await club(prisma, organizerId, "lock control", 4);
    // Asked the way the staging asks: in a transaction of its own, never waiting, let go when it ends.
    const ask = (client: PrismaClient) =>
      client.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<{ free: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext(${c.eventId})) AS free`;
        return rows[0]?.free === true;
      });
    const other = new PrismaClient();
    try {
      const whileHeld = await prisma.$transaction(
        async (tx) => {
          // The entry lock exactly as `withEventIntakeLock` takes it.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${c.eventId}))`;
          return ask(other);
        },
        { timeout: 15_000 },
      );
      expect(whileHeld, "a lock held by a press was reported free").toBe(false);
      expect(await ask(other), "the lock was still taken after the press had let it go").toBe(true);
    } finally {
      await other.$disconnect();
    }
  });
});

describe("Put back, with nobody else at the desk", () => {
  it("takes a free place, and waits when the field is full", async () => {
    const room = await field("put back room", 4, [["Ann", "confirmed"], ["Dot", "withdrawn"]]);
    const back = await reinstateWithdrawn(room.ids.Dot);
    expect(back.ok, back.ok ? "" : back.error).toBe(true);
    expect(await statusOf(prisma, room.ids.Dot), "put back into a field with room, and not given the place").toBe("confirmed");

    const full = await field("put back full", 2, [["Ann", "confirmed"], ["Bea", "confirmed"], ["Dot", "withdrawn"]]);
    const waits = await reinstateWithdrawn(full.ids.Dot);
    expect(waits.ok, waits.ok ? "" : waits.error).toBe(true);
    expect(await statusOf(prisma, full.ids.Dot), "put back into a full field, and given a place that was not there").toBe("waitlisted");
    expect(await confirmedIn(prisma, full)).toBe(2);
  });
});

describe("Delete selected on the waiting list of a full field", () => {
  it("moves nobody into the field and tells nobody", async () => {
    const f = await field("delete waiting", 2, [["Amy", "confirmed"], ["Ben", "confirmed"], ["W1", "waitlisted"], ["W2", "waitlisted"], ["W3", "waitlisted"]]);
    told.notices = [];
    const res = await removeSignups([f.ids.W1, f.ids.W2]);
    expect(res.error).toBeUndefined();
    expect(res.deleted + res.withdrawn).toBe(2);
    expect(told.notices.filter((n) => n.change === "promoted"), "taking people off the waiting list told somebody they were in").toEqual([]);
    expect(await confirmedIn(prisma, f), "taking people off the waiting list moved somebody into a full field").toBe(2);
    expect(await statusOf(prisma, f.ids.W3)).toBe("waitlisted");
  });
});
