import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { BLUE, WHITE, YELLOW, makeCourse, makeTournament, type StaffSession, type Tournament, type Venue } from "./entry-file-tees-fixture";

/**
 * AN ENTRY LIST THAT STOPPED HALF WAY, OR WAS SENT TWICE AT ONCE (the Principal Engineer's reading of 24 Dec 2026, A1 to A3), ON REAL ROWS.
 *
 * The list's people are entered in ONE write, under the tournament's entry lock. Three things followed it a line at a time, outside it:
 *
 *   A1  the sign-ins. A press stopped after the write left everybody entered and the later players with no way to sign in, and "Import
 *       the file again" mended nothing, because every line was then a duplicate. Entered and able to sign in are one fact.
 *   A2  who is already in the field was read before the first line's member was written, and never again. The same file sent while
 *       the first press was still at it entered everybody twice, and the screen's own words ask for it to be sent again.
 *   A3  the file's tees. The entry is on every screen while the loop runs, and a set chosen for a player there was written over.
 *
 *   B2  the club's members are read once, before the first line. A second press sent meanwhile did not see who the first had just put
 *       there, and made everybody with no address a second time on Members, for good (the reading of 25 Dec).
 *
 * THE OTHER DESK LANDS IN BETWEEN: a whole import, staged where the press is about to ask for the lock (it holds nothing yet, so the
 * other desk is not kept waiting), or before its first line's member is settled, and a set of tees, staged where the press is about to put that player on the file's.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/an-entry-list-stopped-or-sent-twice.audit.test.ts
 */

const session: { current: StaffSession | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

/** Run once, as the press is about to ask for the entry lock. */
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

/** Run once, as the press is about to settle who its first line is: it has read the club's members, and has written nothing. */
const firstLine = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0 }));
vi.mock("@/lib/services/roster", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/services/roster")>();
  const { landsFreely } = await import("./lands-in-between");
  return {
    ...real,
    upsertMember: async (...args: Parameters<typeof real.upsertMember>) => {
      const run = firstLine.run;
      if (run) {
        firstLine.run = null;
        await landsFreely(run);
        firstLine.ran += 1;
      }
      return real.upsertMember(...args);
    },
  };
});

/** Asked before each time the import puts a player on the file's tees, with who it is and how many went before. */
const tees = vi.hoisted(() => ({ before: null as null | ((playerId: string, nth: number) => Promise<unknown>), calls: 0 }));
vi.mock("@/app/actions/courses", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/app/actions/courses")>();
  return {
    ...real,
    setPlayerTee: async (...args: Parameters<typeof real.setPlayerTee>) => {
      tees.calls += 1;
      if (tees.before) await tees.before(args[0], tees.calls);
      return real.setPlayerTee(...args);
    },
  };
});

const { importCsvSignups } = await import("@/app/actions/tournament");
const { grantPlayerAccounts } = await import("@/lib/services/player-access");

const prisma = new PrismaClient();
const MARK = "zz-list-twice";
const RUN = randomBytes(4).toString("hex");
const at = (who: string) => `${MARK}-${who}-${RUN}@example.invalid`;
const name = (who: string) => `${MARK} ${who} ${RUN}`;
const ids = { org: "" };
let links: Venue;

/** Every row the mark made: tournaments first (they name the sets), then the clubs, with their members and courses. */
async function cleanup() {
  const clubs = await prisma.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  const mine = { organizationId: { in: clubs.map((c) => c.id) } };
  await prisma.event.deleteMany({ where: mine });
  await prisma.member.deleteMany({ where: mine });
  await prisma.course.deleteMany({ where: mine });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
}

beforeAll(async () => {
  await cleanup();
  ids.org = (await prisma.organization.create({ data: { name: `${MARK} club`, kind: "club" }, select: { id: true } })).id;
  links = await makeCourse(prisma, ids.org, `${MARK} links`, [WHITE, YELLOW, BLUE]);
}, 120_000);

beforeEach(() => {
  between.run = null;
  between.ran = 0;
  firstLine.run = null;
  firstLine.ran = 0;
  tees.before = null;
  tees.calls = 0;
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** A tournament of its own on the links, where the organizer decides the tees player by player, and its secretary at the desk. */
async function tournament(label: string, over: { capacity?: number; requirePhone?: boolean } = {}): Promise<Tournament> {
  const t = await makeTournament(prisma, ids.org, `${MARK} ${label} ${RUN}`, MARK, { courses: [links], teePolicy: "own", defaultTeeId: links.tee.White });
  await prisma.event.update({ where: { id: t.id }, data: over });
  session.current = t.secretary;
  return t;
}

const field = (t: Tournament) =>
  prisma.player.findMany({ where: { eventId: t.id }, orderBy: { seed: "asc" }, select: { id: true, name: true, seed: true, status: true, email: true, teeId: true } });
/** Who may sign in to it as a player, by address. The secretary's own line is not one of them. */
const signIns = async (t: Tournament) =>
  (await prisma.account.findMany({ where: { eventId: t.id, role: "player" }, orderBy: { email: "asc" }, select: { email: true } })).map((a) => a.email);
const file = (...lines: string[]) => lines.join("\n");

describe("a press that stops after the list was entered (A1)", () => {
  it("everybody entered with an email can sign in, though the press stopped at the second player's tees", async () => {
    const t = await tournament("stopped");
    tees.before = async (_who, nth) => {
      if (nth === 2) throw new Error("STAGED: the press was stopped here");
    };
    await expect(
      importCsvSignups(
        file(
          "Name,Email,Handicap,Tee",
          `${name("Ada")},${at("ada")},10,Yellow`,
          `${name("Ben")},${at("ben")},11,Yellow`,
          `${name("Cal")},${at("cal").toUpperCase()},12,Yellow`,
        ),
      ),
    ).rejects.toThrow("STAGED");
    expect((await field(t)).map((p) => p.name), "CONTROL: the list was not entered before the press stopped").toEqual([name("Ada"), name("Ben"), name("Cal")]);
    const may = await signIns(t);
    expect(may, `${may.length} of the 3 entered can sign in, and sending the file again skips them all`).toEqual([at("ada"), at("ben"), at("cal")]);
  });

  it("a line with no email makes no sign-in, and somebody already on the staff keeps their place there", async () => {
    const t = await tournament("staff and none");
    const res = await importCsvSignups(file("Name,Email,Handicap,Member or guest", `${name("Dot")},,10,member`, `${name("Eli")},${t.secretary.email},11,member`));
    expect(res.error).toBeUndefined();
    expect(res.imported).toBe(2);
    const accounts = await prisma.account.findMany({ where: { eventId: t.id }, select: { email: true, role: true } });
    expect(accounts).toEqual([{ email: t.secretary.email, role: "admin" }]);
  });

  it("two entries on one address are one sign-in, however it is spelled, and it is kept lower case", async () => {
    const t = await tournament("one address");
    const shared = at("shared");
    await prisma.$transaction((tx) =>
      grantPlayerAccounts(tx, t.id, [
        { name: name("Fay"), email: ` ${shared.toUpperCase()} ` },
        { name: name("Gus"), email: "" },
        { name: name("Hal"), email: shared },
      ]),
    );
    expect(await signIns(t)).toEqual([shared]);
  });
});

describe("the same list sent twice at once (A2)", () => {
  it("everybody is entered once, and the press that came second says they were already there", async () => {
    const t = await tournament("sent twice");
    const list = file("Name,Email,Handicap", `${name("Ann")},${at("ann")},10`, `${name("Bea")},${at("bea")},11`, `${name("Cy")},,12`);
    const other: { said: Awaited<ReturnType<typeof importCsvSignups>> | null } = { said: null };
    between.run = async () => {
      other.said = await importCsvSignups(list);
    };
    const mine = await importCsvSignups(list);
    expect(between.ran, "STAGING: the other desk's import never landed").toBe(1);
    expect(other.said).toMatchObject({ imported: 3, skippedDuplicates: 0 });
    const names = (await field(t)).map((p) => p.name);
    expect(names, `${names.length} entries for 3 players: the field was read before the lock and never again under it`).toEqual([name("Ann"), name("Bea"), name("Cy")]);
    expect(mine).toMatchObject({ imported: 0, skippedDuplicates: 3, members: 0, guests: 0 });
    expect(mine.notLinked, "said to be entered with no link to Members, when nobody was entered").toBeUndefined();
  });

  /** The club's members of these names, each with how many entries are filed under it. */
  const onMembers = async (...who: string[]) =>
    (await prisma.member.findMany({ where: { organizationId: ids.org, name: { in: who.map(name) } }, orderBy: { name: "asc" }, select: { name: true, _count: { select: { entries: true } } } })).map(
      (m) => [m.name, m._count.entries],
    );

  it("nobody with no email is put on Members twice, and a line that still goes in keeps the member made for it (RED before)", async () => {
    const t = await tournament("members once");
    const head = "Name,Email,Handicap,Member or guest";
    const both = [`${name("Ivy")},,14,member`, `${name("Jon")},,15,member`, `${name("Kit")},,16,guest`];
    firstLine.run = () => importCsvSignups(file(head, ...both));
    const mine = await importCsvSignups(file(head, ...both, `${name("Lee")},,17,member`));
    expect(firstLine.ran, "STAGING: the other desk's import never landed").toBe(1);
    expect(mine).toMatchObject({ imported: 1, skippedDuplicates: 3 });
    expect((await field(t)).map((p) => p.name)).toEqual([name("Ivy"), name("Jon"), name("Kit"), name("Lee")]);
    expect(await onMembers("Ivy", "Jon", "Kit", "Lee"), "a name is on Members twice, or an entry lost its member").toEqual([
      [name("Ivy"), 1], [name("Jon"), 1], [name("Kit"), 1], [name("Lee"), 1],
    ]);
  });

  it("CONTROL. A member somebody else put there at the same moment, with no entry, is not taken back with the line that found him", async () => {
    const t = await tournament("not mine to take");
    const shared = at("shared-house");
    firstLine.run = async () => {
      await prisma.member.create({ data: { organizationId: ids.org, name: name("Max"), email: shared } });
      await prisma.player.create({ data: { eventId: t.id, name: name("Ned"), email: shared, seed: 1, handicap: 9, status: "confirmed" } });
    };
    const mine = await importCsvSignups(file("Name,Email,Handicap", `${name("Max")},${shared},11`));
    expect(firstLine.ran, "STAGING: the other desk's writes never landed").toBe(1);
    expect(mine, "CONTROL: his line was to be left out, for the address another entry holds").toMatchObject({ imported: 0, emailTaken: [{ name: name("Max"), lines: 1 }] });
    expect(await onMembers("Max"), "the desk's own new member was deleted").toEqual([[name("Max"), 0]]);
  });

  it("a place and a number in the order are taken only by those who go in", async () => {
    // Three places. The other desk's list puts Ann in; this one holds Ann, Bea and Cal, so two go in and both have a place.
    const t = await tournament("three places", { capacity: 3 });
    between.run = () => importCsvSignups(file("Name,Email,Handicap", `${name("Ann")},${at("ann")},10`));
    const mine = await importCsvSignups(
      file("Name,Email,Handicap,Tee", `${name("Ann")},${at("ann")},10,Yellow`, `${name("Bea")},${at("bea")},11,Yellow`, `${name("Cal")},${at("cal")},12,Blue`),
    );
    expect(between.ran, "STAGING: the other desk's import never landed").toBe(1);
    expect(mine).toMatchObject({ imported: 2, skippedDuplicates: 1, onFileTees: 2 });
    expect((await field(t)).map((p) => [p.name, p.seed, p.status, p.teeId])).toEqual([
      // Skipped by this press, so her tees are left as they are.
      [name("Ann"), 1, "confirmed", null],
      [name("Bea"), 2, "confirmed", links.tee.Yellow],
      [name("Cal"), 3, "confirmed", links.tee.Blue],
    ]);
  });

  it("an address somebody of another name took meanwhile leaves the line out, and names it", async () => {
    const t = await tournament("one address meanwhile");
    between.run = () => importCsvSignups(file("Name,Email,Handicap", `${name("Tom")},${at("house")},10`));
    const mine = await importCsvSignups(file("Name,Email,Handicap", `${name("Pat")},${at("house")},11`, `${name("Quin")},${at("quin")},12`));
    expect(between.ran, "STAGING: the other desk's import never landed").toBe(1);
    expect(mine).toMatchObject({ imported: 1, skippedDuplicates: 0, emailTaken: [{ name: name("Pat"), lines: 1 }] });
    expect((await field(t)).map((p) => p.name)).toEqual([name("Tom"), name("Quin")]);
  });

  it("somebody of the name entered with an email meanwhile leaves out a line that is only the name, and names it with its line", async () => {
    const t = await tournament("only a name meanwhile");
    between.run = () => importCsvSignups(file("Name,Email,Handicap", `${name("Uma")},${at("uma")},10`));
    const mine = await importCsvSignups(file("Name,Handicap", `${name("Vic")},12`, `${name("Uma")},10`));
    expect(between.ran, "STAGING: the other desk's import never landed").toBe(1);
    expect(mine).toMatchObject({ imported: 1, skippedDuplicates: 0, inField: { count: 1, first: [{ line: 3, name: name("Uma"), cell: "" }] } });
    expect((await field(t)).map((p) => [p.name, p.email])).toEqual([[name("Uma"), at("uma")], [name("Vic"), ""]]);
  });

  it("CONTROL: a guest this very list has just put on Members is still a guest when the field is read again", async () => {
    // No email, no handicap ID, no number: a guest. Judged on a Members list that already holds him he would be a member with no
    // mobile, which this tournament asks of every member, and he would be dropped as a line that cannot be read.
    const t = await tournament("a guest", { requirePhone: true });
    const res = await importCsvSignups(file("Name,Handicap,Phone", `${name("Gil")},10,`));
    expect(res).toMatchObject({ imported: 1, guests: 1, skippedInvalid: 0 });
    expect((await field(t)).map((p) => p.name)).toEqual([name("Gil")]);
  });
});

describe("the file's tees, and a set chosen at the other desk since the player went in (A3)", () => {
  it("the set chosen there stands, the player is named with why, and the rest go on the file's", async () => {
    const t = await tournament("chosen meanwhile");
    tees.before = async (who, nth) => {
      if (nth === 1) await prisma.player.update({ where: { id: who }, data: { teeId: links.tee.Blue } });
    };
    const res = await importCsvSignups(file("Name,Email,Handicap,Tee", `${name("Ada")},${at("ada")},10,Yellow`, `${name("Ben")},${at("ben")},11,Yellow`));
    expect(tees.calls, "STAGING: the file's tees were never put on through the Tees box's own action").toBe(2);
    expect((await field(t)).map((p) => p.teeId), "the file's Yellow was written over the Blue chosen for Ada since").toEqual([links.tee.Blue, links.tee.Yellow]);
    expect(res.onFileTees).toBe(1);
    // The import's own words (the Golf Product Lead, 25 Dec 2026, ruling 3): no page was opened, so none "was opened since".
    expect(res.teesNotSet).toEqual([
      { name: name("Ada"), why: "Somebody chose Blue while this list was importing, so the file's Yellow was not set. Change it on Entries if Yellow is right." },
    ]);
  });

  it("CONTROL: the set chosen there is the one the file names, so it is already right and nothing is said", async () => {
    const t = await tournament("chosen the same");
    tees.before = async (who, nth) => {
      if (nth === 1) await prisma.player.update({ where: { id: who }, data: { teeId: links.tee.Yellow } });
    };
    const res = await importCsvSignups(file("Name,Email,Handicap,Tee", `${name("Ada")},${at("ada")},10,Yellow`));
    expect(tees.calls, "STAGING: the file's tees were never put on through the Tees box's own action").toBe(1);
    expect((await field(t)).map((p) => p.teeId)).toEqual([links.tee.Yellow]);
    expect({ onFileTees: res.onFileTees, teesNotSet: res.teesNotSet }).toEqual({ onFileTees: 1, teesNotSet: undefined });
  });
});
