import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn, addDays, dayIn } from "./rounds-fixture";
import { golfBeganAt, closesAtFrom } from "../src/lib/domain/close-terms";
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
 * (`stampParClocks` calls `golfBeganAt` and `closesAtFrom`); when the cure hands the stamp the club's zone,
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
    const began = golfBeganAt([first], null, new Date());
    expect(began, "PRECONDITION: the first round's day has not come, so no clock would be stamped").not.toBeNull();
    await prisma.event.update({ where: { id: event.id }, data: { closesAt: closesAtFrom(began!) } });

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
