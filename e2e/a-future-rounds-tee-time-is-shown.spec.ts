import { test, expect } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, returnCard, signInWith, sessionOf, addDays, dayIn, type Club } from "./rounds-fixture";
import { clubZoneFor } from "./club-zone";
import { watchPageErrors } from "./page-errors";

/**
 * P17 — A FUTURE ROUND'S TEE TIME IS SHOWN TO THE PLAYER WHO IS ENTERED.
 *
 * A two-round stroke medal. Round 1 is today at the club and is NOT closed; the entered player has
 * handed in all eighteen holes of it. Round 2 is two club-days ahead and its tee sheet is published.
 * The player's /me is about what they do next, so before anybody closes Round 1 it must lead with
 * Round 2: its group, its tee time and who they go off with, not Round 1's (8:00 AM, other partners).
 *
 * The control is the same event with Round 2's sheet DRAWN BUT NOT PUBLISHED (the committee may
 * shuffle a draft and sleep on it): nothing of Round 2's draw reaches the phone, and the player is
 * still on Round 1. The screen has no "not out yet" sentence for a round with no sheet; its silence
 * is what is asserted, and the heading says which round the player is on.
 *
 * The days are the club's, told: `dayIn(zone)` for the club's zone, never `new Date()` as a day.
 * Run under E2E_TZ in a zone ahead of the server to tell a club's day from the server's.
 *
 * Fixtures: `zz-p17` club, invented names, `@example.invalid`, dropped in a `finally`.
 */

const MARK = "zz-p17";
const ZONE = clubZoneFor(undefined);
/** The mutation switch: the fixture publishes Round 2's sheet. */
const PUBLISH_ROUND_2 = false;

const R1_TIME = "8:00 AM";
const R2_TIME = "9:30 AM";
const R2_GROUP = "Group 3";

let club: Club;

async function build(name: string, publishRound2: boolean) {
  const today = dayIn(ZONE);
  const made = await makeEvent(club, name, {
    status: "live",
    stages: [{ playedOn: today }, { playedOn: addDays(today, 2) }],
    players: 4,
  });
  const [round1, round2] = made.stages;
  const [me, partner, other1, other2] = made.players;
  // Round 1: sheet published, my group with two others; my card is in, the round is still open.
  await prisma.stage.update({
    where: { id: round1.id },
    data: {
      teeSheetPublished: true,
      teeSheet: JSON.stringify({
        savedAt: new Date().toISOString(),
        startType: "tee",
        groups: [{ name: "Group 1", startHole: 1, time: R1_TIME, playerIds: [me.id, other1.id, other2.id] }],
      }),
    },
  });
  await returnCard(made.event.id, round1.id, me.id);
  // Round 2: a different group, a different time and a different partner.
  await prisma.stage.update({
    where: { id: round2.id },
    data: {
      teeSheetPublished: publishRound2,
      teeSheet: JSON.stringify({
        savedAt: new Date().toISOString(),
        startType: "tee",
        groups: [{ name: R2_GROUP, startHole: 1, time: R2_TIME, playerIds: [me.id, partner.id] }],
      }),
    },
  });
  const user = await prisma.user.create({
    data: { email: me.email!, name: me.name, password: "x:unusable", emailVerifiedAt: new Date() },
  });
  await prisma.account.create({ data: { eventId: made.event.id, name: me.name, email: me.email!, role: "player" } });
  return { eventId: made.event.id, session: sessionOf(user.id), partner: partner.name };
}

test.beforeAll(async () => {
  await dropClub(MARK);
  club = await makeClub(MARK);
});

test.afterAll(async () => {
  try {
    await dropClub(MARK);
  } finally {
    await prisma.$disconnect();
  }
});

test("the entered player is shown Round 2's group and tee time while Round 1 is still open", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const f = await build("Two-day Medal", PUBLISH_ROUND_2);
  const errors: string[] = [];
  const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  try {
    await signInWith(context, baseURL!, f.session, f.eventId);
    const page = await context.newPage();
    watchPageErrors(page, errors, "player");
    // Round 1 is open, not closed: this is the claim's precondition, read from the row.
    const r1 = await prisma.stage.findFirst({ where: { eventId: f.eventId, position: 0 }, select: { closedAt: true } });
    expect(r1?.closedAt, "Round 1 was closed, so the player moving on proves nothing").toBeNull();

    await page.goto(`/me?bust=${Date.now()}`);
    await expect(page.getByRole("heading", { level: 1 }), "the player is not on Round 2").toContainText("Round 2", { timeout: 30_000 });
    await expect(page.getByText(`${R2_GROUP} · ${R2_TIME}`, { exact: true }), "Round 2's group and tee time are not on the screen").toBeVisible();
    await expect(page.getByText(`With ${f.partner}`, { exact: false }), "Round 2's partner is not named").toBeVisible();
    // Round 1's draw is not offered as the player's next.
    await expect(page.getByText(R1_TIME, { exact: false }), "Round 1's draw is shown as the player's next").toHaveCount(0);
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await context.close();
  }
});

test("control: Round 2's draft sheet (not published) reaches no phone, and the player is still on Round 1", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const f = await build("Draft Medal", false);
  const errors: string[] = [];
  const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  try {
    await signInWith(context, baseURL!, f.session, f.eventId);
    const page = await context.newPage();
    watchPageErrors(page, errors, "player");
    const r2 = await prisma.stage.findFirst({ where: { eventId: f.eventId, position: 1 }, select: { teeSheetPublished: true, teeSheet: true } });
    expect(r2?.teeSheetPublished, "the control's sheet was published").toBe(false);
    expect(r2?.teeSheet, "the control has no draft to hide, so it proves nothing").toContain(R2_TIME);

    await page.goto(`/me?bust=${Date.now()}`);
    await expect(page.getByRole("heading", { level: 1 }), "the page has not drawn, or is not Round 1").toContainText("Round 1", { timeout: 30_000 });
    const body = page.locator("body");
    await expect(body).not.toContainText(R2_TIME);
    await expect(body).not.toContainText(R2_GROUP);
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await context.close();
  }
});
