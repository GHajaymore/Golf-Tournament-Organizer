import { createHmac } from "node:crypto";
import { test, expect, type Page } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { signedInNow } from "../scripts/session-cookie.mjs";
import { pressRadio } from "./press-radio";
import { makeClub as ssMakeClub, dropClub as ssDropClub, makeEvent as ssMakeEvent, signIn as ssSignIn, signInWith as ssSignInWith, sessionOf as ssSessionOf, returnCard as ssReturnCard } from "./rounds-fixture";
import { RoundsScreen } from "./console/rounds";
import { live } from "./live";

/**
 * WHO KEEPS THE CARD, AND WHO CHECKS IT — chosen per round on Rounds & formats
 * (2026-11-04, sprint 2 part B; the owner approved it after the 18 Oct cup).
 *
 *   a new round reads   "One scorer per group · each player confirms their
 *                       card" — `scoringDefaults` for a tournament
 *   Customize           "Who keeps the card" and "End-of-round check"; the
 *                       organizer chooses Organizer only (paper cards) and
 *                       turns the check off, and both are stored
 *   a late switch       back to one scorer per group, once two players have
 *                       entered their own cards, is refused beside the choice
 *                       and the radio goes back
 *
 * Pressed as the organizer, on the round's own card. Its own club, tournament,
 * one session and invented people with @example.invalid addresses, deleted
 * afterwards.
 *
 * WHAT IT CANNOT SEE: the round-code screens that read these settings — the
 * scorer's "I'll keep score", the take-over, the other side's confirm and
 * dispute — which are phase 2's screens; their server rules are held by
 * `a-group-has-one-scorer.audit.test.ts` and
 * `a-disputed-result-stays-off-the-board.audit.test.ts` until then.
 */

test.describe.configure({ mode: "serial" });

const prisma = new PrismaClient();
const MARK = "zz-stages-scoring-setup";
const ids = { org: "", event: "", stage: "", users: [] as string[], players: [] as string[] };
const secret = process.env.AUTH_SECRET ?? "dev-secret";
const sign = (v: string) => `${v}.${createHmac("sha256", secret).update(v).digest("base64url")}`;
let organizerCookie = "";

test.beforeAll(async () => {
  const org = await prisma.organization.create({ data: { name: `${MARK} club`, kind: "club" } });
  ids.org = org.id;
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${MARK} Autumn Medal`,
      status: "draft",
      shape: "single",
      format: "stroke",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${MARK}-${Date.now()}`,
      customPars: JSON.stringify(new Array(18).fill(4)),
      scoreEntryBy: "players",
    },
  });
  ids.event = event.id;
  // As a new round is made (`scoringDefaults("single")`).
  const stage = await prisma.stage.create({
    data: {
      eventId: event.id,
      position: 0,
      type: "Stroke Play Round",
      format: "Individual Stroke Play",
      description: "Zz Saturday medal",
      holes: 18,
      scoringBasis: "gross",
      scoreKeeping: "group",
      endCheck: "on",
    },
  });
  ids.stage = stage.id;
  for (const [i, name] of ["Zz Ailsa", "Zz Bram"].entries()) {
    const p = await prisma.player.create({
      data: { eventId: event.id, name, email: `${MARK}-${i}@example.invalid`, status: "confirmed", seed: i + 1, handicap: 0 },
    });
    ids.players.push(p.id);
  }
  const organizer = await prisma.user.create({ data: { email: `${MARK}-organizer@example.invalid`, name: "Zz Organizer", password: "x:unusable" } });
  await prisma.account.create({ data: { eventId: event.id, email: organizer.email, name: "Zz Organizer", role: "admin" } });
  ids.users = [organizer.id];
  organizerCookie = sign(signedInNow(organizer.id));
});

test.afterAll(async () => {
  try {
    if (ids.event) await prisma.event.deleteMany({ where: { id: ids.event } });
    if (ids.users.length) await prisma.user.deleteMany({ where: { id: { in: ids.users } } });
    if (ids.org) await prisma.organization.deleteMany({ where: { id: ids.org } });
  } finally {
    await prisma.$disconnect();
  }
});

async function signIn(page: Page, baseURL: string) {
  await page.context().clearCookies();
  await page.context().addCookies([
    { name: "ng_session", value: organizerCookie, url: baseURL },
    { name: "ng_active_event", value: sign(ids.event), url: baseURL },
  ]);
}

/** The round's card on Rounds & formats, opened, with "Customize this round" open. */
async function roundCard(page: Page) {
  await page.goto(`/stages?bust=${Date.now()}`);
  // By the heading the card draws ("Round 1 · Stroke Play Round"; the
  // tournament has one round): a round's
  // description sits behind the format's ⓘ, not on the card, so the first
  // draft's filter on it matched nothing and waited out the test.
  const card = page
    .locator("div.card")
    .filter({ hasText: /Round 1\b/ })
    .filter({ has: page.getByRole("button", { name: /^Customize this round/ }) })
    .last();
  await expect(card, "Rounds & formats has no card for Round 1").toBeVisible({ timeout: 20_000 });
  const head = card.locator("button[aria-expanded]").first();
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
  const customize = card.getByRole("button", { name: /^Customize this round/ });
  if ((await customize.getAttribute("aria-expanded")) !== "true") await customize.click();
  const scoring = card.getByTestId(`round-scoring-${ids.stage}`);
  await expect(scoring).toBeVisible({ timeout: 20_000 });
  return { card, scoring };
}

const stored = async () =>
  prisma.stage.findUniqueOrThrow({ where: { id: ids.stage }, select: { scoreKeeping: true, endCheck: true } });

test("the organizer says who keeps score on a round, and a late switch to one scorer is refused", async ({ page, baseURL }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "organizer");
  await signIn(page, baseURL!);

  await test.step("a new round reads one scorer per group, with each player confirming their card", async () => {
    const { scoring } = await roundCard(page);
    await expect(scoring).toContainText("One scorer per group · each player confirms their card");
  });

  await test.step("behind Customize: organizer only, and the check off — both stored", async () => {
    const { scoring } = await roundCard(page);
    await scoring.getByRole("button", { name: "Customize who keeps score" }).click();
    await expect(scoring.getByRole("radio", { name: "One scorer per group" })).toBeChecked();
    await pressRadio(scoring.getByRole("radio", { name: "Organizer only (paper cards)" }));
    await expect.poll(async () => (await stored()).scoreKeeping, { timeout: 15_000, message: "who keeps the card was not saved" }).toBe("organizer");
    await expect(scoring.getByRole("radio", { name: "Each player confirms their own card" })).toBeChecked();
    await pressRadio(scoring.getByRole("radio", { name: "Off", exact: true }));
    await expect.poll(async () => (await stored()).endCheck, { timeout: 15_000, message: "the end-of-round check was not saved" }).toBe("off");
    // Kept after a reload, and said on the one line.
    const again = await roundCard(page);
    await expect(again.scoring).toContainText("Organizer only (paper cards) · no end-of-round check");
  });

  await test.step("once two players have entered their own cards, one scorer per group is refused", async () => {
    await prisma.stage.update({ where: { id: ids.stage }, data: { scoreKeeping: "each" } });
    for (const playerId of ids.players) {
      await prisma.scorecard.create({
        data: { eventId: ids.event, stageId: ids.stage, playerId, strokes: JSON.stringify([4, 4, ...new Array(16).fill(null)]) },
      });
    }
    const { scoring } = await roundCard(page);
    await scoring.getByRole("button", { name: "Customize who keeps score" }).click();
    // A click, not check(): the screen puts the choice back when it is refused.
    await scoring.getByRole("radio", { name: "One scorer per group" }).click();
    await expect(scoring.getByRole("alert")).toContainText("already entered their own scores");
    await expect(scoring.getByRole("radio", { name: "Each player enters their own" })).toBeChecked();
    expect((await stored()).scoreKeeping).toBe("each");
  });

  expect(errors).toEqual([]);
});

// RD-08: today's Scoring tile and each round's own keeping, in the one "Who scores" line under Customize.
test.describe("@redesign", () => {
  test("the event's scoring is said once, and a round's own keeping is chosen under it", async ({ page, context, baseURL }, testInfo) => {
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = `zz-sss-redesign-${testInfo.project.name}`;
    const club = await ssMakeClub(mark);
    try {
      const { event } = await ssMakeEvent(club, "Scoring Medal", { stages: [{}, {}], event: { playerAccess: "both", scoreEntryBy: "players" } });
      await ssSignIn(context, baseURL!, club, event.id);
      const screen = new RoundsScreen(page);
      await screen.open();
      const tile = await screen.scoringTile();
      await expect(tile).toContainText("Can players enter scores?");
      await expect(tile).toContainText("Who keeps the card");
      await expect(page.locator("[data-scoring-tile]"), "the tile is drawn once, not once a round").toHaveCount(1);
      const line = screen.editorOf(screen.row("who-scores"));
      // Several rounds, one set of answers: the round is chosen, never assumed to be the first.
      const which = line.getByLabel("Which round?");
      await live(which);
      await which.selectOption((await prisma.stage.findFirstOrThrow({ where: { eventId: event.id, position: 0 } })).id);
      const customize = line.getByRole("button", { name: "Customize who keeps score" });
      await expect(customize).toBeVisible();

      // PRESSED, as the organizer would: choose Organizer only on Round 1, see it stored, and see the tile's line change.
      const stageId = (await prisma.stage.findFirstOrThrow({ where: { eventId: event.id, position: 0 } })).id;
      const keeping = async () => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId } })).scoreKeeping;
      expect(await keeping(), "the round already keeps its own rule").not.toBe("organizer");
      await expect(tile.locator("[data-scoring-exceptions]"), "CONTROL: a round differs before the press").toHaveCount(0);
      await customize.click();
      await line.getByRole("radio", { name: "Organizer only (paper cards)" }).click();
      await expect.poll(keeping, { timeout: 15_000, message: "who keeps the card was not saved" }).toBe("organizer");
      await expect(tile.locator("[data-scoring-exceptions]"), "the tile does not name the round that differs").toContainText("Round 1: This round only");
      // Looked at again: Round 1 is still the one that differs after a reload.
      await screen.reload();
      await expect((await screen.scoringTile()).locator("[data-scoring-exceptions]"), "the tile forgot the round that differs after a reload").toContainText("Round 1: This round only");
      expect(await keeping(), "the choice did not survive a reload").toBe("organizer");
    } finally {
      await ssDropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  // R4c: the Scoring tile's Change presses setEventScoreKeeping. PRESSED as the organizer, then reloaded; a round holding a card
  // (a fixture, not the thing under test) stays and says so; an assistant is not offered the press.
  test("the organizer changes who keeps the card for the event: the rounds that followed move, a round with a card says 'This round only'", async ({ page, context, baseURL }, testInfo) => {
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = `zz-sss-event-${testInfo.project.name}`;
    const club = await ssMakeClub(mark);
    try {
      // The event's answer and every round start as one scorer per group; Round 3 holds a card.
      const { event, stages, players } = await ssMakeEvent(club, "Event Answer Medal", {
        stages: [{}, {}, {}],
        players: 4,
        event: { playerAccess: "both", scoreEntryBy: "players", scoreKeeping: "group" },
      });
      await prisma.stage.updateMany({ where: { eventId: event.id }, data: { scoreKeeping: "group" } });
      await ssReturnCard(event.id, stages[2].id, players[0].id);
      await ssSignIn(context, baseURL!, club, event.id);
      const screen = new RoundsScreen(page);
      const keepingOf = async (id: string) => (await prisma.stage.findUniqueOrThrow({ where: { id } })).scoreKeeping;
      await screen.open();
      const tile = await screen.scoringTile();
      await expect(tile.locator("[data-scoring-answer]")).toContainText("One scorer per group");
      await expect(tile, "no round is apart yet").not.toContainText("This round only");

      await tile.getByRole("button", { name: "Change who keeps the card" }).click();
      await pressRadio(tile.getByRole("radio", { name: "Each player enters their own" }));
      await tile.getByRole("button", { name: "Save" }).click();

      // Said where the press was: the round that stayed, and why.
      await expect(tile.locator("[data-scoring-stayed]")).toContainText("Round 3 stays as it was");
      await expect(tile.locator("[data-scoring-stayed]")).toContainText("it already has scores");
      await expect.poll(() => keepingOf(stages[0].id), { timeout: 15_000, message: "Round 1 followed the event and was not moved" }).toBe("each");
      expect(await keepingOf(stages[1].id), "Round 2 followed the event").toBe("each");
      expect(await keepingOf(stages[2].id), "the round with a card keeps its own").toBe("group");
      expect((await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).scoreKeeping, "the event's answer was not saved").toBe("each");

      await screen.reload();
      const again = await screen.scoringTile();
      await expect(again.locator("[data-scoring-answer]")).toContainText("Each player enters their own");
      await expect(again.locator("[data-scoring-exceptions] li")).toHaveCount(1);
      await expect(again.locator("[data-scoring-exceptions]")).toContainText("Round 3: This round only");

    } finally {
      await ssDropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  // N2: an event that never said, whose rounds were all set alike on the old screen. The tile calls them the answer; the press moves them.
  test("an event that never said its answer, over rounds that all agree, moves every round and names none as staying", async ({ page, context, baseURL }, testInfo) => {
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = `zz-sss-unsaid-${testInfo.project.name}`;
    const club = await ssMakeClub(mark);
    try {
      const { event, stages } = await ssMakeEvent(club, "Unsaid Medal", { stages: [{}, {}, {}], players: 4, event: { playerAccess: "both", scoreEntryBy: "players", scoreKeeping: "" } });
      await prisma.stage.updateMany({ where: { eventId: event.id }, data: { scoreKeeping: "each" } });
      await ssSignIn(context, baseURL!, club, event.id);
      const screen = new RoundsScreen(page);
      await screen.open();
      const tile = await screen.scoringTile();
      await expect(tile.locator("[data-scoring-answer]")).toContainText("Each player enters their own, every round");
      await tile.getByRole("button", { name: "Change who keeps the card" }).click();
      await pressRadio(tile.getByRole("radio", { name: "Organizer only (paper cards)" }));
      await tile.getByRole("button", { name: "Save" }).click();
      for (const st of stages) {
        await expect.poll(async () => (await prisma.stage.findUniqueOrThrow({ where: { id: st.id } })).scoreKeeping, { timeout: 15_000, message: "a round that agreed with the tile did not move" }).toBe("organizer");
      }
      await expect(tile.locator("[data-scoring-stayed]"), "no round stayed, so none is named").toHaveCount(0);
      await screen.reload();
      await expect((await screen.scoringTile()).locator("[data-scoring-answer]")).toContainText("Organizer only (paper cards), every round");
    } finally {
      await ssDropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("an assistant reads the event's answer and is not offered the press", async ({ page, context, baseURL }, testInfo) => {
    const errors: string[] = [];
    watchPageErrors(page, errors, "assistant");
    const mark = `zz-sss-assistant-${testInfo.project.name}`;
    const club = await ssMakeClub(mark);
    try {
      const { event } = await ssMakeEvent(club, "Assistant Medal", { stages: [{}, {}], players: 4, event: { playerAccess: "both", scoreEntryBy: "players", scoreKeeping: "group" } });
      await prisma.stage.updateMany({ where: { eventId: event.id }, data: { scoreKeeping: "group" } });
      const email = `${mark}-assistant@example.invalid`;
      const user = await prisma.user.create({ data: { email, name: "Zz Assistant", password: "x:unusable", emailVerifiedAt: new Date() } });
      await prisma.account.create({ data: { eventId: event.id, name: "Zz Assistant", email, role: "assistant" } });
      await ssSignInWith(context, baseURL!, ssSessionOf(user.id), event.id);
      const screen = new RoundsScreen(page);
      await screen.open();
      const tile = await screen.scoringTile();
      await expect(tile.locator("[data-scoring-answer]")).toContainText("One scorer per group");
      await expect(tile.getByRole("button", { name: "Change who keeps the card" }), "the press is the organizer's").toHaveCount(0);
    } finally {
      await ssDropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
