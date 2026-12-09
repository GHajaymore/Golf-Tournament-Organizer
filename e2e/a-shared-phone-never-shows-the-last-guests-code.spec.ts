import { test, expect, type Page, type BrowserContext, type Browser, type TestInfo } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, dayIn, type Club } from "./rounds-fixture";
import { watchPageErrors } from "./page-errors";
import { GUEST_WORDS } from "../src/lib/domain/guest-entry";
import { PLAYER_LINK_WORDS } from "../src/lib/domain/player-link";

/**
 * A SHARED PHONE NEVER SHOWS THE LAST GUEST'S CODE (Security Lead review, 9 Dec 2026), pressed as the two guests.
 *
 * The journey is "a guest with no email": a guest scans the poster, asks to play, waits for the desk's yes, and leaves
 * with Forget me on this phone. The code on the waiting card is held in page memory (`guest-code-memory.ts`), and
 * Forget, Sign out and a code typed at `/register` are soft navigations, so that memory used to outlive them:
 *
 *   1. Guest B asks to play on their own phone and is shown their own code (then the battery dies: the context closes).
 *   2. Guest A borrows a phone, types the poster's code at `/register`, asks to play, and is shown A's code. CONTROL:
 *      binding the code to its pass did not hide it from its own guest.
 *   3. A presses Forget me on this phone, and lands on /p.
 *   4. B, on the same phone, presses Back until `/register` is on screen, and types B's own code.
 *      The one door opens B's pass and B's waiting card is drawn.
 *   5. A's code is nowhere on B's screen. Before the fix it was shown under "Save this code", and it opens A's entry
 *      once the desk confirms A.
 *
 * CONTROL for 5: a mark set on the page before Forget is still there at the end, so the walk stayed in ONE page lifetime
 * (a full reload empties page memory and would pass step 5 whatever the code did). The Back presses go through what this
 * walk left in the history (/register, the sign-up page, /me, /p); /me with nobody in it is redirected, so Back is
 * pressed until /register is on screen, at most six times, and a walk that never gets there names every page it saw.
 *
 * Fixtures: club `zz-guest-code-shared-phone`, invented names, no address typed anywhere, `dropClub` in a `finally`.
 * Service workers blocked in every context. NOT RUN ON THE DESKTOP WHERE IT WAS WRITTEN (no browsers there): written
 * against GuestEntryForm.tsx, GuestWaitingCardView.tsx, GuestLinkControls.tsx and RegisterCodeBox.tsx; CI runs it first.
 */

const ZONE = "UTC";
const MARK = "zz-guest-code-shared-phone";
const TOKEN = "ZZGUESTCODESHAREDPHONE24";
const CODE = /[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}/;
/** The poster's 8-character code, of the round alphabet (`code-format.ts`), marked ZZ. */
const ALPHABET = "ABCDEFGHJKMNPQRTWXYZ2346789";
const POSTER = "ZZ" + Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join("");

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
  await expect(shown, `${name}'s own waiting card shows their code`).toContainText(CODE, { timeout: 20_000 });
  const code = ((await shown.textContent()) ?? "").match(CODE)?.[0] ?? "";
  expect(code, "the code was read off the card").toMatch(CODE);
  return code;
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

  test("after Forget, the next guest's own code opens their waiting card with no trace of the first guest's code", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);

    // 1. B, on their own phone: asks to play and is shown B's code. Then the battery dies.
    const own = await newContext(browser, baseURL!, testInfo);
    contexts.push(own);
    const bPage = await own.newPage();
    watchPageErrors(bPage, errors, "guest B, own phone");
    const bCode = await askToPlay(bPage, "Tamsin Okonedo", "scan");
    await own.close();

    // 2. A, on a borrowed phone: asks to play and is shown A's code.
    const shared = await newContext(browser, baseURL!, testInfo);
    contexts.push(shared);
    const page = await shared.newPage();
    watchPageErrors(page, errors, "the shared phone");
    const aCode = await askToPlay(page, "Ellery Marchbank", "typed poster code");
    expect(aCode, "two guests were given two codes").not.toBe(bCode);
    expect(await prisma.player.count({ where: { eventId, standing: "guest", status: "pending" } }), "two waiting guest entries").toBe(2);

    // The page lifetime mark (the control): a full reload anywhere below would remove it.
    await page.evaluate(() => {
      (window as unknown as { __zzSamePage?: string }).__zzSamePage = "still";
    });

    // 3. A presses Forget me on this phone.
    await page.getByRole("button", { name: PLAYER_LINK_WORDS.forget }).click({ timeout: 20_000 });
    await page.getByRole("button", { name: "Forget", exact: true }).click({ timeout: 20_000 });
    await page.waitForURL(/\/p(\?|#|$)/, { timeout: 30_000 });

    // 4. B presses Back, the way a person does, until /register is on screen; then types B's own code.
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

    // 5. B's waiting card, its mount done (the last-checked line is drawn by the same effect that reads the code).
    await expect(page.getByTestId("guest-waiting")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("last-checked")).toBeVisible({ timeout: 20_000 });
    expect(await page.evaluate(() => (window as unknown as { __zzSamePage?: string }).__zzSamePage), "the walk reloaded the page, so it no longer tests page memory across a soft navigation").toBe("still");
    await expect(page.getByText(aCode), "B's waiting card showed A's code: it opens A's entry").toHaveCount(0);
    // B's own code is not held on this phone (it was handed to B's own phone), so the card shows none.
    await expect(page.getByTestId("guest-code")).toHaveCount(0);
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
