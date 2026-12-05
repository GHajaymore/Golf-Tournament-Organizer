import { createHmac } from "node:crypto";
import { test, expect, closeAll, type Page, type BrowserContext } from "./coverage";
import { statusFixture, cardsIn, dayFromNow, prisma } from "./status-fixture";
import { sessionOf, signInWith } from "./rounds-fixture";
import { sweep } from "./console-sweep";
import { watchPageErrors } from "./page-errors";
import { inViewOnceSettled } from "./refusal-in-view";
import { consoleUrl, type ConsoleMode } from "../src/lib/console-url";
import { SCREEN_KEYS } from "../src/lib/domain/console-merges";
import type { Role } from "../src/lib/roles";
import {
  ALL_KEYS_GROUNDS,
  ALL_KEYS_WIDTHS,
  allKeysMode,
  doorFindings,
  doorsFor,
  landingRefusal,
  pathOf,
  roomsFor,
  shownIn,
  withBust,
  type DoorIds,
  type Landing,
} from "./all-keys";

/**
 * R15: THE ALL-KEYS SWEEP (switch-on plan of 4 Dec 2026, section 4, Wed 9 Dec; test plan for train 3).
 *
 * With EVERY one of the console redesign's fifteen keys shown (`e2e/all-keys.ts` says which address shows them all, and
 * the test first proves it does), each redesigned screen is opened as the person who uses it, and each door the redesign
 * MOVES (`MOVES` through `relocate`, as `movedDoor` turns it for a card) is pressed by address as the person it moves
 * for:
 *
 *   the Organizer   a zz- club's owner, the event's Admin, signed in with `signedInNow` (the status fixture): every room
 *   the Assistant   an Account of role "assistant" on the event and no seat at the club, signed in with `signedInNow`:
 *                   every room an assistant may open
 *   a Player        a signed-in player of the field (`signedInNow`): /me, then every room a player may open; and the
 *                   same player's phone on /play holding the round's code (`ng_play`, as `createPlaySession` signs it)
 *
 * on a medal that is LIVE with its first card in (launched by the Organizer's own press, as the console sweep does), at
 * the `phone` project's 393 px and the `desktop` project's 1280 px, on the LIGHT ground and on the DARK one
 * (`prefers-color-scheme`). Each screen, each section behind a tab on a staff screen, and each door's landing must:
 *
 *   - answer 200 AT THE ADDRESS ASKED FOR, with a heading and no error page: a door that lands on `?denied=` (the role's
 *     landing, `deniedLanding`) or any other address is REFUSED, and is a finding (`landingRefusal`);
 *   - not scroll sideways at its width (the console sweep's own `sideways-scroll` rule, measured by `sweep`);
 *   - throw nothing and log no console error (`pageerror`, and `console` messages of type "error").
 *
 * The doors are also judged before any browser opens (`doorFindings`): with every screen shown each one must move, and
 * into a room its person may open.
 *
 * CONTROLS, IN THE SAME RUN (docs/claude/sweeps-and-screen-walks.md: a sweep that finds nothing may be broken):
 *   - the instruments: a page 2000 px wide is caught as sideways scroll at this width, and a `console.error` is heard;
 *   - the ground: the page reads `prefers-color-scheme` as the ground asked for;
 *   - A KNOWN-REFUSING SCREEN, pressed: the Assistant opens Club settings and the Player opens Winners & money. Each must
 *     be judged REFUSED by the same `landingRefusal` the walk uses, and the refusal said in words (`DeniedNotice`) must
 *     be IN VIEW once the page has settled (`inViewOnceSettled`): the one refusal this sweep presses is where it lands.
 *   - reach: every person measured at least one screen, the Organizer and the Assistant each pressed doors.
 *   The unit half (`src/lib/__tests__/all-keys-sweep.test.ts`) hands the judges a deliberately broken door and a refused
 *   landing and watches each named.
 *
 * NOT HERE, ON PURPOSE: 320 px (X1 checks every built screen at 320 on both grounds, Ajay's ruling of 4 Dec; the console
 * sweep holds 320's sideways rule); accessibility, contrast, type size and touch targets (X1); words, order and anything
 * behind a press other than a tab (the persona walk, R16). A screen the fixture's medal does not draw (a bracket, a cup, a
 * league week) is opened only as the door that leads to its view of the board.
 *
 * Chromium on the `phone` and `desktop` projects only. Saves once (the launch), so the service worker is blocked, the
 * save specs' rule. Every row is the fixture's: `zz-status-allkeys…`, invented names, `@example.invalid`, deleted in a
 * `finally`. To run it alone: `npx playwright test e2e/all-keys-sweep.spec.ts --project=phone --project=desktop`.
 */

const ONE_PLACE = "R15 runs on Chromium at 393 (phone) and 1280 (desktop); 320 is X1's, on the small phone";
const elsewhere = (project: string, browserName: string) =>
  !["phone", "desktop"].includes(project) || browserName !== "chromium" || !!process.env.E2E_DEVICES || !!process.env.E2E_CHANNEL;

const secret = process.env.AUTH_SECRET ?? "dev-secret";
const sign = (v: string) => `${v}.${createHmac("sha256", secret).update(v).digest("base64url")}`;
const fingerprint = (v: string) => createHmac("sha256", secret).update(v).digest("base64url");
/** A play session as `createPlaySession` signs it: the cookie a phone holds after the round's code and a name. */
const playCookie = (stageId: string, playerId: string, accessCode: string) =>
  sign(`${stageId}:${playerId}:${Date.now() + 12 * 60 * 60 * 1000}:${fingerprint(`round-code:${accessCode}`).slice(0, 16)}`);
const ALPHABET = "ABCDEFGHJKMNPQRTWXYZ2346789";
const roundCode = () => "ZZ" + Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join("");

/** The refused-visit notice (`DeniedNotice`): "<screen> is for the tournament's organizer, so it can't open for you." */
const deniedNotice = (page: Page) => page.locator('p[role="status"]').filter({ hasText: /can.t open for you/ });

let bust = 0;

interface Walk {
  findings: string[];
  errors: string[];
  screens: number;
  sections: number;
  doors: number;
}

/** Hear a page's thrown errors and its console errors, filed under who was looking and where. */
function listen(page: Page, who: string, walk: Walk): void {
  watchPageErrors(page, walk.errors, who);
  page.on("console", (m) => {
    if (m.type() === "error") walk.errors.push(`${who} ${new URL(page.url()).pathname}: console error: ${m.text().slice(0, 300)}`);
  });
}

/** Does the page scroll sideways at its width: the console sweep's own rule, its other two rules left to the 320 walk. */
async function sideways(page: Page, who: string, where: string, walk: Walk): Promise<void> {
  const width = page.viewportSize()?.width ?? 0;
  const { violations } = await sweep(page, { width });
  for (const v of violations.filter((x) => x.rule === "sideways-scroll")) walk.findings.push(`${who} ${where}: scrolls sideways at ${width}px; ${v.detail}`);
}

/** Open an address and read where it ended. */
async function land(page: Page, href: string): Promise<Landing> {
  const response = await page.goto(withBust(href, ++bust)).catch(() => null);
  await page.locator("h1").first().waitFor({ timeout: 15_000 }).catch(() => {});
  const landed = new URL(page.url());
  return {
    status: response?.status() ?? 0,
    asked: href,
    landedPath: landed.pathname,
    landedSearch: landed.search,
    heading: await page.locator("h1").first().isVisible().catch(() => false),
    errorPage: (await page.locator("#__next_error__").count()) > 0,
    deniedSaid: await deniedNotice(page).isVisible().catch(() => false),
  };
}

/** Open a screen as this person and hold it to the rules; false when it never drew (the finding says why). */
async function visit(page: Page, who: string, href: string, walk: Walk): Promise<boolean> {
  const landing = await land(page, href);
  const refused = landingRefusal(landing);
  if (refused) {
    walk.findings.push(`${who} ${href}: ${refused}`);
    return false;
  }
  await sideways(page, who, pathOf(href), walk);
  return true;
}

/** Each section behind a tab, opened in turn as a person taps it, and held to the same sideways rule. */
async function eachSection(page: Page, who: string, where: string, walk: Walk): Promise<void> {
  const ids = (await page.locator('main [role="tab"][aria-controls]').evaluateAll((els) => els.map((el) => el.getAttribute("aria-controls") ?? ""))).filter(Boolean);
  for (const id of ids) {
    const tab = page.locator(`main [role="tab"][aria-controls="${id}"]`);
    if (!(await tab.isVisible().catch(() => false))) continue;
    if ((await tab.getAttribute("aria-selected")) === "true") continue;
    try {
      // Pressed until it reads as chosen: a tap that lands before hydration does nothing, and a person taps again.
      await expect(async () => {
        if ((await tab.getAttribute("aria-selected")) !== "true") await tab.click();
        await expect(tab).toHaveAttribute("aria-selected", "true", { timeout: 1_500 });
      }).toPass({ timeout: 15_000 });
      await expect(page.locator(`[id="${id}"]`)).toBeVisible();
    } catch {
      walk.findings.push(`${who} ${where}: the tab for "${id}" did not open its section`);
      continue;
    }
    walk.sections += 1;
    await sideways(page, who, `${where}#${id}`, walk);
  }
}

/** One person's walk: their rooms (with tabs, for staff), then every door the redesign moves for them. */
async function walkAs(page: Page, who: string, role: Role, ids: DoorIds, mode: ConsoleMode, walk: Walk): Promise<void> {
  const shown = shownIn(mode);
  for (const room of roomsFor(role)) {
    const href = consoleUrl(room.path, mode);
    if (!(await visit(page, who, href, walk))) continue;
    walk.screens += 1;
    if (role !== "player") await eachSection(page, who, room.path, walk);
  }
  const doors = doorsFor(role, ids, shown, mode);
  walk.findings.push(...doorFindings(doors).map((f) => `${who} door ${f}`));
  for (const d of doors.filter((x) => x.moved && x.mayOpen)) {
    if (await visit(page, who, d.href, walk)) walk.doors += 1;
  }
}

/** A refusal the sweep presses on purpose: judged refused by the walk's own judge, and said in words, in view. */
async function knownRefusal(page: Page, who: string, path: string, mode: ConsoleMode): Promise<void> {
  const href = consoleUrl(path, mode);
  const landing = await land(page, href);
  expect(landingRefusal(landing), `CONTROL: ${who} opened ${path} and the sweep did not see a refusal; it would call a refused door fine`).not.toBeNull();
  const notice = deniedNotice(page);
  await expect(notice, `CONTROL: ${who} was refused ${path} with no words said (landed on ${landing.landedPath}${landing.landedSearch})`).toBeVisible();
  expect(await inViewOnceSettled(notice), `CONTROL: ${who}'s refusal of ${path} is not in view once the page has settled`).toBe(true);
}

test.describe("R15: every console screen and moved door, with every redesign key shown", () => {
  for (const ground of ALL_KEYS_GROUNDS) {
    test(`at the project's width, on the ${ground} ground, as the Organizer, the Assistant and a Player`, async ({ browser, baseURL, browserName }, testInfo) => {
      test.skip(elsewhere(testInfo.project.name, browserName), ONE_PLACE);
      test.setTimeout(900_000);

      // THE ADDRESS THAT SHOWS ALL FIFTEEN, proved before anything is opened.
      const { mode, building } = allKeysMode();
      if (process.env.R15_PREVIEW_ONLY === "1") {
        expect(building, "R15_PREVIEW_ONLY: these keys are still building, so ?stepper=1 alone does not show them").toEqual([]);
      }
      const shown = shownIn(mode);
      expect([...shown].sort(), `${consoleUrl("/", mode)} shows ${shown.size} of the ${SCREEN_KEYS.length} keys`).toEqual([...SCREEN_KEYS].sort());

      const f = await statusFixture(browser, baseURL, testInfo, {
        family: `allkeys${ground}`,
        rounds: [{ type: "Stroke Play Round", format: "Stroke Play" }],
        saves: true,
      });
      const assistantEmail = `${f.mark}-assistant@example.invalid`;
      // The field's first player, at the address their entry carries, so /me finds their place in the field.
      const playerEmail = `${f.mark}-0@example.invalid`;
      const opened: BrowserContext[] = [];
      let courseId = "";
      try {
        const contextFor = async () => {
          const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });
          opened.push(ctx);
          return ctx;
        };
        // A course of the club's, so the door to one course (`/event?course=`) opens a real one.
        courseId = (
          await prisma.course.create({
            data: {
              organizationId: f.orgId,
              name: `${f.mark} Home`,
              pars: JSON.stringify(new Array(18).fill(4)),
              strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
              yards: JSON.stringify(new Array(18).fill(400)),
            },
          })
        ).id;
        const code = roundCode();
        await prisma.stage.update({ where: { id: f.stageIds[0] }, data: { accessCode: code } });

        // THE PEOPLE. The Assistant has the role on this tournament and no seat in the club.
        const assistant = await prisma.user.create({ data: { email: assistantEmail, name: "Zz Allkeys Assistant", password: "x:unusable", emailVerifiedAt: new Date() } });
        await prisma.account.create({ data: { eventId: f.eventId, name: "Zz Allkeys Assistant", email: assistantEmail, role: "assistant" } });
        const playerRow = await prisma.player.findUniqueOrThrow({ where: { id: f.playerIds[0] }, select: { name: true } });
        const player = await prisma.user.create({ data: { email: playerEmail, name: playerRow.name, password: "x:unusable", emailVerifiedAt: new Date() } });
        await prisma.account.create({ data: { eventId: f.eventId, name: playerRow.name, email: playerEmail, role: "player" } });

        const walk: Walk = { findings: [], errors: [], screens: 0, sections: 0, doors: 0 };
        const pageOf = async (ctx: BrowserContext, who: string) => {
          const page = await ctx.newPage();
          await page.emulateMedia({ colorScheme: ground });
          listen(page, who, walk);
          return page;
        };

        // LIVE, with the round's first card in: launched by the Organizer's own press on today's console.
        const organizer = await pageOf(f.ctx, "organizer");
        const day = dayFromNow(10);
        await prisma.event.update({ where: { id: f.eventId }, data: { dates: "Saturday medal", startOn: day, endOn: day } });
        await organizer.goto(withBust("/dashboard", ++bust));
        const dialog = organizer.getByRole("dialog");
        // Pressed until the dialog opens: a tap that lands before hydration does nothing, and a person taps again.
        await expect(async () => {
          if (!(await dialog.isVisible())) await organizer.getByRole("button", { name: "Launch tournament" }).first().click();
          await expect(dialog).toBeVisible({ timeout: 1_500 });
        }).toPass({ timeout: 20_000 });
        const launch = dialog.getByRole("button", { name: "Launch tournament" });
        await expect(launch).toBeEnabled({ timeout: 15_000 });
        await launch.click();
        await expect.poll(f.status, { timeout: 20_000, message: "the press did not launch it" }).toBe("live");
        await cardsIn(f, f.stageIds[0], f.playerIds.slice(0, 1));

        // CONTROL: THE INSTRUMENTS, on this page at this width: a page too wide, and a console error, are each seen.
        const width = organizer.viewportSize()?.width ?? 0;
        expect(ALL_KEYS_WIDTHS as readonly number[], `the ${testInfo.project.name} project is ${width}px wide`).toContain(width);
        await organizer.setContent(`<!doctype html><html lang="en"><body><main><h1>zz</h1><div style="width: 2000px; height: 10px"></div></main></body></html>`);
        const tooWide: Walk = { findings: [], errors: [], screens: 0, sections: 0, doors: 0 };
        await sideways(organizer, "control", "a 2000px page", tooWide);
        expect(tooWide.findings, `CONTROL: a 2000px page was not seen to scroll sideways at ${width}px`).toHaveLength(1);
        const heardBefore = walk.errors.length;
        await organizer.evaluate(() => console.error("zz-allkeys control"));
        await expect.poll(() => walk.errors.length, { message: "CONTROL: a console error was not heard" }).toBe(heardBefore + 1);
        walk.errors.splice(heardBefore, 1);
        // CONTROL: THE GROUND.
        expect(await organizer.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches), `the page is not on the ${ground} ground`).toBe(ground === "dark");

        const ids: DoorIds = { roundId: f.stageIds[0], courseId };
        const reach: Record<string, Pick<Walk, "screens" | "sections" | "doors">> = {};
        const tally = async (who: string, run: () => Promise<void>) => {
          const before = { screens: walk.screens, sections: walk.sections, doors: walk.doors };
          await run();
          reach[who] = { screens: walk.screens - before.screens, sections: walk.sections - before.sections, doors: walk.doors - before.doors };
        };

        // THE ORGANIZER.
        await tally("organizer", () => walkAs(organizer, "organizer", "admin", ids, mode, walk));

        // THE ASSISTANT, and the screen the role refuses (CONTROL).
        const assistantCtx = await contextFor();
        await signInWith(assistantCtx, baseURL!, sessionOf(assistant.id), f.eventId);
        const asAssistant = await pageOf(assistantCtx, "assistant");
        await tally("assistant", () => walkAs(asAssistant, "assistant", "assistant", ids, mode, walk));
        await knownRefusal(asAssistant, "the assistant", "/organization", mode);

        // A PLAYER, signed in: their own app first, then the rooms a player may open, and the screen the role refuses (CONTROL).
        const playerCtx = await contextFor();
        await signInWith(playerCtx, baseURL!, sessionOf(player.id), f.eventId);
        const asPlayer = await pageOf(playerCtx, "player");
        await tally("player", async () => {
          if (await visit(asPlayer, "player", "/me", walk)) walk.screens += 1;
          await walkAs(asPlayer, "player", "player", ids, mode, walk);
        });
        await knownRefusal(asPlayer, "the player", "/money", mode);

        // THE SAME PLAYER'S PHONE ON /play, holding the round's code.
        const phoneCtx = await contextFor();
        await phoneCtx.addCookies([{ name: "ng_play", value: playCookie(f.stageIds[0], f.playerIds[0], code), url: baseURL! }]);
        const phone = await pageOf(phoneCtx, "phone");
        await tally("phone", async () => {
          if (await visit(phone, "phone", "/play", walk)) walk.screens += 1;
        });

        const line = Object.entries(reach).map(([who, r]) => `${who} ${r.screens} screens, ${r.sections} sections, ${r.doors} doors`).join("; ");
        console.log(
          `[R15] ${testInfo.project.name} ${width}px ${ground}: ${consoleUrl("/", mode)} (${building.length ? `${building.length} keys still building: ${building.join(" ")}` : "every key at preview"}); ${line}; ` +
            `refusals pressed: 2, each in view; findings ${walk.findings.length}, errors ${walk.errors.length}`,
        );

        // The findings first: a door that did not hold is named before the reach count it also lowers.
        expect(walk.findings, `screens and doors that did not hold, at ${width}px on the ${ground} ground:\n${walk.findings.join("\n")}`).toEqual([]);
        expect(walk.errors, `errors thrown or logged, at ${width}px on the ${ground} ground:\n${walk.errors.join("\n")}`).toEqual([]);

        // CONTROL: REACH. Each person measured something, and the doors were pressed.
        for (const who of ["organizer", "assistant", "player", "phone"]) expect(reach[who]?.screens ?? 0, `${who} measured no screen`).toBeGreaterThan(0);
        for (const who of ["organizer", "assistant", "player"]) expect(reach[who]?.doors ?? 0, `${who} pressed no moved door`).toBeGreaterThan(0);
      } finally {
        await closeAll(...opened);
        await prisma.account.deleteMany({ where: { email: { in: [assistantEmail, playerEmail] } } });
        await prisma.user.deleteMany({ where: { email: { in: [assistantEmail, playerEmail] } } });
        if (courseId) await prisma.course.deleteMany({ where: { id: courseId } });
        await f.done();
      }
    });
  }
});
