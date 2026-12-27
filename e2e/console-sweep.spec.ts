import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect, writeFormInventory, type Page } from "./coverage";
import { textUnderTheFloor, illegibleText, undersizedTargets, seriousAxeFaults, TYPE_FLOOR_PX } from "./screen-checks";
import { eachOtherSection } from "./settings-tabs";
import { statusFixture, cardsIn, dayFromNow, prisma } from "./status-fixture";
import { navForRole } from "../src/lib/nav";
import { consoleUrl } from "../src/lib/console-url";
import { builtScreenPaths } from "./console/index";
import { sweep, keyOf, ratchet, knownFile, knownFor, SWEEP_WIDTH, REASON_WITHIN_PX, type Violation } from "./console-sweep";
import { controlsOn, inventoryLine, screenLine } from "./form-controls";
import { joinFormControls } from "../scripts/qa/form-controls.mjs";
import { live } from "./live";

/**
 * THE CONSOLE SWEEP (master backlog J51, the part left unbuilt): every screen
 * the organizer's menu offers, for a tournament being set up and again once it
 * is live with a card in, held to three rules at 320 pixels wide:
 *
 *   sideways-scroll            the page is no wider than the screen
 *   disabled-without-reason    a greyed control says why, on the control
 *                              (`aria-describedby`) or in a sentence within
 *                              96px of it; a save button with nothing to save
 *                              is its own reason, and so is a pager at one
 *                              end of its run
 *   two-primaries              one filled button to a row or card
 *
 * The rules, why 96, what "primary", "row" and "card" mean in the markup, and
 * what each rule cannot see are at the top of `console-sweep.ts`, which the
 * walk and the controls below both call.
 *
 * THE SCREENS COME FROM THE MENU (`navForRole`), not from a list here, so a
 * screen added to the menu is swept the day it is added. Each is asked for,
 * must answer 200, must still be the address asked for (a sign-in page is a
 * 200 too) and must have drawn its heading before anything is measured. A
 * screen shown one section at a time (Club settings' tabs) has each section
 * pressed open and measured, as `layout.spec.ts` does.
 *
 * A RATCHET, NOT A BAN. `console-sweep-known.json` holds today's violations,
 * one line each: "<stage> <screen> :: <rule> :: <the thing>". A violation not
 * on the list fails; a line on the list that is no longer found fails too,
 * until it is deleted, so the list only shrinks and never goes on claiming a
 * fault that is fixed. On either, the test prints the lines to add, the lines
 * to delete, and the whole file as it should now be, ready to paste.
 * The screens are fixed in their own pull requests, not here.
 *
 * WHERE IT RUNS: Chromium at 320 (the `small-phone` project), and nowhere
 * else. The list is one engine's layout at one width; a tablet or another
 * engine draws a different page, and a list held to five engines is five
 * lists. The other sizes and engines keep `layout.spec.ts` for sideways scroll.
 *
 * WHAT IT CANNOT SEE: a screen the menu does not offer this tournament (Teams,
 * Bracket, Team cup, This week: a medal has none of them); anything behind a
 * press other than a tab (a dialog, a folded round, a side panel); a control
 * greyed only while a save is in the air; the stages after live (completed,
 * reopened). One line stands for every control of its kind on a screen, so a
 * second greyed box like one already listed is not news.
 *
 * AND IT TAKES THE INVENTORY (2026-11-11): on every screen and section it
 * measures it also writes down each form control drawn there (`form-controls.ts`),
 * which is what "form controls changed by a test: N of M" is counted against
 * (`scripts/e2e-coverage.mjs`). Inventory only: it judges nothing, and the three
 * rules and the known list are as they were.
 *
 * It SAVES once (the launch), so the service worker is blocked, the save
 * specs' rule. Memory: one browser context and one page, about 150 MB.
 */
// The organizer's lines only: the assistant's walk (`console-sweep-assistant.spec.ts`) keeps its own in the same file.
const WHOLE_LIST: string[] = JSON.parse(readFileSync(join(process.cwd(), "e2e", "console-sweep-known.json"), "utf8"));
const KNOWN = knownFor(WHOLE_LIST, "organizer");
const ASSISTANTS = knownFor(WHOLE_LIST, "assistant");

const ONE_PLACE = "Chromium at 320 only: the known list is one engine's layout at one width";
const elsewhere = (project: string, browserName: string) =>
  project !== "small-phone" || browserName !== "chromium" || !!process.env.E2E_DEVICES || !!process.env.E2E_CHANNEL;

const PAGE = (body: string) =>
  `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>t</title>
  <style>body { margin: 0; font: 14px sans-serif; } button, input { height: 34px; }</style></head><body><main><h1>t</h1>${body}</main></body></html>`;

const rulesOf = (vs: Violation[]) => vs.map((v) => v.rule).sort();

test.describe("the console sweep", () => {
  test("CONTROL: the sweep catches a page that breaks each rule, and passes one that keeps them", async ({ page, browserName }, testInfo) => {
    test.skip(elsewhere(testInfo.project.name, browserName), ONE_PLACE);
    await page.setViewportSize({ width: SWEEP_WIDTH, height: 568 });
    const look = async (body: string) => {
      await page.setContent(PAGE(body));
      return (await sweep(page, { width: SWEEP_WIDTH })).violations;
    };

    // Rule 1: a 400px box on a 320px screen, and the same box in its own scroller.
    expect(rulesOf(await look(`<div style="width: 400px; height: 20px; background: #ccc"></div>`))).toEqual(["sideways-scroll"]);
    expect(await look(`<div style="overflow-x: auto"><div style="width: 400px; height: 20px; background: #ccc"></div></div>`)).toEqual([]);

    // Rule 2: a greyed button that says nothing.
    const bare = await look(`<button class="btn btn-secondary" disabled>Delete round</button>`);
    expect(rulesOf(bare)).toEqual(["disabled-without-reason"]);
    expect(bare[0].sig).toBe(`button.btn.btn-secondary "Delete round"`);
    // A caption beside it is not a reason; nor is a sentence a screen away; nor one that is not drawn.
    expect(rulesOf(await look(`<button disabled>Delete round</button><span>Round one</span>`))).toEqual(["disabled-without-reason"]);
    expect(rulesOf(await look(`<button disabled>Delete round</button><div style="height: 600px"></div><p>Round 1 has scores, so it cannot be deleted.</p>`))).toEqual(["disabled-without-reason"]);
    expect(rulesOf(await look(`<button disabled aria-describedby="why">Delete round</button><div style="height: 600px"></div><p id="why" hidden>Round 1 has scores, so it cannot be deleted.</p>`))).toEqual(["disabled-without-reason"]);
    // The same faults on the app's other shapes: a refused button that stays focusable, and a box in a disabled fieldset.
    expect(rulesOf(await look(`<button aria-disabled="true">Publish to players</button>`))).toEqual(["disabled-without-reason"]);
    expect(rulesOf(await look(`<fieldset disabled style="border: 0"><input type="text" aria-label="Course name"></fieldset>`))).toEqual(["disabled-without-reason"]);
    // And the three ways of saying why: on the control, in a sentence beside it, or being a save button with nothing to save.
    expect(await look(`<button disabled aria-describedby="why">Delete round</button><div style="height: 600px"></div><p id="why">Round 1 has scores, so it cannot be deleted.</p>`)).toEqual([]);
    expect(await look(`<button disabled>Delete round</button><p style="margin: 4px 0 0">Round 1 has scores, so it cannot be deleted.</p>`)).toEqual([]);
    expect(await look(`<div class="card"><button class="btn btn-primary" disabled>Saved</button></div><div style="height: 300px"></div><div class="card"><button class="btn btn-primary" disabled>Save changes</button></div>`)).toEqual([]);

    // A pager at one end of its run is its own reason, by its whole shape: a labelled group of exactly Previous and Next, the other one alive.
    const pager = (prev: string, next: string, group = `role="group" aria-label="Holes"`) =>
      `<div ${group}><button class="btn btn-secondary" ${prev}>Previous</button><button class="btn btn-secondary" ${next}>Next</button></div>`;
    expect(await look(pager("disabled", ""))).toEqual([]);
    expect(await look(pager("", "disabled"))).toEqual([]);
    // …and each thing that is not that shape is still caught: both ends dead, no named group, a lone Next, a third button, other words.
    expect(rulesOf(await look(pager("disabled", "disabled")))).toEqual(["disabled-without-reason", "disabled-without-reason"]); // both dead: each is flagged
    expect(rulesOf(await look(pager("disabled", "", "")))).toEqual(["disabled-without-reason"]);
    expect(rulesOf(await look(pager("disabled", "", `role="group"`)))).toEqual(["disabled-without-reason"]);
    expect(rulesOf(await look(`<div role="group" aria-label="Steps"><button disabled>Next</button></div>`))).toEqual(["disabled-without-reason"]);
    expect(rulesOf(await look(`<div role="group" aria-label="Steps"><button>Previous</button><button disabled>Next</button><button>Skip</button></div>`))).toEqual(["disabled-without-reason"]);
    expect(rulesOf(await look(`<div role="group" aria-label="Steps"><button>Back</button><button disabled>Continue</button></div>`))).toEqual(["disabled-without-reason"]);

    // Rule 3: two filled buttons in one card; one to a card, and one to a row, are fine.
    const two = await look(`<div class="card"><button class="btn btn-primary">Save event</button><button class="btn btn-primary">Publish to players</button></div>`);
    expect(rulesOf(two)).toEqual(["two-primaries"]);
    expect(two[0].sig).toBe("div.card [Publish to players | Save event]");
    expect(rulesOf(await look(`<div><button class="btn btn-primary">Save event</button> <button class="btn btn-primary">Publish to players</button></div>`))).toEqual(["two-primaries"]);
    expect(await look(`<div class="card"><button class="btn btn-primary">Save event</button></div><div class="card"><button class="btn btn-primary">Publish to players</button></div>`)).toEqual([]);
    expect(await look(`<div class="card"><table><tbody><tr><td><button class="btn btn-primary">Approve</button></td></tr><tr><td><button class="btn btn-primary">Approve</button></td></tr></tbody></table></div>`)).toEqual([]);
    // A filled button that is not drawn is not counted.
    expect(await look(`<div class="card"><button class="btn btn-primary">Save event</button><button class="btn btn-primary" hidden>Publish to players</button></div>`)).toEqual([]);

    // All three at once are three findings, each under its own rule.
    expect(rulesOf(await look(`<div style="width: 400px; height: 20px"></div><button disabled>Delete round</button>
      <div class="card"><button class="btn btn-primary">One</button><button class="btn btn-primary">Two</button></div>`))).toEqual(["disabled-without-reason", "sideways-scroll", "two-primaries"]);
  });

  test("every screen on the organizer's menu, setting up and live, keeps the three rules (or is on the known list)", async ({ browser, baseURL, browserName }, testInfo) => {
    test.skip(elsewhere(testInfo.project.name, browserName), ONE_PLACE);
    test.setTimeout(900_000);
    const f = await statusFixture(browser, baseURL, testInfo, {
      family: "sweep",
      rounds: [{ type: "Stroke Play Round", format: "Stroke Play" }],
      saves: true,
    });
    try {
      const page = await f.ctx.newPage();
      await page.setViewportSize({ width: SWEEP_WIDTH, height: 568 });

      // The fixture's own facts, read from it: the names a control may carry, taken out of every signature.
      const players = await prisma.player.findMany({ where: { eventId: f.eventId }, select: { name: true } });
      const names = [...players.map((p) => p.name), "Zz Status Organizer", f.mark];

      // The menu's own answer for the Organizer of a one-round medal: no team round, knockout, cup or league.
      const screens = [...new Set(navForRole("admin", undefined, {}).flatMap((section) => section.items.map((item) => item.href)))];
      expect(screens.length, `the menu gave ${screens.length} screens: ${screens.join(" ")}`).toBeGreaterThan(15);
      for (const must of ["/dashboard", "/event", "/stages", "/registration", "/organization"]) expect(screens, "the menu's list").toContain(must);

      const found = new Set<string>();
      const said: string[] = [];
      const unreached: string[] = [];
      const seen = { disabled: 0, primaries: 0, screens: 0 };
      // The form controls drawn on each screen measured, as ledger lines (the inventory; nothing is judged on it).
      const inventory: string[] = [];

      const walk = async (stage: string) => {
        // The menu's screens, then each redesigned screen built so far (`SCREENS_BUILT`, R1c) at its
        // building address. With every line null that adds nothing; a screen's own PR sets its line.
        const targets = [
          ...screens.map((p) => ({ path: p, at: p, url: `${p}?bust=${Date.now()}` })),
          ...builtScreenPaths().map((p) => ({ path: `${p} [build]`, at: p.split(/[?#]/)[0], url: `${consoleUrl(p, "build")}&bust=${Date.now()}` })),
        ];
        for (const { path, at, url } of targets) {
          const response = await page.goto(url);
          await page.locator("h1").first().waitFor({ timeout: 15_000 }).catch(() => {});
          // ON the screen before anything about it: a redirect to the front door is a 200 that measures nothing.
          const status = response?.status() ?? 0;
          const landed = new URL(page.url()).pathname;
          if (status !== 200 || landed !== at) {
            unreached.push(`${stage} ${path}: answered ${status} and landed on ${landed}`);
            continue;
          }
          if ((await page.locator("#__next_error__").count()) > 0 || !(await page.locator("h1").first().isVisible().catch(() => false))) {
            unreached.push(`${stage} ${path}: drew an error or no heading`);
            continue;
          }
          const look = async (where: string) => {
            const result = await sweep(page, { width: SWEEP_WIDTH, names });
            seen.disabled += result.seen.disabled;
            seen.primaries += result.seen.primaries;
            for (const v of result.violations) {
              const key = keyOf(stage, where, v);
              if (!found.has(key)) said.push(`${key}\n      ${v.detail}`);
              found.add(key);
            }
            // A section's controls belong to its screen: the inventory is keyed by the address, not the tab.
            inventory.push(screenLine(stage, path));
            for (const control of await controlsOn(page)) inventory.push(inventoryLine(stage, path, control, names));
          };
          seen.screens += 1;
          await look(path);
          const tabs = (await page.locator('main [role="tab"]').evaluateAll((els) => els.map((el) => el.id))).filter(Boolean);
          for (const id of tabs) {
            const tab = page.locator(`main [id="${id}"]`);
            await tab.click();
            await expect(tab).toHaveAttribute("aria-selected", "true");
            await look(`${path}#${id.replace(/^tab-/, "")}`);
          }
        }
      };

      // SETTING UP: as the fixture makes it, nothing locked.
      expect(await f.status()).toBe("draft");
      await walk("setting-up");

      // LIVE, with the round's first card in: launched by the Organizer's own press (as
      // `status-stroke.spec.ts` does it), so the locks and the round's shut doors are the app's own.
      const day = dayFromNow(10);
      await prisma.event.update({ where: { id: f.eventId }, data: { dates: "Saturday medal", startOn: day, endOn: day } });
      await page.goto(`/dashboard?bust=${Date.now()}`);
      await live(page.getByRole("button", { name: "Publish to players" }).first(), "Publish to players");
      await page.getByRole("button", { name: "Publish to players" }).first().click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByRole("region", { name: "Still open" })).toBeVisible({ timeout: 15_000 });
      await dialog.getByRole("button", { name: "Publish to players" }).click();
      await expect.poll(f.status, { timeout: 20_000, message: "the press did not launch it" }).toBe("live");
      await cardsIn(f, f.stageIds[0], f.playerIds.slice(0, 1));
      const beforeLive = { ...seen };
      await walk("live");

      // CONTROL ON THE WALK ITSELF: it looked at the app's real buttons, and at real greyed ones
      // (a live tournament with a card in has shut doors; a walk that saw none measured nothing).
      expect(seen.screens, "screens measured").toBeGreaterThan(screens.length);
      expect(seen.primaries, "the walk saw no primary button on any screen").toBeGreaterThan(0);
      expect(seen.disabled - beforeLive.disabled, "the walk saw no disabled control on a live tournament").toBeGreaterThan(0);

      // THE INVENTORY, written before anything below can fail: a walk that finds a new violation
      // has still seen every control. Always said, so the size of the bottom of the fraction is
      // in this job's log; the fraction itself needs every shard's ledger (scripts/e2e-coverage.mjs).
      const inventoryFile = writeFormInventory(inventory);
      const counted = joinFormControls(inventory);
      console.log(
        `[form-controls] inventory: ${counted.total} controls a person could change (and ${counted.neverEnabled} greyed or read-only at both stages) on ${counted.screensWalked} screens, ${counted.stages.join(" and ")}; written to ${inventoryFile}. ` +
          "How many a test changed: node scripts/e2e-coverage.mjs",
      );
      expect(counted.total, "the walk saw no form control on any screen: the inventory would make every figure 0 of 0").toBeGreaterThan(0);

      const { added, gone } = ratchet([...found], KNOWN);
      if (added.length || gone.length || unreached.length) {
        // Printed whole, in the form the list takes, so it can be pasted from the log.
        console.log(
          [
            "",
            "=== CONSOLE SWEEP ===",
            `screens: ${screens.length} from the menu, ${seen.screens} measured across two stages; disabled controls seen: ${seen.disabled}; primaries seen: ${seen.primaries}`,
            `rule 2's distance: ${REASON_WITHIN_PX}px; width: ${SWEEP_WIDTH}px`,
            ...(unreached.length ? ["", "NOT REACHED (never goes on the list; the list below is incomplete while any screen is here):", ...unreached.map((u) => `  ${u}`)] : []),
            "",
            `FOUND AND NOT ON THE LIST (${added.length}): add to e2e/console-sweep-known.json, or fix the screen`,
            ...added.map((k) => `  ${JSON.stringify(k)},`),
            "",
            `ON THE LIST AND NO LONGER FOUND (${gone.length}): delete from e2e/console-sweep-known.json`,
            ...gone.map((k) => `  ${JSON.stringify(k)},`),
            "",
            "EVERYTHING FOUND, WITH WHAT WAS MEASURED:",
            ...said.map((s) => `  ${s}`),
            "",
            "THE WHOLE FILE AS IT SHOULD BE NOW (paste over e2e/console-sweep-known.json):",
            "--- begin console-sweep-known.json ---",
            // The assistant's walk's lines stay in the file this one prints: it holds no ratchet over them.
            knownFile([...found, ...ASSISTANTS]),
            "--- end console-sweep-known.json ---",
            "",
          ].join("\n"),
        );
      }
      expect(unreached, `screens the walk could not measure:\n${unreached.join("\n")}`).toEqual([]);
      expect(added, `new violations (fix the screen; the log above has them in the list's own form):\n${added.join("\n")}`).toEqual([]);
      expect(gone, `fixed now, delete from e2e/console-sweep-known.json:\n${gone.join("\n")}`).toEqual([]);
    } finally {
      await f.done();
    }
  });
});

/**
 * X1: THE BUILT SCREENS, HELD TO ACCESSIBLE, LEGIBLE AND TAPPABLE (QA gate 1 of #1216, "point a11y, legible and
 * touch at `builtScreenPaths()`" before the first preview flip).
 *
 * Every path `builtScreenPaths()` returns is opened on the redesign shell at its building address
 * (`consoleUrl(path, "build")`, as the walk above does), signed in as the e2e organizer, at 320 and at 393 pixels,
 * on the LIGHT ground and on the DARK one (`prefers-color-scheme`), and each section behind a tab is opened and
 * held to the same. Four checks, each one the whole-app spec's own measurement (`e2e/screen-checks.ts`):
 *
 *   a11y       axe, WCAG 2.1 A and AA, serious and critical only (`a11y.spec.ts` runs the same engine on the live screens)
 *   contrast   every leaf of text against what is really behind it: 4.5, or 3 for large type (`legible.spec.ts`)
 *   type       computed text size under 13px, the console's type floor (`console-type-floor.test.ts`; the tab bar and
 *              the scorecard grid are its two exemptions)
 *   touch      a button, link, select or input under 44px tall or 24px wide on a coarse pointer (`touch.spec.ts`)
 *
 * A RATCHET, as the walk above: `built-screen-checks-known.json` holds what is found today, one line each,
 * "<width> <ground> <screen> :: <check> :: <the element>"; a finding not on it fails and names the screen and the
 * element, a line no longer found fails until it is deleted, so the list only shrinks. It started empty; the first
 * CI run's lines are listed, each with its backlog id and date (B187 axe `scrollable-region-focusable`; B189 stepper stops;
 * B190 format chooser; B191 the ZA label; B192 Manage members; B193 13px input and icon button). The wordmark's "HQ" chip is
 * exempt from the type floor in `textUnderTheFloor`, narrowly (QA Director, 4 Dec 2026). The four kinds are independent and
 * always run; the walk prints, per width and ground, on how many screens each ran and fails when any is not all of them. A screen that does not answer 200 at its own
 * address, or draws no heading, is "not reached" and fails; it never goes on the list.
 *
 * Chromium's small-phone project only (one engine, a touch profile), the width set by the test.
 */
const AXE_SOURCE = readFileSync(join(process.cwd(), "node_modules", "axe-core", "axe.min.js"), "utf8");
// A line may carry a dated note after three spaces and `//` ("B187: ... due before train 2"); the key is what comes before it.
const BUILT_KNOWN: string[] = (JSON.parse(readFileSync(join(process.cwd(), "e2e", "built-screen-checks-known.json"), "utf8")) as string[]).map((line) => line.split("   // ")[0]);
const BUILT_WIDTHS = [320, 393] as const;
const BUILT_GROUNDS = ["light", "dark"] as const;

interface BuiltFinding {
  check: "a11y" | "contrast" | "type" | "touch";
  /** What names the element, with no figure that moves between runs. */
  sig: string;
  detail: string;
}

type BuiltKind = BuiltFinding["check"];
const BUILT_KINDS: readonly BuiltKind[] = ["a11y", "contrast", "type", "touch"];

/**
 * The four checks on the page as it stands. THE FOUR ARE INDEPENDENT AND ALWAYS RUN: each is measured in its own
 * block, a throw in one is kept and does not stop the others, and `ran` names every kind that finished, so the
 * walk can count its REACH per kind (a check that quietly did not run reads exactly like a clean screen). The
 * kept errors are thrown only after all four have been tried.
 */
async function builtFindings(page: Page): Promise<{ findings: BuiltFinding[]; ran: BuiltKind[] }> {
  const findings: BuiltFinding[] = [];
  const ran: BuiltKind[] = [];
  const errors: string[] = [];
  const attempt = async (kind: BuiltKind, measure: () => Promise<void>) => {
    try {
      await measure();
      ran.push(kind);
    } catch (e) {
      errors.push(`${kind}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  await attempt("a11y", async () => {
    for (const f of await seriousAxeFaults(page, AXE_SOURCE)) {
      findings.push({ check: "a11y", sig: `${f.rule} ${f.elements[0] ?? ""}`, detail: `${f.impact}: ${f.help}; ${f.elements.join(" | ")}` });
    }
  });
  await attempt("contrast", async () => {
    for (const t of await illegibleText(page)) {
      findings.push({ check: "contrast", sig: `${t.where} "${t.text}"`, detail: `${t.ratio}:1 against ${t.floor}:1, ${t.color}, ${t.size}px` });
    }
  });
  await attempt("type", async () => {
    for (const t of await textUnderTheFloor(page)) {
      findings.push({ check: "type", sig: `${t.where} "${t.text}"`, detail: `${t.size}px, under ${TYPE_FLOOR_PX}px` });
    }
  });
  await attempt("touch", async () => {
    for (const t of await undersizedTargets(page)) {
      findings.push({ check: "touch", sig: `${t.tag.toLowerCase()}.${t.cls.split(" ")[0]} "${t.text}"`, detail: `${t.h}px tall by ${t.w}px wide; the floor is 44px tall and 24px wide (fails on ${[t.h < 44 ? "height" : "", t.w < 24 ? "width" : ""].filter(Boolean).join(" and ")})` });
    }
  });
  if (errors.length) throw new Error(`a check could not run (the others did):\n${errors.join("\n")}`);
  return { findings, ran };
}

test.describe("the built screens: accessible, legible and tappable (X1)", () => {
  test.use({ storageState: join(process.cwd(), ".e2e", "organizer.json") });

  test("CONTROL: each of the four checks catches the fault it is for, and passes a page without it", async ({ page, browserName }, testInfo) => {
    test.skip(elsewhere(testInfo.project.name, browserName), ONE_PLACE);
    const doc = (body: string) =>
      `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>t</title></head><body style="margin: 0; background: #fff"><main><h1 style="font-size: 24px">t</h1>${body}</main></body></html>`;
    const checksOf = async (body: string) => {
      await page.setContent(doc(body));
      const { findings, ran } = await builtFindings(page);
      // Every kind runs on every page, faulty or clean: a kind that did not run is not a pass.
      expect([...ran].sort(), "every kind must have run").toEqual([...BUILT_KINDS].sort());
      return [...new Set(findings.map((f) => f.check))].sort();
    };
    // EACH KIND, AT EACH WIDTH, ON EACH GROUND, by the same function the walk below uses on the real screens.
    for (const width of BUILT_WIDTHS) {
      for (const ground of BUILT_GROUNDS) {
        const at = `at ${width}px on the ${ground} ground`;
        await page.setViewportSize({ width, height: 568 });
        await page.emulateMedia({ colorScheme: ground });
        expect(await checksOf(`<button style="height: 44px; width: 20px; font-size: 14px">S</button>`), `touch ${at}`).toEqual(["touch"]);
        expect(await checksOf(`<p style="font-size: 9px; color: #111">tiny words for reading</p>`), `type ${at}`).toEqual(["type"]);
        expect(await checksOf(`<p style="font-size: 14px; color: #cfcfcf">pale words for reading</p>`), `contrast ${at}`).toEqual(["contrast"]);
        expect(await checksOf(`<button style="height: 44px; width: 120px"></button>`), `a11y ${at}`).toEqual(["a11y"]);
        // A page that keeps all four, so a green walk is not a measurement that sees nothing at all.
        expect(await checksOf(`<p style="font-size: 14px; color: #111">words for reading</p><button style="height: 44px; width: 120px; font-size: 14px">Save</button>`), `clean ${at}`).toEqual([]);
        // THE WORDMARK'S CHIP: exempt from the size floor only inside the lockup and only at its 10px brand floor.
        const lockup = (chip: number) => `<span data-brand><span class="brand-mark" style="font-size: 20px; color: #111">Tourney</span><span class="brand-hq" style="font-size: ${chip}px; color: #111">HQ</span></span>`;
        expect(await checksOf(lockup(10)), `the 10px chip in its lockup ${at}`).toEqual([]);
        expect(await checksOf(lockup(9)), `a 9px chip ${at}`).toEqual(["type"]);
        expect(await checksOf(`<span style="font-size: 10px; color: #111">plain words</span>`), `a plain 10px span ${at}`).toEqual(["type"]);
      }
    }
    // A control that fails on WIDTH only says so, with both figures (it once printed "44px tall; the floor is 44px").
    await page.setContent(doc(`<button style="height: 44px; width: 20px; font-size: 14px">S</button>`));
    const narrow = (await builtFindings(page)).findings.filter((f) => f.check === "touch");
    expect(narrow.map((f) => f.detail)).toEqual(["44px tall by 20px wide; the floor is 44px tall and 24px wide (fails on width)"]);
  });

  for (const width of BUILT_WIDTHS) {
    for (const ground of BUILT_GROUNDS) {
      test(`every built screen at ${width}px on the ${ground} ground keeps the four checks (or is on the known list)`, async ({ page, browserName }, testInfo) => {
        test.skip(elsewhere(testInfo.project.name, browserName), ONE_PLACE);
        test.setTimeout(600_000);
        await page.setViewportSize({ width, height: 800 });
        await page.emulateMedia({ colorScheme: ground });
        expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches), "this project is not a touch one: the touch check would measure nothing").toBe(true);

        const prefix = `${width} ${ground} `;
        const paths = builtScreenPaths();
        expect(paths.length, "builtScreenPaths() returned no screen").toBeGreaterThan(0);
        const found = new Map<string, string>();
        const unreached: string[] = [];
        let screens = 0;
        let controls = 0;
        // REACH, per kind: on how many screens and sections each of the four checks actually ran.
        const reach: Record<BuiltKind, number> = { a11y: 0, contrast: 0, type: 0, touch: 0 };

        const look = async (where: string) => {
          screens += 1;
          controls += await page.locator("button, a, select, input").count();
          const { findings, ran } = await builtFindings(page);
          for (const kind of ran) reach[kind] += 1;
          for (const f of findings) {
            const key = `${prefix}${where} :: ${f.check} :: ${f.sig}`;
            if (!found.has(key)) found.set(key, f.detail);
          }
        };

        for (const p of paths) {
          const at = p.split(/[?#]/)[0];
          const response = await page.goto(`${consoleUrl(p, "build")}&bust=${Date.now()}`).catch(() => null);
          await page.locator("h1").first().waitFor({ timeout: 15_000 }).catch(() => {});
          const status = response?.status() ?? 0;
          const landed = new URL(page.url()).pathname;
          if (status !== 200 || landed !== at) {
            unreached.push(`${prefix}${p}: answered ${status} and landed on ${landed}`);
            continue;
          }
          if ((await page.locator("#__next_error__").count()) > 0 || !(await page.locator("h1").first().isVisible().catch(() => false))) {
            unreached.push(`${prefix}${p}: drew an error or no heading`);
            continue;
          }
          await look(p);
          await eachOtherSection(page, (section) => look(`${p}#${section}`));
        }

        // CONTROL ON THE WALK: it opened the screens and found buttons and links to measure.
        expect(screens, "no built screen was measured").toBeGreaterThan(0);
        expect(controls, "the built screens drew no button, link or field: nothing was measured").toBeGreaterThan(0);

        // REACH LINE, always said, then held: every kind ran on every screen and section, so none is 0.
        console.log(`[built-screens] ${width}px ${ground}: a11y ${reach.a11y}, contrast ${reach.contrast}, type ${reach.type}, touch ${reach.touch} of ${screens} screens and sections`);
        for (const kind of BUILT_KINDS) {
          expect(reach[kind], `the ${kind} check ran on ${reach[kind]} of ${screens} screens and sections at ${width}px on the ${ground} ground: a check that did not run reads as a clean screen`).toBe(screens);
        }

        const known = BUILT_KNOWN.filter((line) => line.startsWith(prefix));
        const { added, gone } = ratchet([...found.keys()], known);
        if (added.length || gone.length || unreached.length) {
          console.log(
            [
              "",
              `=== BUILT SCREENS, ${width}px, ${ground} ground: ${screens} screens and sections, ${controls} controls ===`,
              ...(unreached.length ? ["NOT REACHED (never goes on the list):", ...unreached.map((u) => `  ${u}`), ""] : []),
              `FOUND AND NOT ON THE LIST (${added.length}): add to e2e/built-screen-checks-known.json, or fix the screen`,
              ...added.map((k) => `  ${JSON.stringify(k)},   // ${found.get(k)}`),
              "",
              `ON THE LIST AND NO LONGER FOUND (${gone.length}): delete from e2e/built-screen-checks-known.json`,
              ...gone.map((k) => `  ${JSON.stringify(k)},`),
              "",
            ].join("\n"),
          );
        }
        expect(unreached, `built screens that could not be measured:\n${unreached.join("\n")}`).toEqual([]);
        expect(added.map((k) => `${k}   // ${found.get(k)}`), `new findings (fix the screen; the log has them in the list's own form):`).toEqual([]);
        expect(gone, `fixed now, delete from e2e/built-screen-checks-known.json:\n${gone.join("\n")}`).toEqual([]);
      });
    }
  }
});
