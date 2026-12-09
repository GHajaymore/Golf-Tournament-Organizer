import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * TWO COLUMNS, ONE FIELD: THE IMPORTS NEVER PICK ONE IN SILENCE (QA gate 1677, 9 Dec 2026).
 *
 * `duplicateColumns` (src/lib/csv.ts) exists to warn "two phone columns, so the wrong number
 * lands on the tee sheet". Until this fix nothing on either import door called it: measured
 * through the real actions on a throwaway club, a file with "Phone" and "Mobile" both filled
 * stored the FIRST column's number (`cell` takes the first column carrying a value), and the
 * result said nothing about the second.
 *
 * Now both doors ask `doubledColumnRefusal` before anything is stored, and refuse with words
 * that name both columns and say how to fix the file: a warning after the import would have
 * stored a guessed number already. The guarantee: a refusal naming "phone" and "mobile",
 * nothing stored. And the legitimate shape still imports: "Phone" and "Mobile" where one is
 * blank on the row (D14 in importer-parity.test.ts) is not a guess.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-DUPCOL";
const EMAIL = "zz-audit-dupcol@example.invalid";
const session = { email: EMAIL, name: `${TAG} organizer`, eventId: "", role: "admin", viewRole: "admin", userId: "", accountId: "" };

vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { createEvent, addStage, importCsvSignups, previewCsvSignups } = await import("@/app/actions/tournament");
const { importCsvMembers } = await import("@/app/actions/roster");

const OFFICE = "07700 900111";
const MOBILE = "07700 900222";
const FILE = (who: string, office = OFFICE, mobile = MOBILE) =>
  "name,email,phone,mobile,handicap\n" + `${TAG} ${who},zz-dupcol-${who.toLowerCase()}@example.invalid,${office},${mobile},12\n`;

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: EMAIL } });
}

/** The refusal names both columns the organizer will find in the file, and says to fix it. */
function refusesNamingBoth(error: string | undefined) {
  const words = (error ?? "").toLowerCase();
  expect(words, "a refusal naming the phone column").toContain('"phone"');
  expect(words, "a refusal naming the mobile column").toContain('"mobile"');
  expect(words, "names the row, as a spreadsheet numbers it").toContain(`row 2 (${TAG.toLowerCase()} `);
  expect(words, "says how to fix the file").toContain("upload the file again");
}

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
  it("refuses a file whose phone and mobile columns disagree, naming both, and stores nothing", async () => {
    const r = await importCsvSignups(FILE("Ben"));
    expect(r.imported).toBe(0);
    refusesNamingBoth(r.error);
    expect(await prisma.player.count({ where: { eventId: session.eventId, name: `${TAG} Ben` } })).toBe(0);
  });

  it("says so at Check the list, before the import is pressed", async () => {
    const r = await previewCsvSignups(FILE("Bea"));
    expect(r.ok).toBe(false);
    refusesNamingBoth(r.ok ? undefined : r.error);
  });

  it("still imports a file where one of the two is blank, with the number it holds", async () => {
    const r = await importCsvSignups(FILE("Ann", "", MOBILE));
    expect(r.error).toBeUndefined();
    expect(r.imported).toBe(1);
    const p = await prisma.player.findFirstOrThrow({ where: { eventId: session.eventId, name: `${TAG} Ann` } });
    expect(p.phone).toBe(MOBILE);
  });
});

describe("the roster import and two phone columns", () => {
  it("refuses a file whose phone and mobile columns disagree, naming both, and stores nothing", async () => {
    const r = await importCsvMembers(FILE("Di"));
    expect(r.imported).toBe(0);
    refusesNamingBoth(r.error);
    const org = await prisma.organization.findFirstOrThrow({ where: { name: `${TAG} organizer` } });
    expect(await prisma.member.count({ where: { organizationId: org.id, name: `${TAG} Di` } })).toBe(0);
  });

  it("still imports a file where one of the two is blank, with the number it holds", async () => {
    const r = await importCsvMembers(FILE("Cy", OFFICE, ""));
    expect(r.error).toBeUndefined();
    expect(r.imported).toBe(1);
    const org = await prisma.organization.findFirstOrThrow({ where: { name: `${TAG} organizer` } });
    const m = await prisma.member.findFirstOrThrow({ where: { organizationId: org.id, name: `${TAG} Cy` } });
    expect(m.phone).toBe(OFFICE);
  });
});
