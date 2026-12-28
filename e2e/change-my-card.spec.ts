import { test, expect, closeAll, type Browser, type BrowserContext, type Page } from "./coverage";
import { prisma, dropClub, signIn } from "./rounds-fixture";
import { ScoreEntryPage } from "./console/scoreEntry";
import { live } from "./live";
import { underAFlag } from "../src/lib/domain/card-approval";
import { expectFitsAt320 } from "./overflow";
import { certifiedLine } from "./score-pad";
import { DOORS, aDevice, certify, changeMyCard, hole, keepTheCertified, losesTheNextAnswer, noSignalForTheCard, otherErrors, ownCard, press, readsWhatCame, score, type OwnCard } from "./own-card";

/**
 * CHANGE MY CARD (Rule 3.3b(2), ruled 26 Dec 2026): a certified card is returned, no save changes it, and one press opens it again.
 * The case numbers are the ruling's.
 *
 *   1, 2   both doors   the certified card takes no score; opened, a 5 for a 4, certified again. Once where staff approve, once where
 *                       nobody does (the 15 minutes), and both say which
 *   3      both doors   pressed with no signal: the club did not answer, nothing changed, and the press is not kept to go later
 *   36     both doors   flagged as wrong after it was certified: shut, said so, and Change my card opens it with the flag gone
 *   42     My card      flagged, and the round closed since: Certify takes the flag back with nothing saved first, and its first time stays
 *   45     both doors   flagged, and the desk put a 5 in: Certify signs nothing before it has shown her that 5, and is then a new certificate
 *   50     both doors   certified and flagged on one phone, and another score on the other: refused, asked, and still flagged. The question is
 *                       alone on the screen, and its two buttons fit at 320 and hold their words at 390
 *   53     both doors   the answer to Change my card was lost: the same words as case 3, and pressed again the card is open
 *   57     My card      an hour after she certified, flagged, and the desk changed it: certified anew, and the phone says its 15 minutes unloaded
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
const NOT_REACHED = "The club did not answer, so your card may already be open. No score was changed. Press Change my card again when you have signal.";
const FLAGGED = "Flagged as wrong. It stays off the leaderboard until this is settled. Press Change my card to put a score right. If it was right after all, press Certify my card.";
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

const certificate = (card: OwnCard) =>
  prisma.scorecard.findUniqueOrThrow({ where: { stageId_playerId: { stageId: card.stageId, playerId: card.ann.id } }, select: { certifiedBy: true, certifiedAt: true } });
/**
 * She says that a score on her certified card is wrong. On My card, with its own button; the round code's card has none (its page is told
 * by the club), so there she did it on her other phone, and this one is loaded again: the row as the club's own flag leaves it (`flagCard`).
 */
async function flag(page: Page, card: OwnCard, door: (typeof DOORS)[number]) {
  if (door.key === "code") {
    const { certifiedBy } = await certificate(card);
    await prisma.scorecard.updateMany({ where: { stageId: card.stageId, playerId: card.ann.id }, data: { status: "disputed", certifiedBy: underAFlag(certifiedBy) } });
    await page.reload();
  } else {
    await page.getByRole("button", { name: "Something on this card is wrong" }).click();
    await page.getByRole("button", { name: "Flag it" }).click();
  }
  await expect(page.getByText(FLAGGED), "a card flagged after it was certified does not say what can be done").toBeVisible({ timeout: 30_000 });
  await expect.poll(card.club, { timeout: 30_000, message: "CONTROL: it is not flagged at the club" }).toEqual({ seventh: 4, status: "disputed" });
}
/**
 * The question's two buttons at 390, where they stood side by side and the words touched the edge: one under the other, as tall as the
 * design has them, and the words inside each with room round them.
 */
async function holdTheirWords(page: Page) {
  const before = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  // Both in one reading: the page scrolls a question that is cut off back into view, and between two readings that would move the second.
  const answers = await page.evaluate(() =>
    Array.from(document.querySelectorAll('[role="alertdialog"] button'), (answer) => {
      const range = document.createRange();
      range.selectNodeContents(answer);
      const [words, edge] = [range.getBoundingClientRect(), answer.getBoundingClientRect()];
      const room = Math.min(words.left - edge.left, edge.right - words.right, words.top - edge.top, edge.bottom - words.bottom);
      return { name: answer.textContent, top: edge.top, bottom: edge.bottom, room };
    }),
  );
  expect(answers.map((answer) => answer.name), "CONTROL: the question's two answers, the certified card first").toEqual(["Keep the certified card", "Change my card"]);
  const [keep, change] = answers;
  expect(change.top, "the two answers are not one under the other at 390").toBeGreaterThanOrEqual(keep.bottom);
  for (const { name, top, bottom, room } of answers) {
    expect(room, `"${name}": its words touch the edge of the button at 390`).toBeGreaterThanOrEqual(8);
    expect(Math.round(bottom - top), `"${name}" is not as tall as the design has it`).toBeGreaterThanOrEqual(52);
  }
  if (before) await page.setViewportSize(before);
}

/** The committee puts the 7th of her flagged card right at Score entry, as a secretary does. It is not asked about, and the flag stays. */
async function theDeskPutsAFive(card: OwnCard, browser: Browser, baseURL: string, open: BrowserContext[]) {
  const deskCtx = await aDevice(browser, baseURL, { viewport: { width: 1280, height: 900 } }, open);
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
  await desk.getByRole("button", { name: /^Save scorecard/ }).click();
  await expect.poll(card.club, { timeout: 45_000, message: "the desk's 5 did not reach the club, or took the flag off" }).toEqual({ seventh: 5, status: "disputed" });
}

for (const door of DOORS) {
  walk(`open-${door.key}`, `cases 1 and 2, ${door.name}: a certified card takes no score until Change my card, and is certified again`, async ({ mark, open, errors, device, baseURL, browser }) => {
    const card = await ownCard(mark, door, { staffApproves: door.key === "code" });
    const { page } = await card.phone(browser, baseURL, device, errors, "Ann's phone", open);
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

  walk(`nosignal-${door.key}`, `case 3, ${door.name}: Change my card with no signal says the club did not answer, and nothing goes later`, async ({ mark, open, errors, device, baseURL, browser }) => {
    const card = await ownCard(mark, door);
    const { page } = await card.phone(browser, baseURL, device, errors, "Ann's phone", open);
    await certify(page).click();
    await expect(changeMyCard(page)).toBeVisible({ timeout: 30_000 });

    const signal = await noSignalForTheCard(page, door.path, card.isSave);
    await changeMyCard(page).click();
    await expect(page.getByText(NOT_REACHED), "a press that reached nobody says nothing").toBeVisible({ timeout: 30_000 });
    await expect(certifiedLine(page), "the card reads as open, and nobody has said that it is").toBeVisible();
    expect(signal.tried(), "CONTROL: the press sent nothing, so there was nothing to lose").toBe(1);

    // The signal is back. Opened again, the club's word: certified, and the press was not waiting to go.
    await signal.returns();
    await page.reload();
    await expect(certifiedLine(page)).toBeVisible({ timeout: 30_000 });
    await expect(changeMyCard(page)).toBeEnabled();
    expect(await card.club(), "a press the player was told had failed opened the card").toEqual({ seventh: 4, status: "certified" });
  });

  walk(`lost-${door.key}`, `case 53, ${door.name}: the club opened the card and the answer was lost: the same words, and pressed again it is open`, async ({ mark, open, errors, device, baseURL, browser }) => {
    const card = await ownCard(mark, door, { staffApproves: false });
    const { page } = await card.phone(browser, baseURL, device, errors, "Ann's phone", open);
    await certify(page).click();
    await expect(changeMyCard(page)).toBeVisible({ timeout: 30_000 });

    const lost = await losesTheNextAnswer(page, door.path, card.isSave);
    await changeMyCard(page).click();
    await expect(page.getByText(NOT_REACHED), "a press whose answer was lost says nothing").toBeVisible({ timeout: 30_000 });
    expect(lost(), "CONTROL: one answer was lost").toBe(1);
    expect(await card.club(), "CONTROL: the club did open it").toEqual({ seventh: 4, status: "entered" });
    await changeMyCard(page).click();
    await expect(page.getByText(OPENED), "pressed again, the card is not open on the phone").toBeVisible({ timeout: 30_000 });
    expect(await card.club()).toEqual({ seventh: 4, status: "entered" });
    expect(await prisma.auditLog.count({ where: { eventId: card.eventId, action: "card.open" } }), "it was opened twice on the record").toBe(1);
  });

  walk(`flagopen-${door.key}`, `case 36, ${door.name}: a card flagged after it was certified takes no score until Change my card`, async ({ mark, open, errors, device, baseURL, browser }) => {
    const card = await ownCard(mark, door, { staffApproves: false });
    const { page } = await card.phone(browser, baseURL, device, errors, "Ann's phone", open);
    await certify(page).click();
    await expect(certifiedLine(page)).toBeVisible({ timeout: 30_000 });
    await flag(page, card, door);

    await hole(page, 7).click();
    await expect(page.getByText("4, par", { exact: true })).toBeVisible();
    await expect(page.getByRole("group", { name: "Score for hole 7", exact: true }), "a flag gave the pad back on a certified card").toHaveCount(0);
    await expectFitsAt320(page, page.locator("main").first(), "a flagged card", [changeMyCard(page), certify(page)]);

    await changeMyCard(page).click();
    await expect(page.getByText(OPENED)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/Flagged as wrong/), "opened, and the card still reads as flagged").toHaveCount(0);
    expect(await card.club()).toEqual({ seventh: 4, status: "entered" });
    await score(page, 7, 5);
    await expect.poll(card.club, { timeout: 45_000, message: "the 5 did not reach the club" }).toEqual({ seventh: 5, status: "entered" });
  });

  walk(`flagdesk-${door.key}`, `case 45, ${door.name}: the desk put a 5 on her flagged card: Certify shows it to her before it signs, and it is certified anew`, async ({ mark, open, errors, device, baseURL, browser }) => {
    const card = await ownCard(mark, door, { staffApproves: false });
    const { page } = await card.phone(browser, baseURL, device, errors, "Ann's phone", open);
    await certify(page).click();
    await expect(certifiedLine(page)).toBeVisible({ timeout: 30_000 });
    const first = await certificate(card);
    await flag(page, card, door);

    // The committee puts the 7th right. Her page has not heard.
    await theDeskPutsAFive(card, browser, baseURL, open);
    await certify(page).click();
    await expect(page.getByText("Your card was changed at the club or on another phone. Hole 7 is now 5. Check it, then certify."), "the desk's 5 is not said").toBeVisible({ timeout: 30_000 });
    expect(await card.club(), "it was certified on a score she had not seen").toEqual({ seventh: 5, status: "disputed" });
    await hole(page, 7).click();
    await expect(page.getByText("5, bogey", { exact: true }), "the 5 is said, and the card still shows the 4").toBeVisible();
    await readsWhatCame();
    await certify(page).click();
    await expect(certifiedLine(page)).toBeVisible({ timeout: 30_000 });
    expect(await card.club()).toEqual({ seventh: 5, status: "certified" });
    // Hers, and new: she certified the 5 just now, and nothing before that (case 57).
    const second = await certificate(card);
    expect(second.certifiedBy, "it is not in her own name").toBe(first.certifiedBy);
    expect(second.certifiedAt!.getTime(), "it was given her first certificate's time").toBeGreaterThan(first.certifiedAt!.getTime());
  });

  walk(`flagsecond-${door.key}`, `case 50, ${door.name}: certified and flagged on one phone, another score on the other: asked, and it stays flagged`, async ({ mark, open, errors, device, baseURL, browser }) => {
    const card = await ownCard(mark, door);
    const old = await card.phone(browser, baseURL, device, errors, "the phone that read it first", open);
    const other = await card.phone(browser, baseURL, device, errors, "the phone that certifies and flags", open);
    await certify(other.page).click();
    await expect(certifiedLine(other.page)).toBeVisible({ timeout: 30_000 });
    await flag(other.page, card, door);

    await press(old.page, 7, 5);
    await expect(old.page.getByText(ASKED), "a score over the flagged card was not asked about").toBeVisible({ timeout: 45_000 });
    expect(await card.club(), "a flag let the score go over a certified card").toEqual({ seventh: 4, status: "disputed" });
    const asked = old.page.getByRole("alertdialog", { name: "Another score than the card you certified" });
    await expect(asked.getByRole("button").first(), "the certified card does not come first").toHaveText("Keep the certified card");
    await expect(old.page.getByText(/choose which to keep/), "a second question is asked under the first").toHaveCount(0);
    await expect(certify(old.page), "Certify is drawn under the question").toHaveCount(0);
    await holdTheirWords(old.page);
    // Loaded again to be measured: the phone kept the 5, so she is asked again.
    await expectFitsAt320(old.page, old.page.locator("main").first(), "the question over a certified card", [keepTheCertified(old.page), changeMyCard(old.page)]);
    await expect(old.page.getByText(ASKED), "loaded again, the question is gone").toBeVisible({ timeout: 30_000 });
    await keepTheCertified(old.page).click();
    await expect(old.page.getByText(FLAGGED), "kept, and the phone does not say that the card is flagged").toBeVisible({ timeout: 30_000 });
    expect(await card.club()).toEqual({ seventh: 4, status: "disputed" });
  });

  for (const answer of ["kept", "changed"] as const) {
    walk(`second-${door.key}-${answer}`, `case 7, ${door.name}: a phone that read the card before it was certified is asked, and it is ${answer}`, async ({ mark, open, errors, device, baseURL, browser }) => {
      const card = await ownCard(mark, door);
      const old = await card.phone(browser, baseURL, device, errors, "the phone that read it first", open);
      const other = await card.phone(browser, baseURL, device, errors, "the phone that certifies", open);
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

walk("flagclosed", "case 42: flagged, and the round closed since: Certify on My card takes the flag back with nothing saved first", async ({ mark, open, errors, device, baseURL, browser }) => {
  const [, door] = DOORS;
  const card = await ownCard(mark, door, { staffApproves: false });
  const { page } = await card.phone(browser, baseURL, device, errors, "Ann's phone", open);
  await certify(page).click();
  await expect(certifiedLine(page)).toBeVisible({ timeout: 30_000 });
  const first = await certificate(card);
  expect(first.certifiedAt, "CONTROL: her certificate").not.toBeNull();
  await flag(page, card, door);
  expect((await certificate(card)).certifiedAt, "CONTROL: it is under the flag").toEqual(first.certifiedAt);

  await prisma.stage.update({ where: { id: card.stageId }, data: { closedAt: new Date() } });
  // A closed round refuses every save, so one sent before the signature would leave her with no way back. None is let through here either.
  const saves = await noSignalForTheCard(page, door.path, card.isSave);
  await certify(page).click();
  await expect(certifiedLine(page), "she could not take the flag back").toBeVisible({ timeout: 30_000 });
  expect(await card.club()).toEqual({ seventh: 4, status: "certified" });
  expect(saves.tried(), "Certify saved the card first").toBe(0);
  expect(await certificate(card), "a flag taken back made a new certificate").toEqual(first);
});

walk("flagagain", "case 57: a flagged card the desk changed is certified anew on My card, and the phone says its 15 minutes at once", async ({ mark, open, errors, device, baseURL, browser }) => {
  const [, door] = DOORS;
  const card = await ownCard(mark, door, { staffApproves: false });
  const { page } = await card.phone(browser, baseURL, device, errors, "Ann's phone", open);
  await certify(page).click();
  await expect(certifiedLine(page)).toBeVisible({ timeout: 30_000 });
  // An hour goes by, and her phone is told that her card does not open any more. What it says at the end can then only be the club's answer.
  await prisma.scorecard.updateMany({ where: { stageId: card.stageId, playerId: card.ann.id }, data: { certifiedAt: new Date(Date.now() - 60 * 60_000) } });
  await page.reload();
  await expect(page.getByText("Certified. The 15 minutes for changing it have passed. Ask the committee if a score is wrong."), "CONTROL: her first 15 minutes are not over").toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Something on this card is wrong" }).click();
  await page.getByRole("button", { name: "Flag it" }).click();
  await expect(page.getByText("Flagged as wrong. It stays off the leaderboard until the committee settles it. If it was right after all, press Certify my card.")).toBeVisible({ timeout: 30_000 });
  await expect.poll(card.club, { timeout: 30_000, message: "CONTROL: it is not flagged at the club" }).toEqual({ seventh: 4, status: "disputed" });
  const first = await certificate(card);

  // The committee puts the 7th right. Her page has not heard.
  await theDeskPutsAFive(card, browser, baseURL, open);

  // She is shown the 5 before anything is signed.
  await certify(page).click();
  await expect(page.getByText("Your card was changed at the club or on another phone. Hole 7 is now 5. Check it, then certify."), "the desk's 5 is not said").toBeVisible({ timeout: 30_000 });
  expect(await card.club(), "it was certified on a score she had not seen").toEqual({ seventh: 5, status: "disputed" });

  // Certified: her new 15 minutes are said here and now, on the page as it stands, with the button that goes with them.
  await readsWhatCame();
  await certify(page).click();
  await expect(page.getByText(LINE.mine), "a new certificate, and the phone does not say that its 15 minutes have begun").toBeVisible({ timeout: 30_000 });
  await expect(changeMyCard(page)).toBeEnabled({ timeout: 30_000 });
  expect(await card.club()).toEqual({ seventh: 5, status: "certified" });
  expect((await certificate(card)).certifiedAt!.getTime(), "it was given her first certificate's time").toBeGreaterThan(first.certifiedAt!.getTime());
  expect(await prisma.auditLog.count({ where: { eventId: card.eventId, action: "card.correct" } }), "the desk's change is not on the record once").toBe(1);
});

walk("desk", "cases 9 and 10: Score entry asks before it changes a certified card, and the player is told", async ({ mark, open, errors, device, baseURL, browser }) => {
  const card = await ownCard(mark, DOORS[1]);
  // The desk reads the card, and types a 5 for the 4 on it.
  const deskCtx = await aDevice(browser, baseURL, { viewport: { width: 1280, height: 900 } }, open);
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
  const { page } = await card.phone(browser, baseURL, device, errors, "Ann's phone", open);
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
