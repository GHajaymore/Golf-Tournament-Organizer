import type { BrowserContext, Locator, Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { keepCardOf } from "./keep-on-play";
import { live } from "./live";
import { overflowing } from "./overflow";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, memberSession, signIn, signInWith, CARD_PARS } from "./rounds-fixture";

/**
 * WHOEVER SET A CASUAL ROUND UP FINISHES IT ON THE ROUND'S OWN SCREEN, IN ONE PRESS, OR TWO WHEN ASKED (design of 2 Jan 2027,
 * cure 2; Golf's acceptance 1 to 9; UI/UX Lead, 2 Jan 2027; QA 96.5, point 4). Written before the build, from the rulings.
 *
 * Walked as the HOST, as a FRIEND ON THE ROUND CODE and as a FRIEND SIGNED IN, on a phone at 393 and at 320. The money's
 * arithmetic is proved on real rows (`a-casual-round-is-finished-by-its-host.audit.test.ts`); this is what only a screen shows:
 * that the tick is drawn, to whom, where, how many presses it takes, what a second tap does, and that it fits.
 *
 *   1. ONE PRESS. Ann v Bea, $9.00 skins, won 5 and 3 after 15, nobody scoring 16 to 18. The host's money card says a game
 *      waits, with the tick at its foot. One press: "Bea Zed pays Ann Zed $3.00", the tick ticked, the finished note. The
 *      money in full and the player's own Money say the same before and after. One more press unticks it: the sentence is
 *      back, and the handover and the note are gone. No new screen, no way back needed.
 *   2. A SECOND TAP. The same pixel tapped again a quarter of a second later: on even holes the round is finished and stays
 *      finished (the second tap does not open it again); where the press asks, the round is not finished (the second tap
 *      does not answer the question). Both taps are on one remembered pixel OF THE SCREEN, and the page is not moved
 *      between them: a finger comes down where it came down before, wherever the page has gone.
 *   3. TWO WHEN ASKED. The same match kept by who won each hole, no stroke anywhere, skins on it: the tick asks "Nobody has a
 *      score in this round ...", with "Finish anyway" and "Not yet". Two presses finish it. A friend on the round code, who
 *      could tap a hole before, is then refused in the words for two friends where the press was, is offered no tick, and
 *      the hole is not written.
 *   4. ONE SIDE'S STROKES ONLY (QA 97.2, point 2). Stroke cards where Ann has three holes, Bea none, and no hole of the match
 *      has a result: the host is still offered the tick, and it asks, naming Bea and holes 1, 2 and 3.
 *   5. EVERY HOLE IN (acceptance 7). The round finished itself: the handover is printed and no tick is drawn.
 *   6. A FRIEND SIGNED IN sees the sentence, ending with who can finish it, and no tick; finished, the handover and no tick.
 *   7. LONG NAMES AT 320. Two names of thirty letters and more with no space: the tick, the question with its two buttons and
 *      the handover all stay inside the screen.
 *
 * BY HAND: pot 2 x 9.00 = 18.00. After 15, Ann 10 skins and Bea 5: 18.00 / 15 = 1.20; Ann 12.00 - 9.00 = +3.00, Bea 6.00 -
 * 9.00 = -3.00: Bea pays Ann $3.00. Every hole in and Bea winning 16 to 18: Ann 10, Bea 8, 1.00 a skin: Bea pays Ann $1.00.
 *
 * Every round is a throwaway personal club with invented names, dropped in a `finally`.
 */

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

const ANN = "Ann Zed";
const BEA = "Bea Zed";
const AFTER_15 = "ABABABABABAAAAA...";
const ALL_18 = "ABABABABABAAAAABBB";
const A_GAME_WAITS = "A game with money in it is not final yet. What everybody owes can change until then.";
const UNDER_THE_TICK = "Nobody is playing any more holes. The money is worked out on the holes that were played.";
const FINISHED_NOTE = "Finished. Untick it and friends can score again, and the money waits again. Nothing is lost either way.";
const NOBODY_SCORED = "No skins game in this round has a score on its holes, so every skins stake goes back. Finish anyway?";
const FINISHED_BY_THE_HOST = "Whoever set this round up has finished it, so nothing was saved. If a score is missing or wrong, tell them.";
const ALPHABET = "ABCDEFGHJKMNPQRTWXYZ2346789";
const newCode = () => "ZZ" + Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join("");

/** Par on a hole won, one over on a hole lost or halved, nothing where the match has no result: each side's card of `holes`. */
const cardOf = (holes: string, side: "A" | "B"): (number | null)[] => [...holes].map((won, hole) => (won === "." ? null : CARD_PARS[hole] + (won === side ? 0 : 1)));

interface Made {
  eventId: string;
  stageId: string;
  matchId: string;
  code: string;
  /** The friend's own sign-in: a player's seat in the round. */
  friendSession: string;
}

/**
 * A casual match with $9 skins, its host signed in on this phone. `cards`: kept on gross stroke cards, as given. No `cards`:
 * kept by who won each hole. Written to the table as `match-setup.ts` writes one.
 */
async function casualRound(
  context: BrowserContext,
  baseURL: string,
  mark: string,
  o: { holes: string; cards?: { A: (number | null)[]; B: (number | null)[] }; names?: [string, string] },
): Promise<Made> {
  const [ann, bea] = o.names ?? [ANN, BEA];
  const club = await makeClub(mark, { plan: "free", planTermsApply: true });
  await prisma.organization.update({ where: { id: club.orgId }, data: { kind: "personal" } });
  const host = await prisma.user.findUniqueOrThrow({ where: { id: club.userId } });
  const course = await prisma.course.create({
    data: {
      organizationId: club.orgId,
      name: `${mark} Fairway Meadows`,
      pars: JSON.stringify(CARD_PARS),
      strokeIndex: JSON.stringify([7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14]),
      yards: JSON.stringify(new Array(18).fill(380)),
    },
    select: { id: true, name: true },
  });
  const { event, stages, players } = await makeEvent(club, "Sunday Match", {
    status: "live",
    stages: [{ type: "Round Robin", format: "Match Play", scoringBasis: "gross" }],
    players: 2,
    event: {
      shape: "match",
      format: "match",
      moneyMode: "none",
      course: course.name,
      courseId: course.id,
      customPars: "",
      customStrokeIndex: "",
      playerAccess: "code",
      scoreEntryBy: "players",
      scoreEntryWindow: "during",
      expiresAt: new Date(Date.now() + 20 * 60 * 60_000),
    },
  });
  const stageId = stages[0].id;
  const code = newCode();
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId: course.id } });
  await prisma.stage.update({ where: { id: stageId }, data: { courseId: course.id, accessCode: code, ...(o.cards ? { scoreInput: "gross-cards" } : {}) } });
  const group = await prisma.group.create({ data: { eventId: event.id, name: "A", position: 0 }, select: { id: true } });
  // The host plays in it, under their own address. Both scratch.
  await prisma.player.update({ where: { id: players[0].id }, data: { name: ann, email: host.email, handicap: 0, groupId: group.id } });
  await prisma.player.update({ where: { id: players[1].id }, data: { name: bea, handicap: 0, groupId: group.id } });
  const match = await prisma.match.create({
    data: {
      eventId: event.id,
      stageId,
      groupId: group.id,
      round: 1,
      playerAId: players[0].id,
      playerBId: players[1].id,
      holes: JSON.stringify([...o.holes].map((won) => (won === "." ? null : won))),
    },
    select: { id: true },
  });
  const { cards } = o;
  if (cards) {
    for (const slot of ["A", "B"] as const) {
      await prisma.matchScorecard.create({ data: { eventId: event.id, matchId: match.id, slot, strokes: JSON.stringify(cards[slot]) } });
    }
  }
  await prisma.skinsPot.create({
    data: { eventId: event.id, stageId, net: false, scope: "full", groupKey: "", buyInCents: 900, entrants: { create: players.map((p) => ({ playerId: p.id, confirmed: true })) } },
  });
  const friend = await memberSession(event.id, players[1].email, bea);
  await signIn(context, baseURL, club, event.id);
  return { eventId: event.id, stageId, matchId: match.id, code, friendSession: friend.session };
}

const finishedAt = async (stageId: string) => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { closedAt: true } })).closedAt;
const words = async (part: Locator) => (await part.innerText()).replace(/\s+/g, " ").trim();

/** The parts of the round's screen this spec reads: the money card, the tick at its foot, and the question. */
function parts(page: Page) {
  const money = page.locator('section[aria-label="The money"]');
  const tick = money.locator("label", { hasText: "This round is finished" });
  return { money, tick, box: tick.locator('input[type="checkbox"]'), ask: money.getByRole("group", { name: "Finish the round anyway?" }) };
}

/** The host's own page, drawn: the round's one screen and its money card. */
async function theRoundsScreen(page: Page) {
  await page.goto(`/dashboard?bust=${Date.now()}`);
  await expect(page.getByRole("heading", { level: 1, name: "The round" }), "PRECONDITION: the host is not shown the casual round's one screen").toBeVisible({ timeout: 30_000 });
  const p = parts(page);
  await expect(p.money, "PRECONDITION: the round's screen draws no money card").toBeVisible({ timeout: 20_000 });
  return p;
}

/** The presses this page sends from now on (a press is a POST to an action), and whether any is still out. */
type Saves = { sent: number; out: number; heard: number };
function savesOf(page: Page): Saves {
  const saves: Saves = { sent: 0, out: 0, heard: 0 };
  const mine = new Set<unknown>();
  page.on("request", (req) => {
    if (req.method() !== "POST" || !req.headers()["next-action"]) return;
    mine.add(req);
    saves.sent++;
    saves.out++;
  });
  const done = (req: unknown) => {
    if (!mine.delete(req)) return;
    saves.out--;
    saves.heard = Date.now();
  };
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  return saves;
}
const settled = (saves: Saves, what: string) => expect.poll(() => saves.out === 0 && Date.now() - saves.heard > 700, { timeout: 30_000, message: `${what}: a press is still out` }).toBe(true);

test.beforeEach(async ({}, testInfo) => {
  test.skip(testInfo.project.name === "desktop", "a casual round is kept on a phone: walked at 393 and at 320");
});

test("ONE PRESS: the host ticks This round is finished at the foot of the money card and Bea pays Ann $3.00; one more press unticks it and the money waits again", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "host");
  const mark = `zz-finish-one-${testInfo.project.name}`;
  try {
    const made = await casualRound(context, baseURL!, mark, { holes: AFTER_15, cards: { A: cardOf(AFTER_15, "A"), B: cardOf(AFTER_15, "B") } });

    await test.step("before: the player's own Money says the pot waits, and calls nobody square", async () => {
      await page.goto(`/me/money?bust=${Date.now()}`);
      const main = page.getByRole("main");
      // The sentence can stand twice on this page: under the one-number card (Money itself) and on the pots, which may be
      // folded under More. Whichever is drawn first is read; the figure's own label is the part that is always on show.
      // A casual round's own Money has no ledger line unless its costs are split, so the sentence is the whole of it.
      await expect(main.getByText(A_GAME_WAITS).first(), "Money does not say that a game waits").toBeVisible({ timeout: 30_000 });
      await expect(main.getByText(/You're square(?! so far)/), "Money calls the host square while the skins wait").toHaveCount(0);
      await expect(main.getByText("no pot changed hands"), "Money says no pot changed hands while a pot waits").toHaveCount(0);
    });

    const { money, tick, box } = await theRoundsScreen(page);
    await test.step("before: the card says a game waits, prints no handover, and the tick stands at its foot, unticked, with its one line", async () => {
      await expect(money).toContainText(A_GAME_WAITS);
      const said = await words(money);
      expect(said, "a handover is printed while three holes could still be played").not.toMatch(/ pays [^\n]*\$\d/);
      expect(said, "Everyone's square is printed while the skins wait").not.toContain("square.");
      await expect(tick, "THE HOST IS NOT OFFERED THE PRESS: no 'This round is finished' in the money card of the round's own screen").toBeVisible({ timeout: 20_000 });
      await expect(box).not.toBeChecked();
      await expect(tick).toContainText(UNDER_THE_TICK);
      expect(said, "the host's hint is drawn as well as the tick's own line: three sentences for one press (UI/UX Lead, 2 Jan 2027)").not.toContain("When nobody is playing on, tick");
      // At the foot: nothing of the card's answer is drawn under the tick.
      const [cardBox, tickBox] = [await money.boundingBox(), await tick.boundingBox()];
      expect(tickBox!.y + tickBox!.height, "the tick is not in the lower half of the money card").toBeGreaterThan(cardBox!.y + cardBox!.height / 2);
      expect(await finishedAt(made.stageId), "PRECONDITION: the round is already finished").toBeNull();
    });

    const saves = savesOf(page);
    const address = page.url();
    await test.step("one press finishes it: the handover, the tick ticked, the note, on the same screen", async () => {
      await live(box, "This round is finished");
      await tick.click();
      await expect.poll(() => finishedAt(made.stageId), { timeout: 30_000, message: "the tick was pressed and the round is not finished" }).not.toBeNull();
      await expect(money, "18.00 over fifteen skins is 1.20: Bea pays Ann $3.00").toContainText(`${BEA} pays ${ANN} $3.00`, { timeout: 20_000 });
      await expect(box).toBeChecked();
      await expect(money).toContainText(FINISHED_NOTE);
      await expect(money, "the waiting sentence is still printed on a finished round").not.toContainText(A_GAME_WAITS);
      await settled(saves, "the tick");
      expect(saves.sent, "BUDGET: finishing on even holes is one press").toBe(1);
      expect(page.url(), "BUDGET: finishing took the host to another screen").toBe(address);
    });

    await test.step("the money in full and the host's own Money say the same", async () => {
      await page.goto(`/group-games?bust=${Date.now()}`);
      const result = page.getByRole("region", { name: "Where the money ends up" });
      await expect(result, "the money in full draws no result for the finished round").toBeVisible({ timeout: 30_000 });
      await expect(result).toContainText(`${BEA} pays ${ANN} $3.00`);
      await page.goto(`/me/money?bust=${Date.now()}`);
      const main = page.getByRole("main");
      await expect(main.getByText(/You're up on this round/).first(), "Money does not say the host is up").toBeVisible({ timeout: 30_000 });
      await expect(main.getByText("+$3.00").first()).toBeVisible();
      await expect(main.getByText("so far"), "Money still says 'so far' on a finished round").toHaveCount(0);
    });

    await test.step("one more press unticks it: the sentence is back, the handover and the note are gone", async () => {
      const again = await theRoundsScreen(page);
      await expect(again.box).toBeChecked();
      const more = savesOf(page);
      await live(again.box, "This round is finished, ticked");
      await again.tick.click();
      await expect.poll(() => finishedAt(made.stageId), { timeout: 30_000, message: "the untick was pressed and the round is still finished" }).toBeNull();
      await expect(again.money).toContainText(A_GAME_WAITS, { timeout: 20_000 });
      await expect(again.box).not.toBeChecked();
      const said = await words(again.money);
      expect(said, "the handover is still printed on a round that is open again").not.toMatch(/ pays [^\n]*\$\d/);
      expect(said, "the finished note is still printed").not.toContain("Finished.");
      expect(await again.ask.count(), "the untick asked a question: nothing is lost, so nothing is asked").toBe(0);
      await settled(more, "the untick");
      expect(more.sent, "BUDGET: unticking is one press").toBe(1);
    });
    expect(errors, "the pages threw").toEqual([]);
  } finally {
    await dropClub(mark);
  }
});

/** What each tap came down on, read at the press, before the screen has answered it. */
async function noteTaps(page: Page): Promise<string[]> {
  const taps: string[] = [];
  await page.exposeFunction("zzFinishTapCameDownOn", (what: string) => {
    taps.push(what);
  });
  await page.evaluate(() => {
    addEventListener(
      "pointerdown",
      (e) => {
        const under = document.elementFromPoint(e.clientX, e.clientY);
        const control = under?.closest("button, label");
        const said = (el: Element) => (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
        const what = control ? `the ${control.tagName.toLowerCase()} "${said(control)}"${control.hasAttribute("data-held") ? " (held)" : ""}` : under && said(under) ? `the words "${said(under)}"` : "nothing";
        void (window as unknown as { zzFinishTapCameDownOn: (what: string) => Promise<void> }).zzFinishTapCameDownOn(what);
      },
      true,
    );
  });
  return taps;
}

/**
 * THE PAIR: the tick, and the same pixel OF THE SCREEN a quarter of a second later. The place is measured once, in the
 * window's own coordinates, after the page has been stood still with the tick a little under the middle; nothing scrolls
 * the page between the taps but the page itself.
 */
async function tapTwice(page: Page, tick: Locator): Promise<{ gap: number; at: { x: number; y: number } }> {
  await page.addStyleTag({ content: "* { overflow-anchor: none !important }" });
  await tick.scrollIntoViewIfNeeded();
  const first = (await tick.boundingBox())!;
  await page.evaluate((top) => window.scrollBy(0, top - innerHeight * 0.55), first.y + first.height / 2);
  await page.waitForTimeout(250);
  const r = (await tick.boundingBox())!;
  // The tick's own box and the words beside it are one label: the tap comes down on the words, as a thumb does.
  const at = { x: Math.round(r.x + Math.min(r.width / 2, 120)), y: Math.round(r.y + 12) };
  const t0 = Date.now();
  await page.mouse.click(at.x, at.y);
  await new Promise<void>((ok) => setTimeout(ok, Math.max(0, t0 + 250 - Date.now())));
  const gap = Date.now() - t0;
  await page.mouse.click(at.x, at.y);
  return { gap, at };
}

for (const kind of ["even", "asked"] as const) {
  const says =
    kind === "even"
      ? "A SECOND TAP on even holes: the round is finished by the first tap and is not opened again by the second"
      : "A SECOND TAP where the press asks: the round is not finished, and the question is still open to be read";
  test(says, async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const mark = `zz-finish-tap-${kind}-${testInfo.project.name}`;
    try {
      // Asked: Ann has 16 to 18 in and Bea has not, so the tick asks first.
      const annsCard = kind === "even" ? cardOf(AFTER_15, "A") : cardOf(AFTER_15, "A").map((s, hole) => (hole >= 15 ? CARD_PARS[hole] : s));
      const made = await casualRound(context, baseURL!, mark, { holes: AFTER_15, cards: { A: annsCard, B: cardOf(AFTER_15, "B") } });
      const { tick, box, ask } = await theRoundsScreen(page);
      await expect(tick, "PRECONDITION: the host is not offered the tick").toBeVisible({ timeout: 20_000 });
      await live(box, "This round is finished");
      const saves = savesOf(page);
      const taps = await noteTaps(page);
      const { gap, at } = await tapTwice(page, tick);

      await page.waitForTimeout(800);
      await settled(saves, says);
      await page.waitForTimeout(400);
      await settled(saves, says);

      const finished = (await finishedAt(made.stageId)) !== null;
      const [first = "nothing the page saw", second = "nothing the page saw"] = taps;
      const said = `${page.viewportSize()?.width ?? 0} px wide, ${gap} ms apart at (${at.x}, ${at.y}) of the screen: the first tap came down on ${first}, the second on ${second}; presses sent ${saves.sent}; the round is ${finished ? "finished" : "open"}`;
      testInfo.annotations.push({ type: "tries", description: said });
      expect(gap, `CONTROL: the second tap left this machine ${gap} ms after the first, which says nothing about a double tap`).toBeLessThan(450);
      expect(taps.length, `CONTROL: the page saw ${taps.length} taps, not two: ${said}`).toBe(2);
      expect(first, `CONTROL: the first tap did not come down on the tick: ${said}`).toContain("This round is finished");
      if (kind === "even") {
        expect(finished, `A DOUBLE TAP FINISHED THE ROUND AND OPENED IT AGAIN, or never finished it: ${said}`).toBe(true);
        expect(saves.sent, `the second tap sent a press of its own: ${said}`).toBe(1);
        await expect(box, "the round is finished and the tick is not ticked").toBeChecked({ timeout: 20_000 });
      } else {
        expect(finished, `A DOUBLE TAP ANSWERED THE QUESTION THE FIRST TAP ASKED, and nobody read it: ${said}`).toBe(false);
        expect(saves.sent, `the second tap sent a press of its own: ${said}`).toBe(1);
        await expect(ask, "the question is not on the screen after the pair").toBeVisible({ timeout: 20_000 });
        await expect(ask).toContainText("has no score on holes 16, 17 and 18");
        await expect(ask).toContainText("Finish anyway?");
      }
    } finally {
      await dropClub(mark);
    }
  });
}

test("TWO WHEN ASKED: no stroke anywhere, so the tick asks; Not yet leaves it open, Finish anyway finishes it, and a friend on the round code is then refused where the press was, with no tick of their own", async ({ page, context, browser, baseURL }, testInfo) => {
  test.setTimeout(300_000);
  const mark = `zz-finish-asked-${testInfo.project.name}`;
  const friendCtx = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] }, serviceWorkers: "block", viewport: page.viewportSize() ?? undefined });
  try {
    // Ann 2 up after 12, kept by who won each hole: the match is still out, and nobody has a stroke.
    const made = await casualRound(context, baseURL!, mark, { holes: "ABABABABABAA......" });
    const stored = async () => (JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: made.matchId }, select: { holes: true } })).holes) as (string | null)[]).slice(12, 15).join(",");

    const friend = await friendCtx.newPage();
    const tap = async (n: number) => {
      const group = friend.getByRole("group", { name: `Who won hole ${n}` });
      await expect(group, `the friend's card does not offer hole ${n}`).toBeVisible({ timeout: 15_000 });
      await group.getByRole("button", { name: new RegExp(`^Hole ${n} to ${BEA}`) }).click();
    };
    await test.step("CONTROL: while the round is open the friend on the code taps hole 13 and it is stored", async () => {
      await friend.goto("/play");
      await expect(friend.getByLabel("Your code")).toBeVisible({ timeout: 20_000 });
      await friend.getByLabel("Your code").fill(made.code);
      await friend.getByRole("button", { name: "Continue" }).click();
      await keepCardOf(friend, BEA);
      await tap(13);
      await expect.poll(stored, { timeout: 15_000, message: "the open round did not store the friend's hole 13" }).toBe("B,,");
    });

    const { money, tick, box, ask } = await theRoundsScreen(page);
    await expect(tick, "THE HOST IS NOT OFFERED THE PRESS on a match kept by who won each hole").toBeVisible({ timeout: 20_000 });
    await live(box, "This round is finished");
    const saves = savesOf(page);

    await test.step("the first press asks, in the ruled sentence, with Finish anyway and Not yet, and finishes nothing", async () => {
      await tick.click();
      await expect(ask, "the tick was pressed and nothing was asked").toBeVisible({ timeout: 30_000 });
      await expect(ask).toContainText(NOBODY_SCORED);
      expect(await words(ask), "a figure in the question: the amount can still change").not.toMatch(/\$\d/);
      await expect(ask.getByRole("button", { name: "Finish anyway", exact: true })).toBeVisible();
      await expect(ask.getByRole("button", { name: "Not yet", exact: true })).toBeVisible();
      await expect(ask.getByRole("button", { name: /Keep playing|Close anyway|Keep it open/ }), "the question speaks in a tournament's words, or says Keep playing").toHaveCount(0);
      expect(await finishedAt(made.stageId), "the round was finished by a press that only asked").toBeNull();
    });

    await test.step("Finish anyway: two presses in all, the round is finished and nobody is named as owing skins", async () => {
      // Read, not raced: the yes takes no tap for a moment after it comes up.
      await page.waitForTimeout(700);
      await ask.getByRole("button", { name: "Finish anyway", exact: true }).click();
      await expect.poll(() => finishedAt(made.stageId), { timeout: 30_000, message: "Finish anyway was pressed and the round is not finished" }).not.toBeNull();
      await expect(box).toBeChecked({ timeout: 20_000 });
      await settled(saves, "Finish anyway");
      expect(saves.sent, "BUDGET: finishing where the press asks is two presses").toBe(2);
      expect(await words(money), "no skin could be won, so every stake goes back: nobody pays anybody for skins").not.toMatch(/ pays [^\n]*\$\d/);
    });

    await test.step("the friend on the code taps hole 14: refused in the words for two friends, where the press was, and not stored", async () => {
      await tap(14);
      const said = friend.getByRole("status").filter({ hasText: "Whoever set this round up has finished it" });
      await expect(said, "the refusal was not said beside the friend's card").toBeVisible({ timeout: 20_000 });
      await expect(said).toContainText(FINISHED_BY_THE_HOST);
      const refusal = await words(said);
      expect(refusal, "the refusal names somebody, or the committee").not.toMatch(new RegExp(`${ANN}|${BEA}|committee`));
      expect(await stored(), "the finished round took the friend's tap").toBe("B,,");
      await expect(friend.getByText("This round is finished"), "A FRIEND ON THE ROUND CODE IS OFFERED THE TICK").toHaveCount(0);
    });

    await test.step("Not yet: unticked and ticked again, the question comes back, and Not yet leaves the round open", async () => {
      await page.waitForTimeout(700);
      await tick.click();
      await expect.poll(() => finishedAt(made.stageId), { timeout: 30_000, message: "the untick was pressed and the round is still finished" }).toBeNull();
      await expect(box).not.toBeChecked({ timeout: 20_000 });
      await page.waitForTimeout(700);
      await tick.click();
      await expect(ask, "the second tick did not ask").toBeVisible({ timeout: 30_000 });
      await ask.getByRole("button", { name: "Not yet", exact: true }).click();
      await expect(ask, "Not yet did not put the question away").toHaveCount(0);
      await settled(saves, "Not yet");
      expect(await finishedAt(made.stageId), "Not yet finished the round").toBeNull();
      await expect(box).not.toBeChecked();
    });
  } finally {
    await friendCtx.close();
    await dropClub(mark);
  }
});

test("ONE SIDE'S STROKES ONLY and no hole with a result: the host is still offered the tick, and it asks, naming Bea and holes 1, 2 and 3", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const mark = `zz-finish-one-side-${testInfo.project.name}`;
  try {
    const none = "..................";
    const made = await casualRound(context, baseURL!, mark, {
      holes: none,
      cards: { A: CARD_PARS.map((par, hole) => (hole < 3 ? par : null)), B: CARD_PARS.map(() => null) },
    });
    const { tick, box, ask } = await theRoundsScreen(page);
    await expect(
      tick,
      "THE HOST IS NOT OFFERED THE PRESS over exactly the uneven pot the question exists for: Ann has strokes on three holes, Bea has none, and no hole of the match has a result (QA 97.2, point 2)",
    ).toBeVisible({ timeout: 20_000 });
    await live(box, "This round is finished");
    await tick.click();
    await expect(ask, "the tick was pressed and nothing was asked").toBeVisible({ timeout: 30_000 });
    await expect(ask).toContainText(`${BEA} has no score on holes 1, 2 and 3, and ${ANN} has.`);
    await expect(ask).toContainText(`${BEA} cannot win a skin on those holes.`);
    expect(await finishedAt(made.stageId), "the round was finished by a press that only asked").toBeNull();
  } finally {
    await dropClub(mark);
  }
});

test("EVERY HOLE IN: the round finished itself, Bea pays Ann $1.00, and no tick is drawn", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const mark = `zz-finish-all-in-${testInfo.project.name}`;
  try {
    await casualRound(context, baseURL!, mark, { holes: AFTER_15, cards: { A: cardOf(ALL_18, "A"), B: cardOf(ALL_18, "B") } });
    const { money, tick } = await theRoundsScreen(page);
    await expect(money, "18.00 over eighteen skins is 1.00: Ann 10, Bea 8").toContainText(`${BEA} pays ${ANN} $1.00`, { timeout: 20_000 });
    await expect(tick, "a tick is drawn on a round that finished itself: a second answer to one question").toHaveCount(0);
  } finally {
    await dropClub(mark);
  }
});

test("A FRIEND SIGNED IN sees the sentence with who can finish it and no tick; once it is finished, the handover and still no tick", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const mark = `zz-finish-friend-${testInfo.project.name}`;
  try {
    const made = await casualRound(context, baseURL!, mark, { holes: AFTER_15, cards: { A: cardOf(AFTER_15, "A"), B: cardOf(AFTER_15, "B") } });
    await context.clearCookies();
    await signInWith(context, baseURL!, made.friendSession, made.eventId);
    await page.goto(`/entry?bust=${Date.now()}`);
    await expect(page.getByRole("heading", { level: 1, name: "The round" }), "PRECONDITION: a friend signed in is not shown the round's one screen at /entry").toBeVisible({ timeout: 30_000 });
    const { money, tick } = parts(page);
    await expect(money, "PRECONDITION: the friend's screen draws no money card").toBeVisible({ timeout: 20_000 });
    await expect(money).toContainText(A_GAME_WAITS);
    await expect(money, "the friend is not told who can finish the round").toContainText("whoever set the round up can finish it.");
    await expect(tick, "A FRIEND IS OFFERED THE TICK").toHaveCount(0);
    const said = await words(money);
    expect(said, "the friend's sentence names a hole or an amount owed").not.toMatch(/hole \d| pays /);

    // As the host's tick leaves it.
    await prisma.stage.update({ where: { id: made.stageId }, data: { closedAt: new Date() } });
    await page.goto(`/entry?bust=${Date.now()}`);
    const after = parts(page);
    await expect(after.money).toContainText(`${BEA} pays ${ANN} $3.00`, { timeout: 30_000 });
    await expect(after.tick, "A FRIEND IS OFFERED THE UNTICK").toHaveCount(0);
  } finally {
    await dropClub(mark);
  }
});

test("LONG NAMES AT 320: the tick, the question with its two buttons and the handover stay inside the screen", async ({ page, context, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "small-phone", "the narrowest phone is where a long name runs off");
  test.setTimeout(180_000);
  const mark = `zz-finish-long-${testInfo.project.name}`;
  // Invented, thirty letters and more, no space to wrap at.
  const long: [string, string] = ["Annabellamariechristinawoodhouse", "Beatrixwilhelminaharringtonsmythe"];
  try {
    const annsCard = cardOf(AFTER_15, "A").map((s, hole) => (hole >= 15 ? CARD_PARS[hole] : s));
    const made = await casualRound(context, baseURL!, mark, { holes: AFTER_15, cards: { A: annsCard, B: cardOf(AFTER_15, "B") }, names: long });
    const { money, tick, box, ask } = await theRoundsScreen(page);
    const wide = page.viewportSize()?.width ?? 0;
    expect(wide, "PRECONDITION: this project is not 320 wide").toBe(320);
    const inside = async (part: Locator, what: string) => {
      const r = (await part.boundingBox())!;
      expect([r.x >= 0, r.x + r.width <= wide + 1], `${what} is not inside the screen: ${Math.round(r.x)} to ${Math.round(r.x + r.width)} of ${wide}`).toEqual([true, true]);
    };

    await expect(tick, "PRECONDITION: the host is not offered the tick").toBeVisible({ timeout: 20_000 });
    expect(await overflowing(page), "before the press something runs off the screen").toEqual([]);
    await inside(tick, "the tick and its line");
    expect((await tick.boundingBox())!.height, "the tick's label is under 44 px high: the whole label is the target").toBeGreaterThanOrEqual(44);

    await live(box, "This round is finished");
    await tick.click();
    await expect(ask, "the tick was pressed and nothing was asked").toBeVisible({ timeout: 30_000 });
    await expect(ask).toContainText(`${long[1]} has no score on holes 16, 17 and 18, and ${long[0]} has.`);
    expect(await overflowing(page), "with the question open something runs off the screen").toEqual([]);
    for (const name of ["Finish anyway", "Not yet"]) {
      const button = ask.getByRole("button", { name, exact: true });
      await inside(button, `the button ${name}`);
      expect((await button.boundingBox())!.height, `the button ${name} is under 44 px high`).toBeGreaterThanOrEqual(44);
    }

    await page.waitForTimeout(700);
    await ask.getByRole("button", { name: "Finish anyway", exact: true }).click();
    await expect.poll(() => finishedAt(made.stageId), { timeout: 30_000, message: "Finish anyway was pressed and the round is not finished" }).not.toBeNull();
    // By hand: Ann 10 and the three she alone scored, 13 of 18 skins at 1.00, less 9.00: Bea pays Ann $4.00.
    await expect(money).toContainText(`${long[1]} pays ${long[0]} $4.00`, { timeout: 20_000 });
    expect(await overflowing(page), "with the handover printed something runs off the screen").toEqual([]);
    await inside(money, "the money card");
  } finally {
    await dropClub(mark);
  }
});

test.afterAll(async () => {
  await prisma.$disconnect();
});
