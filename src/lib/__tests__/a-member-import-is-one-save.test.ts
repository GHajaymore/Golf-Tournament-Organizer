import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A MEMBER FILE GOES IN WHOLE OR NOT AT ALL (20 Dec 2026). It was saved line by line, so a line the database refused left
 * everybody before it in, under a screen that said nothing was added. The real import over the database in memory, whose
 * transaction puts every row back when it throws; two presses at once are in
 * `two-people-of-one-name-are-two-members.audit.test.ts`, on a real one.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
const session = { userId: "u", name: "Zz Secretary", email: "sec@example.invalid", role: "admin", viewRole: "admin", eventId: "e", organizationId: "o" };
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth", async (o) => ({ ...(await o<object>()), getSession: async () => session }));
vi.mock("@/lib/services/shown-event", async (o) => ({ ...(await o<object>()), sessionOnScreen: async () => session }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
const { importCsvMembers } = await import("@/app/actions/roster");

const members = () => fake.db.Member.map((m) => [m.name, m.email, m.handicap]);

beforeEach(() => {
  for (const k of Object.keys(fake.db)) fake.db[k] = [];
  fake.hooks.failing = "";
  fake.add("Organization", { id: "o", name: "zz club", kind: "club" });
  fake.add("Event", { id: "e", organizationId: "o", name: "zz medal", dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: "zz" });
});

describe("the import is one save", () => {
  it("a save that fails after somebody was added leaves the list as it was, and the same press again is whole", async () => {
    fake.add("Member", { id: "tom", organizationId: "o", name: "zz-Tom Hale", handicap: 8.2 });
    const csv = "Name,Handicap\nzz-Ann Doyle,12.4\nzz-Tom Hale,8.0\nzz-Cy Poole,19.9\n";
    fake.hooks.failing = "member.updateMany";
    await expect(importCsvMembers(csv)).rejects.toThrow("member.updateMany");
    expect(members()).toEqual([["zz-Tom Hale", "", 8.2]]);

    fake.hooks.failing = "";
    expect(await importCsvMembers(csv)).toMatchObject({ imported: 2, updated: 1, skippedDuplicates: 0, skippedInvalid: 0 });
    expect(members()).toEqual([["zz-Tom Hale", "", 8], ["zz-Ann Doyle", "", 12.4], ["zz-Cy Poole", "", 19.9]]);
  });

  it("an email held with its capitals typed another way is the same email, and is not called changed", async () => {
    fake.add("Member", { id: "tom", organizationId: "o", name: "zz-Tom Hale", email: "Zz-Tom@example.invalid", handicap: 8.2 });
    const r = await importCsvMembers("Name,Email,Handicap\nzz-Tom Hale,zz-tom@example.invalid,8.0\n");
    expect(r).toMatchObject({ imported: 0, updated: 1, notes: [] });
    expect(members()).toEqual([["zz-Tom Hale", "Zz-Tom@example.invalid", 8]]);
  });
});
