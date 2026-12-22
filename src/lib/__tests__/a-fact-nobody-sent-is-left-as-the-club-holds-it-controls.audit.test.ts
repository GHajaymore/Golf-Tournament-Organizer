import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * CONTROLS FOR "A FACT NOBODY SENT IS LEFT AS THE CLUB HOLDS IT" (D19-UNTOUCHED-BOX), green on main and after the cure.
 *
 * What the cure must not take away from `saveEvent`: what a person DID choose is stored (another course, with the old course's own
 * card dropped as it always was), and a press that sends every fact as the club holds it changes only the name. The red rows are
 * `a-fact-nobody-sent-is-left-as-the-club-holds-it.audit.test.ts`.
 *
 *   npx vitest run --config vitest.audit.config.ts a-fact-nobody-sent
 */

const prisma = new PrismaClient();
const MARK = "zz-untouched-box-ctl";
const EMAIL = `${MARK}.owner@example.invalid`;
const session = { email: EMAIL, name: `${MARK} owner`, eventId: "", role: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { saveEvent } = await import("@/app/actions/tournament");

/** A card that `cardRefusal` takes: pars not in order, no four par 5s together. */
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
const SI = [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
const YARDS = PARS.map((p) => p * 95);
const OWN_PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];

let eventId = "";
let hollins = { id: "", name: "" };
let fellside = { id: "", name: "" };

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
}

const course = (organizationId: string, name: string) =>
  prisma.course.create({
    data: { organizationId, name: `${MARK} ${name}`, city: "Zedbury", pars: JSON.stringify(PARS), strokeIndex: JSON.stringify(SI), yards: JSON.stringify(YARDS) },
    select: { id: true, name: true },
  });

beforeAll(async () => {
  await scrub();
  const org = await prisma.organization.create({ data: { name: `${MARK} club`, kind: "club" } });
  hollins = await course(org.id, "Hollins Moss");
  fellside = await course(org.id, "Fellside");
  eventId = (
    await prisma.event.create({
      data: { organizationId: org.id, name: `${MARK} Spring Medal`, dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-${process.pid}` },
    })
  ).id;
  await prisma.eventCourse.create({ data: { eventId, courseId: fellside.id } });
  session.eventId = eventId;
  await prisma.account.create({ data: { eventId, email: EMAIL, name: `${MARK} owner`, role: "admin" } });
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

const held = async () => {
  const { name, ...rest } = await prisma.event.findUniqueOrThrow({
    where: { id: eventId },
    select: {
      name: true, format: true, course: true, courseId: true, city: true, address: true, courseMode: true, playerCountMode: true,
      customPars: true, customYards: true, customStrokeIndex: true, startOn: true, endOn: true, playKind: true,
    },
  });
  return { name, rest };
};
/** Every fact the old screen sends, as the club holds it now, with these changes. */
const asHeld = async (change: Record<string, string>) => {
  const { rest } = await held();
  return {
    format: rest.format, course: rest.course, courseId: rest.courseId ?? "", city: rest.city, address: rest.address,
    playerCountMode: rest.playerCountMode, courseMode: rest.courseMode, name: `${MARK} Spring Medal`, ...change,
  } as Parameters<typeof saveEvent>[0];
};

describe("CONTROL: what a details press still does", () => {
  beforeEach(async () => {
    await prisma.event.update({
      where: { id: eventId },
      data: {
        name: `${MARK} Spring Medal`, format: "stroke", course: fellside.name, courseId: fellside.id, city: "Zedbury", address: "1 Fell Lane",
        courseMode: "fixed", playerCountMode: "manual", customPars: JSON.stringify(OWN_PARS), customYards: "", customStrokeIndex: JSON.stringify(SI),
        startOn: "2027-05-01", endOn: "2027-05-01", dates: "May 1, 2027",
      },
    });
  });

  it("nobody else changed anything: every fact sent as held, and a new name, changes only the name", async () => {
    const before = await held();
    const said = await saveEvent(await asHeld({ name: `${MARK} Spring Medal (sponsored)` }));
    expect(said.ok, said.error).toBe(true);
    const after = await held();
    expect(after.name).toBe(`${MARK} Spring Medal (sponsored)`);
    expect(after.rest).toEqual(before.rest);
  });

  it("they DID choose: Hollins Moss is stored, and Fellside's own card goes with Fellside", async () => {
    const said = await saveEvent(await asHeld({ course: hollins.name, courseId: hollins.id, city: "Zedbury", address: "" }));
    expect(said.ok, said.error).toBe(true);
    const { rest } = await held();
    expect({ course: rest.course, courseId: rest.courseId }).toEqual({ course: hollins.name, courseId: hollins.id });
    expect(rest.customPars, "a card typed for Fellside is still scoring a round at Hollins Moss").toBe("");
  });

  it("they DID choose: match play typed over stroke play is stored", async () => {
    const said = await saveEvent(await asHeld({ format: "match" }));
    expect(said.ok, said.error).toBe(true);
    expect((await held()).rest.format).toBe("match");
  });
});
