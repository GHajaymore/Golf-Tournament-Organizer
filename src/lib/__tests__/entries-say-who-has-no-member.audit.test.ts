import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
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
vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));

import { addSignup, importCsvSignups, previewCsvSignups } from "@/app/actions/tournament";
import { registerForEvent } from "@/app/actions/register";
import { addFieldToRoster } from "@/app/actions/roster";
import { MARK, at, TOM, cleanup, secretary, club, asTheSecretary, provedAs, hold, member, entriesOf, twoToms, csv } from "./entries-doors-fixtures";

/**
 * WHERE THE APP IS NOT SURE WHICH MEMBER AN ENTRY IS, IT SAYS SO (Golf Product Lead, 24 Dec 2026, section 4c 2 to 4), ON REAL ROWS.
 *
 * The Entries doors file such an entry under nobody and write on no member, which is right, and said nothing: the secretary took
 * the entry for the member's. Now Add player, the entry list and "add the field to Members" name them. The entry link, which
 * anybody can open, never does: it would tell a stranger who is on the club's list.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/entries-say-who-has-no-member.audit.test.ts
 */

const prisma = new PrismaClient();
let organizerId = "";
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

const ANN = `${MARK} Ann Moss`;
const SAM = `${MARK} Sam Hale`;
const LEE = `${MARK} Lee Reed`;
const NOT_LINKED = `1 player was entered without a link to Members, because the app cannot tell which member it is: ${TOM}. Nothing was changed in Members.`;

describe("Add player", () => {
  it("a name two members share: entered, and said to have no link to Members", async () => {
    const t = await twoToms(prisma, organizerId, "father made first", "say add unsure");
    await asTheSecretary(jar, organizerId, t.eventId);
    const r = await addSignup({ name: TOM, handicap: 16 });
    expect(r.ok, r.error).toBe(true);
    expect(r.said ?? "").toContain(NOT_LINKED);
    expect((await entriesOf(prisma, t)).map((e) => e.memberId)).toEqual([null]);
  });

  it("control: the son by his handicap ID, and a guest of the name, are entered with nothing said about Members", async () => {
    const t = await twoToms(prisma, organizerId, "father made first", "say add sure");
    await asTheSecretary(jar, organizerId, t.eventId);
    const son = await addSignup({ name: TOM, ghin: "7002", handicap: 20.5 });
    const guest = await addSignup({ name: ANN, handicap: 16, standing: "guest" });
    expect([son.ok, guest.ok]).toEqual([true, true]);
    expect(`${son.said ?? ""}${guest.said ?? ""}`).not.toContain("Members");
  });
});

describe("the entry list", () => {
  it("names who was entered without a link, and only them", async () => {
    const t = await twoToms(prisma, organizerId, "father made first", "say list unsure");
    await asTheSecretary(jar, organizerId, t.eventId);
    const r = await importCsvSignups(csv("name,email,handicap", `${TOM},,16`, `${ANN},${at("say-ann")},18`));
    expect(r.error).toBeUndefined();
    expect([r.imported, r.notLinked, r.sameName]).toEqual([2, [{ name: TOM, lines: 1 }], undefined]);
  });

  it("a second row of a name with nothing to tell it apart is named; the same row twice, and one already in the field, stay a count", async () => {
    const c = await club(prisma, organizerId, "say list same name");
    await asTheSecretary(jar, organizerId, c.eventId);
    const r = await importCsvSignups(csv("name,handicap", `${TOM},12.4`, `${TOM},21.4`, `${ANN},18`, `${ANN},18`));
    expect([r.imported, r.sameName, r.skippedDuplicates]).toEqual([2, [{ name: TOM, lines: 1 }], 1]);
    const again = await importCsvSignups(csv("name,handicap", `${TOM},30.0`));
    expect([again.imported, again.sameName, again.skippedDuplicates]).toEqual([0, undefined, 1]);
    expect((await entriesOf(prisma, c)).map((e) => e.name).sort()).toEqual([ANN, TOM].sort());
  });
});

describe("the entry list, an email another player has", () => {
  it("G2-1 the father in the field on the family address: the son's row is left out and named, said so before the import, and is no duplicate", async () => {
    const c = await club(prisma, organizerId, "say list email taken");
    await prisma.player.create({ data: { eventId: c.eventId, name: TOM, email: at("say-hale"), handicap: 12.4, seed: 1, status: "confirmed" } });
    await asTheSecretary(jar, organizerId, c.eventId);
    const file = csv("name,email,handicap", `${SAM},${at("say-hale").toUpperCase()},21.4`);
    const seen = await previewCsvSignups(file);
    expect(seen.ok && seen.rows.map((r) => r.skip)).toEqual(["email-taken"]);
    const r = await importCsvSignups(file);
    expect([r.error, r.imported, r.skippedDuplicates, r.emailTaken]).toEqual([undefined, 0, 0, [{ name: SAM, lines: 1 }]]);
    expect((await entriesOf(prisma, c)).map((e) => e.name)).toEqual([TOM]);
    expect(await prisma.member.count({ where: { organizationId: c.orgId } }), "a row left out wrote a member").toBe(0);
  });

  it("G2-2 both in one file: the first is entered and the other is named", async () => {
    const c = await club(prisma, organizerId, "say list email twice");
    await asTheSecretary(jar, organizerId, c.eventId);
    const r = await importCsvSignups(csv("name,email,handicap", `${TOM},${at("say-hales")},12.4`, `${SAM},${at("say-hales")},21.4`));
    expect([r.imported, r.skippedDuplicates, r.emailTaken]).toEqual([1, 0, [{ name: SAM, lines: 1 }]]);
    expect((await entriesOf(prisma, c)).map((e) => e.name)).toEqual([TOM]);
  });

  it("G2-3 control: the same name on that address, in capitals, is a duplicate and is not named", async () => {
    const c = await club(prisma, organizerId, "say list email same");
    await prisma.player.create({ data: { eventId: c.eventId, name: TOM, email: at("say-tom"), handicap: 12.4, seed: 1, status: "confirmed" } });
    await asTheSecretary(jar, organizerId, c.eventId);
    const r = await importCsvSignups(csv("name,email,handicap", `${TOM.toUpperCase()},${at("say-tom")},12.4`));
    expect([r.imported, r.skippedDuplicates, r.emailTaken]).toEqual([0, 1, undefined]);
  });
});

describe("the entry list's cells and its length", () => {
  it("N/A in the phone, home club and gender cells is a blank: not on the entry, not on a member, and a yes to texts stands", async () => {
    const c = await club(prisma, organizerId, "say list n/a details");
    const lee = await hold(prisma, c, { name: LEE, email: at("say-na-lee"), handicap: 9 });
    await prisma.member.update({ where: { id: lee }, data: { smsOptIn: true } });
    await asTheSecretary(jar, organizerId, c.eventId);
    const r = await importCsvSignups(
      csv("name,email,phone,home club,gender,handicap", `${LEE},${at("say-na-lee")},N/A,none,n/a,9`, `${ANN},${at("say-na-ann")},1.23E+11,-,N/A,18`),
    );
    expect([r.error, r.imported]).toEqual([undefined, 2]);
    const blank = { phone: "", homeClub: "", gender: "" };
    const select = { phone: true, homeClub: true, gender: true } as const;
    expect(await prisma.player.findMany({ where: { eventId: c.eventId }, select })).toEqual([blank, blank]);
    expect(await prisma.member.findMany({ where: { organizationId: c.orgId }, select })).toEqual([blank, blank]);
    expect((await member(prisma, lee)).smsOptIn, "N/A was taken for a new number, and her yes to texts was asked again").toBe(true);
  });

  it("C1 N/A in the 9/18 cell is a blank: a member's nine-hole 6.8 stays one, on the entry and in Members. Control: 18 says eighteen", async () => {
    for (const [written, kind] of [["N/A", "9"], ["none", "9"], ["", "9"], ["18", "18"]] as const) {
      const c = await club(prisma, organizerId, `say list 9/18 ${written || "blank"}`);
      const ann = await hold(prisma, c, { name: ANN, handicap: 6.8 });
      await prisma.member.update({ where: { id: ann }, data: { handicapType: "9" } });
      await asTheSecretary(jar, organizerId, c.eventId);
      const r = await importCsvSignups(csv("name,handicap,9/18", `${ANN},6.8,${written}`));
      expect([r.error, r.imported], written).toEqual([undefined, 1]);
      const select = { handicap: true, handicapType: true } as const;
      expect(await prisma.player.findFirstOrThrow({ where: { eventId: c.eventId }, select }), `the entry, "${written}"`).toEqual({ handicap: 6.8, handicapType: kind });
      expect(await prisma.member.findUniqueOrThrow({ where: { id: ann }, select }), `the member, "${written}"`).toEqual({ handicap: 6.8, handicapType: kind });
    }
  });

  it("C2-2 the same list sent again after an answer that never came: nobody is entered twice", async () => {
    const c = await club(prisma, organizerId, "say list again");
    await asTheSecretary(jar, organizerId, c.eventId);
    const file = csv("name,email,handicap", `${TOM},${at("again-tom")},12.4`, `${ANN},${at("again-ann")},18`, `${LEE},,9`);
    expect((await importCsvSignups(file)).imported).toBe(3);
    const again = await importCsvSignups(file);
    expect([again.imported, again.skippedDuplicates, again.emailTaken, again.sameName]).toEqual([0, 3, undefined, undefined]);
    expect(await entriesOf(prisma, c)).toHaveLength(3);
  });

  it("CAP-2 a placeholder written the same 30 times is not refused: one is entered and 29 are skipped", async () => {
    const c = await club(prisma, organizerId, "say list tbc");
    await asTheSecretary(jar, organizerId, c.eventId);
    const r = await importCsvSignups(csv("name", ...Array.from({ length: 30 }, () => `${MARK} TBC`)));
    expect([r.error, r.imported, r.skippedDuplicates]).toEqual([undefined, 1, 29]);
  });

  it("N/A in the email, member number and handicap ID cells is a blank: everybody enters, nothing is stored, and nobody is a member for it", async () => {
    const t = await twoToms(prisma, organizerId, "father made first", "say list n/a");
    await asTheSecretary(jar, organizerId, t.eventId);
    const r = await importCsvSignups(
      csv("name,email,member number,handicap id,handicap", `${TOM},N/A,101,7001,12.4`, `${TOM},n/a,102,7002,20.1`, `${ANN},-,N/A,N/A,18`),
    );
    expect(r.error).toBeUndefined();
    expect([r.imported, r.skippedInvalid, r.members, r.guests, r.notLinked]).toEqual([3, 0, 2, 1, undefined]);
    const stored = await prisma.player.findMany({ where: { eventId: t.eventId }, orderBy: { seed: "asc" }, select: { email: true, ghin: true, standing: true, memberId: true } });
    expect(stored.map((p) => [p.email, p.ghin, p.standing])).toEqual([["", "7001", "member"], ["", "7002", "member"], ["", "", "guest"]]);
    expect(stored.slice(0, 2).map((p) => p.memberId)).toEqual([t.father, t.son]);
  });

  it("5,001 rows, or (CAP-1) 21 rows of one name with no email: refused in words before and at the import, nobody is entered and no member is touched", async () => {
    const c = await club(prisma, organizerId, "say list too long");
    await asTheSecretary(jar, organizerId, c.eventId);
    const long = csv("name", ...Array.from({ length: 5001 }, (_, i) => `${MARK} Golfer ${i}`));
    // The club's own name, read out of the wrong column, each row with a handicap ID of its own.
    const wrongColumn = `${MARK} Fairway Club`;
    const oneName = csv("name,handicap id", ...Array.from({ length: 21 }, (_, i) => `${wrongColumn},${8001 + i}`));
    const refusals: Array<[string, string]> = [
      [long, "That file has more than 5,000 rows, which is too many to read in one go. Nothing was imported. Split it into a few smaller files and import them one after another."],
      [
        oneName,
        `The file has more than 20 rows named ${wrongColumn} with no email, so nothing was imported. Check that the name column holds the players' names. If they are different people, put an email on each of them, or add them by hand.`,
      ],
    ];
    for (const [file, words] of refusals) {
      expect(await previewCsvSignups(file)).toEqual({ ok: false, error: words });
      expect(await importCsvSignups(file)).toMatchObject({ imported: 0, error: words });
    }
    expect(await entriesOf(prisma, c)).toEqual([]);
    expect(await prisma.member.count({ where: { organizationId: c.orgId } })).toBe(0);
  });
});

describe("the field added to Members", () => {
  it("names who was not added, adds the rest, and changes neither member of the name", async () => {
    const t = await twoToms(prisma, organizerId, "father made first", "say field");
    await prisma.player.createMany({
      data: [
        { eventId: t.eventId, name: TOM, handicap: 16, seed: 1, status: "confirmed" },
        { eventId: t.eventId, name: ANN, email: at("say-field-ann"), handicap: 18, seed: 2, status: "confirmed" },
      ],
    });
    await asTheSecretary(jar, organizerId, t.eventId);
    const r = await addFieldToRoster();
    expect(r).toMatchObject({ ok: true, added: 1, linked: 1, notAdded: [{ name: TOM, lines: 1 }] });
    const [father, son] = await Promise.all([member(prisma, t.father), member(prisma, t.son)]);
    expect([father.handicap, son.handicap]).toEqual([12.4, 20.1]);
    expect(await prisma.member.count({ where: { organizationId: t.orgId } })).toBe(3);
  });

  it("adds the confirmed entries, who are the ones the button counted, and nobody waiting, asking or withdrawn", async () => {
    const t = await twoToms(prisma, organizerId, "father made first", "say counted");
    const entry = (name: string, seed: number, status: string) => ({ eventId: t.eventId, name, email: at(`say-counted-${seed}`), handicap: 18, seed, status });
    await prisma.player.createMany({
      data: [entry(ANN, 1, "confirmed"), entry("zz Waiting", 2, "waitlisted"), entry("zz Asking", 3, "pending"), entry("zz Gone", 4, "withdrawn"), entry("zz Out", 5, "disqualified")],
    });
    await asTheSecretary(jar, organizerId, t.eventId);
    expect(await addFieldToRoster()).toMatchObject({ ok: true, added: 1, linked: 1, notAdded: [] });
    expect(await prisma.member.findMany({ where: { organizationId: t.orgId, name: { not: TOM } }, select: { name: true } })).toEqual([{ name: ANN }]);
  });
});

describe("the entry link, which anybody can open", () => {
  it("never says that a name could be one of the club's members", async () => {
    const t = await twoToms(prisma, organizerId, "father made first", "say link");
    await prisma.member.update({ where: { id: t.father }, data: { email: at("say-link") } });
    // Somebody of another name on the father's address: filed under nobody (the entry still stands).
    await provedAs(prisma, jar, at("say-link"), ANN);
    const r = await registerForEvent(t.token, { name: ANN, email: at("say-link"), handicap: "16", handicapType: "18" });
    expect(r.ok, r.error).toBe(true);
    expect((await entriesOf(prisma, t)).map((e) => e.memberId)).toEqual([null]);
    expect(JSON.stringify(r)).not.toMatch(/Members|cannot tell/);
  });
});
