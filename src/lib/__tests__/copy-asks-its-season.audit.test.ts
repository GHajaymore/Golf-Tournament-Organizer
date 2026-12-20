import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A COPY COUNTS FOR THE SEASON SOMEBODY CHOSE, OR FOR NONE, AGAINST REAL ROWS (journey decision 10a).
 *
 * `cloneEvent` is a public endpoint, so every answer below is sent to it by hand, as a screen left open for a week or
 * somebody with a browser's tools would send it: a season of another club, a finished one, a day the season does not
 * hold, something that is not a season at all. Each refusal must leave NOTHING made.
 *
 *   npx vitest run --config vitest.audit.config.ts copy-asks-its-season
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
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

import { createSession, setActiveEvent, getSession } from "@/lib/auth";
import { cloneEvent } from "@/app/actions/tournament";
import { setEventSeries } from "@/app/actions/series";
import { secretaryHomeFor } from "@/lib/services/whats-next";
import { copySeasonsFor } from "@/lib/services/copy-season";
import { seriesTable } from "@/lib/services/series";
import { clubToday } from "@/lib/domain/club-clock";
import { copySeasonQuestion } from "@/lib/domain/season-entry";

const prisma = new PrismaClient();
const MARK = "zz-copyseason-audit";
const ZONE = "Europe/London";
/** Years from the club's own today, so no day below is ever one already gone and none needs this machine's clock. */
const YEAR = Number(clubToday(ZONE).slice(0, 4)) + 1;
const day = (monthDay: string, year = YEAR) => `${year}-${monthDay}`;

const ids = { org: "", other: "", merit: "", cup: "", over: "", theirs: "", medal: "", friendly: "", old: "", casual: "" };
const users = { owner: "", member: "", stranger: "" };
const email = (who: string) => `${MARK}-${who}@example.invalid`;

async function cleanup() {
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
}

async function signInAs(userId: string, eventId: string) {
  jar.clear();
  await createSession(userId);
  await setActiveEvent(eventId);
  const s = await getSession();
  if (!s) throw new Error("the session did not take");
  return s;
}

let n = 0;
async function tournament(organizationId: string, name: string, startOn: string, over: Record<string, unknown> = {}) {
  n += 1;
  return prisma.event.create({
    data: {
      organizationId, name: `${MARK} ${name}`, status: "completed", shape: "single", format: "stroke", dates: "", course: "", city: "",
      address: "", regDeadline: "", startOn, shareToken: `${MARK}-${n}-${process.pid}`, ...over,
      stages: { create: [{ position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", playedOn: startOn }] },
    },
  });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${MARK} Golf Club`, kind: "club", timeZone: ZONE, locale: "en-GB" } });
  const other = await prisma.organization.create({ data: { name: `${MARK} Other Club`, kind: "club", timeZone: ZONE } });
  ids.org = org.id;
  ids.other = other.id;
  for (const id of [org.id, other.id]) await prisma.subscription.create({ data: { organizationId: id, plan: "society", planTermsApply: false } });
  for (const who of Object.keys(users) as (keyof typeof users)[]) {
    users[who] = (await prisma.user.create({ data: { email: email(who), name: `Zz ${who}`, password: "x:unusable", emailVerifiedAt: new Date() } })).id;
  }
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: users.owner, role: "owner" } });
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: users.member, role: "member" } });
  await prisma.organizationMember.create({ data: { organizationId: other.id, userId: users.stranger, role: "owner" } });

  const series = async (organizationId: string, name: string, status = "active") =>
    (await prisma.series.create({ data: { organizationId, name: `${MARK} ${name}`, status } })).id;
  ids.merit = await series(org.id, "Order of Merit");
  ids.cup = await series(org.id, "Seniors Cup");
  ids.over = await series(org.id, "Last Order of Merit", "complete");
  ids.theirs = await series(other.id, "Their Order of Merit");

  ids.medal = (await tournament(org.id, "Spring Medal", day("03-06"), { seriesId: ids.merit })).id;
  ids.friendly = (await tournament(org.id, "Captain's Friendly", day("03-20"))).id;
  ids.old = (await tournament(org.id, "Last Spring Medal", day("03-07", YEAR - 1), { seriesId: ids.over })).id;
  ids.casual = (await tournament(org.id, "Sunday fourball", day("03-21"), { shape: "match" })).id;
  await tournament(org.id, "Seniors Opener", day("04-10"), { seriesId: ids.cup });
  await tournament(other.id, "Next Door Medal", day("03-06"), { seriesId: ids.theirs });
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const eventsInClub = () => prisma.event.count({ where: { organizationId: ids.org } });
const copyNamed = (name: string) => prisma.event.findFirstOrThrow({ where: { organizationId: ids.org, name: `${MARK} ${name}` } });
const copy = (source: string, name: string, startOn: string, countsFor?: unknown) =>
  cloneEvent(source, `${MARK} ${name}`, { startOn, countsFor });

/** What the form is told about one tournament, its row and its club's read as they stand now, as a screen reads them. */
const askOf = async (id: string) =>
  (await copySeasonsFor([await prisma.event.findUniqueOrThrow({ where: { id }, include: { organization: true } })])).get(id);

const seasonDates = (seasonStartsOn: string, seasonEndsOn: string) =>
  prisma.organization.update({ where: { id: ids.org }, data: { seasonStartsOn, seasonEndsOn } });

describe("what the form is told", () => {
  it("each tournament: the club's running seasons, its own season, and its years; nothing for a casual round", async () => {
    const rows = await prisma.event.findMany({ where: { organizationId: { in: [ids.org, ids.other] } }, include: { organization: true } });
    const asks = await copySeasonsFor(rows);
    const medal = asks.get(ids.medal)!;
    expect(medal.original).toBe(ids.merit);
    // It saved no season dates, so it is told none, and where to set them as its own menu names that screen.
    expect([medal.window, medal.settings]).toEqual([null, "Club settings"]);
    expect(medal.seasons.map((s) => s.id).sort()).toEqual([ids.merit, ids.cup].sort());
    expect(medal.seasons.find((s) => s.id === ids.merit)).toMatchObject({ first: day("03-06"), last: day("03-06"), status: "active" });
    expect(asks.get(ids.friendly)!.original).toBe("");
    // The finished one is told only to the tournament that is in it, so the form can say why.
    expect(asks.get(ids.old)!.seasons.map((s) => s.id)).toContain(ids.over);
    expect(asks.has(ids.casual)).toBe(false);
    // Two clubs in one asking, as on Tournaments for somebody who runs both: each is told its own club's seasons and no other's.
    const theirs = rows.filter((r) => r.organizationId === ids.other);
    expect(theirs.map((r) => asks.get(r.id)?.seasons.map((s) => s.id))).toEqual([[ids.theirs]]);
    for (const r of rows.filter((x) => x.organizationId === ids.org)) expect(asks.get(r.id)?.seasons.map((s) => s.id) ?? [], r.name).not.toContain(ids.theirs);
  });

  it("the home hands it to Copy last event, and says what the open tournament counts for", async () => {
    const medal = await secretaryHomeFor(await signInAs(users.owner, ids.medal));
    expect(medal.copyable.find((c) => c.id === ids.medal)?.season?.original).toBe(ids.merit);
    expect(medal.season).toBe(`Counts for ${MARK} Order of Merit.`);
    expect((await secretaryHomeFor(await signInAs(users.owner, ids.friendly))).season).toBe("Counts for no season.");
    // Somebody who may not act on the club's seasons is told nothing about them.
    const member = await secretaryHomeFor(await signInAs(users.member, ids.medal));
    expect([member.season, member.copyable]).toEqual(["", []]);
  });
});

describe("the answer, stored", () => {
  it("Yes: the copy is in the season, and is counted in its table once it is completed", async () => {
    await signInAs(users.owner, ids.medal);
    expect(await copy(ids.medal, "May Medal", day("05-01"), ids.merit)).toEqual({ ok: true });
    const made = await copyNamed("May Medal");
    expect(made.seriesId).toBe(ids.merit);
    const inTable = async () => (await seriesTable(ids.merit))!.events.find((e) => e.id === made.id);
    expect(await inTable()).toMatchObject({ counted: false });
    await prisma.event.update({ where: { id: made.id }, data: { status: "completed" } });
    expect(await inTable()).toMatchObject({ counted: true });
    const trail = await prisma.auditLog.findFirstOrThrow({ where: { eventId: made.id, action: "copy-tournament" } });
    expect(JSON.stringify(trail)).toContain(`It counts for ${MARK} Order of Merit`);
  });

  it("No: in no season, though the original counts, and Home says so", async () => {
    await signInAs(users.owner, ids.medal);
    expect(await copy(ids.medal, "June Medal", day("06-05"), "")).toEqual({ ok: true });
    const made = await copyNamed("June Medal");
    expect(made.seriesId).toBeNull();
    expect((await secretaryHomeFor(await signInAs(users.owner, made.id))).season).toBe("Counts for no season.");
  });

  it("nothing sent, as a screen drawn before this was built sends: in no season, never carried over silently", async () => {
    await signInAs(users.owner, ids.medal);
    expect(await cloneEvent(ids.medal, `${MARK} July Medal`, { startOn: day("07-03") })).toEqual({ ok: true });
    expect((await copyNamed("July Medal")).seriesId).toBeNull();
  });

  it("another of the club's seasons may be chosen, and the original stays in its own", async () => {
    await signInAs(users.owner, ids.medal);
    expect(await copy(ids.medal, "Seniors May Medal", day("05-08"), ids.cup)).toEqual({ ok: true });
    expect((await copyNamed("Seniors May Medal")).seriesId).toBe(ids.cup);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: ids.medal } })).seriesId).toBe(ids.merit);
  });

  it("pressed twice at once: one copy, counted once", async () => {
    await signInAs(users.owner, ids.medal);
    const press = () => copy(ids.medal, "August Medal", day("08-07"), ids.merit);
    const both = await Promise.all([press(), press()]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(await prisma.event.count({ where: { seriesId: ids.merit, name: `${MARK} August Medal` } })).toBe(1);
    // And pressed again after the answer was lost: refused by name, so it never counts a second time.
    await signInAs(users.owner, ids.medal);
    expect((await press()).ok).toBe(false);
    expect(await prisma.event.count({ where: { seriesId: ids.merit, name: `${MARK} August Medal` } })).toBe(1);
  });
});

describe("the answer, refused: nothing is made", () => {
  async function refused(source: string, startOn: string, countsFor: unknown, who = users.owner) {
    await signInAs(who, source);
    const before = await eventsInClub();
    const res = await copy(source, "Must not exist", startOn, countsFor);
    expect(res.ok).toBe(false);
    expect(await eventsInClub(), "a refused copy left a tournament behind").toBe(before);
    return res.error;
  }

  it("a season of another club, sent by hand", async () => {
    expect(await refused(ids.medal, day("05-15"), ids.theirs)).toBe("Season not found.");
  });

  it("something that is not a season: an id nobody has, a number, a list, an object", async () => {
    for (const sent of ["no-such-season", 7, true, [ids.merit], { not: "" }, { id: ids.merit }]) {
      expect(await refused(ids.medal, day("05-15"), sent), JSON.stringify(sent)).toBe("Season not found.");
    }
  });

  it("a season finished since the form was opened, in the words Seasons & honours uses", async () => {
    const said = await refused(ids.old, day("05-15", YEAR), ids.over);
    expect(said).toBe(`${MARK} Last Order of Merit is finished. Reopen it before adding rounds.`);
    await signInAs(users.owner, ids.friendly);
    expect((await setEventSeries(ids.friendly, ids.over)).error).toBe(said);
  });

  it("a day in another year than the season's tournaments, at a club that saved its season dates", async () => {
    await seasonDates("01-01", "12-31");
    try {
      expect(await refused(ids.medal, day("05-15", YEAR + 1), ids.merit)).toBe(
        `This copy cannot count for ${MARK} Order of Merit: its tournaments are in ${YEAR}. This day is in ${YEAR + 1}. Choose no season, and you can add it later on Seasons & honours.`,
      );
    } finally {
      await seasonDates("", "");
    }
  });

  it("no day at all", async () => {
    expect(await refused(ids.medal, "", ids.merit)).toMatch(/^Pick the day/);
  });

  it("a casual round, at both doors", async () => {
    const said = await refused(ids.casual, day("05-15"), ids.merit);
    expect(said).toMatch(/^A quick round isn't part of a season/);
    await signInAs(users.owner, ids.medal);
    expect((await setEventSeries(ids.casual, ids.merit)).error).toBe(said);
  });

  it("somebody who may not copy: a plain member, and the Commissioner next door with his own season", async () => {
    expect(await refused(ids.medal, day("05-15"), ids.merit, users.member)).toMatch(/^Only an organizer/);
    expect(await refused(ids.medal, day("05-15"), ids.theirs, users.stranger)).toMatch(/^Only an organizer/);
    expect(await prisma.event.count({ where: { organizationId: ids.other } })).toBe(1);
  });
});

describe("a club whose season opens in October", () => {
  it("a January copy counts for the season its October medals are in", async () => {
    await seasonDates("10-01", "05-31");
    try {
      const winter = (await prisma.series.create({ data: { organizationId: ids.org, name: `${MARK} Winter League` } })).id;
      const autumn = await tournament(ids.org, "Autumn Medal", day("10-10"), { seriesId: winter });
      await signInAs(users.owner, autumn.id);
      expect((await copy(autumn.id, "Next Winter Medal", day("10-09", YEAR + 1), winter)).error).toContain(
        `its tournaments are in ${YEAR}–${String(YEAR + 1).slice(2)}. This day is in ${YEAR + 1}–${String(YEAR + 2).slice(2)}.`,
      );
      expect(await copy(autumn.id, "January Medal", day("01-09", YEAR + 1), winter)).toEqual({ ok: true });
      expect((await copyNamed("January Medal")).seriesId).toBe(winter);
    } finally {
      await seasonDates("", "");
    }
  });
});

/** A club of its own for a case that would change what the others are told. The Commissioner is the same person. */
async function anotherClub(name: string, over: { seasonStartsOn?: string; seasonEndsOn?: string } = {}) {
  const org = (await prisma.organization.create({ data: { name: `${MARK} ${name}`, kind: "club", timeZone: ZONE, locale: "en-GB", ...over } })).id;
  await prisma.subscription.create({ data: { organizationId: org, plan: "society", planTermsApply: false } });
  await prisma.organizationMember.create({ data: { organizationId: org, userId: users.owner, role: "owner" } });
  return org;
}

describe("two seasons of one name", () => {
  it("are told apart wherever the form names them, and each one sent is the one stored", async () => {
    const org = await anotherClub("Twin Club");
    const season = async (name: string, made: string, status = "active") =>
      (await prisma.series.create({ data: { organizationId: org, name: `${MARK} ${name}`, status, createdAt: new Date(`${made}T12:00:00Z`) } })).id;
    // Last year's, with a medal in it and never marked finished; this year's, just started.
    const dated = await season("Order of Merit", "2026-01-05");
    const empty = await season("Order of Merit", "2026-02-05");
    // One whose twin is finished: the twin is not offered here, and is still the one she would mistake it for.
    const cup = await season("Winter Cup", "2026-03-05");
    const oldCup = await season("Winter Cup", "2026-01-06", "complete");
    const alone = await season("Seniors Cup", "2026-01-07");
    const medal = await tournament(org, "Twin Medal", day("03-06"), { seriesId: dated });

    const ask = (await askOf(medal.id))!;
    const told = new Map(ask.seasons.map((s) => [s.id, s.name]));
    expect(told.get(dated)).toBe(`${MARK} Order of Merit (6 Mar ${YEAR})`);
    expect(told.get(empty)).toBe(`${MARK} Order of Merit (created 5 Feb 2026)`);
    expect(told.get(cup)).toBe(`${MARK} Winter Cup (created 5 Mar 2026)`);
    expect(told.has(oldCup)).toBe(false);
    expect(told.get(alone), "a name nobody else uses was changed").toBe(`${MARK} Seniors Cup`);
    expect((await secretaryHomeFor(await signInAs(users.owner, medal.id))).season).toBe(`Counts for ${MARK} Order of Merit (6 Mar ${YEAR}).`);

    const offered = copySeasonQuestion(ask, day("05-01")).seasons.map((s) => s.id);
    expect(offered).toEqual(expect.arrayContaining([dated, empty]));
    for (const [name, sent] of [["Twin May Medal", dated], ["Twin June Medal", empty]] as const) {
      await signInAs(users.owner, medal.id);
      expect(await copy(medal.id, name, day("05-01"), sent)).toEqual({ ok: true });
      const made = await prisma.event.findFirstOrThrow({ where: { organizationId: org, name: `${MARK} ${name}` } });
      expect(made.seriesId, name).toBe(sent);
    }
  });
});

describe("a season's own days", () => {
  it("run from its first dated tournament to its last, and one with no day yet does not open it to any year", async () => {
    const org = await anotherClub("Long Club", { seasonStartsOn: "01-01", seasonEndsOn: "12-31" });
    const league = (await prisma.series.create({ data: { organizationId: org, name: `${MARK} Long League` } })).id;
    await tournament(org, "Not Dated Yet", "", { seriesId: league });
    await tournament(org, "Second May Medal", day("05-01", YEAR + 1), { seriesId: league });
    const source = await tournament(org, "First May Medal", day("05-03"), { seriesId: league });

    expect((await askOf(source.id))!.seasons).toEqual([
      { id: league, name: `${MARK} Long League`, status: "active", first: day("05-03"), last: day("05-01", YEAR + 1) },
    ]);

    await signInAs(users.owner, source.id);
    expect(await copy(source.id, "Second June Medal", day("06-05", YEAR + 1), league)).toEqual({ ok: true });
    expect((await prisma.event.findFirstOrThrow({ where: { organizationId: org, name: `${MARK} Second June Medal` } })).seriesId).toBe(league);

    const inClub = () => prisma.event.count({ where: { organizationId: org } });
    const before = await inClub();
    await signInAs(users.owner, source.id);
    expect(await copy(source.id, "Must not exist", day("06-05", YEAR + 2), league)).toEqual({
      ok: false,
      error: `This copy cannot count for ${MARK} Long League: its tournaments are in ${YEAR} to ${YEAR + 1}. This day is in ${YEAR + 2}. Choose no season, and you can add it later on Seasons & honours.`,
    });
    expect(await inClub(), "a refused copy left a tournament behind").toBe(before);
  });
});

/**
 * THE WHOLE TABLE, SENT BY HAND (product ruling, 20 Dec 2026). Its answers are worked by hand in `season-entry.test.ts`;
 * here each is posted to the action against real rows, and the form's own reading of the same rows must offer exactly
 * what was taken. A winter league copied into January at a club that saved no season dates is "none, next year, running".
 */
describe("season dates saved or not, the same year or the next, the original's season running or finished, one season or two", () => {
  it("the action takes exactly what the form offers, and the copy is stored in the season that was sent", async () => {
    const org = (await prisma.organization.create({ data: { name: `${MARK} Table Club`, kind: "club", timeZone: ZONE, locale: "en-GB" } })).id;
    await prisma.subscription.create({ data: { organizationId: org, plan: "society", planTermsApply: false } });
    await prisma.organizationMember.create({ data: { organizationId: org, userId: users.owner, role: "owner" } });
    const league = (await prisma.series.create({ data: { organizationId: org, name: `${MARK} Winter League` } })).id;
    const source = await tournament(org, "December League", day("12-05"), { seriesId: league });
    const cell = async (dates: "none" | "saved", on: string, status: "active" | "complete", seasons: string[]) => {
      const taken: string[] = [];
      const said: string[] = [];
      await prisma.organization.update({ where: { id: org }, data: dates === "saved" ? { seasonStartsOn: "01-01", seasonEndsOn: "12-31" } : { seasonStartsOn: "", seasonEndsOn: "" } });
      await prisma.series.update({ where: { id: league }, data: { status } });
      const form = copySeasonQuestion(await askOf(source.id), on);
      for (const season of seasons) {
        await signInAs(users.owner, source.id);
        const res = await copy(source.id, "From the table", on, season);
        const made = await prisma.event.findMany({ where: { organizationId: org, name: `${MARK} From the table` } });
        expect(made.map((e) => e.seriesId), res.error ?? "taken").toEqual(res.ok ? [season] : []);
        if (res.ok) taken.push(season);
        else said.push(res.error!);
        // Gone before the next: a copy left in the season would widen the years it is in.
        await prisma.event.deleteMany({ where: { id: { in: made.map((e) => e.id) } } });
      }
      expect(form.seasons.map((s) => s.id).sort(), "the form offers something else than the action takes").toEqual([...taken].sort());
      return { taken, chosen: form.offered, said: said.map((s) => (/is finished\. Reopen/.test(s) ? "finished" : /its tournaments are in/.test(s) ? "year" : s)) };
    };

    const SAME = day("12-12");
    const NEXT = day("01-09", YEAR + 1);
    for (const dates of ["none", "saved"] as const) {
      expect(await cell(dates, SAME, "active", [league]), `${dates}, same year, running`).toEqual({ taken: [league], chosen: league, said: [] });
      expect(await cell(dates, SAME, "complete", [league]), `${dates}, same year, finished`).toEqual({ taken: [], chosen: "", said: ["finished"] });
      expect(await cell(dates, NEXT, "complete", [league]), `${dates}, next year, finished`).toEqual({ taken: [], chosen: "", said: ["finished"] });
    }
    expect(await cell("none", NEXT, "active", [league]), "the winter league's January, no dates saved").toEqual({ taken: [league], chosen: null, said: [] });
    expect(await cell("saved", NEXT, "active", [league]), "the same January, dates saved").toEqual({ taken: [], chosen: "", said: ["year"] });

    const cup = (await prisma.series.create({ data: { organizationId: org, name: `${MARK} Winter Cup` } })).id;
    await tournament(org, "Cup Opener", day("11-07"), { seriesId: cup });
    const both = [league, cup];
    for (const dates of ["none", "saved"] as const) {
      expect(await cell(dates, SAME, "active", both), `${dates}, same year, running, two`).toEqual({ taken: both, chosen: league, said: [] });
      expect(await cell(dates, SAME, "complete", both), `${dates}, same year, finished, two`).toEqual({ taken: [cup], chosen: null, said: ["finished"] });
    }
    expect(await cell("none", NEXT, "active", both), "no dates, next year, running, two").toEqual({ taken: both, chosen: null, said: [] });
    expect(await cell("none", NEXT, "complete", both), "no dates, next year, finished, two").toEqual({ taken: [cup], chosen: null, said: ["finished"] });
    expect(await cell("saved", NEXT, "active", both), "dates saved, next year, running, two").toEqual({ taken: [], chosen: "", said: ["year", "year"] });
    expect(await cell("saved", NEXT, "complete", both), "dates saved, next year, finished, two").toEqual({ taken: [], chosen: "", said: ["finished", "year"] });
  }, 120_000);
});
