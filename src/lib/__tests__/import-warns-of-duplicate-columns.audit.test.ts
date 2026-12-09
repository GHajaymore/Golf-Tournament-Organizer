import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * TWO COLUMNS, ONE FIELD: THE IMPORTS PICK ONE IN SILENCE (QA gate 1677, 9 Dec 2026).
 *
 * `duplicateColumns` (src/lib/csv.ts) exists to warn "two phone columns, so the wrong number
 * lands on the tee sheet". Nothing on either import door calls it. Measured today, through the
 * real actions on a throwaway club: a file with "Phone" and "Mobile" both filled stores the FIRST
 * column's number (`cell` takes the first column carrying a value), and the result says nothing
 * about the second. The expectation below is worked from the helper's own stated purpose: the
 * organizer is told which field was claimed twice. The warning's field name is a proposal
 * (`duplicateColumns: string[]`, the helper's return); the guarantee is that SOME warning
 * naming "phone" reaches the result.
 *
 * `it.fails` pins the defect: it passes while the warning is missing and goes red the day the
 * warning arrives, at which point it becomes a plain `it`.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-DUPCOL";
const EMAIL = "zz-audit-dupcol@example.invalid";
const session = { email: EMAIL, name: `${TAG} organizer`, eventId: "", role: "admin", viewRole: "admin", userId: "", accountId: "" };

vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { createEvent, addStage, importCsvSignups } = await import("@/app/actions/tournament");
const { importCsvMembers } = await import("@/app/actions/roster");

const OFFICE = "07700 900111";
const MOBILE = "07700 900222";
const FILE = (who: string) =>
  "name,email,phone,mobile,handicap\n" + `${TAG} ${who},zz-dupcol-${who.toLowerCase()}@example.invalid,${OFFICE},${MOBILE},12\n`;

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: EMAIL } });
}

/** Anything in the result that names the doubled field, however the fix words or shapes it. */
const warnsOf = (result: object, field: string) => JSON.stringify(result).toLowerCase().includes(field);

beforeAll(async () => {
  await scrub();
  const user = await prisma.user.create({ data: { email: EMAIL, name: session.name } });
  await prisma.organization.create({
    data: {
      name: `${TAG} organizer`,
      kind: "personal",
      subscription: { create: { plan: "free", planTermsApply: false } },
      members: { create: { userId: user.id, role: "owner" } },
    },
  });
  await createEvent(`${TAG} Medal`, "custom", "single");
  const ev = await prisma.event.findFirstOrThrow({ where: { name: `${TAG} Medal` } });
  session.eventId = ev.id;
  await addStage("Stroke Play Round", { format: "Stroke Play" });
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the entry-list import and two phone columns", () => {
  it("today stores the first column's number and imports without comment (evidence)", async () => {
    const r = await importCsvSignups(FILE("Ann"));
    expect(r.error).toBeUndefined();
    expect(r.imported).toBe(1);
    const p = await prisma.player.findFirstOrThrow({ where: { eventId: session.eventId, name: `${TAG} Ann` } });
    expect(p.phone).toBe(OFFICE);
    expect(p.phone).not.toBe(MOBILE);
  });

  it.fails("tells the organizer the phone field was given twice", async () => {
    const r = await importCsvSignups(FILE("Ben"));
    expect(r.imported).toBe(1);
    expect(warnsOf(r, "phone"), "a warning naming the doubled phone field").toBe(true);
  });
});

describe("the roster import and two phone columns", () => {
  it("today stores the first column's number and imports without comment (evidence)", async () => {
    const r = await importCsvMembers(FILE("Cy"));
    expect(r.error).toBeUndefined();
    expect(r.imported).toBe(1);
    const org = await prisma.organization.findFirstOrThrow({ where: { name: `${TAG} organizer` } });
    const m = await prisma.member.findFirstOrThrow({ where: { organizationId: org.id, name: `${TAG} Cy` } });
    expect(m.phone).toBe(OFFICE);
  });

  it.fails("tells the organizer the phone field was given twice", async () => {
    const r = await importCsvMembers(FILE("Di"));
    expect(r.imported).toBe(1);
    expect(warnsOf(r, "phone"), "a warning naming the doubled phone field").toBe(true);
  });
});
