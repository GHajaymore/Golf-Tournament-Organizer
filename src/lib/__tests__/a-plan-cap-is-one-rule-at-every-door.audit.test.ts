import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE PLAN'S FIELD CAP IS ONE RULE AT EVERY DOOR THAT ADDS A PLAYER (B178, Ajay, 2 Dec 2026).
 *
 * A club on Par ("up to 10 players") could ADD an eleventh by hand, by file or from the roster, and be told
 * nothing: the row was written, then waitlisted by the cap, so the person was on Entries and on no card,
 * tee sheet or scoreboard. Now each of those doors asks `fieldAddRefusal` BEFORE it writes: over the cap
 * the press is refused in words (the plan's limit, and that a higher plan lifts it) and nothing is written.
 *
 * A throwaway zz- club on Par terms with ten in the field. Controls: the tenth is accepted; a paid tier and
 * a club that predates the published terms (grandfathered) take the eleventh, and it is in the field.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-plan-cap-is-one-rule-at-every-door.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-ONECAP";
const TOKEN = `${TAG.toLowerCase()}-reg`;

const auth = vi.hoisted(() => ({ session: null as null | Record<string, string> }));
vi.mock("@/lib/auth", () => ({ getSession: async () => auth.session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { addSignup, importCsvSignups, previewCsvSignups, applyManualCount } = await import("@/app/actions/tournament");
const { addMembersToEvent } = await import("@/app/actions/roster");
const { fieldFullNote } = await import("@/lib/services/limits");
const { openRegistrationView } = await import("@/lib/services/registration");

let orgId = "";
let eventId = "";
const EMAIL = `${TAG}.sec@example.invalid`.toLowerCase();

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.member.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const setSub = (data: { plan?: string; planTermsApply?: boolean }) =>
  prisma.subscription.update({ where: { organizationId: orgId }, data });
const inField = () => prisma.player.count({ where: { eventId, status: "confirmed" } });
const everyone = () => prisma.player.count({ where: { eventId } });
const members = () => prisma.member.count({ where: { organizationId: orgId } });

async function entrants(n: number) {
  await prisma.player.deleteMany({ where: { eventId } });
  for (let i = 1; i <= n; i += 1) {
    await prisma.player.create({
      data: { eventId, name: `${TAG} Entrant ${i}`, email: `zz-onecap-${i}@example.invalid`, phone: `+1 202 555 01${50 + i}`, status: "confirmed", seed: i },
    });
  }
}
const person = (n: number) => ({
  name: `${TAG} Late ${n}`,
  email: `zz-onecap-late-${n}@example.invalid`,
  phone: `+1 202 555 02${10 + n}`,
  handicap: 12,
});
const csv = (n: number) =>
  "name,email,phone,handicap\n" +
  Array.from({ length: n }, (_, i) => `${TAG} File ${i + 1},zz-onecap-file-${i + 1}@example.invalid,+1 202 555 03${10 + i},10`).join("\n") +
  "\n";
async function rosterMembers(n: number) {
  const ids: string[] = [];
  for (let i = 1; i <= n; i += 1) {
    const m = await prisma.member.create({
      data: {
        organizationId: orgId,
        name: `${TAG} Member ${i}`,
        email: `zz-onecap-member-${i}@example.invalid`,
        phone: `+1 202 555 04${10 + i}`,
        handicap: 9,
        handicapSource: "manual",
      },
    });
    ids.push(m.id);
  }
  return ids;
}

beforeAll(async () => {
  await scrub();
  const org = await prisma.organization.create({
    data: { name: `${TAG} Society`, kind: "community", subscription: { create: { plan: "free", planTermsApply: true } } },
  });
  orgId = org.id;
  eventId = (
    await prisma.event.create({
      data: {
        organizationId: orgId,
        name: `${TAG} Spring Stableford`,
        dates: "", course: "", city: "", address: "", regDeadline: "",
        status: "draft",
        capacity: 0,
        shareToken: `${TAG.toLowerCase()}-share`,
        registrationToken: TOKEN,
        registrationOpen: true,
      },
    })
  ).id;
  await prisma.account.create({ data: { eventId, email: EMAIL, name: `${TAG} Secretary`, role: "admin" } });
  auth.session = { eventId, role: "admin", viewRole: "admin", email: EMAIL, name: `${TAG} Secretary` };
});

beforeEach(async () => {
  await setSub({ plan: "free", planTermsApply: true });
  await prisma.member.deleteMany({ where: { organizationId: orgId } });
  await entrants(10);
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

const WORDS = /The Par plan holds up to 10 players in a tournament, and this one has 10\..*higher plan lifts the limit/;

describe("on Par terms the eleventh is refused at the press, in words, and nothing is written", () => {
  it("Add someone new", async () => {
    const before = await members();
    const r = await addSignup(person(1));
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(WORDS);
    expect(await everyone()).toBe(10);
    expect(await members(), "the roster row is written after the cap is asked, never before").toBe(before);
  });

  it("the entry file, at Check the list and at Import", async () => {
    const checked = await previewCsvSignups(csv(2));
    expect(checked.ok).toBe(false);
    expect("error" in checked && checked.error).toMatch(WORDS);
    const r = await importCsvSignups(csv(2));
    expect(r.imported).toBe(0);
    expect(r.error).toMatch(WORDS);
    expect(await everyone()).toBe(10);
  });

  it("members picked from the club roster", async () => {
    const r = await addMembersToEvent(await rosterMembers(2));
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(WORDS);
    expect(r.added).toBe(0);
    expect(await everyone()).toBe(10);
  });

  it("a manual target past the cap", async () => {
    const r = await applyManualCount(11);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/The Par plan holds up to 10 players/);
    expect(await everyone()).toBe(10);
  });

  it("a file that would take the field from nine past ten is refused whole, and says how many fit", async () => {
    await entrants(9);
    const r = await importCsvSignups(csv(3));
    expect(r.imported).toBe(0);
    expect(r.error).toMatch(/Only 1 more can be added/);
    expect(await everyone()).toBe(9);
  });

  it("six presses at nine at once: exactly one is taken, the rest are refused in words, nobody is queued", async () => {
    await entrants(9);
    const results = await Promise.all([1, 2, 3, 4, 5, 6].map((n) => addSignup(person(10 + n))));
    expect(results.filter((r) => r.ok).length, "exactly one press takes the last place").toBe(1);
    for (const r of results.filter((x) => !x.ok)) expect(r.error).toMatch(/holds up to 10 players/);
    expect(await everyone(), "a loser wrote a row").toBe(10);
    expect(await prisma.player.count({ where: { eventId, status: "waitlisted" } })).toBe(0);
  });

  it("CONTROL: the tenth is accepted and is in the field", async () => {
    await entrants(9);
    const r = await addSignup(person(2));
    expect(r.ok, String(r.error)).toBe(true);
    expect(await inField()).toBe(10);
  });

  it("CONTROL: a reserve is the deliberate way onto the waiting list and is not refused", async () => {
    const r = await addSignup({ ...person(3), reserve: true });
    expect(r.ok, String(r.error)).toBe(true);
    expect(await inField()).toBe(10);
    expect(await everyone()).toBe(11);
  });
});

describe("Entries says the plan is why people wait", () => {
  const event = () => prisma.event.findUniqueOrThrow({ where: { id: eventId } });
  const queue = (n: number) =>
    prisma.player.create({ data: { eventId, name: `${TAG} Queued ${n}`, email: `zz-onecap-q${n}@example.invalid`, status: "waitlisted", seed: 20 + n } });

  it("a full Par field with two waiting says so, with the way out", async () => {
    await queue(1);
    await queue(2);
    expect(await fieldFullNote(await event())).toBe(
      "Field full: the Par plan holds 10 players in a tournament; 2 waiting. A higher plan lets them in.",
    );
  });

  it("CONTROL: nobody waiting, a paid tier, a grandfathered club, or the organizer's own tighter limit: nothing said", async () => {
    expect(await fieldFullNote(await event()), "nobody waiting").toBeNull();
    await queue(1);
    await setSub({ plan: "club" });
    expect(await fieldFullNote(await event()), "paid tier").toBeNull();
    await setSub({ plan: "free", planTermsApply: false });
    expect(await fieldFullNote(await event()), "grandfathered").toBeNull();
    await setSub({ plan: "free", planTermsApply: true });
    await prisma.event.update({ where: { id: eventId }, data: { capacity: 8 } });
    try {
      expect(await fieldFullNote(await event()), "own limit is tighter").toBeNull();
    } finally {
      await prisma.event.update({ where: { id: eventId }, data: { capacity: 0 } });
    }
  });
});

describe("a higher plan, and a club that predates the published terms, take the eleventh everywhere", () => {
  for (const [label, sub] of [
    ["a paid tier", { plan: "club" }],
    ["a grandfathered club", { planTermsApply: false }],
  ] as const) {
    it(`${label}: by hand, by file, from the roster, by target`, async () => {
      await setSub(sub);
      expect((await addSignup(person(4))).ok).toBe(true);
      expect(await inField()).toBe(11);
      expect((await importCsvSignups(csv(2))).imported).toBe(2);
      expect(await inField()).toBe(13);
      expect((await addMembersToEvent(await rosterMembers(1))).added).toBe(1);
      expect(await inField()).toBe(14);
      // Seen before the target is typed (a target of its own fills the field): the public page is not told the field is full.
      const view = await openRegistrationView(TOKEN);
      expect(view, "the link is open").not.toBeNull();
      expect(view!.waitlistOnly).toBe(false);
      expect((await applyManualCount(16)).ok).toBe(true);
      expect(await inField()).toBe(16);
    });
  }
});

describe("a bulk add under the intake lock never takes the field past the plan's limit (B178-b)", () => {
  // At eight of ten, two more fit. Whatever order the presses land in, the field ends at ten or fewer and
  // never has a waiting row the cap queued: a refused press writes nothing, an accepted one writes all its rows.
  const settled = async () => {
    expect(await inField(), "the field went past the plan's limit").toBeLessThanOrEqual(10);
    expect(await prisma.player.count({ where: { eventId, status: "waitlisted" } }), "the cap queued somebody").toBe(0);
  };

  for (let round = 1; round <= 3; round += 1) {
    it(`a file of two racing four single adds at eight (round ${round})`, async () => {
      await entrants(8);
      const [file, ...singles] = await Promise.all([
        importCsvSignups(csv(2)),
        ...[1, 2, 3, 4].map((n) => addSignup(person(20 + n))),
      ]);
      await settled();
      const took = singles.filter((r) => r.ok).length;
      // The file is whole or nothing: two rows, or none.
      expect([0, 2]).toContain(file.imported);
      expect(await inField()).toBe(8 + file.imported + took);
      for (const r of [file, ...singles].filter((x) => ("ok" in x ? !x.ok : x.imported === 0))) {
        expect(JSON.stringify(r)).toMatch(/holds up to 10 players/);
      }
    });
  }

  it("two files of two at eight: exactly one is taken, whole; the other is refused in words", async () => {
    await entrants(8);
    const [a, b] = await Promise.all([importCsvSignups(csv(2)), importCsvSignups(csv(2).replace(/File/g, "Other").replace(/file-/g, "other-"))]);
    await settled();
    expect([a.imported, b.imported].sort()).toEqual([0, 2]);
    expect(`${a.error ?? ""}${b.error ?? ""}`).toMatch(/holds up to 10 players/);
    expect(await inField()).toBe(10);
  });

  it("a roster pick of two racing a file of two at eight: exactly one is taken", async () => {
    await entrants(8);
    const ids = await rosterMembers(2);
    const [pick, file] = await Promise.all([addMembersToEvent(ids), importCsvSignups(csv(2))]);
    await settled();
    expect(Number(pick.ok && pick.added === 2) + Number(file.imported === 2)).toBe(1);
    expect(await inField()).toBe(10);
  });

  it("a roster pick of two racing a single add at eight never ends above ten", async () => {
    await entrants(8);
    const ids = await rosterMembers(2);
    const [pick, one, two] = await Promise.all([addMembersToEvent(ids), addSignup(person(31)), addSignup(person(32))]);
    await settled();
    expect(await inField()).toBe(8 + (pick.ok ? pick.added : 0) + Number(one.ok) + Number(two.ok));
  });

  it("a manual target racing a single add never ends above ten", async () => {
    await entrants(8);
    const [r, one] = await Promise.all([applyManualCount(10), addSignup(person(33))]);
    await settled();
    expect(await inField()).toBeLessThanOrEqual(10);
    expect(r.ok || one.ok).toBe(true);
  });
});

describe("what the lock's own transaction must survive and see (B178-b, QA R1 and R2)", () => {
  it("R1: a Select-all pick of 300 roster members on a paid tier is entered whole, inside the lock's 5 s", async () => {
    await setSub({ plan: "club" });
    await prisma.player.deleteMany({ where: { eventId } });
    await prisma.member.createMany({
      data: Array.from({ length: 300 }, (_, i) => ({
        organizationId: orgId,
        name: `${TAG} Bulk ${i + 1}`,
        email: `zz-onecap-bulk-${i + 1}@example.invalid`,
        phone: `+1 202 555 05${String(i).padStart(2, "0")}`,
        handicap: 9,
        handicapSource: "manual",
      })),
    });
    const ids = (await prisma.member.findMany({ where: { organizationId: orgId }, select: { id: true } })).map((m) => m.id);
    expect(ids.length).toBe(300);
    const r = await addMembersToEvent(ids);
    expect(r.ok, String(r.error)).toBe(true);
    expect(r.added).toBe(300);
    expect(await everyone()).toBe(300);
    const seeds = (await prisma.player.findMany({ where: { eventId }, select: { seed: true } })).map((p) => p.seed);
    expect(new Set(seeds).size, "seeds are one each").toBe(300);
  }, 60_000);

  it("R2: the same file pressed twice at once ends with each person once", async () => {
    await setSub({ plan: "club" });
    await prisma.player.deleteMany({ where: { eventId } });
    const [a, b] = await Promise.all([importCsvSignups(csv(4)), importCsvSignups(csv(4))]);
    expect(a.imported + b.imported, "each row is written by one press only").toBe(4);
    expect(a.skippedDuplicates + b.skippedDuplicates).toBeGreaterThanOrEqual(4);
    expect(await everyone()).toBe(4);
    const emails = (await prisma.player.findMany({ where: { eventId }, select: { email: true } })).map((p) => p.email);
    expect(new Set(emails).size).toBe(4);
  }, 60_000);

  it("R2: a file racing the same person added by hand ends with that person once", async () => {
    await setSub({ plan: "club" });
    await prisma.player.deleteMany({ where: { eventId } });
    const same = { ...person(40), name: `${TAG} File 1`, email: "zz-onecap-file-1@example.invalid" };
    await Promise.all([importCsvSignups(csv(3)), addSignup(same)]);
    expect(await prisma.player.count({ where: { eventId, email: "zz-onecap-file-1@example.invalid" } })).toBe(1);
    expect(await everyone()).toBe(3);
  }, 60_000);
});
