import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn, addDays, dayIn, CARD_PARS } from "./rounds-fixture";
import { pressComplete } from "./end-early";
import { golfBeganOn, closesAtFrom } from "../src/lib/domain/close-terms";
import { formatDay } from "../src/lib/domain/locale";

/**
 * P1, HARD CASE WRITTEN BEFORE THE CURE: A FREE CLUB FAR WEST OF LONDON IS TOLD THE DAY ITS TOURNAMENT
 * CLOSES ON ITS OWN CALENDAR. Expected RED on main (ba8eab5c9).
 *
 * The secretary of a club in Pago Pago (UTC-11) on the free plan's terms opens Event home for a tournament
 * whose first round was three days ago. The terms: it is deleted 14 days after its first round, and the days
 * are the club's (`docs/claude/club-clock.md`). So the status card's warning must name the club's day 14 days
 * after the first round, the day it actually goes: "If nobody completes it, it closes on <that day> and is
 * deleted then." Today it names the day BEFORE, because the clock was counted from midnight in London and the
 * sweep then deletes it during the club's fourteenth day (`a-free-event-keeps-its-last-day.audit.test.ts`
 * holds the deletion itself against real rows).
 *
 * NO BUTTON REMOVES IT: the daily sweep does, unattended, and a browser cannot run it (the e2e server holds no
 * cron secret). So the clock is stamped here as the sweep stamps it, with the app's own two functions
 * (`stampParClocks` calls `golfBeganOn` and `closesAtFrom`); the cure hands the stamp the club's zone,
 * this line hands it the zone too. What the browser proves is what the club is TOLD.
 *
 * WHAT IT CANNOT SEE: the deletion, and a club east of London (the audit controls hold both).
 */

const ZONE = "Pacific/Pago_Pago";
const LOCALE = "en-GB";

test("a free club in Pago Pago is told its tournament closes fourteen of its own days after the first round, not thirteen", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `zz-removal-admin-closes-${testInfo.project.name}`;
  try {
    const club = await makeClub(mark, { plan: "free", planTermsApply: true, timeZone: ZONE });
    await prisma.organization.update({ where: { id: club.orgId }, data: { locale: LOCALE } });
    const first = addDays(dayIn(ZONE), -3);
    const { event } = await makeEvent(club, "Spring Stableford", { status: "live", stages: [{ playedOn: first }], players: 4 });
    const began = golfBeganOn([first], null, ZONE, new Date());
    expect(began, "PRECONDITION: the first round's day has not come, so no clock would be stamped").not.toBeNull();
    await prisma.event.update({ where: { id: event.id }, data: { closesAt: closesAtFrom(began!, ZONE) } });

    await signIn(context, baseURL!, club, event.id);
    await page.goto(`/dashboard?bust=${Date.now()}`);
    const warning = page.getByRole("note").filter({ hasText: "If nobody completes it, it closes on" });
    await expect(warning, "Event home does not warn a free club that its tournament closes on its own").toBeVisible({ timeout: 30_000 });

    // Worked by hand: the club's own day, fourteen days on from the first round's.
    const due = formatDay(addDays(first, 14), LOCALE);
    const dayEarly = formatDay(addDays(first, 13), LOCALE);
    await expect(
      warning,
      `a club in Pago Pago whose first round was ${formatDay(first, LOCALE)} is told it closes on ${dayEarly}, the club's thirteenth day after it, not ${due}`,
    ).toContainText(`it closes on ${due} and is deleted then`);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * P1-S2 (the Golf Product Lead's ruling, 22 Dec 2026, question 1). Expected RED on main.
 *
 * The same club in Pago Pago completes a one-round medal from Event home, as its secretary does at prize-giving:
 * Make results final, then the same words on the free plan's notice. Completed on the club's day C, it is kept read-only
 * through the whole of C+15 and deleted on C+16, and Event home names that day: "Completed and read-only.
 * Deleted on <C+16>." C is read from the stored moment of completion on the club's calendar, so a run that
 * crosses the club's midnight still asks the right day. Today the card says "Completed. Kept read-only until
 * <the club's day of the press + 15 x 24 hours>, then deleted." — the wrong words and, in the evening west of
 * London, the wrong day.
 */
test("a free club in Pago Pago completes its medal and is told the day it is deleted: sixteen of its own days on", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `zz-removal-admin-completed-${testInfo.project.name}`;
  try {
    const club = await makeClub(mark, { plan: "free", planTermsApply: true, timeZone: ZONE });
    await prisma.organization.update({ where: { id: club.orgId }, data: { locale: LOCALE } });
    const { event, stages, players } = await makeEvent(club, "Autumn Medal", { status: "live", stages: [{}], players: 1 });
    await prisma.account.create({ data: { eventId: event.id, email: `${mark}-secretary@example.invalid`, name: "Rowan Secretary", role: "admin" } });
    // The round's one card is in, certified and approved: play is over and Complete is the job.
    await prisma.scorecard.create({
      data: {
        eventId: event.id, stageId: stages[0].id, playerId: players[0].id, strokes: JSON.stringify(CARD_PARS), status: "approved",
        certifiedBy: "zz", certifiedAt: new Date(), approvedBy: "zz", approvedAt: new Date(),
      },
    });

    await signIn(context, baseURL!, club, event.id);
    await page.goto(`/dashboard?bust=${Date.now()}`);
    await pressComplete(page);
    const notice = page.getByRole("alertdialog").filter({ hasText: "deleted for good" });
    const completeIt = notice.getByRole("button", { name: /^(Make results final|Complete anyway|Complete it)$/ });
    await expect(completeIt, "the free plan's notice did not come before completing").toBeVisible({ timeout: 15_000 });
    await completeIt.click();
    const stored = () => prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { status: true, completedAt: true } });
    await expect.poll(async () => (await stored()).status, { timeout: 20_000, message: "the yes to the notice did not complete the medal" }).toBe("completed");

    // Worked by hand: the club's day of completion, sixteen of its days on.
    const completedOn = dayIn(ZONE, (await stored()).completedAt!);
    const deletedOn = formatDay(addDays(completedOn, 16), LOCALE);
    await page.goto(`/dashboard?bust=${Date.now()}`);
    const note = page.getByRole("note").filter({ hasText: "read-only" }).first();
    await expect(note, "Event home does not say what happens to a completed free tournament").toBeVisible({ timeout: 30_000 });
    await expect(
      note,
      `a medal completed on ${formatDay(completedOn, LOCALE)} in Pago Pago is not told it is deleted on ${deletedOn}, the club's sixteenth day after`,
    ).toContainText(`Completed and read-only. Deleted on ${deletedOn}.`);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
