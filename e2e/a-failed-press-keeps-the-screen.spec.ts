import { test, expect, type BrowserContext, type Locator, type Page, type TestInfo } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, addDays, type Club } from "./rounds-fixture";
import { expectLaunched, statusCard } from "./end-early";
import { live } from "./live";
import { clubToday } from "../src/lib/domain/club-clock";
import { LAUNCH_WORDS } from "../src/lib/domain/launch-words";
import { OTHER_EVENT_WORDS } from "../src/lib/domain/shown-event";

/**
 * A SET-UP PRESS THAT FAILS KEEPS THE SCREEN AND WHAT WAS TYPED, AND SAYS WHY (18 Dec 2026, from the break hunt's attempts 15, 18, 28 to
 * 31, 42, 43, 46 and 52, and Enter in the name box, 11).
 *
 * Journey: set up an event. A secretary at the club, on a phone that loses its signal, in a browser signed out in another tab, or with an
 * event deleted on another device, presses Create, Save event, Publish, Manage or Delete. Each used to put "This screen didn't load" over
 * everything typed. Now the press is answered beside it, the same press works once the cause is put right, and it is never done twice.
 *
 * Every test makes its own club `zz-failedpress-*`, invented names and `@example.invalid` addresses, dropped in a `finally`.
 */

// A save on WebKit is not always seen through the service worker (docs/claude/e2e-traps.md), and one test here loses an answer on purpose.
test.use({ serviceWorkers: "block" });

const MARK = "zz-failedpress";

type EventRef = { id: string; name: string };
type World = { page: Page; context: BrowserContext; baseURL: string; info: TestInfo; club: Club; today: string; a: EventRef; b: EventRef };

async function readyEvent(club: Club, name: string, day: string): Promise<EventRef> {
  const { event } = await makeEvent(club, name, { status: "draft", stages: [{ playedOn: day }], players: 2, event: { startOn: day, endOn: day, dates: day } });
  return { id: event.id, name: event.name };
}

function walk(title: string, n: number, body: (w: World) => Promise<void>) {
  test(title, async ({ page, context, baseURL }, info) => {
    test.skip(info.project.name === "small-phone", "a phone and a desktop: nothing here is about a narrower one");
    test.setTimeout(150_000);
    const mark = `${MARK}-${info.project.name.replace(/[^a-z]/gi, "").toLowerCase()}-${n}x`;
    try {
      const club = await makeClub(mark);
      const { timeZone } = await prisma.organization.findUniqueOrThrow({ where: { id: club.orgId }, select: { timeZone: true } });
      const today = clubToday(timeZone);
      const b = await readyEvent(club, "Winter Cup", addDays(today, 30));
      const a = await readyEvent(club, "Autumn Medal", addDays(today, 9));
      await signIn(context, baseURL!, club, a.id);
      await body({ page, context, baseURL: baseURL!, info, club, today, a, b });
    } finally {
      await dropClub(mark);
    }
  });
}

const visible = (l: Locator) => l.locator("visible=true").first();
const firstDay = (page: Page) => page.getByLabel("Tournament dates, first day", { exact: true });
/** The event's name on Event details: the first text box of the card the dates are in. */
const nameBox = (page: Page) => page.locator("main .card").filter({ has: firstDay(page) }).locator("input.input").first();
const saveEvent = (page: Page) => page.getByRole("button", { name: "Save event", exact: true });
const saved = (page: Page) => page.getByRole("button", { name: "Saved", exact: true });
const newName = (page: Page) => page.getByLabel("Create a new tournament", { exact: true });
const shape = (page: Page) => page.getByLabel("How is it played?", { exact: true });
const createButton = (page: Page) => page.getByRole("button", { name: "Create tournament", exact: true });
const publishIn = (box: Locator) => box.getByRole("button", { name: LAUNCH_WORDS.act, exact: true });
/** One event's own row on the Events list. */
const row = (page: Page, e: EventRef) => page.locator("tr").filter({ hasText: e.name });

const formWords = (page: Page, says: string) => page.locator(".form-error").filter({ hasText: says });
const boxWords = (box: Locator) => box.locator('p[role="alert"]');

/** Said in words where it was pressed, and the screen it was pressed on is still there. */
async function saidAndKept(page: Page, words: Locator, what: string) {
  await expect(words, `${what}: nothing was said where it was pressed`).toBeVisible({ timeout: 25_000 });
  await expect(page.getByRole("heading", { name: "This screen didn’t load" }), `${what}: the whole screen was lost`).toHaveCount(0);
}

/** The Publish box says exactly this: a part of it would pass over "Not published" said twice, or in front of words that deny it. */
async function boxSaysExactly(page: Page, box: Locator, words: string) {
  await saidAndKept(page, boxWords(box), "Publish to players");
  await expect(boxWords(box)).toHaveText(words);
}

/** The phone has no signal from here: the app asks the browser, so the browser must say so too. */
async function loseSignal(page: Page, context: BrowserContext) {
  await context.setOffline(true);
  expect(await page.evaluate(() => navigator.onLine), "CONTROL: the browser does not say it is offline").toBe(false);
}

async function openDetails(page: Page) {
  await page.goto("/event");
  await live(firstDay(page));
}

/** The Events list, with the create form under it filled in as a person fills it. */
async function fillCreate(page: Page, name: string) {
  await page.goto("/tournaments");
  await live(shape(page));
  await newName(page).fill(name);
  await shape(page).selectOption({ label: "A single round" });
  await expect(createButton(page)).toBeEnabled();
}

async function openLaunchBox(page: Page, name: string): Promise<Locator> {
  await page.goto("/dashboard");
  const press = statusCard(page).getByRole("button", { name: LAUNCH_WORDS.act });
  await live(press);
  await press.click();
  const box = page.getByRole("dialog");
  await expect(box.locator("#launch-dialog-title")).toHaveText(`Publish “${name}” to players?`);
  return box;
}

/** Create worked: the secretary is on the new event's Entries. */
async function onItsEntries(page: Page) {
  await page.waitForURL(/\/registration/, { timeout: 60_000 });
  await expect(page.getByLabel("Player name", { exact: true }), "the new event's Entries did not open").toBeVisible({ timeout: 30_000 });
}

const howMany = (club: Club, name: string) => prisma.event.count({ where: { organizationId: club.orgId, name } });
const keptName = async (id: string) => (await prisma.event.findUniqueOrThrow({ where: { id }, select: { name: true } })).name;
const status = async (id: string) => (await prisma.event.findUniqueOrThrow({ where: { id }, select: { status: true } })).status;

test.afterAll(async () => {
  await prisma.$disconnect();
});

walk("no signal: Save event, Publish and Create say so, keep what was typed, and work when the signal is back", 28, async (w) => {
  const { page, context, club, a } = w;

  const corrected = `${club.mark} Autumn Medal (corrected)`;
  await openDetails(page);
  await nameBox(page).fill(corrected);
  await loseSignal(page, context);
  await saveEvent(page).click();
  await saidAndKept(page, formWords(page, "Not saved, because there is no signal."), "Save event");
  await expect(nameBox(page), "the name typed was lost").toHaveValue(corrected);
  expect(await keptName(a.id)).toBe(a.name);
  await context.setOffline(false);
  await saveEvent(page).click();
  await expect(saved(page), "the same press with the signal back did not save").toBeVisible({ timeout: 25_000 });
  expect(await keptName(a.id)).toBe(corrected);

  const box = await openLaunchBox(page, corrected);
  await loseSignal(page, context);
  await publishIn(box).click();
  await boxSaysExactly(page, box, "Not published, because there is no signal. Press it again when the signal is back.");
  expect(await status(a.id)).toBe("draft");
  await context.setOffline(false);
  await publishIn(box).click();
  await expect.poll(() => status(a.id), { timeout: 30_000, message: "the same press with the signal back did not publish" }).toBe("live");
  await expectLaunched(page);

  const fresh = `${club.mark} Spring Medal`;
  await fillCreate(page, fresh);
  await loseSignal(page, context);
  await createButton(page).click();
  await saidAndKept(page, formWords(page, "Not created, because there is no signal."), "Create tournament");
  await expect(newName(page), "the name typed was lost").toHaveValue(fresh);
  expect(await howMany(club, fresh)).toBe(0);
  await context.setOffline(false);
  await createButton(page).click();
  await onItsEntries(page);
  expect(await howMany(club, fresh)).toBe(1);
});

walk("the answer to Create is lost on the way back: it says it may have gone through, and pressing again makes no second event", 31, async (w) => {
  const { page, club } = w;
  const fresh = `${club.mark} Spring Medal`;
  await fillCreate(page, fresh);

  // The club stores the event and answers; the connection drops before the answer arrives. Once.
  let lost = 0;
  await page.route(/\/tournaments(?:\?.*)?$/, async (route) => {
    if (route.request().method() !== "POST" || lost > 0) return route.fallback();
    lost += 1;
    await route.fetch();
    await route.abort("connectionreset");
  });
  await createButton(page).click();
  await saidAndKept(page, formWords(page, "this may already have gone through"), "Create tournament");
  expect(lost, "CONTROL: no answer was lost").toBe(1);
  expect(await howMany(club, fresh), "CONTROL: the club did not store it, so nothing here was lost").toBe(1);
  await expect(newName(page), "the name typed was lost").toHaveValue(fresh);

  await createButton(page).click();
  await saidAndKept(page, formWords(page, "already uses that name"), "Create tournament, pressed again");
  expect(await howMany(club, fresh), "pressing Create again made the event twice").toBe(1);
});

walk("a publish on its way: nothing shuts the box, a lost answer is said in it, and pressing again says it is already published", 43, async (w) => {
  const { page, context, a } = w;
  const box = await openLaunchBox(page, a.name);

  // The club publishes it and answers; the signal goes before the answer arrives. Once.
  let stored = 0;
  let letGo = () => {};
  const held = new Promise<void>((resolve) => (letGo = resolve));
  await page.route(/\/dashboard(?:\?.*)?$/, async (route) => {
    if (route.request().method() !== "POST" || stored > 0) return route.fallback();
    await route.fetch();
    stored += 1;
    await held;
    await route.abort("connectionreset");
  });
  await publishIn(box).click();
  await expect.poll(() => stored, { timeout: 30_000, message: "CONTROL: the publish never reached the club" }).toBe(1);
  expect(await status(a.id), "CONTROL: the club did not store it, so nothing here was lost").toBe("live");

  await expect(box.getByRole("button", { name: "Cancel", exact: true }), "Cancel shuts the box while it is being published").toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(box, "Escape shut the box while it was being published").toBeVisible();
  await page.mouse.click(4, 4);
  await expect(box, "a press beside the box shut it while it was being published").toBeVisible();
  await box.locator(".launch-warnings a").first().click();
  await expect(box, "a link out shut the box while it was being published").toBeVisible();
  expect(new URL(page.url()).pathname, "a link out left while it was being published").toBe("/dashboard");

  await loseSignal(page, context);
  letGo();
  await boxSaysExactly(page, box, "No answer came back, so we cannot tell whether this went through. When the signal is back, check in another tab before you press it again.");

  await context.setOffline(false);
  await publishIn(box).click();
  await expect(boxWords(box)).toHaveText("This tournament has already been published to players, so there is nothing to publish.", { timeout: 25_000 });

  // CONTROL: the same press beside the box shuts it once nothing is on its way.
  await expect(box.getByRole("button", { name: "Cancel", exact: true }), "the press is answered and the box is still busy").toBeEnabled();
  await page.mouse.click(4, 4);
  await expect(box, "a press beside the box no longer shuts it").toHaveCount(0);
});

walk("signed out in another tab: Save event, Publish and Create say so, and the same Save works once signed in and back in the event", 42, async (w) => {
  // On the OLDER event: signing in forgets which event was open and lands on the newest, so this is the one that must be opened again.
  const { page, context, baseURL, club, a, b } = w;
  await signIn(context, baseURL, club, b.id);
  const corrected = `${club.mark} Winter Cup (corrected)`;
  const fresh = `${club.mark} Spring Medal`;
  const creating = await context.newPage();
  await fillCreate(creating, fresh);
  const publishing = await context.newPage();
  const box = await openLaunchBox(publishing, b.name);
  await page.bringToFront();
  await openDetails(page);
  await nameBox(page).fill(corrected);

  // As signing out does it (`destroySession`): the session, and which event was open.
  await context.clearCookies({ name: "ng_session" });
  await context.clearCookies({ name: "ng_active_event" });

  await saveEvent(page).click();
  await saidAndKept(page, formWords(page, "Not saved, because you are signed out."), "Save event");
  await expect(formWords(page, "signed out")).toContainText("Sign in again in another tab and open this event there, then come back here and press it again.");
  await expect(nameBox(page), "the name typed was lost").toHaveValue(corrected);
  expect(await keptName(b.id)).toBe(b.name);

  await creating.bringToFront();
  await createButton(creating).click();
  await saidAndKept(creating, formWords(creating, "Not created, because you are signed out."), "Create tournament");
  await expect(newName(creating), "the name typed was lost").toHaveValue(fresh);
  expect(await howMany(club, fresh)).toBe(0);

  await publishing.bringToFront();
  await publishIn(box).click();
  await boxSaysExactly(
    publishing,
    box,
    "Not published, because you are signed out. Sign in again in another tab and open this event there, then come back here and press it again.",
  );
  expect(await status(b.id)).toBe("draft");

  // Signed in again and nothing more: no event is open, the app lands on the newer one, and this screen's press is refused.
  await context.addCookies([{ name: "ng_session", value: club.session, url: baseURL }]);
  await page.bringToFront();
  await saveEvent(page).click();
  await saidAndKept(page, formWords(page, OTHER_EVENT_WORDS), "CONTROL: Save event with another event open");
  await expect(nameBox(page), "the name typed was lost").toHaveValue(corrected);
  expect(await keptName(b.id)).toBe(b.name);

  // The rest of what the words tell them to do: open this event in the other tab, come back, press again.
  const other = await context.newPage();
  await other.goto("/tournaments");
  const manage = visible(other.getByRole("button", { name: `Manage ${b.name}`, exact: true }));
  await live(manage);
  await manage.click();
  await other.waitForURL(/\/dashboard/, { timeout: 60_000 });
  await page.bringToFront();
  await saveEvent(page).click();
  await expect(saved(page), "signed in and back in this event, the same press did not save").toBeVisible({ timeout: 25_000 });
  expect(await keptName(b.id)).toBe(corrected);
  expect(await keptName(a.id), "the other event was changed").toBe(a.name);
});

walk("an event deleted on another device: Manage and Delete on its row say it has gone, and the list still works", 15, async (w) => {
  const { page, club, b, today } = w;
  const c = await readyEvent(club, "Captain's Day", addDays(today, 20));
  await page.goto("/tournaments");
  const manage = visible(page.getByRole("button", { name: `Manage ${b.name}`, exact: true }));
  await live(manage);
  await prisma.event.delete({ where: { id: b.id } });

  const said = (words: string) => row(page, b).locator('[role="alert"]').filter({ hasText: words });
  const gone = "The event has already been deleted, or you can no longer open it. Reload the screen to see what is there now.";
  await manage.click();
  await saidAndKept(page, said(gone), "Manage");
  await expect(said(gone)).toHaveText(gone);

  await visible(page.getByRole("button", { name: `Delete ${b.name}`, exact: true })).click();
  // The same words as Manage's, so this press's own question to the club is waited for.
  const asked = page.waitForResponse((r) => r.url().includes("/api/press-check"), { timeout: 25_000 });
  await visible(page.getByRole("button", { name: `Delete ${b.name} for good`, exact: true })).click();
  await asked;
  await saidAndKept(page, said(gone), "Delete");
  await expect(said(gone)).toHaveText(gone);

  // A delete that works is still taken to the list by the server: the helper passes Next's own redirect on.
  await visible(page.getByRole("button", { name: `Delete ${c.name}`, exact: true })).click();
  await visible(page.getByRole("button", { name: `Delete ${c.name} for good`, exact: true })).click();
  await expect(page.locator("[data-deleted-notice]")).toContainText(`“${c.name}” was deleted, with its 2 players`, { timeout: 30_000 });
  expect(await prisma.event.count({ where: { id: c.id } })).toBe(0);
});

walk("Escape shuts the Publish box, the keyboard stays inside it, and Enter in the name box creates", 46, async (w) => {
  const { page, info, club, a } = w;
  const box = await openLaunchBox(page, a.name);
  await expect(publishIn(box)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(box, "Escape left the Publish box open").toHaveCount(0);
  expect(await status(a.id), "Escape published it").toBe("draft");

  if (info.project.name === "desktop") {
    const press = statusCard(page).getByRole("button", { name: LAUNCH_WORDS.act });
    await press.focus();
    await page.keyboard.press("Enter");
    await expect(box.locator("#launch-dialog-title")).toBeVisible();
    const inside = () => box.evaluate((el) => el.contains(document.activeElement));
    await expect.poll(inside, { message: "the box opened and the keyboard was left on the screen behind it" }).toBe(true);
    // Round the whole box and one past its end: more than every link and button in it.
    const stops = await box.locator("a[href], button").count();
    for (let i = 1; i <= stops + 2; i += 1) {
      await page.keyboard.press("Tab");
      expect(await inside(), `Tab ${i} went to the screen behind the box`).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(press, "the keyboard did not come back to the press that opened the box").toBeFocused();
  }

  const fresh = `${club.mark} Spring Medal`;
  await page.goto("/tournaments");
  await live(shape(page));
  // Every time the form asks the server to make this event. The server refuses a half-filled one too, so counting events alone
  // passes while Enter sends what the button will not: the count of ASKS, read at the end, is what tells them apart.
  let asked = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && "next-action" in r.headers() && (r.postData() ?? "").includes(fresh)) asked += 1;
  });
  // The form opens on a single round; half-filled is now a form put back to "Choose…".
  await shape(page).selectOption("");
  await newName(page).fill(fresh);
  await newName(page).press("Enter");
  await expect(page.getByText("Say how it's played"), "Enter on a half-filled form did not leave its reason standing").toBeVisible();
  await expect(createButton(page)).toBeDisabled();
  await shape(page).selectOption({ label: "A single round" });
  expect(await howMany(club, fresh), "a half-filled form made an event").toBe(0);
  // An Enter that only finishes a word being composed (an accent, Japanese) is the keyboard's, not a Create.
  const half = `${club.mark} Spring Me`;
  await newName(page).fill(half);
  await newName(page).dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await newName(page).fill(fresh);
  await newName(page).press("Enter");
  await onItsEntries(page);
  expect(await howMany(club, fresh), "the event was not made under the name finished").toBe(1);
  expect(await howMany(club, half), "Enter that only finished a word made an event").toBe(0);
  expect(asked, "Enter sent the half-filled form to the server, or the finished one twice").toBe(1);
});
