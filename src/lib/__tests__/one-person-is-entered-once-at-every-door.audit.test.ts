import "dotenv/config";
import { createElement, isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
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

/** Run once, as a press that has looked at the field is about to ask for the entry lock: the other desk's press goes in there. */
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

import RegistrationPage from "@/app/(app)/registration/page";
import RosterPage from "@/app/(app)/roster/page";
import { addMembersToEvent, addWholeRosterToEvent, importCsvMembers } from "@/app/actions/roster";
import { replaceInTeeSheet } from "@/app/actions/tee-sheet";
import { addSignup, importCsvSignups, previewCsvSignups } from "@/app/actions/tournament";
import { EntryListAnswer } from "@/components/EntryListAnswer";
import { rosterForEvent } from "@/lib/services/roster";
import { wordsOnThePage } from "./drawn-words";
import { MARK, TOM, asTheSecretary, at, cleanup, club, csv, hold, secretary, type Club } from "./entries-doors-fixtures";

/**
 * ONE PERSON IS ENTERED ONCE, WHICHEVER DOOR HE COMES BACK BY, AND A SECOND PERSON OF THE NAME STILL GOES IN (Golf, 30 Dec 2026).
 *
 * The entry list, Add someone new, the tick, the whole roster and the tee sheet's guest, on real rows. Every expected figure is worked by
 * hand from the ruling:
 *   1. O'Brien is O’Brien, whichever mark was typed. O'Hale and OHale are two.
 *   2. The same name with the same handicap ID ON THE ENTRY is that player. The ID its member lends says nothing.
 *   3. An entry filed by its name alone under a member whose own ID is on another line, more than 1.0 away, is not that member's: the
 *      line within 1.0 whose ID Members gives another of the name is that entry. One line for one entry, the nearest.
 *   4. A new email does not make another man of the one entered with that ID.
 *   5. "Hale, Ann" is Ann Hale at Add someone new and on the tee sheet.
 *   6. Another email and another member number, and no handicap ID: he goes in, and is named.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/one-person-is-entered-once-at-every-door.audit.test.ts
 */

const prisma = new PrismaClient();
let organizerId = "";
beforeAll(async () => {
  await cleanup(prisma);
  organizerId = await secretary(prisma);
});
beforeEach(() => {
  between.run = null;
  between.ran = 0;
});
afterAll(async () => {
  try {
    await cleanup(prisma);
  } finally {
    await prisma.$disconnect();
  }
});

const started = async (label: string, limit = 60): Promise<Club> => {
  const c = await club(prisma, organizerId, `once ${label}`, limit);
  await asTheSecretary(jar, organizerId, c.eventId);
  return c;
};
const field = (c: Club) =>
  prisma.player.findMany({ where: { eventId: c.eventId }, orderBy: { seed: "asc" }, select: { id: true, name: true, email: true, ghin: true, handicap: true, status: true, memberId: true } });
const handicaps = async (c: Club) => (await field(c)).map((p) => p.handicap).sort((a, b) => a - b);

/** An entry as it was made before today. */
interface In {
  name?: string;
  ghin?: string;
  email?: string;
  off?: number | null;
  under?: string;
  status?: string;
  standing?: string;
}
let seeds = 0;
const seat = async (c: Club, e: In = {}) =>
  (
    await prisma.player.create({
      data: {
        eventId: c.eventId,
        name: e.name ?? TOM,
        ghin: e.ghin ?? "",
        email: e.email ?? "",
        memberId: e.under ?? null,
        handicap: e.off ?? 12.4,
        handicapSource: e.off === null ? "none" : "manual",
        standing: e.standing ?? "member",
        seed: (seeds += 1),
        status: e.status ?? "confirmed",
      },
    })
  ).id;

type Typed = Parameters<typeof addSignup>[0];
const add = (typed: Partial<Typed> = {}) => addSignup({ name: TOM, email: "", phone: "", ghin: "", handicap: 12.4, ...typed } as Typed);

interface Line {
  name?: string;
  email?: string;
  off?: number | "";
  id?: string;
  no?: string;
}
const list = (...lines: Line[]) => csv("name,email,handicap,handicap id,member number", ...lines.map((l) => [l.name ?? TOM, l.email ?? "", l.off ?? "", l.id ?? "", l.no ?? ""].join(",")));
/** Check the list, then the import of the same file: what each says, as words. */
async function send(text: string) {
  const seen = await previewCsvSignups(text);
  if (!seen.ok) throw new Error(seen.error);
  const r = await importCsvSignups(text);
  expect(r.error).toBeUndefined();
  expect(seen.rows.filter((p) => !p.skip).length, "Check the list promised another number than the import entered").toBe(r.imported);
  // The sentence of a line that goes in is put together on the screen, from what Check the list sends of it.
  const beside = seen.rows.flatMap((p) => (p.skip || !p.besideOne ? [] : [p.besideOne.about?.why ?? "an email"]));
  return { beside, check: JSON.stringify(seen), said: wordsOnThePage(renderToStaticMarkup(createElement(EntryListAnswer, { result: r }))).trim() };
}
const bothWays = <T,>(lines: T[]): Array<[string, T[]]> => [["as written", lines], ["the other way up", [...lines].reverse()]];

type Part = ReactElement<Record<string, unknown>>;
/** Every part of a page as it was handed over. None of them is drawn. */
function partsOf(node: unknown): Part[] {
  if (Array.isArray(node)) return node.flatMap((n) => partsOf(n));
  if (!isValidElement(node)) return [];
  const part = node as unknown as Part;
  return [part, ...Object.values(part.props).flatMap((value) => partsOf(value))];
}
const given = <T,>(page: unknown, prop: string): T[] => {
  const part = partsOf(page).find((p) => Array.isArray(p.props[prop]));
  if (!part) throw new Error(`STAGING: nothing on the page is given ${prop}`);
  return part.props[prop] as T[];
};
/** What Members, the picker on Entries and the whole roster's button each say of a member. */
async function marks(c: Club, memberId: string) {
  const members = given<{ id: string; entered: boolean; entryStatus: string }>(await RosterPage({ searchParams: Promise.resolve({}) }), "members");
  const onMembers = members.find((m) => m.id === memberId);
  const picker = (await rosterForEvent(c.eventId)).find((m) => m.id === memberId);
  return { members: onMembers?.entryStatus, picker: picker?.entered, leftOut: picker?.leftOut };
}
const IS_IN = { members: "in", picker: true, leftOut: null };

/* ------------------------------------------------------------------ 1. the mark in O'Brien */

describe("1. a name with a mark in it, typed with any of them", () => {
  const PAT = `${MARK} Pat O'Brien`;
  const OTHERS = ["\u2019", "\u2018", "\u02BC", "`", "\u00B4"].map((mark) => `${MARK} Pat O${mark}Brien`);

  it("Add someone new, and a list: refused and left out, 1 in the field", async () => {
    const c = await started("marks");
    expect((await add({ name: PAT })).ok).toBe(true);
    for (const other of OTHERS) {
      expect(await add({ name: other }), other).toMatchObject({ ok: false, error: expect.stringContaining(`${PAT} is already in the field under that name.`) });
      await send(list({ name: other, off: 12.4 }));
      expect(await field(c), other).toHaveLength(1);
    }
  });

  it("the Members' import finds him, and adds nobody", async () => {
    const c = await started("marks on Members");
    await hold(prisma, c, { name: PAT, handicap: 12.4 });
    const r = await importCsvMembers(csv("name,handicap,member number", `${OTHERS[0]},12.4,101`));
    expect(r.error).toBeUndefined();
    expect(await prisma.member.findMany({ where: { organizationId: c.orgId }, select: { name: true, memberNumber: true } })).toEqual([{ name: PAT, memberNumber: "101" }]);
  });

  it("a guest waiting for approval is shown beside the player of that name", async () => {
    const c = await started("a guest waits");
    await seat(c, { name: PAT });
    for (const name of [OTHERS[0], `"O'Brien, ${MARK} Pat"`.replaceAll('"', ""), `${MARK} Pam O'Brien`]) await seat(c, { name, standing: "guest", status: "pending" });
    const rows = given<{ name: string; sameNameAs: string }>(await RegistrationPage(), "guestRows");
    expect(rows.map((g) => g.sameNameAs)).toEqual([PAT, PAT, ""]);
  });

  it("control: O'Hale and OHale are two, at Add and on a list", async () => {
    const c = await started("two names");
    expect((await add({ name: `${MARK} Al O'Hale` })).ok).toBe(true);
    expect((await add({ name: `${MARK} Al OHale` })).ok).toBe(true);
    await send(list({ name: `${MARK} Bo O'Hale`, off: 9 }, { name: `${MARK} Bo OHale`, off: 9 }));
    expect(await field(c)).toHaveLength(4);
  });
});

/* ------------------------------------------------------------------ 2. ticked, beside his own ID */

describe("2. in under his own handicap ID with no email, and on Members with that ID", () => {
  const his = { name: TOM, ghin: "7001", handicap: 12.4 };

  it("ticked: he is counted as already in, 1 in the field; Members, the picker and the button all say he is in", async () => {
    const c = await started("ticked");
    await seat(c, { ghin: "7001" });
    const tom = await hold(prisma, c, his);
    expect(await marks(c, tom)).toEqual(IS_IN);
    expect(await addMembersToEvent([tom])).toMatchObject({ ok: true, added: 0, skipped: 1 });
    expect(await field(c)).toHaveLength(1);
  });

  it("the whole roster in one press: he is in already, and only the other member goes in", async () => {
    const c = await started("whole roster");
    await seat(c, { ghin: "007 001" });
    await hold(prisma, c, his);
    const ann = await hold(prisma, c, { name: `${MARK} Ann Hale`, handicap: 9 });
    expect(await addWholeRosterToEvent([ann])).toMatchObject({ ok: true, added: 1, alreadyIn: 1, leftOut: [] });
    expect(await field(c)).toHaveLength(2);
  });

  it("two records of one name and one ID, the entry filed under the first: tick, button and Members answer alike of both", async () => {
    const c = await started("two records");
    const first = await hold(prisma, c, his);
    expect(await addMembersToEvent([first])).toMatchObject({ added: 1 });
    const second = await hold(prisma, c, his);
    for (const id of [first, second]) expect(await marks(c, id)).toEqual(IS_IN);
    expect(await addMembersToEvent([second])).toMatchObject({ added: 0, skipped: 1 });
    expect(await field(c)).toHaveLength(1);
  });

  it("withdrawn under his own ID: a tick does not enter him again, and the button names him as withdrawn", async () => {
    const c = await started("withdrawn, ticked");
    await seat(c, { ghin: "7001", status: "withdrawn" });
    const tom = await hold(prisma, c, his);
    expect(await marks(c, tom)).toEqual({ members: "out", picker: true, leftOut: "withdrawn" });
    expect(await addMembersToEvent([tom])).toMatchObject({ added: 0, skipped: 1 });
    expect(await field(c)).toHaveLength(1);
  });

  it("waiting for a place under his own ID: ticked, not entered again", async () => {
    const c = await started("waiting, ticked");
    await seat(c, { ghin: "7001", status: "waitlisted" });
    const tom = await hold(prisma, c, his);
    expect(await marks(c, tom)).toEqual({ members: "waitlisted", picker: true, leftOut: null });
    expect(await addMembersToEvent([tom])).toMatchObject({ added: 0, skipped: 1 });
    expect(await field(c)).toHaveLength(1);
  });

  it.each([["the tick lands while he is being added", true], ["he is added while the tick is pressed", false]])("two desks at once, %s: 1", async (_what, tickLands) => {
    const c = await started(`two desks ${tickLands}`);
    // Two records of him, so an Add with a new email is filed under neither: nothing but the name and the ID says he is one man.
    const tom = await hold(prisma, c, { ...his, email: at("tom") });
    await hold(prisma, c, his);
    const ticks = () => addMembersToEvent([tom]);
    const adds = () => add({ ghin: "7001", email: at("desk") });
    between.run = tickLands ? ticks : adds;
    await (tickLands ? adds : ticks)();
    expect(between.ran, "STAGING: the other desk never pressed").toBe(1);
    expect(await field(c)).toHaveLength(1);
  });

  it("control: father in under 7001; the son, 7002, by a tick, by Add with an email and by a list: 2 each time", async () => {
    for (const door of ["tick", "add", "list"] as const) {
      const c = await started(`the son by ${door}`);
      await seat(c, { ghin: "7001" });
      if (door === "add") expect((await add({ ghin: "7002", email: at("son"), handicap: 20.1 })).ok).toBe(true);
      if (door === "list") await send(list({ id: "7002", off: 20.1 }));
      if (door === "tick") {
        const son = await hold(prisma, c, { name: TOM, ghin: "7002", handicap: 20.1 });
        expect(await marks(c, son)).toEqual({ members: "out", picker: false, leftOut: null });
        expect(await addMembersToEvent([son])).toMatchObject({ added: 1 });
      }
      expect(await handicaps(c), door).toEqual([12.4, 20.1]);
    }
  });

  it("control: a Tom with no ID ticked beside 7001 goes in; and so does the second record where the ID is only the one its member lends", async () => {
    const c = await started("no ID on one");
    await seat(c, { ghin: "7001" });
    const other = await hold(prisma, c, { name: TOM, handicap: 9 });
    expect(await addMembersToEvent([other])).toMatchObject({ added: 1 });
    expect(await field(c)).toHaveLength(2);

    const lent = await started("an ID that is lent");
    const first = await hold(prisma, lent, his);
    await seat(lent, { under: first, off: 20.1 });
    const second = await hold(prisma, lent, his);
    expect(await marks(lent, second)).toEqual({ members: "out", picker: false, leftOut: "same-name" });
    expect(await addMembersToEvent([second])).toMatchObject({ added: 1 });
    expect(await field(lent)).toHaveLength(2);
  });

  it("control: forty members ticked, 40 in; ticked again, nobody more", async () => {
    const c = await started("forty ticked");
    const ids: string[] = [];
    for (let i = 0; i < 40; i += 1) ids.push(await hold(prisma, c, { name: `${MARK} Golfer ${String.fromCharCode(65 + (i % 26))}${i < 26 ? "" : "a"}`, ghin: i % 2 ? `${8000 + i}` : "", handicap: 10 }));
    expect(await addMembersToEvent(ids)).toMatchObject({ added: 40, skipped: 0 });
    expect(await addMembersToEvent(ids)).toMatchObject({ added: 0, skipped: 40 });
    expect(await field(c)).toHaveLength(40);
  });
});

/* ------------------------------------------------------------------ 3. filed under his father */

describe("3. the son is in by his name at 20.1, filed under his father; the list has the two of them with their IDs", () => {
  const father: Line = { id: "7001", off: 12.4 };
  const son: Line = { id: "7002", off: 20.1 };
  /** Members holds the father, the entry goes in by the name alone, and the others are put on Members after it. */
  async function place(label: string, own: Line = { off: 20.1 }, others: Array<[id: string, off: number]> = [["7002", 20.1]], dad: { email?: string; memberNumber?: string } = {}) {
    const c = await started(`filed ${label}`);
    const dadId = await hold(prisma, c, { name: TOM, ghin: "7001", handicap: 12.4, ...dad });
    await send(list(own));
    expect((await field(c)).map((p) => [p.memberId, p.ghin]), "STAGING: he is not in by his name under his father").toEqual([[dadId, ""]]);
    for (const [ghin, handicap] of others) await hold(prisma, c, { name: TOM, ghin, handicap });
    return c;
  }
  const leftOut = (line: number) =>
    `1 line was left out, because its handicap ID is not the one Members gives the ${TOM} already in the field: line ${line} (${TOM}). If it is a different person, add them under Add someone new, with that handicap ID. If the ID in Members is old, correct it in Members.`;

  it.each(bothWays([father, son]))("%s: the father goes in and the son is named, 12.4 and 20.1; the list again, and the son's line alone, add nobody", async (way, lines) => {
    const c = await place(way);
    const { said, check } = await send(list(...lines));
    expect(await handicaps(c)).toEqual([12.4, 20.1]);
    const at = lines.indexOf(son) + 2;
    expect(said).toContain(leftOut(at));
    expect(check).toContain(`line ${at} (${TOM})`);
    expect(said).toContain(`${TOM} is on this list with the handicap ID Members gives that name, off 12.4. The ${TOM} already in the field plays off 20.1. Both are in the field. If they are one person, remove one on Entries.`);
    await send(list(...lines));
    expect(await handicaps(c), "the same list again").toEqual([12.4, 20.1]);
    expect((await send(list(son))).said).toContain(leftOut(2));
    expect(await handicaps(c), "his line alone, with the father's ID on another entry").toEqual([12.4, 20.1]);
  });

  it.each(bothWays([father, { id: "7002", off: 20.6 }, { id: "7003", off: 20.2 }]))("three Toms, %s: the nearest, 20.2, is the one entered, and 20.6 goes in", async (way, lines) => {
    const c = await place(`three ${way}`, { off: 20.1 }, [["7002", 20.6], ["7003", 20.2]]);
    await send(list(...lines));
    expect(await handicaps(c)).toEqual([12.4, 20.1, 20.6]);
    await send(list(...lines));
    expect(await handicaps(c), "the same list again").toEqual([12.4, 20.1, 20.6]);
  });

  it.each(bothWays([father, { id: "7003", off: 20.3 }, { id: "7002", off: 19.9 }]))("two as near as each other, %s: the lower figure is the one entered, whichever is first in the file", async (way, lines) => {
    const c = await place(`equal ${way}`, { off: 20.1 }, [["7002", 19.9], ["7003", 20.3]]);
    await send(list(...lines));
    expect(await handicaps(c)).toEqual([12.4, 20.1, 20.3]);
  });

  it.each(bothWays([father, { id: "7003", off: 20.1 }, { id: "7002", off: 20.1 }]))("two on the same figure, %s: the lower ID is the one entered", async (way, lines) => {
    const c = await place(`same figure ${way}`, { off: 20.1 }, [["7002", 20.1], ["7003", 20.1]]);
    await send(list(...lines));
    expect((await field(c)).map((p) => p.ghin).sort()).toEqual(["", "7001", "7003"]);
  });

  it("his line twice in the file: he is the one entered still; with no handicap on it nothing says he is, and he goes in", async () => {
    const twice = await place("twice");
    await send(list(father, son, { ...son, off: 20.4 }));
    expect(await handicaps(twice)).toEqual([12.4, 20.1]);
    const blank = await place("no handicap on his line");
    await send(list(father, { id: "7002" }));
    expect((await field(blank)).map((p) => p.ghin).sort()).toEqual(["", "7001", "7002"]);
  });

  it.each(bothWays<Line>([{ id: "7001", off: 12.4, no: "101" }, { id: "7002", off: 20.1, no: "101" }, { off: 20.3, no: "101" }]))("three Toms on one member number, %s: one line is the one entered, and the other two go in", async (way, lines) => {
    const c = await place(`one number ${way}`, { off: 20.1 }, [], { memberNumber: "101" });
    for (const ghin of ["7002", ""]) await hold(prisma, c, { name: TOM, ghin, memberNumber: "101", handicap: 20.1 });
    await send(list(...lines));
    expect(await handicaps(c)).toEqual([12.4, 20.1, 20.3]);
  });

  it("he has withdrawn: he is not entered again, and is named with Put back; waiting for a place: he waits still", async () => {
    const c = await place("withdrawn");
    await prisma.player.updateMany({ where: { eventId: c.eventId }, data: { status: "withdrawn" } });
    const { said } = await send(list(father, son));
    expect((await field(c)).map((p) => [p.handicap, p.status])).toEqual([[20.1, "withdrawn"], [12.4, "confirmed"]]);
    expect(said).toContain("Put back");
    const w = await place("waiting");
    await prisma.player.updateMany({ where: { eventId: w.eventId }, data: { status: "waitlisted" } });
    await send(list(father, son));
    expect((await field(w)).map((p) => [p.handicap, p.status])).toEqual([[20.1, "waitlisted"], [12.4, "confirmed"]]);
  });

  it("1.0 is the edge: a son at 21.1 is the one entered, and one at 21.2 goes in", async () => {
    for (const [off, all] of [[21.1, [12.4, 20.1]], [21.2, [12.4, 20.1, 21.2]]] as const) {
      const c = await place(`edge ${off}`);
      await send(list(father, { id: "7002", off }));
      expect(await handicaps(c)).toEqual(all);
    }
  });

  it.each([
    ["he is off 12.4, and the son's line 12.9", { off: 12.4 }, {}],
    ["he has no handicap", {}, {}],
    ["his father's email is on it", { off: 20.1, email: at("dad") }, { email: at("dad") }],
  ] as const)("control: the father's line is the one entered, for %s: the father is left out and the son goes in, 2", async (what, own, dad) => {
    for (const [way, lines] of bothWays<Line>([father, { id: "7002", off: 12.9 }])) {
      const c = await place(`the father's ${what} ${way}`, own, [["7002", 12.9]], dad);
      await send(list(...lines));
      expect((await field(c)).map((p) => p.ghin), way).toEqual(["", "7002"]);
    }
  });

  it("control: nothing says he is not his father's where the father's ID is on no line and no entry; and by two member numbers with no ID both go in", async () => {
    const c = await place("the son's line alone");
    expect((await send(list(son))).said).toContain(`the handicap ID Members gives another ${TOM}, off 20.1.`);
    expect(await handicaps(c)).toEqual([20.1, 20.1]);
    const n = await started("filed by number");
    await hold(prisma, n, { name: TOM, memberNumber: "101", handicap: 12.4 });
    await send(list({ off: 20.1 }));
    await hold(prisma, n, { name: TOM, memberNumber: "205", handicap: 20.1 });
    await send(list({ no: "101", off: 12.4 }, { no: "205", off: 20.1 }));
    expect(await handicaps(n)).toEqual([12.4, 20.1, 20.1]);
  });
});

/* ------------------------------------------------------------------ 4. his ID again, with a new email */

describe("4. Add someone new: his handicap ID again, with an email the entry has not", () => {
  it("in the field: refused by the ID, in those words, 1", async () => {
    const c = await started("a new email");
    expect((await add({ ghin: "7001" })).ok).toBe(true);
    expect(await add({ ghin: "7001", email: at("fresh") })).toEqual({ ok: false, error: `${TOM} is already in the field with handicap ID 7001.` });
    expect(await field(c)).toHaveLength(1);
  });

  it("withdrawn: refused by the ID, with Put back, 1", async () => {
    const c = await started("a new email, withdrawn");
    expect((await add({ ghin: "7001" })).ok).toBe(true);
    await prisma.player.updateMany({ where: { eventId: c.eventId }, data: { status: "withdrawn" } });
    expect(await add({ ghin: "7001", email: at("fresh") })).toEqual({
      ok: false,
      error: `${TOM} is already entered with handicap ID 7001 but has withdrawn — press Put back beside their name under Withdrawn rather than adding a second entry.`,
    });
    expect(await field(c)).toHaveLength(1);
  });

  it("the email is asked first: a father and a son who share one are refused by the email, whatever the ID", async () => {
    const c = await started("one email");
    const said = { ok: false, error: `${TOM} is already in the field with that email.` };
    expect((await add({ ghin: "7001", email: at("family") })).ok).toBe(true);
    expect(await add({ ghin: "7002", email: at("family"), handicap: 20.1 })).toEqual(said);
    expect(await add({ ghin: "7001", email: at("family") })).toEqual(said);
    expect(await field(c)).toHaveLength(1);
  });

  it("control: the ID is only the one his member lends, and a new email is typed: he goes in; with another name on that ID, she goes in", async () => {
    const c = await started("a lent ID");
    await hold(prisma, c, { name: TOM, ghin: "7001", handicap: 12.4 });
    expect((await add()).ok).toBe(true);
    expect((await add({ ghin: "7001", email: at("fresh") })).ok).toBe(true);
    expect((await add({ name: `${MARK} Ann Hale`, ghin: "7001", email: at("ann") })).ok).toBe(true);
    expect(await field(c)).toHaveLength(3);
  });

  it("control: withdrawn, and nothing known of him: his name stays free", async () => {
    const c = await started("nothing known");
    await seat(c, { status: "withdrawn" });
    expect((await add({ ghin: "7001", email: at("free") })).ok).toBe(true);
    expect((await add({ name: "Hale, " + `${MARK} Tom`, ghin: "7002" })).ok).toBe(true);
    expect(await field(c)).toHaveLength(3);
  });
});

/* ------------------------------------------------------------------ 5. one name, written two ways */

describe("5. one name written two ways", () => {
  const ANN = `${MARK} Ann Hale`;
  const JOSE = `${MARK} Jos\u00e9 Nunez`;
  const TWO_WAYS = [[ANN, `Hale, ${MARK} Ann`], [ANN, `${MARK} Ann  Hale`], [JOSE, `${MARK} Jose Nunez`]];

  it.each(TWO_WAYS)("Add someone new: %s is in, and %s is refused, naming the one entered, 1", async (entered, typed) => {
    const c = await started(`two ways ${typed}`);
    expect((await add({ name: entered })).ok).toBe(true);
    const r = await add({ name: typed });
    expect(r.ok).toBe(false);
    expect(r.error).toContain(`${entered} is already in the field under that name. If this is a different ${entered}, `);
    expect(await field(c)).toHaveLength(1);
  });

  it("two desks at once, Ann Hale and Hale, Ann: 1", async () => {
    const c = await started("two ways at once");
    between.run = () => add({ name: ANN });
    expect((await add({ name: `Hale, ${MARK} Ann` })).ok).toBe(false);
    expect(between.ran, "STAGING: the other desk never pressed").toBe(1);
    expect(await field(c)).toHaveLength(1);
  });

  it.each(TWO_WAYS)("the tee sheet: %s is in, and a guest %s is refused, the sheet and the field as they were; another name steps in", async (entered, typed) => {
    const c = await started(`tee sheet ${typed}`);
    await seat(c, { name: entered });
    const [bo, cy] = [await seat(c, { name: `${MARK} Bo Park` }), await seat(c, { name: `${MARK} Cy Ode` })];
    const savedAt = "2026-11-28T18:00:00.000Z";
    const teeSheet = JSON.stringify({ savedAt, startType: "tee", groups: [{ name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: [bo, cy] }] });
    const { id } = await prisma.stage.create({ data: { eventId: c.eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, teeSheet } });
    const steps = (name: string) => replaceInTeeSheet(id, savedAt, bo, { kind: "guest", name, index: "12.4" }, "no-show");
    const before = await field(c);
    expect(await steps(typed)).toEqual({ ok: false, error: `${entered} is already in this tournament. Choose them from the list.` });
    expect(await field(c)).toEqual(before);
    expect((await prisma.stage.findUniqueOrThrow({ where: { id } })).teeSheet).toBe(teeSheet);
    expect(await steps(`${MARK} Di Roe`)).toMatchObject({ ok: true });
  });
});

/* ------------------------------------------------------------------ 6. another email and another number */

describe("6. in on one email and member number; the list gives another email and another number, and no ID", () => {
  const A = at("a");
  const B = at("b");
  const line: Line = { email: B, no: "205", off: 12.1 };
  const NAMED = `${TOM} is on this list, off 12.1, with a different email from the ${TOM} already in the field, who plays off 12.4. Both are in the field. If they are one person, remove one on Entries and check the email on the other.`;
  async function place(label: string, others: Array<{ ghin?: string; memberNumber?: string; email?: string }> = [], own: In = {}, his: { ghin?: string } = {}) {
    const c = await started(`numbers ${label}`);
    const under = await hold(prisma, c, { name: TOM, memberNumber: "101", email: A, handicap: 12.4, ...his });
    await seat(c, { under, email: A, ...own });
    for (const m of others) await hold(prisma, c, { name: TOM, handicap: 12.1, ...m });
    return c;
  }

  it("he goes in, 2, and is named on Check the list and after the import; the list again adds nobody and says nothing", async () => {
    const c = await place("two");
    const { beside, said } = await send(list(line));
    expect(await handicaps(c)).toEqual([12.1, 12.4]);
    expect(beside).toEqual(["emails"]);
    expect(said).toContain(NAMED);
    const again = await send(list(line));
    expect(await handicaps(c)).toEqual([12.1, 12.4]);
    expect(again.said).not.toContain("a different email");
  });

  it("a father and a son with other emails and numbers, the son not on Members: both in, and he is named", async () => {
    const c = await place("a son");
    const { beside, said } = await send(list({ ...line, off: 28 }));
    expect(await handicaps(c)).toEqual([12.4, 28]);
    expect(beside).toEqual(["emails"]);
    expect(said).toContain(`${TOM} is on this list, off 28, with a different email from the ${TOM} already in the field, who plays off 12.4.`);
  });

  it("the one entered is waiting for a place: he goes in beside him, and is named", async () => {
    const c = await place("a waiting list", [], { status: "waitlisted" });
    const { beside, said } = await send(list(line));
    expect(beside).toEqual(["emails"]);
    expect(said).toContain(`a different email from the ${TOM} who already has an entry, off 12.4.`);
    expect(await field(c)).toHaveLength(2);
  });

  it.each([
    ["the handicap IDs differ too", { ...line, id: "7002" }, [], { ghin: "7001" }, { ghin: "7001" }],
    ["Members holds 205 on another of the name", line, [{ memberNumber: "205" }], {}, {}],
    ["Members holds that email on another of the name", line, [{ email: B }], {}, {}],
    ["Members holds the line's ID on another of the name", { ...line, id: "7002" }, [{ ghin: "7002" }], {}, {}],
    ["the one entered has withdrawn", line, [], { status: "withdrawn" }, {}],
  ] as Array<[string, Line, Array<{ ghin?: string; memberNumber?: string; email?: string }>, In, { ghin?: string }]>)("%s: he goes in, 2, and nothing is said", async (what, says, others, own, his) => {
    const c = await place(what, others, own, his);
    const { beside, said } = await send(list(says));
    expect(await handicaps(c)).toEqual([12.1, 12.4]);
    expect(beside).toEqual([]);
    expect(said).not.toContain("different email");
    expect(said).not.toContain("one person");
  });

  it("control: the one entered has withdrawn, and only the email is another: said, as it is today", async () => {
    const c = await place("withdrawn, one email", [], { status: "withdrawn" });
    const { said } = await send(list({ email: B, off: 12.1 }));
    expect(await field(c)).toHaveLength(2);
    expect(said).toContain(`${TOM} is on this list, off 12.1, with a different email from the ${TOM} who already has an entry, off 12.4.`);
  });

  it("control: forty names, the list sent twice: 40, and nobody is said to be anybody", async () => {
    const c = await started("forty");
    const forty = list(...Array.from({ length: 40 }, (_, i): Line => ({ name: `${MARK} Golfer ${String.fromCharCode(65 + (i % 26))}${i < 26 ? "" : "a"}`, off: 10, email: at(`golfer${i}`), no: `${300 + i}` })));
    for (const when of ["once", "again"]) {
      const { beside, said } = await send(forty);
      expect(beside, when).toEqual([]);
      expect(said, when).not.toContain("one person");
      expect(await field(c), when).toHaveLength(40);
    }
  });
});
