import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { saw } from "./a-press-says-what-it-saw";

/**
 * A FACT NOBODY SENT IS LEFT AS THE CLUB HOLDS IT, AND A COURSE CHOSEN OVER ONE NOBODY SAW IS REFUSED WHOLE (D19-UNTOUCHED-BOX,
 * hard cases written before the build, 22 Dec 2026; brought into line with the Golf Product Lead's ruling of that day).
 *
 * Event details saves the tournament's details through `saveEvent`, which is "sent everything else as it is stored"
 * (`EventDetails.tsx`), and the old screen sends its whole form. What the screen holds as stored is what it was drawn with. So a
 * secretary who opened Event details, then renamed the tournament after another organizer had moved it to another course, sent
 * the course their screen still showed, and the club went back to it: the rounds that follow the event's course are scored on
 * the other card, and the event's own hand-entered card is thrown away ("Changing the venue drops the card").
 *
 *   ER1-3  The ruling, rule 1: the server never changes a fact a press did not send. A press of the Name line sends the name. So
 *          here the other organizer's change is in the rows, and this secretary's press sends ONLY the name, as a screen that sends
 *          what was typed would. RED on main: `saveEvent` writes every column whether it was sent or not (the overall result becomes
 *          match play, the course id empty, the card cleared, the field count "from registrations", an open event fixed).
 *   N4     Rule 2: a course chosen is sent with the course the person SAW. Chosen over Brackenholm (what they saw) while the club
 *          holds Thornwick (another organizer's): refused once, and NOTHING of the press is stored, the new name included. RED on
 *          main: the press is stored as sent. Its twin, the same press having seen Thornwick, is stored (controls file).
 *
 * How a press says what it saw is the builder's (`a-press-says-what-it-saw.ts`, the one place that knows). Controls, green on main:
 * `a-fact-nobody-sent-is-left-as-the-club-holds-it-controls.audit.test.ts`. Every name here is invented and carries the mark.
 *
 *   npx vitest run --config vitest.audit.config.ts a-fact-nobody-sent
 */

const prisma = new PrismaClient();
const MARK = "zz-untouched-box-audit";
const EMAIL = `${MARK}.owner@example.invalid`;
const session = { email: EMAIL, name: `${MARK} owner`, eventId: "", role: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { saveEvent } = await import("@/app/actions/tournament");

/** A card that `cardRefusal` takes: pars not in order, no four par 5s together. */
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
const SI = [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
const YARDS = PARS.map((p) => p * 95);
/** The event's OWN card, typed by the club for the course it is on: not the course's card, so it is seen to stay or go. */
const OWN_PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];

let eventId = "";
let brackenholm = { id: "", name: "" };
let thornwick = { id: "", name: "" };
let cowlEdge = { id: "", name: "" };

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
  brackenholm = await course(org.id, "Brackenholm");
  thornwick = await course(org.id, "Thornwick");
  cowlEdge = await course(org.id, "Cowl Edge");
  eventId = (
    await prisma.event.create({
      data: { organizationId: org.id, name: `${MARK} Spring Medal`, dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-${process.pid}` },
    })
  ).id;
  await prisma.eventCourse.create({ data: { eventId, courseId: thornwick.id } });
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

/** Everything about the event a details press can write, but its name. */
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
/** The press of Event details' Name line, as a screen that sends only what was typed sends it. */
const nameOnly = (name: string) => ({ name }) as unknown as Parameters<typeof saveEvent>[0];
/** Every fact the old screen sends, as the club holds it now, with these changes. */
const asHeld = async (change: Record<string, string>) => {
  const { name, rest } = await held();
  return {
    format: rest.format, course: rest.course, courseId: rest.courseId ?? "", city: rest.city, address: rest.address,
    playerCountMode: rest.playerCountMode, courseMode: rest.courseMode, name, ...change,
  } as Parameters<typeof saveEvent>[0];
};

beforeEach(async () => {
  // As the other organizer left it: Thornwick, with the club's own card for it, stroke play, a field the club counts by hand.
  await prisma.event.update({
    where: { id: eventId },
    data: {
      name: `${MARK} Spring Medal`, format: "stroke", course: thornwick.name, courseId: thornwick.id, city: "Zedbury", address: "1 Thorn Lane",
      courseMode: "fixed", playerCountMode: "manual", customPars: JSON.stringify(OWN_PARS), customYards: "", customStrokeIndex: JSON.stringify(SI),
      startOn: "2027-05-01", endOn: "2027-05-01", dates: "May 1, 2027",
    },
  });
});

describe("a press that sends only the name changes nothing else (rule 1)", () => {
  it("ER1 another organizer moved it to Thornwick, with its own card; this secretary renames it: the course, the card and the rest stay", async () => {
    const before = await held();
    const said = await saveEvent(nameOnly(`${MARK} Spring Medal (sponsored)`));
    expect(said.ok, `the rename was refused: ${said.error ?? ""}`).toBe(true);
    const after = await held();
    expect(after.name).toBe(`${MARK} Spring Medal (sponsored)`);
    expect(after.rest, "a press that sent only the name changed what it did not send").toEqual(before.rest);
  });

  it("ER2 the course id the other organizer chose is kept, and the card typed for it with it", async () => {
    await saveEvent(nameOnly(`${MARK} Spring Medal (sponsored)`));
    const { rest } = await held();
    expect({ course: rest.course, courseId: rest.courseId }, "the rounds that follow the event's course are now on another card").toEqual({ course: thornwick.name, courseId: thornwick.id });
    expect(rest.customPars, "the club's own card for Thornwick was thrown away by a rename").toBe(JSON.stringify(OWN_PARS));
  });

  it("ER3 players arranging their own venue stay so: a rename does not give the event a fixed course", async () => {
    await prisma.event.update({ where: { id: eventId }, data: { courseMode: "open", course: "", courseId: null, city: "", address: "" } });
    await saveEvent(nameOnly(`${MARK} Spring Medal (sponsored)`));
    const { rest } = await held();
    expect(rest.courseMode, "an open event was made fixed by a rename: no match asks where it was played any more").toBe("open");
  });
});

describe("a course chosen over one the person never saw is refused, whole (rule 2)", () => {
  it("N4 Cowl Edge chosen having seen Brackenholm, while the club holds Thornwick: refused, and NOTHING changes, the name included", async () => {
    const before = await held();
    const press = saw(await asHeld({ name: `${MARK} Spring Medal (sponsored)`, course: cowlEdge.name, courseId: cowlEdge.id, address: "" }), {
      courseId: brackenholm.id,
    });
    const said = await saveEvent(press);
    const after = await held();
    expect({ courseId: after.rest.courseId, name: after.name }, "a course chosen over one the secretary never saw was stored, without a word").toEqual({
      courseId: thornwick.id,
      name: before.name,
    });
    expect(after.rest, "a refused press changed part of what the club holds").toEqual(before.rest);
    expect(said.ok, "the press was refused and answered as if it had saved").toBe(false);
    expect(said.error ?? "", "the refusal does not name the course now held, in the ruling's words").toBe(
      `The course was changed to ${thornwick.name} on another screen. Look again before saving.`,
    );
  });
});
