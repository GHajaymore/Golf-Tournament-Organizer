import { test, expect } from "./coverage";
import type { Page, Response } from "@playwright/test";
import { prisma, makeClub, dropClub, makeEvent, returnCard, signIn, signInWith, sessionOf, addDays, dayIn } from "./rounds-fixture";
import { clubZoneFor } from "./club-zone";
import { live } from "./live";
import { watchPageErrors } from "./page-errors";

/**
 * TWO DESKS AND ONE TEE SHEET (QA 81.5, written before the cure, 1 Jan 2027).
 *
 * A two-round medal. Round 2 is two club-days ahead; its sheet is saved and players have not been shown it.
 *
 *   1. Desk A opens Round 2's sheet, presses Re-draw this sheet and moves the first tee to 11:00. Under her new draw the screen
 *      says the saved sheet is a draft. She does not save yet.
 *   2. Desk B opens the same sheet and publishes it as it stands. The player's phone now leads with Round 2: Group 1 · 9:30 AM.
 *   3. Desk A, whose screen still says the saved sheet is a draft, presses Save sheet.
 *
 * What must happen: A is told the sheet changed, where she pressed; the stored sheet is still the one B published, still shown;
 * and the player's phone still says 9:30 AM. On the code as it stood on 1 Jan 2027 her draft is taken: the sheet is hidden, the
 * player's time goes and every player is told a new time will follow. Publishing stamps nothing on the sheet, so the check that
 * stops two desks writing over each other saw nothing to refuse.
 *
 * The control is the same walk with nobody publishing: A's draft is saved, not shown, and the phone stays on Round 1.
 * The real rows, a Publish that lands in the middle of A's save, and a desk that knows the sheet is out and takes it back, are
 * `src/lib/__tests__/a-draft-never-hides-a-published-sheet.audit.test.ts`.
 *
 * Both desks are the club's secretary on two machines: two browser contexts, neither reloaded between its presses. The phone is
 * a third. Fixtures: `zz-two-desks` clubs, one per test and per screen size, invented names, `@example.invalid`, dropped in a
 * `finally`. What it cannot see: the push itself (the audit test counts who is sent one).
 */

const MARK = "zz-two-desks";
function markFor(projectName: string, tag: string): string {
  return `${MARK}-${projectName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${tag}`;
}
const ZONE = clubZoneFor(undefined);

const R1_TIME = "8:00 AM";
const R2_GROUP = "Group 1";
const R2_TIME = "9:30 AM";
/** Desk A's first tee, as she types it and as a sheet says it. */
const DRAFT_FIRST_TEE = "11:00";
const DRAFT_TIME = "11:00 AM";

/** The screen's own sentences, typed out. */
const DRAFT_AS_SAVED = "Saved as a draft — this is the sheet you saved.";
const DRAW_NOT_SAVED = "Saved as a draft — the draw below is new and not saved. The saved sheet is unchanged until you save this one.";
const PUBLISHED = "Published to players — this is the sheet they have.";
const CHANGED_ELSEWHERE = "The saved sheet was published while you were choosing, so players can see it now. Save yours again and they see no sheet until you publish.";

const isAction = (r: Response) => r.request().method() === "POST" && !!r.request().headers()["next-action"];

async function build(mark: string, name: string) {
  const club = await makeClub(mark);
  const today = dayIn(ZONE);
  const made = await makeEvent(club, name, {
    status: "live",
    stages: [{ playedOn: today }, { playedOn: addDays(today, 2) }],
    players: 4,
  });
  const [round1, round2] = made.stages;
  const [me, partner, other1, other2] = made.players;
  // Round 1 is today and still open: its sheet is out and my card is in, so my phone is about what I do next.
  await prisma.stage.update({
    where: { id: round1.id },
    data: {
      teeSheetPublished: true,
      teeSheet: JSON.stringify({
        savedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
        startType: "tee",
        groups: [{ name: "Group 1", startHole: 1, time: R1_TIME, playerIds: [me.id, other1.id, other2.id] }],
      }),
    },
  });
  await returnCard(made.event.id, round1.id, me.id);
  // Round 2: saved an hour ago, everybody in a group, and not shown to players.
  const saved = JSON.stringify({
    savedAt: new Date(Date.now() - 3_600_000).toISOString(),
    startType: "tee",
    groups: [
      { name: R2_GROUP, startHole: 1, time: R2_TIME, playerIds: [me.id, partner.id] },
      { name: "Group 2", startHole: 1, time: "9:40 AM", playerIds: [other1.id, other2.id] },
    ],
  });
  await prisma.stage.update({ where: { id: round2.id }, data: { teeSheetPublished: false, teeSheet: saved } });
  const user = await prisma.user.create({
    data: { email: me.email!, name: me.name, password: "x:unusable", emailVerifiedAt: new Date() },
  });
  await prisma.account.create({ data: { eventId: made.event.id, name: me.name, email: me.email!, role: "player" } });
  return { club, eventId: made.event.id, round2: round2.id, saved, player: sessionOf(user.id), partner: partner.name };
}
type Built = Awaited<ReturnType<typeof build>>;

const stored = (f: Built) => prisma.stage.findUniqueOrThrow({ where: { id: f.round2 }, select: { teeSheet: true, teeSheetPublished: true } });

/** Desk A's part before anybody else moves: she opens the saved sheet, draws it again off 11:00, and does not save. */
async function deskARedraws(a: Page, f: Built) {
  await a.goto(`/foursomes?round=${f.round2}&bust=${Date.now()}`);
  const redraw = a.getByRole("button", { name: /^Re-draw this sheet/ });
  await expect(redraw, "desk A's screen does not offer Re-draw this sheet").toBeVisible({ timeout: 30_000 });
  await expect(a.getByText(DRAFT_AS_SAVED), "desk A's screen does not say the sheet is a saved draft").toBeVisible();
  await live(redraw, "Re-draw this sheet");
  await redraw.click();
  const firstTee = a.getByLabel("First tee");
  await expect(firstTee, "Re-draw this sheet did not open the draw controls").toBeVisible({ timeout: 20_000 });
  await firstTee.fill(DRAFT_FIRST_TEE);
  await expect(a.getByText(DRAFT_TIME).first(), "desk A's new draw is not off 11:00").toBeVisible({ timeout: 20_000 });
  await expect(a.getByText(DRAW_NOT_SAVED), "desk A's screen does not say her draw is new and the saved sheet a draft").toBeVisible();
}

/** Save sheet, pressed on desk A's screen as it stands, and the club's whole answer waited for. */
async function deskASaves(a: Page) {
  const save = a.getByRole("button", { name: /^Save sheet/ });
  await expect(save, "desk A's screen has no Save sheet to press").toBeEnabled();
  const answered = a.waitForResponse(isAction, { timeout: 30_000 });
  await save.click();
  await (await answered).finished();
}

test.afterAll(async () => {
  await prisma.$disconnect();
});

test("desk B publishes the saved sheet while desk A has a new draw open: A's Save sheet is refused, and the player keeps the time they were sent", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "small-phone", "a phone and a desktop: nothing here is about a narrower one");
  test.setTimeout(180_000);
  const mark = markFor(testInfo.project.name, "published");
  const errors: string[] = [];
  const fresh = () => browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  const [deskA, deskB, phone] = [await fresh(), await fresh(), await fresh()];
  try {
    const f = await build(mark, "New Year Medal");
    await signIn(deskA, baseURL!, f.club, f.eventId);
    await signIn(deskB, baseURL!, f.club, f.eventId);
    await signInWith(phone, baseURL!, f.player, f.eventId);
    const a = await deskA.newPage();
    const b = await deskB.newPage();
    const mine = await phone.newPage();
    watchPageErrors(a, errors, "desk A");
    watchPageErrors(b, errors, "desk B");
    watchPageErrors(mine, errors, "player");

    await test.step("desk A draws Round 2 again off 11:00 and does not save", async () => {
      await deskARedraws(a, f);
    });

    await test.step("before anybody publishes, the player's phone is on Round 1 and has nothing of Round 2", async () => {
      await mine.goto(`/me?bust=${Date.now()}`);
      await expect(mine.getByRole("heading", { level: 1, name: /Round 1/ }), "the page has not drawn, or is not Round 1").toBeVisible({ timeout: 30_000 });
      const body = mine.locator("body");
      await expect(body).not.toContainText(R2_TIME);
    });

    await test.step("desk B publishes the saved sheet as it stands, and the player is shown their time", async () => {
      await b.goto(`/foursomes?round=${f.round2}&bust=${Date.now()}`);
      const publish = b.getByRole("button", { name: /^Publish this sheet/ });
      await expect(publish, "desk B's screen does not offer Publish this sheet").toBeEnabled({ timeout: 30_000 });
      await live(publish, "Publish this sheet");
      await publish.click();
      const confirm = b.getByRole("button", { name: "Publish the tee sheet", exact: true });
      await expect(confirm, "Publish this sheet did not ask").toBeVisible({ timeout: 20_000 });
      const answered = b.waitForResponse(isAction, { timeout: 30_000 });
      await confirm.click();
      await (await answered).finished();
      await expect(b.getByText(PUBLISHED), "desk B's screen does not say the sheet is published").toBeVisible({ timeout: 20_000 });
      const shown = await stored(f);
      expect(shown.teeSheetPublished, "desk B's Publish did not show the sheet").toBe(true);
      expect(shown.teeSheet, "STAGING: publishing changed the stored sheet or its stamp, so the older two-desk check answers this and the test proves nothing").toBe(f.saved);

      await mine.goto(`/me?bust=${Date.now()}`);
      await expect(mine.getByRole("heading", { level: 1 }), "the player is not on Round 2 once its sheet is out").toContainText("Round 2", { timeout: 30_000 });
      await expect(mine.getByText(`${R2_GROUP} · ${R2_TIME}`, { exact: true }), "the player was not shown Round 2's group and time").toBeVisible();
    });

    await test.step("desk A, still reading that the saved sheet is a draft, presses Save sheet: refused, and nothing is written", async () => {
      await expect(a.getByText(DRAW_NOT_SAVED), "desk A's screen changed by itself, so she is no longer reading that nobody can see the sheet").toBeVisible();
      await deskASaves(a);
      const after = await stored(f);
      expect(after.teeSheetPublished, "desk A's draft hid the sheet desk B had published").toBe(true);
      expect(after.teeSheet, "desk A's draft replaced the sheet the players were sent").toBe(f.saved);
      await expect(a.getByRole("alert").filter({ hasText: CHANGED_ELSEWHERE }), "desk A was not told, where she pressed, that the sheet had changed").toBeVisible({ timeout: 20_000 });
    });

    await test.step("the player's own screen still has the time desk B sent", async () => {
      await mine.goto(`/me?bust=${Date.now()}`);
      await expect(mine.getByRole("heading", { level: 1 }), "the player is no longer on Round 2: their time was taken away").toContainText("Round 2", { timeout: 30_000 });
      await expect(mine.getByText(`${R2_GROUP} · ${R2_TIME}`, { exact: true }), "the player's time is gone from their phone").toBeVisible();
      await expect(mine.getByText(`With ${f.partner}`, { exact: false }), "the player's partner is not the one desk B published").toBeVisible();
      const body = mine.locator("body");
      await expect(body).not.toContainText(DRAFT_TIME);
      const last = await stored(f);
      expect(last, "the stored row is not the sheet desk B published, shown").toEqual({ teeSheet: f.saved, teeSheetPublished: true });
    });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    for (const c of [deskA, deskB, phone]) await c.close().catch(() => {});
    await dropClub(mark);
  }
});

test("control: nobody publishes: desk A's draft is saved, not shown, and the player's phone stays on Round 1", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "small-phone", "a phone and a desktop: nothing here is about a narrower one");
  test.setTimeout(150_000);
  const mark = markFor(testInfo.project.name, "draft");
  const errors: string[] = [];
  const fresh = () => browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  const [deskA, phone] = [await fresh(), await fresh()];
  try {
    const f = await build(mark, "Draft Medal");
    await signIn(deskA, baseURL!, f.club, f.eventId);
    await signInWith(phone, baseURL!, f.player, f.eventId);
    const a = await deskA.newPage();
    const mine = await phone.newPage();
    watchPageErrors(a, errors, "desk A");
    watchPageErrors(mine, errors, "player");

    await deskARedraws(a, f);
    await deskASaves(a);
    await expect(a.getByText(DRAFT_AS_SAVED), "desk A's screen does not say her draw is the saved draft").toBeVisible({ timeout: 20_000 });
    const after = await stored(f);
    expect(after.teeSheetPublished, "a draft was shown to players").toBe(false);
    expect(after.teeSheet, "desk A's draw off 11:00 is not what is stored").toContain(DRAFT_TIME);
    expect(after.teeSheet, "the sheet stored is still the one she drew over").not.toBe(f.saved);

    await mine.goto(`/me?bust=${Date.now()}`);
    await expect(mine.getByRole("heading", { level: 1, name: /Round 1/ }), "the page has not drawn, or is not Round 1").toBeVisible({ timeout: 30_000 });
    const body = mine.locator("body");
    await expect(body).not.toContainText(DRAFT_TIME);
    await expect(body).not.toContainText(R2_TIME);
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    for (const c of [deskA, phone]) await c.close().catch(() => {});
    await dropClub(mark);
  }
});
