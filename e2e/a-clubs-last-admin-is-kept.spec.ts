import { test, expect, closeAll } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { CLUB_SETTINGS_LOOKS, openClubStaff } from "./console/clubSettings";
import { live } from "./live";
import { prisma, makeClub, dropClub, makeEvent, signIn } from "./rounds-fixture";

/**
 * D19-LAST-ADMIN, HARD CASE WRITTEN BEFORE THE CURE: THE ONLY ADMIN OF A CLUB WITH NO COMMISSIONER CANNOT
 * MOVE THEMSELVES DOWN. Expected RED on main (ba8eab5c9).
 *
 * A club from before Commissioners: its secretary holds the only Admin seat and nobody is Commissioner (the
 * state the owner backfill has not reached in every club). On Club settings, Staff & access, the secretary
 * picks Member on their own row and confirms. A club with nobody to run it cannot be run — no screen lets a
 * Member add an Admin, and the hatch for a club with nobody in it does not open for a club with Members — so
 * the press must be refused, and the secretary must still be an Admin afterwards,
 * still able to add staff after a reload. Today the press goes through.
 *
 * The Golf Product Lead's ruling (22 Dec 2026, question 5): the same pattern as the last Commissioner on Staff &
 * access. The choice stays PRESSABLE and the refusal is said at the press, in these words: "You are this club's
 * only Admin and it has no Commissioner, so nobody would be left to run it. Make somebody else a Commissioner
 * first." A greyed choice does NOT count (it gives no reason). The other doors (remove, leave, delete the
 * account, two Admins at once) are held against real rows in `a-club-keeps-somebody-to-run-it.audit.test.ts`.
 */

// Today's Club settings, then the room that takes its place: the same row, the same refusal, the same seat kept.
for (const look of CLUB_SETTINGS_LOOKS) test(`${look.where}the only Admin of a club with no Commissioner picks Member on their own row, and is still an Admin`, async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  const mark = `zz-removal-admin-lastadmin-${testInfo.project.name}`;
  const club = await makeClub(mark);
  const desk = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined });
  try {
    const { event } = await makeEvent(club, "Spring Medal", { stages: [{}] });
    // The club from before Commissioners: the secretary's seat is Admin, and there is no Commissioner.
    const mine = await prisma.organizationMember.update({
      where: { organizationId_userId: { organizationId: club.orgId, userId: club.userId } },
      data: { role: "admin" },
    });
    // A Member beside them, so the club is not one with nobody in it.
    const member = await prisma.user.create({ data: { email: `${mark}-member@example.invalid`, name: "Tamsin Grieve", password: "x:unusable" } });
    await prisma.organizationMember.create({ data: { organizationId: club.orgId, userId: member.id, role: "member" } });
    const seat = async () => (await prisma.organizationMember.findUnique({ where: { id: mine.id } }))?.role ?? "gone";

    await signIn(desk, baseURL!, club, event.id);
    const page = await desk.newPage();
    watchPageErrors(page, errors, "secretary");
    await page.goto(look.at(`/organization?bust=${Date.now()}`));
    const staff = await openClubStaff(page);
    const row = staff.locator("tbody tr", { hasText: `${mark}-secretary@example.invalid` }).first();
    // The role is a drop-down named for the person (the five screen repairs, 23 Dec 2026).
    const role = row.getByLabel(/^Role for /);
    await expect(role, "the secretary's own row has no role to choose").toBeVisible({ timeout: 30_000 });

    // The choice stays pressable: a greyed one is a refusal with no reason, and does not count.
    await expect(role.locator('option[value="member"]'), "the Member choice is greyed out instead of refused, in words, at the press").toBeEnabled();
    await live(role);
    await role.selectOption("member");
    const yes = row.getByRole("button", { name: /^Yes — make / });
    await expect(yes, "picking Member did not ask first").toBeVisible();
    const answered = page.waitForResponse(
      (r) => r.request().method() === "POST" && "next-action" in r.request().headers() && (r.request().postData() ?? "").includes(mine.id),
      { timeout: 30_000 },
    );
    await yes.click();
    await answered;
    const refusal = page.getByText(
      /You are this club['’]s only Admin and it has no Commissioner, so nobody would be left to run it\. Make somebody else a Commissioner first\./,
    );
    await expect(refusal.first(), "the press is not refused in the ruling's words").toBeVisible({ timeout: 20_000 });
    await expect(refusal.first(), "the refusal is printed where the person who pressed cannot see it").toBeInViewport();
    expect(await seat(), "the only Admin of a club with no Commissioner moved themselves down: nobody can run the club now").toBe("admin");

    await page.goto(look.at(`/organization?bust=${Date.now()}`));
    const add = (await openClubStaff(page)).locator(".card", { has: page.locator(".card-title", { hasText: /^Add staff$/ }) }).last();
    await expect(add.getByLabel("Name"), "after a reload the secretary can no longer add staff").toBeEnabled({ timeout: 30_000 });
  } finally {
    await closeAll(desk);
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
