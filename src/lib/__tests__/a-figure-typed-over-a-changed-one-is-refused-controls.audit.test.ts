import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { saw } from "./a-press-says-what-it-saw";

/**
 * CONTROLS FOR "THE FORMS STILL TO COVER BEFORE LAUNCH" (D19-UNTOUCHED-BOX), green on main and green after the cure. Real rows.
 *
 * What the cure must not take away at each door: with nobody else's change, a figure typed by somebody who SAW what the club holds
 * is stored (Q2: "if the newer figure was already showing, it is a plain edit and saves"); the same figure sent twice, the person's
 * own save whose answer was lost, is Saved and never refused (rule 4); a plain-text fact saves (rule 3); and a press of one setting
 * on Players & scoring leaves the tee policy as it is (`saveTournamentSettings` merges what it is sent). The red rows are
 * `a-figure-typed-over-a-changed-one-is-refused.audit.test.ts`.
 *
 *   npx vitest run --config vitest.audit.config.ts a-figure-typed-over-a-changed-one
 */

const prisma = new PrismaClient();
const MARK = "zz-typed-over-ctl";
const RUN = `${process.pid}`;
let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { saveEntryTerms } = await import("@/app/actions/tournament");
const { updateExpense } = await import("@/app/actions/expenses");
const { saveClubCourse, saveTee } = await import("@/app/actions/courses");
const { saveTournamentSettings } = await import("@/app/actions/settings");

const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
const YARDS = PARS.map((p) => p * 95);
const SI = [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
const SI_MINE = [7, 3, 1, 11, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
const [D1, D2] = ["2027-03-01", "2027-03-08"];

const ids = { org: "", event: "", course: "", tee: "", expense: "", p1: "", p2: "", p3: "" };

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
}

beforeAll(async () => {
  await scrub();
  const email = `${MARK}-${RUN}@example.invalid`;
  const user = await prisma.user.create({ data: { email, name: `${MARK} secretary`, emailVerifiedAt: new Date() } });
  ids.org = (await prisma.organization.create({ data: { name: `${MARK} club`, kind: "club", members: { create: [{ userId: user.id, role: "owner" }] } } })).id;
  ids.event = (
    await prisma.event.create({
      data: {
        organizationId: ids.org, name: `${MARK} Autumn Open`, status: "draft", shape: "single", format: "stroke", formationRule: "balanced",
        dates: "", course: "", city: "", address: "", regDeadline: D1, capacity: 40, shareToken: `${MARK}-${RUN}`, teePolicy: "own",
      },
    })
  ).id;
  await prisma.account.create({ data: { eventId: ids.event, email, name: `${MARK} secretary`, role: "admin" } });
  await prisma.stage.create({ data: { eventId: ids.event, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
  const player = (n: string, seed: number) =>
    prisma.player.create({ data: { eventId: ids.event, name: `${MARK} ${n}`, email: `${MARK}-${n}-${RUN}@example.invalid`, handicap: 12.4, seed, status: "confirmed" } });
  ids.p1 = (await player("Ilsa Marrable", 1)).id;
  ids.p2 = (await player("Corin Fawdry", 2)).id;
  ids.p3 = (await player("Tamsin Oldroyd", 3)).id;
  ids.course = (
    await prisma.course.create({
      data: { organizationId: ids.org, name: `${MARK} Brackenholm`, city: "Zedbury", pars: JSON.stringify(PARS), yards: JSON.stringify(YARDS), strokeIndex: JSON.stringify(SI) },
    })
  ).id;
  ids.tee = (await prisma.tee.create({ data: { courseId: ids.course, name: "White", gender: "any", courseRating: 71.2, slopeRating: 131, par: 71 } })).id;
  ids.expense = (await prisma.expense.create({ data: { eventId: ids.event, description: `${MARK} buggy hire`, amountCents: 6000, paidBy: ids.p1, category: "cart" } })).id;
  session = { eventId: ids.event, email, viewRole: "admin", name: `${MARK} secretary`, role: "admin", userId: user.id, accountId: "" };
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

const even = () => [ids.p1, ids.p2, ids.p3].map((playerId) => ({ playerId, weight: 1 }));

beforeEach(async () => {
  await prisma.event.update({ where: { id: ids.event }, data: { capacity: 40, regDeadline: D1, regOpens: "", teePolicy: "own", scoreApproval: "staff" } });
  await prisma.course.update({ where: { id: ids.course }, data: { pars: JSON.stringify(PARS), strokeIndex: JSON.stringify(SI) } });
  await prisma.tee.update({ where: { id: ids.tee }, data: { name: "White", courseRating: 71.2, slopeRating: 131 } });
  await prisma.expenseShare.deleteMany({ where: { expenseId: ids.expense } });
  await prisma.expense.update({
    where: { id: ids.expense },
    data: { description: `${MARK} buggy hire`, amountCents: 6000, paidBy: ids.p1, shares: { create: even().map((s) => ({ ...s, amountCents: null })) } },
  });
});

const terms = async () => {
  const e = await prisma.event.findUniqueOrThrow({ where: { id: ids.event }, select: { capacity: true, regDeadline: true } });
  return { places: e.capacity, closes: e.regDeadline };
};
const expense = () => prisma.expense.findUniqueOrThrow({ where: { id: ids.expense }, select: { description: true, amountCents: true, paidBy: true } });
const card = async () => JSON.parse((await prisma.course.findUniqueOrThrow({ where: { id: ids.course }, select: { strokeIndex: true } })).strokeIndex) as number[];
const tee = () => prisma.tee.findUniqueOrThrow({ where: { id: ids.tee }, select: { name: true, courseRating: true, slopeRating: true } });
const settings = () => prisma.event.findUniqueOrThrow({ where: { id: ids.event }, select: { teePolicy: true, scoreApproval: true } });
const seenExpense = () => ({ amountCents: 6000, paidBy: ids.p1, shares: even() });

describe("CONTROL: entry terms", () => {
  it("ET-C1 nobody else changed anything: 36 places typed over the 40 they saw are stored, the closing day as it was", async () => {
    const said = await saveEntryTerms(saw({ regOpens: "", regDeadline: D1, capacity: 36 }, { capacity: 40 }));
    expect(said.ok, said.error).toBe(true);
    expect(await terms()).toEqual({ places: 36, closes: D1 });
  });

  it("ET-C2 nobody else changed anything: a new closing day typed over the one they saw is stored, the places as they were", async () => {
    const said = await saveEntryTerms(saw({ regOpens: "", regDeadline: D2, capacity: 40 }, { regDeadline: D1 }));
    expect(said.ok, said.error).toBe(true);
    expect(await terms()).toEqual({ places: 40, closes: D2 });
  });

  it("ET-C3 rule 4: 30 places sent again having seen 40, while the club already holds this person's 30, are Saved", async () => {
    await prisma.event.update({ where: { id: ids.event }, data: { capacity: 30 } });
    const said = await saveEntryTerms(saw({ regOpens: "", regDeadline: D1, capacity: 30 }, { capacity: 40 }));
    expect(said.ok, `the same figure sent twice was refused: ${said.error ?? ""}`).toBe(true);
    expect(await terms()).toEqual({ places: 30, closes: D1 });
  });

  it("ET-O3 rule 4: an opening day typed having seen another, stored and its answer lost, sent again: Saved, and the day kept", async () => {
    const [drawn, typed] = ["2027-02-01", "2027-02-15"];
    await prisma.event.update({ where: { id: ids.event }, data: { regOpens: typed } }); // the club ran the first press; its answer was lost
    const said = await saveEntryTerms(saw({ regOpens: typed, regDeadline: D1, capacity: 40 }, { regOpens: drawn }));
    expect(said.ok, `the same opening day sent twice was refused: ${said.error ?? ""}`).toBe(true);
    const e = await prisma.event.findUniqueOrThrow({ where: { id: ids.event }, select: { regOpens: true, regDeadline: true, capacity: true } });
    expect(e).toEqual({ regOpens: typed, regDeadline: D1, capacity: 40 });
  });

  it("ET-O3b nobody else changed anything: an opening day typed over the one they saw is stored", async () => {
    const said = await saveEntryTerms(saw({ regOpens: "2027-02-15", regDeadline: D1, capacity: 40 }, { regOpens: "" }));
    expect(said.ok, said.error).toBe(true);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: ids.event }, select: { regOpens: true } })).regOpens).toBe("2027-02-15");
  });
});

describe("CONTROL: an expense edit", () => {
  it("X-C1 nobody else changed anything: $70 typed over the $60 they saw is stored", async () => {
    const said = await updateExpense(ids.expense, saw({ description: `${MARK} buggy hire`, amountCents: 7000, paidBy: ids.p1, shares: even(), category: "cart" }, seenExpense()));
    expect(said.ok, said.error).toBe(true);
    expect((await expense()).amountCents).toBe(7000);
  });

  it("X-C2 rule 3: the description typed, the rest as the club holds it, is stored", async () => {
    const said = await updateExpense(ids.expense, saw({ description: `${MARK} buggy hire, both days`, amountCents: 6000, paidBy: ids.p1, shares: even(), category: "cart" }, seenExpense()));
    expect(said.ok, said.error).toBe(true);
    expect(await expense()).toEqual({ description: `${MARK} buggy hire, both days`, amountCents: 6000, paidBy: ids.p1 });
  });

  it("X-C3 rule 4: $70 sent again having seen $60, while the club already holds this person's $70, is Saved", async () => {
    await prisma.expense.update({ where: { id: ids.expense }, data: { amountCents: 7000 } });
    const said = await updateExpense(ids.expense, saw({ description: `${MARK} buggy hire`, amountCents: 7000, paidBy: ids.p1, shares: even(), category: "cart" }, seenExpense()));
    expect(said.ok, `the same figure sent twice was refused: ${said.error ?? ""}`).toBe(true);
    expect((await expense()).amountCents).toBe(7000);
  });
});

describe("CONTROL: the course card and its tees", () => {
  it("CC-C1 nobody else changed anything: the 3rd and 4th indexes swapped over the set they saw are stored", async () => {
    const said = await saveClubCourse(saw({ id: ids.course, name: `${MARK} Brackenholm`, city: "Zedbury", pars: PARS, yards: YARDS, strokeIndex: SI_MINE }, { strokeIndex: SI }));
    expect(said.ok, said.error).toBe(true);
    expect(await card()).toEqual(SI_MINE);
  });

  it("T-C1 nobody else changed anything: a rating of 71.0 typed over the 71.2 / 131 they saw is stored", async () => {
    const said = await saveTee(ids.course, saw({ name: "White", gender: "any", courseRating: 71.0, slopeRating: 131, par: 71 }, { courseRating: 71.2, slopeRating: 131 }), ids.tee);
    expect(said.ok, said.error).toBe(true);
    expect(await tee()).toEqual({ name: "White", courseRating: 71.0, slopeRating: 131 });
  });

  it("T-C2 rule 3: the tees renamed, the figures as the club holds them, is stored", async () => {
    const said = await saveTee(ids.course, saw({ name: "White (medal)", gender: "any", courseRating: 71.2, slopeRating: 131, par: 71 }, { courseRating: 71.2, slopeRating: 131 }), ids.tee);
    expect(said.ok, said.error).toBe(true);
    expect(await tee()).toEqual({ name: "White (medal)", courseRating: 71.2, slopeRating: 131 });
  });
});

describe("CONTROL: the tee policy", () => {
  it("TP-C1 a press of who signs off a result alone leaves the tee policy another organizer chose", async () => {
    await prisma.event.update({ where: { id: ids.event }, data: { teePolicy: "flight" } });
    const said = await saveTournamentSettings({ scoreApproval: "players" });
    expect(said.ok, said.error).toBe(true);
    expect(await settings()).toEqual({ teePolicy: "flight", scoreApproval: "players" });
  });

  it("TP-C2 nobody else changed anything: one set for everyone chosen over the policy they saw is stored", async () => {
    const said = await saveTournamentSettings(saw({ teePolicy: "one" as const }, { teePolicy: "own" }));
    expect(said.ok, said.error).toBe(true);
    expect((await settings()).teePolicy).toBe("one");
  });

  it("TP-C3 rule 4: the policy sent again having seen another, while the club already holds this person's, is Saved", async () => {
    await prisma.event.update({ where: { id: ids.event }, data: { teePolicy: "one" } });
    const said = await saveTournamentSettings(saw({ teePolicy: "one" as const }, { teePolicy: "own" }));
    expect(said.ok, `the same choice sent twice was refused: ${said.error ?? ""}`).toBe(true);
    expect((await settings()).teePolicy).toBe("one");
  });
});
