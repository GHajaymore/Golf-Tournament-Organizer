import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { saw } from "./a-press-says-what-it-saw";
import { formatDeadline } from "@/lib/deadline";

/**
 * THE FORMS STILL TO COVER BEFORE LAUNCH, AT THEIR DOORS (D19-UNTOUCHED-BOX; the Golf Product Lead's ruling of 22 Dec 2026, "Forms
 * still to cover"). Hard cases written before the build, by the Test Engineer, not the builder. Real rows.
 *
 * Each form decides money, a handicap, a result or who plays, so each is held to the ruling's two rules:
 *
 *   rule 1  only what this person typed travels, and the server never changes a fact a press did not send. So the TWO-WRITER row:
 *           another organizer's change is in the rows; this person's press sends only the fact they changed; the other's is kept.
 *   rule 2  a typed figure goes with the figure the person SAW (`saw`, the one place that knows how). Typed over a figure the club
 *           no longer holds, it is refused ONCE, in words naming the new figure ("… on another screen. Look again before saving."),
 *           and nothing of the press is stored. So the OWN-TYPING row.
 *
 *   Entry terms (`saveEntryTerms`)    the places and the closing day are SEPARATE facts (places decide confirmed or waiting list)
 *   Expense edit (`updateExpense`)    the amount, the payer and the split are ONE fact; the description is plain text (rule 3)
 *   Course card (`saveClubCourse`)    the eighteen stroke indexes are one fact, and the par of each hole
 *   Tees (`saveTee`)                  the rating and the slope are one fact; the name is plain text
 *   Tee policy (`saveTournamentSettings`, drawn by Players & scoring) it decides every Course Handicap
 *
 * RED on main, every row, and the first failing line is the fault: a door that cannot take a press of one fact (it is refused, so
 * the screen has to post the whole form, which is how the old figure goes over the new), or a figure typed over one nobody saw
 * stored without a word. The CONTROLS (nobody else changed anything; the person saw what the club holds; the same figure sent
 * twice, rule 4) are `a-figure-typed-over-a-changed-one-is-refused-controls.audit.test.ts`, green on main.
 *
 * One throwaway club, found and dropped by its mark; invented names; `@example.invalid`.
 *
 *   npx vitest run --config vitest.audit.config.ts a-figure-typed-over-a-changed-one
 */

const prisma = new PrismaClient();
const MARK = "zz-typed-over-audit";
const RUN = `${process.pid}`;
let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { saveEntryTerms } = await import("@/app/actions/tournament");
const { updateExpense } = await import("@/app/actions/expenses");
const { saveClubCourse, saveTee } = await import("@/app/actions/courses");
const { saveTournamentSettings } = await import("@/app/actions/settings");

/** A card `cardRefusal` takes (pars not in order, no four par 5s together), and two stroke-index sets for it. */
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
const YARDS = PARS.map((p) => p * 95);
const SI = [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
/** Another organizer's correction: the 1st and the 2nd swapped. */
const SI_THEIRS = [3, 7, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
/** This secretary's: the 3rd and the 4th swapped, over the SI they saw. */
const SI_MINE = [7, 3, 1, 11, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
/** The 2nd made a four: still no four fives together, still not in order. */
const PARS_MINE = [4, 4, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
const [D1, D2, D3] = ["2027-03-01", "2027-03-08", "2027-03-15"];
const LOOK_AGAIN = /on another screen\. Look again before saving\./;
/** The entry-terms card's sentence for a day typed over one it did not show, in the club's date words (`formatDeadline`; this club sets no locale). */
const dayTypedOver = (now: string, typed: string) =>
  `Changed to ${formatDeadline(now)} on another screen. You typed ${formatDeadline(typed)}: type it again to replace it.`;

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
  // As the club holds it before anybody else's change: what this secretary's screen was drawn with.
  await prisma.event.update({ where: { id: ids.event }, data: { capacity: 40, regDeadline: D1, regOpens: "", teePolicy: "own" } });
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
const expense = async () => {
  const x = await prisma.expense.findUniqueOrThrow({ where: { id: ids.expense }, include: { shares: true } });
  return { description: x.description, amountCents: x.amountCents, paidBy: x.paidBy, shares: splitOf(x.shares) };
};
/** A split as `[player, weight]` pairs, in one order whatever order the rows come back in. */
function splitOf(shares: readonly { playerId: string; weight: number }[]): [string, number][] {
  return shares.map((s): [string, number] => [s.playerId, s.weight]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}
const card = async () => {
  const c = await prisma.course.findUniqueOrThrow({ where: { id: ids.course }, select: { pars: true, strokeIndex: true } });
  return { pars: JSON.parse(c.pars) as number[], strokeIndex: JSON.parse(c.strokeIndex) as number[] };
};
const tee = () => prisma.tee.findUniqueOrThrow({ where: { id: ids.tee }, select: { name: true, courseRating: true, slopeRating: true } });
const policy = async () => (await prisma.event.findUniqueOrThrow({ where: { id: ids.event }, select: { teePolicy: true } })).teePolicy;

type Terms = Parameters<typeof saveEntryTerms>[0];
type Expense = Parameters<typeof updateExpense>[1];
type Card = Parameters<typeof saveClubCourse>[0];
type TeeFigures = Parameters<typeof saveTee>[1];

describe("entry terms: the places and the closing day are separate facts", () => {
  it("ET-R1 two writers: another organizer made it 30 places; a press of the closing day alone keeps their 30", async () => {
    await prisma.event.update({ where: { id: ids.event }, data: { capacity: 30 } });
    const said = await saveEntryTerms(saw({ regDeadline: D2 } as unknown as Terms, { regDeadline: D1 }));
    expect(said.ok, `a press of the closing day alone was refused, so the screen must post the places it was drawn with: ${said.error ?? ""}`).toBe(true);
    expect(await terms(), "a press of the closing day changed the places it did not send").toEqual({ places: 30, closes: D2 });
  });

  it("ET-R2 own typing: 36 places typed over the 40 they saw, while the club holds another organizer's 30: refused once, naming 30", async () => {
    await prisma.event.update({ where: { id: ids.event }, data: { capacity: 30 } });
    const said = await saveEntryTerms(saw({ regOpens: "", regDeadline: D1, capacity: 36 }, { capacity: 40 }));
    expect(await terms(), "36, typed over the 40 the secretary saw, were stored over the 30 they never saw, without a word").toEqual({ places: 30, closes: D1 });
    expect(said.ok).toBe(false);
    // The card's own words (the ruling, "Entry terms: the words", 23 Dec), said beside the box refused.
    expect(said.error ?? "", "the refusal is not the ruling's sentence for the places").toBe("Changed to 30 places on another screen. You typed 36: type it again to replace it.");
  });

  it("ET-R3 own typing: a closing day typed over the one they saw, while the club holds another organizer's: refused, naming theirs", async () => {
    await prisma.event.update({ where: { id: ids.event }, data: { regDeadline: D3 } });
    const said = await saveEntryTerms(saw({ regOpens: "", regDeadline: D2, capacity: 40 }, { regDeadline: D1 }));
    expect(await terms(), "a closing day typed over one the secretary never saw was stored without a word").toEqual({ places: 40, closes: D3 });
    expect(said.ok).toBe(false);
    expect(said.error ?? "", "the refusal is not the ruling's sentence for the closing day, in the club's date words").toBe(dayTypedOver(D3, D2));
  });
});

/*
 * THE OPENING DAY IS A THIRD FACT (the ruling, "Unruled fields, Fable, 23 Dec": places, closing day and opening day are three
 * separate facts; before the opening day an entry is refused, so it decides who may enter: rule 2). RED on main: `saveEntryTerms`
 * writes the opening day whether it was sent or not (a press without it empties it), and stores a day typed over one nobody saw.
 * Each press carries the places as the club holds them, as the card sends them today, so main's red is the opening day's, not a
 * refusal for places missing. ET-O3, the same day sent again, is a CONTROL (controls file).
 */
const [OPENS_DRAWN, OPENS_THEIRS, OPENS_TYPED] = ["2027-02-01", "2027-02-08", "2027-02-15"];
const allTerms = async () => {
  const e = await prisma.event.findUniqueOrThrow({ where: { id: ids.event }, select: { capacity: true, regDeadline: true, regOpens: true } });
  return { places: e.capacity, opens: e.regOpens, closes: e.regDeadline };
};

describe("entry terms: the opening day is its own fact (ET-O1, ET-O2, ET-O4)", () => {
  beforeEach(async () => {
    // What the secretary's card was drawn with: the opening day set.
    await prisma.event.update({ where: { id: ids.event }, data: { regOpens: OPENS_DRAWN } });
  });

  it("ET-O1 another organizer moved the opening day; a press of the places alone keeps their day", async () => {
    await prisma.event.update({ where: { id: ids.event }, data: { regOpens: OPENS_THEIRS } });
    const said = await saveEntryTerms(saw({ capacity: 36 } as unknown as Terms, { capacity: 40 }));
    expect((await allTerms()).opens, "a press that did not send the opening day emptied the one another organizer set").toBe(OPENS_THEIRS);
    expect(said.ok, `a press of the places alone was refused: ${said.error ?? ""}`).toBe(true);
    expect(await allTerms()).toEqual({ places: 36, opens: OPENS_THEIRS, closes: D1 });
  });

  it("ET-O2 an opening day typed over one nobody showed them, with a new closing day on the same press: refused, nothing written; typed again, both saved", async () => {
    await prisma.event.update({ where: { id: ids.event }, data: { regOpens: OPENS_THEIRS } });
    const said = await saveEntryTerms(saw({ capacity: 40, regOpens: OPENS_TYPED, regDeadline: D2 }, { capacity: 40, regOpens: OPENS_DRAWN, regDeadline: D1 }));
    expect(await allTerms(), "an opening day typed over one the secretary never saw was stored, or the closing day of the same press was").toEqual({
      places: 40,
      opens: OPENS_THEIRS,
      closes: D1,
    });
    expect(said.ok).toBe(false);
    expect(said.error ?? "", "the refusal is not the ruling's sentence for the opening day").toBe(dayTypedOver(OPENS_THEIRS, OPENS_TYPED));

    const again = await saveEntryTerms(saw({ capacity: 40, regOpens: OPENS_TYPED, regDeadline: D2 }, { capacity: 40, regOpens: OPENS_THEIRS, regDeadline: D1 }));
    expect(again.ok, `typed again over the day the refusal named, it was refused: ${again.error ?? ""}`).toBe(true);
    expect(await allTerms()).toEqual({ places: 40, opens: OPENS_TYPED, closes: D2 });
  });

  it("ET-O4 the closing day moved, having seen the old opening day, past which another organizer has moved it: refused as closing before it opens, naming their day", async () => {
    const [closesTyped, opensLate] = ["2027-02-20", "2027-02-25"];
    await prisma.event.update({ where: { id: ids.event }, data: { regOpens: opensLate } });
    const said = await saveEntryTerms(saw({ capacity: 40, regDeadline: closesTyped }, { capacity: 40, regOpens: OPENS_DRAWN, regDeadline: D1 }));
    expect(await allTerms(), "a closing day before the opening day another organizer set was stored, or their day emptied").toEqual({ places: 40, opens: opensLate, closes: D1 });
    expect(said.ok).toBe(false);
    expect(said.error ?? "", "the opening day was not sent, so this is not a refusal for typing over it").not.toMatch(/type it again/);
    expect(said.error ?? "", "the press is not refused as closing before it opens").toMatch(/cannot close before they open/);
    expect(said.error ?? "", "the refusal does not name the opening day now held").toContain(formatDeadline(opensLate));
  });
});

describe("an expense edit: the amount, the payer and the split are one fact; the description is plain text", () => {
  const drawn = { amountCents: 6000, paidBy: "", shares: [] as { playerId: string; weight: number }[] };
  beforeEach(() => {
    Object.assign(drawn, { paidBy: ids.p1, shares: even() });
  });

  it("X-R1 two writers: another organizer made it $80; a press of the description alone keeps their $80, payer and split", async () => {
    await prisma.expense.update({ where: { id: ids.expense }, data: { amountCents: 8000 } });
    const said = await updateExpense(ids.expense, { description: `${MARK} buggy hire, both days` } as unknown as Expense);
    expect(said.ok, `a press of the description alone was refused, so the screen must post the amount it was drawn with: ${said.error ?? ""}`).toBe(true);
    const x = await expense();
    expect({ amountCents: x.amountCents, paidBy: x.paidBy, description: x.description }).toEqual({ amountCents: 8000, paidBy: ids.p1, description: `${MARK} buggy hire, both days` });
    expect(x.shares, "a press of the description changed the split it did not send").toEqual(splitOf(even()));
  });

  it("X-R2 own typing: $70 typed over the $60 they saw, while the club holds another organizer's $80: refused once, naming $80", async () => {
    await prisma.expense.update({ where: { id: ids.expense }, data: { amountCents: 8000 } });
    const before = await expense();
    const said = await updateExpense(
      ids.expense,
      saw({ description: before.description, amountCents: 7000, paidBy: ids.p1, shares: even(), category: "cart" }, { amountCents: drawn.amountCents, paidBy: drawn.paidBy, shares: drawn.shares }),
    );
    expect(await expense(), "$70, typed over the $60 the treasurer saw, was stored over the $80 they never saw, without a word").toEqual(before);
    expect(said.ok).toBe(false);
    expect(said.error ?? "", "the refusal does not name the $80 now held").toMatch(/\$80(\.00)?/);
    expect(said.error ?? "").toMatch(LOOK_AGAIN);
  });

  it("X-R3 one fact: the payer changed over the $60 they saw, while the club holds $80: refused once, the payer and the $80 kept", async () => {
    await prisma.expense.update({ where: { id: ids.expense }, data: { amountCents: 8000 } });
    const before = await expense();
    const said = await updateExpense(
      ids.expense,
      saw({ description: before.description, amountCents: 6000, paidBy: ids.p2, shares: even(), category: "cart" }, { amountCents: drawn.amountCents, paidBy: drawn.paidBy, shares: drawn.shares }),
    );
    expect(await expense(), "a payer changed over an amount nobody saw was stored with the old amount, without a word").toEqual(before);
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toMatch(LOOK_AGAIN);
  });
});

describe("the course card: the stroke-index set is one fact, and the par of each hole", () => {
  it("CC-R1 two writers: another organizer swapped the 1st and 2nd indexes; a press of the pars alone keeps their indexes", async () => {
    await prisma.course.update({ where: { id: ids.course }, data: { strokeIndex: JSON.stringify(SI_THEIRS) } });
    const said = await saveClubCourse(saw({ id: ids.course, pars: PARS_MINE } as unknown as Card, { pars: PARS }));
    expect(said.ok, `a press of the pars alone was refused, so the editor must post the indexes it was drawn with: ${said.error ?? ""}`).toBe(true);
    expect(await card(), "a press of the pars changed the stroke indexes it did not send").toEqual({ pars: PARS_MINE, strokeIndex: SI_THEIRS });
  });

  it("CC-R2 own typing: the 3rd and 4th indexes swapped over the set they saw, while the club holds another organizer's: refused once", async () => {
    await prisma.course.update({ where: { id: ids.course }, data: { strokeIndex: JSON.stringify(SI_THEIRS) } });
    const said = await saveClubCourse(
      saw({ id: ids.course, name: `${MARK} Brackenholm`, city: "Zedbury", pars: PARS, yards: YARDS, strokeIndex: SI_MINE }, { strokeIndex: SI }),
    );
    expect(await card(), "a stroke-index set typed over one the secretary never saw was stored without a word").toEqual({ pars: PARS, strokeIndex: SI_THEIRS });
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toMatch(LOOK_AGAIN);
  });
});

describe("a set of tees: the rating and the slope are one fact; the name is plain text", () => {
  it("T-R1 two writers: another organizer made the slope 135; a press of the name alone keeps their rating and slope", async () => {
    await prisma.tee.update({ where: { id: ids.tee }, data: { slopeRating: 135 } });
    const said = await saveTee(ids.course, { name: "White (medal)" } as unknown as TeeFigures, ids.tee);
    expect(said.ok, `a press of the name alone was refused, so the editor must post the figures it was drawn with: ${said.error ?? ""}`).toBe(true);
    expect(await tee(), "a rename changed the rating or slope it did not send").toEqual({ name: "White (medal)", courseRating: 71.2, slopeRating: 135 });
  });

  it("T-R2 own typing: a rating of 71.0 typed over the 71.2 / 131 they saw, while the club holds slope 135: refused once, naming 135", async () => {
    await prisma.tee.update({ where: { id: ids.tee }, data: { slopeRating: 135 } });
    const said = await saveTee(ids.course, saw({ name: "White", gender: "any", courseRating: 71.0, slopeRating: 131, par: 71 }, { courseRating: 71.2, slopeRating: 131 }), ids.tee);
    expect(await tee(), "a rating typed over a slope the secretary never saw was stored, and the slope with it, without a word").toEqual({ name: "White", courseRating: 71.2, slopeRating: 135 });
    expect(said.ok).toBe(false);
    expect(said.error ?? "", "the refusal does not name the slope now held").toMatch(/\b135\b/);
    expect(said.error ?? "").toMatch(LOOK_AGAIN);
  });

  /*
   * THE TWO TEE SENTENCES, word for word (the Golf Product Lead, "Two tee sentences, 23 Dec", 1). A secretary refused must be told
   * WHICH figure moved, or she hunts two boxes: the slope is "slope"; the rating is "Course Rating", the box's own words. The two
   * stay ONE fact (rule 5): a box typed over its partner that moved is refused whole, nothing written, and the answer hands back the
   * pair the club holds (`changed`) for the box nobody typed in. The screen sends only the box it typed (B), so each press below does.
   */
  it("T-R3 the slope alone moved: a rating of 71.0 typed over the 71.2 / 131 they saw, the club holding 71.2 / 135: refused whole, in the slope's words", async () => {
    await prisma.tee.update({ where: { id: ids.tee }, data: { slopeRating: 135 } });
    const said = await saveTee(ids.course, saw({ name: "White", gender: "any", courseRating: 71.0 }, { courseRating: 71.2, slopeRating: 131 }), ids.tee);
    expect(await tee(), "a rating typed over a slope that moved was written: the pair is one fact and is refused whole").toEqual({ name: "White", courseRating: 71.2, slopeRating: 135 });
    expect(said.ok).toBe(false);
    expect(said.error, "the refusal does not say it was the slope that moved, word for word").toBe("The slope of White was changed to 135 on another screen. Look again before saving.");
    expect(said.changed, "the answer does not hand back the pair the club holds, so the slope box nobody typed in cannot show 135").toEqual({ courseRating: 71.2, slopeRating: 135 });
  });

  it("T-R4 the rating alone moved: a slope of 133 typed over the 71.2 / 131 they saw, the club holding 71.4 / 131: refused whole, in the Course Rating's words", async () => {
    await prisma.tee.update({ where: { id: ids.tee }, data: { courseRating: 71.4 } });
    const said = await saveTee(ids.course, saw({ name: "White", gender: "any", slopeRating: 133 }, { courseRating: 71.2, slopeRating: 131 }), ids.tee);
    expect(await tee(), "a slope typed over a rating that moved was written: the pair is one fact and is refused whole").toEqual({ name: "White", courseRating: 71.4, slopeRating: 131 });
    expect(said.ok).toBe(false);
    expect(said.error, "the refusal does not say it was the Course Rating that moved, word for word").toBe("The Course Rating of White was changed to 71.4 on another screen. Look again before saving.");
    expect(said.changed, "the answer does not hand back the pair the club holds, so the rating box nobody typed in cannot show 71.4").toEqual({ courseRating: 71.4, slopeRating: 131 });
  });

  it("T-R5 both moved: a rating of 71.0 typed over the 71.2 / 131 they saw, the club holding 71.6 / 135: refused whole, naming the pair", async () => {
    await prisma.tee.update({ where: { id: ids.tee }, data: { courseRating: 71.6, slopeRating: 135 } });
    const said = await saveTee(ids.course, saw({ name: "White", gender: "any", courseRating: 71.0 }, { courseRating: 71.2, slopeRating: 131 }), ids.tee);
    expect(await tee(), "a rating typed over a pair that moved was written").toEqual({ name: "White", courseRating: 71.6, slopeRating: 135 });
    expect(said.ok).toBe(false);
    expect(said.error, "both moved: the refusal does not name the pair, word for word").toBe("The rating and slope of White were changed to 71.6 / 135 on another screen. Look again before saving.");
    expect(said.changed).toEqual({ courseRating: 71.6, slopeRating: 135 });
  });
});

describe("the tee policy: it decides every Course Handicap", () => {
  it("TP-R1 own typing: one set for everyone chosen over the policy they saw, while the club holds another organizer's: refused once, naming it", async () => {
    await prisma.event.update({ where: { id: ids.event }, data: { teePolicy: "flight" } });
    const said = await saveTournamentSettings(saw({ teePolicy: "one" as const }, { teePolicy: "own" }));
    expect(await policy(), "a policy chosen over one the secretary never saw was stored without a word").toBe("flight");
    expect(said.ok).toBe(false);
    expect(said.error ?? "", "the refusal does not name the policy now held").toMatch(/flight may play its own tees/i);
    expect(said.error ?? "").toMatch(LOOK_AGAIN);
  });
});
