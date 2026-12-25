import { randomInt } from "node:crypto";
import type { BrowserContextOptions } from "@playwright/test";
import { test, expect, closeAll, type Browser, type BrowserContext, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { prisma, makeClub, makeEvent, dropClub, signInWith, memberSession, dayIn } from "./rounds-fixture";
import { keepCardOf } from "./keep-on-play";
import { expectFitsAt320, buttonFaults, LONG_NAMES } from "./overflow";

/**
 * A CARD THE CLUB WILL NEVER TAKE IS SHOWN, KEPT AND NEVER SENT AGAIN (n13, 23 Dec 2026; rows KC1, K1, K2, K3, K8).
 *
 * The match a phone is keeping is taken down. The next tap is answered "This match is no longer on the club's list …
 * Your card is still on this phone: show it to the club." For that to be true the card has to be findable once the match
 * is gone, so both pages a player keeps a match on show it:
 *
 *   by the round code   /play, over "No match for you in …"
 *   signed in           /me/match, over "You have no match to keep …"
 *
 * On each: seen in 0 presses on 1 screen after a reload, with the pair, the round's word, the hole and the time; no request
 * to a match door on load, when the signal comes back, or in the next 20 seconds; still there with the signal lost; removed
 * in 2 presses, never in 1, and it stays gone. And two long names wrap on a 320px phone.
 *
 * The match is taken off the list as its row going (what taking down a play-off does; the press itself is the audit file's).
 * Its own throwaway club for each, invented names, `@example.invalid`, dropped in a `finally`.
 * WHAT IT CANNOT SEE: whose list a card is on (component rows KC2 to KC5), and a reload with no signal (no page is kept).
 */

const WALKED = ["desktop", "phone"];
test.describe.configure({ timeout: 180_000 });
test.afterAll(async () => {
  await prisma.$disconnect();
});

const markFor = (what: string, project: string) => `zz-keptcard-${what}-${project.replace(/[^a-z]/gi, "").toLowerCase()}`;
const phoneOf = (browser: Browser, use: BrowserContextOptions, baseURL: string): Promise<BrowserContext> =>
  browser.newContext({ ...use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ALPHABET = "ABCDEFGHJKMNPQRTWXYZ2346789";
const newCode = () => "ZZ" + Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

/** 3-c, and the block's own words, as ruled. */
const OFF_THE_LIST = "This match is no longer on the club's list, so nothing was saved. Your card is still on this phone: show it to the club.";
const HEADING = "Not saved: kept on this phone only";
const SHOW_IT = "The club does not have this. Show this screen to the club. It will not be sent again.";
const ASKS = "Remove this card from this phone? The club does not have it.";
/** The club's own clock and way of writing a day; which clock it is, is a component row (KC11). */
const WHEN = /Not taken by the club at \d{1,2}:\d{2}.* on .+\./;

type Door = {
  name: string;
  /** What the page says once it has drawn with the match gone: "no block" means nothing until this is on the screen. */
  drawn: RegExp;
  open: (page: Page, w: World) => Promise<void>;
};
type World = Awaited<ReturnType<typeof aFinal>>;

/** First against second, which is what makes it a final: a match of two NAMED players is called a match (`singleMatchIs`). */
async function aFinal(mark: string, names: readonly [string, string]) {
  const club = await makeClub(mark, { timeZone: "UTC" });
  const { event, stages, players, flights } = await makeEvent(club, "Winter Final", {
    status: "live",
    stages: [{ type: "Single Match Stage", format: "Match Play", scoringBasis: "gross", playedOn: dayIn("UTC") }],
    players: 2,
    flights: 1,
    event: { launchedAt: new Date(), format: "match", playerAccess: "code", scoreEntryBy: "players", scoreEntryWindow: "during" },
  });
  for (const [i, name] of names.entries()) await prisma.player.update({ where: { id: players[i].id }, data: { name } });
  const code = newCode();
  await prisma.stage.update({
    where: { id: stages[0].id },
    data: { accessCode: code, scoreInput: "hole-results", singleMatchRule: JSON.stringify({ kind: "seeds", a: 1, b: 2 }) },
  });
  const match = await prisma.match.create({
    data: { eventId: event.id, stageId: stages[0].id, groupId: flights[0].id, round: 1, playerAId: players[0].id, playerBId: players[1].id, holes: JSON.stringify(new Array(18).fill(null)) },
  });
  return { eventId: event.id, code, matchId: match.id, names, email: players[0].email! };
}

const DOORS: Record<"code" | "me", Door> = {
  code: {
    name: "the round code's page",
    drawn: /^No match for you in /,
    open: async (page, w) => {
      await page.goto("/play");
      await expect(page.getByLabel("Your code"), "/play has not drawn its code box").toBeEnabled({ timeout: 20_000 });
      await page.getByLabel("Your code").fill(w.code);
      await page.getByRole("button", { name: "Continue" }).click();
      await keepCardOf(page, w.names[0]);
    },
  },
  me: {
    name: "My match",
    drawn: /^You have no match to keep in this tournament\./,
    open: async (page, w) => {
      const { session } = await memberSession(w.eventId, w.email, w.names[0]);
      await signInWith(page.context(), new URL(test.info().project.use.baseURL!).origin, session, w.eventId);
      await page.goto("/me/match");
    },
  },
};

const whoWon = (page: Page, hole: number) => page.getByRole("group", { name: `Who won hole ${hole}`, exact: true });

/** The card is opened by this door, the match is taken off the club's list, and hole 1 is tapped: answered in 3-c's words. */
async function stopped(page: Page, door: Door, w: World) {
  await door.open(page, w);
  await expect(whoWon(page, 1), `${door.name} has not opened the match on hole 1`).toBeVisible({ timeout: 30_000 });
  const answer = whoWon(page, 1).getByRole("button", { name: new RegExp(`^Hole 1 to ${literal(w.names[0])}`) });
  await live(answer);
  await prisma.match.delete({ where: { id: w.matchId } });
  await answer.click();
  await expect(page.getByText(OFF_THE_LIST).first(), `${door.name} does not answer in 3-c's words`).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: /^Hole 1,/ }), "hole 1 does not read not saved").toHaveAccessibleName(/, not saved/i);
}

for (const which of ["code", "me"] as const) {
  const door = DOORS[which];
  test(`${door.name}: a card for a match taken off the list is found after a reload, never sent again, and removed in two presses`, async ({ browser, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
    const mark = markFor(which, testInfo.project.name);
    const phone = await phoneOf(browser, testInfo.project.use, baseURL!);
    const errors: string[] = [];
    try {
      const w = await aFinal(mark, ["Zz Ann", "Zz Bea"]);
      const page = await phone.newPage();
      watchPageErrors(page, errors, door.name);
      await stopped(page, door, w);

      // From here on, whatever is sent to a match door names the match.
      const sent: string[] = [];
      page.on("request", (r) => {
        if (r.method() === "POST" && (r.postData() ?? "").includes(w.matchId)) sent.push(r.url());
      });
      await page.reload();
      const gone = page.getByText(door.drawn);
      await expect(gone, `${door.name} has not drawn with the match gone`).toBeVisible({ timeout: 30_000 });
      const block = page.getByText(HEADING, { exact: true });
      await expect(block, "the kept card is not shown once its match is gone").toHaveCount(1, { timeout: 20_000 });
      await expect(block).toBeVisible();
      for (const words of ["Zz Ann v Zz Bea, final", OFF_THE_LIST, "Hole 1 won by Zz Ann.", SHOW_IT]) {
        await expect(page.getByText(words, { exact: true }), `the block does not say "${words}"`).toBeVisible();
      }
      await expect(page.getByText(WHEN), "the block does not say when the club did not take it").toBeVisible();

      // The signal goes and comes back, and a retry's 15 seconds pass: nothing is sent (a wait, because it is a silence that is asked).
      await phone.setOffline(true);
      await expect(block, "the kept card went with the signal").toBeVisible();
      await phone.setOffline(false);
      await page.waitForTimeout(20_000);
      expect(sent, "a kept card was sent again").toEqual([]);

      // With no signal again: asked first, Keep keeps it, Remove takes it off this phone.
      await phone.setOffline(true);
      const remove = page.getByRole("button", { name: "Remove from this phone", exact: true });
      await remove.click();
      await expect(page.getByText(ASKS, { exact: true }), "the only copy went on one press").toBeVisible();
      await page.getByRole("button", { name: "Keep", exact: true }).click();
      await expect(page.getByText(ASKS, { exact: true })).toHaveCount(0);
      await expect(block, "Keep did not keep it").toBeVisible();
      await remove.click();
      await page.getByRole("button", { name: "Remove", exact: true }).click();
      await expect(block, "Remove did not take it off the phone").toHaveCount(0);
      await phone.setOffline(false);
      await page.reload();
      await expect(gone, `${door.name} has not drawn after the card was removed`).toBeVisible({ timeout: 30_000 });
      await expect(block, "a removed card came back").toHaveCount(0);
      expect(sent, "a kept card was sent again").toEqual([]);
    } finally {
      await closeAll(phone);
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test(`${door.name}: a kept card between two long names fits a 320px phone (K8)`, async ({ browser, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
    const mark = markFor(`${which}-long`, testInfo.project.name);
    const phone = await phoneOf(browser, testInfo.project.use, baseURL!);
    const errors: string[] = [];
    try {
      const w = await aFinal(mark, LONG_NAMES);
      const page = await phone.newPage();
      watchPageErrors(page, errors, door.name);
      await stopped(page, door, w);
      const pair = page.getByText(`${LONG_NAMES[0]} v ${LONG_NAMES[1]}, final`, { exact: true });
      const remove = page.getByRole("button", { name: "Remove from this phone", exact: true });
      await expectFitsAt320(page, page.locator("main"), `${door.name} with a kept card`, [page.getByText(HEADING, { exact: true }), pair, remove]);

      // As the hand finds it, on that phone: the press, and the two it asks with.
      await page.setViewportSize({ width: 320, height: 568 });
      expect(await buttonFaults(page, "Remove from this phone")).toEqual([]);
      await remove.click();
      await expect(page.getByText(ASKS, { exact: true })).toBeVisible();
      expect(await buttonFaults(page, "Keep")).toEqual([]);
    } finally {
      await closeAll(phone);
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
}
