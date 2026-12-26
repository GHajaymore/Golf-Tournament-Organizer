import { test, expect, closeAll, type BrowserContext } from "./coverage";
import { prisma, dropClub } from "./rounds-fixture";
import { certifiedLine, leaveWithNoSignal } from "./score-pad";
import { DOORS, arrivesLate, certify, hole, keepTheCertified, noSignalForTheCard, nothingWaiting, otherErrors, ownCard, score } from "./own-card";

/**
 * A CERTIFIED CARD, AND A SCORE THAT LANDS LATE (cases 5 and 7 of the ruling on a signed card, 26 Dec 2026), on both doors of a player's own card.
 *
 *   1  with no signal a 6 is put on the 7th of nine fours, and the page is left. One save of it is still on its way;
 *   2  the player certifies the nine fours on another phone, which never heard of the 6;
 *   3  the first phone is opened again, still with no signal for the card. It holds the 6 over a certified 4, and it asks by itself, with
 *      nothing sent: keep the certified card, or change it?
 *   4  the player keeps the certified card, and the save of the 6 lands, AFTER the choice or BEFORE it.
 *
 * Either way the club holds the 4 and the card is certified, on the phone and at the club, and after a reload (Rule 3.3b: a player
 * answers for the hole scores they certified).
 *
 * The last row is a round where the players sign and nobody approves: the certificate is the last word there, so no one would find the 6.
 *
 * Until slice 2 the 6 was put on the certified card itself, and landing BEFORE the choice it took the certificate off. A certified card
 * now takes no score and no save changes it, so the 6 is made before the certificate and the two orders end the same: on purpose.
 *
 * The rule, the phone and the row by themselves: `a-certificate-is-a-press-on-every-hole` (the unit file and the audit). Only a browser
 * has the real store, the page left and opened again, and the old request let go at a real server. The late save is posted by hand, as
 * `stale-match-save.spec.ts` says why. Each test has its own club, dropped in a `finally`.
 */

// The saves are held by `page.route`, which a service worker would go round.
test.use({ serviceWorkers: "block" });

const ROWS = [
  { door: DOORS[0], staffApproves: true, landings: ["after", "before"] },
  { door: DOORS[1], staffApproves: true, landings: ["after", "before"] },
  { door: DOORS[0], staffApproves: false, landings: ["after"] },
] as const;

for (const { door, staffApproves, landings } of ROWS) {
  const signs = staffApproves ? "" : ", where nobody approves";
  for (const lands of landings) {
    test(`a certified card ${door.name}${signs}: it is kept over a 6 made with no signal, and the 6 lands ${lands} that`, async ({ browser, baseURL }, info) => {
      test.skip(info.project.name !== "phone", "a player's own card on a phone: nothing here is about a width");
      test.setTimeout(240_000);
      const mark = `zz-certlate-${door.key}-${lands}-${staffApproves ? "staff" : "players"}`;
      const errors: string[] = [];
      const open: BrowserContext[] = [];
      try {
        const card = await ownCard(mark, door, { staffApproves });
        const { page } = await card.phone(browser, baseURL!, info.project.use, errors, "the phone with the 6", open);
        // 1. A 6 on the 7th with no signal, and the page is left.
        const signal = await noSignalForTheCard(page, door.path, card.isSave);
        await score(page, 7, 6);
        const six = await signal.first();
        await leaveWithNoSignal(page);
        await signal.returns();
        expect(await card.club(), "CONTROL: the 6 is not at the club when the page is left").toEqual({ seventh: 4, status: "entered" });

        // 2. The nine fours are certified on another phone.
        const other = await card.phone(browser, baseURL!, info.project.use, errors, "the phone that certifies", open);
        await expect(certify(other.page)).toBeEnabled({ timeout: 30_000 });
        await certify(other.page).click();
        await expect(certifiedLine(other.page), "the phone does not say the card is certified").toBeVisible({ timeout: 30_000 });
        expect(await card.club(), "CONTROL: certified at the club").toEqual({ seventh: 4, status: "certified" });

        // 3. Opened again: the player is asked, and nothing has gone. No save gets through: one sent first would be refused by the club, which
        // asks the same question, so with signal nobody could tell whether the phone had asked by itself.
        const saves = await noSignalForTheCard(page, door.path, card.isSave);
        await page.goto(door.path);
        await expect(keepTheCertified(page), "the player is not asked about the 6 on this phone").toBeVisible({ timeout: 30_000 });
        const asked = page.getByRole("alertdialog", { name: "Another score than the card you certified" });
        await expect(asked).toContainText("This phone has another score for hole 7 than the card you certified. Certified card: 4. This phone: 6.");
        // Counted well after the 0.6 seconds a card waits before it is sent, with the saves still held: as the question is drawn, a phone
        // that asks and sends its 6 as well has not sent it yet.
        const longAfter = Date.now() + 3_000;
        await expect.poll(() => saves.tried() > 0 || Date.now() > longAfter, { timeout: 15_000 }).toBe(true);
        expect(saves.tried(), "a save was tried while the player was being asked").toBe(0);
        expect(await card.club(), "something was sent while the player was being asked").toEqual({ seventh: 4, status: "certified" });
        await saves.returns();

        // 4. The 6 lands, before the choice or after it.
        if (lands === "before") {
          await arrivesLate(page, six);
          expect(await card.club(), "a late score changed a certified card").toEqual({ seventh: 4, status: "certified" });
        }
        await keepTheCertified(page).click();
        await expect(certifiedLine(page), "kept, and the phone does not say Certified").toBeVisible({ timeout: 30_000 });
        await expect(keepTheCertified(page)).toHaveCount(0);
        await nothingWaiting(page);
        if (lands === "after") await arrivesLate(page, six);
        expect(await card.club(), "the club does not hold the card the player certified").toEqual({ seventh: 4, status: "certified" });
        await page.reload();
        await expect(certifiedLine(page), "after a reload the phone does not say Certified").toBeVisible({ timeout: 30_000 });
        await hole(page, 7).click();
        await expect(page.locator("main").first().getByText("4, par", { exact: true }), "after a reload the phone shows another score than the club holds").toBeVisible();
        expect(otherErrors(errors)).toEqual([]);
      } finally {
        await closeAll(...open);
        await dropClub(mark);
        await prisma.$disconnect();
      }
    });
  }
}
