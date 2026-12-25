import { test, expect, type Locator, type Page, type TestInfo } from "./coverage";
import * as rf from "./rounds-fixture";
import { live } from "./live";
import { watchPageErrors } from "./page-errors";
import { clubToday } from "../src/lib/domain/club-clock";

/**
 * AFTER A LOOK-AGAIN REFUSAL, A BOX NOBODY TYPED IN SHOWS WHAT THE CLUB HOLDS, AND ONLY WHAT WAS TYPED TRAVELS ON THE NEXT SAVE
 * (D19-UNTOUCHED-BOX; the Principal Engineer's second read of the fix, 23 Dec 2026, items A, B, C1 and C3; the Golf Product Lead's
 * ruling of 22 Dec 2026, rules 1, 2 and 5, and "Two more", 1: the screen redraws with the typing kept). Hard cases written by the
 * Test Engineer, not the builder, before the correction is built.
 *
 * The shape, on each of the three whole-form editors (Money's expense, the tees, the course card): the person changes ONE part of
 * a coupled fact (rule 5: an expense's amount, payer and split; a tee's rating and slope; a card's eighteen stroke indexes).
 * Meanwhile another organizer saves a newer figure in ANOTHER part of it. Save is refused, in words naming it (rule 2). Then:
 *
 *   the box they never typed in shows the club's figure (it read the old one, and pressed again it put the old one back over
 *   the newer: rule 1 broken on the second press), and what they typed is still there;
 *   Save pressed again stores what they typed and keeps the other organizer's figure.
 *
 * And three smaller ones from the same read:
 *   A   Money: a person taken off a split with its chip (a button, so no change event) and Save changes: the split is SENT and
 *       stored. Today it is dropped and answered as saved.
 *   C1  Tees on a course with no card: a rename does not send the par nobody typed over another screen's newer par.
 *   C3  Money: an edit that changes only who paid does not send the description, the round or the category nobody touched.
 *
 * RED on d4deaf4b6, every row, and each red's first failing line is the fault: the old figure still in the untouched box (B), the
 * split unchanged (A), the old par / description / round / category written back (C1, C3). The words asserted are the ruling's:
 * the card's sentence exactly ("Three sentences", 2); for the amount and the tees the ruled whole-form shape ("... was changed to
 * <figure> on another screen. Look again before saving."), with the figure the other organizer saved.
 *
 * Desktop only: what is sent is the same at any width. Each test has its own club `zz-ubox2-<n>-desktop-x`, invented names and
 * `@example.invalid` addresses, dropped in a `finally`.
 */

// Requests are watched on the page itself; a service worker's would be out of sight (docs/claude/e2e-traps.md).
test.use({ serviceWorkers: "block" });
test.afterAll(async () => {
  await rf.prisma.$disconnect();
});

const desktopOnly = (info: TestInfo) => test.skip(info.project.name !== "desktop", "what is sent is the same at every width");
const markFor = (n: string, info: TestInfo) => `zz-ubox2-${n}-${info.project.name}-x`;
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const exactly = (s: string) => new RegExp(escaped(s));

/** The answer to the next save this page sends that names `id`: the club has done with it, whatever it did. */
const answerTo = (page: Page, id: string) =>
  page.waitForResponse((r) => r.request().method() === "POST" && (r.request().postData() ?? "").includes(id), { timeout: 30_000 });
/** One press of a Save, and the club's whole answer to it, before anything else is touched. */
async function pressOnce(page: Page, save: Locator, id: string) {
  await expect(save, "Save cannot be pressed").toBeEnabled({ timeout: 20_000 });
  const answered = answerTo(page, id);
  await save.click();
  await answered;
}
/** Words the ruling gives, on the screen, said as information: never an alert (rule 6). */
async function saidPolitely(page: Page, words: RegExp, what: string) {
  const line = page.locator("main").getByText(words).locator("visible=true").first();
  await expect(line, what).toBeVisible({ timeout: 20_000 });
  expect(await line.evaluate((el) => el.closest('[role="alert"]') === null), `${what}: said as an alert, not as information`).toBe(true);
}

type World = {
  page: Page;
  mark: string;
  stageId: string;
  players: { id: string; name: string }[];
  expenseId: string;
  /** A course WITH a card, and its White tees (71.2 / 131). */
  larch: { id: string; name: string; teeId: string };
  /** A course with NO card, so its Yellow tees' par (70) is the set's own figure. */
  fern: { id: string; name: string; teeId: string };
};

const SI_DRAWN = [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
/** Another organizer's correction: the 1st and the 2nd swapped. Still each of 1-18 once, odd out and even home, so it passes `cardRefusal`. */
const SI_THEIRS = [3, 7, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];

function walk(title: string, n: string, body: (w: World) => Promise<void>) {
  test(title, async ({ page, context, baseURL }, info) => {
    desktopOnly(info);
    test.setTimeout(150_000);
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = markFor(n, info);
    const club = await rf.makeClub(mark);
    try {
      const { timeZone } = await rf.prisma.organization.findUniqueOrThrow({ where: { id: club.orgId }, select: { timeZone: true } });
      const { event, stages, players } = await rf.makeEvent(club, "Autumn Open", {
        status: "draft",
        stages: [{}],
        players: 3,
        event: { capacity: 40, regDeadline: rf.addDays(clubToday(timeZone), 30), course: `${mark} Brackenholm`, moneyMode: "split" },
      });
      const larch = await rf.prisma.course.create({
        data: {
          organizationId: club.orgId,
          name: `${mark} Larchmere`,
          city: "Zedbury",
          pars: JSON.stringify(rf.CARD_PARS),
          strokeIndex: JSON.stringify(SI_DRAWN),
          yards: JSON.stringify(new Array(18).fill(380)),
        },
        select: { id: true, name: true },
      });
      const white = await rf.prisma.tee.create({ data: { courseId: larch.id, name: "White", gender: "any", courseRating: 71.2, slopeRating: 131, par: 72 } });
      const fern = await rf.prisma.course.create({
        data: { organizationId: club.orgId, name: `${mark} Fernlow`, city: "Zedbury", pars: "", yards: "", strokeIndex: "", source: "manual" },
        select: { id: true, name: true },
      });
      const yellow = await rf.prisma.tee.create({ data: { courseId: fern.id, name: "Yellow", gender: "any", courseRating: 69.8, slopeRating: 124, par: 70 } });
      const expense = await rf.prisma.expense.create({
        data: {
          eventId: event.id,
          description: `${mark} buggy hire`,
          amountCents: 6000,
          paidBy: players[0].id,
          category: "cart",
          shares: { create: players.map((p) => ({ playerId: p.id, weight: 1 })) },
        },
      });
      await rf.signIn(context, baseURL!, club, event.id);
      await body({
        page,
        mark,
        stageId: stages[0].id,
        players: players.map((p) => ({ id: p.id, name: p.name })),
        expenseId: expense.id,
        larch: { ...larch, teeId: white.id },
        fern: { ...fern, teeId: yellow.id },
      });
    } finally {
      await rf.prisma.course.deleteMany({ where: { name: { startsWith: mark } } });
      await rf.dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
}

/* ------------------------------------------------------------------ Money: the expense editor */

const saveChanges = (page: Page) => page.getByRole("button", { name: "Save changes", exact: true });
/** The expense form: the innermost section that holds its Save changes. */
const expenseForm = (page: Page) => page.locator("section").filter({ has: saveChanges(page) }).last();
const amountBox = (page: Page) => page.getByLabel("Amount", { exact: true });
const payerBox = (page: Page) => page.getByLabel("Who paid", { exact: true });
const expenseHeld = async (id: string) => {
  const x = await rf.prisma.expense.findUniqueOrThrow({
    where: { id },
    select: { description: true, category: true, stageId: true, amountCents: true, paidBy: true, shares: { select: { playerId: true } } },
  });
  return { ...x, shares: x.shares.map((s) => s.playerId).sort() };
};

/** Money, as the secretary has it, with the buggy hire open in the editor on the $60 the club held. */
async function openTheBuggyHire(w: World): Promise<Locator> {
  await w.page.goto(`/me/money?bust=${Date.now()}`);
  const more = w.page.locator("summary", { hasText: /^More:/ });
  if (await more.count()) await more.first().click();
  const edit = w.page.locator("details", { hasText: `${w.mark} buggy hire` }).last().getByRole("button", { name: "Edit" });
  await live(edit, "the expense's Edit");
  await edit.click();
  await expect(amountBox(w.page), "the editor did not open on the $60 the club held").toHaveValue(/^60(\.00)?$/, { timeout: 20_000 });
  return expenseForm(w.page);
}

walk("money A1: a person taken off the split with their chip, and Save changes, is stored: the split is never dropped as if saved", "a1", async (w) => {
  const form = await openTheBuggyHire(w);
  const [p0, p1, p2] = w.players;
  const chip = form.getByRole("button", { name: p2.name, exact: true });
  await expect(chip, "the editor does not show who shares the line").toHaveAttribute("aria-pressed", "true");
  await chip.click();
  await expect(chip, "STAGING: the press did not take them off the split on the screen").toHaveAttribute("aria-pressed", "false");
  await pressOnce(w.page, saveChanges(w.page), w.expenseId);
  await expect(saveChanges(w.page), "the editor did not close on the club's yes").toHaveCount(0, { timeout: 20_000 });
  const held = await expenseHeld(w.expenseId);
  expect(held.shares, `${p2.name} was taken off the split and Save changes said nothing, but the club still splits it three ways`).toEqual([p0.id, p1.id].sort());
  expect({ amountCents: held.amountCents, paidBy: held.paidBy }, "the amount or who paid moved, though nobody touched either").toEqual({ amountCents: 6000, paidBy: p0.id });
});

walk("money B1: who paid changed, refused over another organizer's $80; the amount box nobody typed in shows $80, and Save changes again keeps it", "b1", async (w) => {
  await openTheBuggyHire(w);
  const [, p1] = w.players;
  await live(payerBox(w.page), "who paid");
  await payerBox(w.page).selectOption(p1.id);
  // Another organizer's phone: the bill was $80.
  await rf.prisma.expense.update({ where: { id: w.expenseId }, data: { amountCents: 8000 } });
  await pressOnce(w.page, saveChanges(w.page), w.expenseId);
  await saidPolitely(w.page, /The amount was changed to \$80(\.00)? on another screen\. Look again before saving\./, "the refusal does not name the $80 the club holds");
  await expect(amountBox(w.page), "after the refusal the amount box nobody typed in still shows the $60: pressed again it puts $60 over the $80").toHaveValue(/^80(\.00)?$/, { timeout: 20_000 });
  await expect(payerBox(w.page), "the refusal threw away who paid, which was what the secretary chose").toHaveValue(p1.id);
  await pressOnce(w.page, saveChanges(w.page), w.expenseId);
  await expect(saveChanges(w.page), "Save changes, pressed again over the figures now shown, did not save").toHaveCount(0, { timeout: 20_000 });
  const held = await expenseHeld(w.expenseId);
  expect({ amountCents: held.amountCents, paidBy: held.paidBy }, "the $80 another organizer saved was not kept, or who paid was not stored").toEqual({ amountCents: 8000, paidBy: p1.id });
  expect(held.shares, "the split moved, though nobody touched it").toEqual(w.players.map((p) => p.id).sort());
});

walk("money C3: an edit that changes only who paid leaves the description, the round and the category another organizer set", "c3", async (w) => {
  await openTheBuggyHire(w);
  const [, p1] = w.players;
  await live(payerBox(w.page), "who paid");
  // Another organizer files the line again: other words, the first round, green fees. None of the three is part of the split.
  const theirs = { description: `${w.mark} green fees, Saturday`, category: "green-fee", stageId: w.stageId };
  await rf.prisma.expense.update({ where: { id: w.expenseId }, data: theirs });
  await payerBox(w.page).selectOption(p1.id);
  await pressOnce(w.page, saveChanges(w.page), w.expenseId);
  await expect(saveChanges(w.page), "a change of who paid over a split nobody else moved was not saved").toHaveCount(0, { timeout: 20_000 });
  const held = await expenseHeld(w.expenseId);
  expect(
    { description: held.description, category: held.category, stageId: held.stageId },
    "Save changes sent the description, the round and the category the editor was opened on, which nobody touched, over the ones another organizer set",
  ).toEqual(theirs);
  expect({ amountCents: held.amountCents, paidBy: held.paidBy }, "who paid was not stored").toEqual({ amountCents: 6000, paidBy: p1.id });
});

/* ------------------------------------------------------------------ the tees and the course card, on Tournament details */

/** A box in the card or tee editor, by the words above it (as `club-course.spec.ts` finds them). */
const fieldBox = (within: Locator, label: string | RegExp) =>
  within.locator(".field", { has: within.page().locator("label", { hasText: label }) }).locator("input, textarea, select").first();
async function openCourses(page: Page): Promise<Locator> {
  await page.goto(`/event?bust=${Date.now()}`);
  const card = page.locator(".card", { has: page.locator(".card-title", { hasText: /^Courses$/ }) }).first();
  await expect(card, "Tournament details has no list of courses").toBeVisible({ timeout: 20_000 });
  return card;
}
const courseRow = (courses: Locator, name: string) => courses.locator("tbody tr").filter({ hasText: name }).first();
/** A course's tees, unfolded, with the named set open in the editor. */
async function openTees(page: Page, course: string, set: string): Promise<Locator> {
  const courses = await openCourses(page);
  const tees = courseRow(courses, course).locator("xpath=following-sibling::tr[1]").locator("details").first();
  await expect(tees, "the course's tees are not listed under it").toBeVisible({ timeout: 20_000 });
  if (!(await tees.evaluate((d) => (d as HTMLDetailsElement).open))) await tees.locator(":scope > summary").click();
  const edit = tees.locator("tbody tr", { hasText: set }).getByTitle("Edit these tees");
  await live(edit, "the tees' Edit");
  await edit.click();
  return tees;
}
const saveTees = (tees: Locator) => tees.getByRole("button", { name: "Save tees", exact: true });
const teeHeld = (id: string) => rf.prisma.tee.findUniqueOrThrow({ where: { id }, select: { name: true, courseRating: true, slopeRating: true, par: true } });

walk("tees B2: the rating typed, refused over another organizer's slope of 135; the slope box nobody typed in shows 135, and Save tees again keeps it", "b2", async (w) => {
  const tees = await openTees(w.page, w.larch.name, "White");
  const rating = fieldBox(tees, /^Course Rating$/);
  const slope = fieldBox(tees, /^Slope$/);
  await expect(slope, "the editor did not open on the slope the club held").toHaveValue("131", { timeout: 20_000 });
  await rating.fill("71.4");
  // Another organizer's screen: the slope was 135.
  await rf.prisma.tee.update({ where: { id: w.larch.teeId }, data: { slopeRating: 135 } });
  await pressOnce(w.page, saveTees(tees), w.larch.teeId);
  await saidPolitely(w.page, /changed to [^.]*\b135 on another screen\. Look again before saving\./, "the refusal does not name the slope of 135 the club holds");
  await expect(slope, "after the refusal the slope box nobody typed in still shows 131: pressed again it puts 131 over the 135, and every Course Handicap off these tees moves").toHaveValue("135", { timeout: 20_000 });
  await expect(rating, "the refusal threw away the rating that was typed").toHaveValue("71.4");
  await pressOnce(w.page, saveTees(tees), w.larch.teeId);
  await expect(saveTees(tees), "Save tees, pressed again over the figures now shown, did not save").toHaveCount(0, { timeout: 20_000 });
  const held = await teeHeld(w.larch.teeId);
  expect({ courseRating: held.courseRating, slopeRating: held.slopeRating }, "the rating typed was not stored, or the 135 another organizer saved was not kept").toEqual({ courseRating: 71.4, slopeRating: 135 });
});

walk("tees C1: a set on a course with no card renamed leaves the par of 71 another organizer saved", "c1", async (w) => {
  const tees = await openTees(w.page, w.fern.name, "Yellow");
  await expect(fieldBox(tees, /^Par$/), "the editor of a set with no card did not open on the par the club held").toHaveValue("70", { timeout: 20_000 });
  // Another organizer's screen: the par of these tees is 71.
  await rf.prisma.tee.update({ where: { id: w.fern.teeId }, data: { par: 71 } });
  await fieldBox(tees, /^Name$/).fill("Yellow (winter)");
  await pressOnce(w.page, saveTees(tees), w.fern.teeId);
  await expect(saveTees(tees), "the rename was not saved").toHaveCount(0, { timeout: 20_000 });
  const held = await teeHeld(w.fern.teeId);
  expect(held.name, "the new name was not stored").toBe("Yellow (winter)");
  expect(held.par, "the rename sent the par of 70 nobody typed over the 71 another organizer saved: every Course Handicap off these tees moves").toBe(71);
});

walk("course card B3: the 3rd and 4th swapped, refused over another organizer's 1st and 2nd; the holes nobody typed in show theirs, and Save course again keeps them", "b3", async (w) => {
  const courses = await openCourses(w.page);
  const edit = courseRow(courses, w.larch.name).getByRole("button", { name: "Edit" });
  await live(edit, "the course's Edit");
  await edit.click();
  const si = (hole: number) => courses.getByLabel(`Stroke index, hole ${hole}`, { exact: true });
  await expect(si(3), "the editor did not open on the card the club held").toHaveValue("11", { timeout: 20_000 });
  await expect(si(4)).toHaveValue("1");
  await si(3).fill("1");
  await si(4).fill("11");
  // Another organizer's screen: the 1st and the 2nd holes' indexes swapped.
  await rf.prisma.course.update({ where: { id: w.larch.id }, data: { strokeIndex: JSON.stringify(SI_THEIRS) } });
  const save = courses.getByRole("button", { name: "Save course", exact: true });
  await pressOnce(w.page, save, w.larch.id);
  await saidPolitely(w.page, exactly(`The stroke indexes of ${w.larch.name} were changed on another screen. Look again before saving.`), "the refusal is not the ruling's sentence for the card");
  await expect(si(1), "after the refusal the 1st, which nobody typed in, still shows 7: pressed again it puts the old stroke indexes back over theirs").toHaveValue("3", { timeout: 20_000 });
  await expect(si(2), "after the refusal the 2nd, which nobody typed in, still shows 3").toHaveValue("7");
  await expect(si(3), "the refusal threw away the 3rd that was typed").toHaveValue("1");
  await expect(si(4), "the refusal threw away the 4th that was typed").toHaveValue("11");
  await pressOnce(w.page, save, w.larch.id);
  await expect(save, "Save course, pressed again over the card now shown, did not save").toHaveCount(0, { timeout: 20_000 });
  const held = await rf.prisma.course.findUniqueOrThrow({ where: { id: w.larch.id }, select: { strokeIndex: true } });
  expect(JSON.parse(held.strokeIndex), "the stored card is not theirs in the 1st and 2nd with the secretary's 3rd and 4th").toEqual([3, 7, 1, 11, ...SI_THEIRS.slice(4)]);
});
