import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * A MEMBER'S "TEXT ME" CHOICE BELONGS TO THE NUMBER THEY GAVE IT FOR (22 Dec 2026).
 *
 * A member ticks "Also text me" for the mobile on their row. When a save leaves that row
 * with a DIFFERENT number, no number, or a first number put there by staff, or replaces
 * the email with another, the choice is asked again: it goes back to off, the date of the
 * earlier choice is kept, and no stop is recorded (the member did not stop). The player's
 * Help says it in one line: "If your mobile number changes, tick 'Also text me' again."
 * Staff doors ask again even on the secretary's own row.
 *
 * Judged once per save, on the number the save ends with: two files that change a number and
 * change it back ask again. ONE FILE WITH A MEMBER ON TWO LINES SAVES NEITHER (Golf, 24 Dec 2026):
 * both lines are left out and named, so the number and the choice stay as they were. The same number
 * written another way ("+44 7700 900123" for "07700 900123") is the same number. A first
 * email, or an email cleared, keeps it. A first number the member gives themselves, on the
 * entry link at their own proved address, keeps a choice made while no number was held,
 * and never one made for an earlier number.
 *
 * Every door that writes a member's phone or email, through the real action, against
 * real rows:
 *
 *   Members      the CSV import (matched by email, by email in capitals, by name,
 *                by first and last name under a "Mobile" header; a first number)
 *                and Edit (number, email, a first number)
 *   Entries      Add (by email, by name), a corrected entry, the entry list import,
 *                "put the field on Members"
 *   Entry link   the member's own first number (stays)
 *   Texts        the text plan reads the choice the row now holds
 *
 * Each door that asks again checks first that it saved what it was given, so a red here
 * is the choice and never a refused write. The rows marked CONTROL keep the choice and
 * pass today. The other rows are written ahead of the change that makes them pass.
 *
 *   npx vitest run --config vitest.audit.config.ts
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
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));

import { createSession, setActiveEvent } from "@/lib/auth";
import { updateMember, importCsvMembers, addFieldToRoster } from "@/app/actions/roster";
import { addSignup, updateSignup, importCsvSignups } from "@/app/actions/tournament";
import { membershipFor, smsAudienceFor } from "@/lib/services/messaging";
import { planFanOut } from "@/lib/domain/sms";
import { scopeKey } from "@/lib/domain/messaging";
import { enterOnTheLink } from "./enter-on-the-link";
import { prisma as appPrisma } from "@/lib/db";

const prisma = new PrismaClient();
const MARK = "zz-contact-choice";
/** Fresh every run: the entry link's limiter is keyed on the address and lives in Postgres. */
const RUN = randomBytes(4).toString("hex");
const at = (who: string) => `${MARK}-${who}-${RUN}@example.invalid`;
const nameOf = (who: string) => `${MARK} ${who} ${RUN}`;
/** Numbers in the fictional range, each case its own, so the text plan never merges two people on one number. */
const num = (n: number) => `07700 900${String(n).padStart(3, "0")}`;
const intl = (n: number) => `+44 7700 900${String(n).padStart(3, "0")}`;
/** When each fixture member ticked "Also text me". */
const AGREED_AT = new Date("2026-11-02T10:00:00.000Z");

let orgId = "";
let eventId = "";
let token = "";
let organizerEmail = "";

async function cleanup() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  const ids = orgs.map((o) => o.id);
  await prisma.event.deleteMany({ where: { organizationId: { in: ids } } });
  await prisma.member.deleteMany({ where: { organizationId: { in: ids } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
  await prisma.organizationMember.deleteMany({ where: { organizationId: { in: ids } } });
  await prisma.subscription.deleteMany({ where: { organizationId: { in: ids } } });
  await prisma.organization.deleteMany({ where: { id: { in: ids } } });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${MARK} club ${RUN}`, kind: "club" }, select: { id: true } });
  orgId = org.id;
  await prisma.subscription.create({ data: { organizationId: orgId, plan: "free", planTermsApply: true } });
  organizerEmail = at("secretary");
  const user = await prisma.user.create({
    data: { email: organizerEmail, name: `${MARK} Secretary`, password: "x:unusable", emailVerifiedAt: new Date() },
  });
  await prisma.organizationMember.create({ data: { organizationId: orgId, userId: user.id, role: "owner" } });
  token = `${MARK}-${RUN}`;
  const event = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${MARK} medal ${RUN}`,
      status: "draft",
      shape: "single",
      format: "stroke",
      formationRule: "balanced",
      dates: "",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      capacity: 0,
      registrationOpen: true,
      registrationApproval: "auto",
      registrationToken: token,
      shareToken: `${token}-share`,
    },
    select: { id: true },
  });
  eventId = event.id;
  await prisma.account.create({ data: { eventId, email: organizerEmail, name: `${MARK} Secretary`, role: "admin" } });
  jar.clear();
  await createSession(user.id);
  await setActiveEvent(eventId);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** A member who ticked "Also text me", with the number given (or none) and an index that no door below changes. */
async function agreed(who: string, phone: string, email: string = at(who)) {
  return prisma.member.create({
    data: {
      organizationId: orgId,
      name: nameOf(who),
      email,
      phone,
      handicap: 12,
      handicapType: "18",
      handicapSource: "manual",
      smsOptIn: true,
      smsOptInAt: AGREED_AT,
    },
    select: { id: true, name: true, email: true },
  });
}

/** A member who never ticked "Also text me": the row as the schema starts it, the choice left unset. */
async function neverChose(who: string, phone: string) {
  return prisma.member.create({
    data: { organizationId: orgId, name: nameOf(who), email: at(who), phone, handicap: 12, handicapType: "18", handicapSource: "manual" },
    select: { id: true, name: true, email: true },
  });
}

const contact = (id: string) =>
  prisma.member.findUniqueOrThrow({
    where: { id },
    select: { phone: true, email: true, smsOptIn: true, smsOptInAt: true, smsOptOutAt: true },
  });

/** The door saved what it was given, and the member is asked again. */
async function expectAskedAgain(id: string, door: string, saved: { phone?: string; email?: string }) {
  const row = await contact(id);
  if (saved.phone !== undefined) expect(row.phone, `${door}: the new number was saved`).toBe(saved.phone);
  if (saved.email !== undefined) expect(row.email, `${door}: the new email was saved`).toBe(saved.email);
  const changed = saved.phone !== undefined ? "the number changed" : "the email changed";
  expect(row.smsOptIn, `${door}: "text me" stayed on although ${changed} and the member did not tick it again`).toBe(false);
  expect(row.smsOptInAt?.toISOString(), `${door}: the date of the earlier choice stays as it was`).toBe(AGREED_AT.toISOString());
  expect(row.smsOptOutAt, `${door}: no stop is recorded, because the member did not stop`).toBeNull();
}

/** The member's choice stays exactly as it was. */
async function expectKept(id: string, door: string) {
  const row = await contact(id);
  expect(row.smsOptIn, `${door}: "text me" went off although the number is still the member's`).toBe(true);
  expect(row.smsOptInAt?.toISOString(), `${door}: the date of the choice is unchanged`).toBe(AGREED_AT.toISOString());
  expect(row.smsOptOutAt, `${door}: no stop is recorded`).toBeNull();
}

/** The file saved nothing for this name: its lines are left out, and named, and nobody was added or changed. */
function expectLeftOut(res: Awaited<ReturnType<typeof importCsvMembers>>, name: string, lines: number) {
  expect(res.leftOut, "the name is left out, with how many of its lines").toEqual([{ name, lines }]);
  expect([res.imported, res.updated], "nobody was added or changed").toEqual([0, 0]);
}

/** Exactly what the Members Edit form sends; an index left out, so the edit leaves it alone. */
const editForm = (m: { name: string; email: string }, phone: string, extra: { email?: string; notes?: string } = {}) => ({
  name: m.name,
  email: m.email,
  phone,
  ghin: "",
  homeClub: "",
  memberNumber: "",
  handicapType: "18",
  notes: "",
  ...extra,
});

const importMembers = async (csv: string) => {
  const res = await importCsvMembers(csv);
  expect(res.error, "the import read the file").toBeUndefined();
  return res;
};

describe("Members: the CSV import", () => {
  it("a new number on a line matched by email asks again", async () => {
    const m = await agreed("ida", num(101));
    await importMembers(`name,email,phone,handicap\n${m.name},${m.email},${num(102)},12\n`);
    await expectAskedAgain(m.id, "import by email", { phone: num(102) });
  });

  it("a new number on a line whose email is in capitals asks again", async () => {
    const m = await agreed("ike", num(103));
    await importMembers(`name,email,phone,handicap\n${m.name},${m.email.toUpperCase()},${num(104)},12\n`);
    await expectAskedAgain(m.id, "import by email in capitals", { phone: num(104) });
  });

  it("a new number on a line with no email, matched by the name, asks again", async () => {
    const m = await agreed("isla", num(105));
    await importMembers(`name,email,phone,handicap\n${m.name},,${num(106)},\n`);
    await expectAskedAgain(m.id, "import by name", { phone: num(106) });
  });

  it("a new number under a Mobile header, matched by first and last name in other capitals, asks again", async () => {
    const m = await agreed("ivo", num(107));
    const [first, last] = [`${MARK} ivo`.toUpperCase(), RUN.toUpperCase()];
    await importMembers(`First name,Last name,Mobile\n${first},${last},${num(108)}\n`);
    await expectAskedAgain(m.id, "import by first and last name", { phone: num(108) });
  });

  it("a first number for a member who had none asks again", async () => {
    const m = await agreed("iris", "");
    await importMembers(`name,email,phone,handicap\n${m.name},${m.email},${num(109)},12\n`);
    await expectAskedAgain(m.id, "import, first number", { phone: num(109) });
  });

  it("CONTROL: the same number written another way keeps the choice", async () => {
    const m = await agreed("inez", num(110));
    await importMembers(`name,email,phone,handicap\n${m.name},${m.email},${intl(110)},12\n`);
    expect((await contact(m.id)).phone, "the import wrote the number as the file has it").toBe(intl(110));
    await expectKept(m.id, "import, same number another way");
  });

  it("CONTROL: a blank phone cell keeps the number and the choice", async () => {
    const m = await agreed("ivan", num(111));
    await importMembers(`name,email,phone,handicap\n${m.name},${m.email},,13.4\n`);
    const row = await contact(m.id);
    expect(row.phone, "a blank cell writes no number").toBe(num(111));
    await expectKept(m.id, "import, blank phone cell");
  });

  it("CONTROL: a new handicap beside the same number keeps the choice", async () => {
    const m = await agreed("ines", num(112));
    await importMembers(`name,email,phone,handicap\n${m.name},${m.email},${num(112)},14.1\n`);
    const row = await prisma.member.findUniqueOrThrow({ where: { id: m.id }, select: { handicap: true } });
    expect(row.handicap, "the import saved the new handicap").toBe(14.1);
    await expectKept(m.id, "import, handicap only");
  });

  it("CONTROL: a line of the same name with another email is left out and named, and the member keeps the choice", async () => {
    const m = await agreed("ivy", num(113));
    const res = await importMembers(`name,email,phone,handicap\n${m.name},${at("ivy-other")},${num(114)},12\n`);
    expectLeftOut(res, m.name, 1);
    expect(await prisma.member.count({ where: { organizationId: orgId, name: m.name } }), "no second member of the name was made").toBe(1);
    expect((await contact(m.id)).phone).toBe(num(113));
    await expectKept(m.id, "import, namesake with another email");
  });

  it("CONTROL: a member on two lines, the number changed and changed back, is left out and named, and keeps the choice", async () => {
    const m = await agreed("ilse", num(115));
    const res = await importMembers(`name,email,phone,handicap\n${m.name},${m.email},${num(116)},12\n${m.name},${m.email},${num(115)},12\n`);
    expectLeftOut(res, m.name, 2);
    expect((await contact(m.id)).phone, "the number is as it was").toBe(num(115));
    await expectKept(m.id, "import, changed and changed back in one file");
  });

  it("CONTROL: a member on two lines, two new numbers, is left out and named, and keeps the number and the choice", async () => {
    const m = await agreed("ira", num(117));
    const res = await importMembers(`name,email,phone,handicap\n${m.name},${m.email},${num(118)},12\n${m.name},${m.email},${num(119)},12\n`);
    expectLeftOut(res, m.name, 2);
    expect((await contact(m.id)).phone, "neither new number was saved").toBe(num(117));
    await expectKept(m.id, "import, two new numbers in one file");
  });

  it("a number changed by one file and changed back by the next stays asked again", async () => {
    const m = await agreed("ines-b", num(120));
    await importMembers(`name,email,phone,handicap\n${m.name},${m.email},${num(121)},12\n`);
    await importMembers(`name,email,phone,handicap\n${m.name},${m.email},${num(120)},12\n`);
    await expectAskedAgain(m.id, "import, changed back by a second file", { phone: num(120) });
  });

  it("CONTROL: a member who never chose texts, on two lines of a file, is left out and named, and stays off", async () => {
    const m = await neverChose("uma", num(122));
    const before = await contact(m.id);
    expect(before.smsOptIn, "the member starts with texts off").toBe(false);
    expect(before.smsOptInAt, "and has never chosen them").toBeNull();
    const res = await importMembers(`name,email,phone,handicap\n${m.name},${m.email},${num(123)},12\n${m.name},${m.email},${num(122)},12\n`);
    expectLeftOut(res, m.name, 2);
    const row = await contact(m.id);
    expect(row.phone, "the member's own number is as it was").toBe(num(122));
    expect(row.smsOptIn, `the import turned "text me" on for a member who never chose it`).toBe(false);
    expect(row.smsOptInAt, "no choice is dated").toBeNull();
    expect(row.smsOptOutAt, "no stop is recorded").toBeNull();
  });
});

describe("Members: the CSV import while somebody saves the same member in Edit", () => {
  /**
   * The member is on two lines of the file, and `edit` lands once, after the import has read the members and before it
   * could write. Both lines are left out and named, so what Edit saved is what stands: the file writes nothing over it.
   */
  async function importWhile(m: { name: string }, csv: string, edit: () => Promise<void>) {
    let landed = false;
    const realFindMany = appPrisma.member.findMany.bind(appPrisma.member);
    vi.spyOn(appPrisma.member, "findMany").mockImplementation((async (args: never) => {
      const read = await realFindMany(args);
      if (!landed) {
        landed = true;
        await edit();
      }
      return read;
    }) as never);
    try {
      expectLeftOut(await importMembers(csv), m.name, 2);
    } finally {
      vi.restoreAllMocks();
    }
    expect(landed, "the Edit landed after the import read the members").toBe(true);
  }

  it("a new number saved in Edit meanwhile stands, asked again by Edit, and both lines are left out and named", async () => {
    const m = await agreed("una", num(124));
    await importWhile(m, `name,email,phone,handicap\n${m.name},${m.email},${num(125)},12\n${m.name},${m.email},${num(124)},12\n`, async () => {
      const res = await updateMember(m.id, editForm(m, num(126)));
      expect(res.ok, res.error).toBe(true);
    });
    await expectAskedAgain(m.id, "a new number in Edit during an import", { phone: num(126) });
  });

  it("CONTROL: a note saved in Edit meanwhile stands, both lines are left out and named, and the choice is kept", async () => {
    const m = await agreed("uli", num(127));
    await importWhile(m, `name,email,phone,handicap\n${m.name},${m.email},${num(128)},12\n${m.name},${m.email},${num(129)},12\n`, async () => {
      const res = await updateMember(m.id, editForm(m, num(127), { notes: "Plays Tuesdays" }));
      expect(res.ok, res.error).toBe(true);
    });
    expect((await contact(m.id)).phone, "neither number of the file was saved").toBe(num(127));
    await expectKept(m.id, "a note in Edit during an import");
  });
});

describe("Members: Edit", () => {
  it("a new number asks again", async () => {
    const m = await agreed("eva", num(201));
    const res = await updateMember(m.id, editForm(m, num(202)));
    expect(res.ok, res.error).toBe(true);
    await expectAskedAgain(m.id, "Edit, new number", { phone: num(202) });
  });

  it("a new email asks again", async () => {
    const m = await agreed("eli", num(203));
    const res = await updateMember(m.id, editForm(m, num(203), { email: at("eli-new") }));
    expect(res.ok, res.error).toBe(true);
    await expectAskedAgain(m.id, "Edit, new email", { email: at("eli-new") });
  });

  it("a first number for a member who had none asks again", async () => {
    const m = await agreed("ena", "");
    const res = await updateMember(m.id, editForm(m, num(204)));
    expect(res.ok, res.error).toBe(true);
    await expectAskedAgain(m.id, "Edit, first number", { phone: num(204) });
  });

  it("CONTROL: the same number written another way keeps the choice", async () => {
    const m = await agreed("emi", num(205));
    const res = await updateMember(m.id, editForm(m, intl(205)));
    expect(res.ok, res.error).toBe(true);
    expect((await contact(m.id)).phone).toBe(intl(205));
    await expectKept(m.id, "Edit, same number another way");
  });

  it("CONTROL: the same email typed in capitals keeps the choice", async () => {
    const m = await agreed("ewa", num(206));
    const res = await updateMember(m.id, editForm(m, num(206), { email: m.email.toUpperCase() }));
    expect(res.ok, res.error).toBe(true);
    expect((await contact(m.id)).email, "the address is stored as it was").toBe(m.email);
    await expectKept(m.id, "Edit, email in capitals");
  });

  it("CONTROL: a note keeps the choice", async () => {
    const m = await agreed("edda", num(207));
    const res = await updateMember(m.id, editForm(m, num(207), { notes: "Plays Tuesdays" }));
    expect(res.ok, res.error).toBe(true);
    await expectKept(m.id, "Edit, a note");
  });

  it("the number cleared asks again", async () => {
    const m = await agreed("elin", num(208));
    const res = await updateMember(m.id, editForm(m, ""));
    expect(res.ok, res.error).toBe(true);
    await expectAskedAgain(m.id, "Edit, number cleared", { phone: "" });
  });

  it("the secretary's own row, a new number: asks again (Members is a staff door)", async () => {
    const m = await agreed("sec-own", num(209), organizerEmail);
    const res = await updateMember(m.id, editForm(m, num(210)));
    expect(res.ok, res.error).toBe(true);
    await expectAskedAgain(m.id, "Edit, own row", { phone: num(210) });
  });

  it("CONTROL: a first email for a member who had none keeps the choice", async () => {
    const m = await agreed("esme", num(211), "");
    const res = await updateMember(m.id, editForm(m, num(211), { email: at("esme") }));
    expect(res.ok, res.error).toBe(true);
    expect((await contact(m.id)).email, "the first email was saved").toBe(at("esme"));
    await expectKept(m.id, "Edit, first email");
  });

  it("CONTROL: the email cleared, same number, keeps the choice", async () => {
    const m = await agreed("enzo", num(212));
    const res = await updateMember(m.id, editForm(m, num(212), { email: "" }));
    expect(res.ok, res.error).toBe(true);
    expect((await contact(m.id)).email, "the email was cleared").toBe("");
    await expectKept(m.id, "Edit, email cleared");
  });

  it("a member who ticks the box while a new number is being saved: the tick is never carried onto the new number", async () => {
    const m = await neverChose("ella", num(213));
    const ticked = new Date("2026-12-01T09:00:00.000Z");
    let landed = false;
    const realUpdate = appPrisma.member.update.bind(appPrisma.member);
    vi.spyOn(appPrisma.member, "update").mockImplementation((async (args: never) => {
      if (!landed) {
        landed = true;
        // What the member's own box on Messages writes, between Edit's read of the row and its write.
        await prisma.member.update({ where: { id: m.id }, data: { smsOptIn: true, smsOptInAt: ticked } });
      }
      return realUpdate(args);
    }) as never);
    let res: Awaited<ReturnType<typeof updateMember>>;
    try {
      res = await updateMember(m.id, editForm(m, num(214)));
    } finally {
      vi.restoreAllMocks();
    }
    expect(landed, "the tick landed between the read and the write").toBe(true);
    const between = await contact(m.id);
    expect(
      { phone: between.phone, smsOptIn: between.smsOptIn },
      "the new number was saved under a choice made for the number before it",
    ).toEqual({ phone: num(213), smsOptIn: true });
    expect(res.ok, "a save that wrote nothing was answered as saved").toBe(false);
    expect(res.error).toBe(`${m.name}'s details were changed on another screen. Look again before saving.`);

    // Pressed again, the row is read again: the number is saved, and the member is asked again.
    const again = await updateMember(m.id, editForm(m, num(214)));
    expect(again.ok, again.error).toBe(true);
    const after = await contact(m.id);
    expect({ phone: after.phone, smsOptIn: after.smsOptIn }).toEqual({ phone: num(214), smsOptIn: false });
    expect(after.smsOptInAt?.toISOString(), "the date of the choice is kept").toBe(ticked.toISOString());
    expect(after.smsOptOutAt, "no stop is recorded").toBeNull();
  });

  it("a member who unticks the box while a note is being saved: the note never puts the tick back", async () => {
    const m = await agreed("etta", num(215));
    let landed = false;
    const realUpdate = appPrisma.member.update.bind(appPrisma.member);
    vi.spyOn(appPrisma.member, "update").mockImplementation((async (args: never) => {
      if (!landed) {
        landed = true;
        await prisma.member.update({ where: { id: m.id }, data: { smsOptIn: false } });
      }
      return realUpdate(args);
    }) as never);
    let res: Awaited<ReturnType<typeof updateMember>>;
    try {
      res = await updateMember(m.id, editForm(m, num(215), { notes: "Plays Fridays" }));
    } finally {
      vi.restoreAllMocks();
    }
    expect(landed, "the untick landed between the read and the write").toBe(true);
    expect((await contact(m.id)).smsOptIn, "a note turned texts on again for a member who had just said no").toBe(false);
    expect(res.error).toBe(`${m.name}'s details were changed on another screen. Look again before saving.`);

    // Pressed again: the note is saved, and the box is as the member left it.
    const again = await updateMember(m.id, editForm(m, num(215), { notes: "Plays Fridays" }));
    expect(again.ok, again.error).toBe(true);
    expect((await prisma.member.findUniqueOrThrow({ where: { id: m.id } })).notes).toBe("Plays Fridays");
    expect((await contact(m.id)).smsOptIn).toBe(false);
  });
});

describe("Entries: the doors that fill a member's missing number", () => {
  it("Add, by the member's email, with a number: asks again", async () => {
    const m = await agreed("ada", "");
    const res = await addSignup({ name: m.name, email: m.email, phone: num(301), handicap: 12 });
    expect(res.ok, res.error).toBe(true);
    await expectAskedAgain(m.id, "Entries Add by email", { phone: num(301) });
  });

  it("Add, with no email, by the member's name: asks again", async () => {
    const m = await agreed("abe", "");
    const res = await addSignup({ name: m.name, phone: num(302), handicap: 12 });
    expect(res.ok, res.error).toBe(true);
    await expectAskedAgain(m.id, "Entries Add by name", { phone: num(302) });
  });

  it("CONTROL: Add with another number for a member who has one writes nothing on the member", async () => {
    const m = await agreed("ari", num(303));
    const res = await addSignup({ name: m.name, email: m.email, phone: num(304), handicap: 12 });
    expect(res.ok, res.error).toBe(true);
    expect((await contact(m.id)).phone, "the member's own number is not replaced from an entry").toBe(num(303));
    await expectKept(m.id, "Entries Add, member has a number");
  });

  it("a corrected entry's number filling the member's missing one: asks again", async () => {
    const m = await agreed("ama", "");
    const added = await addSignup({ name: m.name, email: m.email, phone: "", handicap: 12 });
    expect(added.ok, added.error).toBe(true);
    const entry = await prisma.player.findFirstOrThrow({ where: { eventId, email: m.email }, select: { id: true } });
    const res = await updateSignup(entry.id, { phone: num(305) });
    expect(res.ok, res.error).toBe(true);
    await expectAskedAgain(m.id, "Entries correction", { phone: num(305) });
  });

  it("the entry list import filling the member's missing number: asks again", async () => {
    const m = await agreed("ana", "");
    const res = await importCsvSignups(`name,email,handicap,phone\n${m.name},${m.email},12,${num(306)}\n`);
    expect(res.error, "the entry list was read").toBeUndefined();
    expect(res.imported).toBe(1);
    await expectAskedAgain(m.id, "entry list import", { phone: num(306) });
  });

  it("putting the field on Members, an entry with no email matched by name: asks again", async () => {
    const m = await agreed("aki", "");
    await prisma.player.create({
      data: { eventId, name: m.name, email: "", phone: num(307), seed: 900, standing: "member", handicap: 12, handicapType: "18", handicapSource: "manual" },
    });
    const res = await addFieldToRoster();
    expect(res.ok, res.error).toBe(true);
    expect(res.linked, "the entry was linked to the member").toBeGreaterThanOrEqual(1);
    await expectAskedAgain(m.id, "field to Members", { phone: num(307) });
  });
});

describe("the text plan reads the choice the member now holds", () => {
  const plan = async () => {
    const ctx = await membershipFor({ email: organizerEmail, role: "admin" }, eventId);
    expect(ctx, "the secretary's messaging context").not.toBeNull();
    return planFanOut(await smsAudienceFor(ctx!, scopeKey("club")), "Frost delay: tee times move back an hour.");
  };

  it("a member whose number was replaced in Edit is listed as not opted in, and the new number is not texted", async () => {
    const m = await agreed("rhea", num(401));
    const res = await updateMember(m.id, editForm(m, num(402)));
    expect(res.ok, res.error).toBe(true);
    expect((await contact(m.id)).phone).toBe(num(402));
    const p = await plan();
    expect(
      p.send.map((r) => r.name),
      "the text plan sends to a number the member never ticked \"text me\" for",
    ).not.toContain(m.name);
    expect(p.skipped).toContainEqual({ name: m.name, reason: "hasn't opted in to texts" });
  });

  it("CONTROL: a member who agreed and kept the number is texted", async () => {
    const m = await agreed("ravi", num(403));
    const p = await plan();
    expect(p.send, "the plan texts a member whose choice and number are both theirs").toContainEqual({
      name: m.name,
      phone: num(403),
      smsOptIn: true,
    });
  });
});

// Last: confirming the code on the entry link may leave this browser signed in as the entrant.
describe("the entry link: the member's own first number", () => {
  // First of the two: its Edit is pressed by the secretary, before any code is confirmed here.
  it("a number cleared by staff, then the member's own first number on the link: stays asked again", async () => {
    const m = await agreed("pam", num(502));
    const cleared = await updateMember(m.id, editForm(m, ""));
    expect(cleared.ok, cleared.error).toBe(true);
    expect((await contact(m.id)).phone, "staff cleared the number").toBe("");
    const res = await enterOnTheLink(token, { name: m.name, email: m.email, handicap: "12", handicapType: "18", phone: num(503), preferredTee: "" });
    expect(res.error).toBeUndefined();
    expect(res.ok).toBe(true);
    // The choice was made for the earlier number, so the member's own new one does not carry it.
    await expectAskedAgain(m.id, "staff cleared, then the link", { phone: num(503) });
  });

  it("CONTROL: a member who gives their first number on the link, at their own proved address, keeps the choice", async () => {
    const m = await agreed("pia", "");
    const res = await enterOnTheLink(token, { name: m.name, email: m.email, handicap: "12", handicapType: "18", phone: num(501), preferredTee: "" });
    expect(res.error).toBeUndefined();
    expect(res.ok).toBe(true);
    expect((await contact(m.id)).phone, "the link filled the member's missing number").toBe(num(501));
    await expectKept(m.id, "entry link, own first number");
  });
});
