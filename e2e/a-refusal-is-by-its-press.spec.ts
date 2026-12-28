import { test, expect, type Locator, type Page, type TestInfo } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, addDays, type Club } from "./rounds-fixture";
import { live } from "./live";
import { watchPageErrors } from "./page-errors";
import { statusCard } from "./end-early";
import { LAUNCH_WORDS } from "../src/lib/domain/launch-words";
import { OTHER_EVENT_WORDS } from "../src/lib/domain/shown-event";
import { ALREADY_LAUNCHED } from "../src/lib/domain/tournament-status";
import { clubToday } from "../src/lib/domain/club-clock";

/**
 * A REFUSAL IS SAID BY THE PRESS THAT WAS REFUSED, WHERE THE PERSON IS LOOKING (19 Dec 2026).
 *
 * Each of these was drawn by the app and seen by nobody: below the fold of the Publish box, under a season's other presses, above a form whose
 * button is at its foot, at the top of a long list of members. Each is judged line by line: inside the window, with nothing over it, and
 * with what was pressed still in front of the person.
 *
 *   the secretary    presses Publish signed out; with another event open; on one already published
 *   the organizer    saves a season's points that are not numbers
 *   the secretary    adds a member with an address already taken (on a computer too); sets inactive one removed on another device, and
 *                    again on a window so narrow that the list scrolls sideways
 *   the secretary    presses Manage with the row's name scrolled off the top
 *
 * Each test makes its own club `zz-bypress-*`, invented names and `@example.invalid` addresses, dropped in a `finally`.
 */

// The press is judged once the app's own question to the club is answered, which a service worker would hide on WebKit.
test.use({ serviceWorkers: "block" });

const ANN = "Ann Zed";

type World = { page: Page; club: Club; today: string; open: { id: string; name: string } };

const onAPhone = (title: string, family: string, body: (w: World) => Promise<void>) => onEvery(title, family, body, "phone");
const onAComputer = (title: string, family: string, body: (w: World) => Promise<void>) => onEvery(title, family, body, "computer");

function onEvery(title: string, family: string, body: (w: World) => Promise<void>, only?: "phone" | "computer") {
  test(title, async ({ page, context, baseURL }, info: TestInfo) => {
    test.skip(only === "phone" && info.project.name === "desktop", "the fold and the bars that stay put are a phone's");
    test.skip(only === "computer" && info.project.name !== "desktop", "the window is made narrow by hand, once, in a computer's browser");
    test.setTimeout(120_000);
    const errors: string[] = [];
    watchPageErrors(page, errors);
    const mark = `zz-bypress-${info.project.name}-${family}`;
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
 *
 * The page is asked for the paragraph by what it says, never through the locator (`firefox-two-worlds.ts`): the one drawn with those words.
 */
async function linesOutOfSight(words: Locator, settleMs = 1500): Promise<string[]> {
  const said = await words.innerText();
  return words.page().evaluate(
    ({ said, settleMs }) =>
      new Promise<string[]>((resolve) => {
        const read = () => {
          const drawn = [...document.querySelectorAll("p")].filter((p) => p.innerText === said && p.getClientRects().length > 0);
          if (drawn.length !== 1) return resolve([`${drawn.length} paragraphs are drawn with these words`]);
          const [paragraph] = drawn;
          const range = document.createRange();
          range.selectNodeContents(paragraph);
          const lines = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1);
          if (lines.length === 0) return resolve(["no words are drawn"]);
          const wide = window.innerWidth;
          const high = window.innerHeight;
          const out: string[] = [];
          for (const [i, r] of lines.entries()) {
            const which = `line ${i + 1} of ${lines.length}`;
            if (r.top < -1 || r.left < -1 || r.bottom > high + 1 || r.right > wide + 1) {
              out.push(`${which} is at ${Math.round(r.top)}-${Math.round(r.bottom)}px down a window of ${high}px`);
              continue;
            }
            const top = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
            if (!top || !paragraph.contains(top)) out.push(`${which} is covered by ${top ? `${top.tagName.toLowerCase()}.${top.getAttribute("class") ?? ""}` : "nothing the window draws"}`);
          }
          resolve(out);
        };
        const from = performance.now();
        const tick = () => (performance.now() - from < settleMs ? void requestAnimationFrame(tick) : read());
        requestAnimationFrame(tick);
      }),
    { said, settleMs },
  );
}

/**
 * A button is scrolled to where the person would have it. The page is asked for it by the place it stands at, never through the
 * locator: a button found by its name and then read in the page's own world can take the tests' Firefox down (`firefox-two-worlds.ts`).
 */
async function scrolledTo(control: Locator, block: "center" | "end") {
  await control.scrollIntoViewIfNeeded();
  const at = await control.boundingBox();
  if (!at) throw new Error("the button is not drawn");
  const found = await control.page().evaluate(
    ({ at, block }) => {
      const same = (a: number, b: number) => Math.abs(a - b) < 1;
      const button = document
        .elementsFromPoint(at.x + at.width / 2, at.y + at.height / 2)
        .map((under) => under.closest("button"))
        .find((it) => {
          const box = it?.getBoundingClientRect();
          return !!box && same(box.x, at.x) && same(box.y, at.y) && same(box.width, at.width);
        });
      button?.scrollIntoView({ block, behavior: "instant" });
      return !!button;
    },
    { at, block },
  );
  expect(found, "the button was not found where it stands, so nothing was scrolled").toBe(true);
}
/** The control a person is about to use, in the middle of the phone, as they would have scrolled it. */
const inTheMiddle = (control: Locator) => scrolledTo(control, "center");

/** Both are in front of the person at once: what they used, whole, and every line of what it answered. */
async function seenBeside(words: Locator, used: Locator, what: string) {
  expect(await linesOutOfSight(words), `${what}: the words cannot be read where the person is`).toEqual([]);
  await expect(used, `${what}: what was used is no longer in front of them`).toBeInViewport({ ratio: 1 });
}

test.afterAll(async () => {
  await prisma.$disconnect();
});

async function openPublishBox(page: Page) {
  await page.goto("/dashboard");
  const press = statusCard(page).getByRole("button", { name: LAUNCH_WORDS.act });
  await live(press);
  await press.click();
  const box = page.getByRole("dialog");
  await expect(box.locator("#launch-dialog-title")).toBeVisible();
  return { words: box.locator('p[role="alert"]'), publish: box.getByRole("button", { name: LAUNCH_WORDS.act, exact: true }) };
}

onAPhone("Publish, signed out in another tab: the reason is in front of the secretary in the box", "out", async ({ page }) => {
  const { words, publish } = await openPublishBox(page);
  await page.context().clearCookies({ name: "ng_session" });
  await page.context().clearCookies({ name: "ng_active_event" });
  await publish.click();
  await expect(words).toHaveText(
    "Not published, because you are signed out. Sign in again in another tab and open this event there, then come back here and press it again.",
    { timeout: 25_000 },
  );
  await seenBeside(words, publish, "Publish");
});

onAPhone("Publish, with another event open in this browser: the reason is in front of the secretary in the box", "other", async ({ page, club, today }) => {
  const second = await draft(club, "Winter Cup", addDays(today, 30));
  const { words, publish } = await openPublishBox(page);
  await signIn(page.context(), new URL(page.url()).origin, club, second.id);
  await publish.click();
  await expect(words).toContainText(OTHER_EVENT_WORDS, { timeout: 25_000 });
  await seenBeside(words, publish, "Publish");
});

onAPhone("Publish, already published from another device: the reason is in front of the secretary in the box", "twice", async ({ page, open }) => {
  const { words, publish } = await openPublishBox(page);
  await prisma.event.update({ where: { id: open.id }, data: { status: "live" } });
  await publish.click();
  await expect(words).toContainText(ALREADY_LAUNCHED, { timeout: 25_000 });
  await seenBeside(words, publish, "Publish");
});

onAPhone("Save rules on points that are not numbers: the reason is in front of the organizer, by the button", "season", async ({ page }) => {
  await page.goto("/series");
  const name = page.getByLabel("Season name");
  await live(name);
  await name.fill("Winter League");
  await page.getByRole("button", { name: "Start a season" }).click();
  await page.getByRole("button", { name: "Scoring & rules" }).click();
  await page.locator("#season-points").fill("50, thirty");
  const save = page.getByRole("button", { name: "Save rules" });
  // Scrolled down until the button shows, and no further: in the middle of the window, the line under it was in sight by luck.
  await scrolledTo(save, "end");
  await save.click();
  const words = page.locator("main p.form-error").filter({ hasText: "Points must be numbers, like 100, 80, 65." });
  await expect(words).toBeVisible({ timeout: 20_000 });
  await seenBeside(words, save, "Save rules");
});

onEvery("Add member with an address already on the roster: the reason is in front of the secretary, by the button", "member", async ({ page, club }) => {
  const taken = `${club.mark}-taken@example.invalid`;
  await prisma.member.create({ data: { organizationId: club.orgId, name: "Cara Zed", email: taken } });
  await page.goto("/roster");
  const add = page.getByRole("button", { name: "Add member" });
  await live(add);
  await add.click();
  await page.getByLabel("Name", { exact: true }).fill(ANN);
  await page.getByLabel(/^Email/).fill(taken);
  await inTheMiddle(add);
  await add.click();
  const words = page.locator("main p").filter({ hasText: "Cara Zed is already on the roster with that email." });
  await expect(words).toBeVisible({ timeout: 20_000 });
  await seenBeside(words, add, "Add member");
});

/** Members, longer than the window; Otto, far down it, is removed on another device once the page is up. His press is what is answered. */
async function aMemberWhoHasGone({ page, club }: World) {
  const firsts = ["Ada", "Bea", "Cara", "Dov", "Elin", "Finn", "Gil", "Hana", "Ivo", "Jude", "Kit", "Lena", "Milo", "Nia", "Otto", "Pia"];
  await prisma.member.createMany({ data: firsts.map((first) => ({ organizationId: club.orgId, name: `${first} Zed`, email: `${club.mark}-${first.toLowerCase()}@example.invalid` })) });
  await page.goto("/roster");
  const press = page.locator("main tbody tr").filter({ hasText: "Otto Zed" }).locator('button[title="Set inactive"]');
  await live(press);
  await prisma.member.deleteMany({ where: { organizationId: club.orgId, name: "Otto Zed" } });
  return { press, words: page.locator("main p").filter({ hasText: "Member not found." }) };
}

onEvery("Set inactive on a member removed on another device: the reason is in front of the secretary, in that row", "row", async (world) => {
  const { press, words } = await aMemberWhoHasGone(world);
  await inTheMiddle(press);
  await press.click();
  await expect(words).toBeVisible({ timeout: 20_000 });
  await seenBeside(words, press, "Set inactive");
});

/**
 * A window of 720px: the list is a table there, not cards, and wider than its own window, so it scrolls sideways to its presses. The
 * three sizes the suite runs at never draw it so (28 Dec 2026): on them the reason would stand in the same place with nothing keeping it.
 */
onAComputer("On a narrow window, the reason stays in the part of the Members list that is showing", "narrow", async (world) => {
  const { page } = world;
  await page.setViewportSize({ width: 720, height: 900 });
  const { press, words } = await aMemberWhoHasGone(world);
  const list = page.locator("main table.people-members");
  const listWindow = page.locator("main .table-scroll").filter({ has: list });
  const [drawn, shown] = [await list.boundingBox(), await listWindow.boundingBox()];
  if (!drawn || !shown) throw new Error("the Members list is not drawn");
  expect(drawn.width - shown.width, "CONTROL: at 720 the Members list is no wider than its window").toBeGreaterThan(1);
  await inTheMiddle(press);
  await press.click();
  await expect(words).toBeVisible({ timeout: 20_000 });
  await seenBeside(words, press, "Set inactive");
  const said = await words.boundingBox();
  if (!said) throw new Error("the reason is not drawn");
  expect(said.x, "the reason starts off the left of the part of the list that is showing").toBeGreaterThanOrEqual(shown.x - 1);
  expect(said.x + said.width, "the reason runs off the right of the part of the list that is showing").toBeLessThanOrEqual(shown.x + shown.width + 1);
});

onAPhone("Manage with the row's name scrolled off the top: the reason is not behind the bar that stays put", "top", async ({ page, club, today }) => {
  await draft(club, "Winter Cup", addDays(today, 30));
  const goes = await draft(club, "Spring Foursomes", addDays(today, 40));
  for (const [i, name] of ["June Fourball", "Founders Plate", "Harvest Cup", "Seniors Medal"].entries()) await draft(club, name, addDays(today, 50 + i));
  await page.goto("/tournaments");
  const manage = page.getByRole("button", { name: `Manage ${goes.name}`, exact: true });
  await live(manage);
  await prisma.event.delete({ where: { id: goes.id } });
  const bar = (await page.locator(".m-topbar").boundingBox())!;
  const top = (await manage.boundingBox())!.y;
  await page.evaluate((by) => window.scrollBy({ top: by, behavior: "instant" }), top - (bar.y + bar.height) - 8);
  const row = page.locator("tr").filter({ hasText: goes.name });
  expect((await row.boundingBox())!.y, "CONTROL: the row still starts in sight").toBeLessThan(0);
  await manage.click();
  const words = row.locator('p[role="alert"]');
  await expect(words).toContainText("The event has already been deleted", { timeout: 25_000 });
  expect(await linesOutOfSight(words), "Manage: the words cannot be read where the person is").toEqual([]);
});
