import "dotenv/config";
import { randomUUID } from "node:crypto";
import { describe, it, expect, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A MEMBER FILE, AND HER ANSWERS TO ITS QUESTIONS, LEAVE NO NAME IN THE SERVER'S LOG (22 Dec 2026).
 *
 * Row s18 of the member import that asks (`member-import-asks.audit.test.ts` holds the rest). The import is a public
 * action, and what it is sent is a club's list of people: no name, address, handicap digest or answer goes to a log, an
 * error report or a URL; counts only. It holds before the build too, so it is in a file of its own: a planted fault can
 * show it fails, which a file with rows still red could not.
 *
 *   npx vitest run --config vitest.audit.config.ts a-member-import-logs-no-names
 */

const prisma = new PrismaClient();

const auth = vi.hoisted(() => ({ session: null as null | Record<string, string> }));
vi.mock("@/lib/auth", () => ({ getSession: async () => auth.session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const roster = await import("@/app/actions/roster");
type Result = Awaited<ReturnType<typeof roster.importCsvMembers>>;
const importWith = roster.importCsvMembers as unknown as (csv: string, answers?: unknown) => Promise<Result>;

const MARK = "zz-import-asks-log-";
const TOM = "zz-Tom Hale";
const NEW_ADDRESS = "zz-tom-new@example.invalid";

afterAll(async () => {
  await prisma.event.deleteMany({ where: { organization: { name: { startsWith: MARK } } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.$disconnect();
});

/** The digest of the first question in the answer, wherever the build puts it. */
function firstDigest(r: unknown): string | null {
  if (!r || typeof r !== "object") return null;
  const o = r as Record<string, unknown>;
  if (Number.isInteger(o.row) && typeof o.asked === "string") return o.asked;
  for (const v of Object.values(o)) {
    const d = firstDigest(v);
    if (d) return d;
  }
  return null;
}

describe("the member import's log", () => {
  it("[s18] holds no name, address, digest or answer, for a question, an answer, and an answer refused", async () => {
    const mark = `${MARK}${randomUUID().slice(0, 8)}`;
    const org = await prisma.organization.create({
      data: { name: `${mark} club`, kind: "club", subscription: { create: { plan: "free", planTermsApply: true } } },
    });
    const logged: string[] = [];
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((k) =>
      vi.spyOn(console, k).mockImplementation((...args: unknown[]) => {
        logged.push(args.map((a) => (typeof a === "string" ? a : String(JSON.stringify(a)))).join(" "));
      }),
    );
    try {
      const event = await prisma.event.create({
        data: { organizationId: org.id, name: `${mark} medal`, dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${mark}-share` },
      });
      const tom = await prisma.member.create({ data: { organizationId: org.id, name: TOM, memberNumber: "101", handicap: 8.2, handicapSource: "manual" } });
      auth.session = { eventId: event.id, role: "admin", viewRole: "admin", email: "zz-secretary@example.invalid", name: "zz-Secretary" };
      const csv = `Name,Email,Member number,Handicap\n${TOM},${NEW_ADDRESS},205,8.5\n`;
      const first = await importWith(csv);
      const digest = firstDigest(first);
      await importWith(csv, { renumbered: false, rows: [{ row: 2, asked: digest ?? "x".repeat(32), choice: { member: tom.id } }] });
      await importWith(csv, { renumbered: "nonsense", rows: "nonsense" });
      const secrets = [TOM, NEW_ADDRESS, ...(digest ? [digest] : [])];
      const leaked = logged.filter((line) => secrets.some((s) => line.includes(s)));
      expect(leaked.slice(0, 3), "LOGGED: a name, an address or a digest").toEqual([]);
    } finally {
      for (const s of spies) s.mockRestore();
      auth.session = null;
      await prisma.event.deleteMany({ where: { organizationId: org.id } });
      await prisma.organization.deleteMany({ where: { id: org.id } });
    }
  });
});
