import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE SENTENCE IS DERIVED, NEVER THE CALLER'S (WA-8, 6 Dec 2026).
 *
 * `saveEvent` and `setTournamentDates` are public endpoints. They stored the sentence the screen sent
 * ("Dec 5, 0002 – ..."), so a wrong label, or a year nobody plays in, outlived the days beside it. Now the
 * server derives the sentence from the days in the club's order and refuses a year outside 1900-2100.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */
const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-EVENTDAYS";
const EMAIL = `${TAG}.owner@example.invalid`.toLowerCase();
const session = { email: EMAIL, name: `${TAG} owner`, eventId: "", role: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { saveEvent, setTournamentDates } = await import("@/app/actions/tournament");

let eventId = "";
async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
beforeAll(async () => {
  await scrub();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", locale: "en-US" } });
  eventId = (
    await prisma.event.create({
      data: { organizationId: org.id, name: `${TAG} medal`, dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${process.pid}` },
    })
  ).id;
  session.eventId = eventId;
  await prisma.account.create({ data: { eventId, email: EMAIL, name: `${TAG} owner`, role: "admin" } });
});
afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

const details = (extra: Record<string, string>) => ({
  name: `${TAG} medal`, dates: "A WRONG LABEL", format: "stroke", course: "", courseId: "", city: "",
  address: "", regDeadline: "", capacity: 0, playerCountMode: "registration", courseMode: "fixed", ...extra,
});
const stored = async () => prisma.event.findUnique({ where: { id: eventId }, select: { startOn: true, endOn: true, dates: true } });

describe("the days' sentence", () => {
  it("saveEvent stores the derived sentence, not the one sent", async () => {
    const r = await saveEvent(details({ startOn: "2026-12-05", endOn: "2026-12-07" }));
    expect(r.ok).toBe(true);
    const row = await stored();
    expect(row).toMatchObject({ startOn: "2026-12-05", endOn: "2026-12-07" });
    expect(row?.dates).not.toContain("WRONG");
    expect(row?.dates).toContain("2026");
  });

  it("setTournamentDates derives it too", async () => {
    const r = await setTournamentDates("2027-03-04", "2027-03-04", false);
    expect(r).toEqual({ ok: true });
    expect((await stored())?.dates).toContain("2027");
  });

  it("a year nobody plays in is refused and nothing is stored", async () => {
    const before = await stored();
    const a = await saveEvent(details({ startOn: "0002-12-05", endOn: "0002-12-05" }));
    expect(a.ok).toBe(false);
    const b = await setTournamentDates("2027-03-04", "0202-03-04", false);
    expect(b).toMatchObject({ ok: false });
    expect(await stored()).toEqual(before);
  });
});
