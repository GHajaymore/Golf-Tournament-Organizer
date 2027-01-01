import "dotenv/config";
import { createHash } from "node:crypto";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * AN ANNOUNCEMENT IS CHECKED AT THE BOUNDARY, AGAINST REAL ROWS (B153).
 *
 * `addAnnouncement` is a public endpoint: types are erased, so an oversized or wrong-typed payload must be refused in
 * words with NO row written, and a staff member posting past the hour's budget is refused with no row written. The
 * pin and delete writers take the same id check. The counter rows belong to this fixture's user and event (the key is
 * the staff user + the event, hashed), so a parallel run shares none of them.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/an-announcement-is-checked-at-the-boundary.audit.test.ts
 */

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
  headers: async () => ({ get: () => null }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

import { createSession } from "@/lib/auth";
import { addAnnouncement, removeAnnouncement, toggleAnnouncementPin } from "@/app/actions/tournament";
import { ANNOUNCEMENT_BODY_MAX, ANNOUNCEMENT_TITLE_MAX } from "@/lib/domain/announcement-post";
import { RATE_LIMITS } from "@/lib/domain/rate-limit";

const prisma = new PrismaClient();
const MARK = "zz-announce-boundary";
const STAFF_EMAIL = `${MARK}-staff@example.invalid`;
const NOT_UNDERSTOOD = "That request was not understood. Reload the page and try again.";

let eventId = "";
let staffUserId = "";

/** This fixture's counter rows only: the app hashes `<user>:<event>` and keys `<kind>:<hash>:<bucket>`. */
const counterPrefix = () =>
  `announcement-post:${createHash("sha256").update(`${staffUserId}:${eventId}`.toLowerCase()).digest("hex")}:`;
const clearCounter = () => prisma.rateLimitHit.deleteMany({ where: { key: { startsWith: counterPrefix() } } });
const rows = () => prisma.announcement.count({ where: { eventId } });

async function cleanUp() {
  if (eventId && staffUserId) await clearCounter();
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
}

describe("an announcement is checked at the boundary", () => {
  beforeAll(async () => {
    await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
    const org = await prisma.organization.create({ data: { name: `${MARK} Larkfield Golf Society`, kind: "club", timeZone: "UTC" }, select: { id: true } });
    const ev = await prisma.event.create({
      data: {
        name: `${MARK} Spring Outing`,
        organizationId: org.id,
        status: "live",
        shape: "single",
        format: "stroke",
        dates: "",
        course: "",
        city: "",
        address: "",
        regDeadline: "",
        shareToken: `${MARK}-${Date.now()}`,
      },
      select: { id: true },
    });
    eventId = ev.id;
    const staff = await prisma.user.create({ data: { email: STAFF_EMAIL, name: "Corin Abernethy", password: "x:unusable", emailVerifiedAt: new Date() } });
    staffUserId = staff.id;
    await prisma.account.create({ data: { eventId, name: "Corin Abernethy", email: STAFF_EMAIL, role: "admin" } });
  });

  afterAll(async () => {
    try {
      await cleanUp();
    } finally {
      await prisma.$disconnect();
    }
  });

  beforeEach(async () => {
    jar.clear();
    expect(await createSession(staffUserId)).toBe(true);
    await prisma.announcement.deleteMany({ where: { eventId } });
    await clearCounter();
  });

  it("a good post is written, trimmed", async () => {
    expect(await addAnnouncement("  Frost delay  ", "  First tee 9:30  ", true)).toEqual({ ok: true });
    const [a] = await prisma.announcement.findMany({ where: { eventId } });
    expect(a).toMatchObject({ title: "Frost delay", body: "First tee 9:30", pinned: true });
  });

  it("an oversized title or message is refused in words and nothing is written", async () => {
    const longTitle = await addAnnouncement("t".repeat(ANNOUNCEMENT_TITLE_MAX + 1), "", false);
    expect(longTitle).toEqual({
      ok: false,
      error: `The title is at most ${ANNOUNCEMENT_TITLE_MAX} characters; this one is ${ANNOUNCEMENT_TITLE_MAX + 1}. Move the detail into the message.`,
      field: "title",
    });
    const longBody = await addAnnouncement("Frost delay", "b".repeat(ANNOUNCEMENT_BODY_MAX + 1), false);
    expect(longBody).toEqual({
      ok: false,
      error: `The message is at most ${ANNOUNCEMENT_BODY_MAX} characters; this one is ${ANNOUNCEMENT_BODY_MAX + 1}. Shorten it, or post it as two notices.`,
      field: "body",
    });
    expect(await rows()).toBe(0);
    // The edge is allowed: exactly the maximum goes through.
    expect(await addAnnouncement("t".repeat(ANNOUNCEMENT_TITLE_MAX), "b".repeat(ANNOUNCEMENT_BODY_MAX))).toEqual({ ok: true });
    expect(await rows()).toBe(1);
  });

  it("a wrong-typed payload is refused, never thrown, and nothing is written", async () => {
    const bad: unknown[][] = [
      [undefined, "x", false],
      [null, "x", false],
      [42, "x", false],
      [{ toString: () => "Frost" }, "x", false],
      ["Frost", undefined, false],
      ["Frost", ["a"], false],
      ["Frost", "x", "yes"],
      ["Frost", "x", 1],
    ];
    for (const args of bad) {
      const res = await (addAnnouncement as (...a: unknown[]) => ReturnType<typeof addAnnouncement>)(...args);
      expect(res, JSON.stringify(args)).toEqual({ ok: false, error: NOT_UNDERSTOOD });
    }
    expect(await rows()).toBe(0);
  });

  it("an untitled post is refused in the composer's own words", async () => {
    expect(await addAnnouncement("   ", "A message")).toEqual({
      ok: false,
      error: "Give this a title. It is the line players see on their Today screen.",
      field: "title",
    });
    expect(await rows()).toBe(0);
  });

  it("the post after the hour's budget is refused with a time to wait, and writes no row", async () => {
    const limit = RATE_LIMITS["announcement-post"].limit;
    // THE CLOCK IS PINNED: the budget is a fixed hourly bucket, so a run crossing the top of an hour would put the
    // last post in a new bucket and go red on the clock, not the app. Every call sees this one instant.
    const instant = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(instant);
    try {
      for (let i = 0; i < limit; i++) {
        expect(await addAnnouncement(`${MARK} notice ${i}`, ""), `post ${i + 1}`).toEqual({ ok: true });
      }
      expect(await rows()).toBe(limit);
      const refused = await addAnnouncement(`${MARK} one too many`, "");
      expect(refused.ok).toBe(false);
      if (!refused.ok) {
        expect(refused.error).toMatch(/^You have posted several announcements this hour\. Wait \d+ (seconds?|minutes?) before posting another\.$/);
        expect(refused.error).not.toMatch(/closed/i);
      }
      expect(await rows()).toBe(limit);
    } finally {
      clock.mockRestore();
    }
  });

  it("pin and delete take the same id check: a wrong type is refused and touches nothing", async () => {
    await addAnnouncement("Frost delay", "", false);
    const [a] = await prisma.announcement.findMany({ where: { eventId } });
    const pin = toggleAnnouncementPin as (...x: unknown[]) => ReturnType<typeof toggleAnnouncementPin>;
    const del = removeAnnouncement as (...x: unknown[]) => ReturnType<typeof removeAnnouncement>;
    expect(await pin({ id: a.id }, true)).toEqual({ ok: false, error: NOT_UNDERSTOOD });
    expect(await pin("", true)).toEqual({ ok: false, error: NOT_UNDERSTOOD });
    expect(await pin(a.id, "true")).toEqual({ ok: false, error: NOT_UNDERSTOOD });
    expect(await del(undefined)).toEqual({ ok: false, error: NOT_UNDERSTOOD });
    expect(await del("x".repeat(65))).toEqual({ ok: false, error: NOT_UNDERSTOOD });
    expect(await prisma.announcement.findUnique({ where: { id: a.id } })).toMatchObject({ pinned: false });
    expect(await pin(a.id, true)).toEqual({ ok: true });
    expect(await prisma.announcement.findUnique({ where: { id: a.id } })).toMatchObject({ pinned: true });
    expect(await del(a.id)).toEqual({ ok: true });
    expect(await rows()).toBe(0);
  });
});
