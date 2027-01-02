import { appendFileSync } from "node:fs";
import { test, expect, type Browser, type BrowserContext, type Locator, type Page, type TestInfo } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { journey, projectTag, ceilingBreaches, READ_MS, type Journey, type JourneyFigures } from "./journey";
import { ceilingOf, standardSetupClaimWhy } from "./journey-budgets";
import { prisma, makeClub, dropClub, makeEvent, signIn, signInWith, sessionOf, type Club } from "./rounds-fixture";
import { clubToday } from "../src/lib/domain/club-clock";
import { consoleUrl } from "../src/lib/console-url";
import { BUILD_PREVIEW } from "../src/lib/domain/preview-params";
import { teeIdFor } from "../src/lib/domain/handicap";
import { recommendedAllowance } from "../src/lib/round-allowance";
import * as events from "./console/events";
import { phoneFoot, tabTo } from "./console/menu";
import { publishFromTeeTimes } from "./publish-from-tee-times";
import { EventScreen } from "./console/event";
import { RoundsScreen } from "./console/rounds";
import { TeeTimesPage } from "./console/teeTimes";
import {
  CARD_PARS,
  CARD_SI,
  COMPETITION_TEE,
  INDIVIDUAL_STROKE_PLAY_ALLOWANCE,
  ROSTER,
  RULES_TABLE,
  STANDARD_SETUP_KNOWN,
  TRAP_MEMBER,
  counterProblems,
  deadlineProblems,
  handicapProblems,
  knownVerdict,
  playingByRule,
  readPlaysOff,
  saturdayAfter,
  sheetProblems,
  strokesOnHole,
  timeShownPattern,
  wordsOfHtml,
  type BrowserTally,
  type KnownFinding,
  type StoredSheet,
  type WalkTally,
} from "./standard-setup-proof";

/**
 * A STANDARD TOURNAMENT, SET UP IN UNDER 10 PRESSES — PROVED, NOT CLAIMED (U0; the QA & Test Director's plan "under 10",
 * 8 Dec 2026). Ajay, 8 Dec: "I want to get it to under 10 so that we can have better user experience and the marketing
 * point. that doesnt mean degrading any quality. quality and UI/UX first" · "I am not including customeize ones. just the
 * standard" · "QA needs to prove it that a tournament can be setup under 10 clicks".
 *
 * THE MEASURE. A signed-in secretary at a club that ALREADY EXISTS (its home course and one competition tee on file, eight
 * members on its roster, one finished event behind it) goes from her Home to the tee sheet published to players, on the
 * STANDARD set-up: a club medal, one round, net stroke play, the Rules allowance, ties by countback, the club's members, a
 * Random draw. Nothing she does not need is opened. Two keys, the same walk:
 *
 *   secretary-standard-setup@redesign   the redesign (the headline: it is what a club gets at launch), in its build
 *                                       preview while its keys are "building"; a re-open at the preview's own address is
 *                                       said as a JOURNEY-STEP note, never hidden
 *   secretary-standard-setup            the screens as they are, printed beside it and held by its own ratchet
 *
 * WHAT A PRESS IS (plan §1): every button, link, menu item, tab, card, checkbox, choice from a list, and every dialog's
 * Confirm, through the walk (`e2e/journey.ts`) and nothing else. "Open menu" on a phone is a press. Boxes and characters are
 * counted beside them, never folded in. Scrolling, the click into a box to type, and opening the app are not presses.
 * THE SECOND COUNTER: an init script on the secretary's page counts what the BROWSER saw in the counted stretch (real
 * clicks, choices from a select, Enter keys), kept across page loads in the tab's sessionStorage; it must equal what the
 * walk says it did (`counterProblems`), so a press made outside the walk cannot hide.
 *
 * THE QUALITY HALF, IN THE SAME TEST, ON THE SAME EVENT (plan §3): every check prints one `PROOF-CHECK Qn ok|FAIL …` line and
 * is a soft expectation, so every one is reported and ANY one red fails the test, whatever the count:
 *   Q1  every drawn player has a tee time (the stored sheet; each member's Today asked of the server with their own
 *       session, 200 before it is read; two members on their own phones)
 *   Q2  the tees are the club's competition tees, for every entry
 *   Q3  the allowance is 95% (Appendix C), a literal, and no override is stored; the member's card says 95%
 *   Q4  every member's playing handicap, as score entry shows it, is the Rules' (decimal indexes, worked here)
 *   Q5  the closing date for entries is set, a club day on or before Round 1's
 *   Q6  the 10.5 member scores hole 1 (5 on a par 4 at stroke index 7), confirmed by the database
 *   Q7  the board shows it: net level par through 1 (PH 11 receives a stroke on SI 7)
 *   Q8  the locks hold after publish (details and rounds drawn shut with their reason in words; the tees shut once a
 *       card is in); the control: the tee sheet still moves, pressed and seen on a fresh load; and a NINTH PLAYER, added
 *       where the secretary would add one, is answered where the press was: refused in words with the field still eight,
 *       or taken as a late entry (a stroke medal's window) with the published sheet untouched
 *   Q9  nothing threw on any page, and nothing was refused (no alert) in the counted stretch
 * A low count on a wrong event FAILS. A finding the proof already knows (`STANDARD_SETUP_KNOWN`: none today; Q5, the closing
 * date the old create left empty, is kept by the Save that gives the event its first day)
 * passes only on EXACTLY its listed words, prints `PROOF-CHECK Qn KNOWN`, fails on anything else, fails when it is fixed and still listed, and the list expires (QA gate of #1577, C3).
 *
 * THE RATCHET (QA gate of #1577, C1 and C2): per project, `ceilingOf(...)` in `journey-budgets.ts`. A project CI has
 * measured is held both ways (over fails; under fails, lower it in the same PR). A project not yet measured prints
 * `PROOF-COUNT unmeasured … write {…}` with the figures to write there, and is held to nothing until they are. The
 * "under 10" goal is the CLAIM GATE's (`standardSetupClaimWhy`, printed as `PROOF-CLAIM` on every run: the most presses
 * of any project, at most `STANDARD_SETUP_CLAIM_PRESSES` = 9, measured, and no known finding open), never a ceiling below
 * the journey as it is. Zero retries; never quarantined (`standard-setup-proof.test.ts` refuses it in
 * `e2e/quarantine.json`). Trace and video are on for this spec, and CI keeps them on success as well as failure
 * (`standard-setup-proof-*` artifacts), so the walk can be watched.
 *
 * WHERE IT RUNS: every project of the PR shards (desktop, phone, 320 px); WebKit in a round's and the nightly's iPhone
 * layer (the whole suite on WebKit), not in the PR's WebKit job, whose minutes are on `verify`'s critical path (QA gate
 * of #1577, C5); and the every-zone layers of a round (`@far-zone` and the six places abroad, `scripts/qa/layers.mjs`).
 * No skip by project: the claim is "on any screen", and a figure that differs between projects is a finding, not an
 * average. Another engine is its own ratchet key (`webkit-phone`).
 *
 * WHERE IT DEPARTS FROM THE PLAN, said: (1) the tees are PRESSED once, on Event (the GPL's press list of 10, and GP-2: the
 * tees are a Rules question the organizer answers; the app leaves them unchosen at the create), so Q2 asserts the chosen
 * tee rather than "nothing was pressed"; (2) Q8 accepts either answer to the ninth player (refused in words, or the late
 * entry with the sheet untouched): a stroke medal takes a late entry after launch by its own rule, the Committee's.
 *
 * Fixtures: `zz-std10-<projectTag>` (the screens as they are) and `zz-std10r-<projectTag>` (the redesign), invented names,
 * `@example.invalid`, deleted in a `finally`; never an event holding real people. Memory: the secretary's context and at
 * most one other at a time.
 *
 * NOT RUN WHERE IT WAS WRITTEN (no browsers on that desktop): written against the markup the existing journey and screen
 * specs press (J2@redesign, organizer-cup, tees-shut-once-frozen, every-figure-explains-itself, tee-times-on-a-completed-
 * event); CI runs it.
 */

test.use({ actionTimeout: 20_000, navigationTimeout: 60_000, trace: "on", video: "on" });
test.afterAll(async () => {
  await prisma.$disconnect();
});

type Shell = "now" | "redesign";
const COUNTER = "__standardSetupCounter";

const visible = (l: Locator) => l.locator("visible=true").first();
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/* ------------------------------------------------------------------ the second counter */

/**
 * Counts, in the capture phase on the document, what the browser itself saw: a real click (trusted, from a pointer: a
 * label's forwarded click and a form's implicit one carry `detail` 0 and are not a second press), a change of a select,
 * an Enter key; and every alert drawn with words. Kept in the tab's sessionStorage, so a full page load keeps the count;
 * counting only while `on`, which the spec sets at the start of the walk and clears at its end.
 */
function installCounter(key: string) {
  if (window !== window.top) return;
  const read = (): { on: boolean; clicks: number; selects: number; enters: number; alerts: string[] } | null => {
    try {
      return JSON.parse(sessionStorage.getItem(key) || "null");
    } catch {
      return null;
    }
  };
  const bump = (k: "clicks" | "selects" | "enters") => {
    const c = read();
    if (!c || !c.on) return;
    c[k] += 1;
    sessionStorage.setItem(key, JSON.stringify(c));
  };
  document.addEventListener("click", (e) => { if (e.isTrusted && (e as MouseEvent).detail >= 1) bump("clicks"); }, true);
  document.addEventListener("change", (e) => { if ((e.target as Element | null)?.tagName === "SELECT") bump("selects"); }, true);
  document.addEventListener("keydown", (e) => { if (e.isTrusted && e.key === "Enter") bump("enters"); }, true);
  const seen = new WeakSet<Element>();
  const alerts = () => {
    const c = read();
    if (!c || !c.on) return;
    let changed = false;
    for (const el of Array.from(document.querySelectorAll('[role="alert"]'))) {
      const words = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (!words || seen.has(el) || el.id === "__next-route-announcer__") continue;
      seen.add(el);
      c.alerts.push(`${location.pathname}: ${words.slice(0, 160)}`);
      changed = true;
    }
    if (changed) sessionStorage.setItem(key, JSON.stringify(c));
  };
  const watch = () => new MutationObserver(alerts).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["role"] });
  if (document.documentElement) watch();
  else document.addEventListener("DOMContentLoaded", watch);
}

async function counterOn(page: Page) {
  await page.evaluate((key) => sessionStorage.setItem(key, JSON.stringify({ on: true, clicks: 0, selects: 0, enters: 0, alerts: [] })), COUNTER);
}

async function counterRead(page: Page): Promise<BrowserTally & { alerts: string[] }> {
  return page.evaluate((key) => {
    const c = JSON.parse(sessionStorage.getItem(key) || "null") ?? { clicks: -1, selects: -1, enters: -1, alerts: ["the counter was lost"] };
    sessionStorage.setItem(key, JSON.stringify({ ...c, on: false }));
    return { clicks: c.clicks, selects: c.selects, enters: c.enters, alerts: c.alerts };
  }, COUNTER);
}

/* ------------------------------------------------------------------ the walk, tallied by kind */

/** The walk's hands, with every press, choice, key, box and pick tallied by kind and said in plain words. */
function tallied(walk: Journey) {
  const said: string[] = [];
  const t: WalkTally = { press: 0, choose: 0, key: 0, type: 0, pick: 0 };
  return {
    walk,
    t,
    said,
    async press(l: Locator, what: string) {
      await walk.press(l, what);
      t.press += 1;
      said.push(`pressed ${what}`);
    },
    async choose(l: Locator, option: string, what: string) {
      await walk.choose(l, option, what);
      t.choose += 1;
      said.push(`chose “${option}” for ${what}`);
    },
    async type(l: Locator, text: string, what: string) {
      await walk.type(l, text, what);
      t.type += 1;
    },
    /**
     * A date: the tap on the box that opens its picker is a PRESS (plan §1; QA gate of #1577, C4), counted and seen by the
     * browser's counter; the day chosen is a BOX. So one pick is one press and one box.
     */
    async pick(l: Locator, fill: (l: Locator) => Promise<void>, what: string) {
      await walk.press(l, `${what}'s box (it opens the date picker)`);
      t.press += 1;
      said.push(`pressed ${what}'s box (it opens the date picker)`);
      await walk.pick(l, fill, what);
      t.pick += 1;
    },
    note: (did: string) => walk.note(did),
    settle: () => walk.settle(),
  };
}
type Hands = ReturnType<typeof tallied>;

/**
 * KEEPS THE BUILD PREVIEW ON the screen a press landed on (while the redesign's keys are "building"): the same path at the
 * preview's own address, so neither a visit nor a press — and SAID, as a JOURNEY-STEP note, every time it was needed.
 */
async function keepTheBuildPreview(w: Hands, page: Page) {
  const at = new URL(page.url());
  if (at.searchParams.get(BUILD_PREVIEW) !== "1") {
    await page.goto(consoleUrl(at.pathname, "build"));
    w.note(`re-opened ${at.pathname} at the build preview's own address (the redesign is "building"; not a press, not a visit)`);
  }
  await w.settle();
}

/**
 * A room opened from the console's menu, as she opens it: the sidebar on a desk; on a phone the drawer behind "Open menu",
 * which is a press of its own. In the new frame (RD-16) a phone has tabs: the room's own tab where it has one, which is one press,
 * and More, then the room, where it has not.
 */
async function fromTheMenu(w: Hands, page: Page, path: string, shell: Shell) {
  await w.settle();
  const css = `a[href="${path}"], a[href^="${path}?"]`;
  const opener = page.getByRole("button", { name: "Open menu", exact: true });
  let link: Locator;
  if (await phoneFoot(page).isVisible()) {
    link = tabTo(page, path);
    if ((await link.count()) === 0) {
      await w.press(phoneFoot(page).getByRole("button", { name: "More", exact: true }), "“More”");
      const sheet = page.getByRole("dialog", { name: "More", exact: true });
      await expect(sheet, "More did not open").toBeVisible({ timeout: 15_000 });
      link = visible(sheet.locator(css));
    }
  } else if (await opener.isVisible().catch(() => false)) {
    await w.press(opener, "“Open menu”");
    const drawer = page.locator(".m-drawer");
    await expect(drawer, "the menu did not open").toBeVisible({ timeout: 15_000 });
    // The drawer slides in over 220ms (`drawer-in`); a press inside that window lands on the backdrop.
    await drawer.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)).then(() => undefined)).catch(() => undefined);
    link = visible(drawer.locator(css));
  } else {
    link = visible(page.locator(".app-sidebar").locator(css));
  }
  await expect(link, `the menu has no link to ${path}`).toBeVisible({ timeout: 20_000 });
  const words = (await link.innerText()).replace(/\s+/g, " ").trim();
  await w.press(link, `“${words}” in the menu`);
  await page.waitForURL((u) => u.pathname === path, { timeout: 30_000 });
  if (shell === "redesign") await keepTheBuildPreview(w, page);
  await w.settle();
}

/**
 * On Entries, the club's eight members from its roster, in ONE press (20 Dec 2026; it was "Select all", then "Add 8 members"). The
 * button says how many it puts in before it is pressed, so the eight in its name are read off the screen and not assumed.
 */
async function addTheRoster(w: Hands, page: Page, eventId: () => Promise<string>) {
  await w.settle();
  // On today's screen it stands in the roster's card, in the Entries room in its foot: one press either way.
  const add = page.getByRole("button", { name: /^Add all 8 members to / });
  await expect(add, "the one press does not offer the roster's eight").toBeEnabled({ timeout: 30_000 });
  await w.press(add, "“Add all 8 members”");
  const id = await eventId();
  await expect
    .poll(() => prisma.player.count({ where: { eventId: id, status: "confirmed" } }), { timeout: 30_000, message: "the eight members were not entered" })
    .toBe(ROSTER.length);
}

/* ------------------------------------------------------------------ the existing club */

type Fixture = { club: Club; courseId: string; courseName: string; teeId: string; teeLabel: string; pastEventId: string; zone: string };

async function teardown(mark: string) {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: mark } }, select: { id: true } });
  for (const { id } of orgs) {
    await prisma.event.deleteMany({ where: { organizationId: id } });
    const courses = await prisma.course.findMany({ where: { organizationId: id }, select: { id: true } });
    await prisma.organization.update({ where: { id }, data: { defaultCourseId: null } }).catch(() => undefined);
    await prisma.tee.deleteMany({ where: { courseId: { in: courses.map((c) => c.id) } } });
    await prisma.course.deleteMany({ where: { organizationId: id } });
    await prisma.member.deleteMany({ where: { organizationId: id } });
  }
  await dropClub(mark);
}

/** A club that already exists: its home course and one competition tee, eight members, one finished event that named its tees. */
async function existingClub(mark: string): Promise<Fixture> {
  await teardown(mark);
  const club = await makeClub(mark);
  await prisma.user.update({ where: { id: club.userId }, data: { emailVerifiedAt: new Date() } });
  const course = await prisma.course.create({
    data: {
      organizationId: club.orgId,
      name: `${mark} Larchmere Links`,
      city: "Quillhaven",
      pars: JSON.stringify(CARD_PARS),
      yards: JSON.stringify(CARD_PARS.map((p) => p * 95)),
      strokeIndex: JSON.stringify(CARD_SI),
      source: "manual",
    },
  });
  const tee = await prisma.tee.create({
    data: { courseId: course.id, name: COMPETITION_TEE.name, gender: "any", courseRating: COMPETITION_TEE.courseRating, slopeRating: COMPETITION_TEE.slopeRating, par: COMPETITION_TEE.par, position: 0 },
  });
  await prisma.organization.update({ where: { id: club.orgId }, data: { defaultCourseId: course.id } });
  for (const [i, m] of ROSTER.entries()) {
    await prisma.member.create({
      data: { organizationId: club.orgId, name: m.name, email: `${mark}-m${i}@example.invalid`, handicap: m.indexTenths / 10, handicapType: "18", handicapSource: "manual", status: "active" },
    });
  }
  const past = await makeEvent(club, "Spring Medal", {
    status: "completed",
    stages: [{ format: "Stroke Play", holes: 18, scoringBasis: "net", playedOn: "2026-06-13" }],
    players: 0,
    event: { startOn: "2026-06-13", endOn: "2026-06-13", dates: "13 Jun 2026", courseId: course.id, course: course.name, defaultTeeId: tee.id },
  });
  const zone = (await prisma.organization.findUniqueOrThrow({ where: { id: club.orgId }, select: { timeZone: true } })).timeZone;
  return {
    club,
    courseId: course.id,
    courseName: course.name,
    teeId: tee.id,
    // The option's words on Event (`EventTees`): the name, then the rating and slope.
    teeLabel: `${COMPETITION_TEE.name} — ${COMPETITION_TEE.courseRating.toFixed(1)} / ${COMPETITION_TEE.slopeRating}`,
    pastEventId: past.event.id,
    zone,
  };
}

/* ------------------------------------------------------------------ the two walks */

async function walkTheRedesign(w: Hands, page: Page, fx: Fixture, eventId: () => Promise<string>) {
  await test.step("New event: Home, where nothing is on at the club and the one create is already answered", async () => {
    const create = events.form(page, "home");
    await create.waitFor({ state: "visible", timeout: 30_000 });
    await expect(create, "the form is not live yet").toHaveAttribute("data-create-live", "true", { timeout: 30_000 });
    // Answered before anything is pressed: the kind, the day, the name, and the club's home course.
    await expect(events.row(create, "when"), "no first day is proposed").toContainText("The next Saturday");
    expect(await events.readName(create), "the name is not pre-filled").not.toBe("");
    await expect(create, "the club's home course is not the answer to where").toContainText(fx.courseName);
    await w.press(events.createButton(create, /^Create /), "“Create tournament”");
    await page.waitForURL(/\/registration/, { timeout: 60_000 });
    await keepTheBuildPreview(w, page);
  });
  await test.step("the field: the club's eight members, from its roster", () => addTheRoster(w, page, eventId));
  await test.step("the tees, on Event: the club's competition tee, where the create left them unset", async () => {
    const made = await prisma.event.findUniqueOrThrow({ where: { id: await eventId() }, select: { defaultTeeId: true } });
    if (made.defaultTeeId === fx.teeId) {
      w.note("the tees are the create's already (the only set on the card): Event not visited");
      return;
    }
    await fromTheMenu(w, page, "/event", "redesign");
    const screen = new EventScreen(page);
    await screen.ready();
    if ((await screen.editor("tees").count()) === 0) await w.press(screen.changePress("tees"), "“Change” beside Tees");
    await w.press(screen.tee(COMPETITION_TEE.name), "the tees the tournament is played from");
    await w.press(screen.save("tees"), "“Save tees”");
    await screen.saved("tees");
    const id = await eventId();
    await expect.poll(async () => (await prisma.event.findUniqueOrThrow({ where: { id }, select: { defaultTeeId: true } })).defaultTeeId, { timeout: 20_000, message: "the tees were not stored" }).toBe(fx.teeId);
  });
  await test.step("publish to players, from Tee times & draw: the draw on the screen goes out with it", async () => {
    await fromTheMenu(w, page, "/foursomes", "redesign");
    await publishFromTeeTimes(w, page);
  });
}

async function walkTheScreensAsTheyAre(w: Hands, page: Page, fx: Fixture, mark: string, eventId: () => Promise<string>) {
  await test.step("New event: from Home, named, its single round already chosen, Create", async () => {
    await w.press(page.locator("main").getByRole("link", { name: "Create tournament", exact: true }), "“Create tournament” on Home");
    await page.waitForURL((u) => u.pathname === "/tournaments", { timeout: 30_000 });
    await w.settle();
    const name = page.getByLabel("Create a new tournament", { exact: true });
    await expect(name).toBeVisible({ timeout: 30_000 });
    // The name is the spec's own text, one length in every project (`projectTag`): `zz-std10-<tag> Medal`, 20 characters.
    await w.type(name, `${mark} Medal`, "the tournament's name");
    // Chosen before she presses anything: a tournament starts as a single round.
    await expect(page.getByLabel("How is it played?", { exact: true }), "a single round is not already chosen").toHaveValue("single");
    w.note("“A single round” is already chosen for how it is played: not pressed");
    await w.press(page.getByRole("button", { name: "Create tournament", exact: true }), "“Create tournament”");
    await page.waitForURL(/\/registration/, { timeout: 60_000 });
  });
  await test.step("the field: the club's eight members, from its roster", () => addTheRoster(w, page, eventId));
  await test.step("Tournament details: the day where the create left none, and the club's competition tee", async () => {
    await fromTheMenu(w, page, "/event", "now");
    const id = await eventId();
    const made = await prisma.event.findUniqueOrThrow({ where: { id }, select: { startOn: true, courseId: true } });
    if (made.courseId !== fx.courseId) throw new Error(`the new tournament is not at the club's home course (courseId ${made.courseId ?? "none"})`);
    if (!made.startOn) {
      // The same day the redesign's create proposes, worked here: the first Saturday after the club's today.
      const day = saturdayAfter(clubToday(fx.zone));
      await w.pick(page.getByLabel("Tournament dates, first day"), (l) => l.fill(day), "the first day");
      await w.pick(page.getByLabel("Tournament dates, last day"), (l) => l.fill(day), "the last day");
      await w.press(page.locator("button.btn-primary", { hasText: /Save event/ }), "“Save event”");
      await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeVisible({ timeout: 20_000 });
    } else {
      w.note(`the day is the create's already (${made.startOn}): nothing pressed for it`);
    }
    // GP-2: the tees are the organizer's to choose; the settings card's own button keeps them, and leaves when nothing is unsaved.
    const tees = page.locator("#default-tee");
    await expect(tees, "Tournament details draws no Played from").toBeEnabled({ timeout: 20_000 });
    await w.choose(tees, fx.teeLabel, "the tees the tournament is played from");
    const saveSettings = page.getByRole("button", { name: "Save settings" });
    await w.press(saveSettings, "“Save settings”");
    await expect(saveSettings).toHaveCount(0, { timeout: 20_000 });
    await expect.poll(async () => (await prisma.event.findUniqueOrThrow({ where: { id }, select: { defaultTeeId: true } })).defaultTeeId, { timeout: 20_000, message: "the tees were not stored" }).toBe(fx.teeId);
  });
  await test.step("the round, only where the create left it short of a net medal", async () => {
    const id = await eventId();
    const stages = await prisma.stage.findMany({ where: { eventId: id }, select: { format: true, scoringBasis: true } });
    const medal = stages.length === 1 && (stages[0].scoringBasis === "net" || /stableford/i.test(stages[0].format));
    if (medal) {
      w.note(`Round 1 is already ${stages[0].format}, ${stages[0].scoringBasis}: Rounds & formats not visited`);
      return;
    }
    await fromTheMenu(w, page, "/stages", "now");
    if (stages.length === 0) {
      await w.press(page.getByRole("button", { name: /^Stroke play round/ }), "“Stroke play round”");
      const format = page.getByLabel("Format for every round added");
      if ((await format.inputValue()) !== "Stroke Play") await w.choose(format, "Stroke Play", "the round's format");
      await w.press(page.getByRole("button", { name: /^Add stroke play round/ }), "“Add stroke play round”");
      await expect(page.getByRole("button", { name: /^Round 1 · Stroke Play Round/ })).toBeVisible({ timeout: 20_000 });
    }
    const net = page.locator("label.seg-opt", { hasText: /^\s*Net\s*$/ }).first();
    if (!(await net.locator("input").isChecked())) await w.press(net, "“Net”");
  });
  await test.step("publish to players, from Tee times & draw: the draw on the screen goes out with it", async () => {
    await fromTheMenu(w, page, "/foursomes", "now");
    await publishFromTeeTimes(w, page);
  });
}

/* ------------------------------------------------------------------ the evidence */

/**
 * One quality check: a `PROOF-CHECK` line, and a soft expectation, so every check reports and any one red fails the test.
 * A check on the known list (`STANDARD_SETUP_KNOWN`) passes only on EXACTLY its listed words (`PROOF-CHECK Qn KNOWN`);
 * any other problem fails, and so does the check passing while it is still listed.
 */
async function judge(known: readonly KnownFinding[], q: string, what: string, run: () => Promise<string[]>) {
  let found: string[];
  try {
    found = await run();
  } catch (e) {
    found = [`the check could not finish: ${String(e).split("\n")[0]}`];
  }
  const { verdict, problems } = knownVerdict(q, found, known);
  const said = verdict === "known" ? `KNOWN ${what} — ${found.join(" · ")}` : `${verdict === "ok" ? "ok" : "FAIL"} ${what}${problems.length ? ` — ${problems.join(" · ")}` : ""}`;
  console.log(`PROOF-CHECK ${q} ${said}`);
  expect.soft(problems, `${q} (${what}):\n${problems.join("\n")}`).toEqual([]);
}

/** The press list in plain words, printed, attached and (on CI) put on the job's summary page. */
async function evidence(testInfo: TestInfo, f: JourneyFigures, w: Hands, browserSaw: BrowserTally) {
  const engine = process.env.E2E_ENGINE || "chromium";
  const zone = process.env.E2E_TZ || "the machine's";
  const head = `${f.name} · ${testInfo.project.name} · ${engine} · zone ${zone}: ${f.presses} presses, ${f.boxes} boxes, ${f.chars} characters, ${f.screens} screens over ${f.visits} visits (${f.route.join(" → ")}); the browser saw ${browserSaw.clicks} clicks, ${browserSaw.selects} choices, ${browserSaw.enters} Enter keys`;
  const lines = w.said.map((s, i) => `${i + 1}. ${s}`);
  console.log(`STANDARD-SETUP ${head}`);
  for (const l of lines) console.log(`STANDARD-SETUP-PRESS ${f.name} ${l}`);
  await testInfo.attach("standard-setup-presses.txt", { body: [head, ...lines].join("\n"), contentType: "text/plain" });
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) {
    try {
      appendFileSync(summary, `\n### Standard set-up: ${head}\n\n${lines.map((l) => `    ${l}`).join("\n")}\n`);
    } catch {
      // The summary is a courtesy; the log and the attachment carry the same lines.
    }
  }
}

/* ------------------------------------------------------------------ the proof */

/**
 * How Q8's pressed control is done, handed in by each test: the press, and the fresh load that looks again once the
 * sheet is drawn (`drawn`) and no longer says anything is unsaved (`unsaved`: the draft's "… not saved yet." line). Kept in the test's own
 * block so the `@redesign` block shows its write press and its reload (`redesign-specs-press.test.ts`), with a real wait
 * between them (`specs-wait-before-reload.test.ts`).
 */
type AfterPublish = { press: (l: Locator) => Promise<void>; lookAgain: (drawn: Locator, unsaved: Locator) => Promise<unknown> };

async function proveTheStandardSetUp(shell: Shell, page: Page, browser: Browser, baseURL: string, testInfo: TestInfo, afterPublish: AfterPublish) {
  test.setTimeout(20 * 60_000);
  const tag = projectTag(testInfo.project.name);
  const mark = shell === "now" ? `zz-std10-${tag}` : `zz-std10r-${tag}`;
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const fx = await existingClub(mark);
  let newEventId = "";
  const eventId = async () => {
    if (newEventId) return newEventId;
    const made = await prisma.event.findFirst({ where: { organizationId: fx.club.orgId, id: { not: fx.pastEventId } }, select: { id: true } });
    if (!made) throw new Error("no new tournament was made");
    newEventId = made.id;
    return newEventId;
  };
  // The redesign's create stores the closing date, so nothing is known against its event: every check is plain there.
  const known = shell === "redesign" ? [] : STANDARD_SETUP_KNOWN;
  const check = (q: string, what: string, run: () => Promise<string[]>) => judge(known, q, what, run);
  let other: BrowserContext | null = null;
  try {
    await page.addInitScript(installCounter, COUNTER);
    await signIn(page.context(), baseURL, fx.club, fx.pastEventId);

    // ── THE COUNT ───────────────────────────────────────────────────────────
    // The clock starts on the signed-in Home, as a secretary opening the app (plan §1: opening the app is not a press).
    const walk = shell === "now" ? journey(page, "secretary-standard-setup") : journey(page, "secretary-standard-setup@redesign");
    const w = tallied(walk);
    await page.goto(shell === "redesign" ? consoleUrl("/dashboard", "build") : "/dashboard");
    await page.locator("main").first().waitFor({ state: "visible", timeout: 30_000 });
    await w.settle();
    await counterOn(page);
    walk.start();
    walk.note("opens the app, signed in: Home");
    if (shell === "redesign") await walkTheRedesign(w, page, fx, eventId);
    else await walkTheScreensAsTheyAre(w, page, fx, mark, eventId);
    // The end of the count: the server's answer on the screen (above) AND the database reading live, Round 1 published.
    const id = await eventId();
    await expect
      .poll(async () => {
        const e = await prisma.event.findUniqueOrThrow({ where: { id }, select: { status: true, stages: { orderBy: { position: "asc" }, select: { teeSheetPublished: true } } } });
        return `${e.status} ${e.stages[0]?.teeSheetPublished ? "published" : "not published"}`;
      }, { timeout: 30_000, message: "the database does not read live with Round 1's tee sheet published" })
      .toBe("live published");
    const elapsed = walk.stop();
    walk.note("the tee sheet is published to players: live, Round 1 published, in the database");
    const browserSaw = await counterRead(page);

    const f = await walk.report(testInfo);
    await evidence(testInfo, f, w, browserSaw);
    // THE RATCHET, per project (QA gate of #1577, C1): held both ways once CI has measured this project; until then the
    // figures are printed to be written into `ceilingByProject`, and nothing is held. The ≤9 goal is the claim gate's.
    const held = ceilingOf(f.name, testInfo.project.name);
    const projectKey = `${process.env.E2E_ENGINE && process.env.E2E_ENGINE !== "chromium" ? `${process.env.E2E_ENGINE}-` : ""}${testInfo.project.name}`;
    if (held) {
      const breaches = ceilingBreaches(f, held);
      console.log(`PROOF-COUNT ${breaches.length ? "FAIL" : "ok"} ${f.name} (${projectKey}): ${f.presses} presses against a ceiling of ${held.presses}`);
      expect.soft(breaches, breaches.join("\n")).toEqual([]);
    } else {
      const figures = { presses: f.presses, screens: f.screens, visits: f.visits, returns: f.returns, boxes: f.boxes, chars: f.chars };
      console.log(`PROOF-COUNT unmeasured ${f.name} (${projectKey}): write ${JSON.stringify(figures)} into ceilingByProject["${projectKey}"] in e2e/journey-budgets.ts, with this run's id and sha`);
    }
    const claim = standardSetupClaimWhy();
    console.log(claim.presses === null ? `PROOF-CLAIM not yet: ${claim.why}` : `PROOF-CLAIM ${claim.why}`);
    const disagree = counterProblems(w.t, browserSaw);
    console.log(`PROOF-COUNTER ${disagree.length ? "FAIL" : "ok"} walk ${JSON.stringify(w.t)} · browser ${JSON.stringify({ clicks: browserSaw.clicks, selects: browserSaw.selects, enters: browserSaw.enters })}`);
    expect.soft(disagree, `the two counters disagree:\n${disagree.join("\n")}`).toEqual([]);
    expect.soft(elapsed, "the clock stopped before the walk was done").toBeGreaterThan(f.presses * READ_MS);
    expect.soft(f.route, "the walk did not start on Home").toEqual(expect.arrayContaining(["/dashboard"]));

    // ── THE QUALITY HALF: the same event, read by routes the code does not take ──
    const event = await prisma.event.findUniqueOrThrow({
      where: { id },
      select: {
        id: true, name: true, status: true, startOn: true, regDeadline: true, courseId: true, defaultTeeId: true, teePolicy: true, updatedAt: true,
        stages: { orderBy: { position: "asc" }, select: { id: true, type: true, format: true, scoringBasis: true, holes: true, handicapAllowance: true, playedOn: true, teeSheet: true, teeSheetPublished: true } },
        players: { select: { id: true, name: true, email: true, handicap: true, teeId: true, status: true } },
      },
    });
    const round = event.stages[0];
    const field = event.players.filter((p) => p.status === "confirmed");
    let sheet: StoredSheet | null = null;
    try {
      sheet = JSON.parse(round?.teeSheet || "null");
    } catch {
      sheet = null;
    }
    const groupOf = new Map<string, { name: string; time: string; index: number }>();
    (sheet?.groups ?? []).forEach((g, index) => (g.playerIds ?? []).forEach((pid) => groupOf.set(pid, { name: g.name ?? "", time: g.time ?? "", index })));
    const tenthsOf = (h: number) => Math.round(h * 10);
    const trap = field.find((p) => p.name === TRAP_MEMBER.name);

    /** A member signed in on a context of their own: the import made the entry and its tournament account; the sign-in is theirs. */
    const signInAs = async (ctx: BrowserContext, p: { name: string; email: string }) => {
      const user = await prisma.user.upsert({ where: { email: p.email }, create: { email: p.email, name: p.name, password: "x:unusable", emailVerifiedAt: new Date() }, update: {} });
      if (!(await prisma.account.findFirst({ where: { eventId: id, email: p.email }, select: { id: true } }))) {
        await prisma.account.create({ data: { eventId: id, name: p.name, email: p.email, role: "player" } });
      }
      await ctx.clearCookies();
      await signInWith(ctx, baseURL, sessionOf(user.id), id);
    };
    const phoneOf = () => browser.newContext({ ...testInfo.project.use, baseURL, viewport: { width: 393, height: 851 }, hasTouch: true, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });

    await check("Q2", "the tees are the club's competition tees, for every entry", async () => {
      const out: string[] = [];
      if (event.courseId !== fx.courseId) out.push(`the tournament is not at the club's home course (${event.courseId ?? "none"})`);
      if (event.defaultTeeId !== fx.teeId) out.push(`the tournament's tees are not the club's competition tee (${event.defaultTeeId ?? "none chosen"})`);
      for (const p of field) {
        const on = teeIdFor(event.teePolicy, p.teeId, null, event.defaultTeeId, (t) => t === fx.teeId, null);
        if (on !== fx.teeId) out.push(`${p.name} is scored off ${on || "no tee"}, not the competition tee`);
      }
      console.log(`PROOF-NOTE Q2 the tee policy stored is "${event.teePolicy}"; no entry carries a tee of its own: ${field.every((p) => !p.teeId)}`);
      return out;
    });

    await check("Q3", `the allowance in force is ${INDIVIDUAL_STROKE_PLAY_ALLOWANCE}% (Appendix C, individual stroke play), no override stored`, async () => {
      const out: string[] = [];
      if (!round) return ["the tournament has no round"];
      if (!(round.format === "Stroke Play" && round.scoringBasis === "net") && !/stableford/i.test(round.format)) out.push(`Round 1 is ${round.format}, ${round.scoringBasis}: not a net medal`);
      if (round.holes !== 18) out.push(`Round 1 is ${round.holes} holes`);
      // 0 is "the format's own" (the schema's default); a stored 95 is the same allowance written out. Anything else is an override.
      if (round.handicapAllowance !== 0 && round.handicapAllowance !== INDIVIDUAL_STROKE_PLAY_ALLOWANCE) out.push(`an override of ${round.handicapAllowance}% is stored`);
      const inForce = round.handicapAllowance > 0 ? round.handicapAllowance : recommendedAllowance(round.format, round.type);
      if (inForce !== INDIVIDUAL_STROKE_PLAY_ALLOWANCE) out.push(`the allowance in force is ${inForce}%, the Rules' is ${INDIVIDUAL_STROKE_PLAY_ALLOWANCE}%`);
      return out;
    });

    await check("Q5", "the closing date for entries is set, a club day on or before Round 1's", async () => {
      const roundDay = round?.playedOn || event.startOn;
      const out = deadlineProblems(event.regDeadline, roundDay);
      if (out.length) return out;
      // And Entries says it: the day of the month in the club's words.
      await page.goto(`/registration?bust=${Date.now()}`);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 30_000 });
      const day = String(Number(event.regDeadline.slice(8, 10)));
      const main = await page.locator("main").innerText();
      return new RegExp(`(?<!\\d)0?${day}(?!\\d)`).test(main) ? [] : [`Entries does not show the closing date (${event.regDeadline})`];
    });

    await check("Q1", "every drawn player has a tee time: the stored sheet, each member's Today from the server, two members on their own phones", async () => {
      const out = sheetProblems(sheet, field);
      if (field.length !== ROSTER.length) out.push(`the field is ${field.length}, not the roster's ${ROSTER.length}`);
      if (!round?.teeSheetPublished) out.push("Round 1's tee sheet is not published");
      if (out.length) return out;
      const ctx = await browser.newContext({ baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
      other = ctx;
      try {
        for (const p of field) {
          const g = groupOf.get(p.id)!;
          await signInAs(ctx, p);
          const res = await ctx.request.get(`/me?bust=${Date.now()}`, { maxRedirects: 0 });
          if (res.status() !== 200) {
            out.push(`${p.name}'s Today answered ${res.status()}, not 200`);
            continue;
          }
          const words = wordsOfHtml(await res.text());
          if (!words.includes(g.name)) out.push(`${p.name}'s Today does not name their group (${g.name})`);
          else if (!timeShownPattern(g.time).test(words)) out.push(`${p.name}'s Today does not show their tee time (${g.time})`);
        }
      } finally {
        await ctx.close();
        other = null;
      }
      // In a browser: the first and the last group, each on their own phone.
      const ends = [sheet!.groups![0], sheet!.groups![sheet!.groups!.length - 1]];
      for (const g of ends) {
        const p = field.find((x) => x.id === g.playerIds![0])!;
        const phone = await phoneOf();
        other = phone;
        try {
          await signInAs(phone, p);
          const today = await phone.newPage();
          watchPageErrors(today, errors, "member");
          const res = await today.goto(`/me?bust=${Date.now()}`);
          if (res?.status() !== 200) {
            out.push(`${p.name}'s Today opened ${res?.status()} on their phone`);
            continue;
          }
          const main = today.locator("main");
          await expect(main, `${p.name} is not given their group on Today`).toContainText(g.name!, { timeout: 30_000 });
          if (!timeShownPattern(g.time!).test(await main.innerText())) out.push(`${p.name}'s Today, on their phone, does not show ${g.time}`);
        } finally {
          await phone.close();
          other = null;
        }
      }
      return out;
    });

    await check("Q4", `every member plays off the Rules' figure at ${INDIVIDUAL_STROKE_PLAY_ALLOWANCE}% (score entry's list of the field)`, async () => {
      if (!round) return ["the tournament has no round"];
      // CONTROL: the table written by hand and the working agree for every member, and the trap is a trap.
      const out: string[] = [];
      for (const m of ROSTER) {
        if (RULES_TABLE[m.indexTenths]?.playing !== playingByRule(m.indexTenths, COMPETITION_TEE, INDIVIDUAL_STROKE_PLAY_ALLOWANCE)) out.push(`the spec's own table and working disagree at ${m.indexTenths / 10}`);
      }
      await page.goto(`/entry?round=${round.id}&bust=${Date.now()}`);
      const picker = page.locator(`[id="${round.id}-entry-player"]`);
      await expect(picker, "score entry draws no list of the field").toBeVisible({ timeout: 30_000 });
      const said = await picker.locator("option").allInnerTexts();
      const shown = new Map<string, number | null>();
      for (const p of field) {
        const line = said.find((s) => s.startsWith(`${p.name} (`)) ?? "";
        shown.set(p.name, readPlaysOff(line));
      }
      const fieldByIndex = field.map((p) => ({ name: p.name, indexTenths: tenthsOf(p.handicap) }));
      for (const p of fieldByIndex) {
        if (!ROSTER.some((m) => m.name === p.name && m.indexTenths === p.indexTenths)) out.push(`${p.name} was entered with index ${p.indexTenths / 10}, not the roster's`);
      }
      return [...out, ...handicapProblems(shown, fieldByIndex, COMPETITION_TEE)];
    });

    const hole1 = { par: CARD_PARS[0], si: CARD_SI[0] };
    const trapPlays = playingByRule(TRAP_MEMBER.indexTenths, COMPETITION_TEE, INDIVIDUAL_STROKE_PLAY_ALLOWANCE);
    const received = strokesOnHole(trapPlays, hole1.si);
    let scored = false;
    const memberPhone = await phoneOf();
    other = memberPhone;
    try {
      const card = await memberPhone.newPage();
      watchPageErrors(card, errors, "member");

      await check("Q6", `the ${TRAP_MEMBER.indexTenths / 10} member opens the card and scores 5 on hole 1 (par ${hole1.par}, stroke index ${hole1.si}); the database has it`, async () => {
        if (!trap || !round) return ["the 10.5 member is not in the field"];
        await signInAs(memberPhone, trap);
        const res = await card.goto(`/me/card?bust=${Date.now()}`);
        if (res?.status() !== 200) return [`the card opened ${res?.status()}`];
        await expect(card.getByText("Hole", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
        const out: string[] = [];
        // Before the score: the stroke on hole 1, and the playing handicap it is worked from (11, never the rounded-twice 10).
        const mark = card.locator('summary[aria-label$="on this hole — how it was worked out"]').first();
        await expect(mark, "the card does not say the stroke on hole 1").toContainText(`${received} shot`, { timeout: 20_000 });
        await mark.click();
        const says = ((await mark.locator("xpath=..").locator(".why-says").innerText()) ?? "").replace(/\s+/g, " ");
        await card.keyboard.press("Escape");
        if (!says.includes(`your playing handicap is ${trapPlays} and this hole is stroke index ${hole1.si}`)) out.push(`the card's working says “${says.slice(0, 160)}”, not a playing handicap of ${trapPlays} on stroke index ${hole1.si}`);
        const pad = card.getByRole("button", { name: /^5\s*Bogey$/ });
        await expect(pad).toBeEnabled({ timeout: 20_000 });
        await pad.click();
        await expect
          .poll(async () => {
            const sc = await prisma.scorecard.findFirst({ where: { stageId: round.id, playerId: trap.id }, select: { strokes: true } });
            return sc ? (JSON.parse(sc.strokes) as (number | null)[])[0] : null;
          }, { timeout: 30_000, message: "the 5 never reached the database" })
          .toBe(5);
        scored = true;
        // And the card's Net says the allowance in force, in words (Q3 on the screen): "95% of your course handicap of 11.19".
        const net = card.locator('summary[aria-label^="Net "]').first();
        if (await net.isVisible().catch(() => false)) {
          await net.click();
          const why = ((await net.locator("xpath=..").locator(".why-says").innerText()) ?? "").replace(/\s+/g, " ");
          await card.keyboard.press("Escape");
          const h = /playing handicap of (\d+) is (\d+)% of your course handicap of ([\d.]+)/.exec(why);
          if (!h) out.push(`the Net's working does not say the allowance: “${why.slice(0, 160)}”`);
          else if (Number(h[1]) !== trapPlays || Number(h[2]) !== INDIVIDUAL_STROKE_PLAY_ALLOWANCE) out.push(`the Net's working says ${h[1]} at ${h[2]}%, the Rules give ${trapPlays} at ${INDIVIDUAL_STROKE_PLAY_ALLOWANCE}%`);
        } else {
          console.log("PROOF-NOTE Q6 the card draws no Net strip after one hole: the allowance is read on score entry (Q4) only");
        }
        return out;
      });

      await check("Q7", "the board shows the score: net level par through 1 (a stroke received on stroke index 7)", async () => {
        if (!scored || !trap || !round) return ["no score to show (Q6)"];
        const res = await card.goto(`/me/board?bust=${Date.now()}`);
        if (res?.status() !== 200) return [`the board opened ${res?.status()}`];
        const main = card.locator("main");
        await expect(main, "the member is not on their board").toContainText(trap.name, { timeout: 30_000 });
        const text = (await main.innerText()).replace(/\s+/g, " ");
        // Worked from the Rules: 5 strokes, less the strokes received on SI 7, against par 4.
        const stableford = /stableford/i.test(round.format);
        const figure = stableford
          ? String(Math.max(0, 2 + hole1.par - (5 - received)))
          : ((n: number) => (n === 0 ? "E" : n > 0 ? `\\+${n}` : `[-−]${-n}`))(5 - received - hole1.par);
        // The board writes it "Name thru 1 E – Partner": the word "thru" sits between the name and the holes played.
        const row = new RegExp(`${escape(trap.name)}\\s+(?:thru\\s+)?1\\s+${figure}(?![\\d])`);
        if (row.test(text)) return [];
        const at = text.indexOf(trap.name);
        return [`the board's line for ${trap.name} reads “${text.slice(at, at + trap.name.length + 30)}”, not through 1 at ${figure.replace(/\\/g, "")}`];
      });
    } finally {
      await memberPhone.close();
      other = null;
    }

    await check("Q8", "the locks hold after publish: details, rounds and (with a card in) the tees drawn shut with their reason; the tee sheet still moves; a ninth player is answered in words", async () => {
      const out: string[] = [];
      const before = await prisma.event.findUniqueOrThrow({ where: { id }, select: { updatedAt: true, defaultTeeId: true, teePolicy: true, courseId: true, name: true } });
      const roundBefore = await prisma.stage.findUniqueOrThrow({ where: { id: round!.id }, select: { format: true, scoringBasis: true, handicapAllowance: true, holes: true } });

      // details: Event details, the name and the course Fixed with the reason under the lines, and no Change on either.
      const ev = new EventScreen(page);
      await ev.open();
      for (const line of ["name", "course"] as const) {
        if ((await ev.row(line).getAttribute("data-row-state")) !== "locked") out.push(`Event details: the ${line} is not fixed after publish`);
        if ((await ev.changePress(line).count()) > 0) out.push(`Event details still offers a change of the ${line}`);
      }
      if ((await ev.lockNotes().filter({ hasText: "fixed when you published" }).count()) !== 1) out.push("Event details does not say once why it is fixed");
      // N6f (the Golf Product Lead, 22 Dec): the tournament's tees are TAKEN with a card in, the started round keeping its own.
      if (scored && (await ev.row("tees").getAttribute("data-row-state")) === "locked") out.push("Event details shuts the tournament's tees with a card in, though the started round keeps its own (N6f)");

      // the tees (D6): with a card in, who may play other tees is shut, the reason under it; Played from stays open (N6f).
      if (scored) {
        await page.goto(`/event?bust=${Date.now()}`);
        const tees = page.locator("#default-tee");
        await expect(tees, "Tournament details draws no Played from").toHaveCount(1, { timeout: 30_000 });
        if (!(await tees.isEnabled())) out.push("Played from is shut with a card in, though the started round keeps its tees (N6f)");
        const policy = page.getByRole("group", { name: "Who may play other tees" }).getByRole("radio");
        if ((await policy.count()) !== 3) out.push(`who may play other tees draws ${await policy.count()} choices, not three`);
        for (let i = 0; i < (await policy.count()); i++) if (await policy.nth(i).isEnabled()) out.push(`who may play other tees: choice ${i + 1} is offered with a card in`);
        const door = page.getByTestId("default-tee-door");
        if (!(await door.isVisible().catch(() => false)) || !(await door.innerText()).trim()) out.push("the shut tee policy does not say why, under it");
      }

      // rounds: one medal has nothing the publishing lock holds (no cut, no draw), so nothing is Fixed and nothing says it is. What
      // holds its format is the first card: the round's line then says its settings as words, and the conditions are put right by Correct.
      const rounds = new RoundsScreen(page);
      await rounds.open();
      await expect(rounds.round("Round 1"), "Rounds & formats does not draw Round 1").toBeVisible();
      if ((await rounds.lockNotes().count()) > 0) out.push("Rounds & formats says something is fixed on a one-round medal");
      if (scored) {
        for (const row of /stableford/i.test(round!.format) ? (["allowance"] as const) : (["scoring", "allowance"] as const)) {
          const press = rounds.press(rounds.row(row));
          const word = (await press.count()) === 0 ? "nothing" : ((await press.textContent()) ?? "").trim();
          if (word !== "Correct") out.push(`with a card in, the ${row} line offers "${word}" and not Correct`);
        }
        const line = await rounds.change(rounds.round("Round 1"));
        if (!(await line.locator("[data-round-settings-text]").isVisible())) out.push("a round with a card in does not say its settings are kept");
        if ((await line.getByLabel("Format", { exact: true }).count()) > 0) out.push("Round 1's format is still offered with a card in");
      }

      // CONTROL: the tee sheet locks only at completion, so its draw is open and a player can still be moved.
      const sheetScreen = new TeeTimesPage(page);
      await sheetScreen.open(round!.id);
      const draw = await sheetScreen.openSection("draw");
      if ((await draw.locator("[data-locked-once]").first().getAttribute("data-locked-once")) !== "open") out.push("CONTROL: the tee sheet is locked after publish (it should lock only at completion)");
      // The mover is a player in a group no card has begun: once Q6 put a score in, the app shuts the player-move box of the
      // begun group (`!locks[i]` in FoursomeMaker; the group holds its slot), so asking it of the scored member's group
      // (field[0] is that group's first player) found no box and read as "no move offered" (CI 48041223740, Q8 on every project).
      const sheetNow = JSON.parse((await prisma.stage.findUniqueOrThrow({ where: { id: round!.id }, select: { teeSheet: true } })).teeSheet || "null") as StoredSheet | null;
      const openGroup = sheetNow?.groups?.find((g) => !scored || !trap || !(g.playerIds ?? []).includes(trap.id));
      const mover = field.find((p) => (openGroup?.playerIds ?? []).includes(p.id)) ?? field[0];
      if (openGroup?.name) await sheetScreen.openGroup(openGroup.name);
      if (!(await draw.getByLabel(`Move ${mover.name} to`, { exact: true }).isVisible().catch(() => false))) out.push(`CONTROL: the draw offers no move for ${mover.name}`);

      // Nothing the locks hold changed while the locked screens were opened (read before the control below writes).
      const after = await prisma.event.findUniqueOrThrow({ where: { id }, select: { updatedAt: true, defaultTeeId: true, teePolicy: true, courseId: true, name: true } });
      const roundAfter = await prisma.stage.findUniqueOrThrow({ where: { id: round!.id }, select: { format: true, scoringBasis: true, handicapAllowance: true, holes: true } });
      if (JSON.stringify(after) !== JSON.stringify(before)) out.push("the tournament's row changed under the lock");
      if (JSON.stringify(roundAfter) !== JSON.stringify(roundBefore)) out.push("Round 1's row changed under the lock");

      // CONTROL, PRESSED: the second group goes first and Save changes; a fresh load shows the sheet moved, still whole and
      // still published. The times stay with the slots, so the second group's players now tee off first.
      const readSheet = async () => {
        const s = await prisma.stage.findUniqueOrThrow({ where: { id: round!.id }, select: { teeSheet: true, teeSheetPublished: true } });
        return { raw: s.teeSheet ?? "", sheet: JSON.parse(s.teeSheet || "null") as StoredSheet | null, published: s.teeSheetPublished };
      };
      const was = await readSheet();
      const second = was.sheet?.groups?.[1];
      if (!second?.name) out.push("CONTROL: the published sheet has no second group to move");
      else if (scored) {
        // Q6 put a card in: the group that has begun holds its slot (`groupStep` returns null for a locked slot), and with
        // two groups no other group can pass it. The arrow is drawn and shut: that IS the lock holding, so it is asserted,
        // not pressed (a press on a disabled button waits out its 20 s: the CI failure of 7beadf581).
        const begun = was.sheet!.groups!.find((g) => (g.playerIds ?? []).includes(trap?.id ?? ""))?.name;
        if (!begun) out.push("CONTROL: the scored member is in no group of the sheet");
        else if ((await sheetScreen.changeGroup(begun).count()) > 0) out.push(`CONTROL: a card is in, yet ${begun}, which has begun, can still be changed`);
        if (begun !== second.name) await sheetScreen.openGroup(second.name);
        const arrow = draw.getByRole("button", { name: `Move ${second.name} earlier`, exact: true });
        await expect(arrow, "the second group's earlier arrow is drawn while it is open, and not once it has begun").toHaveCount(begun === second.name ? 0 : 1, { timeout: 20_000 });
        if (begun !== second.name && (await arrow.isEnabled())) out.push("CONTROL: a card is in, yet the second group can still be moved earlier past the group that has begun");
        console.log("PROOF-NOTE Q8 a card is in: the begun group holds its slot, its earlier arrow is shut (the move is not pressed)");
      } else {
        await sheetScreen.openGroup(second.name);
        await afterPublish.press(draw.getByRole("button", { name: `Move ${second.name} earlier`, exact: true }));
        await afterPublish.press(page.getByRole("button", { name: "Save changes", exact: true }));
        const saved = await expect
          .poll(async () => (await readSheet()).raw, { timeout: 20_000 })
          .not.toBe(was.raw)
          .then(() => true, () => false);
        if (!saved) out.push("CONTROL: moving the second group earlier was not saved after publish");
        await afterPublish.lookAgain(draw.getByRole("button", { name: /^Change / }).first(), page.getByText(/not saved yet\./));
        await expect(draw.getByRole("button", { name: /^Change / }).first(), "the tee sheet did not draw again").toBeVisible({ timeout: 30_000 });
        const now = await readSheet();
        if (saved && JSON.stringify(now.sheet?.groups?.[0]?.playerIds ?? []) !== JSON.stringify(second.playerIds ?? [])) out.push("CONTROL: after the move the first slot does not hold the second group's players");
        if (JSON.stringify(now.sheet?.groups?.map((g) => g.time)) !== JSON.stringify(was.sheet?.groups?.map((g) => g.time))) out.push("CONTROL: the move changed the slots' times");
        if (!now.published) out.push("CONTROL: the move unpublished the tee sheet");
        out.push(...sheetProblems(now.sheet, field).map((p) => `CONTROL, after the move: ${p}`));
      }

      // THE NINTH PLAYER (the QA gate of #1577): the field locks at launch through the one field rule, and a stroke medal
      // may still take a late entry by its own window. Either answer is right, SAID WHERE THE PRESS WAS: refused in words
      // with the field still eight, or taken as a late entry with the published sheet untouched (a late entry is placed by
      // the Committee; publishing is never undone by an entry). Silence, or a changed sheet, fails.
      const ninth = `${mark} Ninth Entrant`;
      const sheetBeforeNinth = await readSheet();
      const entriesBefore = await prisma.player.count({ where: { eventId: id } });
      await page.goto(`/registration?bust=${Date.now()}`);
      await expect(page.getByText(field[1].name).first(), "Entries does not list the field").toBeVisible({ timeout: 30_000 });
      const nameBox = page.getByLabel("Player name");
      if (await nameBox.isVisible().catch(() => false)) {
        await nameBox.fill(ninth);
        await afterPublish.press(page.getByRole("button", { name: /Add to field|Add late entry/ }));
        let outcome = "";
        const until = Date.now() + 20_000;
        while (!outcome && Date.now() < until) {
          if ((await prisma.player.count({ where: { eventId: id, name: ninth } })) > 0) outcome = "added";
          else {
            // The page's own alerts, never Next's route announcer (also role="alert").
            const said = (await page.locator('[role="alert"]:not(#__next-route-announcer__)').allInnerTexts().catch(() => [] as string[])).map((s) => s.trim()).filter((s) => s && !/^Saved\b/.test(s)).join(" · ");
            if (said) outcome = `refused: ${said}`;
            else await page.waitForTimeout(500);
          }
        }
        const sheetAfterNinth = await readSheet();
        if (!outcome) out.push("the ninth player was neither entered nor refused in words where Add was pressed");
        else if (outcome === "added") {
          console.log("PROOF-NOTE Q8 the ninth player was taken as a late entry (a stroke medal's late-entry window)");
          if (sheetAfterNinth.raw !== sheetBeforeNinth.raw) out.push("taking the ninth player as a late entry changed the published tee sheet");
          if (!sheetAfterNinth.published) out.push("taking the ninth player unpublished the tee sheet");
        } else {
          console.log(`PROOF-NOTE Q8 the ninth player was ${outcome}`);
          const entriesAfter = await prisma.player.count({ where: { eventId: id } });
          if (entriesAfter !== entriesBefore) out.push(`the ninth player was refused in words, yet the entries went from ${entriesBefore} to ${entriesAfter}`);
          if (sheetAfterNinth.raw !== sheetBeforeNinth.raw) out.push("a refused ninth player changed the published tee sheet");
        }
      } else {
        const why = (await page.locator("#scope-lock-banner").first().innerText().catch(() => "")).trim();
        if (!why) out.push("Entries offers no way to add a ninth player after publish and says nothing about why");
        else console.log(`PROOF-NOTE Q8 Entries offers no add after publish, and says why: ${why}`);
      }
      return out;
    });

    await check("Q9", "nothing threw on any page; nothing was refused in the counted stretch", async () => [
      ...errors.map((e) => `a page threw: ${e}`),
      ...browserSaw.alerts.map((a) => `an alert was drawn while she set up: ${a}`),
    ]);
  } finally {
    if (other) await (other as BrowserContext).close().catch(() => undefined);
    await teardown(mark);
  }
}

test("secretary-standard-setup: an existing club's standard medal, from Home to the tee sheet published, on the screens as they are", async ({ page, browser, baseURL }, testInfo) => {
  await proveTheStandardSetUp("now", page, browser, baseURL!, testInfo, {
    press: (l) => l.click(),
    lookAgain: async (drawn, unsaved) => {
      await expect(drawn, "the tee sheet is not drawn").toBeVisible({ timeout: 20_000 });
      await expect(unsaved, "the move still says it is not saved").toHaveCount(0, { timeout: 20_000 });
      await page.reload();
    },
  });
});

test.describe("@redesign", () => {
  test("secretary-standard-setup@redesign: an existing club's standard medal, from Home to the tee sheet published, through the redesign", async ({ page, browser, baseURL }, testInfo) => {
    // After the count and the checks, Q8's control writes on the published sheet (the second group moved earlier, Save
    // changes) and looks again on a fresh load.
    await proveTheStandardSetUp("redesign", page, browser, baseURL!, testInfo, {
      press: (l) => l.click(),
      lookAgain: async (drawn, unsaved) => {
        await expect(drawn, "the tee sheet is not drawn").toBeVisible({ timeout: 20_000 });
        await expect(unsaved, "the move still says it is not saved").toHaveCount(0, { timeout: 20_000 });
        await page.reload();
      },
    });
  });
});
