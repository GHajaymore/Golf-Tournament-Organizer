import { test, expect, type BrowserContext, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { seedScoreEntryDay, dropScoreEntryDay, ScoreEntryPage, type ScoreEntryDay } from "./console/scoreEntry";
import { CARD_PARS, dropClub, makeClub, makeEvent, prisma, signIn, type Club } from "./rounds-fixture";
import { distinctLabels } from "../src/lib/format";
import { RECOVERED_MATCH_SETTLED } from "../src/lib/domain/pending-card";

/**
 * THE STAFF SCORE CARD WITH NO SIGNAL (8 Dec 2026).
 *
 * The secretary's card kept typed scores in the page alone. With no signal the save failed, nothing retried, and a reload
 * lost them; the failure line was small grey type that the next keystroke wiped. Now Save hands each card to a queue that
 * keeps it on the phone first (`usePendingCard`), retries when the signal returns and offers it back after a reload.
 *
 *   offline   the signal is cut, two holes typed, Save pressed: the line under the card says the scores are kept on this phone
 *             and never "Saved"; the phone holds them; the server does not. Another hole typed afterwards does NOT take the
 *             line away. The signal returns, and every score reaches the row; only then does the card say "Saved."
 *   reload    the signal is cut, a hole typed, Save pressed, and the page CLOSED — the phone's whole browser, still with no
 *             signal, its storage kept (`putThePhoneAway`), so the row is proved empty before it is opened again. A new
 *             page, with signal, offers the kept scores back ("Send these holes"); sent, they are in the row
 *
 * The round, the player and the pars are read from the fixture, never assumed. The player starts with NO card. Service worker
 * blocked (a save spec's rule). Memory: one or two contexts at a time, one page each, about 150 MB.
 *
 * THE MATCH CARD, the same way (PR B): the secretary taps who won each hole of a singles match, which saves on every tap.
 *
 *   offline   the signal is cut and two holes tapped: the line under the match score says they are kept on this phone and
 *             never "Saved"; the phone holds the match's holes; the row does not. A third tap keeps the line. The signal
 *             returns: every hole reaches the row, and only then does the line say "Saved."
 *   reload    the signal is cut, a hole tapped, the page CLOSED (the whole browser, as above). A new page, with signal, finds the kept hole, which only adds to
 *             what the club holds, so it is sent by itself (the rule the player's match card follows) and is in the row
 *   conceded  the signal is cut, a hole tapped, the page CLOSED (as above). Meanwhile the committee, on its own device, records that
 *             the other side concedes. The secretary opens the match again: the kept hole is NOT sent (it would clear the
 *             concession with nobody pressing anything), the card says so, the concession stands and the phone lets go
 *             of its copy (QA gates #1554: only an open or in-play match takes a kept card by itself)
 *
 * Its own throwaway club (zz-marked, invented names, `@example.invalid`), a gross singles match with no hole played.
 */

const MARK = "zz-staff-offline";
let day: ScoreEntryDay;

test.beforeAll(async () => {
  day = await seedScoreEntryDay(MARK, "UTC", { windowShut: false });
});
test.afterAll(async () => {
  await dropScoreEntryDay(MARK);
});

const keptKey = () => `tourneyhq:pending-card:${day.round2}:${day.missing.id}`;
/** The row the server holds for the player, or null while there is none. */
const rowNow = async (): Promise<(number | null)[] | null> => {
  const row = await prisma.scorecard.findFirst({ where: { stageId: day.round2, playerId: day.missing.id } });
  return row ? (JSON.parse(row.strokes) as (number | null)[]) : null;
};

/** The secretary opens Round 2 on the player's full card, and waits until the card is drawn. */
async function openBlankCard(page: Page) {
  const screen = new ScoreEntryPage(page);
  await screen.open(day.round2);
  const picker = page.getByLabel("Player", { exact: true });
  const value = await picker.locator("option", { hasText: day.missing.name }).first().getAttribute("value");
  await picker.selectOption(value!);
  const full = page.getByRole("button", { name: "Full card" });
  if (await full.count()) await full.click();
  const hole = (i: number) => page.getByLabel(`Hole ${i + 1}, par ${CARD_PARS[i]}`, { exact: true });
  await expect(hole(0)).toBeVisible();
  await expect(hole(17)).toBeVisible();
  return hole;
}

/** The line under the card that says where the scores have got to. */
const statusLine = (page: Page) => page.locator("[data-staff-card-status]");

/**
 * THE PHONE IS PUT AWAY WITH THE SCORES UNSENT: what it keeps (its storage) is taken, and the whole browser is
 * closed while it still has no signal. Answers the storage, for the phone to be opened again with.
 *
 * NOT `page.close()`. That answers once the tab is CLOSING, not gone, and a closing tab is no longer one of the
 * context's pages, so the offline switch (and the trace) has let go of it: its queue can still send the card on
 * its way out, the moment the signal comes back. Run 48021983542 (and #1554's own, 47975081525): the closed tab's only recorded save failed
 * `ERR_INTERNET_DISCONNECTED`, yet the next page's own server HTML already held that card, so the card rightly
 * had nothing to offer back and the chooser never came. Disposing the context takes its network with it.
 * `docs/claude/e2e-traps.md`; `a-closed-tab-spec-closes-the-browser.test.ts` refuses the page form.
 */
async function putThePhoneAway(context: BrowserContext) {
  const kept = await context.storageState();
  await context.close();
  return kept;
}

test.describe("Score entry: the staff card with no signal", () => {
  test.use({ serviceWorkers: "block" });

  test("scores typed and saved with no signal are kept, said so, never 'Saved', and all arrive when the signal returns", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    await prisma.scorecard.deleteMany({ where: { stageId: day.round2, playerId: day.missing.id } });
    const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
    try {
      await signIn(context, baseURL!, day.club, day.eventId);
      const page = await context.newPage();
      const errors: string[] = [];
      watchPageErrors(page, errors);
      const hole = await openBlankCard(page);
      const typed = [CARD_PARS[0] + 1, CARD_PARS[1] + 2, CARD_PARS[2] + 1];

      await context.setOffline(true);
      await hole(0).fill(String(typed[0]));
      await hole(1).fill(String(typed[1]));
      await page.getByRole("button", { name: /^Save scorecard/ }).click();

      // Said where the press was: kept on this phone, will send — and at no moment "Saved".
      const line = statusLine(page);
      await expect(line).toContainText("kept on this phone", { timeout: 20_000 });
      await expect(line).toHaveAttribute("data-staff-card-status", "unsent");
      expect(await line.textContent(), "the card said Saved with no signal").not.toMatch(/Saved/);
      expect(await prisma.scorecard.count({ where: { stageId: day.round2, playerId: day.missing.id } }), "the server has the card already").toBe(0);

      // The phone holds the two scores.
      const kept = await page.evaluate((k) => window.localStorage.getItem(k), keptKey());
      expect(kept, "nothing was written to the phone").not.toBeNull();
      expect((JSON.parse(kept!) as (number | null)[]).slice(0, 2)).toEqual([typed[0], typed[1]]);

      // Typing another score must not take the failure line away (it used to vanish at the next keystroke).
      await hole(2).fill(String(typed[2]));
      await expect(line).toContainText("kept on this phone");
      // And Save again, still with no signal: all three are now on the phone.
      await page.getByRole("button", { name: /^Save scorecard/ }).click();
      await expect(line).toContainText("kept on this phone");
      await expect
        .poll(async () => (JSON.parse((await page.evaluate((k) => window.localStorage.getItem(k), keptKey())) ?? "[]") as (number | null)[]).slice(0, 3))
        .toEqual(typed);

      // The signal returns: every score reaches the row, and only then does the card say Saved.
      await context.setOffline(false);
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await expect.poll(async () => (await rowNow())?.slice(0, 3), { timeout: 30_000 }).toEqual(typed);
      await expect(line).toHaveAttribute("data-staff-card-status", "saved", { timeout: 20_000 });
      await expect(line).toHaveText("Saved.");
      expect(await page.evaluate((k) => window.localStorage.getItem(k), keptKey()), "the phone's copy is cleared once the server has it").toBeNull();
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test("scores saved with no signal survive the page being closed, and are offered back and sent", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    await prisma.scorecard.deleteMany({ where: { stageId: day.round2, playerId: day.missing.id } });
    let context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
    try {
      await signIn(context, baseURL!, day.club, day.eventId);
      const first = await context.newPage();
      const hole = await openBlankCard(first);
      const typed = [CARD_PARS[0] + 1, CARD_PARS[1] + 1];

      await context.setOffline(true);
      await hole(0).fill(String(typed[0]));
      await hole(1).fill(String(typed[1]));
      await first.getByRole("button", { name: /^Save scorecard/ }).click();
      await expect(statusLine(first)).toContainText("kept on this phone", { timeout: 20_000 });
      expect(await first.evaluate((k) => window.localStorage.getItem(k), keptKey())).not.toBeNull();
      // The tab is lost with the scores unsent — the whole browser, with no signal (`putThePhoneAway`).
      const kept = await putThePhoneAway(context);
      expect(await rowNow(), "the closed tab sent the scores on its way out: nothing is left to offer back").toBeNull();

      // The phone again, with signal: what it kept is still on it.
      context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block", storageState: kept });
      await signIn(context, baseURL!, day.club, day.eventId);
      const second = await context.newPage();
      const errors: string[] = [];
      watchPageErrors(second, errors);
      await openBlankCard(second);

      // The kept scores are offered back, beside what the club holds (nothing).
      const chooser = second.getByRole("alertdialog", { name: "Holes on this phone were never sent" });
      await expect(chooser).toBeVisible({ timeout: 20_000 });
      expect(await rowNow(), "the server already has scores the phone says it never sent").toBeNull();
      await chooser.getByRole("button", { name: "Send these holes" }).click();
      await expect(chooser).toBeHidden();

      await expect.poll(async () => (await rowNow())?.slice(0, 2), { timeout: 30_000 }).toEqual(typed);
      await expect(statusLine(second)).toHaveText("Saved.", { timeout: 20_000 });
      expect(await second.evaluate((k) => window.localStorage.getItem(k), keptKey())).toBeNull();
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });
});

const MATCH_MARK = "zz-staff-match-offline";
let duel: { club: Club; eventId: string; stageId: string; matchId: string; aName: string; bId: string; bLabel: string };

test.describe("Score entry: the staff match card with no signal", () => {
  test.use({ serviceWorkers: "block" });

  test.beforeAll(async () => {
    await dropClub(MATCH_MARK);
    const club = await makeClub(MATCH_MARK);
    const made = await makeEvent(club, "Singles Matchplay", {
      status: "live",
      event: { format: "match" },
      stages: [{ type: "Round Robin", format: "Match Play", scoringBasis: "gross" }],
      players: 2,
      flights: 1,
    });
    const [a, b] = made.players;
    const match = await prisma.match.create({
      data: {
        eventId: made.event.id,
        stageId: made.stages[0].id,
        groupId: made.flights[0].id,
        round: 1,
        playerAId: a.id,
        playerBId: b.id,
        teamAId: "",
        teamBId: "",
        holes: JSON.stringify(new Array(made.stages[0].holes).fill(null)),
      },
    });
    // The B side as the card labels it ("‹name› concedes", "Conceded by ‹name›."): the screen's own rule, read from the fixture's names.
    const [, bLabel] = distinctLabels([a.name, b.name]);
    duel = { club, eventId: made.event.id, stageId: made.stages[0].id, matchId: match.id, aName: a.name, bId: b.id, bLabel };
  });
  test.afterAll(async () => {
    await dropClub(MATCH_MARK);
  });

  const matchKey = () => `tourneyhq:pending-card:entry-match:holes:${duel.matchId}`;
  /** The match's holes as the row holds them. */
  const matchRow = async () =>
    JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: duel.matchId }, select: { holes: true } })).holes) as (string | null)[];
  /** A match nobody has played or settled: no holes, nobody conceded, pending. */
  const clearRow = async () => {
    const holes = (await matchRow()).length;
    await prisma.match.update({
      where: { id: duel.matchId },
      data: { holes: JSON.stringify(new Array(holes).fill(null)), forfeitedBy: "", scoreStatus: "pending", scoredAt: null, confirmedById: null, confirmedBy: "" },
    });
  };
  const keptOn = async (page: Page) =>
    JSON.parse((await page.evaluate((k) => window.localStorage.getItem(k), matchKey())) ?? "null") as (string | null)[] | null;

  /** The secretary opens the round on its match card, and waits until the card's hole buttons are drawn. */
  async function openMatchCard(page: Page) {
    await new ScoreEntryPage(page).open(duel.stageId);
    const toA = (n: number) => page.getByRole("button", { name: `Hole ${n} to ${duel.aName}`, exact: true });
    const halved = (n: number) => page.getByRole("button", { name: `Hole ${n} halved`, exact: true });
    await expect(toA(1)).toBeVisible({ timeout: 20_000 });
    return { toA, halved };
  }

  test("holes tapped with no signal are kept, said so, never 'Saved', and all arrive when the signal returns", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    await clearRow();
    const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
    try {
      await signIn(context, baseURL!, duel.club, duel.eventId);
      const page = await context.newPage();
      const errors: string[] = [];
      watchPageErrors(page, errors);
      const { toA, halved } = await openMatchCard(page);

      await context.setOffline(true);
      await page.evaluate(() => window.dispatchEvent(new Event("offline")));
      await toA(1).click();
      await halved(2).click();

      // Said under the score: kept on this phone, will send — and at no moment "Saved".
      const line = statusLine(page);
      await expect(line).toContainText("kept on this phone", { timeout: 20_000 });
      await expect(line).toHaveAttribute("data-staff-card-status", "unsent");
      expect(await line.textContent(), "the match card said Saved with no signal").not.toMatch(/Saved/);
      expect((await matchRow()).filter((h) => h !== null), "the row has holes the phone could not send").toEqual([]);
      await expect.poll(async () => (await keptOn(page))?.slice(0, 2), { message: "the phone does not hold the taps" }).toEqual(["A", "H"]);

      // A third tap, still with no signal: the line stays, and the phone holds all three.
      await toA(3).click();
      await expect(line).toContainText("kept on this phone");
      await expect.poll(async () => (await keptOn(page))?.slice(0, 3)).toEqual(["A", "H", "A"]);

      // The signal returns: every hole reaches the row, and only then does the card say Saved.
      await context.setOffline(false);
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await expect.poll(async () => (await matchRow()).slice(0, 3), { timeout: 30_000 }).toEqual(["A", "H", "A"]);
      await expect(line).toHaveAttribute("data-staff-card-status", "saved", { timeout: 20_000 });
      await expect(line).toHaveText("Saved.");
      expect(await keptOn(page), "the phone's copy is cleared once the club has it").toBeNull();
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test("a hole tapped with no signal survives the page being closed, and is sent when the card is opened again", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    await clearRow();
    let context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
    try {
      await signIn(context, baseURL!, duel.club, duel.eventId);
      const first = await context.newPage();
      const { toA } = await openMatchCard(first);

      await context.setOffline(true);
      await first.evaluate(() => window.dispatchEvent(new Event("offline")));
      await toA(1).click();
      await expect(statusLine(first)).toContainText("kept on this phone", { timeout: 20_000 });
      expect((await keptOn(first))?.[0], "the phone does not hold the tap").toBe("A");
      // The tab is lost with the hole unsent — the whole browser, with no signal (`putThePhoneAway`), so the row can
      // only get the hole from the card opened again below.
      const kept = await putThePhoneAway(context);
      expect((await matchRow())[0], "the row has a hole the phone never sent").toBeNull();

      context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block", storageState: kept });
      await signIn(context, baseURL!, duel.club, duel.eventId);
      const second = await context.newPage();
      const errors: string[] = [];
      watchPageErrors(second, errors);
      await openMatchCard(second);

      // The kept hole only adds to the club's card (which has none), so it goes by itself and lands in the row.
      await expect.poll(async () => (await matchRow())[0], { timeout: 30_000 }).toBe("A");
      await expect(statusLine(second)).toHaveText("Saved.", { timeout: 20_000 });
      expect(await keptOn(second)).toBeNull();
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test("a hole kept on the phone is not sent over a concession the committee recorded meanwhile, and the card says so", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    await clearRow();
    // Two devices: the secretary's phone on the course, and the committee's at the desk. Each its own context, so the
    // phone's signal and its kept card are its own.
    let phone = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
    const desk = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
    try {
      await signIn(phone, baseURL!, duel.club, duel.eventId);
      await signIn(desk, baseURL!, duel.club, duel.eventId);

      // The secretary taps hole 1 with no signal, and the tab is lost with it unsent.
      const first = await phone.newPage();
      const { toA } = await openMatchCard(first);
      await phone.setOffline(true);
      await first.evaluate(() => window.dispatchEvent(new Event("offline")));
      await toA(1).click();
      await expect(statusLine(first)).toContainText("kept on this phone", { timeout: 20_000 });
      expect((await keptOn(first))?.[0], "the phone does not hold the tap").toBe("A");
      const kept = await putThePhoneAway(phone);
      expect((await matchRow())[0], "the row has a hole the phone never sent").toBeNull();

      // Meanwhile the committee, at the desk with signal, records that the B side concedes — as a person does it.
      const committee = await desk.newPage();
      await openMatchCard(committee);
      await committee.getByRole("button", { name: `${duel.bLabel} concedes` }).click();
      await committee.getByRole("button", { name: "Record it" }).click();
      await expect(committee.getByText(`Conceded by ${duel.bLabel}.`), "the desk's concession was not taken").toBeVisible({ timeout: 20_000 });
      await expect
        .poll(async () => (await prisma.match.findUniqueOrThrow({ where: { id: duel.matchId }, select: { forfeitedBy: true } })).forfeitedBy, { timeout: 20_000 })
        .toBe(duel.bId);

      // The secretary opens the match again, with signal, on the phone that kept the hole.
      phone = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block", storageState: kept });
      await signIn(phone, baseURL!, duel.club, duel.eventId);
      const second = await phone.newPage();
      const errors: string[] = [];
      watchPageErrors(second, errors);
      await openMatchCard(second);

      // Said under the score, where the secretary looks: the club has this match settled, the kept hole was not sent.
      await expect(statusLine(second)).toContainText(RECOVERED_MATCH_SETTLED, { timeout: 20_000 });
      await expect(second.getByText(`Conceded by ${duel.bLabel}.`), "the card no longer shows the concession").toBeVisible();
      // The phone let go of its copy, so it is not offered again.
      await expect.poll(async () => keptOn(second), { message: "the phone still holds the copy it did not send" }).toBeNull();
      // And the club's row is as the committee left it: the concession stands, and no hole was written by itself.
      const after = await prisma.match.findUniqueOrThrow({ where: { id: duel.matchId }, select: { holes: true, forfeitedBy: true, scoreStatus: true } });
      expect(after.forfeitedBy, "the concession was cleared with nobody pressing anything").toBe(duel.bId);
      expect((JSON.parse(after.holes) as (string | null)[])[0], "the kept hole was sent over the concession").toBeNull();
      expect(errors).toEqual([]);
    } finally {
      await phone.close();
      await desk.close();
      await clearRow();
    }
  });
});
