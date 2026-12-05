import { test, expect, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signInWith, memberSession, NAMES, centre } from "./rounds-fixture";
import { watchPageErrors } from "./page-errors";

/**
 * A REFUSED "TURN OFF" STILL STOPS THE PHONE, AND SAYS SO WHERE IT WAS PRESSED (B58 R-3, #1404).
 *
 * Turn off asks the server to forget the row, then lets the browser go whatever the server said
 * (`turnOffThisBrowser`). The unit test holds the function; this presses it in a browser:
 *
 *   before     alerts are on, the browser holds a subscription, the server holds the row (CONTROLS)
 *   the press  Turn off is pressed while the server's answer to the press is an error (answered 500)
 *   after      the browser's subscription is gone, the card offers Turn on (Off), and the error is
 *              said inside that card, in view. The server still holds the row: it was refused (CONTROL).
 *
 * The browser's side is the same stood-in device as `tee-time-alerts.spec.ts` (Chromium's push
 * service is unreachable from CI); the server's side is real. Its own club and member, marked zz-,
 * removed in a finally. Walked at laptop and phone size.
 */

const WALKED = ["desktop", "phone"];

test.describe.configure({ timeout: 180_000 });
test.use({ actionTimeout: 20_000, serviceWorkers: "block" });
test.afterAll(async () => {
  await prisma.$disconnect();
});

/** A device that can be subscribed: permission granted, one push subscription kept in memory. */
async function giveThePageAPushDevice(page: Page, endpoint: string) {
  await page.addInitScript((endpointOfThisDevice: string) => {
    let kept: { endpoint: string; toJSON: () => unknown; unsubscribe: () => Promise<boolean> } | null = null;
    const registration = {
      pushManager: {
        getSubscription: async () => kept,
        subscribe: async () => {
          kept = {
            endpoint: endpointOfThisDevice,
            toJSON: () => ({ endpoint: endpointOfThisDevice, keys: { p256dh: "zz-p256dh-key", auth: "zz-auth-secret" } }),
            unsubscribe: async () => {
              kept = null;
              return true;
            },
          };
          return kept;
        },
      },
    };
    const serviceWorker = {
      getRegistration: async () => registration,
      getRegistrations: async () => [],
      register: async () => registration,
      ready: Promise.resolve(registration),
      addEventListener: () => {},
      removeEventListener: () => {},
      controller: null,
    };
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, get: () => serviceWorker });
    const w = window as unknown as Record<string, unknown>;
    if (!("PushManager" in w)) w.PushManager = function PushManager() {};
    Object.defineProperty(window, "Notification", {
      configurable: true,
      value: Object.assign(function Notification() {}, { permission: "granted", requestPermission: async () => "granted" }),
    });
  }, endpoint);
}

test("a refused Turn off still lets the browser go, shows Off, and says why where it was pressed", async ({ browser, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  const mark = `zz-turnoff-refused-${testInfo.project.name}`;
  const endpoint = `https://push.example.invalid/${mark}-${Date.now()}`;
  const club = await makeClub(mark);
  try {
    const { event, players } = await makeEvent(club, "Spring Medal", { status: "live", stages: [{}], players: 2 });
    const me = { email: players[0].email!, name: NAMES[0] };
    const { session } = await memberSession(event.id, me.email, me.name);
    const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined });
    try {
      await signInWith(ctx, baseURL!, session, event.id);
      const page = await ctx.newPage();
      watchPageErrors(page, errors, "member");
      await giveThePageAPushDevice(page, endpoint);
      const kept = () => prisma.pushSubscription.findMany({ where: { endpoint } });
      const browserHolds = () =>
        page.evaluate(async () => {
          const reg = await navigator.serviceWorker.getRegistration();
          const sub = await reg?.pushManager.getSubscription();
          return sub ? sub.endpoint : null;
        });

      await page.goto(`/me?bust=${Date.now()}`);
      await expect(page.getByText("Get tee-time alerts"), "Today has not drawn the tee-time alerts card").toBeAttached({ timeout: 30_000 });
      const more = page.locator("summary", { hasText: /^More:/ });
      if (await more.count()) await more.first().click();
      const answered = () => page.waitForResponse((r) => r.request().method() === "POST" && "next-action" in r.request().headers(), { timeout: 60_000 });

      await test.step("before: Turn on, so the browser and the server both hold the device (the controls)", async () => {
        const on = page.getByRole("button", { name: "Turn on" });
        await centre(on);
        const first = answered();
        await on.click();
        await first;
        await expect(page.getByText("Tee-time alerts are on."), "pressing Turn on did not turn alerts on").toBeVisible({ timeout: 30_000 });
        await expect.poll(async () => (await kept()).length, { message: "the server kept no subscription", timeout: 20_000 }).toBe(1);
        expect(await browserHolds(), "CONTROL: the browser held no subscription before Turn off").toBe(endpoint);
      });

      await test.step("Turn off while the server answers with an error", async () => {
        // Turn off asks the Turn off route (B47 part 4: a plain fetch the browser can cancel, not a server action).
        let refusedPresses = 0;
        const isTurnOff = (url: string) => new URL(url).pathname === "/api/push/turn-off";
        await page.route("**/*", async (route) => {
          const req = route.request();
          if (req.method() === "POST" && isTurnOff(req.url())) {
            refusedPresses += 1;
            await route.fulfill({ status: 500, contentType: "text/plain", body: "refused" });
            return;
          }
          await route.continue();
        });
        const off = page.getByRole("button", { name: "Turn off" });
        await centre(off);
        const next = page.waitForResponse((r) => r.request().method() === "POST" && isTurnOff(r.url()), { timeout: 60_000 });
        await off.click();
        await next;
        expect(refusedPresses, "CONTROL: the press was never made, or never reached the Turn off route").toBeGreaterThanOrEqual(1);

        // 3 and 2: Off is shown (the card offers Turn on again) and the error sits inside it, in view.
        await expect(page.getByText("Get tee-time alerts"), "a refused Turn off left the switch reading On").toBeVisible({ timeout: 30_000 });
        await expect(page.getByRole("button", { name: "Turn on" }), "the switch does not show Off").toBeVisible();
        const said = page.locator(".form-error", { hasText: "Alerts are off on this phone. Couldn't turn off alerts." });
        await expect(said, "a refused Turn off said nothing where it was pressed").toBeVisible({ timeout: 30_000 });
        await expect(said, "the refusal is not in view").toBeInViewport();
        // 1: the browser let go though the server refused.
        expect(await browserHolds(), "a refused Turn off left the browser subscribed").toBeNull();
        await page.unroute("**/*");
        // CONTROL: the server did not forget the row, so the press was refused, not agreed.
        expect(await kept(), "the server forgot the row: the press was agreed, not refused").toHaveLength(1);
      });
    } finally {
      await ctx.close().catch(() => {});
    }
  } finally {
    await prisma.pushSubscription.deleteMany({ where: { endpoint } }).catch(() => {});
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
