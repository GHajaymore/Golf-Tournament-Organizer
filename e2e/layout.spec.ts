import { test, expect, type Page } from "./coverage";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { standaloneScreens, consoleScreens, playerScreens, entryUrl } from "./routes";
import { overflowing } from "./overflow";

const data = JSON.parse(readFileSync(join(process.cwd(), ".e2e", "data.json"), "utf8"));

test.use({ storageState: join(process.cwd(), ".e2e", "organizer.json") });

/**
 * The bugs this file exists for, all of which shipped green:
 *
 *  - /registration scrolled sideways on a phone, because a grid item keeps
 *    `min-width: auto` however tightly you constrain its track.
 *  - the course card was 418px of table inside a 315px column with nothing
 *    scrolling it, so the last holes could not be reached at all.
 *  - /organization ran 4px wide behind a button that would not wrap.
 *
 * A page that scrolls sideways is never intended, so this asserts it for every
 * screen rather than the three that happened to be looked at.
 */

/**
 * Both filesystem walks now live in `./routes`, alongside `standaloneScreens`.
 *
 * They were written here and moved when `legible.spec` needed the same two
 * lists — which is exactly the case the comment at the top of that file makes
 * about `standaloneScreens`: two copies of a walk is how one of them quietly
 * stops covering a route somebody added. The reasoning for deriving them at
 * all, and for the redirect-stub filter, went with them.
 */
const SCREENS = consoleScreens();
const PLAYER_SCREENS = playerScreens();

/**
 * `overflowing` used to live here. It moved to `./overflow` when the league
 * spec needed the same rule — including its exemption for anything inside a
 * horizontal scroller, which is the part that must not exist twice.
 */

/**
 * Every console screen has exactly one h1.
 *
 * None of them had ANY. The page title was a `<h2 style={{ fontSize: 27 }}>`
 * — the same lockup copied into twenty-three files — so every console screen
 * opened its heading outline at level 2 with nothing above it. Measured in a
 * browser on 2026-09-06: `/dashboard` reported `h1Count: 0`.
 *
 * What that costs is not the audit score. A screen reader's first move on an
 * unfamiliar page is to jump to the heading, and "skip to content" has nothing
 * to skip to; a document whose outline starts at h2 reads as a fragment of
 * some larger page that does not exist.
 *
 * SWEPT, not spot-checked, and asserted on the RENDERED page rather than in
 * source. Both halves matter. The title comes from a component on about half
 * these routes — PointsLeaderboard, TeamLeaderboard, RosterClient and others
 * each render their own — so a source assertion would have to know which
 * component each route mounts, and would silently stop covering a route that
 * changed component. And EXACTLY one is the assertion, not at-least-one:
 * several of those components can appear on the same route depending on
 * format, and two h1s is the failure that converting them all invites.
 */
async function hasExactlyOneH1(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
  expect(new URL(page.url()).pathname, `${path} redirected away — not signed in?`).toBe(path);

  const h1s = page.locator("h1");
  const count = await h1s.count();
  const texts = await h1s.allTextContents();
  expect(count, `${path} has ${count} h1s: ${JSON.stringify(texts)}`).toBe(1);
  await expect(h1s.first()).toBeVisible();
  expect((texts[0] ?? "").trim().length, `${path}'s h1 is empty`).toBeGreaterThan(0);
}

for (const path of SCREENS) {
  test(`${path} has exactly one h1`, async ({ page }) => {
    await hasExactlyOneH1(page, path);
  });
}

/**
 * And the player's screens, as a PLAYER.
 *
 * Its own context because the rest of this file is signed in as the organizer,
 * and an organizer opening /me is not the reader this rule is about — a staff
 * account is bounced off some of these, which would assert nothing while
 * looking green.
 */
test.describe("the player shell", () => {
  test.use({ storageState: join(process.cwd(), ".e2e", "player.json") });

  for (const path of PLAYER_SCREENS) {
    test(`${path} has exactly one h1`, async ({ page }) => {
      await hasExactlyOneH1(page, path);
    });
  }
});

/**
 * EVERY ICON ON THE PAGE ACTUALLY DRAWS.
 *
 * Icons are a generated sprite now, referenced with `<use href="#i-…">`. A
 * reference to a symbol that is not in the sprite renders NOTHING — no error,
 * no console warning, no failed request, no layout shift. The element keeps
 * its 1em box and draws empty space, so the build succeeds, the page renders,
 * and an icon is simply gone.
 *
 * `icon-sprite.test.ts` catches the version of this that is visible in source,
 * and bans the names that are assembled at runtime. This is the half that only
 * a rendered page can see: whether the id the component asked for is one the
 * document actually defines. Converting to the sprite produced four such
 * blanks, every one of them through a clean typecheck and a green unit suite.
 *
 * Hidden is not broken — the mobile tab bar is `display: none` on desktop and
 * its icons legitimately have no box.
 */
for (const path of SCREENS) {
  test(`${path} draws every icon it references`, async ({ page }) => {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    expect(new URL(page.url()).pathname, `${path} redirected away — not signed in?`).toBe(path);

    const broken = await page.evaluate(() => {
      const out: Array<{ href: string; reason: string }> = [];
      for (const svg of document.querySelectorAll("svg")) {
        const use = svg.querySelector("use");
        if (!use) continue;
        const cs = getComputedStyle(svg);
        if (cs.display === "none" || cs.visibility === "hidden" || !svg.getClientRects().length) continue;

        const href = use.getAttribute("href") ?? "";
        if (!document.getElementById(href.slice(1))) {
          out.push({ href, reason: "no such symbol in the sprite" });
          continue;
        }
        const box = svg.getBoundingClientRect();
        if (!box.width || !box.height) out.push({ href, reason: "zero-sized" });
      }
      return out;
    });

    expect(broken, `${path}: ${JSON.stringify(broken)}`).toEqual([]);

    // And nothing is still asking for the webfont that was removed.
    const legacy = await page.locator("i.ph").count();
    expect(legacy, `${path} still renders ${legacy} webfont icon(s)`).toBe(0);
  });
}

for (const path of SCREENS) {
  test(`${path} does not scroll sideways`, async ({ page }) => {
    await page.goto(path);
    await page.waitForLoadState("networkidle");

    // Prove we are ON the screen before asserting anything about it.
    //
    // Without this the whole file is worthless: the first run of this suite
    // could not authenticate at all, every route bounced to the landing page,
    // and fifteen specs "passed" having measured the landing page fifteen
    // times. A layout assertion that a redirect can satisfy is not a test.
    expect(new URL(page.url()).pathname, `${path} redirected away — not signed in?`).toBe(path);
    // And that the screen has DRAWN: every console screen has exactly one h1 with words in it (the h1 sweep above),
    // so its words are the content waited for before the error shell's absence means anything.
    await expect(page.locator("h1").first(), `${path} has not drawn its heading`).toHaveText(/\S/);
    await expect(page.locator("#__next_error__")).toHaveCount(0);

    const width = page.viewportSize()?.width ?? 0;
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    const offenders = await overflowing(page);

    expect(
      offenders,
      `${path}: ${offenders.length} element(s) past the right edge — ${JSON.stringify(offenders.slice(0, 3))}`,
    ).toEqual([]);
    expect(scrollWidth, `${path}: body is ${scrollWidth}px in a ${width}px viewport`).toBeLessThanOrEqual(
      width + 1,
    );

    // A screen shown one section at a time (Club settings' tabs, 2026-10-21):
    // the measurement above saw the first section only, so every other one is
    // tapped open and measured the same way.
    const tabs = await page.locator('main [role="tab"]').evaluateAll((els) => els.map((el) => el.id));
    for (const id of tabs) {
      const tab = page.locator(`main [id="${id}"]`);
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      const here = await overflowing(page);
      expect(here, `${path}#${id.replace(/^tab-/, "")}: ${here.length} element(s) past the right edge — ${JSON.stringify(here.slice(0, 3))}`).toEqual([]);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(wide, `${path}#${id.replace(/^tab-/, "")}: body is ${wide}px in a ${width}px viewport`).toBeLessThanOrEqual(width + 1);
    }
  });
}

/**
 * And the screens in neither shell, measured the same way.
 *
 * Sideways scroll and blank icons are the two rules with no legitimate
 * exception anywhere — a page that scrolls sideways is never intended, and an
 * icon that draws nothing is never intended — so they apply out here without
 * qualification.
 *
 * The h1 sweep deliberately does NOT run over these. Not because they should
 * have no heading, but because `/styleguide` is a specimen page whose whole
 * purpose is showing every heading level at once, and asserting "exactly one"
 * there would be asserting against the page's reason to exist. That is a real
 * exception rather than a curated list, and it wants deciding on its own.
 */
for (const path of standaloneScreens()) {
  const url = entryUrl(path);

  test(`${path} does not scroll sideways`, async ({ page }) => {
    await page.goto(url);
    await page.waitForLoadState("networkidle");

    // These sit outside both shells because they run BEFORE a tournament
    // exists, so a redirect here means something different from a redirect
    // inside the console — but it means the same thing for the assertion:
    // whatever was measured was not this screen.
    expect(new URL(page.url()).pathname, `${path} redirected away`).toBe(path);
    // And that the screen has DRAWN words of its own: each of these puts them in its <main>, except the style
    // guide, which has no <main> and leads with its specimen headings. Then the error shell's absence means something.
    await expect(page.locator("main, h1").first(), `${path} has not drawn its content`).toContainText(/\S/);
    await expect(page.locator("#__next_error__")).toHaveCount(0);

    // Measure the page as a reader sees it after scrolling: every section that
    // rises in on scroll (`.reveal`) has risen. Before, its transform was a
    // containing block that hid an overflow: the comparison table's screen-reader
    // labels escaped their scroller once revealed, and phones widened the page to
    // 621px and zoomed out (2026-09-29). A page with nothing to reveal is unchanged.
    await page.evaluate(() => document.querySelectorAll(".reveal").forEach((e) => e.classList.add("seen")));
    await page.waitForTimeout(900);

    const width = page.viewportSize()?.width ?? 0;
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    const offenders = await overflowing(page);

    expect(
      offenders,
      `${path}: ${offenders.length} element(s) past the right edge — ${JSON.stringify(offenders.slice(0, 3))}`,
    ).toEqual([]);
    expect(scrollWidth, `${path}: body is ${scrollWidth}px in a ${width}px viewport`).toBeLessThanOrEqual(
      width + 1,
    );
  });

  test(`${path} draws every icon it references`, async ({ page }) => {
    await page.goto(url);
    await page.waitForLoadState("networkidle");
    expect(new URL(page.url()).pathname, `${path} redirected away`).toBe(path);

    const broken = await page.evaluate(() => {
      const out: Array<{ href: string; reason: string }> = [];
      for (const svg of document.querySelectorAll("svg")) {
        const use = svg.querySelector("use");
        if (!use) continue;
        const cs = getComputedStyle(svg);
        if (cs.display === "none" || cs.visibility === "hidden" || !svg.getClientRects().length) continue;

        const href = use.getAttribute("href") ?? "";
        if (!document.getElementById(href.slice(1))) {
          out.push({ href, reason: "no such symbol in the sprite" });
          continue;
        }
        const box = svg.getBoundingClientRect();
        if (!box.width || !box.height) out.push({ href, reason: "zero-sized" });
      }
      return out;
    });

    expect(broken, `${path}: ${JSON.stringify(broken)}`).toEqual([]);
    const legacy = await page.locator("i.ph").count();
    expect(legacy, `${path} still renders ${legacy} webfont icon(s)`).toBe(0);
  });
}

/**
 * Signing out is reachable without scrolling the sidebar.
 *
 * The sidebar was one scrolling column with the footer pushed down by
 * `margin-top: auto`, which places it at the bottom only while the content
 * fits. It stopped fitting: measured against the seeded demo club at
 * scrollTop 0, 1440x900 hid 172px — Sign out at y=1020, "Viewing as" at
 * y=974 — and 1366x768 hid 304px, taking Messages, Reports & export and the
 * whole Money section with it. On the commonest laptop screen there was no
 * visible way to sign out.
 *
 * This is asserted end-to-end rather than in a unit test because nothing below
 * Playwright can see it: the markup was always present and correct, and every
 * one of those elements would pass `toBeVisible()`. The defect is entirely in
 * where the box landed relative to the viewport, which needs a real viewport
 * of a real height.
 *
 * Desktop runs 1280x900 here, which is inside the range that used to fail, so
 * this cell can express the bug. It is skipped on the phone projects, where
 * the sidebar is replaced by the tab bar and there is nothing to measure.
 */
test("sign out is on screen without scrolling the sidebar", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "no sidebar below the desktop breakpoint");

  await page.goto("/dashboard");
  await page.waitForLoadState("networkidle");
  expect(new URL(page.url()).pathname, "redirected away — not signed in?").toBe("/dashboard");

  const sidebar = page.locator("aside.app-sidebar");
  await expect(sidebar).toBeVisible();
  const signOut = sidebar.locator('button[title="Sign out"]');
  await expect(signOut).toBeVisible();

  const height = page.viewportSize()?.height ?? 0;
  const box = await signOut.boundingBox();
  expect(box, "sign out has no box at all").not.toBeNull();
  expect(
    box!.y + box!.height,
    `sign out ends at ${Math.round(box!.y + box!.height)}px in a ${height}px viewport`,
  ).toBeLessThanOrEqual(height);

  // And the aside itself must not be what scrolls — if it is, the footer is
  // riding on the end of the content again and merely happens to fit today.
  const asideScrolls = await sidebar.evaluate((el) => el.scrollHeight > el.clientHeight + 1);
  expect(asideScrolls, "the sidebar as a whole scrolls; only its nav band should").toBe(false);
});

/**
 * No words in the sidebar are cut off by its edge.
 *
 * Found 2026-10-10 on the first screenshot taken for the landing page: the
 * line under the logo read "From Registration to Recognitic". #801 had raised
 * it from 10.5px to the console's 13px floor five days earlier and it was
 * `nowrap`, so it ran 35px past a 250px sidebar that clips — on every
 * organizer screen, for every club that is not white-label. Nothing saw it:
 * the sidebar clips, so the page never scrolls sideways, and a clipped word
 * is still `toBeVisible()`.
 *
 * So this measures the WORDS, not the boxes: a text node's own drawn extent,
 * against the sidebar's edge. Text the app truncates on purpose — an ellipsis
 * or a line clamp, as on a long club name — is exempt, because that is cut
 * with a mark that says so. The control is the tagline itself: if it is not
 * among the lines measured, this would pass by looking at nothing.
 */
test("no words in the sidebar are cut off by its edge", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "no sidebar below the desktop breakpoint");

  await page.goto("/dashboard");
  await page.waitForLoadState("networkidle");
  expect(new URL(page.url()).pathname, "redirected away — not signed in?").toBe("/dashboard");

  const sidebar = page.locator("aside.app-sidebar");
  await expect(sidebar).toBeVisible();
  const lines = await sidebar.evaluate((aside) => {
    const edge = aside.getBoundingClientRect().right;
    const out: { text: string; past: number }[] = [];
    const walker = document.createTreeWalker(aside, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = (node.textContent ?? "").trim();
      const el = node.parentElement;
      if (!text || !el) continue;
      // Cut on purpose, and marked as cut: not this test's business.
      let truncated = false;
      for (let a: Element | null = el; a && a !== aside; a = a.parentElement) {
        const cs = getComputedStyle(a);
        if (cs.textOverflow === "ellipsis" || (cs.webkitLineClamp && cs.webkitLineClamp !== "none")) truncated = true;
      }
      if (truncated) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const r = range.getBoundingClientRect();
      if (r.width === 0) continue;
      out.push({ text, past: Math.round(r.right - edge) });
    }
    return out;
  });

  expect(
    lines.some((l) => l.text === "From Registration to Recognition."),
    `the tagline was not among the ${lines.length} lines measured`,
  ).toBe(true);
  expect(lines.filter((l) => l.past > 0)).toEqual([]);
});

/**
 * The two things the landing page was failing that only a real request can
 * show.
 *
 * A `main` landmark: the page had none, so a screen-reader user's first move
 * on an unfamiliar page — jump to main — had nowhere to go, and "skip to
 * content" had nothing to skip to. Asserted on the rendered document rather
 * than by searching the source, because `<main>` in the JSX and a main
 * landmark in the accessibility tree are not the same claim: a second one
 * added anywhere later makes both ambiguous, and only counting the rendered
 * result catches that.
 *
 * And `/favicon.ico`: the browser asks for that exact path whether or not a
 * `<link rel="icon">` was supplied, `src/app/icon.svg` did not answer it, and
 * the resulting 404 was logged as a console error on every single visit — the
 * one thing keeping Best Practices off 100. It is generated by
 * `scripts/gen-icons.mjs` from the same mark as every other icon.
 */
test("the landing page has one main landmark and answers /favicon.ico", async ({ browser, request }) => {
  /**
   * SIGNED OUT, in its own context. This file sets `storageState` to the
   * organizer at the top, and a signed-in visit to "/" is redirected — on the
   * client, after the document loads — to /dashboard.
   *
   * The first version of this test did not do that, and it is worth recording
   * what that looked like, because it passed two of its three assertions: the
   * console shell has a `main` of its own, so `toHaveCount(1)` and
   * `getByRole("main")` were both satisfied by a completely different page.
   * Only `main h1` failed, and it failed because the DASHBOARD has no h1 —
   * nothing to do with the landing page this test claims to measure.
   *
   * That is the mirror image of the trap the redirect guard above was written
   * for: that one caught specs measuring the landing page while believing they
   * were on a console screen. This is a spec measuring a console screen while
   * believing it is on the landing page. Hence the explicit pathname
   * assertion below — a landmark test that a redirect can satisfy is not a
   * test.
   */
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  try {
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    expect(new URL(page.url()).pathname, "not on the landing page").toBe("/");

    // Exactly one — zero is the bug that was there, and more than one is the
    // bug somebody introduces while fixing it.
    await expect(page.locator("main")).toHaveCount(1);
    await expect(page.getByRole("main")).toBeVisible();
    // The h1 belongs inside it: a main landmark that excludes the page's own
    // headline is a landmark around the leftovers.
    await expect(page.locator("main h1")).toHaveCount(1);
  } finally {
    await context.close();
  }

  const icon = await request.get("/favicon.ico");
  expect(icon.status(), "GET /favicon.ico").toBe(200);
  const body = await icon.body();
  expect(body.length, "favicon.ico is empty").toBeGreaterThan(0);
  // A real ICO container: reserved 0, type 1. Serving an HTML error page with
  // a 200 would otherwise satisfy the status check.
  expect([body[0], body[1], body[2], body[3]], "not an ICO header").toEqual([0, 0, 1, 0]);
});

/**
 * The front door, measured as a visitor sees it after scrolling.
 *
 * `standaloneScreens()` walks the folders under src/app, so `/` itself — the
 * landing page, the page most visitors see first — was never in the sideways
 * sweep. Twice on 2026-09-29 an absolutely positioned screen-reader label
 * escaped a horizontal scroller once its section had risen into view, and phones
 * widened the page (621px, then 436px) and zoomed out. Every section is risen
 * here before measuring.
 */
test.describe("signed out", () => {
  // The front door is what a visitor who is NOT signed in sees; a signed-in
  // session is sent on to the app.
  test.use({ storageState: { cookies: [], origins: [] } });
  test("the front door does not scroll sideways once every section has risen", async ({ page }) => {
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await expect(page.locator(".thq h1")).toHaveCount(1);
  await page.evaluate(() => document.querySelectorAll(".reveal").forEach((e) => e.classList.add("seen")));
  await page.waitForTimeout(900);
  const width = page.viewportSize()?.width ?? 0;
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth, `/: the page is ${scrollWidth}px in a ${width}px viewport`).toBeLessThanOrEqual(width + 1);
  });
});

test("the public leaderboard fits a phone too", async ({ page }) => {
  // Outside the app shell and outside the auth guard, so it has its own
  // layout and its own chance to be wrong.
  await page.goto(`/live/${data.shareToken}`);
  await page.waitForLoadState("networkidle");

  // Same trap as the redirect guard above: a 404 has no horizontal overflow,
  // so without proving the board rendered this asserts nothing.
  await expect(page.locator("ol li").first()).toBeVisible();

  const width = page.viewportSize()?.width ?? 0;
  expect(await overflowing(page)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
});

/**
 * THE TWO OTHER PAGES UNDER THE BOARD'S LINK (2026-10-24). The filesystem walk
 * above cannot reach a route under `[token]`, so they are named here, as the
 * board is: the event page a secretary sends, and the clubhouse screen for a TV.
 */
test("the event page fits a phone too", async ({ page }) => {
  await page.goto(`/live/${data.shareToken}/event`);
  await page.waitForLoadState("networkidle");
  // As above: prove it rendered, or a 404 passes.
  await expect(page.getByRole("link", { name: "Open the leaderboard" })).toBeVisible();
  const h1s = await page.locator("h1").allInnerTexts();
  expect(h1s, `/live/<token>/event has ${h1s.length} h1s`).toHaveLength(1);
  const width = page.viewportSize()?.width ?? 0;
  expect(await overflowing(page)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
});

test("the clubhouse screen fills the screen and never scrolls", async ({ page }) => {
  await page.goto(`/live/${data.shareToken}?screen=clubhouse`);
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("main", { name: "Clubhouse screen" })).toBeVisible();
  const h1s = await page.locator("h1").allInnerTexts();
  expect(h1s, `the clubhouse screen has ${h1s.length} h1s`).toHaveLength(1);
  const doc = await page.evaluate(() => ({ h: document.documentElement.scrollHeight, w: document.documentElement.scrollWidth, ih: innerHeight, iw: innerWidth }));
  expect(doc.w, "the clubhouse screen scrolls sideways").toBeLessThanOrEqual(doc.iw + 1);
  expect(doc.h, "the clubhouse screen scrolls").toBeLessThanOrEqual(doc.ih + 1);
});
