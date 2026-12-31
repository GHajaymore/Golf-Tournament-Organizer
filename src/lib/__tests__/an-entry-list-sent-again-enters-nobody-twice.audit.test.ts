import "dotenv/config";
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
}));
vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));

/** Run once, as an import that has read the field is about to ask for the entry lock: the other desk's list goes in there. */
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
import { addMembersToEvent } from "@/app/actions/roster";
import { MARK, TOM, asTheSecretary, at, cleanup, club, csv, hold, secretary, type Club, type Held } from "./entries-doors-fixtures";

/**
 * AN ENTRY LIST SENT AGAIN ENTERS NOBODY TWICE, AND LOSES NOBODY (Golf, 28 Dec 2026, h and then i), ON REAL ROWS.
 *
 * A club sends its entry list, and later a fuller one: the same people, now with handicap IDs, member numbers or emails. Written by the
 * tests' own hand from Golf's ruling, without the cure in sight. Each expected figure is worked here in words or by plain sums.
 *
 * THE RULE. An entry made from a name alone is filed under the member of that name, and gave nothing itself. A line of the name with a
 * handicap ID, a member number or that member's email is the same person where the line's handicap and the ENTRY's are 1.0 or less apart,
 * or where either is blank: left out, and named. More than 1.0 apart, both are in the field, and named. A typed 0 is a handicap, and not a
 * blank. So it is where the line's ID or number is ANOTHER than the member's: the one on file says who the member is, not who the entry is.
 *   - An ID given for the entry itself is that golfer's, whatever the handicap, the number or the email on the line.
 *   - A number Members gives to two of one name (an email is held once only): an entry answers for at most one line, the nearest within 1.0; the others go
 *     in while fewer of the name are in than Members has on it; past that they are left out, and named.
 *   - Two emails that differ, with no handicap ID that says one person, are two entries, named. One email is never on two entries.
 *
 * WHAT IS ASKED OF THE ANSWERS. The field is read in the database. "Named" is asked of whatever the two actions give back, and not of any
 * one field of it: `said` below leaves out what every line of a file has anyway (its own row on Check the list) and what is about something
 * else (who has no member, a tee, a figure nobody could read).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/an-entry-list-sent-again-enters-nobody-twice.audit.test.ts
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

/* ------------------------------------------------------------------ what an answer says */

const ABOUT_SOMETHING_ELSE = new Set(["notLinked", "teesNotSet", "teesLine", "unread", "columnsSaid", "unknownColumns"]);
const EVERY_ROW_HAS = new Set(["name", "handicapLabel", "rosterName"]);

/** Every word and figure an answer gives back, but for the two lists above. */
function said(answer: object): Array<string | number> {
  const found: Array<string | number> = [];
  const walk = (value: unknown) => {
    if (typeof value === "string" || typeof value === "number") found.push(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") for (const [key, inside] of Object.entries(value)) if (!ABOUT_SOMETHING_ELSE.has(key)) walk(inside);
  };
  const { rows, ...rest } = answer as { rows?: object[] };
  walk(rest);
  for (const row of rows ?? []) walk(Object.fromEntries(Object.entries(row).filter(([key]) => !EVERY_ROW_HAS.has(key))));
  return found;
}
const names = (answer: object, name: string) => said(answer).some((s) => typeof s === "string" && s.includes(name));
/** A handicap, as a figure or inside a sentence: 12.1, and never the 12.1 of 112.1 or 12.15. */
const tellsFigure = (answer: object, figure: number) =>
  said(answer).some((s) => (typeof s === "number" ? s === figure : new RegExp(`(^|[^\\d.])${String(figure).replace(".", "\\.")}(?!\\.?\\d)`).test(s)));

interface Answers {
  check: object;
  after: object;
}
/** Checks the list, then imports it, as the secretary does. */
async function send(list: string): Promise<Answers> {
  const check = await previewCsvSignups(list);
  expect(check.ok, `Check the list refused the file: ${check.ok ? "" : check.error}`).toBe(true);
  const after = await importCsvSignups(list);
  expect(after.error, "the import refused the file").toBeUndefined();
  return { check, after };
}
const notNamed = (a: Answers, name: string, when: string): string[] => [
  ...(names(a.check, name) ? [] : [`${when}: Check the list does not name ${name}`]),
  ...(names(a.after, name) ? [] : [`${when}: the answer after the import does not name ${name}`]),
];

/** Fails with everything that was wrong, one to a line. */
const nothingWrong = (wrong: string[]) => expect(wrong.length, `\n${wrong.join("\n")}\n`).toBe(0);

const fieldOf = (c: Club) =>
  prisma.player.findMany({
    where: { eventId: c.eventId },
    orderBy: { seed: "asc" },
    select: { id: true, name: true, email: true, handicap: true, handicapType: true, handicapSource: true, memberId: true, status: true, standing: true },
  });

const started = async (label: string, limit = 40): Promise<Club> => {
  const c = await club(prisma, organizerId, `again ${label}`, limit);
  await asTheSecretary(jar, organizerId, c.eventId);
  return c;
};

/* ------------------------------------------------------------------ twelve people */

const TWELVE = ["Ann Lee", "Bo Park", "Cy Ode", "Di Roe", "Ed Fox", "Flo Gray", "Gus Hill", "Ivy Nash", "Jon Kerr", "Kit Moss", "Lil Dunn", "Max Webb"].map((n, i) => ({
  name: `${MARK} ${n}`,
  other: `"${n.split(" ")[1]}, ${MARK} ${n.split(" ")[0]}"`,
  ghin: String(7101 + i),
  number: String(201 + i),
  email: at(n.toLowerCase().replace(" ", "-")),
  // 4.3, 5.3 ... 15.3
  handicap: (43 + i * 10) / 10,
}));
type Person = (typeof TWELVE)[number];

const holdAll = async (c: Club) => {
  for (const p of TWELVE) await hold(prisma, c, { name: p.name, email: p.email, memberNumber: p.number, ghin: p.ghin, handicap: p.handicap });
};
const listOf = (heading: string, cellsOf: (p: Person) => string, people: Person[] = TWELVE) => csv(`name${heading}`, ...people.map(cellsOf));
const BARE = listOf("", (p) => p.name);
const WITH_HANDICAPS = listOf(",handicap", (p) => `${p.name},${p.handicap}`);
/** An index a little lower than on the first list, 0.3, as one good score makes it. */
const lower = (p: Person) => (Math.round(p.handicap * 10) - 3) / 10;
const FULLER: Array<[what: string, list: string]> = [
  ["handicap IDs", listOf(",handicap,handicap id", (p) => `${p.name},${lower(p)},${p.ghin}`)],
  ["member numbers", listOf(",handicap,member number", (p) => `${p.name},${lower(p)},${p.number}`)],
  ["emails", listOf(",handicap,email", (p) => `${p.name},${lower(p)},${p.email}`)],
];

const twelveOnce = (field: Awaited<ReturnType<typeof fieldOf>>, when: string): string[] => {
  const wrong = field.length === 12 ? [] : [`${when}: ${field.length} entries, not 12`];
  for (const p of TWELVE) {
    const n = field.filter((e) => e.name === p.name).length;
    if (n === 0) wrong.push(`${when}: ${p.name} is not in the field`);
  }
  return wrong;
};
/** A long list names the first five and counts the rest (Golf, no. 12, sentence A: "... and 7 more"). */
const fiveNamed = (a: Answers, when: string): string[] =>
  (["check", "after"] as const).flatMap((where) => {
    const n = TWELVE.filter((p) => names(a[where], p.name)).length;
    return n >= 5 ? [] : [`${when}: ${n} of the twelve left out are named ${where === "check" ? "at Check the list" : "after the import"}, not at least 5`];
  });

describe("twelve names, and then a fuller list of the same twelve, where Members holds what the fuller list adds", () => {
  for (const [first, list] of [["names alone", BARE], ["names and handicaps", WITH_HANDICAPS]] as const) {
    it.each(FULLER)(`${first}, then with %s: still 12, the ones left out are named, and the same file again changes nothing`, async (what, fuller) => {
      const c = await started(`${first} ${what}`);
      await holdAll(c);
      await send(list);
      expect(await fieldOf(c), "the first list").toHaveLength(12);
      const before = await fieldOf(c);
      const second = await send(fuller);
      const wrong = [...twelveOnce(await fieldOf(c), `with ${what}`), ...fiveNamed(second, `with ${what}`)];
      await send(fuller);
      wrong.push(...twelveOnce(await fieldOf(c), `with ${what}, the same file again`));
      nothingWrong(wrong);
      expect(await fieldOf(c), "nothing of the second list is put on an entry").toEqual(before);
    });
  }

  it("names, then IDs, then numbers, then emails, then the first list, one after the other: 12 after each", async () => {
    const c = await started("one after the other");
    await holdAll(c);
    const wrong: string[] = [];
    for (const [what, list] of [["names", BARE], ...FULLER, ["names again", BARE], ...FULLER] as Array<[string, string]>) {
      await send(list);
      wrong.push(...twelveOnce(await fieldOf(c), what));
    }
    nothingWrong(wrong);
  });

  it("control: the same list of names, and of names and handicaps, sent again: 12", async () => {
    for (const [what, list] of [["names", BARE], ["names and handicaps", WITH_HANDICAPS]]) {
      const c = await started(`same ${what}`);
      await holdAll(c);
      await send(list);
      await send(list);
      nothingWrong(twelveOnce(await fieldOf(c), what));
    }
  });

  it("the fuller list is the club system's, names the other way round and IDs with zeros in front: 12", async () => {
    const c = await started("other way round");
    await holdAll(c);
    await send(WITH_HANDICAPS);
    await send(listOf(",handicap,handicap id", (p) => `${p.other},${p.handicap},000${p.ghin}`));
    nothingWrong(twelveOnce(await fieldOf(c), "names the other way round"));
  });

  it("three people: every one of the three is named, at Check and after the import", async () => {
    const three = TWELVE.slice(0, 3);
    const wrong: string[] = [];
    for (const [what, heading, more] of [["handicap ID", "handicap id", (p: Person) => p.ghin], ["member number", "member number", (p: Person) => p.number]] as const) {
      const c = await started(`three ${what}`);
      await holdAll(c);
      await send(listOf(",handicap", (p) => `${p.name},${p.handicap}`, three));
      const second = await send(listOf(`,handicap,${heading}`, (p) => `${p.name},${p.handicap},${more(p)}`, three));
      const n = (await fieldOf(c)).length;
      if (n !== 3) wrong.push(`${what}: ${n} entries, not 3`);
      for (const p of three) wrong.push(...notNamed(second, p.name, what));
    }
    nothingWrong(wrong);
  });

  it("a thirteenth person on the fuller list: 13, he is in once, and the twelve are not entered again", async () => {
    const c = await started("a thirteenth");
    await holdAll(c);
    await send(WITH_HANDICAPS);
    const NEW = `${MARK} Ned Orr`;
    const list = `${FULLER[0][1]}\n${NEW},18.2,7999`;
    await send(list);
    await send(list);
    const field = await fieldOf(c);
    expect([field.length, field.filter((e) => e.name === NEW).length]).toEqual([13, 1]);
  });

  it("two of the twelve wait for a place, one has withdrawn and one is disqualified: no list enters any of them again, and those two are named", async () => {
    const wrong: string[] = [];
    for (const [what, list] of [["the same list", WITH_HANDICAPS], ...FULLER] as Array<[string, string]>) {
      const c = await started(`waiting and withdrawn ${what}`, 10);
      await holdAll(c);
      await send(WITH_HANDICAPS);
      const gone = [[TWELVE[4].name, "withdrawn"], [TWELVE[7].name, "disqualified"]];
      for (const [name, status] of gone) await prisma.player.updateMany({ where: { eventId: c.eventId, name }, data: { status } });
      const before = (await fieldOf(c)).map((e) => `${e.name}: ${e.status}`);
      expect(before.filter((e) => e.endsWith("waitlisted")), "two were to wait for a place").toHaveLength(2);
      const answers = await send(list);
      const after = (await fieldOf(c)).map((e) => `${e.name}: ${e.status}`);
      if (after.join() !== before.join()) wrong.push(`${what}: ${after.length} entries, or another status, and it was ${before.length}`);
      for (const [name, status] of gone) wrong.push(...notNamed(answers, name, `${what}, ${status}`));
    }
    nothingWrong(wrong);
  });

  it.each([["IDs", "handicap id"], ["member numbers", "member number"]])("twelve with old %s in Members, and a list of twelve new ones: 12, and the ones left out are named", async (what, heading) => {
    const wrong: string[] = [];
    for (const [first, list] of [["names", BARE], ["names and handicaps", WITH_HANDICAPS]]) {
      const c = await started(`new ${what} ${first}`);
      await holdAll(c);
      await send(list);
      const others = listOf(`,handicap,${heading}`, (p) => `${p.name},${lower(p)},9${p.ghin}`);
      wrong.push(...fiveNamed(await send(others), `${first} first`), ...twelveOnce(await fieldOf(c), `${first} first`));
      await send(others);
      wrong.push(...twelveOnce(await fieldOf(c), `${first} first, the same file again`));
    }
    nothingWrong(wrong);
  });

  it("the same own ID with a changed member number, for all twelve: 12, and the ones left out are named", async () => {
    const c = await started("own IDs, other numbers");
    await holdAll(c);
    await send(FULLER[0][1]);
    const answers = await send(listOf(",handicap,handicap id,member number", (p) => `${p.name},${lower(p)},${p.ghin},9${p.number}`));
    nothingWrong([...twelveOnce(await fieldOf(c), "other numbers"), ...fiveNamed(answers, "other numbers")]);
  });

  it.each([["with emails on Members", true], ["with none", false]])("the twelve are ticked from the club's list, %s; then a list of new IDs, and again once Members has the new IDs: 12 each time, and named", async (label, emails) => {
    const c = await started(`ticked ${label}`);
    await holdAll(c);
    if (!emails) await prisma.member.updateMany({ where: { organizationId: c.orgId }, data: { email: "" } });
    const held = await prisma.member.findMany({ where: { organizationId: c.orgId }, select: { id: true, name: true } });
    expect((await addMembersToEvent(held.map((m) => m.id))).added, "the twelve were not ticked in").toBe(12);
    const list = listOf(",handicap,handicap id", (p) => `${p.name},${lower(p)},9${p.ghin}`);
    const wrong = [...fiveNamed(await send(list), "new IDs"), ...twelveOnce(await fieldOf(c), "new IDs")];
    for (const p of TWELVE) await prisma.member.updateMany({ where: { organizationId: c.orgId, name: p.name }, data: { ghin: `9${p.ghin}` } });
    wrong.push(...fiveNamed(await send(list), "corrected on Members"), ...twelveOnce(await fieldOf(c), "corrected on Members"));
    nothingWrong(wrong);
  });

  it("the names go in from the other desk while the list with IDs is being imported: 12, and the ones left out are named", async () => {
    const c = await started("two desks");
    await holdAll(c);
    between.run = () => importCsvSignups(WITH_HANDICAPS);
    const after = await importCsvSignups(FULLER[0][1]);
    expect([after.error, between.ran], "the other desk's list did not go in between").toEqual([undefined, 1]);
    const n = TWELVE.filter((p) => names(after, p.name)).length;
    nothingWrong([...twelveOnce(await fieldOf(c), "two desks"), ...(n >= 5 ? [] : [`${n} of the twelve left out are named after the import, not at least 5`])]);
  });
});

/* ------------------------------------------------------------------ the two handicaps */

/** A handicap as a file has it: the figure, and the holes it is for. */
type Cell = [figure: string, holes: "18" | "9"];
const x = (figure: string, holes: "18" | "9" = "18"): Cell => [figure, holes];
const inWords = ([figure, holes]: Cell) => `${figure === "" ? "none" : figure}${holes === "9" ? " over nine" : ""}`;

/** `apart` is worked by hand, over eighteen: a nine-hole figure is doubled, and a plus handicap is below 0. */
const HANDICAPS: Array<[entry: Cell, line: Cell, apart: string, people: 1 | 2]> = [
  [x("12.4"), x("12.4"), "0", 1],
  [x("12.4"), x("12.1"), "0.3", 1],
  [x("12.4"), x("13.4"), "1.0", 1],
  [x("12.4"), x("11.4"), "1.0", 1],
  [x("8.3"), x("7.3"), "1.0", 1],
  [x("12.4"), x("13.5"), "1.1", 2],
  [x("12.4"), x("11.3"), "1.1", 2],
  [x("+0.5"), x("0.5"), "1.0", 1],
  [x("+0.6"), x("0.5"), "1.1", 2],
  [x("12.4"), x(""), "nothing on the line", 1],
  [x(""), x("12.4"), "nothing on the entry", 1],
  [x(""), x(""), "nothing on either", 1],
  [x("0"), x("12.4"), "12.4", 2],
  [x("12.4"), x("0"), "12.4", 2],
  [x("0"), x("1.0"), "1.0", 1],
  [x("0"), x(""), "nothing on the line", 1],
  [x("12.4"), x("6.2", "9"), "0", 1],
  [x("6.2", "9"), x("12.4"), "0", 1],
  [x("12.4"), x("6.7", "9"), "1.0, 13.4 over eighteen", 1],
  [x("12.4"), x("6.8", "9"), "1.2, 13.6 over eighteen", 2],
  [x("12.4"), x("12.4", "9"), "12.4, 24.8 over eighteen", 2],
  [x("6.2", "9"), x("6.2"), "6.2, the entry is 12.4 over eighteen", 2],
];

const HEADS = "name,handicap,holes,handicap id,member number,email";
const line = (name: string, [figure, holes]: Cell, more: { id?: string; number?: string; email?: string } = {}) =>
  `${name},${figure},${figure === "" ? "" : holes},${more.id ?? ""},${more.number ?? ""},${more.email ?? ""}`;
const figureOf = ([figure]: Cell) => (figure === "" ? 0 : figure.startsWith("+") ? -Number(figure.slice(1)) : Number(figure));

/** What the fuller line has that Members gives to the one Tom it holds, with and without an address of its own. */
const SHOWN = [
  ["the handicap ID", { id: "7001" }],
  ["the member number", { number: "101" }],
  ["the handicap ID and an email", { id: "7001", email: at("line") }],
  ["the member number and an email", { number: "101", email: at("line") }],
] as const;

describe("Tom is in by his name, under the one Tom Members holds; then a line with that Tom's ID or number", () => {
  it.each(HANDICAPS.map(([entry, second, apart, people]) => [`${inWords(entry)} in the field, ${inWords(second)} on the line (apart: ${apart}): ${people}`, entry, second, people] as const))(
    "%s, named, and the same line again changes nothing",
    async (_title, entry, second, people) => {
      const wrong: string[] = [];
      for (const [i, [what, more]] of SHOWN.entries()) {
        const c = await started(`table ${inWords(entry)} ${inWords(second)} ${i}`);
        await hold(prisma, c, { name: TOM, ghin: "7001", memberNumber: "101", handicap: figureOf(entry) });
        await send(csv(HEADS, line(TOM, entry)));
        const [first] = await fieldOf(c);
        expect(first?.memberId, `${what}: the first entry is not under the Tom of Members, so this row asks nothing`).toBeTruthy();
        const list = csv(HEADS, line(TOM, second, more));
        const answers = await send(list);
        const field = await fieldOf(c);
        if (field.length !== people) wrong.push(`${what}: ${field.length} in the field, not ${people}`);
        else wrong.push(...notNamed(answers, TOM, what));
        // The entry already there keeps what it had, a blank included.
        const kept = field.find((e) => e.id === first.id);
        if (JSON.stringify([kept?.handicap, kept?.handicapSource, kept?.email]) !== JSON.stringify([first.handicap, first.handicapSource, first.email])) wrong.push(`${what}: the first entry was changed`);
        await send(list);
        const again = (await fieldOf(c)).length;
        if (again !== field.length) wrong.push(`${what}: the same line again made ${again} of ${field.length}`);
      }
      nothingWrong(wrong);
    },
  );

  it("the entry's handicap is the one that counts, whatever stands on Members by then", async () => {
    const wrong: string[] = [];
    for (const [entered, onMembers, people] of [["12.4", 20.1, 1], ["20.1", 12.4, 2], ["", 30, 1]] as const) {
      for (const [what, more] of SHOWN.slice(0, 2)) {
        const c = await started(`members say ${entered || "none"} ${what}`);
        const tom = await hold(prisma, c, { name: TOM, ghin: "7001", memberNumber: "101", handicap: 12.4 });
        await send(csv(HEADS, line(TOM, x(entered))));
        await prisma.member.update({ where: { id: tom }, data: { handicap: onMembers } });
        await send(csv(HEADS, line(TOM, x("12.4"), more)));
        const n = (await fieldOf(c)).length;
        if (n !== people) wrong.push(`${what}, ${entered || "none"} on the entry, ${onMembers} on Members, 12.4 on the line: ${n} in the field, not ${people}`);
      }
    }
    nothingWrong(wrong);
  });

  it("left out with another handicap than the entry's: both figures are said, at Check and after the import", async () => {
    const wrong: string[] = [];
    for (const [what, more] of SHOWN) {
      const c = await started(`both figures ${what}`);
      await hold(prisma, c, { name: TOM, ghin: "7001", memberNumber: "101", handicap: 12.4 });
      await send(csv(HEADS, line(TOM, x("12.4"))));
      const answers = await send(csv(HEADS, line(TOM, x("12.1"), more)));
      for (const where of ["check", "after"] as const) for (const figure of [12.1, 12.4]) if (!tellsFigure(answers[where], figure)) wrong.push(`${what}: ${figure} is not said (${where})`);
    }
    nothingWrong(wrong);
  });

  it("the father has his son's name and his son's handicap: he is left out and named, and Add player with his email lets him in", async () => {
    const c = await started("one handicap");
    await hold(prisma, c, { name: TOM, ghin: "7001", handicap: 12.4 });
    await send(csv(HEADS, line(TOM, x("12.4"))));
    const answers = await send(csv(HEADS, line(TOM, x("12.4"), { id: "7001" })));
    const wrong = notNamed(answers, TOM, "the father");
    const n = (await fieldOf(c)).length;
    if (n !== 1) wrong.push(`${n} in the field after the list, not 1`);
    const added = await addSignup({ name: TOM, email: at("dad"), handicap: 12.4 });
    if (!added.ok) wrong.push(`Add player with his email: ${added.error}`);
    if ((await fieldOf(c)).filter((e) => e.email === at("dad")).length !== 1) wrong.push("the father is not in after Add player");
    nothingWrong(wrong);
  });
});

/* ------------------------------------------------------------------ a father and a son */

const FATHER: Held = { name: TOM, memberNumber: "101", handicap: 12.4 };
const SON: Held = { name: TOM, memberNumber: "101", handicap: 20.1 };
const father = line(TOM, x("12.4"), { number: "101" });
const son = line(TOM, x("20.1"), { number: "101" });
const FAMILY = csv(HEADS, father, son);
const handicapsIn = async (c: Club) => (await fieldOf(c)).map((e) => e.handicap).sort((a, b) => a - b);

describe("a father, 12.4, and a son, 20.1, of one name on one member number", () => {
  const family = async (label: string, dad: Partial<Held> = {}) => {
    const c = await started(label);
    await hold(prisma, c, { ...FATHER, ...dad });
    await hold(prisma, c, SON);
    return c;
  };

  it.each([["the father first", FAMILY], ["the son first", csv(HEADS, son, father)]])("one press, %s: both are in and named, and the list a second and a third time adds nobody", async (label, list) => {
    const c = await family(`one press ${label}`);
    const answers = await send(list);
    expect(await handicapsIn(c)).toEqual([12.4, 20.1]);
    const wrong = notNamed(answers, TOM, "the first time");
    for (const when of ["second", "third"]) {
      await send(list);
      const now = await handicapsIn(c);
      if (now.length !== 2) wrong.push(`the ${when} time: ${now.join(" and ")} in the field`);
    }
    nothingWrong(wrong);
  });

  it.each([["the father, then the son", father, son], ["the son, then the father", son, father]])("two presses, %s: both are in, the second is named, and the family's list after that adds nobody", async (label, one, two) => {
    const c = await family(`two presses ${label}`);
    await send(csv(HEADS, one));
    const answers = await send(csv(HEADS, two));
    const wrong = notNamed(answers, TOM, "the second press");
    const both = await handicapsIn(c);
    if (both.join() !== "12.4,20.1") wrong.push(`after two presses the field has ${both.join(" and ")}, not 12.4 and 20.1`);
    await send(FAMILY);
    const after = await handicapsIn(c);
    if (after.join() !== "12.4,20.1") wrong.push(`after the family's list the field has ${after.join(" and ")}, not 12.4 and 20.1`);
    nothingWrong(wrong);
  });

  /** The cases Golf worked (i, point 2), and two more by the same steps: who is in first, the list, and who is in the field after it. */
  const CASES: Array<[what: string, first: "nobody" | "the father" | "both", lines: string[], after: number[], figures: number[]]> = [
    ["nobody is in, and both lines come", "nobody", ["12.4", "20.1"], [12.4, 20.1], []],
    ["nobody is in, and the two lines are 0.3 apart", "nobody", ["12.4", "12.1"], [12.1, 12.4], []],
    ["both are in, and the list comes again at 12.1 and 20.3", "both", ["12.1", "20.3"], [12.4, 20.1], [12.1, 12.4, 20.3, 20.1]],
    ["the father is in, and his line comes again at 12.1", "the father", ["12.1"], [12.4], [12.1, 12.4]],
    ["the father is in, and the son's line comes at 20.1", "the father", ["20.1"], [12.4, 20.1], []],
    ["the father is in, and the son's line comes at the father's 12.4", "the father", ["12.4"], [12.4], []],
    ["the father is in, and both lines come, the son's within 1.0 of him", "the father", ["12.4", "12.9"], [12.4, 12.9], []],
    ["both are in, and a third line comes at 16.0", "both", ["16.0"], [12.4, 20.1], []],
  ];
  it.each(CASES)("%s: the right ones are in, and named, whichever line is first and however the father came in", async (what, first, lines, expected, figures) => {
    const wrong: string[] = [];
    const orders = new Set<string>();
    for (const email of first === "nobody" ? [""] : ["", at("father")]) {
      for (const way of ["as written", "turned round"]) {
        const when = `${email ? "the father in by his email" : "nobody in by an email"}, ${way}`;
        const c = await family(`case ${what} ${when}`.slice(0, 120), { email: at("father") });
        const seated = [line(TOM, x("12.4"), { number: "101", email }), son].slice(0, first === "both" ? 2 : first === "the father" ? 1 : 0);
        if (seated.length > 0) await send(csv(HEADS, ...seated));
        expect(await fieldOf(c), "the first list").toHaveLength(seated.length);
        // A line of somebody else stands beside a line on its own, so both orders of the file are asked there too.
        const rows = [...lines.map((figure) => line(TOM, x(figure), { number: "101" })), ...(lines.length === 1 ? [line(`${MARK} Cal`, x("9.0"))] : [])];
        const list = csv(HEADS, ...(way === "as written" ? rows : [...rows].reverse()));
        orders.add(list);
        const answers = await send(list);
        const toms = (await fieldOf(c)).filter((e) => e.name === TOM).map((e) => e.handicap).sort((a, b) => a - b);
        if (toms.join() !== expected.join()) wrong.push(`${when}: ${toms.join(" and ")} in the field, not ${expected.join(" and ")}`);
        wrong.push(...notNamed(answers, TOM, when));
        for (const where of ["check", "after"] as const) for (const figure of figures) if (!tellsFigure(answers[where], figure)) wrong.push(`${when}: ${figure} is not said (${where})`);
      }
    }
    expect(orders.size, "both orders of the file were not reached").toBe(2);
    nothingWrong(wrong);
  });

  it("each has an email of his own: a line on their number with another email goes in, named, while one of the two is missing, and is left out, named, when both are in", async () => {
    const wrong: string[] = [];
    for (const [when, seated] of [["one of the two is in", 1], ["both are in", 2]] as const) {
      const c = await family(`own emails ${when}`, { email: at("father") });
      await send(csv(HEADS, ...[line(TOM, x("12.4"), { number: "101", email: at("father") }), line(TOM, x("20.1"), { number: "101", email: at("son") })].slice(0, seated)));
      expect(await fieldOf(c), "the first list").toHaveLength(seated);
      const list = csv(HEADS, line(TOM, x("12.4"), { number: "101", email: at("another") }));
      wrong.push(...notNamed(await send(list), TOM, when));
      await send(list);
      const n = (await fieldOf(c)).length;
      if (n !== 2) wrong.push(`${when}: ${n} in the field, not 2`);
    }
    nothingWrong(wrong);
  });

  it("control: Members has one Tom on 101, in by his email, and a line has the number: left out and named", async () => {
    const c = await started("one on the number");
    await hold(prisma, c, { ...FATHER, email: at("father") });
    await send(csv(HEADS, line(TOM, x("12.4"), { email: at("father") })));
    const answers = await send(csv(HEADS, father));
    nothingWrong(notNamed(answers, TOM, "the line"));
    expect(await fieldOf(c)).toHaveLength(1);
  });
});

describe("the son, 20.1, is in by his name alone, under his father's record; then the father's own line at 12.4", () => {
  it.each([
    ["his handicap ID", { id: "7001" }],
    ["his member number", { number: "101" }],
    ["his handicap ID and a new email", { id: "7001", email: at("new") }],
    ["the email Members holds", { email: at("father") }],
  ])("with %s: he enters beside his son, is named with both handicaps, and the list of the two again adds nobody", async (what, more) => {
    const c = await started(`son then father ${what}`);
    await hold(prisma, c, { name: TOM, ghin: "7001", memberNumber: "101", email: at("father"), handicap: 12.4 });
    const his = line(TOM, x("20.1"));
    await send(csv(HEADS, his));
    const answers = await send(csv(HEADS, line(TOM, x("12.4"), more)));
    const wrong = notNamed(answers, TOM, "the father");
    for (const where of ["check", "after"] as const) for (const figure of [12.4, 20.1]) if (!tellsFigure(answers[where], figure)) wrong.push(`${figure} is not said (${where})`);
    const both = await handicapsIn(c);
    if (both.join() !== "12.4,20.1") wrong.push(`the field has ${both.join(" and ")}, not 12.4 and 20.1`);
    await send(csv(HEADS, his, line(TOM, x("12.4"), more)));
    const after = await handicapsIn(c);
    if (after.join() !== both.join()) wrong.push(`the list of the two again: ${after.join(" and ")} in the field, and it was ${both.join(" and ")}`);
    nothingWrong(wrong);
  });

  it("the other way: the father is in at 12.4 and the son's line is only a name at 20.1: he is in the field, or he is named after the import, and never only counted", async () => {
    const wrong: string[] = [];
    for (const [what, email] of [["the father has no email", ""], ["the father has an email", at("father")]]) {
      const c = await started(`only a name ${email ? "email" : "none"}`);
      await hold(prisma, c, { name: TOM, ghin: "7001", email, handicap: 12.4 });
      await send(csv(HEADS, line(TOM, x("12.4"), { id: "7001", email })));
      const answers = await send(csv(HEADS, line(TOM, x("20.1"))));
      if ((await fieldOf(c)).length !== 2) wrong.push(...notNamed(answers, TOM, what));
    }
    nothingWrong(wrong);
  });
});

/* ------------------------------------------------------------------ an ID or a number that is not the member's */

describe("Tom is in by his name, under the one Tom Members holds; then a line with ANOTHER handicap ID or member number", () => {
  const OTHERS: Array<[entry: string, second: string, people: 1 | 2]> = [
    ["20.1", "20.1", 1],
    ["12.4", "12.1", 1],
    ["12.4", "13.4", 1],
    ["12.4", "13.5", 2],
    ["12.4", "20.1", 2],
    ["", "12.4", 1],
    ["12.4", "", 1],
  ];
  it.each(OTHERS.map(([entry, second, people]) => [`${entry || "none"} in the field and ${second || "none"} on the line: ${people}`, entry, second, people] as const))("%s, named, and the same line again changes nothing", async (_title, entry, second, people) => {
    const wrong: string[] = [];
    for (const [what, more] of [["another handicap ID", { id: "7002" }], ["another member number", { number: "205" }]] as const) {
      const c = await started(`other ${what} ${entry} ${second}`);
      await hold(prisma, c, { name: TOM, ghin: "7001", memberNumber: "101", handicap: figureOf(x(entry)) });
      await send(csv(HEADS, line(TOM, x(entry))));
      const list = csv(HEADS, line(TOM, x(second), more));
      const answers = await send(list);
      const n = (await fieldOf(c)).length;
      if (n !== people) wrong.push(`${what}: ${n} in the field, not ${people}`);
      wrong.push(...notNamed(answers, TOM, what));
      await send(list);
      const again = (await fieldOf(c)).length;
      if (again !== n) wrong.push(`${what}: the same line again made ${again} of ${n}`);
    }
    nothingWrong(wrong);
  });

  it.each([["the father's line first", false], ["the son's line first", true]])("the son is in by his name at 20.1, filed under his father; then the full list with both and their IDs, %s: 2, nobody is in twice, and they are named", async (label, sonFirst) => {
    const c = await started(`the full list with both ${label}`);
    const dad = await hold(prisma, c, { name: TOM, ghin: "7001", handicap: 12.4 });
    await send(csv(HEADS, line(TOM, x("20.1"))));
    expect((await fieldOf(c)).map((e) => e.memberId), "the son is not filed under his father, so this row asks nothing").toEqual([dad]);
    const rows = [line(TOM, x("12.4"), { id: "7001" }), line(TOM, x("20.1"), { id: "7002" })];
    const list = csv(HEADS, ...(sonFirst ? rows.reverse() : rows));
    const answers = await send(list);
    const wrong = notNamed(answers, TOM, "the full list");
    const now = await handicapsIn(c);
    if (now.join() !== "12.4,20.1") wrong.push(`${now.join(", ")} in the field, not 12.4 and 20.1`);
    await send(list);
    const again = await handicapsIn(c);
    if (again.length !== now.length) wrong.push(`the same list again made ${again.length} of ${now.length}`);
    nothingWrong(wrong);
  });

  it("the father was ticked from the club's list at 12.4, and the son's line comes at 20.1 with an ID nobody has: 2, named", async () => {
    const c = await started("ticked father");
    const dad = await hold(prisma, c, { name: TOM, ghin: "7001", handicap: 12.4 });
    expect((await addMembersToEvent([dad])).added).toBe(1);
    const answers = await send(csv(HEADS, line(TOM, x("20.1"), { id: "7002" })));
    const wrong = notNamed(answers, TOM, "the son");
    const now = await handicapsIn(c);
    if (now.join() !== "12.4,20.1") wrong.push(`${now.join(" and ")} in the field`);
    nothingWrong(wrong);
  });

  it("the father was ticked from the club's list at 12.4, and Members gives the line's ID to another Tom, 20.1: 2, and nothing is said", async () => {
    const c = await started("ticked father, son held");
    const dad = await hold(prisma, c, { name: TOM, ghin: "7001", handicap: 12.4 });
    await hold(prisma, c, { name: TOM, ghin: "7002", handicap: 20.1 });
    expect((await addMembersToEvent([dad])).added).toBe(1);
    const answers = await send(csv(HEADS, line(TOM, x("20.1"), { id: "7002" })));
    expect(await handicapsIn(c)).toEqual([12.4, 20.1]);
    expect([names(answers.check, TOM), names(answers.after, TOM)], "the club itself says they are two: there is nothing to tell her").toEqual([false, false]);
  });

  it.each([["the father's line first", false], ["the son's line first", true]])("the son is in by his name at 20.1, and is put on Members after that; then a list of the two with their IDs, %s: the father goes in, the son is the one entered, and both are named; the list again adds nobody", async (label, sonFirst) => {
    const c = await started(`put on Members in between ${label}`);
    await hold(prisma, c, { name: TOM, ghin: "7001", handicap: 12.4 });
    await send(csv(HEADS, line(TOM, x("20.1"))));
    await hold(prisma, c, { name: TOM, ghin: "7002", handicap: 20.1 });
    const rows = [line(TOM, x("12.4"), { id: "7001" }), line(TOM, x("20.1"), { id: "7002" })];
    const list = csv(HEADS, ...(sonFirst ? rows.reverse() : rows));
    const answers = await send(list);
    const wrong = notNamed(answers, TOM, "the list");
    const now = await handicapsIn(c);
    if (now.join() !== "12.4,20.1") wrong.push(`${now.join(", ")} in the field, not 12.4 and 20.1`);
    await send(list);
    const again = await handicapsIn(c);
    if (again.join() !== "12.4,20.1") wrong.push(`the same list again: ${again.join(", ")} in the field, not 12.4 and 20.1`);
    nothingWrong(wrong);
  });

  it("a father and a son, neither with a handicap, one of them in by the name; then both lines with their IDs, the son not on Members: 1, named", async () => {
    const c = await started("neither has a handicap");
    await hold(prisma, c, { name: TOM, ghin: "7001", handicap: 0 });
    await send(csv(HEADS, line(TOM, x(""))));
    const answers = await send(csv(HEADS, line(TOM, x(""), { id: "7001" }), line(TOM, x(""), { id: "7002" })));
    const wrong = notNamed(answers, TOM, "the two lines");
    const n = (await fieldOf(c)).length;
    if (n !== 1) wrong.push(`${n} in the field, not 1`);
    nothingWrong(wrong);
  });
});

/* ------------------------------------------------------------------ an ID or an email the entry itself was given */

describe("the entry was given an ID or an email of its own", () => {
  const OLD = at("old");
  const NEW = at("new");
  const dad: Held = { name: TOM, ghin: "7001", memberNumber: "101", email: OLD, handicap: 12.4 };
  /** The first line, the second, and how many are in the field after it. */
  const OWN: Array<[what: string, first: string, second: string, people: 1 | 2]> = [
    ["the same own ID with a changed member number", line(TOM, x("12.4"), { id: "7001" }), line(TOM, x("12.4"), { id: "7001", number: "205" }), 1],
    ["the same own ID with a changed member number, 7.7 apart", line(TOM, x("12.4"), { id: "7001" }), line(TOM, x("20.1"), { id: "7001", number: "205" }), 1],
    ["the same ID and another email", line(TOM, x("12.4"), { id: "7001", email: OLD }), line(TOM, x("12.1"), { id: "7001", email: NEW }), 1],
    ["the same ID, another email and a handicap 7.7 away", line(TOM, x("12.4"), { id: "7001", email: OLD }), line(TOM, x("20.1"), { id: "7001", email: NEW }), 1],
    ["another email, and the ID is only his member's, 0.3 apart", line(TOM, x("12.4"), { email: OLD }), line(TOM, x("12.1"), { id: "7001", email: NEW }), 1],
    ["another email and nothing else", line(TOM, x("12.4"), { email: OLD }), line(TOM, x("12.1"), { email: NEW }), 2],
    ["another email and nothing else, the same handicap", line(TOM, x("12.4"), { email: OLD }), line(TOM, x("12.4"), { email: NEW }), 2],
    ["another email and his member's number", line(TOM, x("12.4"), { email: OLD }), line(TOM, x("12.1"), { number: "101", email: NEW }), 2],
    ["the same email and another ID", line(TOM, x("12.4"), { id: "7001", email: OLD }), line(TOM, x("12.4"), { id: "7002", email: OLD }), 1],
    ["the same email, another ID and a handicap 7.7 away", line(TOM, x("12.4"), { id: "7001", email: OLD }), line(TOM, x("20.1"), { id: "7002", email: OLD }), 1],
  ];
  it.each(OWN)("%s: the field is right, he is named, the first entry keeps its email, and the same line again changes nothing", async (what, first, second, people) => {
    const c = await started(`own ${what}`);
    await hold(prisma, c, dad);
    await send(csv(HEADS, first));
    const [entry] = await fieldOf(c);
    const answers = await send(csv(HEADS, second));
    const wrong = notNamed(answers, TOM, "the line");
    const n = (await fieldOf(c)).length;
    if (n !== people) wrong.push(`${n} in the field, not ${people}`);
    await send(csv(HEADS, second));
    const field = await fieldOf(c);
    if (field.length !== n) wrong.push(`the same line again made ${field.length} of ${n}`);
    if (field.find((e) => e.id === entry.id)?.email !== entry.email) wrong.push("the first entry's email was changed");
    nothingWrong(wrong);
  });

  it("control: another ID and another email, 12.4 and 20.1: both are in", async () => {
    const c = await started("own control");
    await hold(prisma, c, dad);
    await send(csv(HEADS, line(TOM, x("12.4"), { id: "7001", email: OLD })));
    await send(csv(HEADS, line(TOM, x("20.1"), { id: "7002", email: NEW })));
    expect(await handicapsIn(c)).toEqual([12.4, 20.1]);
  });

  it("one file has a father and a son on one email with an ID each: one is in, the other is named, and Add player with his ID and no email lets him in", async () => {
    const c = await started("one email in one file");
    const answers = await send(csv(HEADS, line(TOM, x("12.4"), { id: "7001", email: OLD }), line(TOM, x("20.1"), { id: "7002", email: OLD })));
    const wrong = notNamed(answers, TOM, "the son");
    if ((await handicapsIn(c)).join() !== "12.4") wrong.push(`${(await handicapsIn(c)).join(" and ")} in the field, not 12.4`);
    const added = await addSignup({ name: TOM, ghin: "7002", handicap: 20.1 });
    if (!added.ok) wrong.push(`Add player: ${added.error}`);
    if ((await handicapsIn(c)).join() !== "12.4,20.1") wrong.push("the son is not in after Add player");
    nothingWrong(wrong);
  });
});

/* ------------------------------------------------------------------ an entry of which nothing is known */

describe("Tom is in by his name and nothing else, and is filed under no member", () => {
  /** The member his entry made is taken off Members, which leaves him in the field; `then` puts one there, with everything the line has. */
  const alone = async (label: string, then: boolean) => {
    const c = await started(`alone ${label}`);
    await send(csv(HEADS, line(TOM, x("12.4"))));
    await prisma.member.deleteMany({ where: { organizationId: c.orgId } });
    expect((await fieldOf(c)).map((e) => e.memberId), "he is filed under a member, so this row asks nothing").toEqual([null]);
    if (then) await hold(prisma, c, { name: TOM, ghin: "7001", email: at("tom"), handicap: 12.4 });
    return c;
  };

  it.each([["12.4", "Members holds none"], ["12.1", "Members holds none"], ["20.1", "Members holds none"], ["12.4", "Members has him by now"]])("a line at %s with a handicap ID, and %s: left out, and named, never only counted", async (figure, members) => {
    const c = await alone(`id ${figure} ${members}`, members !== "Members holds none");
    const answers = await send(csv(HEADS, line(TOM, x(figure), { id: "7001" })));
    const wrong = notNamed(answers, TOM, "the line");
    if ((await handicapsIn(c)).join() !== "12.4") wrong.push(`${(await handicapsIn(c)).join(" and ")} in the field, not 12.4`);
    nothingWrong(wrong);
  });

  it("a line with the email Members holds by now: the entry is not filed under that member, so nothing says they are one. Both are in, and named", async () => {
    const c = await alone("email", true);
    const list = csv(HEADS, line(TOM, x("12.4"), { email: at("tom") }));
    const answers = await send(list);
    const wrong = notNamed(answers, TOM, "the line");
    if ((await fieldOf(c)).length !== 2) wrong.push(`${(await fieldOf(c)).length} in the field, not 2`);
    await send(list);
    if ((await fieldOf(c)).length !== 2) wrong.push(`${(await fieldOf(c)).length} in the field after the same line again, not 2`);
    nothingWrong(wrong);
  });
});

/* ------------------------------------------------------------------ a guest's line */

describe("a guest's line beside an entry of that name", () => {
  const GUEST_HEADS = `${HEADS},member or guest`;

  it("the guest's line has the handicap ID of the entry, or of its member: it is the same person, who is in once", async () => {
    const wrong: string[] = [];
    const entries = [
      ["the ID on the entry", { id: "7001" }],
      ["the ID and an email on the entry", { id: "7001", email: at("held") }],
      ["the ID only his member's", {}],
      ["the ID his member's, whose email the entry has", { email: at("held") }],
    ] as const;
    for (const [i, [what, own]] of entries.entries()) {
      for (const email of ["", at("guest")]) {
        const when = `${what}, the guest's line ${email ? "with an email" : "with none"}`;
        const c = await started(`guest ${i} ${email ? "email" : "none"}`);
        await hold(prisma, c, { name: TOM, ghin: "7001", email: at("held"), handicap: 12.4 });
        await send(csv(GUEST_HEADS, `${line(TOM, x("12.4"), own)},member`));
        const answers = await send(csv(GUEST_HEADS, `${line(TOM, x("12.4"), { id: "7001", email })},guest`));
        const n = (await fieldOf(c)).length;
        if (n !== 1) wrong.push(`${when}: ${n} in the field, not 1`);
        // Golf has the person named where the ID is Members' (no. 12), and where the entry has another email than the line (paper 7, no. 2).
        // His own ID on the entry, and no email there: he is counted (the page, "guest, in: his line again, with his email").
        else if (!("id" in own) || ("email" in own && email)) wrong.push(...notNamed(answers, TOM, when));
        else if ((answers.after as { skippedDuplicates?: number }).skippedDuplicates !== 1) wrong.push(`${when}: he is not counted as already in`);
      }
    }
    nothingWrong(wrong);
  });

  it("one file has Tom's own line, matched by his ID, and a guest Tom with another ID: the guest enters, once, and Tom is not entered again", async () => {
    const wrong: string[] = [];
    for (const guestFirst of [false, true]) {
      const c = await started(`guest beside ${guestFirst ? "first" : "last"}`);
      await hold(prisma, c, { name: TOM, ghin: "7001", handicap: 12.4 });
      await send(csv(HEADS, line(TOM, x("12.4"))));
      const rows = [`${line(TOM, x("12.4"), { id: "7001" })},member`, `${line(TOM, x("30.2"), { id: "7002" })},guest`];
      const list = csv(GUEST_HEADS, ...(guestFirst ? rows.reverse() : rows));
      for (const when of ["first", "second"]) {
        await send(list);
        const field = (await fieldOf(c)).map((e) => `${e.standing || "member"} ${e.handicap}`).sort();
        if (field.join() !== "guest 30.2,member 12.4") wrong.push(`${guestFirst ? "the guest's line first" : "the guest's line last"}, the ${when} time: ${field.join(", ")}`);
      }
    }
    nothingWrong(wrong);
  });
});

describe("one person is in once, whichever mark is in his name, and ticked beside his own ID", () => {
  it("control: the same mark on both, in once", async () => {
    const c = await started("one mark");
    await send(csv(HEADS, line(`${MARK} Pat O'Brien`, x("12.4"))));
    await send(csv(HEADS, line(`${MARK} Pat O'Brien`, x("12.4"))));
    expect(await fieldOf(c)).toHaveLength(1);
  });

  it("O'Brien with a straight mark, then with a curly one: in once", async () => {
    const c = await started("two marks");
    await send(csv(HEADS, line(`${MARK} Pat O'Brien`, x("12.4"))));
    await send(csv(HEADS, line(`${MARK} Pat O\u2019Brien`, x("12.4"))));
    expect(await fieldOf(c)).toHaveLength(1);
  });

  it("in under his own ID with no email, then put on Members and ticked: in once", async () => {
    const c = await started("ticked beside his own ID");
    await prisma.player.create({ data: { eventId: c.eventId, name: TOM, ghin: "7001", handicap: 12.4, seed: 1, status: "confirmed" } });
    const tom = await hold(prisma, c, { name: TOM, ghin: "7001", handicap: 12.4 });
    await addMembersToEvent([tom]);
    expect(await fieldOf(c)).toHaveLength(1);
  });
});
