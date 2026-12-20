import { test, expect, type Locator, type Page, type TestInfo } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, addDays, type Club } from "./rounds-fixture";
import { live } from "./live";
import { watchPageErrors } from "./page-errors";
import { clubToday } from "../src/lib/domain/club-clock";

/**
 * A REFUSAL IS SEEN BY THE PERSON WHO PRESSED, ON THE SCREEN WHERE THEY PRESSED (19 Dec 2026).
 *
 * The round on the nineteenth recorded refusals drawn where nobody could see them. These are the ones the app does draw in sight, held at
 * phone width: every line of the words is inside the window with nothing over it, beside the thing that was pressed or typed in.
 * `toBeVisible` says nothing about that: it passes on words three screens down.
 *
 *   the secretary    presses Manage on a tournament deleted on another device
 *   the first tee    types a handicap that is no number: said under the box
 *   the first tee    scrolls down to a Start that is shut: the reason is beside it
 *
 * Each test makes its own club `zz-seen-*`, invented names and `@example.invalid` addresses, dropped in a `finally`.
 */

// The press on Manage is judged once the app's own question to the club is answered, which a service worker would hide on WebKit.
test.use({ serviceWorkers: "block" });

const ANN = "Ann Zed";
const BEA = "Bea Zed";
const NOT_A_NUMBER = `${ANN}: Enter the handicap as a number, like 12.4 — or +2.4 for a plus handicap.`;

type World = { page: Page; club: Club; today: string; open: { id: string; name: string } };

function onAPhone(title: string, family: string, body: (w: World) => Promise<void>) {
  test(title, async ({ page, context, baseURL }, info: TestInfo) => {
    test.skip(info.project.name === "desktop", "the fold and the bars that stay put are a phone's");
    test.setTimeout(120_000);
    const errors: string[] = [];
    watchPageErrors(page, errors);
    const mark = `zz-seen-${info.project.name}-${family}`;
    try {
      const club = await makeClub(mark);
      const { timeZone } = await prisma.organization.findUniqueOrThrow({ where: { id: club.orgId }, select: { timeZone: true } });
      const today = clubToday(timeZone);
      const open = await draft(club, "Autumn Medal", addDays(today, 9));
      await signIn(context, baseURL!, club, open.id);
      await body({ page, club, today, open });
      expect(errors, "the page threw").toEqual([]);
    } finally {
      await dropClub(mark);
    }
  });
}

async function draft(club: Club, name: string, day: string) {
  const { event } = await makeEvent(club, name, { status: "draft", stages: [{ playedOn: day }], players: 2, event: { startOn: day, endOn: day, dates: day } });
  return { id: event.id, name: event.name };
}

/**
 * EVERY LINE OF THE WORDS CAN BE READ, once the screen has settled (19 Dec 2026, from the round that recorded refusals drawn out of sight).
 *
 * `toBeVisible` passes on words below the fold, and "in the window" passes on words behind a bar that stays put or scrolled out of their
 * own box. So each drawn line is asked two things: is it inside the window, and is it the thing on top at its own middle. The answer is the
 * lines that fail, in words, and empty when all of it can be read; words that draw no line at all are a failure too.
 */
async function linesOutOfSight(words: Locator, settleMs = 1500): Promise<string[]> {
  return words.evaluate(
    (el, ms) =>
      new Promise<string[]>((resolve) => {
        const read = () => {
          const range = document.createRange();
          range.selectNodeContents(el);
          const lines = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1);
          if (lines.length === 0) return resolve(["no words are drawn"]);
          const wide = document.documentElement.clientWidth;
          const high = window.innerHeight;
          const out: string[] = [];
          for (const [i, r] of lines.entries()) {
            const said = `line ${i + 1} of ${lines.length}`;
            if (r.top < -1 || r.left < -1 || r.bottom > high + 1 || r.right > wide + 1) {
              out.push(`${said} is at ${Math.round(r.top)}-${Math.round(r.bottom)}px down a window of ${high}px`);
              continue;
            }
            const top = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
            if (!top || !el.contains(top)) out.push(`${said} is covered by ${top ? `${top.tagName.toLowerCase()}.${top.getAttribute("class") ?? ""}` : "nothing the window draws"}`);
          }
          resolve(out);
        };
        const from = performance.now();
        const tick = () => (performance.now() - from < ms ? void requestAnimationFrame(tick) : read());
        requestAnimationFrame(tick);
      }),
    settleMs,
  );
}

/** The control a person is about to use, in the middle of the phone, as they would have scrolled it. */
const inTheMiddle = (control: Locator) => control.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));

/** Both are in front of the person at once: what they used, whole, and every line of what it answered. */
async function seenBeside(words: Locator, used: Locator, what: string) {
  expect(await linesOutOfSight(words), `${what}: the words cannot be read where the person is`).toEqual([]);
  await expect(used, `${what}: what was used is no longer in front of them`).toBeInViewport({ ratio: 1 });
}

/** The round's set-up screen with two names in and handicaps on, so the only thing left to refuse is the figure typed. */
async function twoNamesOffHandicaps(page: Page) {
  await page.goto("/match/new");
  const strokePlay = page.getByRole("button", { name: /^Stroke Play\b/ });
  await live(strokePlay);
  await strokePlay.click();
  const net = page.getByRole("button", { name: /off handicaps \(net\)/ });
  await net.click();
  await expect(net).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("combobox", { name: "Player 1 name" }).fill(ANN);
  await page.getByRole("combobox", { name: "Player 2 name" }).fill(BEA);
  return page.getByRole("textbox", { name: `Handicap for ${ANN}` });
}

const underTheBox = (page: Page) => page.locator('main p[role="alert"]').filter({ hasText: `${ANN}:` });
const byTheButton = (page: Page) => page.locator('main p:not([role="alert"])').filter({ hasText: `${ANN}:` });

test.afterAll(async () => {
  await prisma.$disconnect();
});

onAPhone("Manage on a tournament deleted on another device: the reason is in front of the secretary, on that row", "manage", async ({ page, club, today }) => {
  // A list longer than the phone, with the one that goes in the middle of it.
  await draft(club, "Winter Cup", addDays(today, 30));
  const goes = await draft(club, "Spring Foursomes", addDays(today, 40));
  await draft(club, "June Fourball", addDays(today, 50));
  await draft(club, "Founders Plate", addDays(today, 60));

  await page.goto("/tournaments");
  const manage = page.getByRole("button", { name: `Manage ${goes.name}`, exact: true });
  await live(manage);
  await prisma.event.delete({ where: { id: goes.id } });

  await inTheMiddle(manage);
  const asked = page.waitForResponse((r) => r.url().includes("/api/press-check"), { timeout: 30_000 });
  await manage.click();
  await (await asked).finished();

  const words = page.locator("tr").filter({ hasText: goes.name }).locator('p[role="alert"]');
  await expect(words).toHaveText("The event has already been deleted, or you can no longer open it. Reload the screen to see what is there now.", { timeout: 20_000 });
  await seenBeside(words, manage, "Manage");
});

onAPhone("a handicap that is no number: the reason is under the box it was typed in, in front of the player", "box", async ({ page }) => {
  const hers = await twoNamesOffHandicaps(page);
  await inTheMiddle(hers);
  await hers.pressSequentially("abc");
  await hers.press("Tab");

  await expect(underTheBox(page)).toHaveText(NOT_A_NUMBER);
  await seenBeside(underTheBox(page), hers, "the handicap box");

  // Put right in the same box, the words go.
  await hers.fill("12.4");
  await expect(hers).toHaveValue("12.4");
  await expect(underTheBox(page)).toHaveCount(0);
});

onAPhone("Start is shut on a handicap that is not finished: the reason is beside the button, in front of the player", "start", async ({ page }) => {
  // A lone "+" is the first key of "+2.4": it is not called wrong under the box, so the line by the button is the only one there is.
  const hers = await twoNamesOffHandicaps(page);
  await hers.pressSequentially("+");
  await hers.press("Tab");
  const start = page.getByRole("button", { name: /Start the (round|match)/ });
  await expect(byTheButton(page)).toContainText(NOT_A_NUMBER);
  await expect(underTheBox(page), "CONTROL: it is said under the box as well").toHaveCount(0);

  await inTheMiddle(start);
  await expect(start).toBeDisabled();
  await seenBeside(byTheButton(page), start, "the shut Start");

  await hers.fill("+2.4");
  await expect(hers).toHaveValue("+2.4");
  await expect(byTheButton(page)).toHaveCount(0);
});
