import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * THE ENTRY FILE'S TEE COLUMN IS KEPT (E2, 2026-12-12).
 *
 * `csv.ts` knows a column headed "Tee" or "Preferred tee", and the roster import keeps it. The
 * entry import recognised the same header and dropped the cell without a word, so a secretary who
 * brought one file in on Entries lost what the same file kept on Members. It is the fault
 * `a-home-club-reaches-the-entry.audit.test.ts` found for the home club, one column along.
 *
 * Kept as what was ASKED FOR, never as the set anybody plays: `teeId` is the organizer's alone
 * (`the-organizer-decides-the-tees.test.ts`), so every case here reads it too.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

type Session = { email: string; name: string; userId: string; accountId: string; eventId: string; role: string; viewRole: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { importCsvSignups } = await import("@/app/actions/tournament");

const prisma = new PrismaClient();
const TAG = "zz-entry-file-tee";
const RUN = randomBytes(4).toString("hex");
const at = (who: string) => `${TAG}-${who}-${RUN}@example.invalid`;
const ids = { org: "", event: "" };

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.member.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  ids.org = org.id;
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} open`,
      status: "draft",
      shape: "single",
      format: "stroke",
      formationRule: "balanced",
      dates: "",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      capacity: 40,
      registrationOpen: true,
      registrationApproval: "auto",
      registrationToken: randomBytes(6).toString("hex"),
      shareToken: randomBytes(10).toString("hex"),
    },
  });
  ids.event = event.id;
  await prisma.account.create({ data: { eventId: event.id, email: at("sec"), name: `${TAG} secretary`, role: "admin" } });
  session.current = { email: at("sec"), name: `${TAG} secretary`, eventId: event.id, role: "admin", viewRole: "admin", userId: "", accountId: "" };
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const entry = (who: string) =>
  prisma.player.findFirstOrThrow({ where: { eventId: ids.event, email: at(who) }, select: { preferredTee: true, teeId: true } });
const onMembers = async (who: string) =>
  (await prisma.member.findFirstOrThrow({ where: { organizationId: ids.org, email: at(who) }, select: { preferredTee: true } })).preferredTee;

async function bringIn(lines: string[]) {
  const res = await importCsvSignups(lines.join("\n"));
  expect(res.error ?? "", "the import was refused").toBe("");
  expect(res.imported).toBe(lines.length - 1);
}

describe("the entry list imported from a file with a Tee column", () => {
  it("keeps the tee on the entry and on the new member, and puts nobody on a set of tees", async () => {
    await bringIn([
      "Name,Email,Phone,Handicap,Tee",
      `${TAG} Ada ${RUN},${at("ada")},07700 900141,12.4, White `,
      // CONTROL: an empty cell is nothing asked for, not a neighbour's answer.
      `${TAG} Ben ${RUN},${at("ben")},07700 900142,8,`,
    ]);
    expect(await entry("ada")).toEqual({ preferredTee: "White", teeId: null });
    expect(await onMembers("ada")).toBe("White");
    expect(await entry("ben")).toEqual({ preferredTee: "", teeId: null });
    expect(await onMembers("ben")).toBe("");
  });

  it("fills a member's blank, and never writes over what the club already holds", async () => {
    const held = { organizationId: ids.org, handicap: 10, handicapType: "18", handicapSource: "manual" };
    await prisma.member.create({ data: { ...held, name: `${TAG} Cat ${RUN}`, email: at("cat"), phone: "07700 900143", preferredTee: "Red" } });
    await prisma.member.create({ data: { ...held, name: `${TAG} Dan ${RUN}`, email: at("dan"), phone: "07700 900144" } });
    await prisma.member.create({ data: { ...held, name: `${TAG} Gus ${RUN}`, email: at("gus"), phone: "07700 900146", preferredTee: "Blue" } });
    await bringIn([
      "Name,Email,Phone,Handicap,Preferred tee",
      `${TAG} Cat ${RUN},${at("cat")},07700 900143,10,Yellow`,
      `${TAG} Dan ${RUN},${at("dan")},07700 900144,10,Yellow`,
      // A blank cell under the heading asks for nothing, so it takes nothing off the record.
      `${TAG} Gus ${RUN},${at("gus")},07700 900146,10,`,
    ]);
    // The entry says what this file said; the club's own record stands.
    expect((await entry("cat")).preferredTee).toBe("Yellow");
    expect(await onMembers("cat")).toBe("Red");
    expect(await onMembers("dan")).toBe("Yellow");
    expect(await onMembers("gus")).toBe("Blue");
    expect((await entry("gus")).teeId).toBeNull();
  });

  it("CONTROL: a file with no Tee column still comes in, with nothing said about tees", async () => {
    await bringIn(["Name,Email,Phone,Handicap", `${TAG} Eve ${RUN},${at("eve")},07700 900145,9`]);
    expect(await entry("eve")).toEqual({ preferredTee: "", teeId: null });
  });
});
