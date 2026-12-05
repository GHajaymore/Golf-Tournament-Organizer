import type { APIResponse, Route } from "@playwright/test";
import { test, expect, type Page, type BrowserContext } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { keepCardOf } from "./keep-on-play";

/**
 * WHAT A PHONE IS TOLD WHEN THE CARD MOVES WHILE ITS OWN SAVE IS ON THE WAY
 * (QA gate 1 of #1373, 5 Dec 2026; B195's residual risk).
 *
 * One scorer per group, two phones in one match. Ilse's phone keeps the card
 * and gives hole 1; the server WRITES it, and before its answer is back on her
 * phone Tobin's phone takes the card over. Her hole was stored, so nothing she
 * did was lost, and when her phone is next drawn it must say exactly that:
 *
 *   "Your match is being kept on Tobin's phone."   (keptOnSentence)
 *   "You can follow the card here as the scores go in."   (FOLLOWING_DETAIL)
 *
 * and NEVER "this phone's last scores weren't saved" (refusedSentence) — that
 * line is for a save the server REFUSED, and hers was not. No pad (a follower
 * enters nothing), her hole 1 on the card she follows, and the card following
 * Tobin's holes by itself. Then the reverse: she takes the card back with one
 * confirmation, the pad returns, and nothing her phone held is sent over
 * Tobin's hole.
 *
 * The answer is held at the network (`page.route` on the hole save's POST, its
 * `route.fetch()` made first so the row is written before the take-over), as
 * `e2e-traps.md` says to test what happens between a tap and its answer. The
 * other order — a take-over that lands first, and the save refused in words —
 * is `scoring-by-group-phones.spec.ts`'s step 5.
 *
 * Players sign in by the round code, as on the first tee; no staff session is
 * involved. Its own club, tournament, round and two invented players with
 * @example.invalid addresses, all deleted afterwards. Service workers blocked
 * (a stubbed request is never seen past one).
 */

const prisma = new PrismaClient();
const MARK = "zz-follower-told-the-truth";
const ALPHABET = "ABCDEFGHJKMNPQRTWXYZ2346789";
const ROUND_CODE = "ZZ" + Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join("");
const ILSE = "Ilse Zzfollow";
const TOBIN = "Tobin Zzfollow";
const ids = { org: "", event: "", stage: "", match: "", ilse: "", tobin: "" };

test.beforeAll(async () => {
  const org = await prisma.organization.create({ data: { name: `${MARK} society`, kind: "society" } });
  ids.org = org.id;
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${MARK} Winter Singles`,
      status: "live",
      shape: "single",
      format: "match",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${MARK}-${ROUND_CODE}`,
      customPars: JSON.stringify(new Array(18).fill(4)),
      customYards: JSON.stringify(new Array(18).fill(380)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      playerAccess: "code",
      scoreEntryBy: "players",
      scoreEntryWindow: "during",
      scoreApproval: "players",
      attestBy: "marker",
    },
  });
  ids.event = event.id;
  const group = await prisma.group.create({ data: { eventId: event.id, name: "A", position: 0 } });
  const person = (name: string, i: number) =>
    prisma.player.create({
      data: { eventId: event.id, groupId: group.id, name, email: `${MARK}-${i}@example.invalid`, status: "confirmed", seed: i + 1, handicap: 0 },
    });
  ids.ilse = (await person(ILSE, 0)).id;
  ids.tobin = (await person(TOBIN, 1)).id;
  // As a new round is made (`scoringDefaults`): one scorer per group. No tee sheet, so the match is the group ("Your match").
  ids.stage = (
    await prisma.stage.create({
      data: {
        eventId: event.id,
        position: 0,
        type: "Single Match Stage",
        format: "Match Play",
        description: "Zz singles",
        holes: 9,
        nine: "front",
        scoringBasis: "gross",
        accessCode: ROUND_CODE,
        matchKeptBy: "holes",
        scoreKeeping: "group",
        endCheck: "on",
      },
    })
  ).id;
  ids.match = (
    await prisma.match.create({
      data: {
        eventId: event.id,
        stageId: ids.stage,
        groupId: group.id,
        round: 1,
        playerAId: ids.ilse,
        playerBId: ids.tobin,
        holes: JSON.stringify(new Array(9).fill(null)),
      },
    })
  ).id;
});

test.afterAll(async () => {
  try {
    if (ids.event) await prisma.event.deleteMany({ where: { id: ids.event } });
    if (ids.org) await prisma.organization.deleteMany({ where: { id: ids.org } });
  } finally {
    await prisma.$disconnect();
  }
});

const storedHoles = async () => JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: ids.match } })).holes) as (string | null)[];
const storedHole = async (i: number) => (await storedHoles())[i];

/** A phone: its own browser, at a phone's size, with no service worker. */
async function newPhone(browser: import("@playwright/test").Browser, baseURL: string, errors: string[], who: string) {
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

/** The round code, typed, and this player's match confirmed — as on the first tee. */
async function openRound(page: Page, name: string) {
  await page.goto(`/play?bust=${Date.now()}`);
  await expect(page.getByLabel("Your code")).toBeVisible();
  await page.getByLabel("Your code").fill(ROUND_CODE);
  await page.getByRole("button", { name: "Continue" }).click();
  await keepCardOf(page, name);
}

const keeping = (page: Page) => page.getByRole("region", { name: "Who keeps the card" });
const theMatch = (page: Page) => page.getByRole("region", { name: "The match" });
/** The keeper's pad: one group of answers a hole, and the answers in it. */
const pad = (page: Page) => page.getByRole("group", { name: /^Who won hole/ });
const padAnswers = (page: Page) => page.getByRole("button", { name: /^Hole \d+ (to |halved)/ });
/** A hole on the keeper's strip ("Hole 1, won by …"). */
const stripHole = (page: Page, n: number) => page.getByRole("button", { name: new RegExp(`^Hole ${n}, `) });

async function holeTo(page: Page, n: number, who: string) {
  await page.getByRole("group", { name: `Who won hole ${n}` }).getByRole("button", { name: new RegExp(`^Hole ${n} to ${who}`) }).click();
}

/**
 * Take over from the follower's line, with its one confirmation. The question is
 * opened until it shows: a press on a page drawn by a reload can land before the
 * page is live, and opening the question again changes nothing.
 */
async function takeOver(page: Page, fromFirstName: string) {
  const bar = keeping(page);
  const question = bar.getByText(`Take the card over from ${fromFirstName}? ${fromFirstName}'s phone stops saving scores, and the change is logged.`);
  await expect(async () => {
    if (!(await question.isVisible())) await bar.getByRole("button", { name: "Take over the card" }).click();
    await expect(question).toBeVisible({ timeout: 2_000 });
  }, "the take-over question never opened").toPass({ timeout: 30_000 });
  await bar.getByRole("button", { name: "Yes, take over" }).click();
  await expect(bar).toHaveAttribute("data-keeping", "keeper", { timeout: 30_000 });
}

/** What a following phone must say, and must not, once the card it was keeping has moved with nothing lost. */
async function toldItFollows(page: Page, keeperFirstName: string) {
  const bar = keeping(page);
  await expect(bar).toHaveAttribute("data-keeping", "follower", { timeout: 30_000 });
  await expect(bar.getByRole("status")).toHaveText(new RegExp(`^\\s*Your match is being kept on ${keeperFirstName}'s phone\\.\\s*$`));
  await expect(bar.getByText("You can follow the card here as the scores go in.", { exact: true })).toBeVisible();
  await expect(bar, "a phone whose last hole WAS stored is told its scores weren't saved").not.toContainText("weren't saved");
  await expect(bar.getByRole("button", { name: "Take over the card" })).toBeVisible();
  await expect(page.getByText("Following this match", { exact: true })).toBeVisible();
  await expect(pad(page), "a following phone was given the pad").toHaveCount(0);
  await expect(padAnswers(page), "a following phone can still give a hole").toHaveCount(0);
}

test("the card moves while the keeper's save is answering: the old keeper is told it follows, nothing lost, and takes it back", async ({ browser, baseURL }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  const ilse = await newPhone(browser, baseURL!, errors, "Ilse's phone");
  const tobin = await newPhone(browser, baseURL!, errors, "Tobin's phone");
  try {
    await test.step("Ilse's phone keeps the match; Tobin's follows it", async () => {
      await openRound(ilse.page, ILSE);
      await expect(keeping(ilse.page)).toHaveAttribute("data-keeping", "keeper", { timeout: 30_000 });
      await expect(keeping(ilse.page)).toContainText("You're keeping score for your match.");
      await openRound(tobin.page, TOBIN);
      await expect(keeping(tobin.page)).toHaveAttribute("data-keeping", "follower", { timeout: 30_000 });
      await expect(keeping(tobin.page).getByRole("status")).toHaveText(/^\s*Your match is being kept on Ilse's phone\.\s*$/);
      await expect(ilse.page.getByRole("group", { name: "Who won hole 1" })).toBeVisible();
    });

    await test.step("Ilse gives hole 1; the server writes it, and Tobin takes the card over before her phone has the answer", async () => {
      let stubbed = 0;
      let release!: () => void;
      const released = new Promise<void>((r) => (release = r));
      let fetched!: (r: APIResponse) => void;
      const written = new Promise<APIResponse>((r) => (fetched = r));
      const isHoleSave = (body: string) => body.startsWith(`["${ids.match}",[`);
      await ilse.page.route(
        (url) => url.pathname.startsWith("/play"),
        async (route: Route) => {
          const req = route.request();
          if (stubbed === 0 && req.method() === "POST" && req.headers()["next-action"] && isHoleSave(req.postData() ?? "")) {
            stubbed += 1;
            // The server writes the hole and draws its answer now; the phone hears it only when let go.
            const response = await route.fetch();
            fetched(response);
            await released;
            await route.fulfill({ response }).catch(() => undefined);
            return;
          }
          return route.fallback();
        },
      );
      await holeTo(ilse.page, 1, ILSE);
      const answer = await written;
      expect(stubbed, "CONTROL: Ilse's hole save was never held — this step did not run").toBe(1);
      expect(answer.status(), "Ilse's hole save was not answered OK by the server").toBe(200);
      expect(await storedHole(0), "Ilse's hole 1 was not written before the take-over").toBe("A");

      await takeOver(tobin.page, "Ilse");
      const logged = await prisma.auditLog.findMany({ where: { eventId: ids.event, action: "keeper.takeover" }, select: { detail: true } });
      expect(logged.map((l) => l.detail)).toEqual([`${TOBIN} took over keeping score from ${ILSE}`]);

      release();
      // Her save's answer lands after the card moved: the hole is Sent on her strip, because it WAS stored.
      await expect(stripHole(ilse.page, 1), "Ilse's phone never heard its stored hole answered").toHaveAttribute("data-sync", "sent", { timeout: 15_000 });
      await expect(keeping(ilse.page), "a save that was stored is reported as not saved").not.toContainText("weren't saved");
      await ilse.page.unroute((url) => url.pathname.startsWith("/play"));
    });

    await test.step("Ilse's phone, drawn again, follows Tobin's — told so in words, no pad, her hole 1 on the card", async () => {
      await ilse.page.reload();
      await toldItFollows(ilse.page, "Tobin");
      await expect(theMatch(ilse.page).getByRole("listitem", { name: /^Hole 1: Ilse( Zzfollow)? won$/ }), "her stored hole is not on the card she follows").toBeVisible();
      // Rule 3.2a: one hole won of nine, eight left.
      await expect(theMatch(ilse.page).getByRole("status")).toHaveText(/^Ilse( Zzfollow)? 1 up with 8 to play$/);
      expect(await storedHoles()).toEqual(["A", null, null, null, null, null, null, null, null]);
    });

    await test.step("Tobin keeps the card: he gives hole 2, and Ilse's phone follows it by itself", async () => {
      await expect(tobin.page.getByRole("group", { name: "Who won hole 2" })).toBeVisible({ timeout: 30_000 });
      await holeTo(tobin.page, 2, TOBIN);
      await expect.poll(() => storedHole(1), { timeout: 15_000, message: "Tobin's hole 2 was never stored" }).toBe("B");
      // No reload: a following phone is drawn again every twenty seconds on its own (`FollowRefresh`).
      await expect(theMatch(ilse.page).getByRole("listitem", { name: /^Hole 2: Tobin( Zzfollow)? won$/ }), "the following phone never caught up").toBeVisible({
        timeout: 45_000,
      });
      // Rule 3.2a: one hole each of two played — all square, seven left.
      await expect(theMatch(ilse.page).getByRole("status")).toHaveText("All square with 7 to play");
      await toldItFollows(ilse.page, "Tobin");
    });

    await test.step("Ilse takes the card back: the pad returns on hole 3, and nothing her phone held is sent over Tobin's hole", async () => {
      await takeOver(ilse.page, "Tobin");
      await expect(keeping(ilse.page)).toContainText("You're keeping score for your match.");
      await expect(ilse.page.getByRole("group", { name: "Who won hole 3" }), "the pad did not come back to the phone that took the card").toBeVisible({ timeout: 30_000 });
      await expect(stripHole(ilse.page, 1)).toHaveAccessibleName(/^Hole 1, won by Ilse Zzfollow/);
      await expect(stripHole(ilse.page, 2)).toHaveAccessibleName(/^Hole 2, won by Tobin Zzfollow/);
      const logged = await prisma.auditLog.findMany({ where: { eventId: ids.event, action: "keeper.takeover" }, select: { detail: true } });
      expect(logged.map((l) => l.detail).sort()).toEqual([`${ILSE} took over keeping score from ${TOBIN}`, `${TOBIN} took over keeping score from ${ILSE}`].sort());
      await holeTo(ilse.page, 3, ILSE);
      await expect.poll(() => storedHole(2), { timeout: 15_000, message: "the phone that took the card back could not save" }).toBe("A");
      expect(await storedHoles(), "a hole kept on Ilse's phone was sent over the card").toEqual(["A", "B", "A", null, null, null, null, null, null]);
    });

    await test.step("Tobin's phone, drawn again, follows Ilse's — the same words, nothing called unsaved", async () => {
      await tobin.page.reload();
      await toldItFollows(tobin.page, "Ilse");
      // Rule 3.2a: two holes to one of three played — one up, six left.
      await expect(theMatch(tobin.page).getByRole("status")).toHaveText(/^Ilse( Zzfollow)? 1 up with 6 to play$/);
    });
  } finally {
    // A context Playwright already closed (a timed-out test) is not a second failure.
    await ilse.ctx.close().catch(() => {});
    await tobin.ctx.close().catch(() => {});
  }
  expect(errors).toEqual([]);
});
