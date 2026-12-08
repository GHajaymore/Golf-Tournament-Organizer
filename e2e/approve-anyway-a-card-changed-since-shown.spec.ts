import { createHmac } from "node:crypto";
import { test, expect, type Page } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { signedInNow } from "../scripts/session-cookie.mjs";

/**
 * APPROVE ANYWAY APPROVES THE CARD THE SCREEN SHOWED (FA4c, 8 Dec 2026; QA gate on #1581).
 *
 * FA4b made `approveScorecard` approve only the card it read AT THE PRESS. The window before that stayed open: the
 * secretary opens Score entry, a player saves new numbers from their phone, and the secretary — looking at the card
 * as it was — presses Approve anyway. The new numbers were accepted unseen. Now the panel sends the card it showed
 * (`ShownCard`: the strokes' revision and the status), and a card that changed is refused with its holes as they are
 * now, where the press was; pressing again approves the card the refusal said.
 *
 * The player's save is made in the database between the page drawing and the press: what a phone's save does to the
 * row, without a second browser. Light: one page, two invented players, its own club, deleted afterwards.
 */

test.describe.configure({ mode: "serial" });

const prisma = new PrismaClient();
const MARK = "zz-approve-anyway-shown";
const ids = { org: "", event: "", stage: "", late: "", ready: "", users: [] as string[] };
const secret = process.env.AUTH_SECRET ?? "dev-secret";
const sign = (v: string) => `${v}.${createHmac("sha256", secret).update(v).digest("base64url")}`;
let organizerCookie = "";
/** Read from the round the fixture made, never assumed. */
let roundHoles = 0;
let pars: number[] = [];

test.beforeAll(async () => {
  const org = await prisma.organization.create({ data: { name: `${MARK} society`, kind: "society" } });
  ids.org = org.id;
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${MARK} Monthly Medal`,
      status: "live",
      shape: "single",
      format: "stroke",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${MARK}-${Date.now()}`,
      customPars: JSON.stringify(new Array(18).fill(4)),
      customYards: JSON.stringify(new Array(18).fill(380)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      scoreEntryBy: "players",
      scoreEntryWindow: "during",
    },
  });
  ids.event = event.id;
  pars = JSON.parse(event.customPars) as number[];
  const stage = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" },
  });
  ids.stage = stage.id;
  roundHoles = stage.holes;
  const person = (name: string, i: number) =>
    prisma.player.create({
      data: { eventId: event.id, name, email: `${MARK}-${i}@example.invalid`, status: "confirmed", seed: i + 1, handicap: 0 },
    });
  // One card under Needs attention (returned, not yet certified), one clean: the panel draws both lists.
  ids.late = (await person("Zz Ottilie Late", 0)).id;
  ids.ready = (await person("Zz Piet Ready", 1)).id;
  const level = JSON.stringify(pars.slice(0, roundHoles));
  await prisma.scorecard.create({ data: { eventId: event.id, stageId: stage.id, playerId: ids.late, strokes: level, status: "entered" } });
  await prisma.scorecard.create({
    data: { eventId: event.id, stageId: stage.id, playerId: ids.ready, strokes: level, status: "certified", certifiedBy: "Zz Piet Ready", certifiedAt: new Date() },
  });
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

const lateCard = () => prisma.scorecard.findFirstOrThrow({ where: { stageId: ids.stage, playerId: ids.late }, select: { status: true, strokes: true, approvedBy: true } });

test("a card saved after the screen showed it is not approved unseen; the refusal says it, and the next press approves it", async ({ page, baseURL }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "organizer");
  await signIn(page, baseURL!);

  // Text, not a role's name: the press is read for hydration below (`e2e/firefox-two-worlds.ts`).
  const anyway = page.locator("button", { hasText: "Approve anyway" });
  const refusal = page.getByText("This card changed after your screen showed it, so it was not approved.");
  // A player's new numbers: a bogey on the fourth.
  const saved = pars.slice(0, roundHoles).map((p, i) => (i === 3 ? p + 1 : p));

  await test.step("the secretary opens Score entry: Zz Ottilie Late's card waits under Needs attention", async () => {
    await page.goto(`/entry?round=${encodeURIComponent(ids.stage)}&bust=${Date.now()}`);
    await expect(page.getByText("Approve this round", { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(anyway, "one card under Needs attention").toHaveCount(1, { timeout: 20_000 });
    await expect(anyway).toBeEnabled();
    // Live before the press, or the press is lost to a page that has not woken (the step then fails, never passes).
    await expect
      .poll(() => anyway.evaluate((el) => Object.keys(el).some((k) => k.startsWith("__reactProps"))), { timeout: 20_000, message: "the panel never came alive" })
      .toBe(true);
  });

  await test.step("the player saves new numbers from their phone, after the screen drew the card", async () => {
    await prisma.scorecard.updateMany({ where: { stageId: ids.stage, playerId: ids.late }, data: { strokes: JSON.stringify(saved) } });
    expect((await lateCard()).strokes, "CONTROL: the save is on the row").toBe(JSON.stringify(saved));
  });

  await test.step("Approve anyway is refused where the press was, saying the card as it is now", async () => {
    await anyway.click();
    await expect(refusal).toBeVisible({ timeout: 20_000 });
    const total = saved.reduce((a, b) => a + b, 0);
    await expect(page.getByText(`It now reads ${saved.join(" ")} (total ${total}), not certified yet.`)).toBeVisible();
    const card = await lateCard();
    expect(card.status, "the new numbers were approved unseen").toBe("entered");
    expect(card.approvedBy).toBe("");
  });

  await test.step("pressed again, the card the refusal said is approved", async () => {
    await anyway.click();
    await expect(page.getByText("Approved Zz Ottilie Late's card individually.")).toBeVisible({ timeout: 20_000 });
    await expect.poll(async () => (await lateCard()).status, { timeout: 15_000, message: "the second press did not approve it" }).toBe("approved");
    const card = await lateCard();
    expect(card.strokes, "approved as the refusal said it").toBe(JSON.stringify(saved));
    expect(card.approvedBy).toBe(`${MARK}-organizer@example.invalid`);
    await expect(refusal).toHaveCount(0);
  });

  expect(errors).toEqual([]);
});
