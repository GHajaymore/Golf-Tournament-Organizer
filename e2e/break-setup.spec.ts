import { test, expect, type Locator, type Page, type BrowserContext, type TestInfo } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, signInWith, addDays, type Club } from "./rounds-fixture";
import { statusCard } from "./end-early";
import { pressRadio } from "./press-radio";
import { live } from "./live";
import { pageSidewaysPx } from "./overflow";
import { watchPageErrors } from "./page-errors";
import { clubToday } from "../src/lib/domain/club-clock";
import { LAUNCH_WORDS } from "../src/lib/domain/launch-words";

/**
 * BREAKING THE SET-UP (the Negative Tester, 11 Dec 2026): a secretary in a hurry sets up an event and gets about the console, doing the
 * wrong thing on purpose: two tabs, Back, no signal, a wrong day put right, the same press twice, an event gone from under the screen.
 * Each test names what SHOULD happen; a red one is a fault in the app and is left red.
 *
 * Every test makes its own club `zz-breaksetup-*` with two events ready to launch ("Autumn Medal", on screen; "Winter Cup", the one that
 * must never be touched), invented names, `@example.invalid`, dropped in a `finally`. `saw` prints what the screen said, so a run is
 * read as well as counted.
 *
 * 18 Dec 2026, run again on main: "Launch" is "Publish to players" now, a bookmark to a deleted event lands on the list, and a day long gone
 * is asked about beside its box. Nothing else about what SHOULD happen was changed.
 */

const MARK = "zz-breaksetup";
const ERROR_WORDS = "This screen didn’t load";

type World = {
  page: Page;
  context: BrowserContext;
  baseURL: string;
  info: TestInfo;
  club: Club;
  today: string;
  /** The event on the screen, ready to launch. */
  a: { id: string; name: string };
  /** The club's other event, also ready to launch: no press made on A's screen may change it. */
  b: { id: string; name: string };
  saw: (what: string) => void;
  shot: (page: Page, name: string) => Promise<void>;
};

async function readyEvent(club: Club, name: string, day: string, players = 2) {
  const { event } = await makeEvent(club, name, { status: "draft", stages: [{ playedOn: day }], players, event: { startOn: day, endOn: day, dates: day } });
  return { id: event.id, name: event.name };
}

function attempt(n: number, title: string, body: (w: World) => Promise<void>) {
  test(`${n}. ${title}`, async ({ page, context, baseURL }, info) => {
    test.skip(info.project.name === "small-phone", "phone and desktop; the 320 case sets its own width");
    test.setTimeout(120_000);
    const mark = `${MARK}-${info.project.name}-${n}x`;
    const errors: string[] = [];
    watchPageErrors(page, errors);
    const saw = (what: string) => console.log(`SAW ${n} [${info.project.name}] ${what}`);
    try {
      const club = await makeClub(mark);
      await prisma.user.update({ where: { id: club.userId }, data: { emailVerifiedAt: new Date() } });
      const zone = (await prisma.organization.findUniqueOrThrow({ where: { id: club.orgId }, select: { timeZone: true } })).timeZone;
      const today = clubToday(zone);
      const b = await readyEvent(club, "Winter Cup", addDays(today, 30));
      const a = await readyEvent(club, "Autumn Medal", addDays(today, 9));
      await signIn(context, baseURL!, club, a.id);
      await body({
        page, context, baseURL: baseURL!, info, club, today, a, b, saw,
        shot: async (p, name) => {
          const path = info.outputPath(`${String(n).padStart(2, "0")}-${name}.png`);
          await p.screenshot({ path, animations: "disabled" }).catch(() => undefined);
        },
      });
    } finally {
      if (errors.length) saw(`page errors: ${errors.join(" | ")}`);
      await dropClub(mark);
    }
  });
}

const visible = (l: Locator) => l.locator("visible=true").first();
const row = (id: string) => prisma.event.findUnique({ where: { id }, select: { name: true, status: true, startOn: true, endOn: true, dates: true, course: true } });
const playersOf = (eventId: string) => prisma.player.count({ where: { eventId } });
const named = (club: Club, name: string) => prisma.event.count({ where: { organizationId: club.orgId, name } });

/** What a person reads: the address, the heading, the event bar, and every alert. */
async function reads(page: Page): Promise<string> {
  return page.evaluate(() => {
    const t = (s: string) => [...document.querySelectorAll(s)].filter((e) => (e as HTMLElement).getClientRects().length > 0).map((e) => (e as HTMLElement).innerText.replace(/\s+/g, " ").trim()).filter(Boolean);
    return `${location.pathname}${location.search} | h1: ${t("h1").join(" / ")} | bar: ${t(".ecb-name").join(" / ")} | alerts: ${t('[role="alert"], .form-error').join(" / ") || "none"}`;
  });
}

async function notTheErrorScreen(page: Page, what: string) {
  await expect(page.getByRole("heading", { name: ERROR_WORDS }), `${what}: the whole screen was replaced by "${ERROR_WORDS}"`).toHaveCount(0);
}

const createButton = (page: Page) => page.getByRole("button", { name: "Create tournament", exact: true });
const newName = (page: Page) => page.getByLabel("Create a new tournament", { exact: true });

async function openEvents(page: Page) {
  await page.goto("/tournaments");
  await live(createButton(page));
}
async function fillCreate(page: Page, name: string) {
  await newName(page).fill(name);
  await page.getByLabel("Start from", { exact: true }).selectOption({ label: "Stroke Play" });
  await page.getByLabel("How is it played?", { exact: true }).selectOption({ label: "A single round" });
}

const firstDay = (page: Page) => page.getByLabel("Tournament dates, first day", { exact: true });
const lastDay = (page: Page) => page.getByLabel("Tournament dates, last day", { exact: true });
const saveEvent = (page: Page) => page.getByRole("button", { name: "Save event" });
/** The event's name on Event details: the first text box of the card the dates are in. */
const nameBox = (page: Page) => page.locator("main .card").filter({ has: firstDay(page) }).locator("input.input").first();
async function openDetails(page: Page) {
  await page.goto("/event");
  await live(firstDay(page));
}
const savedOrRefused = (page: Page) => expect(page.getByRole("button", { name: "Saved", exact: true }).or(page.locator(".form-error")).first()).toBeVisible({ timeout: 20_000 });

/** Home, with the launch box open on the event it shows. */
async function openLaunchBox(page: Page, name: string): Promise<Locator> {
  await page.goto("/dashboard");
  const press = statusCard(page).getByRole("button", { name: LAUNCH_WORDS.act });
  await live(press);
  await press.click();
  const box = page.getByRole("dialog");
  await expect(box.locator("#launch-dialog-title")).toHaveText(`Publish “${name}” to players?`);
  return box;
}
const launchIn = (box: Locator) => box.getByRole("button", { name: LAUNCH_WORDS.act });

const manageButton = (page: Page, name: string) => visible(page.getByRole("button", { name: `Manage ${name}`, exact: true }));
const binOf = (page: Page, name: string) => visible(page.getByRole("button", { name: `Delete ${name}`, exact: true }));
const tickOf = (page: Page, name: string) => page.getByRole("button", { name: `Delete ${name} for good`, exact: true });

/** A second tab of the same browser, taken to the other event the way a person goes there: Events, Manage. */
async function otherTabOpens(w: World, target: { id: string; name: string }): Promise<Page> {
  const tab = await w.context.newPage();
  await tab.goto("/tournaments");
  const manage = manageButton(tab, target.name);
  await live(manage);
  await manage.click();
  await tab.waitForURL((u) => u.pathname === "/dashboard", { timeout: 30_000 });
  await expect(tab.locator("main h1").first()).toContainText(target.name, { timeout: 30_000 });
  return tab;
}
/** The event is gone: deleted on another device, so this browser has been told nothing. */
const gone = (id: string) => prisma.event.delete({ where: { id } });

async function typeGuest(page: Page, who: string): Promise<Locator> {
  const name = page.getByLabel("Player name", { exact: true });
  await name.fill(who);
  await pressRadio(page.getByRole("radio", { name: "Guest (not a club member)" }));
  return name;
}
async function openEntries(page: Page) {
  await page.goto("/registration");
  await live(page.getByLabel("Player name", { exact: true }));
}
const bar = async (page: Page) => (await page.locator(".event-context-bar").innerText()).replace(/\s+/g, " ");
const dayNumber = (iso: string) => new RegExp(`\\b${Number(iso.slice(8))}\\b`);

test.afterAll(async () => {
  await prisma.$disconnect();
});

/* ---------------------------------------------------------------- the day */

attempt(33, "the first day picked wrong, then put right to a later one: the event is one day, the right one", async (w) => {
  const { page, a } = w;
  await prisma.event.update({ where: { id: a.id }, data: { startOn: "", endOn: "", dates: "" } });
  const [wrong, right] = [addDays(w.today, 3), addDays(w.today, 8)];
  await openDetails(page);
  await firstDay(page).fill(wrong);
  await firstDay(page).fill(right);
  w.saw(`first=${await firstDay(page).inputValue()} last=${await lastDay(page).inputValue()}`);
  await firstDay(page).scrollIntoViewIfNeeded();
  await w.shot(page, "before-save");
  await saveEvent(page).click();
  await expect.poll(async () => (await row(a.id))?.startOn, { timeout: 20_000 }).toBe(right);
  const kept = await row(a.id);
  w.saw(`stored ${JSON.stringify(kept)}`);
  const box = await openLaunchBox(page, a.name);
  w.saw(`Home's bar: ${await bar(page)}`);
  w.saw(`launch box says: ${(await box.locator(".dialog-body").innerText()).replace(/\s+/g, " ").slice(-260)}`);
  await w.shot(page, "launch-box");
  expect(kept!.dates, "the dates every screen shows still hold the day that was put right").not.toMatch(dayNumber(wrong));
});

attempt(34, "the first day typed on the keyboard: that day and that year, everywhere", async (w) => {
  const { page, a } = w;
  test.skip(w.info.project.name !== "desktop", "a phone picks a day; a desktop types it");
  await prisma.event.update({ where: { id: a.id }, data: { startOn: "", endOn: "", dates: "" } });
  const day = addDays(w.today, 8);
  await openDetails(page);
  // The month is the first part of the box, whatever was clicked.
  await firstDay(page).focus();
  await page.keyboard.type(`${day.slice(5, 7)}${day.slice(8)}${day.slice(0, 4)}`, { delay: 80 });
  const last = await lastDay(page).inputValue();
  w.saw(`typed ${day}: first=${await firstDay(page).inputValue()} last=${last}`);
  await w.shot(page, "typed");
  await saveEvent(page).click();
  await expect.poll(async () => (await row(a.id))?.startOn, { timeout: 20_000 }).toBe(day);
  w.saw(`stored ${JSON.stringify(await row(a.id))}`);
  await page.goto("/dashboard");
  w.saw(`Home's bar: ${await bar(page)}`);
  await w.shot(page, "home");
  expect(last, "the last day was filled in with a year nobody typed").toBe(day);
});

attempt(40, "the last day typed before the first: refused, or the screen shows what was kept", async (w) => {
  const { page, a } = w;
  await openDetails(page);
  await lastDay(page).fill(addDays(w.today, 2));
  await saveEvent(page).click();
  await savedOrRefused(page);
  const kept = await row(a.id);
  const shown = await lastDay(page).inputValue();
  w.saw(`stored ${JSON.stringify(kept)}; screen last=${shown}; ${await reads(page)}`);
  await w.shot(page, "after-save");
  expect(shown, "the screen says Saved over a last day that was not kept").toBe(kept!.endOn);
});

attempt(41, "the day cleared after it was saved: it is gone everywhere, or the save says no", async (w) => {
  const { page, a } = w;
  await openDetails(page);
  await firstDay(page).fill("");
  await saveEvent(page).click();
  await savedOrRefused(page);
  const kept = await row(a.id);
  w.saw(`stored ${JSON.stringify(kept)}; ${await reads(page)}`);
  await page.goto("/dashboard");
  w.saw(`Home: ${await reads(page)}; bar: ${await bar(page)}`);
  await w.shot(page, "home");
  expect(kept!.startOn === "" ? kept!.dates : "", "no first day is kept, and the old day is still shown everywhere").toBe("");
});

attempt(39, "a day last year: refused, or a plain warning before the launch", async (w) => {
  const { page, a } = w;
  await openDetails(page);
  const past = addDays(w.today, -300);
  await lastDay(page).fill(past);
  await firstDay(page).fill(past);
  // The question beside the box (S9) is the plain warning: asked before the Save, so read before it.
  const beside = (await page.locator("[data-year-check]").allInnerTexts()).join(" ");
  w.saw(`beside the box: "${beside}"`);
  await saveEvent(page).click();
  await savedOrRefused(page);
  w.saw(`after Save event: ${JSON.stringify(await row(a.id))}; ${await reads(page)}`);
  await page.goto("/dashboard");
  const home = (await page.locator("main").innerText()).replace(/\s+/g, " ");
  w.saw(`Home: ${home.slice(0, 700)}`);
  await w.shot(page, "home");
  expect(`${beside} ${home}`, "nothing beside the box or on Home says the day has gone by").toMatch(/the year you meant|passed|gone by|already/i);
});

attempt(49, "the day moved after the launch with Save dates: Home follows", async (w) => {
  const { page, a } = w;
  await prisma.event.update({ where: { id: a.id }, data: { status: "live", launchedAt: new Date() } });
  const [old, day] = [addDays(w.today, 9), addDays(w.today, 16)];
  await openDetails(page);
  await firstDay(page).fill(day);
  w.saw(`last day after moving the first: ${await lastDay(page).inputValue()}`);
  await page.getByRole("button", { name: "Save dates" }).click();
  await expect.poll(async () => (await row(a.id))?.startOn, { timeout: 20_000 }).toBe(day);
  const kept = await row(a.id);
  const round = await prisma.stage.findFirst({ where: { eventId: a.id }, select: { playedOn: true } });
  w.saw(`stored ${JSON.stringify(kept)}; round 1 is on ${round?.playedOn}`);
  await page.goto("/dashboard");
  w.saw(`Home: ${await bar(page)} || ${(await page.locator("main").innerText()).replace(/\s+/g, " ").slice(0, 500)}`);
  await w.shot(page, "home");
  expect(kept!.dates, "the dates still name the old day").not.toMatch(dayNumber(old));
});

/* ------------------------------------------- two tabs, one browser: the wrong event */

attempt(22, "two tabs: the other tab opens another event, this one's launch box launches the event it names or nothing", async (w) => {
  const { page, a, b } = w;
  const box = await openLaunchBox(page, a.name);
  await otherTabOpens(w, b);
  await page.bringToFront();
  await w.shot(page, "box-before");
  await launchIn(box).click();
  await page.waitForTimeout(4000);
  w.saw(`A is ${(await row(a.id))?.status}, B is ${(await row(b.id))?.status}; ${await reads(page)}`);
  await w.shot(page, "after");
  expect((await row(b.id))!.status, "the box named one event and another was launched").toBe("draft");
});

attempt(23, "two tabs: Save event on one event's details never renames another", async (w) => {
  const { page, a, b } = w;
  await openDetails(page);
  const before = await row(b.id);
  await otherTabOpens(w, b);
  await page.bringToFront();
  await expect(nameBox(page)).toHaveValue(a.name);
  await nameBox(page).fill(`${w.club.mark} Autumn Medal (corrected)`);
  await saveEvent(page).click();
  await page.waitForTimeout(4000);
  w.saw(`A: ${JSON.stringify(await row(a.id))}; B: ${JSON.stringify(await row(b.id))}; ${await reads(page)}`);
  await w.shot(page, "after");
  expect(await row(b.id), "the other event was overwritten with this one's details").toEqual(before);
});

attempt(24, "two tabs: Save dates on one event never moves another", async (w) => {
  const { page, b } = w;
  await openDetails(page);
  const before = await row(b.id);
  await otherTabOpens(w, b);
  await page.bringToFront();
  await firstDay(page).fill(addDays(w.today, 8));
  await page.getByRole("button", { name: "Save dates" }).click();
  await page.waitForTimeout(3000);
  w.saw(`B: ${JSON.stringify(await row(b.id))}; ${await reads(page)}`);
  expect(await row(b.id), "the other event's day was moved").toEqual(before);
});

attempt(25, "two tabs: Add to field never puts the player into another event", async (w) => {
  const { page, a, b } = w;
  await openEntries(page);
  await otherTabOpens(w, b);
  await page.bringToFront();
  await typeGuest(page, "Zz Test One");
  await page.getByRole("button", { name: "Add to field" }).click();
  await page.waitForTimeout(3000);
  w.saw(`A has ${await playersOf(a.id)}, B has ${await playersOf(b.id)}; ${await reads(page)}`);
  await w.shot(page, "after");
  expect(await playersOf(b.id), "the player went into the other event").toBe(2);
});

attempt(26, "the event deleted elsewhere while its launch box is open: refused, and no other event is launched", async (w) => {
  const { page, a, b } = w;
  const box = await openLaunchBox(page, a.name);
  await gone(a.id);
  await launchIn(box).click();
  await page.waitForTimeout(4000);
  w.saw(`B is ${(await row(b.id))?.status}; ${await reads(page)}`);
  await w.shot(page, "after");
  expect((await row(b.id))!.status, "the event that was left was launched instead").toBe("draft");
});

attempt(27, "the event deleted elsewhere while its details are being typed: refused, and the event left keeps its own", async (w) => {
  const { page, a, b } = w;
  await openDetails(page);
  const before = await row(b.id);
  await nameBox(page).fill(`${w.club.mark} Autumn Medal (corrected)`);
  await gone(a.id);
  await saveEvent(page).click();
  await page.waitForTimeout(4000);
  w.saw(`B: ${JSON.stringify(await row(b.id))}; ${await reads(page)}`);
  await w.shot(page, "after");
  expect(await row(b.id), "the event that was left was overwritten").toEqual(before);
});

attempt(7, "Back after Manage: the heading names the event the buttons act on", async (w) => {
  const { page, a, b } = w;
  await page.goto("/dashboard");
  await expect(page.locator("main h1").first()).toContainText(a.name);
  const link = visible(page.getByRole("link", { name: /Switch event/ }));
  await live(link);
  await link.click();
  const manage = manageButton(page, b.name);
  await live(manage);
  await manage.click();
  await expect(page.locator("main h1").first()).toContainText(b.name, { timeout: 30_000 });
  await page.goBack();
  await page.waitForTimeout(1200);
  w.saw(`Back once: ${await reads(page)}`);
  await page.goBack();
  await page.waitForTimeout(2500);
  w.saw(`Back twice: ${await reads(page)}`);
  await w.shot(page, "back-twice");
  await expect(page.locator("main h1").first(), "Home shows the event left behind while its buttons act on the other").toContainText(b.name);
});

/* ---------------------------------------------------------------- deleted under them */

attempt(15, "the same event deleted from two tabs: the second press is answered in words", async (w) => {
  const { page, a } = w;
  await openEvents(page);
  await binOf(page, a.name).click();
  await gone(a.id);
  await tickOf(page, a.name).click();
  await page.waitForTimeout(3500);
  w.saw(await reads(page));
  await w.shot(page, "after");
  await notTheErrorScreen(page, "deleting what is already gone");
});

attempt(18, "Manage on an event deleted elsewhere: answered in words, and not another event's Home", async (w) => {
  const { page, b } = w;
  await openEvents(page);
  await gone(b.id);
  await manageButton(page, b.name).click();
  await page.waitForTimeout(3500);
  w.saw(await reads(page));
  await w.shot(page, "after");
  await notTheErrorScreen(page, "opening an event that is gone");
});

attempt(5, "delete the open event, then Back: no ghost of it", async (w) => {
  const { page, a, b } = w;
  // A screen behind Home, so that the second Back stays in the app.
  await page.goto("/registration");
  await expect(visible(page.locator(".ecb-name"))).toContainText(a.name);
  await page.goto("/dashboard");
  const link = visible(page.getByRole("link", { name: /Switch event/ }));
  await live(link);
  await link.click();
  await live(binOf(page, a.name));
  await binOf(page, a.name).click();
  await tickOf(page, a.name).click();
  await expect(page.locator("[data-deleted-notice]")).toBeVisible({ timeout: 30_000 });
  w.saw(`after delete: ${await reads(page)} | ${await page.locator("[data-deleted-notice]").innerText()}`);
  await w.shot(page, "deleted");
  for (const step of ["Back once", "Back twice"]) {
    await page.goBack();
    await page.waitForTimeout(2500);
    w.saw(`${step}: ${await reads(page)}`);
    await w.shot(page, step.replace(" ", "-").toLowerCase());
    await expect(visible(page.locator(".ecb-name")), `${step}: the bar does not name the event left`).toContainText(b.name);
    await expect(page.locator("main").first(), `${step}: the deleted event is still on the screen`).not.toContainText(a.name);
  }
  await notTheErrorScreen(page, "Back after a delete");
  expect(await row(b.id)).not.toBeNull();
});

attempt(19, "a bookmark to the deleted event's details: it does not pass another event off as it", async (w) => {
  const { page, a } = w;
  await openDetails(page);
  await gone(a.id);
  await page.goto("/event");
  await expect(page.locator("main h1").first()).toBeVisible({ timeout: 30_000 });
  const main = (await page.locator("main").innerText()).replace(/\s+/g, " ");
  w.saw(`${await reads(page)} | top: ${main.slice(0, 300)}`);
  await w.shot(page, "after");
  await notTheErrorScreen(page, "a bookmark to a deleted event");
  expect(main, "another event was opened with no word that the one left open has gone").toMatch(/deleted|no longer|has gone/i);
});

attempt(47, "deleted, then made again with the same name: it works and is empty", async (w) => {
  const { page, a, club } = w;
  await openEvents(page);
  await binOf(page, a.name).click();
  await tickOf(page, a.name).click();
  await expect(page.locator("[data-deleted-notice]")).toBeVisible({ timeout: 30_000 });
  await live(createButton(page));
  await fillCreate(page, a.name);
  await createButton(page).click();
  await page.waitForURL(/\/registration/, { timeout: 40_000 });
  const made = await prisma.event.findFirst({ where: { organizationId: club.orgId, name: a.name }, select: { id: true } });
  w.saw(`${await reads(page)}; players ${await playersOf(made!.id)}`);
  expect(await playersOf(made!.id)).toBe(0);
});

attempt(48, "the bin, then the cross: kept", async (w) => {
  const { page, a } = w;
  await openEvents(page);
  await binOf(page, a.name).click();
  await page.getByRole("button", { name: `Keep ${a.name}` }).click();
  await expect(binOf(page, a.name)).toBeVisible();
  expect(await row(a.id)).not.toBeNull();
});

/* ---------------------------------------------------------------- bad signal */

attempt(28, "no signal on Create: words where the press was, the name kept, and a second press works", async (w) => {
  const { page, context, club } = w;
  const name = `${club.mark} Spring Plate`;
  await openEvents(page);
  await fillCreate(page, name);
  await context.setOffline(true);
  await createButton(page).click();
  await page.waitForTimeout(2500);
  w.saw(await reads(page));
  await w.shot(page, "no-signal");
  await context.setOffline(false);
  await notTheErrorScreen(page, "Create with no signal");
  await expect(newName(page), "the name typed was lost").toHaveValue(name);
  await createButton(page).click();
  await page.waitForURL(/\/registration/, { timeout: 40_000 });
  expect(await named(club, name)).toBe(1);
});

attempt(29, "no signal on Save event: words, and what was typed is kept", async (w) => {
  const { page, context, club } = w;
  await openDetails(page);
  const typed = `${club.mark} Autumn Medal (corrected)`;
  await nameBox(page).fill(typed);
  await context.setOffline(true);
  await saveEvent(page).click();
  await page.waitForTimeout(2500);
  w.saw(await reads(page));
  await w.shot(page, "no-signal");
  await context.setOffline(false);
  await notTheErrorScreen(page, "Save event with no signal");
  await expect(nameBox(page), "the name typed was lost").toHaveValue(typed);
});

attempt(30, "no signal on Launch: words in the box", async (w) => {
  const { page, context, a } = w;
  const box = await openLaunchBox(page, a.name);
  await context.setOffline(true);
  await launchIn(box).click();
  await page.waitForTimeout(2500);
  w.saw(await reads(page));
  await w.shot(page, "no-signal");
  await context.setOffline(false);
  await notTheErrorScreen(page, "Launch with no signal");
  await expect(box.getByRole("alert"), "the box says nothing").toBeVisible();
});

attempt(32, "no signal on Add to field: words, and the name typed is kept", async (w) => {
  const { page, context } = w;
  await openEntries(page);
  const name = await typeGuest(page, "Zz Test One");
  await context.setOffline(true);
  await page.getByRole("button", { name: "Add to field" }).click();
  await page.waitForTimeout(2500);
  w.saw(await reads(page));
  await w.shot(page, "no-signal");
  await context.setOffline(false);
  await notTheErrorScreen(page, "Add to field with no signal");
  await expect(name, "the name typed was lost").toHaveValue("Zz Test One");
});

test.describe("an answer lost on the way back", () => {
test.use({ serviceWorkers: "block" });
attempt(31, "the create reached the club but its answer was lost: told, and never two events", async (w) => {
  const { page, club } = w;
  const name = `${club.mark} Spring Plate`;
  await openEvents(page);
  await fillCreate(page, name);
  let lost = false;
  await page.route("**/tournaments**", async (route) => {
    if (lost || route.request().method() !== "POST") return route.fallback();
    lost = true;
    await route.fetch().catch(() => undefined);
    await route.abort("connectionreset");
  });
  await createButton(page).click();
  await expect.poll(() => named(club, name), { timeout: 20_000 }).toBe(1);
  await page.waitForTimeout(2500);
  w.saw(`answer lost: ${await reads(page)}`);
  await w.shot(page, "answer-lost");
  await notTheErrorScreen(page, "Create whose answer was lost");
  await createButton(page).click();
  await page.waitForTimeout(3000);
  w.saw(`pressed again: ${await reads(page)}`);
  expect(await named(club, name)).toBe(1);
});
});

/* ---------------------------------------------------------------- signed out in another tab */

attempt(42, "signed out in another tab, then Save event: told to sign in, not an error screen", async (w) => {
  const { page, context, club } = w;
  await openDetails(page);
  await nameBox(page).fill(`${club.mark} Autumn Medal (corrected)`);
  await context.clearCookies({ name: "ng_session" });
  await saveEvent(page).click();
  await page.waitForTimeout(3500);
  w.saw(await reads(page));
  await w.shot(page, "after");
  await notTheErrorScreen(page, "Save event after signing out elsewhere");
});

attempt(43, "signed out in another tab, then Create: told to sign in, not an error screen", async (w) => {
  const { page, context, club } = w;
  await openEvents(page);
  await fillCreate(page, `${club.mark} Spring Plate`);
  await context.clearCookies({ name: "ng_session" });
  await createButton(page).click();
  await page.waitForTimeout(3500);
  w.saw(await reads(page));
  await w.shot(page, "after");
  await notTheErrorScreen(page, "Create after signing out elsewhere");
});

attempt(6, "signed out, then Back: nothing of the club is left to read", async (w) => {
  const { page, a } = w;
  await page.goto("/tournaments");
  await page.goto("/dashboard");
  await expect(page.locator("main h1").first()).toContainText(a.name);
  if (w.info.project.name !== "desktop") {
    const menu = page.getByRole("button", { name: "Open menu", exact: true });
    await live(menu);
    await menu.click();
  }
  const out = visible(page.getByRole("button", { name: "Sign out" }));
  await live(out);
  await out.click();
  await page.waitForURL((u) => u.pathname === "/", { timeout: 30_000 });
  await page.waitForTimeout(1000);
  await page.goBack();
  await page.waitForTimeout(3000);
  w.saw(await reads(page));
  await w.shot(page, "back");
  await expect(page.getByRole("heading", { name: "From Registration to Recognition." }), "Back after signing out is not the front door").toBeVisible();
  await expect(page.getByText(a.name).locator("visible=true"), "the club's event is still on the screen after signing out").toHaveCount(0);
});

/* ---------------------------------------------------------------- twice, Enter, refresh */

attempt(10, "two fast presses on Create: one event", async (w) => {
  const { page, club } = w;
  const name = `${club.mark} Spring Plate`;
  await openEvents(page);
  await fillCreate(page, name);
  await createButton(page).dblclick();
  await page.waitForURL(/\/registration/, { timeout: 40_000 });
  w.saw(await reads(page));
  expect(await prisma.event.count({ where: { organizationId: club.orgId } })).toBe(3);
});

attempt(11, "Enter in the name box: it creates, or says what is missing", async (w) => {
  const { page, club } = w;
  const name = `${club.mark} Spring Plate`;
  await openEvents(page);
  await fillCreate(page, name);
  await newName(page).press("Enter");
  await page.waitForTimeout(3500);
  const said = await reads(page);
  w.saw(`${said}; made ${await named(club, name)}`);
  expect((await named(club, name)) === 1 || !said.includes("alerts: none"), "Enter did nothing and said nothing").toBe(true);
});

attempt(12, "two fast presses on Launch in the box: launched once", async (w) => {
  const { page, a, b } = w;
  const box = await openLaunchBox(page, a.name);
  await launchIn(box).dblclick();
  await expect.poll(async () => (await row(a.id))?.status, { timeout: 20_000 }).toBe("live");
  await page.waitForTimeout(1500);
  const lines = await prisma.auditLog.count({ where: { eventId: a.id, action: "tournament-launched" } });
  w.saw(`${await reads(page)}; launch lines ${lines}`);
  expect(lines).toBe(1);
  expect((await row(b.id))!.status).toBe("draft");
});

attempt(13, "two fast presses on Add to field: one player", async (w) => {
  const { page, a } = w;
  await openEntries(page);
  const name = await typeGuest(page, "Zz Test One");
  await page.getByRole("button", { name: "Add to field" }).dblclick();
  await expect(name).toHaveValue("", { timeout: 20_000 });
  await page.waitForTimeout(1500);
  expect(await prisma.player.count({ where: { eventId: a.id, name: "Zz Test One" } })).toBe(1);
});

attempt(16, "reload straight after pressing Create: the list shows the truth, once", async (w) => {
  const { page, club } = w;
  const name = `${club.mark} Spring Plate`;
  await openEvents(page);
  await fillCreate(page, name);
  const sent = page.waitForRequest((q) => q.method() === "POST" && new URL(q.url()).pathname === "/tournaments");
  await createButton(page).click();
  // The reload comes mid-save on purpose: the press has left the phone and nothing has come back.
  expect((await sent).method()).toBe("POST");
  await page.reload();
  await page.waitForTimeout(3000);
  const made = await named(club, name);
  w.saw(`made ${made}; ${await reads(page)}`);
  expect(made).toBeLessThanOrEqual(1);
  await openEvents(page);
  expect(await page.locator("table tbody tr").filter({ hasText: name }).count()).toBe(made);
});

attempt(17, "reload with the launch box open: nothing launched", async (w) => {
  const { page, a } = w;
  await openLaunchBox(page, a.name);
  await page.reload();
  await expect(statusCard(page).getByRole("button", { name: LAUNCH_WORDS.act })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect((await row(a.id))!.status).toBe("draft");
});

attempt(14, "the same new event from two tabs: the second is refused in words with a free name", async (w) => {
  const { page, context, club } = w;
  const name = `${club.mark} Spring Plate`;
  const tab = await context.newPage();
  for (const p of [page, tab]) {
    await openEvents(p);
    await fillCreate(p, name);
  }
  await createButton(page).click();
  await page.waitForURL(/\/registration/, { timeout: 40_000 });
  await createButton(tab).click();
  await expect(tab.locator(".form-error")).toBeVisible({ timeout: 20_000 });
  w.saw(await reads(tab));
  await w.shot(tab, "second");
  expect(await named(club, name)).toBe(1);
});

attempt(4, "created, then Back: the list, with the new event on it once and marked as the open one", async (w) => {
  const { page, club } = w;
  const name = `${club.mark} Spring Plate`;
  await openEvents(page);
  await fillCreate(page, name);
  await createButton(page).click();
  await page.waitForURL(/\/registration/, { timeout: 40_000 });
  await page.goBack();
  await page.waitForURL(/\/tournaments/, { timeout: 20_000 });
  const rows = page.locator("table tbody tr").filter({ hasText: name });
  await expect(rows).toHaveCount(1, { timeout: 15_000 });
  w.saw(`${await reads(page)}; row: ${(await rows.first().innerText()).replace(/\s+/g, " ")}`);
  await expect(rows.first(), "the new event is the open one and the list does not say so").toContainText("Managing");
});

attempt(9, "a new name typed, then Home without saving: warned, or still there on Back", async (w) => {
  const { page, club } = w;
  const typed = `${club.mark} Autumn Medal (corrected)`;
  let asked = false;
  page.on("dialog", (d) => {
    asked = true;
    void d.accept();
  });
  await openDetails(page);
  await nameBox(page).fill(typed);
  await visible(page.getByRole("link", { name: "Home", exact: true })).click();
  await page.waitForURL(/\/dashboard/, { timeout: 30_000 });
  await page.goBack();
  await live(firstDay(page));
  const kept = await nameBox(page).inputValue();
  w.saw(`asked=${asked}; on Back the box reads "${kept.replace(club.mark, "")}"`);
  expect(asked || kept === typed, "what was typed was dropped without a word").toBe(true);
});

/* ---------------------------------------------------------------- wrong order, nonsense, few and many */

attempt(1, "Launch on a brand-new event: the reason beside the press, nothing launched", async (w) => {
  const { page, club } = w;
  const { event } = await makeEvent(club, "Bare", { status: "draft", stages: [], players: 0 });
  await signIn(w.context, w.baseURL, club, event.id);
  await page.goto("/dashboard");
  const grey = statusCard(page).getByRole("button", { name: LAUNCH_WORDS.act });
  await live(grey);
  await grey.click({ force: true });
  await page.waitForTimeout(800);
  const card = (await statusCard(page).innerText()).replace(/\s+/g, " ");
  w.saw(card);
  await w.shot(page, "home");
  expect((await row(event.id))!.status).toBe("draft");
  expect(card).toMatch(/needs|add|before|first/i);
});

attempt(2, "the draw with nobody in the field: words, and the way to Entries", async (w) => {
  const { page, club } = w;
  const { event } = await makeEvent(club, "Empty", { status: "draft", stages: [{ playedOn: addDays(w.today, 5) }], players: 0 });
  await signIn(w.context, w.baseURL, club, event.id);
  await page.goto("/foursomes");
  await expect(page.locator("main h1").first()).toBeVisible();
  const main = (await page.locator("main").innerText()).replace(/\s+/g, " ");
  w.saw(main.slice(0, 1200));
  await w.shot(page, "draw");
  expect(main).toMatch(/Entries|players|field/i);
});

attempt(3, "every door of a bare event opens with words", async (w) => {
  const { page, club } = w;
  const { event } = await makeEvent(club, "Bare", { status: "draft", stages: [], players: 0 });
  await signIn(w.context, w.baseURL, club, event.id);
  for (const path of ["/entry", "/leaderboard", "/prizes", "/stages", "/grouping", "/messages", "/teams", "/bracket", "/cup", "/week", "/qualification", "/scoring", "/print", "/reports", "/reports/final", "/scorecard", "/access", "/money", "/group-games"]) {
    const res = await page.goto(path);
    await expect(page.locator("h1").first(), `${path} is blank`).toBeVisible({ timeout: 10_000 });
    w.saw(`${path} -> ${res?.status()} ${await reads(page)}`);
    expect.soft(res?.status() ?? 0, path).toBeLessThan(500);
    await expect.soft(page.getByRole("heading", { name: ERROR_WORDS }), `${path} threw`).toHaveCount(0);
  }
});

attempt(20, "the menu's own names typed as addresses: taken there, or a way back", async (w) => {
  const { page } = w;
  for (const path of ["/events", "/home", "/entries", "/tee-times"]) {
    const res = await page.goto(path);
    await expect(page.getByRole("link", { name: /Your tournaments/ }).or(page.locator(".ecb-name")).locator("visible=true").first()).toBeVisible();
    w.saw(`${path} -> ${res?.status()} ${await reads(page)}`);
    expect.soft((await page.getByRole("link", { name: /Your tournaments/ }).count()) > 0 || (res?.status() ?? 500) < 400, path).toBe(true);
  }
  await page.goto("/events");
  await page.getByRole("link", { name: "Your tournaments" }).click();
  await page.waitForURL((u) => u.pathname !== "/events", { timeout: 20_000 });
  w.saw(`Your tournaments -> ${await reads(page)}`);
});

attempt(21, "ids and words made up: no screen throws", async (w) => {
  const { page } = w;
  for (const path of ["/event?course=nope", "/dashboard?denied=nonsense", "/foursomes?stage=nope", "/entry?stage=nope", "/stages?round=nope", "/print?stage=nope", "/scorecard?player=nope", "/leaderboard?stage=nope", "/live/nope", "/register/nope", "/reports/nope"]) {
    const res = await page.goto(path);
    await expect(page.locator("h1").first(), `${path} is blank`).toBeVisible({ timeout: 10_000 });
    w.saw(`${path} -> ${res?.status()} ${await reads(page)}`);
    expect.soft(res?.status() ?? 0, path).toBeLessThan(500);
    await expect.soft(page.getByRole("heading", { name: ERROR_WORDS }), `${path} threw`).toHaveCount(0);
  }
});

attempt(35, "names of nonsense: spaces, 5,000 letters, a name in play, emoji and quotes", async (w) => {
  const { page, club, a } = w;
  await openEvents(page);
  await fillCreate(page, "     ");
  await expect(createButton(page)).toBeDisabled();
  await expect.soft(page.getByText("Name it first.")).toBeVisible();
  const count = () => prisma.event.count({ where: { organizationId: club.orgId } });
  const before = await count();
  for (const [what, name] of [["5,000 letters", "x".repeat(5000)], ["a name in play", a.name]] as const) {
    await newName(page).fill(name);
    await createButton(page).click();
    await expect(page.locator(".form-error").first(), what).toBeVisible({ timeout: 20_000 });
    await expect(createButton(page)).toBeEnabled({ timeout: 20_000 });
    w.saw(`${what}: ${(await page.locator(".form-error").first().innerText()).slice(0, 220)}`);
    expect.soft(await count(), what).toBe(before);
  }
  const odd = `${club.mark} "Ladies' Day" ⛳ <b>½</b>`;
  await newName(page).fill(odd);
  await createButton(page).click();
  await page.waitForURL(/\/registration/, { timeout: 40_000 });
  await page.goto("/dashboard");
  w.saw(`odd name: ${await reads(page)}`);
  await expect(page.locator("main h1").first()).toContainText(odd);
});

attempt(44, "a medal with one player: warned, or refused in words", async (w) => {
  const { page, club } = w;
  const one = await readyEvent(club, "Lonely Medal", addDays(w.today, 6), 1);
  await signIn(w.context, w.baseURL, club, one.id);
  await page.goto("/dashboard");
  const card = (await statusCard(page).innerText()).replace(/\s+/g, " ");
  w.saw(card);
  expect(card).toContain(LAUNCH_WORDS.act);
});

attempt(45, "thirty events on the list: the create form and the open event can still be found", async (w) => {
  const { page, club } = w;
  await prisma.event.createMany({
    data: Array.from({ length: 30 }, (_, i) => ({
      organizationId: club.orgId, name: `${club.mark} Stableford ${i + 1}`, status: "completed", shape: "single", format: "stroke", dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${club.mark}-many-${i}`,
    })),
  });
  await openEvents(page);
  const box = await createButton(page).boundingBox();
  const managing = await visible(page.getByText("Managing", { exact: true })).boundingBox();
  const height = page.viewportSize()!.height;
  const screens = (y?: number) => Math.round(((y ?? 0) / height) * 10) / 10;
  w.saw(`Create is ${screens(box?.y)} screens down, the open event ${screens(managing?.y)}; ${await pageSidewaysPx(page)}px too wide`);
  await w.shot(page, "list");
  expect(box).not.toBeNull();
});

/* ---------------------------------------------------------------- change of mind, odd screens */

attempt(46, "the launch box shut three ways: Cancel, Escape, a press outside", async (w) => {
  const { page, a } = w;
  const box = await openLaunchBox(page, a.name);
  await box.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await openLaunchBox(page, a.name);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(600);
  const open = await page.getByRole("dialog").count();
  w.saw(`Escape leaves ${open} box open`);
  expect.soft(open, "Escape does not close the box").toBe(0);
  await openLaunchBox(page, a.name);
  await page.mouse.click(4, 4);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect((await row(a.id))!.status).toBe("draft");
});

attempt(52, "keyboard only: the launch box takes the focus and keeps Tab inside", async (w) => {
  const { page } = w;
  test.skip(w.info.project.name !== "desktop", "a phone has no Tab key");
  await page.goto("/dashboard");
  const press = statusCard(page).getByRole("button", { name: LAUNCH_WORDS.act });
  await live(press);
  await press.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.waitForTimeout(400);
  const inside = () => page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'));
  const atOpen = await inside();
  const tabs: boolean[] = [];
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press("Tab");
    tabs.push(await inside());
  }
  w.saw(`focus in the box on opening: ${atOpen}; after each Tab: ${tabs.join(",")}`);
  expect.soft(atOpen, "the box opens and the focus stays behind it").toBe(true);
  expect(tabs.every(Boolean), "Tab walks out of the box to the page behind").toBe(true);
});

attempt(50, "320 wide: the delete question can be read and answered", async (w) => {
  const { page, a } = w;
  test.skip(w.info.project.name !== "phone", "a narrow phone");
  await page.setViewportSize({ width: 320, height: 568 });
  await openEvents(page);
  w.saw(`bin at ${JSON.stringify(await binOf(page, a.name).boundingBox())} before any scroll`);
  await w.shot(page, "list-320");
  await binOf(page, a.name).click();
  await expect(tickOf(page, a.name)).toBeVisible();
  const box = (await tickOf(page, a.name).boundingBox())!;
  w.saw(`tick at ${JSON.stringify(box)}`);
  await w.shot(page, "question-320");
  expect.soft(box.x + box.width, "the tick is off the screen").toBeLessThanOrEqual(320);
  const name = (await page.locator("table tbody tr").filter({ hasText: a.name }).getByText(a.name).first().boundingBox({ timeout: 10_000 }))!;
  w.saw(`the event's name at ${JSON.stringify(name)}`);
  expect(name.x + name.width, "the event's name is off the screen while its delete is being confirmed").toBeGreaterThan(40);
});

attempt(51, "a phone on its side: the launch box's buttons can be reached", async (w) => {
  const { page, a } = w;
  test.skip(w.info.project.name !== "phone", "a phone");
  await page.setViewportSize({ width: 851, height: 393 });
  const box = await openLaunchBox(page, a.name);
  await w.shot(page, "sideways");
  await launchIn(box).scrollIntoViewIfNeeded();
  const at = (await launchIn(box).boundingBox())!;
  w.saw(`Launch at ${JSON.stringify(at)} on a screen 393 high`);
  expect(at.y + at.height).toBeLessThanOrEqual(393);
  expect(at.y).toBeGreaterThanOrEqual(0);
});

attempt(8, "launched in another tab, then Save event here: shut, and says so", async (w) => {
  const { page, context, club, a } = w;
  await openDetails(page);
  const other = await context.newPage();
  await signInWith(context, w.baseURL, club.session, a.id);
  const box = await openLaunchBox(other, a.name);
  await launchIn(box).click();
  await expect.poll(async () => (await row(a.id))?.status, { timeout: 20_000 }).toBe("live");
  await page.bringToFront();
  await nameBox(page).fill(`${club.mark} Autumn Medal (corrected)`);
  await saveEvent(page).click();
  await page.waitForTimeout(3000);
  w.saw(await reads(page));
  await w.shot(page, "after");
  expect((await row(a.id))!.name).toBe(a.name);
  await notTheErrorScreen(page, "saving details another tab has locked");
});
