import { test, expect, closeAll, type Browser, type BrowserContext } from "./coverage";
import { prisma, dropClub, signIn } from "./rounds-fixture";
import { ScoreEntryPage } from "./console/scoreEntry";
import { live } from "./live";
import { expectFitsAt320 } from "./overflow";
import { certifiedLine } from "./score-pad";
import { DOORS, certify, changeMyCard, hole, keepTheCertified, noSignalForTheCard, otherErrors, ownCard, press, score } from "./own-card";

/**
 * CHANGE MY CARD (Rule 3.3b(2), ruled 26 Dec 2026): a certified card is returned, no save changes it, and one press opens it again.
 * The case numbers are the ruling's.
 *
 *   1, 2   both doors   the certified card takes no score; opened, a 5 for a 4, certified again. Once where staff approve, once where
 *                       nobody does (the 15 minutes), and both say which
 *   3      both doors   pressed with no signal: still certified, nothing changed, and the press is not kept to go later
 *   7      both doors   a phone that read the card before it was certified sends a 5: refused, and asked. Kept, and changed
 *   9, 10  the desk     typed before it was certified, then knowingly: asked both times, and the player's phone says the club changed it
 *
 * The rule itself is a table (`card-approval.test.ts`), the club's rows are `a-certificate-is-a-press-on-every-hole.audit.test.ts`, and
 * every word on both doors is `change-my-card.test.tsx`. Each test has its own club, dropped in a `finally`.
 */

// The saves are held by `page.route`, which a service worker would go round.
test.use({ serviceWorkers: "block" });

const LINE = {
  code: "Certified. Until the committee approves it you can change a score: press Change my card. You will have to certify it again.",
  mine: "Certified. For 15 minutes you can still change a score: press Change my card. You will have to certify it again.",
} as const;
const OPENED = "Your card is open again and is not certified. Change it, then certify it.";
const NOT_REACHED = "Couldn't reach the club. Your card is still certified and nothing was changed.";
const ASKED = "This phone has another score for hole 7 than the card you certified. Certified card: 4. This phone: 5.";

type Walk = { mark: string; open: BrowserContext[]; errors: string[]; device: object; baseURL: string; browser: Browser };
/** One test: a phone only, its own club and phones, closed and dropped whatever happens. */
function walk(name: string, title: string, body: (w: Walk) => Promise<void>) {
  test(title, async ({ browser, baseURL }, info) => {
    test.skip(info.project.name !== "phone", "a player's own card on a phone; the narrow screen is set in the test");
    test.setTimeout(180_000);
    const mark = `zz-changecard-${name}`;
    const errors: string[] = [];
    const open: BrowserContext[] = [];
    try {
      await body({ mark, open, errors, device: info.project.use, baseURL: baseURL!, browser });
      expect(otherErrors(errors)).toEqual([]);
    } finally {
      await closeAll(...open);
      await dropClub(mark);
      await prisma.$disconnect();
    }
  });
}

for (const door of DOORS) {
  walk(`open-${door.key}`, `cases 1 and 2, ${door.name}: a certified card takes no score until Change my card, and is certified again`, async ({ mark, open, errors, device, baseURL, browser }) => {
    const card = await ownCard(mark, door, { staffApproves: door.key === "code" });
    const { ctx, page } = await card.phone(browser, baseURL, device, errors, "Ann's phone");
    open.push(ctx);
    await certify(page).click();
    await expect(page.getByText(LINE[door.key]), "the card does not say how long it can be changed").toBeVisible({ timeout: 30_000 });
    expect(await card.club()).toEqual({ seventh: 4, status: "certified" });

    // 1. The 7th is read and cannot be scored.
    await hole(page, 7).click();
    await expect(page.getByText("4, par", { exact: true })).toBeVisible();
    await expect(page.getByRole("group", { name: "Score for hole 7", exact: true }), "a certified card still offers the pad").toHaveCount(0);

    // A narrow phone: the button is whole, and as tall as a thumb.
    await expectFitsAt320(page, page.locator("main").first(), "a certified card", [changeMyCard(page)]);
    expect((await changeMyCard(page).boundingBox())!.height, "Change my card is under the touch target").toBeGreaterThanOrEqual(44);

    // 2. Opened, a 5 for the 4, and certified again.
    await changeMyCard(page).click();
    await expect(page.getByText(OPENED)).toBeVisible({ timeout: 30_000 });
    expect(await card.club(), "opening it changed a score, or left it certified").toEqual({ seventh: 4, status: "entered" });
    await score(page, 7, 5);
    await expect.poll(card.club, { timeout: 45_000, message: "the 5 did not reach the club" }).toEqual({ seventh: 5, status: "entered" });
    await certify(page).click();
    await expect(certifiedLine(page)).toBeVisible({ timeout: 30_000 });
    expect(await card.club()).toEqual({ seventh: 5, status: "certified" });
    await page.reload();
    await expect(page.getByText(LINE[door.key]), "after a reload the card does not read as certified").toBeVisible({ timeout: 30_000 });
  });

  walk(`nosignal-${door.key}`, `case 3, ${door.name}: Change my card with no signal leaves it certified, and nothing goes later`, async ({ mark, open, errors, device, baseURL, browser }) => {
    const card = await ownCard(mark, door);
    const { ctx, page } = await card.phone(browser, baseURL, device, errors, "Ann's phone");
    open.push(ctx);
    await certify(page).click();
    await expect(changeMyCard(page)).toBeVisible({ timeout: 30_000 });

    const signal = await noSignalForTheCard(page, door.path, card.isSave);
    await changeMyCard(page).click();
    await expect(page.getByText(NOT_REACHED), "a press that reached nobody says nothing").toBeVisible({ timeout: 30_000 });
    await expect(certifiedLine(page), "the card does not say that it is still certified").toBeVisible();
    expect(signal.tried(), "CONTROL: the press sent nothing, so there was nothing to lose").toBe(1);

    // The signal is back. Opened again, the club's word: certified, and the press was not waiting to go.
    await signal.returns();
    await page.reload();
    await expect(certifiedLine(page)).toBeVisible({ timeout: 30_000 });
    await expect(changeMyCard(page)).toBeEnabled();
    expect(await card.club(), "a press the player was told had failed opened the card").toEqual({ seventh: 4, status: "certified" });
  });

  for (const answer of ["kept", "changed"] as const) {
    walk(`second-${door.key}-${answer}`, `case 7, ${door.name}: a phone that read the card before it was certified is asked, and it is ${answer}`, async ({ mark, open, errors, device, baseURL, browser }) => {
      const card = await ownCard(mark, door);
      const old = await card.phone(browser, baseURL, device, errors, "the phone that read it first");
      open.push(old.ctx);
      const other = await card.phone(browser, baseURL, device, errors, "the phone that certifies");
      open.push(other.ctx);
      await certify(other.page).click();
      await expect(certifiedLine(other.page)).toBeVisible({ timeout: 30_000 });

      await press(old.page, 7, 5);
      await expect(old.page.getByText(ASKED), "a score over the certified card was not asked about").toBeVisible({ timeout: 45_000 });
      expect(await card.club(), "the certified card changed before anybody chose").toEqual({ seventh: 4, status: "certified" });
      if (answer === "kept") {
        await keepTheCertified(old.page).click();
        await expect(certifiedLine(old.page)).toBeVisible({ timeout: 30_000 });
        await hole(old.page, 7).click();
        await expect(old.page.getByText("4, par", { exact: true }), "kept, and the phone still shows the 5").toBeVisible();
        expect(await card.club()).toEqual({ seventh: 4, status: "certified" });
      } else {
        await changeMyCard(old.page).click();
        await expect.poll(card.club, { timeout: 45_000, message: "the 5 did not go once the card was opened" }).toEqual({ seventh: 5, status: "entered" });
        await expect(certify(old.page), "Certify is not offered again").toBeEnabled({ timeout: 30_000 });
      }
    });
  }
}

walk("desk", "cases 9 and 10: Score entry asks before it changes a certified card, and the player is told", async ({ mark, open, errors, device, baseURL, browser }) => {
  const card = await ownCard(mark, DOORS[1]);
  // The desk reads the card, and types a 5 for the 4 on it.
  const deskCtx = await browser.newContext({ viewport: { width: 1280, height: 900 }, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  open.push(deskCtx);
  await signIn(deskCtx, baseURL, card.society, card.eventId);
  const desk = await deskCtx.newPage();
  await new ScoreEntryPage(desk).open(card.stageId);
  const picker = desk.getByLabel("Player", { exact: true });
  await live(picker);
  await picker.selectOption(card.ann.id);
  const seventh = desk.getByLabel("Hole 7, par 4", { exact: true });
  const full = desk.getByRole("button", { name: "Full card" });
  await expect(full.or(seventh).first()).toBeVisible({ timeout: 30_000 });
  if (await full.count()) await full.click();
  await expect(seventh, "CONTROL: the desk's card is not the one the club holds").toHaveValue("4");
  await seventh.fill("5");

  // Ann certifies it meanwhile.
  const { ctx, page } = await card.phone(browser, baseURL, device, errors, "Ann's phone");
  open.push(ctx);
  await certify(page).click();
  await expect(certifiedLine(page)).toBeVisible({ timeout: 30_000 });

  // 9. Asked, and told it was certified since. Kept: the 4 stands.
  const save = desk.getByRole("button", { name: /^Save scorecard/ });
  const asked = desk.getByRole("alertdialog", { name: "A certified card" });
  await save.click();
  await expect(asked).toContainText("This card was certified after you opened it. Nothing was saved. Look at it again.", { timeout: 30_000 });
  await expect(asked).toContainText("Hole 7. Certified card: 4. Entered here: 5.");
  expect(await card.club(), "the desk changed a certified card before it answered").toEqual({ seventh: 4, status: "certified" });
  await asked.getByRole("button", { name: "Keep the certified card" }).click();
  await expect(seventh).toHaveValue("4");
  expect(await card.club()).toEqual({ seventh: 4, status: "certified" });

  // 10. Again, knowingly: one question, and the 5 goes with the certificate off.
  await seventh.fill("5");
  await save.click();
  await expect(asked).toContainText("This card is certified. Changing it takes the certificate off. Change it?", { timeout: 30_000 });
  await expect(asked).not.toContainText("after you opened it");
  await asked.getByRole("button", { name: "Change it", exact: true }).click();
  await expect.poll(card.club, { timeout: 45_000, message: "the desk's 5 did not reach the club" }).toEqual({ seventh: 5, status: "entered" });

  // Ann's phone says so when it is next opened, and asks for the certificate again.
  await page.reload();
  await expect(page.getByText("Your card is not certified now: the club changed hole 7. Check it, then certify it again.")).toBeVisible({ timeout: 30_000 });
  await expect(certify(page)).toBeEnabled();
});
