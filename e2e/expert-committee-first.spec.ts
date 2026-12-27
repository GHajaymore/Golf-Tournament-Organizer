import { test, expect, type Page, type Browser, type BrowserContext } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { keepCardOf } from "./keep-on-play";
import { live } from "./live";
import { readsWhatCame } from "./own-card";
import { certifiedLine, scoreFor, tileOf } from "./score-pad";
import { ScoreEntryPage } from "./console/scoreEntry";
import { CARD_PARS, prisma, makeClub, makeEvent, dropClub, signIn, dayIn, type Club } from "./rounds-fixture";

/**
 * THE COMMITTEE EXPERT, FIRST TEST (12 Dec 2026): THE DESK CORRECTS A HOLE WHILE A PHONE IS STILL SENDING.
 *
 * The fault (ticket "a round-code phone writes over the committee's correction"): a round-code phone sends
 * the whole card it shows, and the club keeps what it was sent, so a hole the committee put right at the
 * desk since the phone last read the card goes back to the old number, and the phone says Sent. Two ways:
 *
 *   A  the group's scorer keeps a PARTNER's card; the partner's save names no card it read
 *   B  a player's OWN card: the club merges the first send rightly, the phone keeps showing the old number,
 *      and about 15 seconds later its own retry sends that old number back over the correction
 *
 * Written from the ticket and the Rules, never from the components that fix it. Two phones and a desk at
 * once, each in its own browser. Both orders each time: the desk corrects first, or the phone sends first.
 *
 * THE CARD, WORKED BY HAND (gross strokes, holes 1 to 4; the course's pars on those holes are 4 5 3 4, so
 * hole 2 is a par 5, and the desk's "6" is a bogey there). Nothing below is read from the app.
 *
 *   A, desk first     Ben at the club        4 4 - -     8
 *                     desk puts hole 2 right 4 6 - -    10
 *                     scorer sends hole 3=5  4 6 5 -    15   <- both must stand   (to par +3)
 *                     what the fault leaves  4 4 5 -    13   (to par +1)
 *   A, phone first    scorer sends hole 3=5  4 4 5 -    13
 *                     desk puts hole 2 right 4 6 5 -    15
 *                     scorer sends hole 4=4  4 6 5 4    19   <- both must stand   (to par +3)
 *                     what the fault leaves  4 4 5 4    17   (to par +1)
 *   B, desk first     Ann at the club        4 4 - -     8      (the same figures, her own card)
 *                     desk puts hole 2 right 4 6 - -    10
 *                     Ann sends hole 3=5     4 6 5 -    15, and 20 seconds later STILL 15
 *   B, phone first    Ann sends hole 3=5     4 4 5 -    13
 *                     desk puts hole 2 right 4 6 5 -    15
 *                     Ann sends hole 4=4     4 6 5 4    19, and 20 seconds later STILL 19
 *   control           a hole only the phone changed: 4 4 5 - on its own card, and on the partner's
 *   certify (18 holes) Ann holds the par card on 17 holes, par on every hole: 4 5 3 4 4 4 3 4 5 4 4 3 4 5 4 3 4 -
 *                     desk puts hole 2 right 5 -> 6; Ann sends hole 18=4 and certifies: hole 2 is 6, total 72 (par 71 + 1)
 *
 * What the test pins is the outcome and where it is seen, never how a fix is built: the club's card, the
 * desk's screen, the phone after a reload, the public board; and that the player is TOLD which hole changed.
 *
 * NOT SERIAL: each test reseeds its own cards and signs its own phones in, so one failure hides nothing.
 * Own club and two tournaments (one with one scorer per group, one with each keeping their own), invented
 * players with @example.invalid addresses, deleted in afterAll. Service workers blocked (a save spec's rule).
 */

const MARK = "zz-expert-committee";
const ALPHABET = "ABCDEFGHJKMNPQRTWXYZ2346789";
const code = () => "ZZ" + Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join("");
const ANN = "Ann Zzdesk";
const BEN = "Ben Zzdesk";

interface Round {
  eventId: string;
  stageId: string;
  code: string;
  token: string;
  ann: string;
  ben: string;
}
let club: Club;
let group: Round; // one scorer per group: Ann keeps Ben's card too
let own: Round; // each keeps their own

async function makeRound(c: Club, label: string, grouped: boolean): Promise<Round> {
  const roundCode = code();
  const made = await makeEvent(c, label, {
    status: "live",
    stages: [{ playedOn: dayIn("UTC"), scoringBasis: "gross" }],
    players: 0,
    flights: 1,
    event: {
      playerAccess: "code",
      scoreEntryBy: "players",
      scoreEntryWindow: "during",
      scoreApproval: "staff",
      leaderboardVisibility: "public",
    },
  });
  const person = (name: string, i: number) =>
    prisma.player.create({
      data: {
        eventId: made.event.id,
        groupId: made.flights[0].id,
        name,
        email: `${MARK}-${label}-${i}@example.invalid`,
        status: "confirmed",
        seed: i + 1,
        handicap: 0,
      },
    });
  const ann = await person(ANN, 0);
  const ben = await person(BEN, 1);
  await prisma.stage.update({
    where: { id: made.stages[0].id },
    data: {
      accessCode: roundCode,
      ...(grouped
        ? {
            format: "Individual Stroke Play",
            scoreKeeping: "group",
            endCheck: "on",
            teeSheetPublished: true,
            teeSheet: JSON.stringify({
              savedAt: new Date().toISOString(),
              startType: "tee",
              groups: [{ name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: [ann.id, ben.id] }],
            }),
          }
        : {}),
    },
  });
  return { eventId: made.event.id, stageId: made.stages[0].id, code: roundCode, token: made.event.shareToken, ann: ann.id, ben: ben.id };
}

test.beforeAll(async () => {
  club = await makeClub(MARK, { timeZone: "UTC" });
  group = await makeRound(club, "Group", true);
  own = await makeRound(club, "Own", false);
});

test.afterAll(async () => {
  try {
    await dropClub(MARK);
  } finally {
    await prisma.$disconnect();
  }
});

/** The card the club holds, holes 1 to `n`. */
async function clubHolds(r: Round, playerId: string, n = 4): Promise<(number | null)[]> {
  const row = await prisma.scorecard.findFirst({ where: { stageId: r.stageId, playerId }, select: { strokes: true } });
  const raw = row ? (JSON.parse(row.strokes) as (number | null)[]) : [];
  return Array.from({ length: n }, (_, i) => raw[i] ?? null);
}

/** The card as the club held it before this test: an entered card with these holes in, the rest empty. */
async function seedCard(r: Round, playerId: string, holes: (number | null)[]) {
  await prisma.scorecard.deleteMany({ where: { stageId: r.stageId, playerId } });
  await prisma.scorecard.create({
    data: {
      eventId: r.eventId,
      stageId: r.stageId,
      playerId,
      strokes: JSON.stringify(Array.from({ length: 18 }, (_, i) => holes[i] ?? null)),
      status: "entered",
    },
  });
}

/** Every test starts with nobody keeping the group's card and no card for either player. */
async function reset(r: Round) {
  await prisma.scoringKeeper.deleteMany({ where: { eventId: r.eventId, stageId: r.stageId } });
  await prisma.scorecard.deleteMany({ where: { stageId: r.stageId } });
}

/** A phone: its own browser at a phone's size, no service worker, nobody signed in. */
async function newPhone(browser: Browser, baseURL: string, errors: string[], who: string) {
  const ctx: BrowserContext = await browser.newContext({
    baseURL,
    viewport: { width: 393, height: 852 },
    serviceWorkers: "block",
    storageState: { cookies: [], origins: [] },
  });
  const page = await ctx.newPage();
  watchPageErrors(page, errors, who);
  return { ctx, page };
}

/** The round code typed and this player's group or name confirmed, as on the first tee. */
async function openRound(page: Page, roundCode: string, name: string) {
  await page.goto(`/play?bust=${Date.now()}`);
  await expect(page.getByLabel("Your code")).toBeEnabled({ timeout: 20_000 });
  await page.getByLabel("Your code").fill(roundCode);
  await page.getByRole("button", { name: "Continue" }).click();
  await keepCardOf(page, name);
}

/** The desk: the club's secretary, signed in with a session made the way every spec makes one. */
async function newDesk(browser: Browser, baseURL: string, device: object, eventId: string) {
  const ctx = await browser.newContext({ ...device, baseURL, serviceWorkers: "block" });
  await signIn(ctx, baseURL, club, eventId);
  const page = await ctx.newPage();
  return { ctx, page };
}

/** Score entry open on one player's full card, loaded (hole 1 and `holeNo` read as the club holds them). */
async function deskOpens(desk: Page, r: Round, name: string, seen: { first: number; at: number; value: number }) {
  await new ScoreEntryPage(desk).open(r.stageId);
  const picker = desk.getByLabel("Player", { exact: true });
  const value = await picker.locator("option", { hasText: name }).first().getAttribute("value");
  await live(picker);
  await picker.selectOption(value!);
  const full = desk.getByRole("button", { name: "Full card" });
  if (await full.count()) await full.click();
  const hole = (n: number) => desk.getByLabel(`Hole ${n}, par ${CARD_PARS[n - 1]}`, { exact: true });
  await expect(hole(1), "the desk's card is not the one the club holds").toHaveValue(String(seen.first));
  await expect(hole(seen.at), "the desk's card is not the one the club holds").toHaveValue(String(seen.value));
  return hole;
}

/** The committee puts one hole right at the desk and saves, as the secretary does. */
async function deskCorrects(desk: Page, r: Round, name: string, was: { first: number; at: number; value: number }, to: number) {
  const hole = await deskOpens(desk, r, name, was);
  await hole(was.at).fill(String(to));
  await desk.getByRole("button", { name: /^Save scorecard/ }).click();
  await expect(desk.getByText("Saved.").first()).toBeVisible({ timeout: 20_000 });
}

/** The desk reads the card again, from a fresh load: hole 2 is `h2` and hole 3 is `h3`. */
async function deskReads(desk: Page, r: Round, name: string, h2: number, h3: number) {
  const hole = await deskOpens(desk, r, name, { first: 4, at: 2, value: h2 });
  await expect(hole(3), `the desk does not read ${name}'s hole 3 as ${h3}`).toHaveValue(String(h3));
}

/** The public board names the player's total, in strokes or against par: what the Rules make of the card. */
async function boardShows(browser: Browser, baseURL: string, token: string, name: string, shown: RegExp, why: string) {
  const ctx = await browser.newContext({ baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  try {
    const page = await ctx.newPage();
    await expect
      .poll(
        async () => {
          await page.goto(`/live/${token}?bust=${Date.now()}`);
          const row = page.locator("tr, li", { hasText: name }).first();
          return (await row.count()) ? (await row.innerText()).replace(/\s+/g, " ").trim() : "";
        },
        { timeout: 30_000, intervals: [1000], message: why },
      )
      .toMatch(shown);
  } finally {
    await ctx.close().catch(() => {});
  }
}

const chips = (page: Page) => page.locator(".hole-nav-btn");
const syncOf = (page: Page, hole: number) => chips(page).nth(hole - 1).getAttribute("data-sync");
const keeping = (page: Page) => page.getByRole("region", { name: "Who keeps the card" });

/** Ann's phone on the group round, keeping the group's cards. */
async function annKeepsTheGroup(browser: Browser, baseURL: string, errors: string[]) {
  const phone = await newPhone(browser, baseURL, errors, "Ann's phone, keeping the group");
  await openRound(phone.page, group.code, ANN);
  await expect(keeping(phone.page)).toHaveAttribute("data-keeping", "keeper", { timeout: 30_000 });
  await expect(benOn(phone.page, 1), "the partner's tile never drew").toBeVisible({ timeout: 30_000 });
  return phone;
}

/** Ben's tile on hole `n`: the group card is a tile for each player above one pad (C2b). */
const benOn = (page: Page, n: number) => tileOf(page, BEN, n);

/** The card is on hole `n`: pressed again if it came just after the card moved on by itself, as such a tap is ignored. */
async function toHole(page: Page, n: number) {
  await expect(async () => {
    await chips(page).nth(n - 1).click();
    await expect(benOn(page, n)).toBeVisible({ timeout: 1_500 });
  }).toPass({ timeout: 20_000 });
}

/** The scorer gives Ben `strokes` on hole `n`: his tile, then the pad's key. */
async function scorerGivesBen(page: Page, n: number, strokes: number) {
  await toHole(page, n);
  await scoreFor(page, BEN, n, strokes);
  await expect(benOn(page, n)).toHaveAttribute("aria-label", new RegExp(`: ${strokes}\\b`));
}

/** What the group's card says Ben has on hole `n`, off his tile. */
async function benShows(page: Page, n: number, strokes: number, why: string) {
  await toHole(page, n);
  await expect(benOn(page, n), why).toHaveAttribute("aria-label", new RegExp(`: ${strokes}\\b`), { timeout: 20_000 });
}

/** Ann's own phone on the each-keeps-their-own round, loaded and live. */
async function annOwnPhone(browser: Browser, baseURL: string, errors: string[]) {
  const phone = await newPhone(browser, baseURL, errors, "Ann's phone, her own card");
  await openRound(phone.page, own.code, ANN);
  await expect(phone.page.getByLabel(/^Strokes on hole \d+$/)).toBeEnabled({ timeout: 30_000 });
  return phone;
}

/** Ann types her score for hole `n` on her own card. */
async function annTypes(page: Page, n: number, strokes: number) {
  await chips(page).nth(n - 1).click();
  const box = page.getByLabel(`Strokes on hole ${n}`);
  await expect(box).toBeEnabled();
  await box.fill(String(strokes));
  await expect(box).toHaveValue(String(strokes));
}

/** The words that say which hole the club's card differs on. */
const TOLD_BEN_HOLE_2 = "Hole 2 is now 6";
const TOLD_HOLE_2 = /\bhole 2\b.{0,120}\b(changed|corrected|updated)\b|\b(changed|corrected|updated)\b.{0,120}\bhole 2\b/i;

/*
 * THE ONE FIXED WAIT. The phone's own retry of a refused or unconfirmed send is the whole of fault B: it sends
 * the card the phone shows, about 15 seconds after the first send, with nothing on the page to say it is due.
 * No event marks it, so the test lets 20 seconds pass and then reads the club's card. Nothing else here sleeps.
 */
const THE_PHONES_OWN_RETRY_MS = 20_000;

test.describe("The desk corrects a hole while a phone is still sending", () => {
  test("A, desk first: the group's scorer sends a partner's hole 3 after the desk put his hole 2 right; both stand", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    await reset(group);
    await seedCard(group, group.ben, [4, 4]);
    const phone = await annKeepsTheGroup(browser, baseURL!, errors);
    const desk = await newDesk(browser, baseURL!, testInfo.project.use, group.eventId);
    try {
      await deskCorrects(desk.page, group, BEN, { first: 4, at: 2, value: 4 }, 6);
      expect(await clubHolds(group, group.ben), "CONTROL: the desk's correction did not reach the club").toEqual([4, 6, null, null]);

      await scorerGivesBen(phone.page, 3, 5);
      await expect
        .poll(() => clubHolds(group, group.ben), { timeout: 20_000, message: "the scorer's hole 3 never reached the club, or it took the desk's hole 2 correction with it" })
        .toEqual([4, 6, 5, null]);
      await expect.poll(() => syncOf(phone.page, 3), { timeout: 20_000, message: "the phone does not say Sent" }).toBe("sent");
      await expect(phone.page.getByRole("list", { name: "Your group’s cards" }), "the scorer is not told which hole of Ben's card changed").toContainText(TOLD_BEN_HOLE_2);
      // Nothing comes back later: a second look after the time the phone's own retry takes.
      await phone.page.waitForTimeout(THE_PHONES_OWN_RETRY_MS);
      expect(await clubHolds(group, group.ben), "the correction was lost after the phone said Sent").toEqual([4, 6, 5, null]);

      // Seen at the desk, on the phone after a reload, and on the public board.
      await deskReads(desk.page, group, BEN, 6, 5);
      await phone.page.reload();
      await expect(keeping(phone.page)).toHaveAttribute("data-keeping", "keeper", { timeout: 30_000 });
      await benShows(phone.page, 2, 6, "the phone after a reload does not show the correction");
      await boardShows(browser, baseURL!, group.token, BEN, /\b15\b|\+3\b/, "the public board does not show Ben on 4 6 5 (15 strokes, +3)");
      expect(errors).toEqual([]);
    } finally {
      await phone.ctx.close().catch(() => {});
      await desk.ctx.close().catch(() => {});
    }
  });

  test("A, phone first: the scorer's hole 3 lands, the desk puts hole 2 right, then hole 4 is sent; all three stand", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    await reset(group);
    await seedCard(group, group.ben, [4, 4]);
    const phone = await annKeepsTheGroup(browser, baseURL!, errors);
    const desk = await newDesk(browser, baseURL!, testInfo.project.use, group.eventId);
    try {
      await scorerGivesBen(phone.page, 3, 5);
      await expect.poll(() => clubHolds(group, group.ben), { timeout: 20_000, message: "CONTROL: the scorer's hole 3 never reached the club" }).toEqual([4, 4, 5, null]);

      await deskCorrects(desk.page, group, BEN, { first: 4, at: 2, value: 4 }, 6);
      expect(await clubHolds(group, group.ben), "CONTROL: the desk's correction did not reach the club").toEqual([4, 6, 5, null]);

      await scorerGivesBen(phone.page, 4, 4);
      await expect
        .poll(() => clubHolds(group, group.ben), { timeout: 20_000, message: "the scorer's hole 4 never reached the club, or it took the desk's hole 2 correction with it" })
        .toEqual([4, 6, 5, 4]);
      await expect.poll(() => syncOf(phone.page, 4), { timeout: 20_000, message: "the phone does not say Sent" }).toBe("sent");
      await phone.page.waitForTimeout(THE_PHONES_OWN_RETRY_MS);
      expect(await clubHolds(group, group.ben), "the correction was lost after the phone said Sent").toEqual([4, 6, 5, 4]);

      await deskReads(desk.page, group, BEN, 6, 5);
      await phone.page.reload();
      await expect(keeping(phone.page)).toHaveAttribute("data-keeping", "keeper", { timeout: 30_000 });
      await benShows(phone.page, 2, 6, "the phone after a reload does not show the correction");
      await boardShows(browser, baseURL!, group.token, BEN, /\b19\b|\+3\b/, "the public board does not show Ben on 4 6 5 4 (19 strokes, +3)");
      expect(errors).toEqual([]);
    } finally {
      await phone.ctx.close().catch(() => {});
      await desk.ctx.close().catch(() => {});
    }
  });

  test("B, desk first: Ann's own card; the desk puts hole 2 right, she sends hole 3, and 20 seconds later the correction stands and she is told", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    await reset(own);
    await seedCard(own, own.ann, [4, 4]);
    const phone = await annOwnPhone(browser, baseURL!, errors);
    const desk = await newDesk(browser, baseURL!, testInfo.project.use, own.eventId);
    try {
      await deskCorrects(desk.page, own, ANN, { first: 4, at: 2, value: 4 }, 6);
      expect(await clubHolds(own, own.ann), "CONTROL: the desk's correction did not reach the club").toEqual([4, 6, null, null]);

      await annTypes(phone.page, 3, 5);
      await expect
        .poll(() => clubHolds(own, own.ann), { timeout: 20_000, message: "Ann's hole 3 never reached the club, or it took the desk's hole 2 correction with it" })
        .toEqual([4, 6, 5, null]);

      await phone.page.waitForTimeout(THE_PHONES_OWN_RETRY_MS);
      expect(await clubHolds(own, own.ann), "the phone's own retry wrote the old hole 2 back over the correction").toEqual([4, 6, 5, null]);
      await expect(phone.page.getByText(TOLD_HOLE_2).first(), "Ann is not told which hole changed").toBeVisible();

      await deskReads(desk.page, own, ANN, 6, 5);
      await phone.page.reload();
      await expect(phone.page.getByLabel(/^Strokes on hole \d+$/)).toBeEnabled({ timeout: 30_000 });
      await chips(phone.page).nth(1).click();
      await expect(phone.page.getByLabel("Strokes on hole 2"), "the phone after a reload does not show the correction").toHaveValue("6");
      await boardShows(browser, baseURL!, own.token, ANN, /\b15\b|\+3\b/, "the public board does not show Ann on 4 6 5 (15 strokes, +3)");
      expect(errors).toEqual([]);
    } finally {
      await phone.ctx.close().catch(() => {});
      await desk.ctx.close().catch(() => {});
    }
  });

  test("B, phone first: Ann sends hole 3, the desk puts hole 2 right, she sends hole 4, and 20 seconds later the correction stands and she is told", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    await reset(own);
    await seedCard(own, own.ann, [4, 4]);
    const phone = await annOwnPhone(browser, baseURL!, errors);
    const desk = await newDesk(browser, baseURL!, testInfo.project.use, own.eventId);
    try {
      await annTypes(phone.page, 3, 5);
      await expect.poll(() => clubHolds(own, own.ann), { timeout: 20_000, message: "CONTROL: Ann's hole 3 never reached the club" }).toEqual([4, 4, 5, null]);
      await expect.poll(() => syncOf(phone.page, 3), { timeout: 20_000, message: "CONTROL: the phone does not say Sent for hole 3" }).toBe("sent");

      await deskCorrects(desk.page, own, ANN, { first: 4, at: 2, value: 4 }, 6);
      expect(await clubHolds(own, own.ann), "CONTROL: the desk's correction did not reach the club").toEqual([4, 6, 5, null]);

      await annTypes(phone.page, 4, 4);
      await expect
        .poll(() => clubHolds(own, own.ann), { timeout: 20_000, message: "Ann's hole 4 never reached the club, or it took the desk's hole 2 correction with it" })
        .toEqual([4, 6, 5, 4]);

      await phone.page.waitForTimeout(THE_PHONES_OWN_RETRY_MS);
      expect(await clubHolds(own, own.ann), "the phone's own retry wrote the old hole 2 back over the correction").toEqual([4, 6, 5, 4]);
      await expect(phone.page.getByText(TOLD_HOLE_2).first(), "Ann is not told which hole changed").toBeVisible();

      await deskReads(desk.page, own, ANN, 6, 5);
      await phone.page.reload();
      await expect(phone.page.getByLabel(/^Strokes on hole \d+$/)).toBeEnabled({ timeout: 30_000 });
      await chips(phone.page).nth(1).click();
      await expect(phone.page.getByLabel("Strokes on hole 2"), "the phone after a reload does not show the correction").toHaveValue("6");
      await boardShows(browser, baseURL!, own.token, ANN, /\b19\b|\+3\b/, "the public board does not show Ann on 4 6 5 4 (19 strokes, +3)");
      expect(errors).toEqual([]);
    } finally {
      await phone.ctx.close().catch(() => {});
      await desk.ctx.close().catch(() => {});
    }
  });

  test("CONTROL: with no desk in it, a hole only the phone changed still goes, on her own card and on the partner's", async ({ browser, baseURL }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    await reset(own);
    await reset(group);
    await seedCard(own, own.ann, [4, 4]);
    await seedCard(group, group.ben, [4, 4]);
    const ownPhone = await annOwnPhone(browser, baseURL!, errors);
    const groupPhone = await annKeepsTheGroup(browser, baseURL!, errors);
    try {
      await annTypes(ownPhone.page, 3, 5);
      await expect.poll(() => clubHolds(own, own.ann), { timeout: 20_000, message: "a hole only the phone changed did not go, on her own card" }).toEqual([4, 4, 5, null]);
      await scorerGivesBen(groupPhone.page, 3, 5);
      await expect.poll(() => clubHolds(group, group.ben), { timeout: 20_000, message: "a hole only the phone changed did not go, on the partner's card" }).toEqual([4, 4, 5, null]);
      expect(errors).toEqual([]);
    } finally {
      await ownPhone.ctx.close().catch(() => {});
      await groupPhone.ctx.close().catch(() => {});
    }
  });

  test("CONTROL: certifying a card the desk corrected keeps the correction", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    await reset(own);
    // Par on every hole but the 18th (17 holes in), so one more hole makes the card whole.
    await seedCard(own, own.ann, CARD_PARS.slice(0, 17));
    const phone = await annOwnPhone(browser, baseURL!, errors);
    const desk = await newDesk(browser, baseURL!, testInfo.project.use, own.eventId);
    try {
      await deskCorrects(desk.page, own, ANN, { first: 4, at: 2, value: 5 }, 6);

      await annTypes(phone.page, 18, 4);
      await expect
        .poll(async () => (await clubHolds(own, own.ann, 18))[17], { timeout: 20_000, message: "CONTROL: Ann's hole 18 never reached the club" })
        .toBe(4);
      const certify = phone.page.getByRole("button", { name: "Certify my card" });
      await expect(certify).toBeEnabled({ timeout: 20_000 });
      // The desk's 6 came with the answer to her last hole: she is told, and reads it before she signs.
      await expect(phone.page.getByText("Hole 2 is now 6. Check it, then certify.").first(), "the desk's 6 is not said").toBeVisible({ timeout: 20_000 });
      await readsWhatCame();
      await certify.click();
      await expect(certifiedLine(phone.page)).toBeVisible({ timeout: 30_000 });

      const held = await clubHolds(own, own.ann, 18);
      expect(held[1], "certifying wrote the old hole 2 back over the desk's correction").toBe(6);
      expect(held.reduce<number>((sum, h) => sum + (h ?? 0), 0), "the certified card is not par 71 plus the desk's one stroke").toBe(72);
      expect(errors).toEqual([]);
    } finally {
      await phone.ctx.close().catch(() => {});
      await desk.ctx.close().catch(() => {});
    }
  });
});
