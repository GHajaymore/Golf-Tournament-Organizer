import { test, expect, type BrowserContext, type Locator, type Page, type TestInfo } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, signInWith, sessionOf, addDays, type Club } from "./rounds-fixture";
import { statusCard } from "./end-early";
import { live } from "./live";
import { watchPageErrors } from "./page-errors";
import { pressRadio } from "./press-radio";
import { clubToday } from "../src/lib/domain/club-clock";
import { OTHER_EVENT_WORDS } from "../src/lib/domain/shown-event";
import { OPEN_EVENT_DELETED_LINE } from "../src/lib/domain/deleted-words";
import { LAST_BEFORE_FIRST } from "../src/lib/domain/event-days";

/**
 * THE RIGHT EVENT, ON THE RIGHT DAYS (12 Dec 2026, from the break hunt's attempts 19, 22 to 27, 33, 34, 40, 41 and 49).
 *
 * Journey: set up an event. A secretary with two events opens the second in another tab, or has one deleted from under the screen, and
 * presses the first one's buttons: the press is refused in words where it was made, and NEITHER event changes. And the day picked wrong
 * and put right, typed on a keyboard, set backwards, emptied, or moved after the launch is the day every screen shows.
 *
 * Every test makes its own club `zz-rightevent-*` with two events ready to launch ("Autumn Medal", on screen; "Winter Cup", the one
 * that must never be touched), invented names and `@example.invalid` addresses, dropped in a `finally`.
 */

// A save on WebKit is not always seen through the service worker (docs/claude/e2e-traps.md), and nothing here is about it.
test.use({ serviceWorkers: "block" });

const MARK = "zz-rightevent";

type EventRef = { id: string; name: string };
type World = { page: Page; context: BrowserContext; info: TestInfo; club: Club; today: string; a: EventRef; b: EventRef };

async function readyEvent(club: Club, name: string, day: string): Promise<EventRef> {
  const { event } = await makeEvent(club, name, { status: "draft", stages: [{ playedOn: day }], players: 2, event: { startOn: day, endOn: day, dates: day } });
  return { id: event.id, name: event.name };
}

function walk(title: string, n: number, body: (w: World) => Promise<void>) {
  test(title, async ({ page, context, baseURL }, info) => {
    test.skip(info.project.name === "small-phone", "a phone and a desktop: nothing here is about a narrower one");
    test.setTimeout(120_000);
    const mark = `${MARK}-${info.project.name.replace(/[^a-z]/gi, "").toLowerCase()}-${n}x`;
    const errors: string[] = [];
    watchPageErrors(page, errors);
    try {
      const club = await makeClub(mark);
      const { timeZone } = await prisma.organization.findUniqueOrThrow({ where: { id: club.orgId }, select: { timeZone: true } });
      const today = clubToday(timeZone);
      const b = await readyEvent(club, "Winter Cup", addDays(today, 30));
      const a = await readyEvent(club, "Autumn Medal", addDays(today, 9));
      await signIn(context, baseURL!, club, a.id);
      await body({ page, context, info, club, today, a, b });
    } finally {
      await dropClub(mark);
    }
    expect(errors, "the page threw").toEqual([]);
  });
}

/** Everything a press here could move on an event: its own row, its rounds' days and its field. */
const whole = async (id: string) =>
  JSON.stringify(
    await prisma.event.findUnique({
      where: { id },
      select: {
        name: true, status: true, startOn: true, endOn: true, dates: true, course: true, format: true,
        stages: { select: { id: true, playedOn: true }, orderBy: { position: "asc" } },
        players: { select: { id: true, name: true, status: true }, orderBy: { id: "asc" } },
      },
    }),
  );
const days = (id: string) => prisma.event.findUniqueOrThrow({ where: { id }, select: { startOn: true, endOn: true, dates: true } });

const visible = (l: Locator) => l.locator("visible=true").first();
const firstDay = (page: Page) => page.getByLabel("Tournament dates, first day", { exact: true });
const lastDay = (page: Page) => page.getByLabel("Tournament dates, last day", { exact: true });
const saveEvent = (page: Page) => page.getByRole("button", { name: "Save event", exact: true });
const saveDates = (page: Page) => page.getByRole("button", { name: "Save dates", exact: true });
const saved = (page: Page) => page.getByRole("button", { name: "Saved", exact: true });
/** The event's name on Event details: the first text box of the card the dates are in. */
const nameBox = (page: Page) => page.locator("main .card").filter({ has: firstDay(page) }).locator("input.input").first();
const bar = async (page: Page) => (await page.locator(".event-context-bar").innerText()).replace(/\s+/g, " ");
const dayNumber = (iso: string) => new RegExp(`\\b${Number(iso.slice(8))}\\b`);

async function openDetails(page: Page) {
  await page.goto("/event");
  await live(firstDay(page));
}

/** The kept days are what a fresh load shows: in the boxes and in words on Event details, and on Home's bar (a phone's bar has no room for a date). */
async function shownEverywhere(w: World, kept: { startOn: string; endOn: string; dates: string }) {
  await openDetails(w.page);
  await expect(firstDay(w.page)).toHaveValue(kept.startOn);
  await expect(lastDay(w.page)).toHaveValue(kept.endOn);
  await expect(w.page.locator("main").getByText(kept.dates, { exact: true }).first()).toBeVisible();
  await w.page.goto("/dashboard");
  if (w.info.project.name === "desktop") expect(await bar(w.page)).toContain(kept.dates);
}

/** Home, with the launch box open on the event it names. */
async function openLaunchBox(page: Page, name: string): Promise<Locator> {
  await page.goto("/dashboard");
  const press = statusCard(page).getByRole("button", { name: "Publish to players" });
  await live(press);
  await press.click();
  const box = page.getByRole("dialog");
  await expect(box.locator("#launch-dialog-title")).toHaveText(`Publish “${name}” to players?`);
  return box;
}

/** A second tab of the same browser, taken to the other event the way a person goes there: Events, Manage. */
async function otherTabOpens(w: World, target: EventRef) {
  const tab = await w.context.newPage();
  await tab.goto("/tournaments");
  const manage = visible(tab.getByRole("button", { name: `Manage ${target.name}`, exact: true }));
  await live(manage);
  await manage.click();
  await tab.waitForURL((u) => u.pathname === "/dashboard", { timeout: 30_000 });
  await expect(tab.locator("main h1").first()).toContainText(target.name, { timeout: 30_000 });
  await w.page.bringToFront();
}

/** Deleted on another device: this browser has been told nothing. */
const deletedElsewhere = (id: string) => prisma.event.delete({ where: { id } });

/** The press was refused in words on the screen it was made on, and that screen is still there. */
async function refusedInWords(page: Page, what: string) {
  const words = page.locator('[role="alert"]:not(#__next-route-announcer__)').filter({ hasText: OTHER_EVENT_WORDS });
  await expect(words.first(), `${what}: not refused in words where it was pressed`).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("heading", { name: "This screen didn’t load" }), `${what}: the whole screen was lost`).toHaveCount(0);
}

test.afterAll(async () => {
  await prisma.$disconnect();
});

/* --------------------------------------------------------------- the right event */

walk("two tabs: Launch, in the box that names this event, launches it or nothing", 22, async (w) => {
  const { page, a, b } = w;
  const before = [await whole(a.id), await whole(b.id)];
  const box = await openLaunchBox(page, a.name);
  await otherTabOpens(w, b);
  await box.getByRole("button", { name: "Publish to players" }).click();
  await refusedInWords(page, "Launch");
  expect([await whole(a.id), await whole(b.id)], "a refused launch moved something").toEqual(before);

  // Reloaded, the screen shows the open event; back on the first, the same press launches the first.
  await page.reload();
  await expect(page.locator("main h1").first()).toContainText(b.name, { timeout: 30_000 });
  await otherTabOpens(w, a);
  await (await openLaunchBox(page, a.name)).getByRole("button", { name: "Publish to players" }).click();
  await expect.poll(async () => JSON.parse(await whole(a.id)).status, { timeout: 30_000 }).toBe("live");
  expect(await whole(b.id)).toBe(before[1]);
});

walk("two tabs: Save event on one event's details never renames another", 23, async (w) => {
  const { page, a, b, club } = w;
  await openDetails(page);
  const before = [await whole(a.id), await whole(b.id)];
  await otherTabOpens(w, b);
  await expect(nameBox(page)).toHaveValue(a.name);
  await nameBox(page).fill(`${club.mark} Autumn Medal (corrected)`);
  await saveEvent(page).click();
  await refusedInWords(page, "Save event");
  await expect(nameBox(page), "what was typed was lost").toHaveValue(`${club.mark} Autumn Medal (corrected)`);
  expect([await whole(a.id), await whole(b.id)]).toEqual(before);

  // What the words say to do: open this event again in another tab, come back, press again. Nothing is typed twice.
  await otherTabOpens(w, a);
  await expect(nameBox(page), "what was typed was lost on the way back").toHaveValue(`${club.mark} Autumn Medal (corrected)`);
  await saveEvent(page).click();
  await expect(saved(page), "back in this event, the same press did not save").toBeVisible({ timeout: 20_000 });
  expect(JSON.parse(await whole(a.id)).name).toBe(`${club.mark} Autumn Medal (corrected)`);
  expect(await whole(b.id), "the other event was changed").toBe(before[1]);
});

walk("two tabs: Save dates on one event never moves another", 24, async (w) => {
  const { page, a, b, today } = w;
  await openDetails(page);
  const before = [await whole(a.id), await whole(b.id)];
  await otherTabOpens(w, b);
  await firstDay(page).fill(addDays(today, 8));
  await saveDates(page).click();
  await refusedInWords(page, "Save dates");
  await expect(saveDates(page), "refused, and the dates read as saved").toBeVisible();
  expect([await whole(a.id), await whole(b.id)]).toEqual(before);
});

walk("two tabs: Add to field never puts the player into another event", 25, async (w) => {
  const { page, a, b } = w;
  await page.goto("/registration");
  const name = page.getByLabel("Player name", { exact: true });
  await live(name);
  const before = [await whole(a.id), await whole(b.id)];
  await otherTabOpens(w, b);
  await name.fill("Zz Test One");
  await pressRadio(page.getByRole("radio", { name: "Guest (not a club member)" }));
  await page.getByRole("button", { name: "Add to field" }).click();
  await refusedInWords(page, "Add to field");
  expect([await whole(a.id), await whole(b.id)]).toEqual(before);
});

walk("the event deleted elsewhere while its launch box is open: refused, and no other event is launched", 26, async (w) => {
  const { page, a, b } = w;
  const before = await whole(b.id);
  const box = await openLaunchBox(page, a.name);
  await deletedElsewhere(a.id);
  await box.getByRole("button", { name: "Publish to players" }).click();
  await refusedInWords(page, "Launch");
  expect(await whole(b.id), "the event that was left was launched instead").toBe(before);
});

walk("the event deleted elsewhere while its details are typed: refused, and the event left keeps its own", 27, async (w) => {
  const { page, a, b, club } = w;
  await openDetails(page);
  const before = await whole(b.id);
  await nameBox(page).fill(`${club.mark} Autumn Medal (corrected)`);
  await deletedElsewhere(a.id);
  await saveEvent(page).click();
  await refusedInWords(page, "Save event");
  expect(await whole(b.id), "the event that was left was overwritten").toBe(before);
});

walk("a bookmark to a deleted event's details says it has gone, and opens no other in its place", 19, async (w) => {
  const { page, a, b } = w;
  await openDetails(page);
  await deletedElsewhere(a.id);
  await page.goto("/event");
  await expect(page).toHaveURL(/\/tournaments$/);
  await expect(page.getByText(OPEN_EVENT_DELETED_LINE, { exact: true })).toBeVisible();
  await expect(page.locator(".event-context-bar"), "another event's bar stands over the list").toHaveCount(0);
  // Picked, the other event opens, and the line has gone with it.
  const manage = visible(page.getByRole("button", { name: `Manage ${b.name}`, exact: true }));
  await live(manage);
  await manage.click();
  await expect(page.locator("main h1").first()).toContainText(b.name, { timeout: 30_000 });
  await openDetails(page);
  await expect(nameBox(page)).toHaveValue(b.name);
});

walk("an assistant whose open event was deleted picks another: the Events list is not theirs, and they are not sent round and round", 50, async (w) => {
  const { page, context, info, club, a, b } = w;
  const email = `${club.mark}-assistant@example.invalid`;
  const helper = await prisma.user.create({ data: { email, name: "Zz Assistant", password: "x:unusable", emailVerifiedAt: new Date() } });
  for (const e of [a, b]) await prisma.account.create({ data: { eventId: e.id, email, name: "Zz Assistant", role: "assistant" } });
  await signInWith(context, info.project.use.baseURL!, sessionOf(helper.id), a.id);
  await page.goto("/dashboard");
  await expect(page.locator("main h1").first(), "CONTROL: an assistant opens the console").toContainText(a.name, { timeout: 30_000 });
  await deletedElsewhere(a.id);
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/choose\?stay=1$/);
  await expect(page.getByText(OPEN_EVENT_DELETED_LINE, { exact: true })).toBeVisible();
  await page.getByRole("button").filter({ hasText: b.name }).click();
  await page.waitForURL((u) => u.pathname === "/dashboard", { timeout: 30_000 });
  await expect(page.locator("main h1").first()).toContainText(b.name, { timeout: 30_000 });
});

/* ---------------------------------------------------------------- the right days */

walk("a first day picked wrong and put right: one day, the right one, on every screen", 33, async (w) => {
  const { page, a, today } = w;
  await prisma.event.update({ where: { id: a.id }, data: { startOn: "", endOn: "", dates: "" } });
  const [wrong, right] = [addDays(today, 3), addDays(today, 8)];
  await openDetails(page);
  await firstDay(page).fill(wrong);
  await firstDay(page).fill(right);
  await expect(lastDay(page), "the last day was left on the day that was put right").toHaveValue(right);
  await saveEvent(page).click();
  await expect(saved(page)).toBeVisible({ timeout: 20_000 });
  const kept = await days(a.id);
  expect(kept).toMatchObject({ startOn: right, endOn: right });
  expect(kept.dates).toMatch(dayNumber(right));
  expect(kept.dates, "the sentence still holds the day that was put right").not.toMatch(dayNumber(wrong));
  await shownEverywhere(w, kept);
});

walk("a first day typed on the keyboard: that day and that year, in both boxes", 34, async (w) => {
  const { page, a, today, info } = w;
  test.skip(info.project.name !== "desktop", "a phone picks a day; a desktop types it");
  await prisma.event.update({ where: { id: a.id }, data: { startOn: "", endOn: "", dates: "" } });
  const day = addDays(today, 8);
  await openDetails(page);
  // The month is the first part of the box, whatever was clicked.
  await firstDay(page).focus();
  await page.keyboard.type(`${day.slice(5, 7)}${day.slice(8)}${day.slice(0, 4)}`, { delay: 80 });
  await expect(firstDay(page)).toHaveValue(day);
  await expect(lastDay(page), "the last day was filled in with a year nobody typed").toHaveValue(day);
  await saveEvent(page).click();
  await expect(saved(page)).toBeVisible({ timeout: 20_000 });
  const kept = await days(a.id);
  expect(kept).toMatchObject({ startOn: day, endOn: day });
  expect(kept.dates).toContain(day.slice(0, 4));
  await shownEverywhere(w, kept);
});

walk("a last day before the first: refused in words, kept in the box, and nothing stored", 40, async (w) => {
  const { page, a, today } = w;
  await openDetails(page);
  const before = await whole(a.id);
  await lastDay(page).fill(addDays(today, 2));
  await saveEvent(page).click();
  await expect(page.locator(".form-error").filter({ hasText: LAST_BEFORE_FIRST })).toBeVisible({ timeout: 20_000 });
  await expect(saveEvent(page), "the screen says Saved over a day that was not kept").toBeEnabled();
  await expect(lastDay(page)).toHaveValue(addDays(today, 2));
  expect(await whole(a.id)).toBe(before);
  // Put right, the same press keeps it.
  await lastDay(page).fill(addDays(today, 10));
  await saveEvent(page).click();
  await expect(saved(page)).toBeVisible({ timeout: 20_000 });
  expect(await days(a.id)).toMatchObject({ startOn: addDays(today, 9), endOn: addDays(today, 10) });
});

walk("the day emptied after it was saved: it is gone everywhere", 41, async (w) => {
  const { page, a } = w;
  await openDetails(page);
  await firstDay(page).fill("");
  await expect(lastDay(page), "an event with no first day still has a last one").toHaveValue("");
  await saveEvent(page).click();
  await expect(saved(page)).toBeVisible({ timeout: 20_000 });
  expect(await days(a.id)).toEqual({ startOn: "", endOn: "", dates: "" });
  await expect(page.getByText("required to publish", { exact: false }).first()).toBeVisible();
});

walk("entries that open on the first day are never closed before it: the dates saved, the window shown, moved and started again", 51, async (w) => {
  const { page, a, today } = w;
  // Made before its day was settled: no first day, no window.
  await prisma.event.update({ where: { id: a.id }, data: { startOn: "", endOn: "", dates: "", regOpens: "", regDeadline: "" } });
  await prisma.stage.updateMany({ where: { eventId: a.id }, data: { playedOn: "" } });
  const day = addDays(today, 12);
  const kept = () =>
    prisma.event.findUniqueOrThrow({ where: { id: a.id }, select: { startOn: true, regOpens: true, regDeadline: true, capacity: true } });
  const terms = page.getByRole("region", { name: "Entry terms" });
  const openTerms = async () => {
    await page.goto("/registration");
    await live(terms.getByLabel("Entries open"));
  };
  const saveTerms = async () => {
    await terms.getByRole("button", { name: "Save entry terms" }).click();
    await expect(terms.getByRole("button", { name: "Saved" }), "the entry terms were not saved").toBeVisible({ timeout: 20_000 });
  };
  /** A first day typed on Event details and kept with Save dates, seen on the screen before the next step. */
  const saveFirstDay = async (iso: string) => {
    await openDetails(page);
    await firstDay(page).fill(iso);
    const notSaved = page.getByText("Not saved yet. Dates have their own Save", { exact: false });
    await expect(notSaved).toBeVisible();
    await saveDates(page).click();
    await expect(notSaved, "the dates still read as not saved").toHaveCount(0, { timeout: 20_000 });
  };

  // Entries first: they open on the day, and nobody has said when they close.
  await openTerms();
  await terms.getByLabel("Entries open").fill(day);
  await saveTerms();
  // Then the day itself, and the press says which day entries close: that one.
  await saveFirstDay(day);
  await expect(page.locator("[data-dates-said]")).toContainText("Entries close");
  await expect(page.locator("[data-dates-said]")).toContainText(dayNumber(day));
  expect(await kept()).toMatchObject({ startOn: day, regOpens: day, regDeadline: day });

  // Entries shows that window, and saves it with another change: closed before it opened, it was refused here.
  await openTerms();
  await expect(terms.getByLabel("Entries open")).toHaveValue(day);
  await expect(terms.getByLabel("Entries close")).toHaveValue(day);
  await pressRadio(terms.getByRole("radio", { name: "Fixed" }));
  await terms.getByLabel("Places in the field (players)").fill("12");
  await saveTerms();
  expect(await kept()).toMatchObject({ regOpens: day, regDeadline: day, capacity: 12 });

  // The first day moved a week: the window is the organizer's, and stays.
  await saveFirstDay(addDays(day, 7));
  expect(await kept()).toMatchObject({ startOn: addDays(day, 7), regOpens: day, regDeadline: day });

  // Started again, with entries to open two days AFTER the first day: no closing day is made up, and none is claimed.
  await saveFirstDay("");
  await openTerms();
  await terms.getByLabel("Entries close").fill("");
  await terms.getByLabel("Entries open").fill(addDays(day, 2));
  await saveTerms();
  await saveFirstDay(day);
  expect(await kept()).toMatchObject({ startOn: day, regOpens: addDays(day, 2), regDeadline: "" });
  await expect(page.locator("[data-dates-said]").filter({ hasText: "Entries close" }), "a closing day is claimed that was not kept").toHaveCount(0);
  await openTerms();
  await expect(terms.getByLabel("Entries open")).toHaveValue(addDays(day, 2));
  await expect(terms.getByLabel("Entries close")).toHaveValue("");
});

walk("the day moved after the launch with Save dates: the last day, the words, the round and Home follow, and it says so", 49, async (w) => {
  const { page, a, today } = w;
  await prisma.event.update({ where: { id: a.id }, data: { status: "live", launchedAt: new Date() } });
  const [old, day] = [addDays(today, 9), addDays(today, 16)];
  await openDetails(page);
  await firstDay(page).fill(day);
  await expect(lastDay(page)).toHaveValue(day);
  await saveDates(page).click();
  await expect(page.locator("[data-dates-said]")).toContainText("Round 1 is now on", { timeout: 20_000 });
  await expect(saveDates(page), "saved, and the dates still read as not saved").toHaveCount(0);
  const kept = await days(a.id);
  expect(kept).toMatchObject({ startOn: day, endOn: day });
  expect(kept.dates, "the dates still name the old day").not.toMatch(dayNumber(old));
  expect((await prisma.stage.findFirstOrThrow({ where: { eventId: a.id }, select: { playedOn: true } })).playedOn, "the round was left on the old day").toBe(day);
  await shownEverywhere(w, kept);
});
