import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE FIELD IS COUNTED UNDER THE ENTRY LOCK, AT EVERY DOOR THAT FILLS A PLACE (22 Dec 2026), ON REAL ROWS. Written before the
 * cure: every row here is expected RED on main, each printing the fault in its own words. What is right today is held in
 * `entries-doors-count-the-field-controls.audit.test.ts`.
 *
 * Add player and the entry link count the field, decide confirmed or waiting, and write, all under the tournament's entry
 * lock, so two desks at the last place cannot both be told "in". Put back (`reinstateWithdrawn`) and the entry list
 * (`importCsvSignups`) count the field with no lock at all: an Add at the other desk between their count and their write puts
 * the field over its limit, and nobody is told it is.
 *
 * THE OTHER DESK LANDS BETWEEN THE READ AND THE WRITE. A hook on the app's own count of the confirmed field runs, once, the
 * other desk's Add player the moment that count has answered (`landsFreely`, from `lands-in-between.ts`, copied unchanged from
 * the branch `claude/the-club-puts-an-entry-back`). Landing it before the press began would prove nothing: that count would
 * simply see it. If the press holds the entry lock when its count answers, the other desk cannot have its turn yet: the
 * staging sees the lock is taken (it asks without waiting, so it never waits for the press it is staged in), and the other
 * desk presses Add after the press has answered, as it would have. Either way the field must end at its limit.
 *
 * And "Delete selected" on a full field: each removal moved the next person waiting into the field and emailed them
 * "you're in" while the rest of the selection was still entered, so people about to be removed were told they had a place.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/entries-doors-count-the-field-in-the-lock.audit.test.ts
 */

/** Run once, the moment the app's count of this tournament's confirmed field has answered. */
const gap = vi.hoisted(() => ({ eventId: "", run: null as null | (() => Promise<unknown>), ran: 0 }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const { landsFreely } = await import("./lands-in-between");
  return {
    prisma: new Client().$extends({
      query: {
        player: {
          async count({ args, query }) {
            const counted = await query(args);
            const where = (args.where ?? {}) as { eventId?: unknown; status?: unknown };
            const run = gap.run;
            if (run && where.eventId === gap.eventId && where.status === "confirmed") {
              gap.run = null;
              gap.ran += 1;
              await landsFreely(run);
            }
            return counted;
          },
        },
      },
    }),
  };
});

/** Who was told "you're in", and how many of the people the organizer selected were still entered at that moment. */
const told = vi.hoisted(() => ({ selected: [] as string[], notices: [] as { names: string[]; change: string; selectedStillIn: number }[] }));
vi.mock("@/lib/services/field-notify", () => ({
  notifyFieldChange: async (_eventId: string, players: { email: string; name: string }[], change: string) => {
    const { prisma: db } = await import("@/lib/db");
    const selectedStillIn = told.selected.length
      ? await db.player.count({ where: { id: { in: told.selected }, status: { notIn: ["withdrawn", "disqualified"] } } })
      : 0;
    told.notices.push({ names: players.map((p) => p.name), change, selectedStillIn });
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

import { prisma } from "@/lib/db";
import { addSignup, reinstateWithdrawn, importCsvSignups, removeSignups } from "@/app/actions/tournament";
import { MARK, at, cleanup, secretary, club, asTheSecretary, seatField, confirmedIn, statusOf, csv, type Club } from "./entries-doors-fixtures";

/** The plain client, for set-up and clean-up: never hooked. */
const plain = new PrismaClient();
const LATE = `${MARK} Kit Late`;
let organizerId = "";

interface Field extends Club {
  ids: Record<string, string>;
}

/** A club of its own, a draft stroke tournament with a field limit, its entries as given, and the secretary at the desk. */
async function field(label: string, limit: number, entries: Array<[key: string, status: string]>): Promise<Field> {
  const c = await club(plain, organizerId, label, limit);
  const ids = await seatField(plain, c, label, entries);
  await asTheSecretary(jar, organizerId, c.eventId);
  return { ...c, ids };
}

const lateEntry = (f: Field) => plain.player.findFirst({ where: { eventId: f.eventId, name: LATE }, select: { status: true } });

type Landing = "in between" | "held off" | "not staged";

/**
 * The other desk's Add player, staged at the press's count. Taken in between when nothing holds the entry lock at that moment;
 * otherwise held off, and pressed after the press has answered (`theOtherDeskTakesItsTurn`).
 */
function stageTheOtherDesk(f: Field, label: string): { landed: () => Landing } {
  let landed: Landing = "not staged";
  gap.eventId = f.eventId;
  gap.ran = 0;
  gap.run = async () => {
    // Asked without waiting: a press that holds the lock is the very press this is staged in.
    const free = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ free: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext(${f.eventId})) AS free`;
      return rows[0]?.free === true;
    });
    if (!free) {
      landed = "held off";
      return;
    }
    const r = await addSignup({ name: LATE, email: at(`${label}-late`), handicap: 9 });
    if (!r.ok) throw new Error(`STAGING: the other desk's Add player was refused: ${r.error}`);
    landed = "in between";
  };
  return { landed: () => landed };
}

async function theOtherDeskTakesItsTurn(staged: { landed: () => Landing }, label: string) {
  gap.run = null;
  if (staged.landed() !== "held off") return;
  const r = await addSignup({ name: LATE, email: at(`${label}-late`), handicap: 9 });
  expect(r.ok, `the other desk's Add player, after the press: ${r.error}`).toBe(true);
}

beforeAll(async () => {
  await cleanup(plain);
  organizerId = await secretary(plain);
});

afterAll(async () => {
  gap.run = null;
  try {
    await cleanup(plain);
  } finally {
    await plain.$disconnect();
  }
});

/* ------------------------------------------------------------------ Put back */

describe("Put back, with an Add at the other desk at the same moment", () => {
  it("the field ends at its limit: the one who was put back first has the place, the other desk's entrant waits", async () => {
    const f = await field("put back", 4, [["Ann", "confirmed"], ["Bea", "confirmed"], ["Cal", "confirmed"], ["Dot", "withdrawn"]]);
    const staged = stageTheOtherDesk(f, "put-back");
    const r = await reinstateWithdrawn(f.ids.Dot);
    await theOtherDeskTakesItsTurn(staged, "put-back");
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    expect(gap.ran, "Put back's count of the field was never seen: re-point the staging at the count it now makes").toBe(1);

    const [confirmed, dot, late] = await Promise.all([confirmedIn(plain, f), statusOf(plain, f.ids.Dot), lateEntry(f)]);
    expect(
      confirmed,
      `${confirmed} confirmed in a field of 4: Put back counted the field outside the entry lock, the other desk's Add landed ${staged.landed()}, and both were told they were in`,
    ).toBe(4);
    expect(dot, "the one put back did not get the place that was free when Put back was pressed").toBe("confirmed");
    expect(late?.status, "the other desk's entrant was not put on the waiting list").toBe("waitlisted");
  });
});

/* ------------------------------------------------------------------ the entry list */

describe("the entry list, with an Add at the other desk at the same moment", () => {
  it("the field ends at its limit: the list's people fill what was free when it was sent, the other desk's entrant waits", async () => {
    const f = await field("list", 4, [["Ann", "confirmed"], ["Bea", "confirmed"]]);
    const staged = stageTheOtherDesk(f, "list");
    const res = await importCsvSignups(csv("name,email,handicap", `${MARK} Eve List,${at("list-eve")},11.0`, `${MARK} Fay List,${at("list-fay")},12.0`));
    await theOtherDeskTakesItsTurn(staged, "list");
    expect(res.error).toBeUndefined();
    expect(res.imported).toBe(2);
    expect(gap.ran, "the entry list's count of the field was never seen: re-point the staging at the count it now makes").toBe(1);

    const [confirmed, late] = await Promise.all([confirmedIn(plain, f), lateEntry(f)]);
    expect(
      confirmed,
      `${confirmed} confirmed in a field of 4: the entry list counted the field outside the entry lock, the other desk's Add landed ${staged.landed()}, and everybody was told they were in`,
    ).toBe(4);
    expect(late?.status, "the other desk's entrant was not put on the waiting list").toBe("waitlisted");
  });
});

/* ------------------------------------------------------------------ Delete selected on a full field */

/**
 * The waiting list moves ONCE, after every selected removal, and each person moved in is told exactly once, after the
 * removals (Golf, 22 Dec 2026): three removed at once do what three removals one by one would have done, and no more.
 */
const promotedNames = () => told.notices.filter((n) => n.change === "promoted").flatMap((n) => n.names);

describe("Delete selected, on a full field with people waiting", () => {
  it("the confirmed table's Delete selected of 3: the 3 waiting move in once, after the removals, each told exactly once", async () => {
    const f = await field("delete confirmed", 3, [
      ["R1", "confirmed"],
      ["R2", "confirmed"],
      ["R3", "confirmed"],
      ["R4", "waitlisted"],
      ["R5", "waitlisted"],
      ["R6", "waitlisted"],
    ]);
    told.selected = [f.ids.R1, f.ids.R2, f.ids.R3];
    told.notices = [];
    const res = await removeSignups(told.selected);
    told.selected = [];
    expect(res.error).toBeUndefined();
    expect(res.deleted + res.withdrawn).toBe(3);
    const wrong: string[] = [];
    for (const n of told.notices.filter((x) => x.change === "promoted" && x.selectedStillIn > 0)) {
      wrong.push(`${n.names.join(", ")} told "you're in" while ${n.selectedStillIn} of the 3 selected were still entered`);
    }
    for (const who of ["R4", "R5", "R6"]) {
      const status = await statusOf(plain, f.ids[who]);
      if (status !== "confirmed") wrong.push(`${who} is ${status} after 3 places were freed, not confirmed`);
      const times = promotedNames().filter((n) => n === `${MARK} ${who}`).length;
      if (times !== 1) wrong.push(`${who} was told "you're in" ${times} times, not exactly once`);
    }
    const confirmed = await confirmedIn(plain, f);
    if (confirmed !== 3) wrong.push(`${confirmed} confirmed in a field of 3`);
    expect(wrong, "Delete selected moved people into the field one removal at a time, before it had removed the rest").toEqual([]);
  });

  it("a mixed selection (Ben, W1, W2): W3 moves in and is told exactly once; nobody selected is moved, told or recorded", async () => {
    const f = await field("delete mixed", 2, [
      ["Amy", "confirmed"],
      ["Ben", "confirmed"],
      ["W1", "waitlisted"],
      ["W2", "waitlisted"],
      ["W3", "waitlisted"],
    ]);
    told.selected = [f.ids.Ben, f.ids.W1, f.ids.W2];
    told.notices = [];
    const res = await removeSignups(told.selected);
    told.selected = [];
    expect(res.error).toBeUndefined();
    const selectedNames = [`${MARK} Ben`, `${MARK} W1`, `${MARK} W2`];
    const recorded = await plain.auditLog.findMany({ where: { eventId: f.eventId, action: "promoted" }, select: { detail: true } });
    const wrong: string[] = [];
    for (const n of promotedNames().filter((x) => selectedNames.includes(x))) wrong.push(`${n}, being removed by this very press, was emailed that they are in the field`);
    for (const d of recorded.map((r) => r.detail).filter((x) => selectedNames.some((n) => x.includes(n)))) {
      wrong.push(`recorded for somebody this press removed: "${d}"`);
    }
    const w3Told = promotedNames().filter((n) => n === `${MARK} W3`).length;
    if (w3Told !== 1) wrong.push(`W3, moved into Ben's place, was told ${w3Told} times, not exactly once`);
    const w3 = await statusOf(plain, f.ids.W3);
    if (w3 !== "confirmed") wrong.push(`W3 is ${w3}: Ben's freed place was not filled`);
    const confirmed = await confirmedIn(plain, f);
    if (confirmed !== 2) wrong.push(`${confirmed} confirmed in a field of 2`);
    expect(wrong, "the waiting list did not move once, after the removals, for the places actually freed").toEqual([]);
  });
});
