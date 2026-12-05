import { test, expect, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signInWith, memberSession, NAMES, centre } from "./rounds-fixture";
import { watchPageErrors } from "./page-errors";

/**
 * A "TURN OFF" THE SERVER NEVER ANSWERS STILL STOPS THE PHONE, AND SAYS WHAT IS TRUE (B47 part 4).
 *
 * Turn off asks the server to forget the row, waits `FORGET_WAIT_MS` (6 s), asks once more (forgetting
 * is "delete my row", safe to repeat), then lets the browser go and says the server was not reached.
 * The ask goes to the Turn off route (`/api/push/turn-off`), which the browser cancels on silence: the
 * first build used the server action, and this spec measured its retry never leaving the browser.
 *
 *   before     alerts are on, the browser holds a subscription, the server holds the row (CONTROLS)
 *   the press  Turn off is pressed while every server answer to the press is held back for ever
 *   after      the press was asked TWICE, the browser's subscription is gone, the card offers Turn on
 *              (Off), and "Alerts are off on this phone. We couldn't reach our server..." is said inside
 *              that card, in view. The server still holds the row (CONTROL): nothing agreed.
 *
 * Memory: light (one page, one stood-in device). Runs on desktop and phone; ~35 s each. The browser's
 * side is the same stood-in device as `turn-off-refused.spec.ts`; the server's side is real. Its own
 * club and member, marked zz-, removed in a finally.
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

test("a Turn off the server never answers is asked twice, lets the browser go, shows Off, and says so where it was pressed", async ({ browser, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  const mark = `zz-turnoff-timeout-${testInfo.project.name}`;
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

      await test.step("Turn off while the server never answers", async () => {
        // The press is held: never continued, never fulfilled, so the client's own limit decides. Held
        // whichever way it is sent, the Turn off route or a server action, so a press that queues behind
        // the first (React sends a client's server actions one at a time, CI run 47500643893) counts ONE.
        let heldPresses = 0;
        await page.route("**/*", async (route) => {
          const req = route.request();
          if (req.method() === "POST" && (new URL(req.url()).pathname === "/api/push/turn-off" || "next-action" in req.headers())) {
            heldPresses += 1;
            return;
          }
          await route.continue();
        });
        const off = page.getByRole("button", { name: "Turn off" });
        await centre(off);
        await off.click();

        // 3 and 2: Off is shown (the card offers Turn on again) and the words sit inside it, in view.
        await expect(page.getByText("Get tee-time alerts"), "a silent server left the switch reading On").toBeVisible({ timeout: 45_000 });
        await expect(page.getByRole("button", { name: "Turn on" }), "the switch does not show Off").toBeVisible();
        const said = page.locator(".form-error", { hasText: "Alerts are off on this phone. We couldn't reach our server to confirm it." });
        await expect(said, "a silent server said nothing where Turn off was pressed").toBeVisible({ timeout: 30_000 });
        await expect(said, "the words are not in view").toBeInViewport();
        // The press was asked twice (the one retry), and the browser let go.
        expect(heldPresses, "the press was not asked a second time").toBe(2);
        expect(await browserHolds(), "a silent server left the browser subscribed").toBeNull();
        await page.unroute("**/*");
        // CONTROL: the server never agreed, so the row is still there to be tidied at the next alert.
        expect(await kept(), "the server forgot the row: the press was answered, not held").toHaveLength(1);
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
