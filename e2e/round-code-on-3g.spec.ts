import { test, expect, type Page, type BrowserContext } from "./coverage";
import { PrismaClient } from "@prisma/client";

/**
 * A ROUND CODE ON A SLOW 3G CONNECTION, TIMED FROM A COLD /play TO A CARD THAT TAKES A SCORE
 * (2026-10-25).
 *
 * The honest card's third promise, and the testing panel's number: a round code opens a card
 * within two seconds on 3G. Every other spec opens a card next door to the server, where the whole
 * page is there in a few hundred milliseconds; on the first tee it comes down one bar of signal.
 * This throttles the browser's own network to slow 3G as Chrome's DevTools define it — 400 kbit/s
 * each way, 400 ms of latency on every request — and times the round code the way a player meets
 * it, from the moment the link is opened:
 *
 *   the code page, cold                 → the box is on screen, and Continue can be pressed
 *   Continue                            → the field's names are on screen
 *   their own name tapped               → the card is on screen, and its pad can be TAPPED
 *                                         (a pad drawn before its script is a picture of one —
 *                                         `usePageIsLive` keeps it disabled until it works)
 *
 * TWO PLAYERS, because the two are different requests:
 *
 *   - THE QUICK THUMB types the code the instant the box is drawn. On this connection the page's
 *     script is seconds behind its picture, so Continue is pressed before it. Until 2026-10-25
 *     Continue could not be pressed until the whole script was in — 7.8 s on this throttle,
 *     measured — so this is the case that was slow. Asserted: Continue is pressable the moment the
 *     box is drawn, within two seconds of opening the link, and the press is TAKEN (the button
 *     says it is busy) and held until the page is live (`HeldBeforeLoad`); the whole flow is
 *     printed, with what it could not get under, and held to a ceiling so it cannot creep back.
 *   - A THUMB AT A HUMAN PACE — a key every 300 ms, a second and a half to find their name. This
 *     is the measurement that chose holding the press over a plain post: posting the plain way got
 *     the names on screen sooner and the pad that takes a score 2 s LATER, because each new page
 *     starts the half-fetched scripts and fonts again.
 *   - THE PLAYER WHO READ THE CODE OFF THE SHEET first, by which time the page is live. Asserted,
 *     as before: under two seconds from the tap on their name to a pad that takes a score.
 *
 * Each prints its figures and what came down the wire, so a run says where the time went rather
 * than only whether there was too much of it.
 *
 * WHAT IT CANNOT SEE: a real phone's CPU (Playwright's Chromium on a desktop parses the script in a
 * fraction of a phone's time, so this is the network's share of the wait and no more), a radio
 * that has to wake up, packet loss, and HTTP/2's priorities — DevTools' throttle shares the line
 * between every request alike, so the style sheet waits behind the scripts here as it would not on
 * Vercel. And the fonts: a Windows build hints none, so on this machine they are found late; on
 * Linux (CI, production) they are hinted and start early. Chromium only: the throttle is the
 * DevTools protocol's.
 *
 * Its own club, tournament, round and two invented players, deleted afterwards.
 */

const prisma = new PrismaClient();
const MARK = "zz-roundcode-3g";
const ALPHABET = "ABCDEFGHJKMNPQRTWXYZ2346789";
const randomCode = () => "ZZ" + Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join("");
const CODE = randomCode();
const NAMES = ["Juniper Ashgrove", "Orrin Fellwater"];
const ids = { org: "", event: "" };

/** Slow 3G, as Chrome's DevTools preset has it: 400 kbit/s each way, 400 ms a request. */
const SLOW_3G = { offline: false, latency: 400, downloadThroughput: (400 * 1000) / 8, uploadThroughput: (400 * 1000) / 8 };
/** The panel's number. */
const TARGET_MS = 2_000;
/**
 * THE QUICK THUMB'S WHOLE FLOW, held as a ceiling rather than the target, because the target is not
 * reachable on this throttle by any page that needs a script to take a score: the framework alone
 * is about 104 KB compressed, two seconds of this line before a byte of the app, and the fonts are
 * another 105 KB beside it. Measured on 2026-10-25 (Windows build) for a quick thumb, from opening
 * the link: before, Continue pressable 8.3 s and the pad 10.6 s; with plain posts for a press made
 * before the script, the names at 3.3 s but the pad at 10.3 s (each post a new page, starting the
 * half-fetched scripts and fonts again); with the press HELD, Continue 1.9 s and the pad 8.3 s.
 * Lower this when the run says it can come down.
 */
const QUICK_CEILING_MS = 10_000;

test.beforeAll(async () => {
  const org = await prisma.organization.create({ data: { name: `${MARK} society`, kind: "society" } });
  ids.org = org.id;
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${MARK} Spring Medal`,
      status: "live",
      shape: "single",
      format: "stroke",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${MARK}-${CODE}`,
      customPars: JSON.stringify([4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5]),
      customYards: JSON.stringify(new Array(18).fill(360)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      playerAccess: "code",
      scoreEntryBy: "players",
      scoreEntryWindow: "during",
      scoreApproval: "staff",
    },
  });
  ids.event = event.id;
  await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross", holes: 18, accessCode: CODE },
  });
  const flight = await prisma.group.create({ data: { eventId: event.id, name: `${MARK} flight`, position: 0 } });
  for (const [i, name] of NAMES.entries()) {
    await prisma.player.create({
      data: { eventId: event.id, groupId: flight.id, name, email: `${MARK}-${i}@example.invalid`, status: "confirmed", seed: i + 1, handicap: 0 },
    });
  }
});

test.afterAll(async () => {
  try {
    if (ids.event) await prisma.event.deleteMany({ where: { id: ids.event } });
    if (ids.org) await prisma.organization.deleteMany({ where: { id: ids.org } });
  } finally {
    await prisma.$disconnect();
  }
});

/** Bytes that came down the wire, by kind, from the moment it is called. */
async function onSlow3G(context: BrowserContext, page: Page) {
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: false });
  await cdp.send("Network.emulateNetworkConditions", SLOW_3G);
  const kind = new Map<string, string>();
  const bytes = new Map<string, number>();
  cdp.on("Network.responseReceived", (e) => kind.set(e.requestId, e.type));
  cdp.on("Network.loadingFinished", (e) => bytes.set(e.requestId, e.encodedDataLength));
  return {
    weighed: () => {
      const w: Record<string, number> = {};
      for (const [id, n] of bytes) w[kind.get(id) ?? "Other"] = (w[kind.get(id) ?? "Other"] ?? 0) + n;
      return w;
    },
    reset: () => {
      kind.clear();
      bytes.clear();
    },
  };
}

const kb = (n: number) => `${Math.round(n / 1024)} KB`;
const wire = (w: Record<string, number>) => Object.entries(w).map(([k, n]) => `${k} ${kb(n)}`).join(", ");

/** Whether React has taken this box over yet — the page's script has arrived and is running. */
const isLive = (page: Page) =>
  page.evaluate(() => {
    const box = document.getElementById("play-round-code");
    return !!box && Object.keys(box).some((k) => k.startsWith("__reactFiber$"));
  });

/**
 * WHEN THE CARD WAS DRAWN, AND WHEN ITS PAD WOKE, on the clock and not on Playwright's step (2026-12-27). An `expect` looks
 * at 100, 350, 850, 1,350, 1,850 and 2,350 ms, so every figure this file printed was one of those: a card there at 1,860 is
 * written down as 2,350 and fails a limit of 2,000 (it stands at 1,724 to 1,766, 15 runs). The page looks at every frame instead. Started BEFORE the press it
 * times; the time is the page's `Date.now()`, and the browser is on this machine, so it is the same clock as the test's.
 */
const cardAndPad = (page: Page) =>
  Promise.all([
    page.waitForFunction(() => {
      const box = document.querySelector('[aria-label="Strokes on hole 1"]');
      return box && box.getClientRects().length > 0 ? Date.now() : 0;
    }, null, { polling: "raf", timeout: 60_000 }).then((h) => h.jsonValue()),
    page.waitForFunction(() => {
      const pad = document.querySelector(".sc-pad button:not(:disabled)");
      return pad && pad.getClientRects().length > 0 ? Date.now() : 0;
    }, null, { polling: "raf", timeout: 60_000 }).then((h) => h.jsonValue()),
  ]);

async function phone(browser: import("@playwright/test").Browser, baseURL: string | undefined, testInfo: import("@playwright/test").TestInfo) {
  const u = testInfo.project.use;
  return browser.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
    viewport: u.viewport ?? { width: 393, height: 851 },
    userAgent: u.userAgent,
    isMobile: true,
    hasTouch: true,
  });
}

test.describe("a round code on slow 3G", () => {
  test.beforeEach(async ({ browserName }, testInfo) => {
    test.skip(browserName !== "chromium", "the slow-3G throttle is Chromium's DevTools protocol");
    test.skip(testInfo.project.name !== "phone", "timed once, as the phone that has to carry it");
    test.setTimeout(180_000);
  });

  test("the quick thumb: Continue works the moment the box is drawn, and the whole flow is timed", async ({ browser, baseURL }, testInfo) => {
    const context = await phone(browser, baseURL, testInfo);
    try {
      const page = await context.newPage();
      const net = await onSlow3G(context, page);

      // Nothing of the app is on this phone yet.
      const opened = Date.now();
      await page.goto("/play", { waitUntil: "commit" });
      const box = page.getByLabel("Your code");
      await expect(box).toBeVisible({ timeout: 60_000 });
      const drawn = Date.now() - opened;
      await box.pressSequentially(CODE);
      const go = page.getByRole("button", { name: "Continue" });
      await expect(go).toBeEnabled({ timeout: 60_000 });
      const pressable = Date.now() - opened;
      // CONTROL: this IS the case that was slow — the page's script had not arrived when the
      // button could be pressed. Were it live already, this test would be timing the other path.
      const liveAtPress = await isLive(page);

      await go.click();
      // The press was TAKEN, not dropped: the button says it is busy until the page can act on it.
      const taken = liveAtPress || (await go.getAttribute("aria-busy", { timeout: 2_000 }).catch(() => null)) === "true";
      const me = page.getByRole("button", { name: NAMES[0], exact: true });
      await expect(me).toBeVisible({ timeout: 60_000 });
      const names = Date.now() - opened;

      await me.click();
      // The one confirmation (2026-11-04): drawn on the phone, no trip to the server.
      const seen = cardAndPad(page);
      await page.getByRole("button", { name: "Yes, that's right" }).click();
      const [cardAt, padAt] = await seen;
      const card = cardAt - opened;
      const ready = padAt - opened;
      await expect(page.getByLabel("Strokes on hole 1")).toBeVisible();
      await expect(page.getByRole("button", { name: /Par$/ }).first()).toBeEnabled();
      const w = net.weighed();

      console.log(
        `[3g quick thumb] from opening /play: box drawn ${drawn} ms, Continue pressable ${pressable} ms ` +
          `(page live then: ${liveAtPress ? "yes" : "no"}) · names on screen ${names} ms · card drawn ${card} ms · ` +
          `pad takes a score ${ready} ms (target ${TARGET_MS} ms: ${ready < TARGET_MS ? "met" : `not met by ${ready - TARGET_MS} ms`}) · ` +
          `the whole flow brought down ${wire(w)}`,
      );
      // CONTROL: the throttle was on. A page over 400 ms of latency cannot be drawn in less.
      expect(drawn, "the code page was drawn faster than one slow-3G round trip, so the throttle was not on").toBeGreaterThan(SLOW_3G.latency);
      expect(liveAtPress, "the page's script was already running when Continue could be pressed, so the press before it was not timed").toBe(false);
      expect(taken, "Continue pressed before the page was live said nothing: the press looked dropped").toBe(true);
      // THE CODE PAGE'S OWN PROMISE: pressable when it is drawn, not when its script arrives.
      expect(pressable - drawn, `Continue woke ${pressable - drawn} ms after the box was drawn`).toBeLessThan(500);
      expect(pressable, `Continue could be pressed only ${pressable} ms after the link was opened`).toBeLessThan(TARGET_MS + 500);
      expect(ready, `a quick thumb waited ${ready} ms from opening /play for a pad that takes a score`).toBeLessThan(QUICK_CEILING_MS);
    } finally {
      await context.close();
    }
  });

  test("a thumb at a human pace: a key every 300 ms, a second and a half to find their name", async ({ browser, baseURL }, testInfo) => {
    const context = await phone(browser, baseURL, testInfo);
    try {
      const page = await context.newPage();
      await onSlow3G(context, page);
      const opened = Date.now();
      await page.goto("/play", { waitUntil: "commit" });
      const box = page.getByLabel("Your code");
      await expect(box).toBeVisible({ timeout: 60_000 });
      const drawn = Date.now() - opened;
      await box.pressSequentially(CODE, { delay: 300 });
      const go = page.getByRole("button", { name: "Continue" });
      await expect(go).toBeEnabled({ timeout: 60_000 });
      const pressed = Date.now() - opened;
      const liveAtPress = await isLive(page);
      await go.click();
      const me = page.getByRole("button", { name: NAMES[0], exact: true });
      await expect(me).toBeVisible({ timeout: 60_000 });
      const names = Date.now() - opened;
      await page.waitForTimeout(1_500);
      const tapped = Date.now() - opened;
      await me.click();
      const seen = cardAndPad(page);
      await page.getByRole("button", { name: "Yes, that's right" }).click();
      const [cardAt, padAt] = await seen;
      const card = cardAt - opened;
      const ready = padAt - opened;
      await expect(page.getByLabel("Strokes on hole 1")).toBeVisible();
      await expect(page.getByRole("button", { name: /Par$/ }).first()).toBeEnabled();
      console.log(
        `[3g human pace] from opening /play: box drawn ${drawn} ms, Continue pressed ${pressed} ms (page live then: ${liveAtPress ? "yes" : "no"}) · ` +
          `names ${names} ms · name tapped ${tapped} ms · card drawn ${card} ms · pad takes a score ${ready} ms — ` +
          `the player waited ${ready - tapped} ms after their name and ${names - pressed} ms after Continue`,
      );
      expect(drawn, "the throttle was not on").toBeGreaterThan(SLOW_3G.latency);
      expect(ready, `a player at a human pace waited until ${ready} ms for a pad that takes a score`).toBeLessThan(QUICK_CEILING_MS + 3_000);
    } finally {
      await context.close();
    }
  });

  test("the player who read the code first: from their name to a pad that takes a score within two seconds", async ({ browser, baseURL }, testInfo) => {
    const context = await phone(browser, baseURL, testInfo);
    try {
      const page = await context.newPage();
      const net = await onSlow3G(context, page);

      const opened = Date.now();
      await page.goto("/play", { waitUntil: "commit" });
      const box = page.getByLabel("Your code");
      await expect(box).toBeVisible({ timeout: 60_000 });
      const drawn = Date.now() - opened;
      // Reading the code off the sheet: by the time they type, the page is live.
      await expect.poll(() => isLive(page), { timeout: 60_000 }).toBe(true);
      const live = Date.now() - opened;
      // At a thumb's pace, as in the test above (2026-12-25). Eight letters in no time at all asked for the card while its
      // own file, asked for the moment the page is live, was still on its way: with a lighter code page (live at 5.7 s, not
      // 6.7 s) the same 9.4 s from opening to a pad then read as a slower tap. What an instant thumb waits is held by the
      // quick-thumb test's ceiling.
      await box.pressSequentially(CODE, { delay: 300 });
      const go = page.getByRole("button", { name: "Continue" });
      await expect(go).toBeEnabled();

      let t = Date.now();
      await go.click();
      const me = page.getByRole("button", { name: NAMES[1], exact: true });
      await expect(me).toBeVisible({ timeout: 60_000 });
      const namesShown = Date.now() - t;

      // The name is said back first, on the phone (2026-11-04); the trip starts at the yes.
      await me.click();
      const yes = page.getByRole("button", { name: "Yes, that's right" });
      await expect(yes).toBeVisible();
      // THE PROMISE: from the confirmed name to a pad that takes a score.
      net.reset();
      const seen = cardAndPad(page);
      t = Date.now();
      await yes.click();
      const [cardAt, padAt] = await seen;
      const cardDrawn = cardAt - t;
      const cardLive = padAt - t;
      await expect(page.getByLabel("Strokes on hole 1")).toBeVisible();
      await expect(page.getByRole("button", { name: /Par$/ }).first()).toBeEnabled();
      // The claim's answer can still be closing when the pad wakes; weigh it once it has.
      await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
      const w = net.weighed();

      console.log(
        `[3g read first] the code page drawn ${drawn} ms, live ${live} ms · names on screen ${namesShown} ms after Continue · ` +
          `card drawn ${cardDrawn} ms, pad takes a score ${cardLive} ms after the name was tapped · the card brought down ${wire(w)}`,
      );
      // CONTROL: the throttle was on. A page over 400 ms of latency cannot arrive in less.
      expect(cardDrawn, "the card arrived faster than one slow-3G round trip, so the throttle was not on").toBeGreaterThan(SLOW_3G.latency);
      expect(cardLive, `a round code took ${cardLive} ms to open a card that takes a score on slow 3G`).toBeLessThan(TARGET_MS);
    } finally {
      await context.close();
    }
  });
});
