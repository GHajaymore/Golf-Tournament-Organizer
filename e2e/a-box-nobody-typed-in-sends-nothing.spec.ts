import type { Request } from "@playwright/test";
import { test, expect, type Locator, type Page, type TestInfo } from "./coverage";
import * as rf from "./rounds-fixture";
import { live } from "./live";
import { watchPageErrors } from "./page-errors";
import { prizesCard, savedBeforeReload } from "./save-settled";
import { clubToday } from "../src/lib/domain/club-clock";
import { buildBracket } from "../src/lib/domain/bracket";

/**
 * A BOX NOBODY TYPED IN NEVER PUTS AN OLD FIGURE OVER A NEW ONE, AND A FIGURE TYPED OVER ONE NOBODY SAW IS REFUSED ONCE
 * (D19-UNTOUCHED-BOX; hard cases written before the build, 22 Dec 2026, by the Test Engineer, not the builder; brought into line
 * with the Golf Product Lead's ruling of 22 Dec 2026, `golf-ruling-untouched-box-2026-12-22.md`).
 *
 * The shape, on every screen here: this person's screen was drawn with X. Meanwhile somebody else (a second tab, another
 * organizer's phone) saves Y.
 *
 *   They change a DIFFERENT fact and save (Q1): only what they typed travels, Y is kept, and they are told in one line ("Changed to
 *   $40 on another screen.", "Saved. The course was changed to … on another screen and is kept.").
 *   They type in THAT box, over the X it still showed (Q2): refused once, in words naming Y, what they typed kept; typing again (now
 *   over the Y they can see) saves. Had Y already been showing when they began, it is a plain edit and saves (the CONTROL twins).
 *   Cleared and X typed back (Q3): typing is typing, refused the same way.
 *   A save whose answer was lost though the club stored it, sent again (rule 4): Saved, never refused (the N1 CONTROLS).
 *
 *   Prizes        Runner-up's amount (money), on /prizes: Winner typed, the keyboard moves on to Runner-up.
 *   Members       a member's handicap index: the secretary opens the member to put a note right; another organizer sets the index.
 *   Event         the tournament's course and its days, on Event details as clubs see it today (the old screen).
 *   Entry terms   the places in the field and the closing day, SEPARATE facts (places decide confirmed or waiting list).
 *   A casual round's handicap and a knockout's margin: the lost-answer resend only (their other rows are unit rows).
 *
 * Red on main: the two-writer rows (the old figure stored), and the typed-over rows (stored without a word). Every red's first
 * failing line is that fault. Green on main: every row with CONTROL in its title. The ruled words are asserted where the ruling
 * gives them; entry terms, which the ruling places under rule 2 without words of its own, are held to the whole-form shape Save
 * event has ("… was changed to 30 … Look again before saving.").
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
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const exactly = (s: string) => new RegExp(escaped(s));
/** The course every event of this file is on unless it says otherwise: one of this file's own invented names. */
const homeCourse = (mark: string) => `${mark} Brackenholm`;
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
/**
 * The NEXT save this page sends to `path` that names `id` reaches the club, which runs it; its answer goes no further. Every later
 * one is answered as usual.
 */
async function loseTheNextAnswer(page: Page, path: string, id: string) {
  let lose = true;
  await page.route((url) => url.pathname === path, async (route) => {
    const r = route.request();
    if (!lose || r.method() !== "POST" || !(r.postData() ?? "").includes(id)) return route.fallback();
    lose = false;
    await route.fetch();
    await route.abort("connectionfailed");
  });
}
/** The words a screen says of an answer that never came. */
const mayNotHave = (page: Page) =>
  page.locator("main").getByText(/may not have saved|cannot tell whether this went through|may already have gone through/).locator("visible=true");
/** Words the ruling gives, on the screen, said as information: never an alert (rule 6). */
async function saidPolitely(page: Page, words: RegExp, what: string) {
  const line = page.locator("main").getByText(words).locator("visible=true").first();
  await expect(line, what).toBeVisible({ timeout: 20_000 });
  expect(await line.evaluate((el) => el.closest('[role="alert"]') === null), `${what}: said as an alert, not as information`).toBe(true);
}
const refusedWords = (page: Page) => page.locator("main").getByText(/type it again|meanwhile|Look again before saving/);

/* ------------------------------------------------------------------ prizes (money) */

const amount = (page: Page, category: string): Locator => page.getByLabel(`Amount for ${category}`, { exact: true }).locator("visible=true");
const purse = (page: Page): Locator => page.locator(".card", { has: page.getByText("Total purse", { exact: true }) }).last();
/** The purse reads this many whole units: it is drawn from what the club holds, so it says which screen is up. */
const purseSays = (n: number) => new RegExp(`(^|\\D)${n}(\\.00)?(\\D|$)`);
const dollars = (n: number) => `\\$${n}(\\.00)?`;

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
      const { event } = await rf.makeEvent(club, "Spring Medal", { stages: [{}], players: 2, event: { course: homeCourse(mark) } });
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

prizeWalk("prizes PB1: Runner-up left with nothing typed does not put its 30 over the 40 another tab saved, and says so beside it", "pa", async (w, open) => {
  const sent = postsNaming(w.page, w.second.id);
  await otherTabMakesRunnerUp40(w, open);
  await winnerThenIntoRunnerUp(w, 100); // 60 and the club's 40
  await w.page.keyboard.press("Tab"); // Runner-up left: nothing was typed in it
  await lastWord(w);
  expect(await amountOf(w.second.id), "the 30 nobody typed was stored over the 40 another organizer saved").toBe(40);
  expect(sent.length, "this tab sent Runner-up's amount, and nobody typed one").toBe(0);
  await expect(amount(w.page, w.second.category), "the box left untouched does not show what the club holds").toHaveValue("40");
  await saidPolitely(w.page, new RegExp(`Changed to ${dollars(40)} on another screen\\.`), "nothing beside Runner-up says the 40 came from another screen");
  await expect(refusedWords(w.page), "a box nobody typed in is spoken of as refused").toHaveCount(0);
});

prizeWalk("prizes PB2 CONTROL: nobody else changed Runner-up; left with nothing typed, nothing is sent and the 30 stays", "pb", async (w) => {
  const sent = postsNaming(w.page, w.second.id);
  await winnerThenIntoRunnerUp(w, 90); // 60 and 30
  await w.page.keyboard.press("Tab");
  await lastWord(w);
  expect(await amountOf(w.second.id)).toBe(30);
  expect(sent.length, "a box nobody typed in sent an amount").toBe(0);
});

prizeWalk("prizes PB3b: 35 typed in Runner-up over the 30 it still showed, after another tab's 40 arrived, is refused once, said, and kept when typed again", "pc", async (w, open) => {
  await otherTabMakesRunnerUp40(w, open);
  await winnerThenIntoRunnerUp(w, 100); // the screen with the club's 40 is up; the box the keyboard is in still shows 30
  await expect(amount(w.page, w.second.category), "CONTROL: the box already showed the 40, so this is the other case").toHaveValue("30");
  await amount(w.page, w.second.category).fill("35");
  await w.page.keyboard.press("Tab");
  await lastWord(w);
  expect(await amountOf(w.second.id), "35, typed over the 30 the secretary saw, was stored over the 40 they never saw, without a word").toBe(40);
  await expect(amount(w.page, w.second.category), "once left, the box shows a figure the club does not hold").toHaveValue("40");
  await saidPolitely(
    w.page,
    new RegExp(`Changed to ${dollars(40)} on another screen\\. You typed ${dollars(35)}: type it again to replace it\\.`),
    "the refusal is not said beside Runner-up in the ruling's words",
  );

  // Typed again, over the 40 they can now see: a plain edit.
  await amount(w.page, w.second.category).fill("35");
  await w.page.keyboard.press("Tab");
  await expect.poll(() => amountOf(w.second.id), { timeout: 20_000, message: "typed again over the figure they could see, it was still not saved" }).toBe(35);
  await savedBeforeReload(prizesCard(w.page));
  await expect(amount(w.page, w.second.category)).toHaveValue("35");
  await expect(refusedWords(w.page), "the refusal is still said after the amount was saved").toHaveCount(0);
});

prizeWalk("prizes PB3a CONTROL: the box already showed another tab's 40 when they typed; their 35 is the amount kept, and nothing is refused", "pd", async (w, open) => {
  await otherTabMakesRunnerUp40(w, open);
  await openPrizes(w.page, w.second.category, "40");
  await amount(w.page, w.second.category).fill("35");
  await w.page.keyboard.press("Tab");
  await expect.poll(() => amountOf(w.second.id), { timeout: 20_000, message: "what the secretary typed over the figure they saw was not the amount kept" }).toBe(35);
  await savedBeforeReload(prizesCard(w.page));
  await expect(amount(w.page, w.second.category)).toHaveValue("35");
  await expect(w.page.locator("main").getByText(/on another screen/), "a plain edit is spoken of as somebody else's change").toHaveCount(0);
});

/* ------------------------------------------------------------------ the lost answer resent: Saved, never refused (rule 4, N1) */

type LostScreen = {
  /** The path its saves are posted to, and what opens it. */
  path: string;
  query: string;
  open: () => Promise<void>;
  box: Locator;
  stored: () => Promise<string>;
  /** Text every save of this row, carrying the typed figure, holds. */
  names: string;
  first: string;
  typed: string;
};

function lostAnswerWalk(title: string, n: string, make: (page: Page, club: rf.Club) => Promise<{ eventId: string; screen: LostScreen }>) {
  test(title, async ({ page, context, baseURL }, info) => {
    desktopOnly(info);
    test.setTimeout(150_000);
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = markFor(n, info);
    const club = await rf.makeClub(mark);
    try {
      const { eventId, screen } = await make(page, club);
      await rf.signIn(context, baseURL!, club, eventId);
      const sent = postsNaming(page, screen.names);
      await loseTheNextAnswer(page, screen.path, screen.names);
      await page.goto(`${screen.path}?${screen.query}bust=${Date.now()}`);
      await screen.open();
      await expect(screen.box, "the screen does not open on the stored figure").toHaveValue(screen.first, { timeout: 20_000 });
      await live(screen.box, "the box");

      await screen.box.fill(screen.typed);
      await screen.box.press("Tab");
      await expect.poll(screen.stored, { timeout: 20_000, message: "CONTROL: the club did not store it, so no answer was lost" }).toBe(screen.typed);
      await expect(mayNotHave(page).first(), "the lost answer is not said").toBeVisible({ timeout: 20_000 });
      expect(sent.length, "CONTROL: the figure was not sent once").toBe(1);

      // As its words say: into the box and out again, nothing typed.
      await screen.box.click();
      await screen.box.press("Tab");
      await expect.poll(() => sent.length, { timeout: 20_000, message: "left again as its words say, it was not sent again" }).toBe(2);
      await expect(mayNotHave(page), "the resend was answered, and the screen still says it may not have saved").toHaveCount(0, { timeout: 20_000 });
      await expect(refusedWords(page), "the person's own lost save, sent again, was refused").toHaveCount(0);
      await expect(screen.box).toHaveValue(screen.typed);
      expect(await screen.stored()).toBe(screen.typed);
    } finally {
      await rf.dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
}

lostAnswerWalk("N1 CONTROL a prize amount: stored, its answer lost, left again untouched: sent again and Saved", "la", async (page, club) => {
  const { event } = await rf.makeEvent(club, "Spring Medal", { stages: [{}], event: { course: homeCourse(club.mark) } });
  const category = `${club.mark} Winner`;
  const prize = await rf.prisma.prize.create({ data: { eventId: event.id, category, position: 1, amount: 50 } });
  return {
    eventId: event.id,
    screen: {
      path: "/prizes",
      query: "",
      open: async () => {},
      box: amount(page, category),
      stored: async () => String((await rf.prisma.prize.findUniqueOrThrow({ where: { id: prize.id } })).amount),
      names: `"${prize.id}",{"amount":60`,
      first: "50",
      typed: "60",
    },
  };
});

lostAnswerWalk("N1 CONTROL a casual round's handicap: stored, its answer lost, left again untouched: sent again and Saved", "lc", async (page, club) => {
  const { event, players } = await rf.makeEvent(club, "Quick Round", { status: "live", stages: [{}], players: 3, event: { shape: "match", course: homeCourse(club.mark) } });
  const player = players[0];
  const more = page.locator("main details").filter({ has: page.locator("summary", { hasText: /^More:/ }) });
  return {
    eventId: event.id,
    screen: {
      path: "/entry",
      query: "",
      open: () => more.locator("summary").first().click(),
      box: page.getByRole("textbox", { name: `${player.name}'s handicap` }),
      stored: async () => String((await rf.prisma.player.findUniqueOrThrow({ where: { id: player.id } })).handicap),
      names: `"${player.id}",{"handicap":14.2`,
      first: "6",
      typed: "14.2",
    },
  };
});

lostAnswerWalk("N1 CONTROL a knockout's margin: stored, its answer lost, left again untouched: sent again and Saved", "lk", async (page, club) => {
  const { event, players } = await rf.makeEvent(club, "Club Knockout", {
    status: "live",
    stages: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
    players: 4,
    event: { shape: "knockout", bracketMode: "single", qualifyMode: "overall", qualifyOverall: 4, course: homeCourse(club.mark) },
  });
  const draw = buildBracket("winners", players.map((p) => ({ id: p.id, name: p.name, handicap: p.handicap, seed: p.seed })), {});
  const tie = draw.rounds[0].matches[0];
  await rf.prisma.bracketWinner.create({ data: { eventId: event.id, key: tie.key, winnerId: tie.a.playerId!, result: "3&2" } });
  const drawn = page.locator(`main [data-tie="${tie.key}"]`);
  return {
    eventId: event.id,
    screen: {
      path: "/bracket",
      query: "view=draw&",
      open: async () => {},
      box: drawn.getByRole("textbox", { name: /^Result of / }),
      stored: async () => (await rf.prisma.bracketWinner.findFirstOrThrow({ where: { eventId: event.id, key: tie.key } })).result,
      names: `"${tie.key}","2&1"`,
      first: "3&2",
      typed: "2&1",
    },
  };
});

/* ------------------------------------------------------------------ members (a handicap index) */

type MemberWorld = { page: Page; memberId: string; name: string; open: () => Promise<Page> };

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
      const { event } = await rf.makeEvent(club, "Spring Medal", { stages: [{}], players: 2, event: { course: homeCourse(mark) } });
      const name = `${mark} Wendeline Ashcombe`;
      const member = await rf.prisma.member.create({
        data: { organizationId: club.orgId, name, email: `${mark}-member@example.invalid`, handicap: 12.4, handicapSource: "manual" },
      });
      await rf.signIn(context, baseURL!, club, event.id);
      const open = async () => {
        const tab = await context.newPage();
        tabs.push(tab);
        watchPageErrors(tab, errors, "other tab");
        return tab;
      };
      await body({ page, memberId: member.id, name, open });
    } finally {
      for (const tab of tabs) await tab.close();
      await rf.dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
}

/** Members, the member's Edit pressed: the form, opened on what the club holds. */
async function editMember(page: Page, name: string): Promise<Locator> {
  await page.goto(`/roster?bust=${Date.now()}`);
  const edit = page.getByRole("row").filter({ hasText: name }).getByRole("button", { name: "Edit", exact: true });
  await live(edit, "the member's Edit");
  await edit.click();
  const form = page.locator(".card").filter({ has: page.getByText("Edit member", { exact: true }) });
  await expect(form.getByLabel("Name", { exact: true }), "the member's form did not open on the member").toHaveValue(name, { timeout: 20_000 });
  return form;
}
const indexBox = (form: Locator) => form.getByLabel("Handicap index", { exact: true });
const notesBox = (form: Locator) => form.getByLabel(/^Notes/);
const memberHeld = (id: string) => rf.prisma.member.findUniqueOrThrow({ where: { id }, select: { handicap: true, handicapSource: true, notes: true } });
const NOTE = "Prefers an early tee time";

/** Save changes, and the club's answer to it, whatever it was. */
async function saveMember(page: Page, form: Locator, memberId: string) {
  const answered = answerTo(page, memberId);
  await form.getByRole("button", { name: "Save changes", exact: true }).click();
  await answered;
}

/** Another organizer, in their own tab, sets the index to 10.1 and saves. */
async function otherTabSetsTheIndex(w: MemberWorld) {
  const tab = await w.open();
  const theirs = await editMember(tab, w.name);
  await expect(indexBox(theirs)).toHaveValue("12.4");
  await indexBox(theirs).fill("10.1");
  await saveMember(tab, theirs, w.memberId);
  await expect.poll(async () => (await memberHeld(w.memberId)).handicap, { timeout: 20_000, message: "the other tab's 10.1 was never stored, so this proves nothing" }).toBe(10.1);
  await w.page.bringToFront();
}
/** The sentence `setPlayerIndex` already says, word for word, which the ruling makes the member's too. */
const meanwhile = (w: MemberWorld) => new RegExp(`${escaped(w.name)}'s index was changed to 10\\.1 meanwhile\\. Look again before saving\\.`);

memberWalk("members M1: a note put right does not put the index the form opened with over the one another organizer set, and says so", "ma", async (w) => {
  const form = await editMember(w.page, w.name);
  await expect(indexBox(form)).toHaveValue("12.4");
  await otherTabSetsTheIndex(w);
  await notesBox(form).fill(NOTE);
  await saveMember(w.page, form, w.memberId);
  const held = await memberHeld(w.memberId);
  expect(held.handicap, "the 12.4 nobody typed was stored over the 10.1 another organizer set").toBe(10.1);
  expect(held.notes, "the note the secretary typed was not saved").toBe(NOTE);
  await saidPolitely(
    w.page,
    new RegExp(`Saved\\. ${escaped(w.name)}'s index was changed to 10\\.1 on another screen and is kept\\.`),
    "the save does not say the index was changed on another screen and kept",
  );
});

memberWalk("members MC1 CONTROL: nobody else changed the index; the note is kept and the index stays 12.4", "mb", async (w) => {
  const form = await editMember(w.page, w.name);
  await notesBox(form).fill(NOTE);
  await saveMember(w.page, form, w.memberId);
  expect(await memberHeld(w.memberId)).toEqual({ handicap: 12.4, handicapSource: "manual", notes: NOTE });
});

memberWalk("members MC2: 9.8 typed over the 12.4 the form showed, after another organizer's 10.1, is refused once; Save changes again keeps it", "mc", async (w) => {
  const form = await editMember(w.page, w.name);
  await otherTabSetsTheIndex(w);
  await indexBox(form).fill("9.8");
  await notesBox(form).fill(NOTE);
  await saveMember(w.page, form, w.memberId);
  const refused = await memberHeld(w.memberId);
  expect(refused.handicap, "9.8, typed over the 12.4 the secretary saw, was stored over the 10.1 they never saw, without a word").toBe(10.1);
  expect(refused.notes, "a refused press saved part of itself: the whole press is refused once").toBe("");
  await saidPolitely(w.page, meanwhile(w), "the refusal is not said in setPlayerIndex's words");
  await expect(indexBox(form), "what the secretary typed is gone from the form").toHaveValue("9.8");
  await expect(notesBox(form), "the note the secretary typed is gone from the form").toHaveValue(NOTE);

  await saveMember(w.page, form, w.memberId);
  const kept = await memberHeld(w.memberId);
  expect({ handicap: kept.handicap, notes: kept.notes }, "Save changes again, over the figure now named, did not save").toEqual({ handicap: 9.8, notes: NOTE });
});

memberWalk("members MC3 CONTROL: the form opened on another organizer's 10.1; their 9.8 is kept and nothing is refused", "md", async (w) => {
  await otherTabSetsTheIndex(w);
  const form = await editMember(w.page, w.name);
  await expect(indexBox(form), "CONTROL: the form did not open on the other organizer's 10.1, so this is the other case").toHaveValue("10.1");
  await indexBox(form).fill("9.8");
  await saveMember(w.page, form, w.memberId);
  expect((await memberHeld(w.memberId)).handicap, "the index the secretary typed over the one they saw was not kept").toBe(9.8);
  await expect(refusedWords(w.page), "a plain edit was refused").toHaveCount(0);
});

memberWalk("members N2: the index cleared and 12.4 typed back over another organizer's 10.1 is typing, so it is refused once", "me", async (w) => {
  const form = await editMember(w.page, w.name);
  await otherTabSetsTheIndex(w);
  await indexBox(form).fill("");
  await indexBox(form).fill("12.4");
  await saveMember(w.page, form, w.memberId);
  expect((await memberHeld(w.memberId)).handicap, "the 12.4 typed back over a 10.1 the secretary never saw was stored without a word").toBe(10.1);
  await saidPolitely(w.page, meanwhile(w), "the refusal is not said in setPlayerIndex's words");
});

memberWalk("members N1 CONTROL: 9.8 saved and its answer lost; Save changes again is Saved, never refused", "mf", async (w) => {
  const form = await editMember(w.page, w.name);
  await loseTheNextAnswer(w.page, "/roster", w.memberId);
  await indexBox(form).fill("9.8");
  await form.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect.poll(async () => (await memberHeld(w.memberId)).handicap, { timeout: 20_000, message: "CONTROL: the club did not store it, so no answer was lost" }).toBe(9.8);
  await expect(form.getByRole("button", { name: "Save changes", exact: true }), "a lost answer closed the form as if it had saved").toBeEnabled({ timeout: 20_000 });

  await saveMember(w.page, form, w.memberId);
  await expect(refusedWords(w.page), "the secretary's own lost save, sent again, was refused").toHaveCount(0);
  await expect(form, "the resend was answered and the form is still open, as if refused").toBeHidden({ timeout: 20_000 });
  expect((await memberHeld(w.memberId)).handicap).toBe(9.8);
});

/* ------------------------------------------------------------------ event details (the course, the days) */

const firstDay = (page: Page) => page.getByLabel("Tournament dates, first day", { exact: true });
const lastDay = (page: Page) => page.getByLabel("Tournament dates, last day", { exact: true });
/** The event's name on Event details: the first text box of the card the dates are in. */
const nameBox = (page: Page) => page.locator("main .card").filter({ has: firstDay(page) }).locator("input.input").first();
const courseBox = (page: Page) => page.getByRole("combobox", { name: "Golf course" });

type Course = { id: string; name: string };
type EventWorld = { page: Page; mark: string; eventId: string; stageId: string; today: string; home: Course; theirs: Course; mine: Course; open: () => Promise<Page> };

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
            name,
            pars: JSON.stringify(rf.CARD_PARS),
            strokeIndex: JSON.stringify([7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14]),
            yards: JSON.stringify(new Array(18).fill(380)),
          },
          select: { id: true, name: true },
        });
      const home = await course(homeCourse(mark));
      const theirs = await course(`${mark} Thornwick`);
      const mine = await course(`${mark} Cowl Edge`);
      const day = rf.addDays(today, 20);
      const { event, stages } = await rf.makeEvent(club, "Spring Medal", {
        status: "draft",
        stages: [{ playedOn: day }],
        players: 2,
        event: { course: home.name, courseId: home.id, customPars: "", customStrokeIndex: "", startOn: day, endOn: day, dates: day },
      });
      await rf.prisma.eventCourse.create({ data: { eventId: event.id, courseId: home.id } });
      await rf.signIn(context, baseURL!, club, event.id);
      const open = async () => {
        const tab = await context.newPage();
        tabs.push(tab);
        watchPageErrors(tab, errors, "other tab");
        return tab;
      };
      await body({ page, mark, eventId: event.id, stageId: stages[0].id, today, home, theirs, mine, open });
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
  const where = courseBox(page);
  await rf.centre(where);
  await live(where, "the Golf course box");
  await where.click();
  await page.getByRole("option", { name: exactly(course.name) }).first().click();
}

/** Save event, and the club's answer to it, whatever it was. `says` is text the press carries (the name, or the course's id). */
async function saveEvent(page: Page, says: string) {
  const answered = answerTo(page, says);
  await page.getByRole("button", { name: "Save event", exact: true }).click();
  await answered;
}

const renamed = (w: EventWorld) => `${w.mark} Spring Medal (sponsored)`;

/** Another organizer, in their own tab, moves the tournament to Thornwick and saves. */
async function otherTabMovesItToThornwick(w: EventWorld) {
  const tab = await w.open();
  await openDetails(tab);
  await chooseCourse(tab, w.theirs);
  await saveEvent(tab, w.theirs.id);
  await expect.poll(async () => (await eventHeld(w.eventId)).courseId, { timeout: 20_000, message: "the other tab's Thornwick was never stored, so this proves nothing" }).toBe(w.theirs.id);
  await w.page.bringToFront();
}

eventWalk("event details E1: a rename does not put the course the screen was drawn with over the one another organizer chose, and says so", "ea", async (w) => {
  await openDetails(w.page);
  await otherTabMovesItToThornwick(w);
  await nameBox(w.page).fill(renamed(w));
  await saveEvent(w.page, renamed(w));
  const held = await eventHeld(w.eventId);
  expect({ course: held.course, courseId: held.courseId }, "Brackenholm, which nobody chose again, was stored over Thornwick").toEqual({ course: w.theirs.name, courseId: w.theirs.id });
  expect(held.name, "the rename the secretary typed was not saved").toBe(renamed(w));
  await saidPolitely(
    w.page,
    new RegExp(`Saved\\. The course was changed to ${escaped(w.theirs.name)} on another screen and is kept\\.`),
    "the save does not say the course was changed on another screen and kept",
  );
});

eventWalk("event details E2: a rename does not put the days the screen was drawn with over the ones another organizer saved, and says so", "eb", async (w) => {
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
  // The days in the club's own date words: whatever their shape, they name both days of the month.
  const said = /The days were changed to (.+?) on another screen and are kept\./;
  await saidPolitely(w.page, said, "the save does not say the days were changed on another screen and kept");
  const sentence = await w.page.locator("main").getByText(said).locator("visible=true").first().innerText();
  for (const day of [start, end]) {
    expect(sentence, `the sentence does not name the day ${day}`).toMatch(new RegExp(`(^|\\D)${Number(day.slice(8, 10))}(\\D|$)`));
  }
});

eventWalk("event details EC1 CONTROL: nobody else changed anything; the rename is kept and the course and days stay", "ec", async (w) => {
  await openDetails(w.page);
  const before = await eventHeld(w.eventId);
  const dayBefore = await roundDay(w.stageId);
  await nameBox(w.page).fill(renamed(w));
  await saveEvent(w.page, renamed(w));
  expect(await eventHeld(w.eventId)).toEqual({ ...before, name: renamed(w) });
  expect(await roundDay(w.stageId)).toBe(dayBefore);
});

eventWalk("event details EC2: Cowl Edge chosen over the Brackenholm the screen showed, after another organizer's Thornwick, is refused once; Save event again keeps it", "ed", async (w) => {
  await openDetails(w.page);
  await otherTabMovesItToThornwick(w);
  await chooseCourse(w.page, w.mine);
  await nameBox(w.page).fill(renamed(w));
  await saveEvent(w.page, w.mine.id);
  const refused = await eventHeld(w.eventId);
  expect(refused.courseId, "Cowl Edge, chosen over the Brackenholm the secretary saw, was stored over the Thornwick they never saw, without a word").toBe(w.theirs.id);
  expect(refused.name, "a refused press saved part of itself: the whole press is refused once").toBe(`${w.mark} Spring Medal`);
  await saidPolitely(
    w.page,
    new RegExp(`The course was changed to ${escaped(w.theirs.name)} on another screen\\. Look again before saving\\.`),
    "the refusal is not said in the ruling's words",
  );
  await expect(courseBox(w.page), "the course the secretary chose is gone from the form").toHaveValue(exactly(w.mine.name));
  await expect(nameBox(w.page), "the name the secretary typed is gone from the form").toHaveValue(renamed(w));

  await saveEvent(w.page, w.mine.id);
  const kept = await eventHeld(w.eventId);
  expect({ name: kept.name, courseId: kept.courseId }, "Save event again, over the course now named, did not save").toEqual({ name: renamed(w), courseId: w.mine.id });
});

eventWalk("event details EC3 CONTROL: the screen opened on another organizer's Thornwick; Cowl Edge chosen is kept with the new name, nothing refused", "ee", async (w) => {
  await otherTabMovesItToThornwick(w);
  await openDetails(w.page);
  await expect(courseBox(w.page), "CONTROL: the screen did not open on the other organizer's Thornwick, so this is the other case").toHaveValue(exactly(w.theirs.name));
  await chooseCourse(w.page, w.mine);
  await nameBox(w.page).fill(renamed(w));
  await saveEvent(w.page, renamed(w));
  const held = await eventHeld(w.eventId);
  expect({ name: held.name, courseId: held.courseId }, "the course the secretary chose was not kept").toEqual({ name: renamed(w), courseId: w.mine.id });
  await expect(refusedWords(w.page), "a plain edit was refused").toHaveCount(0);
});

/* ------------------------------------------------------------------ entry terms (places and the closing day, separate facts) */

type TermsWorld = { page: Page; eventId: string; closes: string; later: string; open: () => Promise<Page> };

function termsWalk(title: string, n: string, body: (w: TermsWorld) => Promise<void>) {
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
      const closes = rf.addDays(today, 30);
      const { event } = await rf.makeEvent(club, "Autumn Open", {
        status: "draft",
        stages: [{}],
        event: { capacity: 40, regDeadline: closes, course: homeCourse(mark) },
      });
      await rf.signIn(context, baseURL!, club, event.id);
      const open = async () => {
        const tab = await context.newPage();
        tabs.push(tab);
        watchPageErrors(tab, errors, "other tab");
        return tab;
      };
      await body({ page, eventId: event.id, closes, later: rf.addDays(today, 35), open });
    } finally {
      for (const tab of tabs) await tab.close();
      await rf.dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
}

const terms = (page: Page) => page.getByRole("region", { name: "Entry terms" });
const places = (page: Page) => terms(page).getByLabel("Places in the field (players)");
const closing = (page: Page) => terms(page).getByLabel("Entries close");
const termsHeld = async (id: string) => {
  const e = await rf.prisma.event.findUniqueOrThrow({ where: { id }, select: { capacity: true, regDeadline: true } });
  return { places: e.capacity, closes: e.regDeadline };
};

async function openTerms(page: Page, holds: string) {
  await page.goto(`/registration?bust=${Date.now()}`);
  await expect(places(page), "Entry terms is not drawn with what the club holds").toHaveValue(holds, { timeout: 20_000 });
  await live(places(page), "the places box");
}
/** Save entry terms, and the club's answer to it, whatever it was. */
async function saveTerms(page: Page) {
  const answered = page.waitForResponse((r) => r.request().method() === "POST" && /"capacity"|regDeadline|regOpens/.test(r.request().postData() ?? ""), { timeout: 30_000 });
  await terms(page).getByRole("button", { name: "Save entry terms", exact: true }).click();
  await answered;
}
/** Another organizer, in their own tab, makes the field 30 places and saves. */
async function otherTabMakesIt30(w: TermsWorld) {
  const tab = await w.open();
  await openTerms(tab, "40");
  await places(tab).fill("30");
  await saveTerms(tab);
  await expect.poll(async () => (await termsHeld(w.eventId)).places, { timeout: 20_000, message: "the other tab's 30 places were never stored, so this proves nothing" }).toBe(30);
  await w.page.bringToFront();
}

termsWalk("entry terms ET1: a new closing day does not put the 40 places the screen was drawn with over the 30 another organizer saved", "ta", async (w) => {
  await openTerms(w.page, "40");
  await otherTabMakesIt30(w);
  await closing(w.page).fill(w.later);
  await saveTerms(w.page);
  expect(await termsHeld(w.eventId), "the 40 places nobody typed again were stored over the 30 another organizer saved").toEqual({ places: 30, closes: w.later });
  await expect(places(w.page), "the places box does not show what the club holds").toHaveValue("30", { timeout: 20_000 });
});

termsWalk("entry terms ET2: 36 places typed over the 40 the screen showed, after another organizer's 30, are refused once; Save entry terms again keeps them", "tb", async (w) => {
  await openTerms(w.page, "40");
  await otherTabMakesIt30(w);
  await places(w.page).fill("36");
  await saveTerms(w.page);
  expect((await termsHeld(w.eventId)).places, "36, typed over the 40 the secretary saw, were stored over the 30 they never saw, without a word").toBe(30);
  await saidPolitely(w.page, /changed to 30\b[^.]*\. Look again before saving\./, "the refusal does not name the 30 places now held");
  await expect(places(w.page), "what the secretary typed is gone from the form").toHaveValue("36");

  await saveTerms(w.page);
  await expect.poll(async () => (await termsHeld(w.eventId)).places, { timeout: 20_000, message: "Save entry terms again, over the figure now named, did not save" }).toBe(36);
});

termsWalk("entry terms ETC1 CONTROL: nobody else changed anything; a new closing day is kept and the 40 places stay", "tc", async (w) => {
  await openTerms(w.page, "40");
  await closing(w.page).fill(w.later);
  await saveTerms(w.page);
  expect(await termsHeld(w.eventId)).toEqual({ places: 40, closes: w.later });
});

termsWalk("entry terms ETC2 CONTROL: the screen opened on another organizer's 30; their 36 places are kept and nothing is refused", "td", async (w) => {
  await otherTabMakesIt30(w);
  await openTerms(w.page, "30");
  await places(w.page).fill("36");
  await saveTerms(w.page);
  expect(await termsHeld(w.eventId), "the places typed over the figure the secretary saw were not kept").toEqual({ places: 36, closes: w.closes });
  await expect(refusedWords(w.page), "a plain edit was refused").toHaveCount(0);
});
