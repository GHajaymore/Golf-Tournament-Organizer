import { randomBytes } from "node:crypto";
import { test, expect, type Browser, type BrowserContext, type Locator, type Page, type TestInfo } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, memberSession, signInWith, dayIn, CARD_PARS, NAMES, type Club } from "./rounds-fixture";
import { groupWith, keepCardOf, openFullList } from "./keep-on-play";
import { live } from "./live";
import { watchPageErrors } from "./page-errors";

/**
 * BREAKING THE SCORING ON THE DAY (the Negative Tester, 18 Dec 2026): a golfer with a phone, on the course, getting it wrong. Two phones
 * on one card, Back in the middle of a hole, Certify pressed twice or with no signal, a score changed after signing, the wrong card
 * opened, the committee doing something at the desk meanwhile. Each title says what SHOULD happen; a red one is a fault in the app and is
 * left red.
 *
 * Not here because another spec has it: no signal kept, sent and asked about (offline, honest-card), a closed round refused at the hole
 * (honest-card), certify in the same breath as the last hole (slow-signal-scoring), the phone locked during a save
 * (the-phone-keeps-each-round-and-match), a reload during a save (own-card-reload-keeps-the-hole), one phone keeping the group
 * (scoring-by-group-phones), the approved card by round code (round-code-certify-and-result).
 *
 * Every test makes its own club `zz-breakscore-*`, invented names, `@example.invalid`, dropped in a `finally`. `saw` prints what the
 * screen said, so a run is read as well as counted. The phones run with no service worker: opening the app itself with no signal is
 * offline.spec's.
 */

const MARK = "zz-breakscore";
const ME = NAMES[0];
/** Words no golfer should ever be shown: the framework's and the browser's own. */
const MACHINE_WORDS = /Server Components render|omitted in production|digest|Failed to fetch|Load failed|NetworkError|undefined|\[object|Prisma|Unexpected/i;

type Phone = { ctx: BrowserContext; page: Page };
type World = {
  club: Club;
  baseURL: string;
  info: TestInfo;
  eventId: string;
  stageId: string;
  /** The golfer whose phone it is: the first of the field, signed in as a member. */
  me: string;
  others: string[];
  session: string;
  /** One more phone (or browser) of the same golfer. */
  phone: (who?: string) => Promise<Phone>;
  /** A phone with nobody signed in. */
  stranger: (who?: string) => Promise<Phone>;
  saw: (what: string) => void;
  shot: (page: Page, name: string) => Promise<void>;
};

const aPhone = (browser: Browser, baseURL: string) =>
  browser.newContext({ baseURL, viewport: { width: 393, height: 852 }, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });

function attempt(n: number, title: string, body: (w: World) => Promise<void>) {
  test(`${n}. ${title}`, async ({ browser, baseURL }, info) => {
    test.skip(info.project.name === "small-phone", "phone and desktop; the small screen case sets its own size");
    test.setTimeout(120_000);
    const mark = `${MARK}-${info.project.name}-${n}x`;
    const errors: string[] = [];
    const open: BrowserContext[] = [];
    const saw = (what: string) => console.log(`SAW ${n} [${info.project.name}] ${what}`);
    try {
      const club = await makeClub(mark, { timeZone: "UTC" });
      const { event, stages, players } = await makeEvent(club, "Autumn Medal", {
        status: "live",
        stages: [{ scoringBasis: "gross", playedOn: dayIn("UTC") }],
        players: 3,
        event: { launchedAt: new Date(), scoreEntryBy: "players", scoreEntryWindow: "during" },
      });
      const { session } = await memberSession(event.id, `${mark}-p0@example.invalid`, ME);
      const phone = async (signedIn: boolean, who: string): Promise<Phone> => {
        const ctx = await aPhone(browser, baseURL!);
        open.push(ctx);
        if (signedIn) await signInWith(ctx, baseURL!, session, event.id);
        const page = await ctx.newPage();
        watchPageErrors(page, errors, who);
        return { ctx, page };
      };
      await body({
        club, baseURL: baseURL!, info, session, saw,
        eventId: event.id, stageId: stages[0].id, me: players[0].id, others: players.slice(1).map((p) => p.id),
        phone: (who = "phone") => phone(true, who),
        stranger: (who = "stranger") => phone(false, who),
        shot: async (p, name) => {
          await p.screenshot({ path: info.outputPath(`${String(n).padStart(2, "0")}-${name}.png`), animations: "disabled" }).catch(() => undefined);
        },
      });
      expect(errors, "a page threw").toEqual([]);
    } finally {
      if (errors.length) saw(`page errors: ${errors.join(" | ").slice(0, 600)}`);
      for (const ctx of open) await ctx.close().catch(() => undefined);
      await dropClub(mark);
    }
  });
}

/* ------------------------------------------------------------ the card */

const chip = (page: Page, hole: number) => page.getByRole("button", { name: new RegExp(`^Hole ${hole},`) });
const pad = (page: Page, hole: number) => page.getByRole("group", { name: `Score for hole ${hole}`, exact: true });
const key = (page: Page, hole: number, strokes: number) => pad(page, hole).getByRole("button", { name: new RegExp(`^${strokes}(\\D|$)`) });
const typed = (page: Page, hole: number) => pad(page, hole).getByRole("textbox", { name: `Strokes on hole ${hole}`, exact: true });
const certify = (page: Page) => page.getByRole("button", { name: "Certify my card", exact: true });
const certified = (page: Page) => page.getByRole("button", { name: "Certified", exact: true });
const chooser = (page: Page) => page.getByRole("alertdialog");

async function openCard(page: Page) {
  await page.goto("/me/card");
  await live(chip(page, 1), "the card's first hole");
}
async function onHole(page: Page, hole: number) {
  await chip(page, hole).click();
  await expect(pad(page, hole), `hole ${hole} was pressed and its pad did not come`).toBeVisible();
}
/** The hole, then the score, as a golfer presses them. */
async function score(page: Page, hole: number, strokes: number) {
  await onHole(page, hole);
  await key(page, hole, strokes).click();
}
/** The score taken off again: the box tapped, and Backspace. */
async function takeOff(page: Page, hole: number) {
  await onHole(page, hole);
  await typed(page, hole).click();
  await page.keyboard.press("Backspace");
}
/** The figure the card shows on a hole, read off the pad. */
async function shows(page: Page, hole: number): Promise<string> {
  await onHole(page, hole);
  return typed(page, hole).inputValue();
}
const sync = (page: Page, hole: number) => chip(page, hole).getAttribute("data-sync");
/** What the phone says became of a hole, once it says: "sent" or "refused". */
async function becameOf(page: Page, hole: number): Promise<string> {
  await expect.poll(() => sync(page, hole), { message: `hole ${hole} never said what became of it`, timeout: 25_000 }).toMatch(/^(refused|sent)$/);
  return (await sync(page, hole)) ?? "";
}

const rowOf = (stageId: string, playerId: string) =>
  prisma.scorecard.findFirst({ where: { stageId, playerId }, select: { strokes: true, status: true, certifiedBy: true } });
async function holes(stageId: string, playerId: string): Promise<(number | null)[]> {
  const row = await rowOf(stageId, playerId);
  const kept = row ? (JSON.parse(row.strokes) as (number | null)[]) : [];
  return Array.from({ length: 18 }, (_, i) => kept[i] ?? null);
}
const NOTHING = new Array<number | null>(18).fill(null);
async function reaches(w: World, hole: number, strokes: number | null, why: string, playerId = w.me) {
  await expect.poll(async () => (await holes(w.stageId, playerId))[hole - 1], { message: why, timeout: 25_000 }).toBe(strokes);
}
const cardStatus = async (w: World) => (await rowOf(w.stageId, w.me))?.status;
/** A card already in, every hole a par: the moment before it is signed. */
async function fullCard(w: World, missing?: number) {
  const strokes: (number | null)[] = [...CARD_PARS];
  if (missing) strokes[missing - 1] = null;
  await prisma.scorecard.create({ data: { eventId: w.eventId, stageId: w.stageId, playerId: w.me, strokes: JSON.stringify(strokes), status: "entered" } });
}
/** What a golfer reads on the screen, short. */
async function reads(page: Page): Promise<string> {
  const text = await page.locator("body").innerText();
  return `${new URL(page.url()).pathname} | ${text.replace(/\s+/g, " ")}`;
}
async function noMachineWords(page: Page, what: string) {
  expect(await page.locator("body").innerText(), `${what}: the machine's own words are on the golfer's screen`).not.toMatch(MACHINE_WORDS);
}
/** A press was refused: the screen says why in a golfer's words, and does not say Certified. */
async function refusedInWords(w: World, page: Page, why: RegExp) {
  const said: Locator = page.getByText(why).first();
  try {
    await expect(said, "the press was refused and the screen does not say why in a golfer's words").toBeVisible({ timeout: 15_000 });
  } finally {
    w.saw(`refused, and the screen ends: ${(await reads(page)).slice(-700)}`);
    await w.shot(page, "refused");
  }
  await noMachineWords(page, "after the press");
  await expect(certified(page), "the screen says Certified and nothing was signed").toHaveCount(0);
}

test.afterAll(async () => {
  await prisma.$disconnect();
});

/* ---------------------------------------------------- two phones, one card */

attempt(1, "the same card open on two phones, a different hole on each: both scores are kept and neither phone wipes the other's", async (w) => {
  const a = await w.phone("phone A");
  const b = await w.phone("phone B");
  await openCard(a.page);
  await openCard(b.page);
  await score(a.page, 1, 5);
  await reaches(w, 1, 5, "phone A's 1st never reached the club");
  await score(b.page, 2, 6);
  await reaches(w, 2, 6, "phone B's 2nd never reached the club");
  // Phone A, which has heard nothing of the 2nd, goes on to the 3rd.
  await score(a.page, 3, 4);
  await reaches(w, 3, 4, "phone A's 3rd never reached the club");
  expect((await holes(w.stageId, w.me)).slice(0, 3), "a hole from one phone was wiped by the other").toEqual([5, 6, 4]);
  w.saw(`phone B shows hole 1 as "${await shows(b.page, 1)}"; phone A shows hole 2 as "${await shows(a.page, 2)}"`);
});

attempt(2, "two phones give the same hole different scores: the second is asked, and nothing is changed behind anybody's back", async (w) => {
  const a = await w.phone("phone A");
  const b = await w.phone("phone B");
  await openCard(a.page);
  await openCard(b.page);
  await score(a.page, 1, 4);
  await reaches(w, 1, 4, "phone A's 1st never reached the club");
  await score(b.page, 1, 6);
  await expect(chooser(b.page), "the second phone changed a score another phone had sent and was not asked").toBeVisible({ timeout: 25_000 });
  await expect(chooser(b.page), "the question is off the screen").toBeInViewport();
  expect((await holes(w.stageId, w.me))[0], "the score changed before anybody chose").toBe(4);
  w.saw((await chooser(b.page).innerText()).replace(/\s+/g, " "));
  await w.shot(b.page, "asked");
  await chooser(b.page).getByRole("button", { name: /Keep mine/ }).click();
  await reaches(w, 1, 6, "Keep mine was pressed and the club still holds the other score");
});

attempt(3, "signed on one phone, then a score changed on another left open: no signature is left on scores that were not signed", async (w) => {
  await fullCard(w);
  const a = await w.phone("phone A");
  const b = await w.phone("phone B");
  await openCard(a.page);
  await openCard(b.page);
  await certify(a.page).click();
  await expect(certified(a.page)).toBeVisible({ timeout: 20_000 });
  expect(await cardStatus(w)).toBe("certified");
  await score(b.page, 3, 6);
  const at = await becameOf(b.page, 3);
  const row = await rowOf(w.stageId, w.me);
  const now = (await holes(w.stageId, w.me))[2];
  w.saw(`hole 3 is "${at}", stored as ${now}, card ${row?.status}, signed by "${row?.certifiedBy}"; the second phone ends: ${(await reads(b.page)).slice(-500)}`);
  await w.shot(b.page, "second-phone");
  if (now !== CARD_PARS[2]) expect(row?.status, "the score changed and the old signature still stands on it").not.toBe("certified");
  else await expect(b.page.getByText(/signed|certified/i).first(), "the score was not taken and the second phone does not say the card is signed").toBeVisible();
});

attempt(4, "a hole taken off on the other phone while this one shows a full card: Certify does not sign a card with a hole missing", async (w) => {
  await fullCard(w);
  const a = await w.phone("phone A");
  const b = await w.phone("phone B");
  await openCard(a.page);
  await expect(certify(a.page)).toBeVisible();
  await openCard(b.page);
  await takeOff(b.page, 5);
  await reaches(w, 5, null, "the hole was never taken off, so nothing was tried");
  const answered = a.page.waitForResponse((r) => r.request().method() === "POST", { timeout: 25_000 });
  await certify(a.page).click();
  await answered;
  // The press is a save and then a signature: give the second its time before reading that it was not made.
  await a.page.waitForTimeout(4_000);
  const status = await cardStatus(w);
  const fifth = (await holes(w.stageId, w.me))[4];
  w.saw(`card ${status}, hole 5 ${fifth}; phone A ends: ${(await reads(a.page)).slice(-600)}`);
  await w.shot(a.page, "after-certify");
  await noMachineWords(a.page, "after Certify");
  if (fifth === null) {
    expect(status, "a card with a hole missing was signed").not.toBe("certified");
    await expect(certified(a.page), "the screen says Certified over a missing hole").toHaveCount(0);
  }
});

/* -------------------------------------------------- Back, and pressed twice */

attempt(5, "Back straight after a tap, then Forward: the hole is kept, and the next score lands on the hole it was given for", async (w) => {
  const { page } = await w.phone();
  await page.goto("/me");
  await expect(page.locator("h1").first()).toBeVisible();
  await openCard(page);
  await score(page, 1, 5);
  await page.goBack();
  await expect(page).toHaveURL(/\/me$/);
  await reaches(w, 1, 5, "the tap made just before Back was lost");
  await page.goForward();
  await live(chip(page, 1));
  expect(await shows(page, 1), "Forward to the card, and the hole just scored is not on it").toBe("5");
  await score(page, 2, 6);
  await reaches(w, 2, 6, "the 2nd, scored after Back and Forward, never reached the club");
  expect((await holes(w.stageId, w.me)).slice(0, 3)).toEqual([5, 6, null]);
});

attempt(6, "Certify pressed twice, then Back and Forward: one signature, no error, and the card still says it is signed", async (w) => {
  await fullCard(w);
  const { page } = await w.phone();
  await page.goto("/me");
  await expect(page.locator("h1").first()).toBeVisible();
  await openCard(page);
  await certify(page).dblclick();
  await expect(certified(page)).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => cardStatus(w)).toBe("certified");
  w.saw(`signed, and the screen ends: ${(await reads(page)).slice(-500)}`);
  await noMachineWords(page, "after two presses on Certify");
  await page.goBack();
  await expect(page).toHaveURL(/\/me$/);
  await page.goForward();
  await live(chip(page, 1));
  await expect(certified(page), "back on a signed card, and it asks to be signed again").toBeVisible();
});

/* ------------------------------------------------------------- the signature */

attempt(7, "a score changed after signing on the same phone: the card says it needs signing again, and can be", async (w) => {
  await fullCard(w);
  const { page } = await w.phone();
  await openCard(page);
  await certify(page).click();
  await expect(certified(page)).toBeVisible({ timeout: 20_000 });
  await score(page, 3, 6);
  const at = await becameOf(page, 3);
  const status = await cardStatus(w);
  const now = (await holes(w.stageId, w.me))[2];
  w.saw(`hole 3 is "${at}", stored as ${now}, card ${status}; the screen ends: ${(await reads(page)).slice(-600)}`);
  await w.shot(page, "changed-after-signing");
  if (status === "certified") {
    expect(now, "the score changed and the old signature still stands on it").toBe(CARD_PARS[2]);
    return;
  }
  await expect(certified(page), "the club no longer holds a signature and the screen still says Certified").toHaveCount(0, { timeout: 15_000 });
  await certify(page).click();
  await expect.poll(() => cardStatus(w), { message: "the corrected card cannot be signed again", timeout: 20_000 }).toBe("certified");
});

attempt(8, "one hole missing at the end: no signature is offered, the screen says a hole is missing, and filling it brings Certify", async (w) => {
  await fullCard(w, 7);
  const { page } = await w.phone();
  await openCard(page);
  await expect(page.getByText(/17 of 18 holes in/).first(), "nothing on the screen says the card is a hole short").toBeVisible();
  await expect(certify(page)).toHaveCount(0);
  await expect(chip(page, 7), "the missing hole cannot be told from the others").toHaveAccessibleName(/not scored/);
  w.saw(`a hole short: ${(await reads(page)).slice(0, 700)}`);
  await w.shot(page, "a-hole-short");
  await score(page, 7, 4);
  await reaches(w, 7, 4, "the missing hole never reached the club");
  await certify(page).click();
  await expect(certified(page)).toBeVisible({ timeout: 20_000 });
});

attempt(9, "Certify with no signal: said in plain words, the scores kept, and the same press works when the signal is back", async (w) => {
  await fullCard(w);
  const { ctx, page } = await w.phone();
  await openCard(page);
  await ctx.setOffline(true);
  await score(page, 18, 6);
  await certify(page).click();
  await refusedInWords(w, page, /Not certified, because there is no signal/);
  expect(await cardStatus(w)).toBe("entered");
  await ctx.setOffline(false);
  await certify(page).click();
  await expect(certified(page), "the signal is back and the card cannot be signed").toBeVisible({ timeout: 30_000 });
  expect((await holes(w.stageId, w.me))[17], "the card was signed without the last hole's score").toBe(6);
});

/* ------------------------------------------- the desk, while somebody scores */

attempt(10, "the committee finishes the tournament, then the player presses Certify: refused, saying the tournament is finished", async (w) => {
  await fullCard(w);
  const { page } = await w.phone();
  await openCard(page);
  await prisma.event.update({ where: { id: w.eventId }, data: { status: "completed" } });
  await certify(page).click();
  await refusedInWords(w, page, /\b(finished|complete|completed|final|closed|over)\b/i);
  expect(await cardStatus(w)).toBe("entered");
});

attempt(11, "the committee accepts the card, then the player presses Certify: told it is already accepted, in plain words", async (w) => {
  await fullCard(w);
  const { page } = await w.phone();
  await openCard(page);
  await prisma.scorecard.updateMany({ where: { stageId: w.stageId, playerId: w.me }, data: { status: "approved", approvedAt: new Date() } });
  await certify(page).click();
  await refusedInWords(w, page, /\b(approved|accepted)\b/i);
  expect(await cardStatus(w)).toBe("approved");
});

attempt(12, "the committee accepts the card, then the player says a score is wrong: told it is already accepted, in plain words", async (w) => {
  await fullCard(w);
  const { page } = await w.phone();
  await openCard(page);
  await prisma.scorecard.updateMany({ where: { stageId: w.stageId, playerId: w.me }, data: { status: "approved", approvedAt: new Date() } });
  await page.getByRole("button", { name: "Something on this card is wrong" }).click();
  await page.getByRole("button", { name: "Flag it" }).click();
  await refusedInWords(w, page, /\b(approved|already accepted)\b/i);
  expect(await cardStatus(w)).toBe("approved");
  await expect(page.getByText(/Flagged as wrong/), "the screen says it was flagged and it was not").toHaveCount(0);
});

attempt(13, "the player is withdrawn at the desk while scoring: the next hole says it was not taken, and why", async (w) => {
  const { page } = await w.phone();
  await openCard(page);
  await score(page, 1, 5);
  await reaches(w, 1, 5, "the 1st never reached the club");
  await prisma.player.update({ where: { id: w.me }, data: { status: "withdrawn" } });
  await score(page, 2, 6);
  const at = await becameOf(page, 2);
  await onHole(page, 2);
  w.saw(`hole 2 is "${at}" on the phone and ${(await holes(w.stageId, w.me))[1]} at the club; ${(await reads(page)).slice(0, 900)}`);
  await w.shot(page, "withdrawn");
  expect(at, "a withdrawn player's score was taken without a word").toBe("refused");
  await expect(page.getByText(/withdr/i).first(), "the score was not taken and nothing says it is because they were withdrawn").toBeVisible();
});

attempt(14, "the tournament is deleted while somebody scores: the phone says so in words, and opening it again is not a broken screen", async (w) => {
  const { page } = await w.phone();
  await openCard(page);
  await score(page, 1, 5);
  await reaches(w, 1, 5, "the 1st never reached the club");
  await prisma.event.delete({ where: { id: w.eventId } });
  await score(page, 2, 6);
  // Whatever the phone does with it, it has done by now: read the screen then, whichever screen it is.
  await page.waitForTimeout(6_000);
  w.saw(`after the tap: ${(await reads(page)).slice(0, 900)}`);
  await w.shot(page, "after-the-tap");
  await noMachineWords(page, "after the tap");
  if ((await chip(page, 2).count()) > 0) expect(await sync(page, 2), "the phone says the score is at the club, and there is no tournament").not.toBe("sent");
  const res = await page.goto("/me/card");
  await expect(page.locator("h1").first(), "opened again, and there is no heading on the screen").toHaveText(/\S/);
  w.saw(`opened again (${res?.status()}): ${(await reads(page)).slice(0, 900)}`);
  await w.shot(page, "opened-again");
  expect(res?.status(), "the card's page failed").toBeLessThan(500);
  await expect(page.getByRole("heading", { name: /didn.t load|went wrong/i })).toHaveCount(0);
  await expect(page.locator("a[href], button").locator("visible=true").first(), "a dead end: nothing to press").toBeVisible();
});

/* --------------------------------------------------- whose card, whose phone */

attempt(15, "signed out in another tab while scoring: the phone says so, does not say Sent, and sends the hole after signing in", async (w) => {
  const { ctx, page } = await w.phone();
  await openCard(page);
  await score(page, 1, 5);
  await reaches(w, 1, 5, "the 1st never reached the club");
  await ctx.clearCookies({ name: "ng_session" });
  await score(page, 2, 6);
  // Whatever the phone does with it, it has done by now: read the screen then, whichever screen it is.
  await page.waitForTimeout(6_000);
  w.saw(`after the tap: ${(await reads(page)).slice(0, 900)}`);
  await w.shot(page, "signed-out");
  expect((await holes(w.stageId, w.me))[1], "a signed-out phone wrote a score").toBeNull();
  if ((await chip(page, 2).count()) > 0) {
    expect(await sync(page, 2), "the phone says the score is at the club").not.toBe("sent");
    await onHole(page, 2);
  }
  // Said softly: what the phone says is one fault, the hole lost would be another, and one run should tell both.
  await expect.soft(page.getByText(/sign(ed)? (in|out)|log(ged)? (in|out)/i).first(), "nothing says the phone is signed out").toBeVisible();
  await noMachineWords(page, "signed out");
  await signInWith(ctx, w.baseURL, w.session, w.eventId);
  await openCard(page);
  await reaches(w, 2, 6, "signed in again, and the hole scored meanwhile was lost");
});

attempt(16, "another tournament opened in a second tab: the next hole goes to the card on the screen or is refused in words, never to the other", async (w) => {
  const other = await makeEvent(w.club, "Winter Cup", {
    status: "live",
    stages: [{ scoringBasis: "gross", playedOn: dayIn("UTC") }],
    players: 0,
    event: { launchedAt: new Date(), scoreEntryBy: "players", scoreEntryWindow: "during" },
  });
  const email = `${w.club.mark}-p0@example.invalid`;
  const them = await prisma.player.create({ data: { eventId: other.event.id, name: ME, email, handicap: 6, seed: 1, status: "confirmed" } });
  await prisma.account.create({ data: { eventId: other.event.id, name: ME, email, role: "player" } });
  const { ctx, page } = await w.phone();
  await openCard(page);
  await score(page, 1, 5);
  await reaches(w, 1, 5, "the 1st never reached the club");
  // The second tab: the other tournament is the one open in this browser now.
  await signInWith(ctx, w.baseURL, w.session, other.event.id);
  const tab = await ctx.newPage();
  await openCard(tab);
  await score(page, 2, 6);
  const at = await becameOf(page, 2);
  await onHole(page, 2);
  w.saw(`hole 2 is "${at}" on the phone, ${(await holes(w.stageId, w.me))[1]} in its own tournament; ${(await reads(page)).slice(0, 900)}`);
  await w.shot(page, "other-open");
  expect(await holes(other.stages[0].id, them.id), "the score went into the other tournament").toEqual(NOTHING);
  if (at === "sent") expect((await holes(w.stageId, w.me))[1]).toBe(6);
  else await expect(page.getByText(/another event is open/i).first(), "the score was not taken and nothing says why").toBeVisible();
});

/* --------------------------------------------------------- by the round code */

const ALPHABET = "ABCDEFGHJKMNPQRTWXYZ2346789";
const roundCode = () => "ZZ" + Array.from(randomBytes(6), (b) => ALPHABET[b % ALPHABET.length]).join("");

/** The round scored by its code, two groups on a published sheet, each player on their own card. */
async function byCode(w: World) {
  const code = roundCode();
  const [x, y] = w.others;
  await prisma.event.update({ where: { id: w.eventId }, data: { playerAccess: "code" } });
  await prisma.stage.update({
    where: { id: w.stageId },
    data: {
      accessCode: code,
      scoreKeeping: "each",
      teeSheetPublished: true,
      teeSheet: JSON.stringify({
        savedAt: new Date().toISOString(),
        startType: "tee",
        groups: [
          { name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: [w.me, x] },
          { name: "Group 2", startHole: 1, time: "8:10 AM", playerIds: [y] },
        ],
      }),
    },
  });
  return { code, wrong: { id: w.me, name: NAMES[0] }, right: { id: y, name: NAMES[2] } };
}
async function enterCode(page: Page, code: string) {
  await page.goto("/play");
  await expect(page.getByLabel("Your code")).toBeVisible();
  await page.getByLabel("Your code").fill(code);
  await page.getByRole("button", { name: "Continue" }).click();
}

attempt(17, "the wrong group's card opened and a hole scored on it: the way to the right card is on the screen, and the wrong score comes off", async (w) => {
  const { code, wrong, right } = await byCode(w);
  const { page } = await w.stranger();
  await enterCode(page, code);
  await keepCardOf(page, wrong.name);
  await live(chip(page, 1));
  await expect(page.locator("h1").first(), "the card does not say whose it is").toContainText(wrong.name);
  await score(page, 1, 7);
  await reaches(w, 1, 7, "the score never reached the club", wrong.id);
  const all = await reads(page);
  w.saw(`on the wrong card: ${all.slice(0, 600)} ... ${all.slice(-250)}`);
  await w.shot(page, "wrong-card");
  // Noticed. Taken off, then out to the right one.
  await takeOff(page, 1);
  await reaches(w, 1, null, "the wrong score cannot be taken off again", wrong.id);
  const out = page
    .locator("a, button")
    .filter({ hasText: /not my (card|group)|wrong (card|group)|change (card|group)|another (card|group)|sign out/i })
    .locator("visible=true");
  await expect(out.first(), "somebody on the wrong card has no way off it").toBeVisible();
  w.saw(`the way off the wrong card is called "${(await out.first().innerText()).trim()}"`);
  await out.first().click();
  await expect(page.getByLabel("Your code"), "off the wrong card, and the code cannot be given again").toBeVisible({ timeout: 20_000 });
  await enterCode(page, code);
  await openFullList(page);
  await expect(groupWith(page, right.name).first(), "the right group is not offered after the wrong one").toBeVisible();
  await keepCardOf(page, right.name);
  await live(chip(page, 1));
  await score(page, 1, 5);
  await reaches(w, 1, 5, "the right card's score never reached the club", right.id);
  expect(await holes(w.stageId, wrong.id), "the wrong card still holds something").toEqual(NOTHING);
});

attempt(18, "the round code is changed while a phone is already scoring on the old one: the next hole is taken, or refused saying the code changed", async (w) => {
  const { code, right } = await byCode(w);
  const { page } = await w.stranger();
  await enterCode(page, code);
  await keepCardOf(page, right.name);
  await live(chip(page, 1));
  await score(page, 1, 5);
  await reaches(w, 1, 5, "the 1st never reached the club", right.id);
  await prisma.stage.update({ where: { id: w.stageId }, data: { accessCode: roundCode() } });
  await score(page, 2, 6);
  const at = await becameOf(page, 2);
  await onHole(page, 2);
  w.saw(`hole 2 is "${at}" on the phone and ${(await holes(w.stageId, right.id))[1]} at the club; ${(await reads(page)).slice(0, 900)}`);
  await w.shot(page, "code-changed");
  if (at === "sent") expect((await holes(w.stageId, right.id))[1]).toBe(6);
  else await expect(page.getByText(/code/i).first(), "the score was not taken and nothing says the code changed").toBeVisible();
  await noMachineWords(page, "after the code changed");
});

/* ------------------------------------------------ nonsense, and a small screen */

/** Typed, and the scores it may leave: the one held (4), or a part of it that is a score by itself. Never a number nobody typed. */
const NONSENSE: [string, number[]][] = [
  ["0", [4]],
  ["-1", [4, 1]],
  ["99", [4, 9]],
  ["3.5", [4, 3, 5]],
  ["4,5", [4, 5]],
  ["abc", [4]],
  ["  ", [4]],
  ["\u{1F3CC}", [4]],
];

attempt(19, "nonsense typed in the score box: no score nobody meant is stored, and a score already there is not lost", async (w) => {
  const { page } = await w.phone();
  await openCard(page);
  await score(page, 1, 4);
  await reaches(w, 1, 4, "the 1st never reached the club");
  const wrong: string[] = [];
  for (const [text, may] of NONSENSE) {
    await onHole(page, 1);
    const box = typed(page, 1);
    await box.click();
    await box.pressSequentially(text, { delay: 40 });
    const left = await box.inputValue();
    // Nothing may have been sent at all, so there is no answer to wait for: longer than the 0.6 s a tap waits to go.
    await page.waitForTimeout(1_800);
    const kept = (await holes(w.stageId, w.me))[0];
    w.saw(`typed "${text}": the box shows "${left}", the club holds ${kept}`);
    if (kept === null || !may.includes(kept)) wrong.push(`"${text}" stored as ${kept}`);
    await score(page, 1, 4);
    await reaches(w, 1, 4, `after "${text}" the hole could not be put right`);
  }
  await w.shot(page, "nonsense");
  expect(wrong, "a score nobody meant is at the club").toEqual([]);
});

attempt(20, "a small phone turned sideways mid-round: the pad can still be reached and pressed, and nothing covers the key", async (w) => {
  const { page } = await w.phone();
  await openCard(page);
  await score(page, 1, 5);
  await reaches(w, 1, 5, "the 1st never reached the club");
  await page.setViewportSize({ width: 568, height: 320 });
  await onHole(page, 2);
  const par = key(page, 2, CARD_PARS[1]);
  await par.scrollIntoViewIfNeeded();
  const over = await par.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return top && (el === top || el.contains(top)) ? "" : `${top?.tagName ?? "nothing"}.${top?.className ?? ""}`;
  });
  w.saw(`sideways, over the key: "${over}"`);
  await w.shot(page, "sideways");
  expect(over, "something lies over the key a golfer presses").toBe("");
  await par.click();
  await reaches(w, 2, CARD_PARS[1], "the score pressed sideways never reached the club");
  await page.setViewportSize({ width: 320, height: 568 });
  expect(await shows(page, 1), "turned back, and the 1st is gone").toBe("5");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), "the card scrolls sideways at 320").toBeLessThanOrEqual(0);
});
