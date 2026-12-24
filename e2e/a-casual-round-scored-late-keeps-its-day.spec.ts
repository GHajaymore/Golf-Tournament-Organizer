import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn } from "./rounds-fixture";
import { namesOnCard, parOnTile, scoreLit, tileOf, tiles } from "./score-pad";

/** The card queue's retry interval, `RETRY_EVERY_MS` in `src/lib/domain/pending-card.ts` (that module reads "@/" paths, which a spec cannot). */
const RETRY_EVERY_MS = 15_000;

/**
 * P2, HARD CASE WRITTEN BEFORE THE CURE: A CASUAL ROUND BEING SCORED IS NOT ABOUT TO BE DELETED.
 * Expected RED on main (ba8eab5c9).
 *
 * The rule: a casual round is still there for a full day after its last score, however long the round took.
 * A Sunday four-ball on the free plan, set up a day and five minutes ago — the evening before, or a round that
 * ran long — is still being played. Its host's screen says "Being deleted soon" (its day from set-up is over,
 * and on the free plan it cannot be kept). The host scores the first hole for both players on the phone, the
 * card saves itself, and the round now has a full day ahead of it: after a reload the screen must no longer say
 * it is being deleted soon. Today it does, because the day still runs from set-up — and the next sweep deletes
 * it with the round half played (`a-casual-round-is-kept-while-it-is-scored.audit.test.ts` holds the deletion
 * itself, in both orders, against real rows).
 *
 * The words that replace "Deleted after a day" once the rule changes are not pinned here (question 2 to the Golf
 * Product Lead): only that "Being deleted soon" is gone.
 *
 * WHAT IT CANNOT SEE: the sweep (it runs unattended, and the e2e server holds no cron secret).
 */

test("a free casual round past its first day, scored now, no longer tells its host it is being deleted soon", async ({ page, context, baseURL }, testInfo) => {
  // A phone's walk: a desktop opens score entry on the full grid, and a round at the course is not scored from one.
  test.skip(testInfo.project.name !== "phone", "scored on a phone, hole by hole");
  test.setTimeout(150_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "host");
  const mark = `zz-removal-admin-late-${testInfo.project.name}`;
  try {
    const club = await makeClub(mark, { plan: "free", planTermsApply: true });
    await prisma.organization.update({ where: { id: club.orgId }, data: { kind: "personal" } });
    const host = await prisma.user.findUniqueOrThrow({ where: { id: club.userId } });
    const { event, stages, players } = await makeEvent(club, "Sunday Fourball", {
      status: "live",
      stages: [{ format: "Stroke Play", scoringBasis: "gross" }],
      players: 2,
      // Set up 24 hours and five minutes ago: its day from set-up is over, and the sweep has not run yet.
      event: { shape: "match", expiresAt: new Date(Date.now() - 5 * 60_000) },
    });
    // The host plays in it too, under their own address.
    await prisma.player.update({ where: { id: players[0].id }, data: { email: host.email, name: host.name } });
    await signIn(context, baseURL!, club, event.id);

    await page.goto(`/entry?bust=${Date.now()}`);
    await expect(tiles(page).first(), "the hole-by-hole card did not open").toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Being deleted soon").first(), "PRECONDITION: the round past its day does not say it is being deleted soon").toBeVisible();

    // Hole 1, both players at par, one tap each; the card saves itself after the last tap.
    const names = await namesOnCard(page);
    expect(names.length, "PRECONDITION: the card does not hold both players").toBe(2);
    await scoreLit(page, names[0], 1, await parOnTile(page, names[0], 1));
    const saved = page.waitForResponse(
      (r) => r.request().method() === "POST" && "next-action" in r.request().headers() && (r.request().postData() ?? "").includes(stages[0].id),
      { timeout: 30_000 },
    );
    await scoreLit(page, names[1], 1, await parOnTile(page, names[1], 1));
    await saved;
    await expect(page.getByText(/\bSaved\b/).first(), "the card did not say it was saved").toBeVisible({ timeout: 30_000 });
    await expect.poll(() => prisma.scorecard.count({ where: { eventId: event.id } }), { message: "the host's first hole was not kept" }).toBe(2);

    await page.goto(`/entry?bust=${Date.now()}`);
    await expect(page.getByRole("button", { name: /^Hole 1, complete/ }), "the card did not come back with its first hole").toBeVisible({ timeout: 30_000 });
    await expect(
      page.getByText("Being deleted soon"),
      "a casual round scored a moment ago still tells its host it is being deleted soon: its day still runs from when it was set up",
    ).toHaveCount(0);
    expect(await prisma.event.count({ where: { id: event.id } }), "the round is gone").toBe(1);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * P2-S2 (the Golf Product Lead's ruling, 22 Dec 2026, question 3). Expected RED on main.
 *
 * The host's phone has the card open; the sweep deletes the round under it (here the fixture's row is deleted
 * directly, as the sweep's delete would leave it: the e2e server holds no cron secret). The host taps hole 1 for
 * both players and the card sends itself. The club keeps nothing and does not bring the round back; the PHONE keeps
 * the score, and says so, finally:
 *
 *   heading  "This round was deleted."
 *   line     "Nobody had scored on it for a day, so it was removed before this score arrived. Nothing was saved.
 *             Your scores stay on this phone until you press Done."
 *   button   Done — clears the phone's copy. No retry, no "Saved", no general error.
 *
 * After a reload the tapped scores are still shown with the words; no second request is sent while the page waits
 * longer than the card's retry interval (`RETRY_EVERY_MS`); Done clears the phone's copy (nothing in the browser's
 * store names the round any more). Today the save throws, and the card says it was not saved and keeps trying.
 */
test("a score that reaches a casual round already deleted is kept on the phone, said so in words, and cleared by Done", async ({ page, context, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "scored on a phone, hole by hole");
  test.setTimeout(150_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "host");
  const mark = `zz-removal-admin-swept-${testInfo.project.name}`;
  const HEADING = "This round was deleted.";
  const LINE =
    "Nobody had scored on it for a day, so it was removed before this score arrived. Nothing was saved. Your scores stay on this phone until you press Done.";
  try {
    const club = await makeClub(mark, { plan: "free", planTermsApply: true });
    await prisma.organization.update({ where: { id: club.orgId }, data: { kind: "personal" } });
    const host = await prisma.user.findUniqueOrThrow({ where: { id: club.userId } });
    const { event, stages, players } = await makeEvent(club, "Saturday Fourball", {
      status: "live",
      stages: [{ format: "Stroke Play", scoringBasis: "gross" }],
      players: 2,
      // Its day is nearly over, and nobody has scored: the sweep's next pass takes it.
      event: { shape: "match", expiresAt: new Date(Date.now() + 5 * 60_000) },
    });
    await prisma.player.update({ where: { id: players[0].id }, data: { email: host.email, name: host.name } });
    await signIn(context, baseURL!, club, event.id);

    await page.goto(`/entry?bust=${Date.now()}`);
    await expect(tiles(page).first(), "the hole-by-hole card did not open").toBeVisible({ timeout: 30_000 });
    const names = await namesOnCard(page);
    expect(names.length, "PRECONDITION: the card does not hold both players").toBe(2);
    const pars = [await parOnTile(page, names[0], 1), await parOnTile(page, names[1], 1)];

    // The sweep takes the round while the card is open on the phone.
    await prisma.event.delete({ where: { id: event.id } });
    expect(await prisma.event.count({ where: { id: event.id } }), "PRECONDITION: the round is still there").toBe(0);

    const sends: string[] = [];
    page.on("request", (q) => {
      if (q.method() === "POST" && "next-action" in q.headers() && (q.postData() ?? "").includes(stages[0].id)) sends.push(q.url());
    });
    await scoreLit(page, names[0], 1, pars[0]);
    const answered = page.waitForResponse(
      (r) => r.request().method() === "POST" && "next-action" in r.request().headers() && (r.request().postData() ?? "").includes(stages[0].id),
      { timeout: 30_000 },
    );
    await scoreLit(page, names[1], 1, pars[1]);
    await answered;

    const main = page.getByRole("main");
    await expect(main.getByText(HEADING).first(), "the card does not say the round was deleted").toBeVisible({ timeout: 30_000 });
    await expect(main.getByText(LINE).first(), "the card does not say what happened to the score, in the pad's words").toBeVisible();
    await expect(main.getByText(/\bSaved\b/), "a score for a deleted round is called Saved").toHaveCount(0);

    // Longer than the card's retry interval: the answer was final, so nothing is sent again.
    const sentBefore = sends.length;
    await page.waitForTimeout(RETRY_EVERY_MS + 5_000);
    expect(sends.length, "the phone sent the score for a deleted round again").toBe(sentBefore);

    await page.goto(`/entry?bust=${Date.now()}`);
    await expect(main.getByText(HEADING).first(), "after a reload the phone no longer says the round was deleted").toBeVisible({ timeout: 30_000 });
    for (const [i, name] of names.entries()) {
      await expect(tileOf(page, name, 1), `after a reload ${name}'s tapped score is no longer shown`).toHaveAttribute("aria-label", new RegExp(`: ${pars[i]}\\b`));
    }
    expect(await prisma.scorecard.count({ where: { stageId: stages[0].id } }), "a card was written for a round that is gone").toBe(0);
    expect(await prisma.event.count({ where: { id: event.id } }), "the late score brought the round back").toBe(0);

    const done = main.getByRole("button", { name: "Done", exact: true });
    await expect(done, "the card offers no Done").toBeVisible();
    await done.click();
    await expect(main.getByText(HEADING), "Done did not put the deleted round's card away").toHaveCount(0, { timeout: 15_000 });
    const kept = await page.evaluate((stageId) => Object.keys(window.localStorage).filter((k) => k.includes(stageId)), stages[0].id);
    expect(kept, "Done left the deleted round's scores in the phone's store").toEqual([]);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
