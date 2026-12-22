import type { Request } from "@playwright/test";
import { test, expect, type Locator, type Page, type TestInfo } from "./coverage";
import * as rf from "./rounds-fixture";
import { live } from "./live";
import { watchPageErrors } from "./page-errors";
import { prizesCard, savedBeforeReload } from "./save-settled";
import { clubToday } from "../src/lib/domain/club-clock";

/**
 * A BOX NOBODY TYPED IN NEVER PUTS AN OLD FIGURE OVER A NEW ONE (D19-UNTOUCHED-BOX; hard cases written before the build,
 * 22 Dec 2026, by the Test Engineer, not the builder).
 *
 * The shape, on every screen here: this person's screen was drawn with X. Meanwhile somebody else (a second tab, another
 * organizer's phone) saves Y. This person changes a DIFFERENT box and saves, and the box they never typed in sends X, which goes
 * over Y. Nobody chose X twice; nobody is told.
 *
 *   Prizes      Runner-up's amount (money). Walked as the secretary on /prizes: Winner typed, the keyboard moves on to Runner-up,
 *               Runner-up left with nothing typed. QA's ruling of 19 Dec (5a): such a box sends nothing and shows the new figure.
 *   Members     a member's handicap index (every round they play is given strokes off it). The secretary opens the member to put
 *               a note right; another organizer sets the index meanwhile; Save changes.
 *   Event       the tournament's course, and its days (its rounds move with them). Event details as the club sees it today (the
 *               old screen, where Save event sends the whole form); the secretary renames the tournament.
 *
 * In each: the two-writer case (RED on main, and its printed reason is the old figure stored), the CONTROL where nobody else saved
 * (green), and the CONTROL where this person DID type in that box (green: their figure wins). What the person should SEE when theirs
 * meets somebody else's is not ruled yet (`hard-cases-untouched-box-2026-12-22.md`, Q1 to Q3), so these rows hold only what is
 * stored: either cure (send only what was typed, or refuse in words) turns the red rows green.
 *
 * Desktop only: the faults are in what is sent, the same at any width. Every test has its own club `zz-ubox-<n>-desktop-x`,
 * invented names and `@example.invalid` addresses, dropped in a `finally`.
 */

// Requests are watched on the page itself; a service worker's would be out of sight (docs/claude/e2e-traps.md).
test.use({ serviceWorkers: "block" });
test.afterAll(async () => {
  await rf.prisma.$disconnect();
});

const desktopOnly = (info: TestInfo) => test.skip(info.project.name !== "desktop", "what is sent is the same at every width");
const markFor = (n: string, info: TestInfo) => `zz-ubox-${n}-${info.project.name}-x`;
const escaped = (s: string) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
/** Every save this page sends that names `id`, from now on: the other tab's are its own page's. */
const postsNaming = (page: Page, id: string): Request[] => {
  const seen: Request[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && (r.postData() ?? "").includes(id)) seen.push(r);
  });
  return seen;
};
/** The answer to the next save this page sends that names `id`: the club has done with it, whatever it did. */
const answerTo = (page: Page, id: string) =>
  page.waitForResponse((r) => r.request().method() === "POST" && (r.request().postData() ?? "").includes(id), { timeout: 30_000 });

/* ------------------------------------------------------------------ prizes (money) */

const amount = (page: Page, category: string): Locator => page.getByLabel(`Amount for ${category}`, { exact: true }).locator("visible=true");
const purse = (page: Page): Locator => page.locator(".card", { has: page.getByText("Total purse", { exact: true }) }).last();
/** The purse reads this many whole units: it is drawn from what the club holds, so it says which screen is up. */
const purseSays = (n: number) => new RegExp(`(^|\\D)${n}(\\.00)?(\\D|$)`);

async function openPrizes(page: Page, category: string, holds: string) {
  await page.goto(`/prizes?bust=${Date.now()}`);
  await expect(amount(page, category), "the prize list is not drawn with what the club holds").toHaveValue(holds, { timeout: 20_000 });
  await live(amount(page, category), "the amount box");
}

type PrizeWorld = { page: Page; mark: string; eventId: string; winner: { id: string; category: string }; second: { id: string; category: string } };

function prizeWalk(title: string, n: string, body: (w: PrizeWorld, open: () => Promise<Page>) => Promise<void>) {
  test(title, async ({ page, context, baseURL }, info) => {
    desktopOnly(info);
    test.setTimeout(150_000);
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = markFor(n, info);
    const club = await rf.makeClub(mark);
    const tabs: Page[] = [];
    try {
      const { event } = await rf.makeEvent(club, "Spring Medal", { stages: [{}], players: 2 });
      const winner = await rf.prisma.prize.create({ data: { eventId: event.id, category: `${mark} Winner`, position: 1, amount: 50 } });
      const second = await rf.prisma.prize.create({ data: { eventId: event.id, category: `${mark} Runner-up`, position: 2, amount: 30 } });
      await rf.signIn(context, baseURL!, club, event.id);
      await openPrizes(page, winner.category, "50");
      const open = async () => {
        const tab = await context.newPage();
        tabs.push(tab);
        watchPageErrors(tab, errors, "other tab");
        await openPrizes(tab, second.category, "30");
        return tab;
      };
      await body({ page, mark, eventId: event.id, winner, second }, open);
    } finally {
      for (const tab of tabs) await tab.close();
      await rf.dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
}

const amountOf = async (id: string) => (await rf.prisma.prize.findUniqueOrThrow({ where: { id } })).amount;

/** Another organizer, in their own tab: Runner-up made 40, and stored. */
async function otherTabMakesRunnerUp40(w: PrizeWorld, open: () => Promise<Page>) {
  const tab = await open();
  await amount(tab, w.second.category).fill("40");
  await tab.keyboard.press("Tab");
  await expect.poll(() => amountOf(w.second.id), { timeout: 20_000, message: "the other tab's 40 was never stored, so this proves nothing" }).toBe(40);
  await savedBeforeReload(prizesCard(tab));
  await w.page.bringToFront();
}

/** Winner made 60, and the keyboard moved on into Runner-up's box, as a click there does; that save's answer brings the screen back. */
async function winnerThenIntoRunnerUp(w: PrizeWorld, purseAfter: number) {
  await amount(w.page, w.winner.category).fill("60");
  await amount(w.page, w.second.category).click(); // leaving Winner starts its save
  await expect.poll(() => amountOf(w.winner.id), { timeout: 20_000, message: "Winner's 60 was not stored" }).toBe(60);
  await expect(purse(w.page), "the screen Winner's save brought back is not up, so this proves nothing").toContainText(purseSays(purseAfter), { timeout: 20_000 });
}

/** The last word on the list: Winner made 61. Saves wait their turn on this screen, so anything Runner-up's box sent has been answered. */
async function lastWord(w: PrizeWorld) {
  await amount(w.page, w.winner.category).fill("61");
  await w.page.keyboard.press("Tab");
  await expect.poll(() => amountOf(w.winner.id), { timeout: 20_000, message: "the last save was not stored" }).toBe(61);
  await savedBeforeReload(prizesCard(w.page));
}

prizeWalk("prizes: Runner-up left with nothing typed does not put its 30 over the 40 another tab saved", "pa", async (w, open) => {
  const sent = postsNaming(w.page, w.second.id);
  await otherTabMakesRunnerUp40(w, open);
  await winnerThenIntoRunnerUp(w, 100); // 60 and the club's 40
  await w.page.keyboard.press("Tab"); // Runner-up left: nothing was typed in it
  await lastWord(w);
  expect(await amountOf(w.second.id), "the 30 nobody typed was stored over the 40 another organizer saved").toBe(40);
  expect(sent.length, "this tab sent Runner-up's amount, and nobody typed one").toBe(0);
  await expect(amount(w.page, w.second.category), "the box left untouched does not show what the club holds").toHaveValue("40");
});

prizeWalk("prizes CONTROL: nobody else changed Runner-up; left with nothing typed, nothing is sent and the 30 stays", "pb", async (w) => {
  const sent = postsNaming(w.page, w.second.id);
  await winnerThenIntoRunnerUp(w, 90); // 60 and 30
  await w.page.keyboard.press("Tab");
  await lastWord(w);
  expect(await amountOf(w.second.id)).toBe(30);
  expect(sent.length, "a box nobody typed in sent an amount").toBe(0);
});

prizeWalk("prizes CONTROL: they DID type in Runner-up after another tab's 40; their 35 is the amount kept", "pc", async (w, open) => {
  await otherTabMakesRunnerUp40(w, open);
  await winnerThenIntoRunnerUp(w, 100);
  await amount(w.page, w.second.category).fill("35");
  await w.page.keyboard.press("Tab");
  await lastWord(w);
  expect(await amountOf(w.second.id), "what the secretary typed was not the amount kept").toBe(35);
  await expect(amount(w.page, w.second.category)).toHaveValue("35");
});

/* ------------------------------------------------------------------ members (a handicap index) */

const MEMBER = rf.NAMES[4];

type MemberWorld = { page: Page; memberId: string; open: () => Promise<Page> };

function memberWalk(title: string, n: string, body: (w: MemberWorld) => Promise<void>) {
  test(title, async ({ page, context, baseURL }, info) => {
    desktopOnly(info);
    test.setTimeout(150_000);
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = markFor(n, info);
    const club = await rf.makeClub(mark);
    const tabs: Page[] = [];
    try {
      const { event } = await rf.makeEvent(club, "Spring Medal", { stages: [{}], players: 2 });
      const member = await rf.prisma.member.create({
        data: { organizationId: club.orgId, name: MEMBER, email: `${mark}-member@example.invalid`, handicap: 12.4, handicapSource: "manual" },
      });
      await rf.signIn(context, baseURL!, club, event.id);
      const open = async () => {
        const tab = await context.newPage();
        tabs.push(tab);
        watchPageErrors(tab, errors, "other tab");
        return tab;
      };
      await body({ page, memberId: member.id, open });
    } finally {
      for (const tab of tabs) await tab.close();
      await rf.dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
}

/** Members, the member's Edit pressed: the form, opened on what the club holds. */
async function editMember(page: Page): Promise<Locator> {
  await page.goto(`/roster?bust=${Date.now()}`);
  const edit = page.getByRole("row").filter({ hasText: MEMBER }).getByRole("button", { name: "Edit", exact: true });
  await live(edit, "the member's Edit");
  await edit.click();
  const form = page.locator(".card").filter({ has: page.getByText("Edit member", { exact: true }) });
  await expect(form.getByLabel("Name", { exact: true }), "the member's form did not open on the member").toHaveValue(MEMBER, { timeout: 20_000 });
  return form;
}
const indexBox = (form: Locator) => form.getByLabel("Handicap index", { exact: true });
const notesBox = (form: Locator) => form.getByLabel(/^Notes/);
const memberHeld = (id: string) => rf.prisma.member.findUniqueOrThrow({ where: { id }, select: { handicap: true, handicapSource: true, notes: true } });

/** Save changes, and the club's answer to it, whatever it was. */
async function saveMember(page: Page, form: Locator, memberId: string) {
  const answered = answerTo(page, memberId);
  await form.getByRole("button", { name: "Save changes", exact: true }).click();
  await answered;
}

/** Another organizer, in their own tab, sets the index to 10.1 and saves. */
async function otherTabSetsTheIndex(w: MemberWorld) {
  const tab = await w.open();
  const theirs = await editMember(tab);
  await expect(indexBox(theirs)).toHaveValue("12.4");
  await indexBox(theirs).fill("10.1");
  await saveMember(tab, theirs, w.memberId);
  await expect.poll(async () => (await memberHeld(w.memberId)).handicap, { timeout: 20_000, message: "the other tab's 10.1 was never stored, so this proves nothing" }).toBe(10.1);
  await w.page.bringToFront();
}

memberWalk("members: a note put right does not put the index the form opened with over the one another organizer set", "ma", async (w) => {
  const form = await editMember(w.page);
  await expect(indexBox(form)).toHaveValue("12.4");
  await otherTabSetsTheIndex(w);
  await notesBox(form).fill("Prefers an early tee time");
  await saveMember(w.page, form, w.memberId);
  expect((await memberHeld(w.memberId)).handicap, "the 12.4 nobody typed was stored over the 10.1 another organizer set").toBe(10.1);
});

memberWalk("members CONTROL: nobody else changed the index; the note is kept and the index stays 12.4", "mb", async (w) => {
  const form = await editMember(w.page);
  await notesBox(form).fill("Prefers an early tee time");
  await saveMember(w.page, form, w.memberId);
  expect(await memberHeld(w.memberId)).toEqual({ handicap: 12.4, handicapSource: "manual", notes: "Prefers an early tee time" });
});

memberWalk("members CONTROL: they DID type the index, 9.8, after another organizer's 10.1; theirs is kept", "mc", async (w) => {
  const form = await editMember(w.page);
  await otherTabSetsTheIndex(w);
  await indexBox(form).fill("9.8");
  await notesBox(form).fill("Prefers an early tee time");
  await saveMember(w.page, form, w.memberId);
  expect((await memberHeld(w.memberId)).handicap, "the index the secretary typed was not kept").toBe(9.8);
});

/* ------------------------------------------------------------------ event details (the course, the days) */

const firstDay = (page: Page) => page.getByLabel("Tournament dates, first day", { exact: true });
const lastDay = (page: Page) => page.getByLabel("Tournament dates, last day", { exact: true });
/** The event's name on Event details: the first text box of the card the dates are in. */
const nameBox = (page: Page) => page.locator("main .card").filter({ has: firstDay(page) }).locator("input.input").first();

type Course = { id: string; name: string };
type EventWorld = { page: Page; mark: string; eventId: string; stageId: string; today: string; hollins: Course; fellside: Course; ashby: Course; open: () => Promise<Page> };

async function openDetails(page: Page) {
  await page.goto(`/event?bust=${Date.now()}`);
  await live(firstDay(page), "the first day");
  await expect(nameBox(page)).toHaveValue(/Spring Medal/, { timeout: 20_000 });
}

function eventWalk(title: string, n: string, body: (w: EventWorld) => Promise<void>) {
  test(title, async ({ page, context, baseURL }, info) => {
    desktopOnly(info);
    test.setTimeout(150_000);
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = markFor(n, info);
    const club = await rf.makeClub(mark);
    const tabs: Page[] = [];
    try {
      const { timeZone } = await rf.prisma.organization.findUniqueOrThrow({ where: { id: club.orgId }, select: { timeZone: true } });
      const today = clubToday(timeZone);
      const course = (name: string) =>
        rf.prisma.course.create({
          data: {
            organizationId: club.orgId,
            name: `${mark} ${name}`,
            pars: JSON.stringify(rf.CARD_PARS),
            strokeIndex: JSON.stringify([7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14]),
            yards: JSON.stringify(new Array(18).fill(380)),
          },
          select: { id: true, name: true },
        });
      const hollins = await course("Hollins Moss");
      const fellside = await course("Fellside");
      const ashby = await course("Ashby Vale");
      const day = rf.addDays(today, 20);
      const { event, stages } = await rf.makeEvent(club, "Spring Medal", {
        status: "draft",
        stages: [{ playedOn: day }],
        players: 2,
        event: { course: hollins.name, courseId: hollins.id, customPars: "", customStrokeIndex: "", startOn: day, endOn: day, dates: day },
      });
      await rf.prisma.eventCourse.create({ data: { eventId: event.id, courseId: hollins.id } });
      await rf.signIn(context, baseURL!, club, event.id);
      const open = async () => {
        const tab = await context.newPage();
        tabs.push(tab);
        watchPageErrors(tab, errors, "other tab");
        return tab;
      };
      await body({ page, mark, eventId: event.id, stageId: stages[0].id, today, hollins, fellside, ashby, open });
    } finally {
      for (const tab of tabs) await tab.close();
      await rf.dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
}

const eventHeld = (id: string) =>
  rf.prisma.event.findUniqueOrThrow({ where: { id }, select: { name: true, course: true, courseId: true, startOn: true, endOn: true } });
const roundDay = async (stageId: string) => (await rf.prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { playedOn: true } })).playedOn;

/** The Golf course box, a course chosen from the list it opens (nothing typed: typing can look a course up in the directory). */
async function chooseCourse(page: Page, course: Course) {
  const where = page.getByRole("combobox", { name: "Golf course" });
  await rf.centre(where);
  await live(where, "the Golf course box");
  await where.click();
  await page.getByRole("option", { name: escaped(course.name) }).first().click();
}

/** Save event, and the club's answer to it, whatever it was. `says` is text the press carries (the name, or the course's id). */
async function saveEvent(page: Page, says: string) {
  const answered = answerTo(page, says);
  await page.getByRole("button", { name: "Save event", exact: true }).click();
  await answered;
}

const renamed = (w: EventWorld) => `${w.mark} Spring Medal (sponsored)`;

/** Another organizer, in their own tab, moves the tournament to Fellside and saves. */
async function otherTabMovesItToFellside(w: EventWorld) {
  const tab = await w.open();
  await openDetails(tab);
  await chooseCourse(tab, w.fellside);
  await saveEvent(tab, w.fellside.id);
  await expect.poll(async () => (await eventHeld(w.eventId)).courseId, { timeout: 20_000, message: "the other tab's Fellside was never stored, so this proves nothing" }).toBe(w.fellside.id);
  await w.page.bringToFront();
}

eventWalk("event details: a rename does not put the course the screen was drawn with over the one another organizer chose", "ea", async (w) => {
  await openDetails(w.page);
  await otherTabMovesItToFellside(w);
  await nameBox(w.page).fill(renamed(w));
  await saveEvent(w.page, renamed(w));
  const held = await eventHeld(w.eventId);
  expect({ course: held.course, courseId: held.courseId }, "Hollins Moss, which nobody chose again, was stored over Fellside").toEqual({ course: w.fellside.name, courseId: w.fellside.id });
});

eventWalk("event details: a rename does not put the days the screen was drawn with over the ones another organizer saved", "eb", async (w) => {
  await openDetails(w.page);
  const tab = await w.open();
  await openDetails(tab);
  const [start, end] = [rf.addDays(w.today, 27), rf.addDays(w.today, 28)];
  await firstDay(tab).fill(start);
  await lastDay(tab).fill(end);
  await tab.getByRole("button", { name: "Save dates", exact: true }).click();
  await expect.poll(async () => { const e = await eventHeld(w.eventId); return [e.startOn, e.endOn]; }, { timeout: 20_000, message: "the other tab's days were never stored, so this proves nothing" }).toEqual([start, end]);
  const theirRoundDay = await roundDay(w.stageId);
  await w.page.bringToFront();

  await nameBox(w.page).fill(renamed(w));
  await saveEvent(w.page, renamed(w));
  const held = await eventHeld(w.eventId);
  expect([held.startOn, held.endOn], "the days nobody changed again were put back over the ones another organizer saved").toEqual([start, end]);
  expect(await roundDay(w.stageId), "the round moved back with them").toBe(theirRoundDay);
});

eventWalk("event details CONTROL: nobody else changed anything; the rename is kept and the course and days stay", "ec", async (w) => {
  await openDetails(w.page);
  const before = await eventHeld(w.eventId);
  const dayBefore = await roundDay(w.stageId);
  await nameBox(w.page).fill(renamed(w));
  await saveEvent(w.page, renamed(w));
  expect(await eventHeld(w.eventId)).toEqual({ ...before, name: renamed(w) });
  expect(await roundDay(w.stageId)).toBe(dayBefore);
});

eventWalk("event details CONTROL: they DID choose a course, Ashby Vale, after another organizer's Fellside; theirs is kept with the new name", "ed", async (w) => {
  await openDetails(w.page);
  await otherTabMovesItToFellside(w);
  await chooseCourse(w.page, w.ashby);
  await nameBox(w.page).fill(renamed(w));
  await saveEvent(w.page, renamed(w));
  const held = await eventHeld(w.eventId);
  expect({ name: held.name, courseId: held.courseId }, "the course the secretary chose was not kept").toEqual({ name: renamed(w), courseId: w.ashby.id });
});
