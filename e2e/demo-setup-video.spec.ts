import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { devices } from "@playwright/test";
import { test, expect, type Locator, type Page } from "./coverage";
import { landingSettled } from "./landing-settled";
import { codeBox, KNOWN_CODE, setKnownCode } from "./verify-by-code";
import { prisma, addDays, dayIn } from "./rounds-fixture";
import { expectLaunched } from "./end-early";
import { openFold } from "./console/index";
import { DEMO_CLUB, DEMO_COURSE, DEMO_EVENTS, DEMO_FIELD } from "../src/lib/domain/demo-club";
import { captionFor, type DemoStepKey } from "./demo-video-captions";
import { demoVideoRefusal } from "./demo-video-guard";

/**
 * THE SET-UP DEMO VIDEO: A RECORDER, NOT A TEST (Ajay, 8 Dec 2026: "I am also good with a real demo/video of
 * the end to end tournament setup"; his standing rules: real screens only, the invented demo club only, the
 * launch cut is free with burned-in captions and any voice later). Read `docs/claude/demo-setup-video.md`.
 *
 * It walks the REAL set-up journey, as the secretary walks it (`e2e/secretary-first-event.spec.ts`'s J1 and J2,
 * the same screens and the same controls, extended past them to the first scores and the board): sign up as a
 * golf club, name the tournament, add the players, open entries, the dates and the course, the round and how
 * it is scored, launch, the tee sheet drawn and published, a card of scores, the board. The set-up screens are
 * being redesigned, so this is built to be re-run with one press whenever they change:
 *
 *   gh workflow run demo-video.yml --ref <branch>
 *
 * and a step whose control has moved fails in WORDS naming the step, which is the signal to update this walk.
 *
 * TWO RECORDINGS, two tests: a laptop (1280x800) and a phone (393x851). Paced for a viewer, not a script: a
 * pause on each caption, a pause after each press, slow typing, and a ring where each press lands.
 *
 * CAPTIONS: before each step a bar is drawn into the page (a fixed `div`, `aria-hidden`, no pointer events)
 * with the words from the ONE table in `e2e/demo-video-captions.ts`. The words are plain, never the words AI,
 * artificial intelligence, assistant or smart, and no exclamation marks (held by `demo-setup-video-captions.test.ts`).
 *
 * NAMES: CI's database is throwaway, so the names are the invented demo club's (`src/lib/domain/demo-club.ts`:
 * Quillstone Golf Club, its twenty-four invented players, its course), which look real on screen. Never a real
 * person, club or course; every address is on `@example.invalid`. The zz- mark is the SHARED development
 * database's rule, and this spec never touches that database: it refuses to run unless CI=true and the database
 * is CI's own (`demoVideoRefusal`, asked here and again by the config before anything is seeded).
 *
 * NOT PART OF ANY ROUND: `playwright.config.ts` ignores this file unless `E2E_DEMO_VIDEO=1` (and then matches only
 * it), and it skips itself without that variable too. `scripts/qa/time-shard.mjs` leaves it out of the shards.
 * Only `.github/workflows/demo-video.yml` (workflow_dispatch) sets the variable.
 *
 * WRITTEN WITHOUT RUNNING IT (no browsers on the desktop it was written on): against the markup J1 and J2 press
 * and the player and console page objects; CI is its first run.
 */

const OUT_DIR = "demo-video";

/** A pause for the viewer: reading a caption, and seeing what a press did. */
const READ_MS = 2_200;
const AFTER_PRESS_MS = 1_300;
const TYPE_MS = 90;

const SECRETARY = "Dana Whitlock";
// A test value for this app only, on a throwaway database, generated here — see CLAUDE.md on fixtures.
const PASSWORD = "Seventh-Tee-Box-Moss-41";

/** The players on Entries: the first eight of the demo club's field, as a file. */
const FIELD = DEMO_FIELD.slice(0, 8);
const addressOf = (name: string) => `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@example.invalid`;
const playersCsv = (): string =>
  ["name,email,handicap,handicap id,member or guest", ...FIELD.map(([name, index]) => `${name},${addressOf(name)},${index},,`)].join("\n");

/** A card of scores against par, hole by hole: mostly pars, two birdies, a handful of bogeys. */
const CARD_AGAINST_PAR = [0, 1, 0, -1, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, -1, 0, 1, 0];

const visible = (l: Locator) => l.locator("visible=true").first();

/** The caption bar, the press ring and the way back after a full page load, installed before the first page. */
async function installOverlay(page: Page, compact: boolean) {
  await page.addInitScript(
    ({ compact }) => {
      const KEY = "demo-video-caption";
      const w = window as unknown as { __demoCaption?: (words: string) => void };
      const draw = (words: string) => {
        if (!document.body) return;
        let bar = document.getElementById("demo-video-caption");
        if (!bar) {
          bar = document.createElement("div");
          bar.id = "demo-video-caption";
          bar.setAttribute("aria-hidden", "true");
          bar.style.cssText = [
            "position:fixed", "left:0", "right:0", "bottom:0", "z-index:2147483647", "pointer-events:none",
            "background:rgba(10,24,40,0.93)", "color:#ffffff", "text-align:center", "line-height:1.3", "font-weight:600",
            "font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif",
            compact ? "font-size:15px" : "font-size:22px",
            compact ? "padding:10px 14px" : "padding:14px 28px",
          ].join(";");
          document.body.appendChild(bar);
        }
        bar.textContent = words;
        try {
          sessionStorage.setItem(KEY, words);
        } catch {
          /* a browser with no storage still gets the caption on this page */
        }
      };
      w.__demoCaption = draw;
      // A full page load drops the bar: put it back once the page has had time to wake, so the caption follows the person.
      window.addEventListener("load", () => {
        setTimeout(() => {
          try {
            const words = sessionStorage.getItem(KEY);
            if (words) draw(words);
          } catch {
            /* nothing kept */
          }
        }, 700);
      });
      // A ring where each press lands, so a viewer sees what was pressed.
      document.addEventListener(
        "pointerdown",
        (e) => {
          if (!document.body) return;
          const ring = document.createElement("div");
          ring.setAttribute("aria-hidden", "true");
          ring.style.cssText = [
            "position:fixed", `left:${e.clientX - 22}px`, `top:${e.clientY - 22}px`, "width:44px", "height:44px", "box-sizing:border-box",
            "border:4px solid #f5b301", "border-radius:50%", "z-index:2147483646", "pointer-events:none", "opacity:0.95",
            "transition:opacity 700ms ease-out, transform 700ms ease-out",
          ].join(";");
          document.body.appendChild(ring);
          requestAnimationFrame(() => {
            ring.style.opacity = "0";
            ring.style.transform = "scale(1.8)";
          });
          setTimeout(() => ring.remove(), 900);
        },
        true,
      );
    },
    { compact },
  );
}

/** Announces the next step: the caption bar, then a pause to read it. */
async function say(page: Page, key: DemoStepKey) {
  const words = captionFor(key);
  await expect(async () => {
    await page.evaluate((w) => {
      const draw = (window as unknown as { __demoCaption?: (words: string) => void }).__demoCaption;
      if (!draw) throw new Error("the caption bar is not installed on this page yet");
      draw(w);
    }, words);
  }, `the caption for “${key}” could not be drawn`).toPass({ timeout: 15_000 });
  await page.waitForTimeout(READ_MS);
}

/** A press, scrolled to first, and a pause so the viewer sees what it did. */
async function press(page: Page, target: Locator) {
  await target.scrollIntoViewIfNeeded();
  await target.click();
  await page.waitForTimeout(AFTER_PRESS_MS);
}

/** Text typed slowly into a box. */
async function typeInto(box: Locator, text: string) {
  await box.click();
  await box.pressSequentially(text, { delay: TYPE_MS });
}

/** A phone folds a console screen's sections; a person taps each open. A laptop folds nothing, so this does nothing there. */
async function openTheFolds(page: Page) {
  // The kit's SectionFold line is the button that controls its section's body (`<id>-body`); openFold leaves an open one alone.
  const lines = page.locator('[data-section] > button[aria-controls$="-body"]');
  for (let i = 0, n = await lines.count(); i < n; i++) await openFold(lines.nth(i));
}

/** A console screen, opened from the menu as the person opens it: the sidebar on a laptop, the drawer on a phone. */
async function openFromMenu(page: Page, path: string) {
  const opener = page.getByRole("button", { name: "Open menu" });
  let menu: Locator;
  if (await opener.isVisible().catch(() => false)) {
    await press(page, opener);
    menu = page.locator(".m-drawer");
    await expect(menu).toBeVisible();
    // The drawer slides in over 220 ms; a press inside that window lands on the backdrop.
    await menu.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)).then(() => undefined)).catch(() => undefined);
  } else {
    menu = page.locator("aside.app-sidebar");
    await expect(menu).toBeVisible();
  }
  const door = visible(menu.locator(`a[href="${path}"], a[href^="${path}?"]`));
  await expect(door, `the menu has no door to ${path}: the walk has to be updated to the screens`).toBeVisible({ timeout: 15_000 });
  await press(page, door);
  await page.waitForURL((u) => u.pathname === path, { timeout: 30_000 });
  await openTheFolds(page);
}

/** The demo club's course, in the catalogue, so the picker finds it by typing: a complete card with one set of tees. */
async function seedTheCourse(id: string) {
  await prisma.courseCatalog.deleteMany({ where: { id } });
  const yards = [...DEMO_COURSE.yards];
  const white = DEMO_COURSE.tees[0];
  await prisma.courseCatalog.create({
    data: {
      id,
      name: DEMO_COURSE.name,
      city: DEMO_CLUB.city,
      state: "OH",
      country: DEMO_CLUB.country,
      par: DEMO_COURSE.pars.reduce((a, b) => a + b, 0),
      pars: JSON.stringify(DEMO_COURSE.pars),
      yards: JSON.stringify(yards),
      strokeIndex: JSON.stringify(DEMO_COURSE.strokeIndex),
      tees: JSON.stringify([{ name: white.name, gender: "any", courseRating: white.courseRating, slopeRating: white.slopeRating, par: white.par, yards: yards.reduce((a, b) => a + b, 0) }]),
    },
  });
}

/** The throwaway club this run made and its sign-in, removed so a second recording starts from nothing. */
async function teardown(email: string, catalogueId: string) {
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  const owned = user ? await prisma.organizationMember.findMany({ where: { userId: user.id }, select: { organizationId: true } }) : [];
  const reached = await prisma.event.findMany({ where: { accounts: { some: { email } } }, select: { organizationId: true } });
  for (const organizationId of new Set([...owned, ...reached].map((o) => o.organizationId))) {
    await prisma.event.deleteMany({ where: { organizationId } });
    const courses = await prisma.course.findMany({ where: { organizationId }, select: { id: true } });
    await prisma.tee.deleteMany({ where: { courseId: { in: courses.map((c) => c.id) } } });
    await prisma.course.deleteMany({ where: { organizationId } });
    await prisma.member.deleteMany({ where: { organizationId } });
    await prisma.organizationMember.deleteMany({ where: { organizationId } });
    await prisma.organization.delete({ where: { id: organizationId } });
  }
  await prisma.user.deleteMany({ where: { email } });
  await prisma.courseCatalog.deleteMany({ where: { id: catalogueId } });
}

/** THE WALK. One page, one recording, the real screens. */
async function recordTheSetup(page: Page, file: string, compact: boolean, email: string) {
  const today = dayIn(process.env.E2E_TZ ?? "");
  const day = addDays(today, 0);
  await installOverlay(page, compact);

  await test.step("the front door: sign up as a golf club", async () => {
    await page.goto("/");
    await landingSettled(page);
    await say(page, "front-door");
    await press(page, page.getByRole("tab", { name: "Sign up", exact: true }));
    await say(page, "sign-up");
    await typeInto(visible(page.getByPlaceholder("Full name")), SECRETARY);
    await typeInto(visible(page.locator("#login-email")), email);
    await typeInto(visible(page.getByPlaceholder("Choose a password")), PASSWORD);
    await press(page, visible(page.getByText("A golf club or course")));
    await press(page, visible(page.getByRole("button", { name: "Create account" })));
  });

  await test.step("the emailed code, typed back", async () => {
    await expect(codeBox(page), "the panel did not ask for the emailed code").toBeVisible({ timeout: 30_000 });
    await say(page, "verify");
    // The test server sends no mail: a known code is put on the code the app made, and the app's own check decides.
    await setKnownCode(email);
    await typeInto(codeBox(page), KNOWN_CODE);
    await press(page, visible(page.getByRole("button", { name: "Confirm email" })));
    await page.waitForURL(/\/choose/, { timeout: 60_000 });
  });

  await test.step("name the tournament and the club, Create tournament", async () => {
    await expect(page.getByLabel("Tournament name")).toBeVisible({ timeout: 30_000 });
    await say(page, "create");
    await typeInto(page.getByLabel("Tournament name"), DEMO_EVENTS.today);
    await press(page, page.getByRole("button", { name: /^A single round/ }));
    await typeInto(page.getByLabel(/Who.s running this\?/), DEMO_CLUB.name);
    const kind = page.getByRole("radiogroup", { name: "What kind of outfit runs it" }).locator("label.seg-opt").filter({ hasText: /club/i }).first();
    await expect(kind).toBeVisible();
    // "Club" is already chosen from the sign-up: pressed only when the screen has not chosen it.
    if (!(await kind.locator("input").isChecked())) {
      await press(page, kind);
      await expect(kind.locator("input")).toBeChecked();
    }
    await press(page, page.getByRole("button", { name: "Create tournament" }));
    await page.waitForURL(/\/registration/, { timeout: 60_000 });
  });

  await test.step("the players, from a list", async () => {
    await expect(page.getByRole("button", { name: "Download template" })).toBeVisible({ timeout: 30_000 });
    await say(page, "players");
    await page.locator('input[type="file"][accept*="csv"]').setInputFiles({ name: "players.csv", mimeType: "text/csv", buffer: Buffer.from(playersCsv(), "utf8") });
    const preview = page.getByTestId("csv-preview");
    await expect(preview.getByText("Check the list")).toBeVisible({ timeout: 20_000 });
    await preview.scrollIntoViewIfNeeded();
    await page.waitForTimeout(READ_MS);
    await press(page, preview.getByRole("button", { name: `Import ${FIELD.length} players` }));
    await expect(page.getByText(new RegExp(`Imported ${FIELD.length}`))).toBeVisible({ timeout: 20_000 });
  });

  await test.step("open entries: the sign-up link", async () => {
    await say(page, "open-entries");
    await press(page, page.getByRole("button", { name: /^Open entries/ }));
    await expect(page.getByRole("button", { name: "Close entries" })).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(READ_MS);
  });

  await test.step("the dates and the course", async () => {
    await openFromMenu(page, "/event");
    await say(page, "course");
    await page.getByLabel("Tournament dates, first day").fill(day);
    await page.getByLabel("Tournament dates, last day").fill(day);
    await page.waitForTimeout(AFTER_PRESS_MS);
    const course = page.getByRole("combobox", { name: "Golf course" });
    await typeInto(course, "North Course");
    // The catalogue's own row, which carries the town: not the "use what you typed" row beside it.
    const option = page.locator('#course-picker-list [role="option"]', { hasText: DEMO_CLUB.city }).first();
    await expect(option, "the course search found nothing").toBeVisible({ timeout: 20_000 });
    await press(page, option);
    await press(page, page.locator("button.btn-primary", { hasText: /Save event|Adding the course/ }));
    await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeVisible({ timeout: 20_000 });
  });

  await test.step("the round: stroke play, scored on net", async () => {
    await openFromMenu(page, "/stages");
    await say(page, "format");
    if (!(await page.getByRole("button", { name: /^Round 1 · / }).count())) {
      await press(page, page.getByRole("button", { name: /^Stroke play round/ }));
      const format = page.getByLabel("Format for every round added");
      if ((await format.inputValue()) !== "Stroke Play") {
        await format.selectOption("Stroke Play");
        await page.waitForTimeout(AFTER_PRESS_MS);
      }
      await press(page, page.getByRole("button", { name: /^Add stroke play round/ }));
      await expect(page.getByRole("button", { name: /^Round 1 · Stroke Play Round/ })).toBeVisible({ timeout: 20_000 });
    }
    // A new round starts on net, which is how a club medal is played; pressed only if it has not.
    const net = page.locator("label.seg-opt", { hasText: /^\s*Net\s*$/ }).first();
    if (!(await net.locator("input").isChecked())) await press(page, net);
    await page.waitForTimeout(READ_MS);
  });

  await test.step("launch the tournament", async () => {
    await openFromMenu(page, "/dashboard");
    await say(page, "launch");
    await press(page, page.getByRole("button", { name: "Launch tournament" }).first());
    await press(page, page.getByRole("dialog").getByRole("button", { name: "Launch tournament" }));
    await expectLaunched(page);
    await page.waitForTimeout(READ_MS);
  });

  await test.step("the tee sheet, drawn and published", async () => {
    await openFromMenu(page, "/foursomes");
    await expect(page.getByRole("heading", { level: 1, name: "Tee sheet" })).toBeVisible();
    await say(page, "tee-sheet");
    const publish = page.getByRole("button", { name: /Save & publish/ });
    await expect(publish, "no draw on the tee sheet to publish").toBeEnabled({ timeout: 20_000 });
    await page.waitForTimeout(READ_MS);
    await say(page, "publish");
    await press(page, publish);
    await press(page, page.getByRole("button", { name: "Publish the tee sheet" }).first());
    await expect(page.getByText(/Published to players/).first()).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(READ_MS);
  });

  await test.step("the first scores: one player's card, typed in", async () => {
    await openFromMenu(page, "/entry");
    await expect(page.getByRole("heading", { level: 1, name: "Score entry" })).toBeVisible({ timeout: 30_000 });
    await say(page, "first-scores");
    const picker = page.getByLabel("Player", { exact: true });
    const [name] = FIELD[0];
    const value = await picker.locator("option", { hasText: name }).first().getAttribute("value");
    expect(value, `${name} is not offered on Score entry`).toBeTruthy();
    await picker.selectOption(value!);
    const full = page.getByRole("button", { name: "Full card" });
    if (await full.count()) await press(page, full);
    for (const [i, against] of CARD_AGAINST_PAR.entries()) {
      const box = page.getByLabel(new RegExp(`^Hole ${i + 1}, par \\d+`)).first();
      const par = Number(/par (\d+)/.exec((await box.getAttribute("aria-label")) ?? "")?.[1]);
      expect(par, `hole ${i + 1} does not say its par`).toBeGreaterThan(2);
      await box.scrollIntoViewIfNeeded();
      await typeInto(box, String(par + against));
      await page.waitForTimeout(250);
    }
    await press(page, page.getByRole("button", { name: /^Save scorecard/ }));
    await expect(page.getByText(/Saved/).first()).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(READ_MS);
  });

  await test.step("the board", async () => {
    await openFromMenu(page, "/leaderboard");
    await say(page, "board");
    await expect(page.locator("main"), "the player's name is not on the board").toContainText(FIELD[0][0], { timeout: 30_000 });
    await page.waitForTimeout(READ_MS * 2);
    await say(page, "the-end");
    await page.waitForTimeout(READ_MS);
  });

  mkdirSync(OUT_DIR, { recursive: true });
  const video = page.video();
  await page.close();
  await video?.saveAs(join(OUT_DIR, file));
}

/** Both recordings: the same walk at a laptop's size and at a phone's. */
function recording(title: string, file: string, size: { width: number; height: number }, who: string, phone: boolean) {
  test.describe(title, () => {
    test.use({
      viewport: size,
      video: { mode: "on", size },
      ...(phone
        ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2, userAgent: devices["Pixel 5"].userAgent }
        : { deviceScaleFactor: 1 }),
    });

    test(`records the end-to-end tournament set-up at ${size.width}x${size.height}`, async ({ page }) => {
      test.skip(process.env.E2E_DEMO_VIDEO !== "1", "the demo video is a recorder: it runs only from the demo-video workflow (E2E_DEMO_VIDEO=1)");
      // FAIL CLOSED: nothing below runs on a database that is not CI's own.
      const refusal = demoVideoRefusal(process.env);
      if (refusal) throw new Error(`refused: ${refusal}`);
      test.setTimeout(900_000);
      const email = `${who}@example.invalid`;
      const catalogueId = `demo-video-${who}-catalogue`;
      await teardown(email, catalogueId);
      await seedTheCourse(catalogueId);
      try {
        await recordTheSetup(page, file, phone, email);
      } finally {
        await teardown(email, catalogueId);
      }
    });
  });
}

test.use({ actionTimeout: 20_000, navigationTimeout: 60_000 });
test.afterAll(async () => {
  await prisma.$disconnect();
});

recording("on a laptop", "setup-desktop-1280x800.webm", { width: 1280, height: 800 }, "quillstone-demo-laptop", false);
recording("on a phone", "setup-phone-393x851.webm", { width: 393, height: 851 }, "quillstone-demo-phone", true);
