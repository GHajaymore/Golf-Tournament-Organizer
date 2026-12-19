import { test, expect, type BrowserContext, type Locator, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, memberSession, signIn, signInWith, dayIn, NAMES, type Club } from "./rounds-fixture";
import { clubZoneFor } from "./club-zone";
import { live } from "./live";
import { pressRadio } from "./press-radio";
import { watchPageErrors } from "./page-errors";
import { MATCH_CHANGED_ELSEWHERE } from "../src/lib/domain/pending-card";

/**
 * A SCORE TAPPED WHILE ANOTHER TOURNAMENT IS OPEN IN THE SAME BROWSER (18 Dec 2026, the break hunt's attempt 16 and the match round
 * the hunt never reached).
 *
 * A browser holds ONE open tournament. A scorer with the first tournament's card in tab 1 opens a second one in tab 2, goes back to
 * tab 1 and taps. Rule 5.1's result is the one the committee holds, so a tap must never land on the wrong tournament, and a tap that
 * was not kept must say so, and say why, where it was made.
 *
 *   staff, a match round    the tap is written to NEITHER tournament; the screen says it was not kept; with the first tournament open
 *                           again the next tap carries every hole tapped, none lost
 *   the reason              the screen says another tournament is open, which is the only thing the scorer can put right
 *   what it says, DONE      on the desk and on a player's own phone: the event opened again, the button the sentence names pressed, and
 *                           the refused hole is in the club's record. A tapped hole is a switch, and "press it again" took it off
 *   tapped off again        the refused hole pressed a second time, and one whose answer was lost: the sentence and the button agree, and the
 *                           club ends with what is on the screen
 *   a Final result, again   its answer lost, then "Save them now": the club holds a result, not a card of holes nobody played
 *   two staff tabs          the same match open twice: the tab that read the card before the other one saved does not write over it
 *   a player, a medal       the stored cards of BOTH tournaments after each tap: each holds only the strokes its own screen was given,
 *                           also for a hole tapped after tab 1 has caught up with the other tournament
 *
 * Every test makes its own club `zz-otheropen-*`, invented names and `@example.invalid` addresses, dropped in a `finally`. Light: one
 * browser, two tabs. What it cannot see: two people on two devices (`stale-card-save.spec.ts`, `expert-committee-first.spec.ts`).
 */

// A save on WebKit is not always seen through the service worker (docs/claude/e2e-traps.md), and nothing here is about it.
test.use({ serviceWorkers: "block" });

const ZONE = clubZoneFor(undefined);
const [ANN, BEA] = NAMES;
const CONTROL_MS = 20_000;

const markOf = (project: string, n: number) => `zz-otheropen-${project.replace(/[^a-z]/gi, "").toLowerCase()}-${n}x`;

test.beforeEach(({}, info) => {
  test.skip(info.project.name === "small-phone", "a phone and a desktop: nothing here is about a narrower one");
  test.setTimeout(150_000);
});

test.afterAll(async () => {
  await prisma.$disconnect();
});

// ── the match round, on Score entry ──────────────────────────────────────────

/** A live tournament of one match, Ann against Bea, nothing scored, played today. `event`: who enters the scores, where it matters. */
async function liveMatch(club: Club, name: string, over: Record<string, unknown> = {}) {
  const { event, stages, players, flights } = await makeEvent(club, name, {
    status: "live",
    stages: [{ type: "Round Robin", format: "Match Play", scoringBasis: "gross", playedOn: dayIn(ZONE) }],
    players: 2,
    flights: 1,
    event: { launchedAt: new Date(), format: "match", ...over },
  });
  const match = await prisma.match.create({
    data: {
      eventId: event.id, stageId: stages[0].id, groupId: flights[0].id, round: 1,
      playerAId: players[0].id, playerBId: players[1].id, teamAId: "", teamBId: "",
      holes: JSON.stringify(new Array(18).fill(null)),
    },
  });
  return { id: event.id, name: event.name, matchId: match.id };
}

/** The holes a stored match holds, written "A.H" and trimmed of the holes nobody has played: "" is an untouched card. */
const storedHoles = async (matchId: string) => {
  const m = await prisma.match.findUniqueOrThrow({ where: { id: matchId }, select: { holes: true } });
  return (JSON.parse(m.holes) as (string | null)[]).map((h) => h ?? ".").join("").replace(/\.+$/, "");
};
const keeps = (matchId: string, want: string, what: string) => expect.poll(() => storedHoles(matchId), { timeout: CONTROL_MS, message: what }).toBe(want);

const toAnn = (page: Page, hole: number) => page.getByRole("button", { name: `Hole ${hole} to ${ANN}`, exact: true });
const toBea = (page: Page, hole: number) => page.getByRole("button", { name: `Hole ${hole} to ${BEA}`, exact: true });
const halved = (page: Page, hole: number) => page.getByRole("button", { name: `Hole ${hole} halved`, exact: true });
const said = (page: Page) => page.locator('[role="status"], [role="alert"]:not(#__next-route-announcer__)');
const savedLine = (page: Page) => page.getByRole("status").filter({ hasText: /^\s*Saved\s*$/ });

async function openEntry(page: Page) {
  await page.goto("/entry");
  await expect(toAnn(page, 1), "Score entry does not draw the match").toBeVisible({ timeout: 30_000 });
  await live(toAnn(page, 1), "the match's first hole");
}

/** The other tournament opened in another tab the way a person does it: the club's list, Manage, and its Home drawn. */
async function opensInTab(tab: Page, name: string) {
  await tab.goto("/tournaments");
  const manage = tab.getByRole("button", { name: `Manage ${name}`, exact: true }).locator("visible=true").first();
  await expect(manage, `the list has no way into ${name}`).toBeVisible({ timeout: 30_000 });
  await live(manage);
  await manage.click();
  await tab.waitForURL((u) => u.pathname === "/dashboard", { timeout: 30_000 });
  await expect(tab.locator("main h1").first()).toContainText(name, { timeout: 30_000 });
}

/** Two matches, two tournaments; tab 1 has saved hole 1 of the first, and tab 2 has then opened the second. */
async function firstHoleInThenAnotherOpens(page: Page, context: BrowserContext, baseURL: string, mark: string, errors: string[]) {
  const club = await makeClub(mark);
  const b = await liveMatch(club, "Winter Singles");
  const a = await liveMatch(club, "Autumn Singles");
  await signIn(context, baseURL, club, a.id);
  await openEntry(page);
  await toAnn(page, 1).click();
  await keeps(a.matchId, "A", "the control: a tap with its own tournament open is not stored");
  await expect(savedLine(page).first(), "the control: a stored tap is not said to be saved").toBeVisible({ timeout: CONTROL_MS });
  const tab = await context.newPage();
  watchPageErrors(tab, errors, "tab 2");
  await opensInTab(tab, b.name);
  await page.bringToFront();
  return { a, b, tab };
}

/** The line that says the tap was not kept, whatever its words. */
const notKept = (page: Page) => said(page).filter({ hasText: /not saved|not sent|not kept|out of date|nothing was (changed|saved)/i }).first();

test("a match hole tapped while another tournament is open is written to neither, and no hole is lost", async ({ page, context, baseURL }, info) => {
  const mark = markOf(info.project.name, 1);
  const errors: string[] = [];
  watchPageErrors(page, errors, "tab 1");
  try {
    const { a, b, tab } = await firstHoleInThenAnotherOpens(page, context, baseURL!, mark, errors);

    await toAnn(page, 2).click();
    await expect(notKept(page), "a tap that was not kept is not said to be").toBeVisible({ timeout: CONTROL_MS });
    await expect(savedLine(page), "a tap nobody stored reads Saved").toHaveCount(0);
    expect(await storedHoles(a.matchId), "the first tournament's match moved while another was open").toBe("A");
    expect(await storedHoles(b.matchId), "the tap landed on the tournament opened since").toBe("");
    // The hole is still on the scorer's screen, so nothing they tapped has to be remembered.
    await expect(toAnn(page, 2), "the tap nobody stored was taken off the screen").toHaveAttribute("aria-pressed", "true");

    // The way out: the first tournament opened again, and the next tap carries the whole card. Won, won, lost: 1 up after three.
    await opensInTab(tab, a.name);
    await page.bringToFront();
    await toBea(page, 3).click();
    await keeps(a.matchId, "AAB", "with its own tournament open again, the card did not arrive whole");
    expect(await storedHoles(b.matchId), "the other tournament's match was written to").toBe("");
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await dropClub(mark);
  }
});

test("a match hole that is not kept because another tournament is open says that, not something else", async ({ page, context, baseURL }, info) => {
  const mark = markOf(info.project.name, 2);
  const errors: string[] = [];
  watchPageErrors(page, errors, "tab 1");
  try {
    await firstHoleInThenAnotherOpens(page, context, baseURL!, mark, errors);
    await toAnn(page, 2).click();
    await expect(notKept(page), "a tap that was not kept is not said to be").toBeVisible({ timeout: CONTROL_MS });
    const words = (await page.locator('[role="status"], [role="alert"], [data-not-saved]').allInnerTexts()).map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean).join(" | ");
    // The signal is there (tab 2 has just loaded a whole page), so a sentence about the connection sends the scorer the wrong way.
    await expect(
      page.getByText(/another (event|tournament) is open/i).locator("visible=true").first(),
      `the screen does not say why the hole was not kept. It says: "${words}"`,
    ).toBeVisible({ timeout: 5_000 });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await dropClub(mark);
  }
});

/** The refusal names this button, and never "press it again": the hole is still pressed, and a second press takes it off. */
async function namesTheButton(page: Page, name: string) {
  const why = said(page).filter({ hasText: /another event is open/i }).first();
  await expect(why, "the screen does not say why the hole was not kept").toBeVisible({ timeout: CONTROL_MS });
  await expect(why, "the sentence does not name the button that sends the hole").toContainText(`press ${name}`);
  await expect(page.getByText(/press it again/i).locator("visible=true"), "a pressed hole is a switch: pressing it again takes it off").toHaveCount(0);
  await expect(page.getByRole("button", { name, exact: true }), `the sentence names "${name}" and the screen has no such button`).toBeVisible();
}

test("Score entry: doing what the refusal says puts the refused hole in, and it is not switched off", async ({ page, context, baseURL }, info) => {
  const mark = markOf(info.project.name, 5);
  const errors: string[] = [];
  watchPageErrors(page, errors, "tab 1");
  try {
    const { a, b, tab } = await firstHoleInThenAnotherOpens(page, context, baseURL!, mark, errors);
    await toAnn(page, 2).click();
    await namesTheButton(page, "Save them now");
    expect(await storedHoles(a.matchId), "CONTROL: the hole was refused").toBe("A");

    // Step by step as the sentence has it: this event opened in another tab, back here, the button.
    await opensInTab(tab, a.name);
    await page.bringToFront();
    await page.getByRole("button", { name: "Save them now", exact: true }).click();
    await keeps(a.matchId, "AA", "the scorer did what the screen said and the hole is not in the record");
    await expect(savedLine(page).first()).toBeVisible({ timeout: CONTROL_MS });
    await expect(toAnn(page, 2), "the hole was switched off").toHaveAttribute("aria-pressed", "true");
    expect(await storedHoles(a.matchId), "and it stayed in").toBe("AA");
    expect(await storedHoles(b.matchId), "the other tournament's match was written to").toBe("");
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await dropClub(mark);
  }
});

const saveThem = (page: Page) => page.getByRole("button", { name: "Save them now", exact: true });

/** The next saves from Score entry, one by one: "lost" is stored and its answer never arrives; "nosignal" never reaches the club. Then all pass. */
async function nextSaves(page: Page, ...how: ("lost" | "nosignal")[]) {
  const done: string[] = [];
  await page.route(/\/entry(?:\?.*)?$/, async (route) => {
    const next = how[done.length];
    if (route.request().method() !== "POST" || !next) return route.fallback();
    done.push(next);
    if (next === "lost") await route.fetch();
    await route.abort("connectionreset");
  });
  return done;
}

test("Score entry: a hole tapped off after its save failed: the words never name a button that has gone, and the club ends with the screen", async ({ page, context, baseURL }, info) => {
  const mark = markOf(info.project.name, 7);
  const errors: string[] = [];
  watchPageErrors(page, errors, "tab 1");
  try {
    const { a, b, tab } = await firstHoleInThenAnotherOpens(page, context, baseURL!, mark, errors);
    await toAnn(page, 2).click();
    await namesTheButton(page, "Save them now");

    // Pressed again it comes off, and that is refused as well: the club never had it, so there is nothing to send and no button.
    await toAnn(page, 2).click();
    await expect(toAnn(page, 2)).toHaveAttribute("aria-pressed", "false");
    await expect(said(page).filter({ hasText: "nothing on it is waiting to be sent" }).first(), "the screen does not say how the card stands").toBeVisible({ timeout: CONTROL_MS });
    await expect(saveThem(page), "nothing is waiting, and the button is still there").toHaveCount(0);
    await expect(page.getByText(/press Save them now/i).locator("visible=true"), "the words name a button that is not on the screen").toHaveCount(0);
    expect(await storedHoles(a.matchId)).toBe("A");

    // Its own tournament open again. Hole 2 reaches the club and the answer is lost; taken off with no signal, the club still has it.
    await opensInTab(tab, a.name);
    await page.bringToFront();
    const failed = await nextSaves(page, "lost", "nosignal");
    await toAnn(page, 2).click();
    await expect(saveThem(page), "a hole whose answer was lost is not said to be waiting").toBeVisible({ timeout: CONTROL_MS });
    expect(await storedHoles(a.matchId), "CONTROL: the hole did not reach the club, so no answer was lost").toBe("AA");
    await toAnn(page, 2).click();
    await expect.poll(() => failed, { timeout: CONTROL_MS, message: "CONTROL: the second press was not sent" }).toEqual(["lost", "nosignal"]);
    await expect(toAnn(page, 2)).toHaveAttribute("aria-pressed", "false");
    await expect(notKept(page)).toBeVisible({ timeout: CONTROL_MS });
    expect(await storedHoles(a.matchId), "CONTROL: the club no longer has the hole").toBe("AA");
    await expect(saveThem(page), "the club may hold a hole this screen does not show, and there is no way to send it").toBeVisible();
    await saveThem(page).click();
    await keeps(a.matchId, "A", "the club kept a hole the scorer had taken off");
    await expect(saveThem(page)).toHaveCount(0, { timeout: CONTROL_MS });
    expect(await storedHoles(b.matchId), "the other tournament's match was written to").toBe("");
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await dropClub(mark);
  }
});

test("Score entry: a Final result whose answer was lost goes again as a result, not as holes nobody played", async ({ page, context, baseURL }, info) => {
  const mark = markOf(info.project.name, 8);
  const errors: string[] = [];
  watchPageErrors(page, errors, "tab 1");
  try {
    const club = await makeClub(mark);
    const a = await liveMatch(club, "Autumn Singles");
    await prisma.stage.updateMany({ where: { eventId: a.id }, data: { scoreInput: "match-result" } });
    // 3&2 over eighteen, by hand: sixteen played, the last three won. The mark beside it says nobody tapped them.
    const THREE_AND_TWO = "HHHHHHHHHHHHHAAA";
    const mark32 = async () => {
      const m = await prisma.match.findUniqueOrThrow({ where: { id: a.matchId }, select: { holes: true, resultOnly: true } });
      const card = m.resultOnly ? (JSON.parse(m.resultOnly) as { card: unknown }).card : null;
      return card !== null && JSON.stringify(card) === JSON.stringify(JSON.parse(m.holes)) ? "a result" : "a card of holes";
    };
    await signIn(context, baseURL!, club, a.id);
    await page.goto("/entry");
    const apply = page.getByRole("button", { name: /Apply result/ });
    await expect(apply, "Score entry does not draw the result form").toBeVisible({ timeout: 30_000 });
    await live(apply, "the result form");
    await pressRadio(page.getByRole("radio", { name: ANN, exact: true }));
    await page.getByPlaceholder("3&2").fill("3&2");
    const failed = await nextSaves(page, "lost");
    await apply.click();
    await expect(saveThem(page), "a result whose answer was lost is not said to be waiting").toBeVisible({ timeout: CONTROL_MS });
    expect(failed, "CONTROL: no answer was lost").toEqual(["lost"]);
    await expect(page.getByText("(the final result)").locator("visible=true").first(), "what is waiting is not said to be a result").toBeVisible();
    await keeps(a.matchId, THREE_AND_TWO, "CONTROL: the result did not reach the club, so no answer was lost");
    expect(await mark32(), "CONTROL: it was not stored as a result the first time").toBe("a result");

    await saveThem(page).click();
    await expect(savedLine(page).first(), "sent again, it is not said to be saved").toBeVisible({ timeout: CONTROL_MS });
    await expect(saveThem(page)).toHaveCount(0);
    expect(await storedHoles(a.matchId)).toBe(THREE_AND_TWO);
    expect(await mark32(), "sent again, the result became holes nobody played").toBe("a result");
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await dropClub(mark);
  }
});

test("a player's own match: doing what the refusal says puts the refused hole in, and it is not switched off", async ({ browser, baseURL }, info) => {
  const mark = markOf(info.project.name, 6);
  const errors: string[] = [];
  let phone: BrowserContext | null = null;
  try {
    const club = await makeClub(mark);
    const byPlayers = { scoreEntryBy: "players", scoreEntryWindow: "during" };
    const a = await liveMatch(club, "Autumn Singles", byPlayers);
    const b = await liveMatch(club, "Winter Singles", byPlayers);
    const me = await prisma.player.findFirstOrThrow({ where: { eventId: a.id, name: ANN }, select: { email: true } });
    const { session } = await memberSession(a.id, me.email!, ANN);
    await prisma.account.create({ data: { eventId: b.id, name: ANN, email: me.email!, role: "player" } });

    phone = await browser.newContext({ ...info.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    await signInWith(phone, baseURL!, session, a.id);
    const page = await phone.newPage();
    watchPageErrors(page, errors, "the player");
    await page.goto("/me/match");
    const strip = (hole: number) => page.getByRole("button", { name: new RegExp(`^Hole ${hole}, `) });
    await expect(toAnn(page, 1), "the player's match is not drawn").toBeVisible({ timeout: 30_000 });
    await live(toAnn(page, 1), "the match's first hole");
    await toAnn(page, 1).click();
    await keeps(a.matchId, "A", "the control: a tap with its own tournament open is not stored");
    await expect(strip(1)).toHaveAttribute("data-sync", "sent", { timeout: CONTROL_MS });

    // The other tournament opened in another tab of the same browser: one cookie for both.
    await signInWith(phone, baseURL!, session, b.id);
    await toAnn(page, 2).click();
    await namesTheButton(page, "Try saving again");
    expect(await storedHoles(a.matchId), "CONTROL: the hole was refused").toBe("A");

    // This one opened again, back here, the button.
    await signInWith(phone, baseURL!, session, a.id);
    await page.getByRole("button", { name: "Try saving again", exact: true }).click();
    await keeps(a.matchId, "AA", "the player did what the screen said and the hole is not in the record");
    await expect(strip(2), "the hole is not shown as with the club").toHaveAttribute("data-sync", "sent", { timeout: CONTROL_MS });
    await expect(strip(2), "the hole was switched off").toHaveAccessibleName(new RegExp(ANN));
    expect(await storedHoles(b.matchId), "the other tournament's match was written to").toBe("");
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await phone?.close().catch(() => {});
    await dropClub(mark);
  }
});

test("the same match open in two staff tabs: the tab that read it first does not write over the other's hole", async ({ page, context, baseURL }, info) => {
  const mark = markOf(info.project.name, 3);
  const errors: string[] = [];
  watchPageErrors(page, errors, "tab 1");
  try {
    const club = await makeClub(mark);
    const a = await liveMatch(club, "Autumn Singles");
    await signIn(context, baseURL!, club, a.id);
    await openEntry(page);
    const tab = await context.newPage();
    watchPageErrors(tab, errors, "tab 2");
    await openEntry(tab); // read while the card was blank

    await page.bringToFront();
    await toAnn(page, 1).click();
    await keeps(a.matchId, "A", "the first tab's hole was not stored");

    await tab.bringToFront();
    await expect(toAnn(tab, 1), "tab 2 is meant to hold the card as it was before tab 1's tap").toHaveAttribute("aria-pressed", "false");
    await halved(tab, 2).click();
    await expect(said(tab).filter({ hasText: MATCH_CHANGED_ELSEWHERE }).first(), "the older card is not refused in words").toBeVisible({ timeout: CONTROL_MS });
    expect(await storedHoles(a.matchId), "a card read before the first tab saved was written over it").toBe("A");

    // What it says to do, done: reload, and the first tab's hole is there; the second hole is tapped again and both stand.
    await tab.reload();
    await expect(toAnn(tab, 1), "after the reload the other tab's hole is not shown").toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
    await expect(halved(tab, 2), "a hole the club does not hold is shown as if it did").toHaveAttribute("aria-pressed", "false");
    await live(halved(tab, 2));
    await halved(tab, 2).click();
    await keeps(a.matchId, "AH", "the hole tapped again after the reload was not stored beside the first tab's");
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await dropClub(mark);
  }
});

// ── a player's own card ──────────────────────────────────────────────────────

const chip = (page: Page, hole: number) => page.getByRole("button", { name: new RegExp(`^Hole ${hole},`) });
const pad = (page: Page, hole: number) => page.getByRole("group", { name: `Score for hole ${hole}`, exact: true });
const key = (page: Page, hole: number, strokes: number) => pad(page, hole).getByRole("button", { name: new RegExp(`^${strokes}(\\D|$)`) });
/** Which tournament the player's screen says it is showing: the strip under the header. */
const strip = (page: Page): Locator => page.locator("nav[aria-label=Tournament] summary");

async function openCard(page: Page) {
  await page.goto("/me/card");
  await expect(chip(page, 1), "the card does not draw its holes").toBeVisible({ timeout: 30_000 });
  await live(chip(page, 1), "the card's first hole");
}

async function score(page: Page, hole: number, strokes: number) {
  await chip(page, hole).click();
  await expect(pad(page, hole), `no pad for hole ${hole}`).toBeVisible({ timeout: CONTROL_MS });
  await key(page, hole, strokes).click();
}

/** A player's stored strokes, hole by hole; a card nobody has started is eighteen blanks. */
const strokesOf = async (stageId: string, playerId: string) => {
  const card = await prisma.scorecard.findFirst({ where: { stageId, playerId }, select: { strokes: true } });
  const held = card ? (JSON.parse(card.strokes) as (number | null)[]) : [];
  return Array.from({ length: 18 }, (_, i) => held[i] ?? null);
};
const cardOf = (...first: (number | null)[]) => Array.from({ length: 18 }, (_, i) => first[i] ?? null);

test("a player's holes tapped while another tournament is open: each stored card holds only its own screen's strokes", async ({ browser, baseURL }, info) => {
  const mark = markOf(info.project.name, 4);
  const errors: string[] = [];
  let phone: BrowserContext | null = null;
  try {
    const club = await makeClub(mark);
    const medal = { status: "live", stages: [{ scoringBasis: "gross", playedOn: dayIn(ZONE) }], event: { launchedAt: new Date(), scoreEntryBy: "players", scoreEntryWindow: "during" } };
    const a = await makeEvent(club, "Autumn Medal", { ...medal, players: 3 });
    const b = await makeEvent(club, "Winter Cup", { ...medal, players: 0 });
    const me = a.players[0];
    const meInB = await prisma.player.create({ data: { eventId: b.event.id, name: ANN, email: me.email, handicap: 6, seed: 1, status: "confirmed" } });
    const { session } = await memberSession(a.event.id, me.email!, ANN);
    await prisma.account.create({ data: { eventId: b.event.id, name: ANN, email: me.email!, role: "player" } });
    const inA = () => strokesOf(a.stages[0].id, me.id);
    const inB = () => strokesOf(b.stages[0].id, meInB.id);

    phone = await browser.newContext({ ...info.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    await signInWith(phone, baseURL!, session, a.event.id);
    const page = await phone.newPage();
    watchPageErrors(page, errors, "tab 1");
    await openCard(page);
    await score(page, 1, 5);
    await expect.poll(inA, { timeout: 25_000, message: "the control: a stroke typed with its own tournament open is not stored" }).toEqual(cardOf(5));

    // The other tournament's card, opened in a second tab of the same browser.
    await signInWith(phone, baseURL!, session, b.event.id);
    const tab = await phone.newPage();
    watchPageErrors(tab, errors, "tab 2");
    await openCard(tab);
    await expect(strip(tab)).toContainText(b.event.name);
    await page.bringToFront();

    // Hole 2, on the card tab 1 was showing: it is that card's stroke and nobody else's.
    await score(page, 2, 6);
    await expect.poll(inA, { timeout: 25_000, message: "hole 2 is not on the card it was typed on" }).toEqual(cardOf(5, 6));
    expect(await inB(), "hole 2 is on the other tournament's card").toEqual(cardOf());

    /**
     * HOLE 3, ONCE TAB 1 HAS SETTLED. After a save the app may redraw tab 1 as the tournament opened since (the hunt saw it; whether it
     * should is a decision of its own and is not judged here). Either way the rule is one: the stroke belongs to the tournament the
     * screen NAMES when the hole is tapped, and to no other.
     */
    const named = async () => ((await strip(page).innerText()).includes(b.event.name) ? "other" : "own");
    let last = "";
    let same = 0;
    await expect
      .poll(async () => {
        const now = await named();
        // Its own card still, and hole 2 not yet answered: not settled.
        if (now === "own" && (await chip(page, 2).getAttribute("data-sync")) !== "sent") return (same = 0);
        same = now === last ? same + 1 : 1;
        last = now;
        return same;
      }, { timeout: 25_000, intervals: [700], message: "tab 1 never settled on one tournament" })
      .toBeGreaterThanOrEqual(5);
    const showing = await named();
    await score(page, 3, 4);
    const wantA = showing === "own" ? cardOf(5, 6, 4) : cardOf(5, 6);
    const wantB = showing === "own" ? cardOf() : cardOf(null, null, 4);
    const which = `tab 1 named the ${showing === "own" ? "first" : "other"} tournament when hole 3 was tapped`;
    await expect.poll(async () => ({ a: await inA(), b: await inB() }), { timeout: 25_000, message: `the stored cards are not the ones typed (${which})` }).toEqual({ a: wantA, b: wantB });
    expect(await named(), `the screen changed tournament under the tap (${which})`).toBe(showing);
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await phone?.close().catch(() => {});
    await dropClub(mark);
  }
});
