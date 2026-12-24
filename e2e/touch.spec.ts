import { test, expect, type Page } from "./coverage";
import { join } from "node:path";
import { routesForTier } from "../src/lib/nav";
import { consoleScreens, standaloneScreens, entryUrl } from "./routes";
import { eachOtherSection } from "./settings-tabs";
import { undersizedTargets } from "./screen-checks";
import { expectAtLeastPx } from "./at-least-px";
import { buttonFaults } from "./overflow";

test.use({ storageState: join(process.cwd(), ".e2e", "organizer.json") });

/**
 * The console must stay dense on a desktop pointer, and the app must have
 * reachable targets on a touch one.
 *
 * These two assertions are the same rule read from both sides, and neither is
 * meaningful alone: raising every control to 44px would have quietly bloated
 * the organizer's console, which is a real cost to the person who spends
 * hours in it. The gate is `@media (pointer: coarse)` — the pointing device,
 * not the window width — so a narrow desktop window keeps the dense layout.
 *
 * The first version of that rule silently did not apply to `.btn` at all:
 * Next's CSS chunker does not preserve `@import`-first order, so
 * design-system.css lands after globals.css and won at equal specificity.
 * Nothing failed. That is why this is measured in a built app rather than
 * asserted about a stylesheet.
 */

test("controls are thumb-sized on a phone and dense on a desktop", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.locator("main h1").first(), "the dashboard has not drawn its heading").toBeVisible();

  const coarse = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
  const btn = await page
    .locator(".btn")
    .filter({ has: page.locator(":scope:visible") })
    .first()
    .boundingBox()
    .catch(() => null);

  const height = await page.evaluate(() => {
    const el = [...document.querySelectorAll<HTMLElement>(".btn")].find(
      (b) => b.getBoundingClientRect().height > 0,
    );
    return el ? Math.round(el.getBoundingClientRect().height) : null;
  });

  expect(height, "no visible button found to measure").not.toBeNull();

  // Branch on the pointer the browser actually reports, not on the project's
  // name. Naming one project "phone" and matching that string meant a second
  // touch profile — the 320px one — silently took the desktop branch and
  // asserted the opposite of what it should have.
  if (coarse) {
    expectAtLeastPx(height!, 44, `touch button is ${height}px; iOS asks 44pt and Android 48dp`);
  } else {
    expect(
      height!,
      `desktop button is ${height}px — the console's density must not follow the phone`,
    ).toBeLessThanOrEqual(36);
  }
  expect(btn === null || btn.width > 0).toBeTruthy();
});


/**
 * The same, over every section of a screen shown one at a time.
 *
 * A control in a section behind a tab has no box until its tab is opened, so
 * `undersizedTargets` passes it whatever its size: Club settings was measured
 * on its first section and nothing else. Each other section is tapped open and
 * measured, and what it finds is filed under `#section`, so a failure names
 * the section a person has to open to meet it.
 */
async function undersizedInEverySection(page: Page) {
  const small: Array<Awaited<ReturnType<typeof undersizedTargets>>[number] & { section?: string }> = [
    ...(await undersizedTargets(page)),
  ];
  const sections = await eachOtherSection(page, async (section) => {
    for (const t of await undersizedTargets(page)) small.push({ ...t, section });
  });
  return { small, sections };
}

/**
 * THE TOUCH FLOOR IS SWEPT, not spot-checked.
 *
 * This measured `/dashboard` and nothing else, which is the wrong route for
 * the question twice over: it is one screen out of twenty-three, and it is an
 * AT-DESK screen — the very one the density assertion above pins at ≤36px. So
 * the app's only touch-minimum check was aimed at the screen least likely to
 * want a 44px control, and every screen actually worked outdoors — Score
 * entry, the Tee sheet, the live board — had no touch assertion at all.
 *
 * The routes come from `routesForTier("on-course")`, which reads the tier off
 * the nav item, so a screen added to the sidebar is graded the day it is
 * added. See `nav.ts` for why the split is by WHERE a screen is used rather
 * than by who uses it.
 *
 * This does not narrow what is swept anywhere else: `layout.spec` still walks
 * the filesystem and measures every route at every viewport. The tier only
 * decides where the 44px floor applies on top of that, and `nav-tier.test.ts`
 * asserts that distinction so it cannot quietly become a filter.
 */
for (const route of routesForTier("on-course")) {
  test(`nothing tappable on ${route} is smaller than the platform minimum`, async ({ page }) => {
    const coarse = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
    test.skip(!coarse, "a touch-size rule only applies to touch");

    const res = await page.goto(route);
    // A redirect is a legitimate answer — /me bounces an organizer who is not
    // in the field, and /leaderboard bounces in a blind event. What is not
    // legitimate is a 5xx, and skipping quietly on one would hide it.
    expect(res?.status(), `${route} did not render`).toBeLessThan(500);
    await page.locator("main h1").first().waitFor({ timeout: 15_000 }).catch(() => {});

    const { small } = await undersizedInEverySection(page);
    expect(small, `${route} has sub-44px targets: ${JSON.stringify(small)}`).toEqual([]);
  });
}

/**
 * THE COUNTER-EXAMPLE, and the reason the tier is not a licence.
 *
 * `/dashboard` is at-desk, and this still holds it to 44px on a coarse
 * pointer. That is deliberate: "at-desk" describes where a screen is USUALLY
 * worked, not a promise that nobody will ever open it on a phone — the console
 * has a shipped phone mode below 820px, and an organizer does check the
 * dashboard from the first tee.
 *
 * So the tier decides where the floor is enforced ADDITIONALLY, never where it
 * is waived. Delete this test and "at-desk" quietly becomes an exemption,
 * which is the reading that ends with an untappable console on a phone.
 */
test("even an at-desk screen stays tappable on a phone", async ({ page }) => {
  const coarse = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
  test.skip(!coarse, "a touch-size rule only applies to touch");

  await page.goto("/dashboard");
  await expect(page.locator("main h1").first(), "the dashboard has not drawn its heading").toBeVisible();

  const { small } = await undersizedInEverySection(page);
  expect(small, `sub-44px targets: ${JSON.stringify(small)}`).toEqual([]);
});

/**
 * THE SIGNED-OUT SIGN-IN FORM, which every other test here cannot see.
 *
 * This file signs in as the organizer before measuring anything, so the one
 * form a stranger meets first — Log in / Sign up on the landing — was never
 * measured. On 2026-09-28 the landing session measured it by hand at 1440,
 * 1024, 390 and 320: the tabs were 30px tall, "Forgot?" a 40x12 button and the
 * password eye 28x28. It is not the console, so there is no desk density to
 * protect: the floor applies at every pointer.
 */
test.describe("signed out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("the landing's sign-in form clears the touch minimum", async ({ page }) => {
    const res = await page.goto("/");
    expect(res?.status(), "the landing did not render").toBeLessThan(400);
    const tabs = page.getByRole("tablist", { name: "Log in or sign up" });
    await expect(tabs, "the sign-in form is not on the landing").toBeVisible();

    const small = await page.evaluate(() => {
      const root = document.querySelector('[role=tablist][aria-label="Log in or sign up"]')?.parentElement;
      if (!root) return ["no form root"];
      return [...root.querySelectorAll<HTMLElement>("button")]
        .filter((b) => b.getBoundingClientRect().width > 0)
        .filter((b) => {
          const r = b.getBoundingClientRect();
          return r.height < 44 || r.width < 24;
        })
        .map((b) => `${(b.textContent || b.getAttribute("aria-label") || "").trim()} ${Math.round(b.getBoundingClientRect().width)}x${Math.round(b.getBoundingClientRect().height)}`);
    });
    // The control: the form's own buttons were found at all.
    const count = await page.evaluate(
      () => document.querySelector('[role=tablist][aria-label="Log in or sign up"]')?.parentElement?.querySelectorAll("button").length ?? 0,
    );
    expect(count, "measured no buttons — the sweep would pass on nothing").toBeGreaterThanOrEqual(4);
    expect(small, `sub-44px targets in the sign-in form: ${JSON.stringify(small)}`).toEqual([]);
  });
});

/**
 * AND THE SCREENS THAT ARE IN NO SIDEBAR AT ALL.
 *
 * The sweep above reads `routesForTier("on-course")`, which reads the tier off
 * the NAV ITEM — so a screen that is not in the sidebar is graded by nothing.
 * `/match/new` is exactly that: it is reached from `/choose` and from the
 * event switcher, never from the nav, and by 2026-09-08 it had a member-search
 * dropdown, five round-type cards, a money picker, add and remove buttons and
 * a dozen `minHeight: 44` declarations that nothing had ever measured.
 *
 * It is also, by this file's own definition, the most on-course screen in the
 * app: "read or tapped outdoors, one-handed, on a phone" describes somebody
 * standing on the first tee setting up the round they are about to play.
 *
 * The floor applies to ALL of them rather than to a chosen few, which is the
 * same reasoning as the at-desk counter-example below: the tier decides where
 * the floor is enforced ADDITIONALLY, never where it is waived. `/privacy` and
 * `/styleguide` are not on-course screens and are held to it anyway, because
 * "nobody taps this outdoors" is a guess and a 44px control costs nothing.
 *
 * One list, shared with `layout.spec` — two copies of a filesystem walk is how
 * one of them quietly stops covering a route somebody added.
 */
for (const path of standaloneScreens()) {
  test(`nothing tappable on ${path} is smaller than the platform minimum`, async ({ page }) => {
    const coarse = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
    test.skip(!coarse, "a touch-size rule only applies to touch");

    const res = await page.goto(entryUrl(path));
    expect(res?.status(), `${path} did not render`).toBeLessThan(500);
    await page.locator("main h1").first().waitFor({ timeout: 15_000 }).catch(() => {});

    // Prove we are ON the screen. These run before a tournament exists, so a
    // redirect means something different here from inside the console — but it
    // means the same thing for the assertion: whatever was measured was not
    // this screen, and measuring the landing page instead is how a sweep goes
    // green having checked nothing.
    expect(new URL(page.url()).pathname, `${path} redirected away`).toBe(path);

    const { small } = await undersizedInEverySection(page);
    expect(small, `${path} has sub-44px targets: ${JSON.stringify(small)}`).toEqual([]);
  });
}

/**
 * AND EVERY CONSOLE SCREEN SHOWN IN TABS, AT DESK OR NOT.
 *
 * Club settings is an at-desk screen, so the on-course sweep above never
 * opens it; and when its sections became tabs (2026-10-21) the one check
 * that could have reached them by width — a box — could only see the first
 * one. A screen with tabs is a screen with sections a person opens one by one
 * on a phone, so every section is held to the floor, the first included —
 * the same reasoning as the at-desk counter-example: the tier decides where
 * the floor is enforced additionally, never where it is waived.
 *
 * The screens are found by opening every console screen and looking for tabs
 * that hide a section, not listed: Tournament details is next.
 */
test("every section of a screen shown in tabs clears the touch minimum", async ({ page }) => {
  const coarse = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
  test.skip(!coarse, "a touch-size rule only applies to touch");
  test.setTimeout(600_000);

  const tabbed: string[] = [];
  const faults: string[] = [];
  for (const path of consoleScreens()) {
    const res = await page.goto(path).catch(() => null);
    if (!res || res.status() >= 400) continue;
    await page.locator("main h1").first().waitFor({ timeout: 15_000 }).catch(() => {});
    if (new URL(page.url()).pathname !== path) continue;
    if ((await page.locator('main [role="tab"][aria-controls]').count()) === 0) continue;
    tabbed.push(path);
    const { small, sections } = await undersizedInEverySection(page);
    expect(sections, `${path} has tabs and none of them opened another section`).toBeGreaterThan(0);
    for (const t of small) faults.push(`${path}${t.section ? `#${t.section}` : ""}: ${JSON.stringify(t)}`);
  }
  console.log(`[touch] screens in tabs, every section measured: ${tabbed.join(", ") || "none"}`);
  // CONTROL: the sweep found the screen it was written for. Without it a walk
  // that reached no tabbed screen at all would pass on nothing.
  expect(tabbed, "Club settings was not found as a screen in tabs — not signed in?").toContain("/organization");
  expect(faults, `sub-44px targets in a section behind a tab:\n${faults.join("\n")}`).toEqual([]);
});

/**
 * A BUTTON THAT SAYS A NAME, ON ONE LINE, LOOKS LIKE ANY OTHER (QA, 23 Dec 2026). `btn-name` lets a long name wrap, and most names are
 * short: so with a short one it has to be the same button, as wide, with its words in the same place. At a desk the same height
 * too, and so has a `btn-block`, which shares the rule; under a finger it is 48px tall, 4 more than the rest, by design. Drawn for
 * the test side by side on the app's own page with the app's own stylesheet, measured, and taken away again.
 *
 * WHAT IT CANNOT SEE: a height a button writes on itself, which is the same at a desk as under a finger.
 */
test("a button that says a short name looks like any other button", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.locator("main .btn").first(), "the dashboard has drawn no button").toBeVisible();
  const drawn = await page.evaluate(() => {
    const row = document.createElement("div");
    row.style.cssText = "display: flex; flex-wrap: wrap; align-items: flex-start; gap: 8px";
    document.querySelector("main")!.append(row);
    const look = (cls: string, icon: boolean) => {
      const b = document.createElement("button");
      b.className = `btn btn-secondary ${cls}`;
      b.innerHTML = `${icon ? '<svg width="1em" height="1em"></svg>' : ""} Zz Ann Ash`;
      row.append(b);
      const box = b.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(b.lastChild!);
      const words = range.getBoundingClientRect();
      return { tall: box.height, wide: box.width, wordsIn: words.left - box.left, wordsDown: (words.top + words.bottom) / 2 - (box.top + box.bottom) / 2 };
    };
    const all = {
      plain: look("", false), name: look("btn-name", false),
      plainWithIcon: look("", true), nameWithIcon: look("btn-name", true),
      block: look("btn-block", false).tall,
      finger: matchMedia("(pointer: coarse)").matches,
    };
    row.remove();
    return all;
  });
  const { plain, name, plainWithIcon, nameWithIcon, block, finger } = drawn;
  expect(plain.tall, "CONTROL: the stylesheet has not dressed the plain button").toBeGreaterThanOrEqual(finger ? 44 : 34);
  const tall = finger ? 48 : plain.tall;
  // Within a pixel, which is the browser's own rounding: what is different, by its name.
  const differs = (is: typeof plain, want: typeof plain) =>
    (Object.keys(want) as (keyof typeof plain)[]).filter((k) => Math.abs(is[k] - want[k]) > 1).map((k) => `${k}: ${is[k]}px, not ${want[k]}px`);
  expect(differs(name, { ...plain, tall }), "with no icon").toEqual([]);
  expect(differs(nameWithIcon, { ...plainWithIcon, tall }), "beside an icon").toEqual([]);
  expect(Math.abs(block - plain.tall), `a block button on one line is ${block}px tall, any other ${plain.tall}px`).toBeLessThanOrEqual(1);
});

/**
 * CONTROL FOR THE MEASURE ITSELF (`buttonFaults`, e2e/overflow.ts). Until 24 Dec 2026 it looked at the screen's edge only, so words
 * that ran out of their own button and stopped short of that edge read as right. Drawn on a page of its own, so that what is measured
 * is the measure and not the app's stylesheet: one button whose words spill, and every way the words may be longer than the button
 * and still be right.
 */
test("CONTROL: the button measure sees words wider than their own button, and lets a button cut or scroll them", async ({ page }) => {
  const words = "Zz Ann Featherstone Ravenscroft";
  // Each button is 120px wide and about 200px of words, 60px in from the left: whatever spills is still on the screen.
  const drawn = (id: string, style: string, inside = words) => `<div id="${id}" class="row"><button class="btn" style="${style}">${inside}</button></div>`;
  await page.setViewportSize({ width: 320, height: 568 });
  await page.setContent(`<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>t</title><style>
    body { margin: 0; font-family: sans-serif; }
    .row { margin: 8px 0 8px 60px; width: 200px; }
    .btn { display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box; width: 120px; min-height: 60px;
      padding: 6px 8px; font: 11px/1.3 sans-serif; white-space: nowrap; }
  </style></head><body>
    ${drawn("spills", "")}
    ${drawn("wraps", "white-space: normal")}
    ${drawn("grows", "width: auto")}
    ${drawn("cuts", "display: block; overflow: hidden; text-overflow: ellipsis")}
    ${drawn("cuts-inside", "", `<span style="min-width: 0; overflow: hidden; text-overflow: ellipsis">${words}</span>`)}
    ${drawn("scrolls", "display: block; overflow-x: auto")}
  </body></html>`);

  const spilt = await buttonFaults(page, words, "#spills");
  // One fault and no other: nothing is past the screen's edge, which is what hid it.
  expect(spilt).toEqual([expect.stringMatching(/run \d+px past its own edge; the button is 120px wide$/)]);
  expect(Number(/run (\d+)px/.exec(spilt[0])![1]), "the words spill by a sliver, so this proves little").toBeGreaterThan(8);
  // Of several, the one furthest out is answered for, by its own edge too.
  expect(await buttonFaults(page, words)).toEqual(spilt);
  for (const right of ["wraps", "grows", "cuts", "cuts-inside", "scrolls"]) {
    expect(await buttonFaults(page, words, `#${right}`), right).toEqual([]);
  }
});
