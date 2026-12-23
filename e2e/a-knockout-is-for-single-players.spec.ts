import { createHmac } from "node:crypto";
import { test, expect, type BrowserContext, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { signedInNow } from "../scripts/session-cookie.mjs";
import { prisma } from "./rounds-fixture";

/**
 * A KNOCKOUT IS FOR SINGLE PLAYERS, WALKED ON A PHONE AS A NEW SECRETARY WOULD (product ruling, 22 Dec 2026).
 *
 * The fault, proven: a Four-Ball knockout is drawn as single players, so partners can be drawn against each other.
 * Until a real pairs draw exists the app does not set one up, and says so where the secretary already is:
 *
 *   set-up   "A knockout" says it is for single players; "How do players play?" is not asked, so "In pairs" is
 *            never offered; the review says singles match play; the draft made is one Bracket in Match Play
 *   card     a pairs knockout made before the cure is TOLD on its round card in Rounds & formats, in the ruled
 *            words, and is not changed behind the secretary's back
 *
 * RED TODAY: the knockout's words, the question count, "In pairs" offered, and the round card's sentence.
 * CONTROL (green today): the singles knockout is made exactly as before, and the stored pairs round is not rewritten.
 * Four tests, not one walk, so each control runs on a head where the red rows fail.
 * Every door's refusal on real rows: `a-pairs-knockout-is-refused-at-every-door.audit.test.ts`.
 */

const ZONE = "America/New_York";
const sign = (v: string) => `${v}.${createHmac("sha256", process.env.AUTH_SECRET ?? "dev-secret").update(v).digest("base64url")}`;

const KNOCKOUT_WHY = "Single players, match play: win and play on, lose and you are out. Pairs knockouts are not ready yet.";
const PAIRS_KNOCKOUT =
  "Pairs knockouts are not ready yet: the draw could put two partners against each other. Use Match Play for a knockout of single players.";
const ON_THE_CARD = "Change this round to Match Play before you publish.";

test.describe.configure({ timeout: 180_000 });
test.use({ actionTimeout: 15_000 });
test.afterAll(async () => {
  await prisma.$disconnect();
});

async function drop(mark: string) {
  await prisma.organization.deleteMany({ where: { name: { startsWith: mark } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: mark } } });
}

async function makeSecretary(mark: string) {
  await drop(mark);
  const org = await prisma.organization.create({
    data: { name: `${mark} Riverbend Society`, kind: "personal", country: "US", timeZone: ZONE, themeAppearance: "auto" },
  });
  const email = `${mark}-secretary@example.invalid`;
  const user = await prisma.user.create({
    data: { email, name: "Quinn Secretary", password: "x:unusable", emailVerifiedAt: new Date() },
  });
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: "owner" } });
  return { orgId: org.id, email, session: sign(signedInNow(user.id)) };
}

/** A pairs knockout as one could be made before the cure: a draft, one Bracket round in Four-Ball. */
async function storedPairsKnockout(mark: string, orgId: string, email: string) {
  const event = await prisma.event.create({
    data: {
      organizationId: orgId, name: `${mark} Spring Fourball Knockout`, shape: "knockout", format: "match", status: "draft",
      dates: "Soon", course: `${mark} Links`, city: "", address: "", regDeadline: "", shareToken: `${mark}-${Date.now()}`,
      customPars: JSON.stringify(new Array(18).fill(4)), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      stages: { create: [{ position: 0, type: "Bracket Stage", format: "Four-Ball", holes: 18, scoringBasis: "gross", playedOn: "" }] },
    },
  });
  await prisma.account.create({ data: { eventId: event.id, email, name: "Quinn Secretary", role: "admin" } });
  return event.id;
}

/** On to the review: through every remaining question on a phone. */
async function toReview(page: Page) {
  const next = page.getByRole("button", { name: "Next" });
  for (let i = 0; i < 8 && (await next.isVisible()); i += 1) await next.click();
  await page.getByRole("button", { name: "See your tournament" }).click();
  await expect(page.getByRole("heading", { name: "Here is your tournament — change anything" })).toBeVisible();
}

/** The set-up questions, opened from the chooser as a new secretary opens them, with "A knockout" pressed. */
async function knockoutQuestions(page: Page) {
  await page.goto(`/choose?stay=1&bust=${Date.now()}`);
  await page.getByRole("link", { name: "Set up with a few questions" }).click();
  const questions = page.getByRole("region", { name: "Set up with a few questions" });
  await expect(page.getByRole("heading", { name: "Set up with a few questions" })).toBeVisible();
  const knockout = questions.getByRole("button", { name: /^A knockout/ });
  await knockout.click();
  await expect(knockout).toHaveAttribute("aria-pressed", "true");
  return { questions, knockout };
}

/**
 * One secretary per test, signed in, cleared away after it. The walk is cut into four tests (22 Dec 2026, QA) so that
 * each CONTROL runs, and can be seen green, on a head where the RED rows fail: one test stopped at its first red and
 * never reached the singles knockout or the stored round's check.
 */
async function asSecretary(
  { page, context, baseURL }: { page: Page; context: BrowserContext; baseURL: string | undefined },
  mark: string,
  walk: (o: Awaited<ReturnType<typeof makeSecretary>>) => Promise<void>,
) {
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const o = await makeSecretary(mark);
  try {
    await context.addCookies([{ name: "ng_session", value: o.session, url: baseURL! }]);
    await walk(o);
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await drop(mark);
  }
}

/** The stored pairs knockout's Rounds & formats, with the page drawn (its own heading) before anything is read. */
async function openStoredPairs(page: Page, context: BrowserContext, baseURL: string | undefined, eventId: string) {
  await context.addCookies([{ name: "ng_active_event", value: sign(eventId), url: baseURL! }]);
  expect((await page.goto(`/stages?bust=${Date.now()}`))?.status(), "the secretary is signed in").toBe(200);
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1, name: "Rounds & formats" }).first()).toBeVisible({ timeout: 30_000 });
  return main;
}

const PHONE_ONLY = "walked at phone size, one question at a time";

test("RED TODAY · set-up: A knockout is for single players, and In pairs is never offered", async ({ page, context, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", PHONE_ONLY);
  await asSecretary({ page, context, baseURL }, `zz-pairs-ko-${testInfo.project.name}-ask`, async () => {
    await test.step("set-up: A knockout is for single players, and In pairs is never offered", async () => {
      const { questions, knockout } = await knockoutQuestions(page);
      await expect(knockout, "the knockout choice does not say it is for single players").toContainText(KNOCKOUT_WHY);
      // Four questions on a phone: what, off handicap or scratch, when, who keeps the scores. "How do players play?"
      // is not one of them (counted by hand from the ruling, not from the screen's own list).
      await expect(questions.getByText("Question 1 of 4"), "a knockout still asks how players play").toBeVisible();
      // The page has drawn its questions (the pressed choice above) before anything is said to be absent.
      await expect(questions.getByText("How do players play?", { exact: true })).toHaveCount(0);
      await expect(questions.getByRole("button", { name: /^In pairs/, includeHidden: true }), "In pairs is offered for a knockout").toHaveCount(0);

      // Every question in turn, as the phone shows them: none of them offers pairs.
      const next = questions.getByRole("button", { name: "Next" });
      for (let i = 0; i < 8 && (await next.isVisible()); i += 1) {
        await next.click();
        await expect(questions.getByRole("button", { name: /^In pairs/ })).toHaveCount(0);
      }
    });
  });
});

test("CONTROL · a singles knockout is reviewed and made exactly as before: one Bracket in Match Play", async ({ page, context, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", PHONE_ONLY);
  const mark = `zz-pairs-ko-${testInfo.project.name}-make`;
  await asSecretary({ page, context, baseURL }, mark, async (o) => {
    await test.step("review and create: singles match play, one Bracket in Match Play", async () => {
      await knockoutQuestions(page);
      await toReview(page);
      const review = page.getByRole("region", { name: "Your tournament" });
      await expect(review.getByText("Singles match play, one bracket")).toBeVisible();
      await expect(review.getByText(/Match Play, 18 holes, knockout bracket/)).toBeVisible();
      await expect(review.getByText("Four-ball match play, one bracket")).toHaveCount(0);
      const name = `${mark} Club Knockout`;
      await page.getByLabel("Tournament name").fill(name);
      await page.getByRole("button", { name: "Check the scorecard" }).click();
      await page.getByRole("button", { name: "Confirm" }).click();
      await expect(page.getByRole("heading", { name: "Ready to make the draft" })).toBeVisible();
      await page.getByRole("button", { name: "Create the draft" }).click();
      await page.waitForURL(/\/dashboard/, { timeout: 30_000 });
      await expect(page.getByText(name).first()).toBeVisible();

      const made = await prisma.event.findFirst({ where: { organizationId: o.orgId, name }, include: { stages: { orderBy: { position: "asc" } } } });
      expect(made?.status).toBe("draft");
      expect(made?.shape).toBe("knockout");
      expect(made?.stages.map((s) => [s.type, s.format])).toEqual([["Bracket Stage", "Match Play"]]);
    });
  });
});

test("CONTROL · a pairs knockout made before is not rewritten by opening its Rounds & formats", async ({ page, context, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", PHONE_ONLY);
  const mark = `zz-pairs-ko-${testInfo.project.name}-kept`;
  await asSecretary({ page, context, baseURL }, mark, async (o) => {
    await test.step("the stored round is still a Bracket in Four-Ball once its page is drawn", async () => {
      const eventId = await storedPairsKnockout(mark, o.orgId, o.email);
      await openStoredPairs(page, context, baseURL, eventId);
      const round = await prisma.stage.findFirstOrThrow({ where: { eventId }, select: { type: true, format: true } });
      expect([round.type, round.format], "the stored round was rewritten without a word").toEqual(["Bracket Stage", "Four-Ball"]);
    });
  });
});

test("RED TODAY · a pairs knockout made before is told on its round card, in the ruled words", async ({ page, context, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", PHONE_ONLY);
  const mark = `zz-pairs-ko-${testInfo.project.name}-told`;
  await asSecretary({ page, context, baseURL }, mark, async (o) => {
    await test.step("its round card says so, with the way out, and the round is not changed", async () => {
      const eventId = await storedPairsKnockout(mark, o.orgId, o.email);
      const main = await openStoredPairs(page, context, baseURL, eventId);
      await expect(main, "the round card does not tell the secretary about the pairs knockout").toContainText(PAIRS_KNOCKOUT, { timeout: 30_000 });
      await expect(main).toContainText(ON_THE_CARD);
      const round = await prisma.stage.findFirstOrThrow({ where: { eventId }, select: { type: true, format: true } });
      expect([round.type, round.format], "the stored round was rewritten without a word").toEqual(["Bracket Stage", "Four-Ball"]);
    });
  });
});
