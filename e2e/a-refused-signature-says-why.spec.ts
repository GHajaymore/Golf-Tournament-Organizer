import { test, expect, type Browser, type BrowserContext, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, memberSession, signInWith, dayIn, CARD_PARS, NAMES } from "./rounds-fixture";
import { live } from "./live";
import { watchPageErrors } from "./page-errors";

/**
 * A SCORE, OR A SIGNATURE, REFUSED WHILE THE CARD IS OPEN: the golfer reads the reason (19 Dec 2026).
 *
 * The committee does something at the desk while a player's card is open on their phone, and the next press is refused. The refusals
 * were right and their sentences were thrown, and a production build blanks a thrown sentence: the player read "Couldn't certify that
 * card", or "Not sent" with nothing beside it. CI runs the production build, which is the only place this can be seen.
 *
 *   the tournament is finished      → Certify says it is completed
 *   the card is approved            → Certify, and "Something on this card is wrong", say it has been approved, and neither is offered again
 *   the player is withdrawn         → the next hole is Not sent, and says they were withdrawn
 *   the tournament is deleted       → the next hole is Not sent and says so, and opening the card again is not a broken screen
 *   signed out in another tab       → said, never Sent, and the hole is sent after signing in
 *   two phones, two scores, a hole  → the second is asked, and the question does not blame a signal that was there all along
 *
 * Each test makes its own club, tournament and three invented players, dropped in a `finally`. No service worker: opening the app
 * itself with no signal is `offline.spec`'s.
 */

const MARK = "zz-saysrefused";
const ME = NAMES[0];
/** The framework's and the browser's own words: never a golfer's to read. */
const MACHINE_WORDS = /Server Components render|omitted in production|digest|Failed to fetch|Load failed|NetworkError|undefined|\[object|Prisma|Unexpected/i;
const ANSWERED = 25_000;

type World = { mark: string; baseURL: string; eventId: string; stageId: string; me: string; session: string; phone: (who?: string) => Promise<{ ctx: BrowserContext; page: Page }> };

const newPhone = (browser: Browser, baseURL: string) =>
  browser.newContext({ baseURL, viewport: { width: 393, height: 852 }, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });

function walk(n: number, title: string, body: (w: World) => Promise<void>) {
  test(title, async ({ browser, baseURL }, info) => {
    test.skip(info.project.name === "small-phone", "the same words on the same card: phone and desktop read them");
    test.setTimeout(120_000);
    const mark = `${MARK}-${info.project.name}-${n}x`;
    const errors: string[] = [];
    const open: BrowserContext[] = [];
    try {
      const club = await makeClub(mark, { timeZone: "UTC" });
      const { event, stages, players } = await makeEvent(club, "Autumn Medal", {
        status: "live",
        stages: [{ scoringBasis: "gross", playedOn: dayIn("UTC") }],
        players: 3,
        event: { launchedAt: new Date(), scoreEntryBy: "players", scoreEntryWindow: "during" },
      });
      const { session } = await memberSession(event.id, `${mark}-p0@example.invalid`, ME);
      await body({
        mark, baseURL: baseURL!, session, eventId: event.id, stageId: stages[0].id, me: players[0].id,
        phone: async (who = "phone") => {
          const ctx = await newPhone(browser, baseURL!);
          open.push(ctx);
          await signInWith(ctx, baseURL!, session, event.id);
          const page = await ctx.newPage();
          watchPageErrors(page, errors, who);
          return { ctx, page };
        },
      });
      expect(errors, errors.join("\n")).toEqual([]);
    } finally {
      for (const ctx of open) await ctx.close().catch(() => undefined);
      await dropClub(mark);
    }
  });
}

// ── the card ─────────────────────────────────────────────────────────────────

const chip = (page: Page, hole: number) => page.getByRole("button", { name: new RegExp(`^Hole ${hole},`) });
const pad = (page: Page, hole: number) => page.getByRole("group", { name: `Score for hole ${hole}`, exact: true });
const key = (page: Page, hole: number, strokes: number) => pad(page, hole).getByRole("button", { name: new RegExp(`^${strokes}(\\D|$)`) });
const certify = (page: Page) => page.getByRole("button", { name: "Certify my card", exact: true });
const certified = (page: Page) => page.getByRole("button", { name: "Certified", exact: true });
const isWrong = (page: Page) => page.getByRole("button", { name: "Something on this card is wrong" });
const chooser = (page: Page) => page.getByRole("alertdialog");
const reads = (page: Page, words: RegExp) => page.getByText(words).locator("visible=true").first();

async function openCard(page: Page) {
  await page.goto("/me/card");
  await live(chip(page, 1), "the card's first hole");
}

async function score(page: Page, hole: number, strokes: number) {
  await chip(page, hole).click();
  await expect(pad(page, hole), `hole ${hole} was pressed and its pad did not come`).toBeVisible();
  await key(page, hole, strokes).click();
}

/** The hole was answered, and the answer was no. */
async function notSent(page: Page, hole: number) {
  await expect(chip(page, hole), `hole ${hole} was not taken and the phone does not say so`).toHaveAttribute("data-sync", "refused", { timeout: ANSWERED });
  await chip(page, hole).click();
  await expect(pad(page, hole)).toBeVisible();
}

const cardRow = (w: World) => prisma.scorecard.findFirst({ where: { stageId: w.stageId, playerId: w.me }, select: { strokes: true, status: true } });
const statusOf = async (w: World) => (await cardRow(w))?.status;
async function stored(w: World, hole: number): Promise<number | null> {
  const row = await cardRow(w);
  return row ? ((JSON.parse(row.strokes) as (number | null)[])[hole - 1] ?? null) : null;
}
const reaches = (w: World, hole: number, strokes: number, why: string) =>
  expect.poll(() => stored(w, hole), { message: why, timeout: ANSWERED }).toBe(strokes);

/**
 * Scored, and the club's WHOLE answer is in. A save that lands also brings a fresh drawing of this page, made after the row is
 * written: a desk that acts in between sends the phone off the card, which is not what these two rows are about.
 */
async function scoreAndHear(w: World, page: Page, hole: number, strokes: number) {
  const answer = page.waitForResponse(
    (r) => r.request().method() === "POST" && "next-action" in r.request().headers() && new URL(r.url()).pathname === "/me/card",
    { timeout: ANSWERED },
  );
  await score(page, hole, strokes);
  expect(await (await answer).finished(), "the club's answer did not arrive whole").toBeNull();
  await expect(chip(page, hole), `the phone never said hole ${hole} was sent`).toHaveAttribute("data-sync", "sent", { timeout: ANSWERED });
  await reaches(w, hole, strokes, `the control: hole ${hole} never reached the club`);
}

/** Every hole a par, in, and not signed: the moment before Certify. */
const fullCard = (w: World) =>
  prisma.scorecard.create({ data: { eventId: w.eventId, stageId: w.stageId, playerId: w.me, strokes: JSON.stringify(CARD_PARS), status: "entered" } });
const approve = (w: World) =>
  prisma.scorecard.updateMany({ where: { stageId: w.stageId, playerId: w.me }, data: { status: "approved", approvedAt: new Date() } });

/** The reason is on the screen, in a golfer's words, and the screen does not say Certified. */
async function refusedSaying(page: Page, why: RegExp) {
  await expect(reads(page, why), "the press was refused and the screen does not say why").toBeVisible({ timeout: ANSWERED });
  expect(await page.locator("body").innerText(), "the machine's own words are on the golfer's screen").not.toMatch(MACHINE_WORDS);
  await expect(certified(page), "the screen says Certified and nothing was signed").toHaveCount(0);
}

test.afterAll(async () => {
  await prisma.$disconnect();
});

// ── the desk, while somebody holds the card ──────────────────────────────────

walk(1, "the tournament is finished at the desk, then the player presses Certify: not signed, and told it is completed", async (w) => {
  await fullCard(w);
  const { page } = await w.phone();
  await openCard(page);
  await prisma.event.update({ where: { id: w.eventId }, data: { status: "completed" } });
  await certify(page).click();
  await refusedSaying(page, /tournament is (completed|finished|final|over)/i);
  expect(await statusOf(w)).toBe("entered");
});

walk(2, "the committee approves the card, then the player presses Certify: told it is approved, and not asked to sign again", async (w) => {
  await fullCard(w);
  const { page } = await w.phone();
  await openCard(page);
  await approve(w);
  await certify(page).click();
  await refusedSaying(page, /card has been (approved|accepted)/i);
  await expect(certify(page), "an approved card still asks to be signed").toHaveCount(0);
  await expect(isWrong(page), "an approved card still offers a flag it will refuse").toHaveCount(0);
  expect(await statusOf(w)).toBe("approved");
  // What the screen says to do, done: the card they approved.
  await openCard(page);
  await expect(reads(page, /approved/i), "reloaded, and the card does not say it is approved").toBeVisible();
  await expect(certify(page)).toHaveCount(0);
});

walk(3, "the committee approves the card, then the player says a score is wrong: told it is approved, and not told it was flagged", async (w) => {
  await fullCard(w);
  const { page } = await w.phone();
  await openCard(page);
  await approve(w);
  await isWrong(page).click();
  await page.getByRole("button", { name: "Flag it" }).click();
  await refusedSaying(page, /card has been (approved|accepted)/i);
  await expect(page.getByText(/Flagged as wrong/), "the screen says it was flagged and it was not").toHaveCount(0);
  await expect(isWrong(page)).toHaveCount(0);
  expect(await statusOf(w)).toBe("approved");
});

walk(4, "the player is withdrawn at the desk while scoring: the next hole is not taken, and says they were withdrawn", async (w) => {
  const { page } = await w.phone();
  await openCard(page);
  await scoreAndHear(w, page, 1, 5);
  // As Withdraw does it (`removeSignup`): the entry is withdrawn AND their way into this event goes, so nothing but the entry says why.
  await prisma.player.update({ where: { id: w.me }, data: { status: "withdrawn" } });
  const gone = await prisma.account.deleteMany({ where: { eventId: w.eventId, email: `${w.mark}-p0@example.invalid`, role: "player" } });
  expect(gone.count, "CONTROL: the player had an account in this event, and it went with the entry").toBe(1);
  await score(page, 2, 6);
  await notSent(page, 2);
  await expect(reads(page, /withdrawn/i), "the hole was not taken and nothing says it is because they were withdrawn").toBeVisible();
  await refusedSaying(page, /withdrawn/i);
  expect(await stored(w, 2), "a withdrawn player's score was written").toBeNull();
});

walk(5, "the tournament is deleted while somebody scores: the next hole says so, and opening the card again is not a broken screen", async (w) => {
  const { page } = await w.phone();
  await openCard(page);
  await scoreAndHear(w, page, 1, 5);
  await prisma.event.delete({ where: { id: w.eventId } });
  await score(page, 2, 6);
  await notSent(page, 2);
  await refusedSaying(page, /deleted/i);
  const res = await page.goto("/me/card");
  await expect(page.locator("h1").first(), "opened again, and there is no heading on the screen").toHaveText(/\S/);
  expect(res?.status(), "the card's page failed").toBeLessThan(500);
  await expect(page.getByRole("heading", { name: /didn.t load|went wrong/i })).toHaveCount(0);
  await expect(page.locator("a[href], button").locator("visible=true").first(), "a dead end: nothing to press").toBeVisible();
});

// ── whose phone, and two of them ─────────────────────────────────────────────

walk(6, "signed out in another tab while scoring: the phone says so, never Sent, and sends the hole after signing in", async (w) => {
  const { ctx, page } = await w.phone();
  await openCard(page);
  await score(page, 1, 5);
  await reaches(w, 1, 5, "the control: the 1st never reached the club");
  await ctx.clearCookies({ name: "ng_session" });
  await score(page, 2, 6);
  await notSent(page, 2);
  await refusedSaying(page, /signed out/i);
  expect(await stored(w, 2), "a signed-out phone wrote a score").toBeNull();
  await signInWith(ctx, w.baseURL, w.session, w.eventId);
  await openCard(page);
  await reaches(w, 2, 6, "signed in again, and the hole scored meanwhile was lost");
});

walk(7, "two phones give one hole different scores, both with a signal: the second is asked, and the signal is not blamed", async (w) => {
  const a = await w.phone("phone A");
  const b = await w.phone("phone B");
  await openCard(a.page);
  await openCard(b.page);
  await score(a.page, 1, 4);
  await reaches(w, 1, 4, "the control: phone A's 1st never reached the club");
  await score(b.page, 1, 6);
  await expect(chooser(b.page), "the second phone changed a score another phone had sent and was not asked").toBeVisible({ timeout: ANSWERED });
  await expect(chooser(b.page)).toContainText(/changed somewhere else/i);
  expect(await chooser(b.page).innerText(), "the phone had a signal the whole time").not.toMatch(/signal|offline|connection/i);
  expect(await stored(w, 1), "the score changed before anybody chose").toBe(4);
  await chooser(b.page).getByRole("button", { name: /Keep mine/ }).click();
  await reaches(w, 1, 6, "Keep mine was pressed and the club still holds the other score");
});
