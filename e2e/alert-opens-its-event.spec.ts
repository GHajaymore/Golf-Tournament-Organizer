import { randomBytes, scryptSync } from "node:crypto";
import { test, expect, closeAll, type Browser, type BrowserContext, type Page, type TestInfo } from "./coverage";
import { SHOWN_EVENT_ATTRIBUTE } from "../src/lib/domain/shown-event";
import { alertAddress, type AlertKind } from "./alert-address";
import { landingSettled } from "./landing-settled";
import { watchPageErrors } from "./page-errors";
import { CARD_PARS, dayIn, dropClub, guestPass, makeClub, makeEvent, memberSession, prisma, signInWith } from "./rounds-fixture";

/**
 * AN ALERT OPENS THE EVENT IT IS ABOUT (W4, 18 Dec 2026).
 *
 * A player is in two live events today, A (the Storm Cup) and B (the Harbour Medal), with B open on the phone. An alert
 * arrives about A, and they tap it:
 *
 *   each of the five alerts          A opens, and is still the open event on the next screen;
 *   "play is suspended"              and the screen says so: over B it would say nothing, and they would play on;
 *   somebody since taken out of A    is told so in words, is not shown A, and still has B;
 *   holes typed on B, not yet sent   are still on the phone when they come back to B, and reach the club;
 *   a guest on their player link     A opens, also on a phone signed in to B by somebody who chose to look at B;
 *   somebody signed out              logs in, and A opens;
 *   a guest of B only                is told this phone is not in A, and B is a press away.
 *
 * The address is the one the app's own sender puts in the notice (`alert-address.ts`); CI has no push service, so the tap
 * itself is `page.goto`, which is what `public/sw.js` does with it. A real phone is one check by hand before launch.
 *
 * Each test makes its own throwaway club: invented names, `@example.invalid`, dropped in a `finally`.
 */

const ALERTS: { kind: AlertKind; says: string }[] = [
  { kind: "suspended", says: "play is suspended" },
  { kind: "tee-time", says: "your tee time is set" },
  { kind: "taken-back", says: "your tee time is being changed" },
  { kind: "round-moved", says: "your round has moved" },
  { kind: "line-up", says: "your match is set" },
];

/** Any plain way of saying "you are not in that event any more". The sentence itself is the builder's. */
const NOT_IN_IT =
  /no longer (in|part of|entered|playing|have)|not (in|part of|entered in|playing in) (this|that|the) (event|tournament)|taken (out|off)|removed from|(can.t|cannot|can not|could not) (be )?open|(don.t|do not) have access/i;

const START = CARD_PARS.slice(0, 5);
const SIXTH = CARD_PARS[5] + 1;

type Ev = { id: string; name: string; stageId: string; playerId: string };

/** A club with no event yet, and a phone nobody has used. */
async function newPhone(browser: Browser, baseURL: string, testInfo: TestInfo) {
  const mark = `zz-alertopens-${randomBytes(3).toString("hex")}`;
  const phone = `https://push.example.invalid/${mark}`;
  const ctx: BrowserContext = await browser.newContext({
    ...testInfo.project.use,
    baseURL,
    // A save the worker sends never meets `page.route` (e2e-traps.md), and the worker's part here is only to open the address.
    serviceWorkers: "block",
    storageState: { cookies: [], origins: [] },
  });
  const done = async () => {
    await closeAll(ctx);
    await prisma.pushSubscription.deleteMany({ where: { endpoint: phone } });
    await dropClub(mark);
  };
  try {
    const club = await makeClub(mark, { timeZone: "UTC" });
    const live = async (name: string): Promise<Ev> => {
      const made = await makeEvent(club, name, {
        status: "live",
        stages: [{ scoringBasis: "gross", playedOn: dayIn("UTC") }],
        players: 1,
        event: { launchedAt: new Date(), scoreEntryBy: "players", scoreEntryWindow: "during" },
      });
      return { id: made.event.id, name: made.event.name, stageId: made.stages[0].id, playerId: made.players[0].id };
    };
    return { mark, phone, ctx, club, live, done };
  } catch (e) {
    await done();
    throw e;
  }
}

/** One player, two live events at one club, B open on their phone, notices on. */
async function phoneInTwoEvents(browser: Browser, baseURL: string, testInfo: TestInfo, errors: string[]) {
  const { phone, ctx, club, live, done } = await newPhone(browser, baseURL, testInfo);
  try {
    const a = await live("Storm Cup");
    const b = await live("Harbour Medal");
    const me = await prisma.player.findUniqueOrThrow({ where: { id: b.playerId } });
    const { session } = await memberSession(b.id, me.email!, me.name);
    await prisma.account.create({ data: { eventId: a.id, name: me.name, email: me.email!, role: "player" } });
    await prisma.pushSubscription.create({ data: { endpoint: phone, email: me.email!, p256dh: "zz-p256dh", auth: "zz-auth" } });

    // The organizer's own press sends "play is suspended", so the sender is given the organizer's cookies for A.
    const organizer = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    await signInWith(organizer, baseURL, club.session, a.id);
    const cookies = Object.fromEntries((await organizer.cookies()).map((c) => [c.name, c.value]));
    await closeAll(organizer);

    await signInWith(ctx, baseURL, session, b.id);
    const page = await ctx.newPage();
    watchPageErrors(page, errors, "the player");
    const alertAboutA = (kind: AlertKind) =>
      alertAddress(kind, { eventId: a.id, stageId: a.stageId, playerId: a.playerId, eventName: a.name, cookies }, phone);
    return { a, b, email: me.email!, page, alertAboutA, done };
  } catch (e) {
    await done();
    throw e;
  }
}

/** The player app says which event every screen of it is showing. */
const app = (page: Page) => page.locator("#player-theme");
const shows = (page: Page, e: Ev, why: string) => expect(app(page), why).toHaveAttribute(SHOWN_EVENT_ATTRIBUTE, e.id, { timeout: 30_000 });
/** Today's own content is drawn: its heading names the round ("Round 1", or "Stroke Play"). The event's id above is on the frame, which can be there first. */
const todayDrawn = (page: Page) => page.getByRole("heading", { level: 1, name: /Round|Stroke Play/ }).first();
const stopped = (page: Page) => page.getByRole("alert").filter({ hasText: "Play is suspended" });

/** Tap the notice: what the service worker does with the address it was sent. */
async function tap(page: Page, address: string, baseURL: string) {
  expect(new URL(address, baseURL).origin, `the alert's address "${address}" leaves this site`).toBe(new URL(baseURL).origin);
  await page.goto(address);
}

/** To another of their events, by the strip at the top of every player screen. */
async function switchTo(page: Page, e: Ev) {
  const strip = page.getByRole("navigation", { name: "Tournament" });
  const button = strip.getByRole("button", { name: e.name });
  await strip.locator("summary").click();
  await expect(button, `the switcher does not offer ${e.name}`).toBeVisible();
  await button.click();
  await shows(page, e, `the switcher did not open ${e.name}`);
}

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "an alert is tapped on a phone, and where it opens is the same at every width");
  test.setTimeout(150_000);
});

for (const { kind, says } of ALERTS) {
  test(`"${says}" opens the event it is about, not the one the phone has open`, async ({ browser, baseURL }, testInfo) => {
    const errors: string[] = [];
    const { a, b, page, alertAboutA, done } = await phoneInTwoEvents(browser, baseURL!, testInfo, errors);
    try {
      const address = await alertAboutA(kind);
      await page.goto("/me");
      await shows(page, b, "CONTROL: the phone should have B open before the alert is tapped");
      await expect(todayDrawn(page), "CONTROL: B's Today did not draw its round").toBeVisible({ timeout: 30_000 });
      await expect(stopped(page), "CONTROL: play is not suspended in B").toHaveCount(0);

      await tap(page, address, baseURL!);
      await shows(page, a, `the alert about ${a.name} (address "${address}") opened another event`);
      await expect(page.getByRole("navigation", { name: "Tournament" }).locator("summary"), "the screen does not name the alert's event").toContainText(a.name);
      if (kind === "suspended") await expect(stopped(page), "the player is not told that play is suspended").toBeVisible();

      // Opened, not only shown: the next screen is A's too.
      await page.goto("/me/board");
      await shows(page, a, "the board after the alert is another event's");
      expect(errors, errors.join("\n")).toEqual([]);
    } finally {
      await done();
    }
  });
}

test("somebody since taken out of the event is told so in words, and keeps the event they are in", async ({ browser, baseURL }, testInfo) => {
  const errors: string[] = [];
  const { a, b, email, page, alertAboutA, done } = await phoneInTwoEvents(browser, baseURL!, testInfo, errors);
  try {
    const address = await alertAboutA("suspended");
    // Taken out after the alert was sent: the entry and the access it gave, as `removePlayer` and `revokePlayerAccount` leave it.
    await prisma.account.deleteMany({ where: { eventId: a.id, email } });
    await prisma.player.delete({ where: { id: a.playerId } });

    await page.goto("/me");
    await shows(page, b, "CONTROL: the phone should have B open before the alert is tapped");
    await expect(todayDrawn(page), "CONTROL: B's Today did not draw its round").toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(NOT_IN_IT), "CONTROL: these words are on B's own screen, so finding them would prove nothing").toHaveCount(0);

    await tap(page, address, baseURL!);
    await expect(page.getByText(NOT_IN_IT).first(), `the alert (address "${address}") opened with no word that they are not in that event`).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(`#player-theme[${SHOWN_EVENT_ATTRIBUTE}="${a.id}"]`), "an event they were taken out of was opened to them").toHaveCount(0);

    await page.goto("/me");
    await shows(page, b, "being refused A cost them the event they are in");
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await done();
  }
});

test("a guest's alert opens the event of their player link, also on a phone signed in to another", async ({ browser, baseURL }, testInfo) => {
  const errors: string[] = [];
  const { mark, phone, ctx, live, done } = await newPhone(browser, baseURL!, testInfo);
  try {
    const a = await live("Storm Cup");
    const b = await live("Harbour Medal");
    const link = await guestPass(a.id, a.playerId);
    await prisma.playerPassPush.create({ data: { passId: link.passId, passVersion: link.version, endpoint: phone, p256dh: "zz-p256dh", auth: "zz-auth" } });
    const address = await alertAddress("tee-time", { eventId: a.id, stageId: a.stageId, playerId: a.playerId, eventName: a.name, cookies: {} }, phone);

    // The link and nothing else.
    await ctx.addCookies([{ name: "ng_guest", value: link.cookie, url: baseURL! }]);
    const page = await ctx.newPage();
    watchPageErrors(page, errors, "the guest");
    await tap(page, address, baseURL!);
    await shows(page, a, `the guest's alert about ${a.name} (address "${address}") opened something else`);

    // The same phone, signed in as somebody who plays in B and chose to look at B.
    const { session } = await memberSession(b.id, `${mark}-p0@example.invalid`, "Esme Fairholt");
    await signInWith(ctx, baseURL!, session, b.id);
    await ctx.addCookies([{ name: "ng_player_view", value: "account", url: baseURL! }]);
    await page.goto("/me");
    await shows(page, b, "CONTROL: the phone should have B open before the alert is tapped");
    await tap(page, address, baseURL!);
    await shows(page, a, `the guest's alert about ${a.name} (address "${address}") opened the account's event`);
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await done();
  }
});

test("somebody signed out logs in, and lands on the event the alert is about", async ({ browser, baseURL }, testInfo) => {
  const errors: string[] = [];
  const { mark, phone, ctx, live, done } = await newPhone(browser, baseURL!, testInfo);
  try {
    const a = await live("Storm Cup");
    const email = `${mark}-p0@example.invalid`;
    const password = "seven-Iron-into-the-wind";
    // The app's own stored shape (`hashPassword` in lib/auth.ts): "salt:hash", scrypt, hex.
    const salt = randomBytes(16).toString("hex");
    await prisma.user.create({ data: { email, name: "Esme Fairholt", password: `${salt}:${scryptSync(password, salt, 64).toString("hex")}`, emailVerifiedAt: new Date() } });
    await prisma.account.create({ data: { eventId: a.id, name: "Esme Fairholt", email, role: "player" } });
    await prisma.pushSubscription.create({ data: { endpoint: phone, email, p256dh: "zz-p256dh", auth: "zz-auth" } });
    const address = await alertAddress("tee-time", { eventId: a.id, stageId: a.stageId, playerId: a.playerId, eventName: a.name, cookies: {} }, phone);

    const page = await ctx.newPage();
    watchPageErrors(page, errors, "the player, signed out");
    await tap(page, address, baseURL!);
    await landingSettled(page);
    expect(new URL(page.url()).pathname, "CONTROL: nobody is signed in, so this should be the front door").toBe("/");
    await page.getByRole("tab", { name: "Log in", exact: true }).locator("visible=true").first().click();
    await page.locator("#login-email").locator("visible=true").first().fill(email);
    await page.getByPlaceholder("Your password").locator("visible=true").first().fill(password);
    await page.getByRole("button", { name: "Log in", exact: true }).locator("visible=true").first().click();

    // By itself, through the picker: nothing here presses anything to help it.
    await page.waitForURL((u) => u.pathname === "/me", { timeout: 45_000 });
    await shows(page, a, `logging in on the way to ${a.name} (address "${address}") opened something else`);
    const open = (await ctx.cookies()).find((c) => c.name === "ng_active_event")?.value ?? "";
    expect(open.split(".")[0], "the event is on the screen and was never made the open one: the alert's address was not answered").toBe(a.id);
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await done();
  }
});

test("a phone holding a player link to another event is told so, and its own event is a press away", async ({ browser, baseURL }, testInfo) => {
  const errors: string[] = [];
  const { mark, phone, ctx, live, done } = await newPhone(browser, baseURL!, testInfo);
  try {
    const a = await live("Storm Cup");
    const b = await live("Harbour Medal");
    // The alert was sent to somebody who plays in A and has since signed out of this phone.
    await prisma.pushSubscription.create({ data: { endpoint: phone, email: `${mark}-p0@example.invalid`, p256dh: "zz-p256dh", auth: "zz-auth" } });
    const address = await alertAddress("tee-time", { eventId: a.id, stageId: a.stageId, playerId: a.playerId, eventName: a.name, cookies: {} }, phone);
    const link = await guestPass(b.id, b.playerId);
    await ctx.addCookies([{ name: "ng_guest", value: link.cookie, url: baseURL! }]);

    const page = await ctx.newPage();
    watchPageErrors(page, errors, "the guest of B");
    await tap(page, address, baseURL!);
    await expect(page.getByText("This phone is not in that event."), `the alert (address "${address}") opened with no word that this phone is not in it`).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(a.name), "a phone that is not in the event was told its name").toHaveCount(0);
    await expect(page.getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Go to Today", exact: true }).click();
    await shows(page, b, "the guest's own event is not what Today opened");
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await done();
  }
});

/** "switcher" is the way there is today and holds already; "alert" is the same journey by the alert. */
for (const by of ["switcher", "alert"] as const) {
  test(`holes typed on B and not yet sent are still there after going to A by the ${by}`, async ({ browser, baseURL }, testInfo) => {
    // A save that cannot get out is this test's own doing, so what the page says of it is not collected as an error.
    const { a, b, page, alertAboutA, done } = await phoneInTwoEvents(browser, baseURL!, testInfo, []);
    try {
      const where = { stageId: b.stageId, playerId: b.playerId };
      await prisma.scorecard.create({
        data: {
          eventId: b.id,
          ...where,
          strokes: JSON.stringify(Array.from({ length: 18 }, (_, i) => START[i] ?? null)),
          pickUpMarks: JSON.stringify(Array.from({ length: 18 }, (_, i) => (i < START.length ? false : null))),
          status: "entered",
        },
      });
      const stored = async () => (JSON.parse((await prisma.scorecard.findFirstOrThrow({ where })).strokes) as (number | null)[]).slice(0, 6);
      const onThePhone = () =>
        page.evaluate((stage) => Object.keys(window.localStorage).filter((k) => k.startsWith("tourneyhq:pending-card:") && k.includes(stage)).length, b.stageId);
      const chip = (hole: number) => page.getByRole("button", { name: new RegExp(`^Hole ${hole},`) });
      const address = await alertAboutA("tee-time");

      // No signal for the card: hole 6 is typed on B and cannot get out.
      let tried = 0;
      await page.route("**/me/card**", async (route) => {
        if (route.request().method() !== "POST") return route.fallback();
        tried += 1;
        await route.abort("internetdisconnected");
      });
      await page.goto("/me/card");
      await shows(page, b, "CONTROL: the card open should be B's");
      await expect(chip(5)).toHaveAccessibleName(/complete/, { timeout: 30_000 });
      const key = page.getByRole("group", { name: "Score for hole 6", exact: true }).getByRole("button", { name: new RegExp(`^${SIXTH}\\s*\\D`) });
      await expect(key, "the pad for hole 6 is not drawn").toBeVisible({ timeout: 20_000 });
      await expect(key, "the pad for hole 6 is still holding taps").not.toHaveAttribute("aria-disabled", "true", { timeout: 20_000 });
      await key.click();
      await expect.poll(() => tried, { message: "hole 6 was never sent, so nothing was held back", timeout: 20_000 }).toBeGreaterThan(0);
      await expect.poll(onThePhone, { message: "the phone kept no copy of hole 6", timeout: 20_000 }).toBe(1);
      expect(await stored(), "CONTROL: the club already has hole 6, so nothing was held back").toEqual([...START, null]);

      // To A, and back to B. Soft on the landing, so a wrong event does not hide what became of the holes.
      if (by === "alert") {
        await tap(page, address, baseURL!);
        await expect(app(page)).toBeVisible({ timeout: 30_000 });
        await expect.soft(app(page), `the alert about ${a.name} (address "${address}") opened another event`).toHaveAttribute(SHOWN_EVENT_ATTRIBUTE, a.id);
      } else {
        await page.goto("/me");
        await shows(page, b, "Today should be B's");
        await switchTo(page, a);
      }
      expect(await onThePhone(), "opening A threw away the hole kept for B").toBe(1);
      if ((await app(page).getAttribute(SHOWN_EVENT_ATTRIBUTE)) !== b.id) await switchTo(page, b);

      await page.goto("/me/card");
      await shows(page, b, "the card should be B's again");
      await expect(chip(6), "hole 6 is gone from B's card").toHaveAccessibleName(/complete/, { timeout: 30_000 });

      // Signal again: it reaches the club, on B's card and nowhere else.
      await page.unroute("**/me/card**");
      await page.reload();
      await expect.poll(stored, { message: "hole 6 never reached the club", timeout: 30_000 }).toEqual([...START, SIXTH]);
      expect(await prisma.scorecard.count({ where: { eventId: a.id } }), "B's hole was stored on a card in A").toBe(0);
    } finally {
      await done();
    }
  });
}
