import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn } from "./rounds-fixture";
import { namesOnCard, parOnTile, scoreLit, tiles } from "./score-pad";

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
