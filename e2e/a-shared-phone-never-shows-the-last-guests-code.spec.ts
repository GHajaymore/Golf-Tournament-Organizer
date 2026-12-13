import { test, expect, type Page, type BrowserContext, type Browser, type TestInfo } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, dayIn, type Club } from "./rounds-fixture";
import { watchPageErrors } from "./page-errors";
import { GUEST_WORDS } from "../src/lib/domain/guest-entry";
import { PLAYER_LINK_WORDS } from "../src/lib/domain/player-link";

/**
 * A SHARED PHONE NEVER SHOWS THE LAST GUEST'S CODE (Security Lead review, 9 Dec 2026), pressed as the two guests.
 *
 * The journey is "a guest with no email": a guest scans the poster, asks to play, waits for the desk's yes, and leaves
 * with Forget me on this phone. The code on the waiting card is held in page memory (`guest-code-memory.ts`) for its
 * own pass, and page memory lasts across a soft navigation. In each test below:
 *
 *   1. Guest B asks to play on their own phone and is shown their own code (then the battery dies: the context closes).
 *   2. Guest A borrows a phone, asks to play, and is shown A's code. CONTROL: binding the code to its pass did not hide
 *      it from its own guest.
 *   3. A presses Forget me on this phone, and lands on /p.
 *   4. B, on the same phone, types B's own code, and B's waiting card is drawn. Three ways:
 *        - by soft navigation: from /p to `/register` by the app router's own push, and B's code in its box. The push
 *          stands in for a tap on an in-app link (/p has none to `/register`); /p's own code box does a full load, so
 *          it is not this walk;
 *        - by Back: Back until `/register` is on screen, and B's code in its box;
 *        - in a second tab: A's card stays open in tab 1; Forget and B's code happen in tab 2; tab 1 drops A's code with no
 *          press, then Check now redraws it for B.
 *   5. A's code is nowhere on B's screen.
 *
 * CONTROL for 5: a mark set on the page before Forget is still there at the end, so the walk stayed in ONE page lifetime
 * (a full reload empties page memory and would pass step 5 whatever the code did). In the second-tab walk the mark is on
 * tab 1, which never navigates; A's code is first seen there, then gone once tab 2 presses Forget (`BroadcastChannel`),
 * with tab 1 held "hidden" so that no check of its own can be what removed it.
 *
 * Sign out drops the code too (`PlayerSignOut`); a guest's shell shows Forget in its place, so that press is pinned by
 * `a-guest-code-shows-only-to-its-pass.test.ts`, and the pass binding covers it as well.
 *
 * Fixtures: club `zz-guest-code-shared-phone`, invented names, no address typed anywhere, `dropClub` in a `finally`.
 * Service workers blocked in every context. `e2e/live.ts` is not on main: every first press after a load is repeated
 * until the screen visibly answers. NOT RUN ON THE DESKTOP WHERE IT WAS WRITTEN (no browsers there): written against
 * GuestEntryForm.tsx, GuestWaitingCardView.tsx, GuestLinkControls.tsx, RegisterCodeBox.tsx and /p; CI runs it first.
 */

const ZONE = "UTC";
const MARK = "zz-guest-code-shared-phone";
const TOKEN = "ZZGUESTCODESHAREDPHONE24";
const CODE = /[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}/;
/** The poster's 8-character code, of the round alphabet (`code-format.ts`), marked ZZ. */
const ALPHABET = "ABCDEFGHJKMNPQRTWXYZ2346789";
const POSTER = "ZZ" + Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join("");

type Marked = { __zzSamePage?: string };

async function newContext(browser: Browser, baseURL: string, testInfo: TestInfo): Promise<BrowserContext> {
  return browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
}

/** Scan the poster (the sign-up link) or type its code at /register, Enter as a guest, a name, Ask to play: the waiting card, and the code on it. */
async function askToPlay(page: Page, name: string, by: "scan" | "typed poster code"): Promise<string> {
  if (by === "scan") {
    await page.goto(`/register/${TOKEN}`);
  } else {
    await page.goto("/register");
    const poster = page.getByLabel("Code from the poster");
    await expect(poster, "/register drew its code box").toBeVisible({ timeout: 20_000 });
    await poster.fill(POSTER);
    await page.getByRole("button", { name: "Open", exact: true }).click();
    await page.waitForURL(new RegExp(`/register/${TOKEN}`), { timeout: 30_000 });
  }
  const enter = page.getByRole("button", { name: /Enter as a guest/ });
  await expect(enter, "the sign-up link has not drawn Enter as a guest").toBeVisible({ timeout: 20_000 });
  const form = page.getByTestId("guest-entry");
  const box = form.getByLabel("Your name");
  // A press made before the page woke is not taken up; press until the form is drawn.
  await expect(async () => {
    await enter.click({ timeout: 3_000 });
    await expect(box).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await box.fill(name);
  await form.getByRole("button", { name: GUEST_WORDS.askToPlay, exact: true }).click();
  await expect(page.getByTestId("guest-waiting")).toBeVisible({ timeout: 30_000 });
  const shown = page.getByTestId("guest-code");
  await expect(shown, `${name}'s own waiting card shows their code (control)`).toContainText(CODE, { timeout: 20_000 });
  const code = ((await shown.textContent()) ?? "").match(CODE)?.[0] ?? "";
  expect(code, "the code was read off the card").toMatch(CODE);
  return code;
}

/** B asks to play on B's own phone, which then dies: B is waiting, and B's code is in B's pocket. */
async function guestOnOwnPhone(browser: Browser, baseURL: string, testInfo: TestInfo, name: string, errors: string[]): Promise<string> {
  const own = await newContext(browser, baseURL, testInfo);
  try {
    const page = await own.newPage();
    watchPageErrors(page, errors, `${name}, own phone`);
    return await askToPlay(page, name, "scan");
  } finally {
    await own.close().catch(() => {});
  }
}

/** Forget me on this phone, confirmed; the action itself goes to /p. The first press is repeated until it is taken up. */
async function forgetHere(page: Page): Promise<void> {
  const confirm = page.getByRole("button", { name: "Forget", exact: true });
  await expect(async () => {
    if (!(await confirm.isVisible())) await page.getByRole("button", { name: PLAYER_LINK_WORDS.forget }).click({ timeout: 3_000 });
    await expect(confirm).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await confirm.click({ timeout: 20_000 });
  await page.waitForURL(/\/p(\?|#|$)/, { timeout: 30_000 });
}

async function markThisPage(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as Marked).__zzSamePage = "still";
  });
}

async function expectSamePage(page: Page): Promise<void> {
  expect(await page.evaluate(() => (window as unknown as Marked).__zzSamePage), "the walk reloaded the page, so it no longer tests page memory across a soft navigation").toBe("still");
}

/** B's waiting card on screen, its mount done (the last-checked line is drawn by the same effect that reads the code), and no code of A's on it. */
async function bSeesNoneOfA(page: Page, aCode: string): Promise<void> {
  await expect(page.getByTestId("guest-waiting")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("last-checked")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(aCode), "B's waiting card showed A's code: it opens A's entry").toHaveCount(0);
  // B's own code is not held on this phone (it was handed to B's own phone), so the card shows none.
  await expect(page.getByTestId("guest-code")).toHaveCount(0);
}

test.describe("a shared phone never shows the last guest's code", () => {
  let club: Club;
  let eventId = "";
  const contexts: BrowserContext[] = [];
  const errors: string[] = [];

  test.beforeAll(async () => {
    await dropClub(MARK);
    club = await makeClub(MARK, { timeZone: ZONE });
    const made = await makeEvent(club, "Shared Phone Outing", {
      status: "draft",
      stages: [{ playedOn: dayIn(ZONE, new Date(Date.now() + 30 * 86_400_000)), scoringBasis: "gross" }],
      players: 2,
      event: { registrationOpen: true, registrationToken: TOKEN, registrationCode: POSTER, guestEntryOpen: true, capacity: 64 },
    });
    eventId = made.event.id;
  });
  test.beforeEach(() => {
    errors.length = 0;
  });
  test.afterEach(async () => {
    while (contexts.length) await contexts.pop()!.close().catch(() => {});
  });
  test.afterAll(async () => {
    try {
      await dropClub(MARK);
    } finally {
      await prisma.$disconnect();
    }
  });

  test("by soft navigation: after Forget, the next guest's code typed at /register opens their card with no trace of the first guest's", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    const bCode = await guestOnOwnPhone(browser, baseURL!, testInfo, "Lisbet Farrowmere", errors);

    const shared = await newContext(browser, baseURL!, testInfo);
    contexts.push(shared);
    const page = await shared.newPage();
    watchPageErrors(page, errors, "the shared phone");
    const aCode = await askToPlay(page, "Corvin Ashdale", "scan");
    expect(aCode, "two guests were given two codes").not.toBe(bCode);
    await markThisPage(page);

    await forgetHere(page);
    // /p's own box opens a personal code with a full load (`PlayerLinkOpener`), which empties page memory by itself, so
    // it cannot show this. A tap on any in-app link to /register is a soft move; the app router's own push stands in for
    // that tap (the router Next exposes on `window.next`), and the page mark below proves no reload happened.
    const pushed = await page.evaluate(() => {
      const router = (window as unknown as { next?: { router?: { push: (href: string) => void } } }).next?.router;
      if (!router) return false;
      router.push("/register");
      return true;
    });
    expect(pushed, "the app router was not on window.next, so no soft move to /register could be made").toBe(true);
    await page.waitForURL(/\/register$/, { timeout: 30_000 });
    const box = page.getByLabel("Code from the poster");
    await expect(box, "/register drew its code box").toBeVisible({ timeout: 20_000 });
    await box.fill(bCode);
    await page.getByRole("button", { name: "Open", exact: true }).click();

    await bSeesNoneOfA(page, aCode);
    await expectSamePage(page);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("by Back: after Forget, the next guest's own code opens their waiting card with no trace of the first guest's code", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    const bName = "Tamsin Okonedo";
    const aName = "Ellery Marchbank";
    const bCode = await guestOnOwnPhone(browser, baseURL!, testInfo, bName, errors);

    // A, on a borrowed phone: types the poster's code at /register, asks to play and is shown A's code.
    const shared = await newContext(browser, baseURL!, testInfo);
    contexts.push(shared);
    const page = await shared.newPage();
    watchPageErrors(page, errors, "the shared phone");
    const aCode = await askToPlay(page, aName, "typed poster code");
    expect(aCode, "two guests were given two codes").not.toBe(bCode);
    expect(await prisma.player.count({ where: { eventId, standing: "guest", status: "pending", name: { in: [aName, bName] } } }), "two waiting guest entries").toBe(2);
    await markThisPage(page);

    await forgetHere(page);

    // B presses Back, the way a person does, until /register is on screen; then types B's own code.
    const seen: string[] = [new URL(page.url()).pathname];
    for (let press = 0; press < 6 && new URL(page.url()).pathname !== "/register"; press += 1) {
      await page.goBack({ timeout: 30_000 });
      // Settled: the address has stopped moving (a redirect of /me with nobody in it moves it once more).
      let last = "";
      await expect
        .poll(
          () => {
            const now = page.url();
            const still = now === last;
            last = now;
            return still;
          },
          { intervals: [500], timeout: 20_000 },
        )
        .toBe(true);
      seen.push(new URL(page.url()).pathname);
    }
    expect(new URL(page.url()).pathname, `Back never reached /register; it passed through ${seen.join(" -> ")}`).toBe("/register");
    const box = page.getByLabel("Code from the poster");
    await expect(box, "/register drew its code box").toBeVisible({ timeout: 20_000 });
    await box.fill(bCode);
    await page.getByRole("button", { name: "Open", exact: true }).click();

    await bSeesNoneOfA(page, aCode);
    await expectSamePage(page);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("in a second tab: A's card left open in the first tab drops A's code once the phone holds B's pass", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    const bCode = await guestOnOwnPhone(browser, baseURL!, testInfo, "Brannoch Weller", errors);

    // Tab 1: A asks to play and the card shows A's code (the control), and stays open.
    const shared = await newContext(browser, baseURL!, testInfo);
    contexts.push(shared);
    const first = await shared.newPage();
    watchPageErrors(first, errors, "the shared phone, tab 1");
    const aCode = await askToPlay(first, "Odile Penhallow", "scan");
    expect(aCode, "two guests were given two codes").not.toBe(bCode);
    await markThisPage(first);
    // Tab 1 goes behind tab 2. A headless browser calls both tabs visible, so without this the card's 20-second check
    // could run at any point below: early (the code gone before the press) or between Forget and B's code (no pass at
    // all, and the tab leaves /me). Held "hidden", as a phone holds it, only B's own Check now refreshes it.
    await first.evaluate(() => Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }));

    // Tab 2, the same phone: A's card (this tab's memory never held a code), Forget, and B's own code at /p.
    const second = await shared.newPage();
    watchPageErrors(second, errors, "the shared phone, tab 2");
    await second.goto("/me");
    await expect(second.getByTestId("guest-waiting"), "tab 2 opened A's waiting card").toBeVisible({ timeout: 30_000 });
    // Tab 1 is still open on A's card and still holds A's code until the phone says otherwise (the control).
    await expect(first.getByTestId("guest-code"), "tab 1 lost A's code before anything was cleared (control)").toContainText(aCode);
    await forgetHere(second);
    // Forget in tab 2 tells tab 1 at once: its code goes with no check, no focus and no press of its own.
    await expect(first.getByTestId("guest-code"), "tab 1 kept A's code after tab 2 cleared it").toHaveCount(0, { timeout: 15_000 });
    const box = second.getByLabel(PLAYER_LINK_WORDS.typeLabel);
    await expect(box, "/p has not drawn its code box").toBeVisible({ timeout: 20_000 });
    await box.fill(bCode);
    await second.getByRole("button", { name: "Open", exact: true }).click();
    await second.waitForURL(/\/me$/, { timeout: 30_000 });
    await bSeesNoneOfA(second, aCode);

    // Tab 1 is back in hand: its card checks and is redrawn for the phone's new pass.
    await first.bringToFront();
    await first.getByRole("button", { name: GUEST_WORDS.checkNow }).click();
    // The redrawn card names B: wait for it, since A's code had already gone and its absence proves no redraw.
    await expect(first.getByTestId("guest-waiting-name"), "tab 1's card was not redrawn for the phone's new pass").toContainText("Brannoch Weller", { timeout: 30_000 });
    await bSeesNoneOfA(first, aCode);
    await expectSamePage(first);
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
