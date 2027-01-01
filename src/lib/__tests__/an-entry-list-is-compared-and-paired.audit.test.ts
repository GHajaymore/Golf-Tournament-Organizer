import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PrismaClient } from "@prisma/client";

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
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

/** Run once, as the press is about to ask for the entry lock: the other desk. */
const between = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0 }));
vi.mock("@/lib/services/intake-lock", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/services/intake-lock")>();
  const { landsFreely } = await import("./lands-in-between");
  return {
    ...real,
    withEventIntakeLock: async (...args: Parameters<typeof real.withEventIntakeLock>) => {
      const run = between.run;
      if (run) {
        between.run = null;
        await landsFreely(run);
        between.ran += 1;
      }
      return real.withEventIntakeLock(...args);
    },
  };
});

import { addSignup, importCsvSignups, previewCsvSignups } from "@/app/actions/tournament";
import { EntryListAnswer } from "@/components/EntryListAnswer";
import { openCorrectionOn } from "./correction-fixture";
import { MARK, at, cleanup, secretary, club, asTheSecretary, hold, type Club, type Held } from "./entries-doors-fixtures";
import { wordsOnThePage } from "./drawn-words";

/**
 * AN ENTRY LIST AGAINST THE FIELD, AT THE REAL ACTIONS AND ON REAL ROWS (Golf Product Lead, 28 Dec 2026, h, i and the last page).
 *
 * The hard cases of the design, each with how many of the name are playing afterwards and what the secretary reads: before the import
 * (Check the list) and after it (`EntryListAnswer`, as the screen draws it). Worked from the rulings and not from the code: 1.0 or less
 * apart, or either blank, is one person where Members gives the line's ID, number or email to the name already in; more is two, named.
 *
 * AS THE READER OF THE DESIGN FIXED IT: that an email is on two players with different handicap IDs is said only of a line that GIVES an ID.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/an-entry-list-is-compared-and-paired.audit.test.ts
 */

const prisma = new PrismaClient();
let organizerId = "";
let made = 0;
beforeAll(async () => {
  await cleanup(prisma);
  organizerId = await secretary(prisma);
});
afterAll(async () => {
  try {
    await cleanup(prisma);
  } finally {
    await prisma.$disconnect();
  }
});

const TOM = `${MARK} Tom`;
const WAY = "add them under Add someone new";
const HEAD = "name,email,handicap,handicap id,member number,phone,member or guest";

/** An entry as it stands: under which member (his place in the list held), with what of its own, and off what. */
interface In {
  name?: string;
  under?: number;
  email?: string;
  ghin?: string;
  off: number | null;
  status?: string;
  guest?: boolean;
}
interface Line {
  name?: string;
  email?: string;
  off?: number | string;
  id?: string;
  no?: string;
  phone?: string;
  as?: "member" | "guest";
}
const row = (l: Line) => [l.name ?? TOM, l.email ?? "", l.off ?? "", l.id ?? "", l.no ?? "", l.phone ?? "", l.as ?? ""].join(",");
const file = (...lines: Line[]) => [HEAD, ...lines.map(row)].join("\n");

type Place = Club & { members: string[] };
const enter = (c: Place, e: In, seed: number) =>
  prisma.player.create({
    data: {
      eventId: c.eventId,
      memberId: e.under === undefined ? null : c.members[e.under],
      name: e.name ?? TOM,
      email: e.email ?? "",
      ghin: e.ghin ?? "",
      handicap: e.off ?? 0,
      handicapType: "18",
      handicapSource: e.off === null ? "none" : "manual",
      standing: e.guest ? "guest" : "member",
      seed,
      status: e.status ?? "confirmed",
    },
  });
async function place(held: Omit<Held, "name">[], field: In[], over: { requirePhone?: boolean } = {}): Promise<Place> {
  made += 1;
  const c = await club(prisma, organizerId, `compared ${made}`, 60);
  if (over.requirePhone) await prisma.event.update({ where: { id: c.eventId }, data: { requirePhone: true } });
  const members: string[] = [];
  for (const m of held) members.push(await hold(prisma, c, { name: TOM, ...m }));
  for (const [i, e] of field.entries()) await enter({ ...c, members }, e, i + 1);
  await asTheSecretary(jar, organizerId, c.eventId);
  return { ...c, members };
}
const entries = (c: Club) => prisma.player.findMany({ where: { eventId: c.eventId }, orderBy: { seed: "asc" }, select: { name: true, status: true, email: true, handicap: true, handicapSource: true } });
const playing = async (c: Club) => (await entries(c)).filter((p) => p.status === "confirmed").length;
/** The answer as the screen draws it. */
const answer = (r: Awaited<ReturnType<typeof importCsvSignups>>) =>
  wordsOnThePage(renderToStaticMarkup(createElement(EntryListAnswer, { result: r }))).trim();

/** Check the list, then the import of the same file. `check`: everything Check the list was sent to show. */
async function send(text: string) {
  const seen = await previewCsvSignups(text);
  if (!seen.ok) throw new Error(seen.error);
  const r = await importCsvSignups(text);
  expect(r.error).toBeUndefined();
  expect(seen.rows.filter((p) => !p.skip).length, "Check the list promised another number than the import entered").toBe(r.imported);
  return { seen, check: JSON.stringify(seen), r, said: answer(r) };
}

const FATHER = { ghin: "7001", memberNumber: "101", handicap: 12.4 };
const lent = (id: string, line = 2) => `because Members gives its ${id} to the ${TOM} already in the field: line ${line} (${TOM}).`;
const apart = (n: number, here: string, there: string) =>
  `1 handicap on this list is not the one on Entries and was not changed: line ${n} (${TOM}), ${here} on the list and ${there} on Entries. If the list is right, type it on Entries.`;

describe("an entry filed under a member by his name, and a line with the ID, number or email Members gives that name", () => {
  it("13.4 against 12.4 is one person, named with both figures; 13.5 is two, named; compared in whole tenths", async () => {
    const near = await place([FATHER], [{ under: 0, off: 12.4 }]);
    const a = await send(file({ id: "7001", off: 13.4 }));
    expect(await playing(near)).toBe(1);
    expect(a.said).toContain(`1 line was left out, ${lent("handicap ID")} If it is a different person, ${WAY}, with their email.`);
    expect(a.check).toContain(`1 line will be left out, ${lent("handicap ID")}`);
    expect(a.said).toContain(apart(2, "13.4", "12.4"));
    const far = await place([FATHER], [{ under: 0, off: 12.4 }]);
    const b = await send(file({ id: "7001", off: 13.5 }));
    expect(await playing(far)).toBe(2);
    expect(b.said).toContain(`${TOM} is on this list with the handicap ID Members gives that name, off 13.5. The ${TOM} already in the field plays off 12.4. Both are in the field. If they are one person, remove one on Entries.`);
    expect(b.check).toContain('"besideOne"');
  });

  it("a figure that is the same is said in the first sentence only; a blank on either side is not against; an entry typed 0 is a scratch player", async () => {
    for (const [off, line, count, figures] of [
      [12.4, 12.4, 1, null], [12.4, "", 1, null], [null, "", 1, null], [null, 12.4, 1, apart(2, "12.4", "none")], [0, 12.4, 2, null],
    ] as const) {
      const c = await place([FATHER], [{ under: 0, off }]);
      const { said } = await send(file({ no: "101", off: line }));
      expect(await playing(c), `${off} and ${line}`).toBe(count);
      if (count === 1) expect(said, `${off} and ${line}`).toContain(lent("member number"));
      if (figures) expect(said).toContain(figures);
      else expect(said, `${off} and ${line}`).not.toContain("not the one on Entries");
    }
  });

  it("the line has an email: it is not put on the entry, and she is told where it goes and the way in; the email Members holds is proof on the same terms", async () => {
    const c = await place([FATHER], [{ under: 0, off: 12.4 }]);
    const { said } = await send(file({ id: "7001", off: 12.1, email: at("lent") }));
    expect([await playing(c), (await entries(c))[0].email]).toEqual([1, ""]);
    expect(said).toContain(`${TOM} is already in the field (same handicap ID). The email was not added: add it in the Email box beside the name, on Entries. If it is a different person, ${WAY}, with their email.`);
    expect(said).toContain(apart(2, "12.1", "12.4"));
    const e = await place([{ email: at("held"), handicap: 12.4 }], [{ under: 0, off: 12.4 }]);
    const mail = await send(file({ email: at("held"), off: 12.1 }));
    expect([await playing(e), (await entries(e))[0].email]).toEqual([1, ""]);
    expect(mail.said).toContain(`1 line was left out, ${lent("email")} The email was not added to that entry: add it in the Email box beside the name, on Entries. If it is a different person, ${WAY}.`);
    const son = await place([{ email: at("held-2"), handicap: 12.4 }], [{ under: 0, off: 20.1 }]);
    const two = await send(file({ email: at("held-2"), off: 12.4 }));
    expect(await playing(son)).toBe(2);
    expect(two.said).toContain(`${TOM} is on this list with the email Members gives that name, off 12.4. The ${TOM} already in the field plays off 20.1. Both are in the field.`);
  });

  it("an entry filed under nobody proves nothing with the email Members has: both are in, and named", async () => {
    const c = await place([{ email: at("nobodys"), handicap: 12.4 }], [{ off: 12.4 }]);
    const { said } = await send(file({ email: at("nobodys"), off: 12.4 }));
    expect(await playing(c)).toBe(2);
    expect(said).toContain(`${TOM} is on this list with an email, and a ${TOM} with no email is already in the field. Both are in the field.`);
  });

  it("the son is in by his name, 20.1; the list has the father and the son with his own ID: 2, whether Members holds the father only or both of them, each named", async () => {
    const list = [{ id: "7001", off: 12.4 }, { id: "7002", off: 20.1 }];
    for (const lines of [list, [...list].reverse()]) {
      const c = await place([FATHER], [{ under: 0, off: 20.1 }]);
      const { said } = await send(file(...lines));
      expect(await playing(c)).toBe(2);
      expect(said).toContain("is on this list with the handicap ID Members gives that name, off 12.4.");
      const son = lines.indexOf(list[1]) + 2;
      expect(said).toContain(`1 line was left out, because its handicap ID is not the one Members gives the ${TOM} already in the field: line ${son} (${TOM}). If it is a different person, ${WAY}, with that handicap ID. If the ID in Members is old, correct it in Members.`);
      const both = await place([FATHER, { ghin: "7002", handicap: 20.1 }], [{ under: 0, off: 20.1 }]);
      const held = await send(file(...lines));
      expect(await playing(both)).toBe(2);
      expect(held.said).toContain(`1 line was left out, because its handicap ID is not the one Members gives the ${TOM} already in the field: line ${son} (${TOM}).`);
      expect(held.said).toContain("is on this list with the handicap ID Members gives that name, off 12.4.");
      // The way in it gives: he goes in at one press.
      expect((await addSignup({ name: TOM, email: "", phone: "", ghin: "7002", handicap: 20.1 } as Parameters<typeof addSignup>[0])).ok).toBe(true);
      expect(await playing(both)).toBe(3);
    }
  });

  it("father 12.4 in by name, a line 20.1 with another ID: two, named. What the import then puts on Members does not change what is said", async () => {
    // With an email that is not the father's either, the import puts him on Members before it judges again under the lock.
    for (const [email, held] of [["", 1], [at("another"), 2]] as const) {
      const c = await place([{ ...FATHER, email: at("fathers") }], [{ under: 0, off: 12.4 }]);
      const { said } = await send(file({ id: "7002", email, off: 20.1 }));
      expect([await playing(c), await prisma.member.count({ where: { organizationId: c.orgId } })]).toEqual([2, held]);
      expect(said).toContain(`${TOM} is on this list with a handicap ID that is not the one Members gives that name, off 20.1. The ${TOM} already in the field plays off 12.4. Both are in the field. If they are one person, remove one on Entries.`);
    }
  });

  it("another member number, 1.0 or less apart: out and named by the number; more: in and named", async () => {
    const c = await place([FATHER], [{ under: 0, off: 12.4 }]);
    const { said } = await send(file({ no: "205", off: 12.1 }));
    expect(await playing(c)).toBe(1);
    expect(said).toContain(`because its member number is not the one Members gives the ${TOM} already in the field: line 2 (${TOM}). If it is a different person, ${WAY}, with their email. If the number in Members is old, correct it in Members.`);
    await send(file({ no: "205", off: 20.1 }));
    expect(await playing(c)).toBe(2);
  });
});

describe("the ID on an entry", () => {
  it("twelve ticked from the club's list on old IDs, then a list of new IDs; then Members corrected and the list again: twelve each time, all named", async () => {
    const c = await place([], []);
    const who = Array.from({ length: 12 }, (_, i) => `${MARK} Golfer ${String.fromCharCode(65 + i)}`);
    const members: string[] = [];
    for (const [i, name] of who.entries()) {
      members.push(await hold(prisma, c, { name, ghin: `${7100 + i}`, handicap: 10 + i }));
      await enter({ ...c, members }, { name, under: i, ghin: `${7100 + i}`, off: 10 + i }, i + 1);
    }
    const list = file(...who.map((name, i) => ({ name, id: `${8100 + i}`, off: 10 + i - 0.3 })));
    const first = await send(list);
    expect(await playing(c)).toBe(12);
    expect(first.said).toContain(`12 lines were left out, because their handicap IDs are not the ones Members gives those players, who are already in the field: line 2 (${who[0]}), `);
    expect(first.said).toContain(`and 7 more. If one of them is a different person, ${WAY}, with that handicap ID. If the IDs in Members are old, correct them in Members.`);
    expect(first.said).toContain("12 handicaps on this list are not the ones on Entries and were not changed: ");
    for (const [i, id] of members.entries()) await prisma.member.update({ where: { id }, data: { ghin: `${8100 + i}` } });
    const again = await send(list);
    expect(await playing(c)).toBe(12);
    expect(again.said).toContain("12 lines were left out, because Members gives their handicap ID or member number to players already in the field: ");
  });

  it("his own ID is him, whatever the member number or the email; neither is changed, and both are said", async () => {
    const c = await place([{ memberNumber: "101", handicap: 12.4 }], [{ under: 0, ghin: "7001", email: at("old"), off: 12.4 }]);
    const number = await send(file({ id: "7001", no: "205", off: 30 }));
    expect(number.said).toContain(`${TOM} is already in the field (same handicap ID). The member number on this list is different and was not changed: correct it in Members.`);
    expect(number.said).toContain(apart(2, "30", "12.4"));
    const email = await send(file({ id: "7001", email: at("new"), off: 12.4 }));
    expect(email.said).toContain(`${TOM} is already in the field (same handicap ID). The email on this list is different and was not changed: if it is right, change it in the Email box beside the name, on Entries.`);
    expect((await entries(c)).map((p) => p.email)).toEqual([at("old")]);
  });

  it("an ID of his own that is not his member's, and the line has another: two people, and nothing is said", async () => {
    const c = await place([FATHER], [{ under: 0, ghin: "7009", off: 12.4 }]);
    const { said } = await send(file({ id: "7002", off: 12.4 }));
    expect(await playing(c)).toBe(2);
    expect(said).not.toContain("one person");
  });
});

describe("emails", () => {
  it("two different emails: he goes in and is named, at any handicap; the same list again enters nobody", async () => {
    const c = await place([], [{ email: at("e-old"), off: 12.4 }]);
    const { said } = await send(file({ email: at("e-new"), off: 12.1 }));
    expect(await playing(c)).toBe(2);
    expect(said).toContain(`${TOM} is on this list, off 12.1, with a different email from the ${TOM} already in the field, who plays off 12.4. Both are in the field. If they are one person, remove one on Entries and check the email on the other.`);
    const again = await send(file({ email: at("e-new"), off: 12.1 }));
    expect(await playing(c)).toBe(2);
    expect(again.said).not.toContain("a different email");
  });

  it("one email and two handicap IDs: out and named, against the field and in one file, and the way in it gives works", async () => {
    const c = await place([], [{ email: at("hale"), ghin: "7001", off: 12.4 }]);
    const { said } = await send(file({ email: at("hale"), id: "7002", off: 20.1 }));
    expect(await playing(c)).toBe(1);
    expect(said).toContain(`1 line was left out, because it has the same email as the ${TOM} already in the field and a different handicap ID: line 2 (${TOM}). If it is a different person, ${WAY}, with their own handicap ID and no email.`);
    expect(await addSignup({ name: TOM, email: "", phone: "", ghin: "7002", handicap: 20.1 } as Parameters<typeof addSignup>[0])).toMatchObject({ ok: true });
    expect(await playing(c)).toBe(2);
    const one = await place([], []);
    const inFile = await send(file({ email: at("hale-2"), id: "7001", off: 12.4 }, { email: at("hale-2"), id: "7002", off: 20.1 }));
    expect(await playing(one)).toBe(1);
    expect(inFile.said).toContain(`because it has the same email as another line of that name and a different handicap ID: line 3 (${TOM}).`);
  });

  it("said only of a line that gives an ID, and only where the entry or his member has one: else he is counted, as he always was", async () => {
    for (const [entry, line] of [[{ ghin: "7001" }, {}], [{}, { id: "7002" }]] as const) {
      const c = await place([], [{ email: at("plain"), off: 12.4, ...entry }]);
      const { r, said } = await send(file({ email: at("plain"), off: 12.1, ...line }));
      expect([await playing(c), r.skippedDuplicates]).toEqual([1, 1]);
      expect(said).not.toContain("different handicap ID");
      expect(said).toContain(apart(2, "12.1", "12.4"));
    }
  });
});

describe("the way out it names is the one on Entries", () => {
  it("a list taken after publishing, by a committee correction to the field: withdraw one, in both sentences, and never remove one", async () => {
    const c = await place([{ memberNumber: "101", handicap: 12.4 }, { memberNumber: "101", handicap: 20.1 }], [{ name: `${MARK} Bea`, email: at("bea"), off: 9 }]);
    await prisma.stage.create({ data: { eventId: c.eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
    const list = file({ name: `${MARK} Bea`, off: 20, id: "7009" }, { off: 12.4, no: "101", email: at("dad") }, { off: 20.1, no: "101", email: at("son") });
    const ONE_NUMBER = "Both will be in the field. If they are one person, ";
    // CONTROL: before publishing it is remove one.
    const before = await previewCsvSignups(list);
    expect(before.ok && before.oneNumber?.join(" ")).toContain(`${ONE_NUMBER}remove one on Entries.`);
    await prisma.event.update({ where: { id: c.eventId }, data: { status: "live", launchedAt: new Date() } });
    await openCorrectionOn(prisma, c.eventId, "field");
    const { check, r, said } = await send(list);
    expect([r.imported, await playing(c)]).toEqual([3, 4]);
    expect(check).toContain(`${ONE_NUMBER}withdraw one on Entries.`);
    expect(said).toContain(`${MARK} Bea is on this list with no email, and a ${MARK} Bea with an email is already in the field. Both are in the field. If they are one person, withdraw one on Entries.`);
    expect(check + said).not.toContain("remove one on Entries");
  });

  it("a guest's line gives an email, which is not kept: it is not called a line with no email", async () => {
    const c = await place([], [{ email: at("tom"), off: 12.4 }]);
    const { r, said } = await send(file({ off: 12.4, id: "7002", email: at("guest"), as: "guest" }));
    expect([r.imported, await playing(c)]).toEqual([1, 2]);
    expect(said).toContain(`${TOM} is on this list as a guest, and a ${TOM} with an email is already in the field. Both are in the field. If they are one person, remove one on Entries.`);
  });
});

describe("a player who has left the field", () => {
  it("withdrawn or disqualified, and his line again by email, by ID, by his name or by what Members holds: nobody is entered, he is not said to be in the field, and no handicap is spoken of", async () => {
    for (const status of ["withdrawn", "disqualified"]) {
      for (const [how, entry, line, nameOnly] of [
        ["email", { email: at("gone") }, { email: at("gone") }, false],
        ["ID", { ghin: "7009" }, { id: "7009" }, false],
        ["name", {}, {}, true],
        ["member", { under: 0 }, { id: "7001" }, true],
      ] as const) {
        const c = await place([FATHER], [{ off: 12.4, status, ...entry }]);
        const { seen, said } = await send(file({ off: 12.1, ...line }));
        const all = await entries(c);
        expect(all.map((p) => p.status), `${status} by ${how}`).toEqual([status]);
        const lead = status === "withdrawn" ? "because that player has withdrawn" : "because that player was disqualified";
        expect(said, `${status} by ${how}`).toContain(`1 line was left out, ${lead}: line 2 (${TOM}).`);
        expect(said.includes("press Put back beside their name under Withdrawn, on Entries."), `${status} by ${how}`).toBe(status === "withdrawn");
        expect(said.includes("This list does not change that."), `${status} by ${how}`).toBe(status === "disqualified");
        expect(said.includes(`If it is a different person, ${WAY}, with their email.`), `${status} by ${how}`).toBe(nameOnly);
        expect(said).not.toMatch(/in the field|on Entries and/);
        expect(seen.ok && seen.rows[0].skip).toBeTruthy();
      }
    }
  });

  it("twelve in, one withdrawn and one disqualified, and the list again: still twelve entries, ten playing, and each is said once", async () => {
    const who = Array.from({ length: 12 }, (_, i) => `${MARK} Golfer ${String.fromCharCode(65 + i)}`);
    const c = await place([], who.map((name, i) => ({ name, email: at(`twelve-${i}`), off: 10, status: i === 0 ? "withdrawn" : i === 1 ? "disqualified" : "confirmed" })));
    const { said } = await send(file(...who.map((name, i) => ({ name, email: at(`twelve-${i}`), off: 10 }))));
    expect([(await entries(c)).length, await playing(c)]).toEqual([12, 10]);
    expect(said).toContain(`because that player has withdrawn: line 2 (${who[0]}).`);
    expect(said).toContain(`because that player was disqualified: line 3 (${who[1]}).`);
  });

  it("he has withdrawn, and somebody else of the name is in: the line is his, and Put back is not offered, which would put him in twice", async () => {
    const c = await place([FATHER], [{ under: 0, off: 12.4, status: "withdrawn" }, { email: at("other-tom"), off: 25 }]);
    const { said } = await send(file({ id: "7001", off: 12.4 }));
    expect(await playing(c)).toBe(1);
    expect(said).toContain("because that player has withdrawn");
    expect(said).not.toContain("Put back");
  });
});

describe("lines as they were", () => {
  it("a guest sent again with his email is one entry, counted; one already in by his ID is never told to add a mobile", async () => {
    const c = await place([], [{ guest: true, off: 9 }]);
    const { r } = await send(file({ off: 9, email: at("gus"), as: "guest" }));
    expect([await playing(c), r.skippedDuplicates]).toEqual([1, 1]);
    const p = await place([], [{ ghin: "7001", off: 9 }], { requirePhone: true });
    const known = await send(file({ off: 9, id: "7001" }));
    expect([await playing(p), known.r.skippedInvalid, known.r.noMobile]).toEqual([1, 0, undefined]);
  });

  it("a line with an ID and an entry with nothing at all: out and named, never in the plain count", async () => {
    const c = await place([], [{ off: 12.4 }]);
    const { r, said } = await send(file({ id: "7001", off: 12.1 }));
    expect([await playing(c), r.skippedDuplicates]).toEqual([1, 0]);
    expect(said).toContain(`1 line was left out, because a ${TOM} is already in the field and nothing on this list tells the two apart: line 2 (${TOM}). The ${TOM} in the field has no handicap ID, member number or email. If it is a different person, ${WAY}, with their email.`);
    expect(said).toContain(apart(2, "12.1", "12.4"));
    // He has an ID and the line only a number: the second sentence would be untrue.
    await place([], [{ ghin: "7001", off: 12.4 }]);
    const has = await send(file({ no: "102", off: 12.4 }));
    expect(has.said).toContain("nothing on this list tells the two apart");
    expect(has.said).not.toContain("has no handicap ID, member number or email");
  });
});

describe("a member number that Members gives to two of one name", () => {
  const DAD = at("dad");
  const TWO = [{ email: DAD, memberNumber: "101", handicap: 12.4 }, { memberNumber: "101", handicap: 20.1 }];
  const father: Line = { email: DAD, off: 12.4, no: "101" };
  const son: Line = { off: 20.1, no: "101" };
  const PAIRED = lent("member number");
  const PAST = `because Members has 2 people of that name and member number, and that many are already in or on this list: line `;

  const CASES: Array<[what: string, field: In[], lines: Line[], count: number, says: string[]]> = [
    ["nobody in: both", [], [father, son], 2, ["is on this list twice with member number 101, and Members has two people of that name and number. Both are in the field."]],
    ["both in, the list again at new figures", [{ under: 0, email: DAD, off: 12.4 }, { off: 20.1 }], [{ off: 12.1, no: "101" }, { off: 20.3, no: "101" }], 2,
      ["2 lines were left out, because Members gives their handicap ID or member number to players already in the field: ", "12.1 on the list and 12.4 on Entries", "20.3 on the list and 20.1 on Entries"]],
    ["the father alone, his line again with no email", [{ under: 0, off: 12.4 }], [{ off: 12.1, no: "101" }], 1, [PAIRED, apart(2, "12.1", "12.4")]],
    ["the father alone, the son's line", [{ under: 0, off: 12.4 }], [son], 2,
      [`${TOM} is on this list with member number 101, off 20.1. A ${TOM} already in the field has that number and plays off 12.4. Members has two people of that name and number. Both are in the field. If they are one person, remove one on Entries.`]],
    ["the father alone, the son off the same figure with no email", [{ under: 0, off: 12.4 }], [{ off: 12.4, no: "101" }], 1, [PAIRED, `${WAY}, with their email.`]],
    ["both in, a third line", [{ under: 0, off: 12.4 }, { under: 1, off: 20.1 }], [{ off: 16, no: "101" }], 2, [PAST, `If it is a different person, ${WAY}, with their email.`]],
    ["both in, a third line with an email of his own", [{ under: 0, off: 12.4 }, { under: 1, off: 20.1 }], [{ off: 16, no: "101", email: at("third") }], 2, [PAST]],
    ["the father by his email, a line near him with another", [{ under: 0, email: DAD, off: 12.4 }], [{ off: 12.1, no: "101", email: at("dad-new") }], 2,
      [`with the same member number and a different email from the ${TOM} already in the field, who plays off 12.4.`]],
  ];
  it("the worked cases, in both orders of the file, sent three times: the number playing never grows after the first", async () => {
    for (const [what, field, lines, count, says] of CASES) {
      for (const order of [lines, [...lines].reverse()]) {
        const c = await place(TWO, field);
        const { said } = await send(file(...order));
        expect(await playing(c), what).toBe(count);
        for (const words of says) expect(said, what).toContain(words);
        for (const time of ["again", "a third time"]) {
          await send(file(...order));
          expect(await playing(c), `${what}, ${time}`).toBe(count);
        }
      }
    }
  });

  it("the other desk enters the father while the press waits: his line is judged again on the field as it is, and what is said is that answer", async () => {
    const c = await place(TWO, []);
    between.ran = 0;
    between.run = () => enter(c, { under: 0, off: 12.4 }, 1);
    const r = await importCsvSignups(file({ off: 12.1, no: "101" }, son));
    expect([between.ran, await playing(c)]).toEqual([1, 2]);
    expect(answer(r)).toContain(`1 line was left out, ${PAIRED}`);
    expect(answer(r)).toContain(apart(2, "12.1", "12.4"));
    expect(answer(r)).toContain(`A ${TOM} already in the field has that number and plays off 12.4.`);
  });
});

describe("the field changes while the press waits", () => {
  it("his entry is removed by the other desk: his line was left out at the start and stays out, counted, and the rest go in", async () => {
    const c = await place([], [{ ghin: "7001", off: 12.4 }]);
    between.ran = 0;
    between.run = () => prisma.player.deleteMany({ where: { eventId: c.eventId, name: TOM } });
    const r = await importCsvSignups(file({ id: "7001", off: 12.4 }, { name: `${MARK} Ann`, id: "7002", off: 9 }));
    expect([between.ran, r.imported, r.skippedDuplicates, (await entries(c)).map((p) => p.name)]).toEqual([1, 1, 1, [`${MARK} Ann`]]);
  });
});

describe("the ordinary week: names first, then the club's list with everything on it, then the same again", () => {
  it("twelve names, then twelve with handicap and ID, at new figures; twice more: twelve each time, all named", async () => {
    const c = await place([], []);
    const who = Array.from({ length: 12 }, (_, i) => `${MARK} Golfer ${String.fromCharCode(65 + i)}`);
    for (const [i, name] of who.entries()) await hold(prisma, c, { name, ghin: `${7100 + i}`, memberNumber: `${200 + i}`, handicap: 10 + i });
    expect((await send([HEAD, ...who].join("\n"))).r.imported).toBe(12);
    const list = file(...who.map((name, i) => ({ name, id: `${7100 + i}`, off: 9.7 + i })));
    for (const time of [1, 2, 3]) {
      const { r, said } = await send(list);
      expect([r.imported, await playing(c)], `time ${time}`).toEqual([0, 12]);
      expect(said).toContain("12 lines were left out, because Members gives their handicap ID or member number to players already in the field: ");
      expect(said).toContain("12 handicaps on this list are not the ones on Entries");
      expect(said).toContain("9.7 on the list and none on Entries");
    }
  });
});
