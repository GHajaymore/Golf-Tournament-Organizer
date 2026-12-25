import { test, expect, closeAll, type Browser, type Page } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { keepCardOf } from "./keep-on-play";

/**
 * A PHONE THAT IS BEHIND NEVER WRITES OVER A NEWER HOLE ON A ROUND-CODE MATCH CARD (F1 part 2, 7 Dec 2026).
 *
 * `savePlayMatchCard` has taken the card the phone READ since #1506, but the phone never sent it, so a phone
 * showing an old card wrote its own over what another phone had saved. `PlayClient` now sends it. The audit
 * test proves the server's half on rows; this presses the phone's half, as the people who would.
 *
 *   control    one phone saves hole 1 and hole 2, then changes its OWN hole 2 from 4 to 5: it lands with no refusal
 *              (a control for A's own change; with the page's props refreshed after each save it does not by itself
 *              prove where `read` comes from)
 *   keeps      a second phone, still showing the card as it was before either, saves hole 5: the first phone's
 *              holes 1 and 2 are still in the row
 *   scores on  the second phone then saves hole 6: the row still holds the first phone's holes 1 and 2, and the
 *              second phone's own screen now shows them (it took in the card the server returned). Before that,
 *              every save after a phone's first sent its screen's blank holes against a `read` that held the other
 *              phone's values, and wrote blanks over them. It then corrects its own hole 5 (4 to 5), which lands
 *              only if its read is the card the last save returned.
 *   refused    a third phone, also behind, saves hole 1 itself: nothing is written, both scores are shown, and Use
 *              theirs goes on from the newer card: that phone's next hole lands (it used to be refused for ever)
 *
 * WHY A THIRD PHONE: once the second phone's save lands it has read the newer card, so a later save of hole 1
 * from it is a choice made with the newer card in hand and is not a conflict. A refusal needs a phone that has
 * not yet heard from the server.
 *
 * Memory: three light phone contexts, service workers blocked (the WebKit save trap, docs/claude/e2e-traps.md).
 * Its own club, one singles match on stroke cards, two invented people, deleted afterwards.
 */

test.describe.configure({ mode: "serial" });

const prisma = new PrismaClient();
const MARK = "zz-match-card-stale";
const ALPHABET = "ABCDEFGHJKMNPQRTWXYZ2346789";
const CODE = "ZZ" + Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join("");
const ids = { org: "", event: "", stage: "", match: "", edda: "" };

test.beforeAll(async () => {
  const org = await prisma.organization.create({ data: { name: `${MARK} society`, kind: "society" } });
  ids.org = org.id;
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${MARK} Autumn Cup`,
      status: "live",
      shape: "single",
      format: "match",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${MARK}-${CODE}`,
      customPars: JSON.stringify(new Array(18).fill(4)),
      customYards: JSON.stringify(new Array(18).fill(380)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      playerAccess: "code",
      scoreEntryBy: "players",
      scoreEntryWindow: "during",
    },
  });
  ids.event = event.id;
  const stage = await prisma.stage.create({
    data: {
      eventId: event.id,
      position: 0,
      type: "Round Robin",
      format: "Match Play",
      scoringBasis: "gross",
      scoreInput: "gross-cards",
      matchKeptBy: "cards",
      holes: 9,
      nine: "front",
      accessCode: CODE,
      lineupPublished: true,
    },
  });
  ids.stage = stage.id;
  const group = await prisma.group.create({ data: { eventId: event.id, name: `${MARK} flight`, position: 0 } });
  const [edda, finn] = await Promise.all(
    ["Zz Edda", "Zz Finn"].map((name, i) =>
      prisma.player.create({
        data: { eventId: event.id, groupId: group.id, name, email: `${MARK}-${i}@example.invalid`, status: "confirmed", seed: i + 1, handicap: 0 },
      }),
    ),
  );
  ids.edda = edda.id;
  ids.match = (
    await prisma.match.create({
      data: { eventId: event.id, stageId: stage.id, groupId: group.id, round: 1, playerAId: edda.id, playerBId: finn.id, holes: JSON.stringify(new Array(9).fill(null)) },
    })
  ).id;
});

test.afterAll(async () => {
  try {
    if (ids.event) await prisma.event.deleteMany({ where: { id: ids.event } });
    if (ids.org) await prisma.organization.deleteMany({ where: { id: ids.org } });
  } finally {
    await prisma.$disconnect();
  }
});

/** Edda's card (side A) as its row holds it, or all blank before any save. */
async function row(): Promise<(number | null)[]> {
  const side = await prisma.matchScorecard.findUnique({ where: { matchId_slot: { matchId: ids.match, slot: "A" } }, select: { strokes: true } });
  return side ? (JSON.parse(side.strokes) as (number | null)[]) : new Array(9).fill(null);
}

async function phone(browser: Browser, baseURL: string | undefined, use: { viewport?: { width: number; height: number } | null; userAgent?: string }) {
  return browser.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
    viewport: use.viewport ?? { width: 393, height: 851 },
    userAgent: use.userAgent,
    isMobile: true,
    hasTouch: true,
    // WebKit: a save the service worker sends never meets the page's own requests (docs/claude/e2e-traps.md).
    serviceWorkers: "block",
  });
}

/** Opens Edda's own card by the round code, as she would on the first tee. */
async function openCard(page: Page) {
  await page.goto("/play");
  await expect(page.getByLabel("Your code"), "/play has not drawn its code box").toBeEnabled({ timeout: 20_000 });
  await page.getByLabel("Your code").fill(CODE);
  await page.getByRole("button", { name: "Continue" }).click();
  await keepCardOf(page, "Zz Edda");
  await expect(page.getByText(/Your own card, hole by hole/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel("Strokes on hole 1")).toBeVisible({ timeout: 30_000 });
}

/** Goes to a hole by its mark on the strip and waits for its pad. */
async function goTo(page: Page, hole: number) {
  await page.getByRole("button", { name: new RegExp(`^Hole ${hole},`) }).click();
  await expect(page.getByLabel(`Strokes on hole ${hole}`)).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("button", { name: /Par$/ }).first()).toBeEnabled();
}

test("a phone showing an old card keeps what another phone saved, and is refused a hole both changed", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  const contexts = await Promise.all([1, 2, 3].map(() => phone(browser, baseURL, testInfo.project.use)));
  try {
    const [a, b, c] = await Promise.all(contexts.map((ctx) => ctx.newPage()));
    watchPageErrors(a, errors, "phone A");
    watchPageErrors(b, errors, "phone B");
    watchPageErrors(c, errors, "phone C");
    // All three open the same blank card first, so B and C are behind from here on.
    await openCard(a);
    await openCard(b);
    await openCard(c);

    await test.step("control: one phone saves twice, then changes its own saved hole, and all of it lands", async () => {
      // A birdie (3) on hole 1, then a par (4) on hole 2: the pad moves on by itself after a score.
      await a.getByRole("button", { name: /Birdie$/ }).click();
      await expect(a.getByLabel("Strokes on hole 2")).toBeVisible();
      await a.getByRole("button", { name: /Par$/ }).click();
      await expect.poll(async () => (await row()).slice(0, 2), { timeout: 20_000, message: "phone A's two holes did not land" }).toEqual([3, 4]);
      // Its own, already-saved hole 2 from 4 to 5: lands only if this phone's `read` is the card the server returned.
      await goTo(a, 2);
      await a.getByRole("button", { name: /Bogey$/ }).click();
      await expect.poll(async () => (await row()).slice(0, 2), { timeout: 20_000, message: "phone A's own change to hole 2 was refused or lost" }).toEqual([3, 5]);
      await expect(a.getByText(/hole 2 is now/), "phone A was refused a change to its own hole").toHaveCount(0);
    });

    await test.step("phone B, still showing the old card, saves hole 5 and phone A's holes are still there", async () => {
      await goTo(b, 5);
      await b.getByRole("button", { name: /Par$/ }).click();
      await expect.poll(async () => (await row())[4], { timeout: 20_000, message: "phone B's hole 5 did not land" }).toBe(4);
      const held = await row();
      expect(held[0], "phone A's hole 1 was written over by a phone that had not seen it").toBe(3);
      expect(held[1], "phone A's hole 2 was written over by a phone that had not seen it").toBe(5);
    });

    await test.step("phone B scores on: its next hole keeps phone A's holes and its screen shows them", async () => {
      // B is still on the card it opened with. It has saved hole 5; now hole 6.
      await goTo(b, 6);
      await b.getByRole("button", { name: /Par$/ }).click();
      await expect.poll(async () => (await row())[5], { timeout: 20_000, message: "phone B's hole 6 did not land" }).toBe(4);
      const held = await row();
      expect(held.slice(0, 6), "phone B's second save wrote blanks over phone A's holes").toEqual([3, 5, null, null, 4, 4]);
      // The pad moves on to hole 7 by itself 160 ms after the Par, and scrolls the strip as it goes: a press in that instant is no click.
      await expect(b.getByLabel("Strokes on hole 7"), "the pad did not move on by itself").toBeVisible();
      // And its own screen has taken in the card the server returned: hole 1 reads 3.
      await goTo(b, 1);
      await expect(b.getByLabel("Strokes on hole 1"), "phone B's screen never took in phone A's hole 1").toHaveValue("3");
      // It can correct its own saved hole 5 (4 to 5): its read is the card the last save returned, not the one it opened with.
      await goTo(b, 5);
      await b.getByRole("button", { name: /Bogey$/ }).click();
      await expect.poll(async () => (await row())[4], { timeout: 20_000, message: "phone B's own change to hole 5 was refused or lost" }).toBe(5);
      await expect(b.getByText(/hole 5 is now/), "phone B was refused a change to its own hole").toHaveCount(0);
    });

    await test.step("phone C, also behind, changes hole 1 itself: asked, row untouched, then it scores on", async () => {
      // C's pad is on hole 1: a par (4) against the birdie phone A saved.
      await c.getByRole("button", { name: /Par$/ }).click();
      const chooser = c.getByRole("alertdialog", { name: "This card was changed somewhere else" });
      await expect(chooser, "the screen did not ask about hole 1, changed since it read the card").toBeVisible({ timeout: 20_000 });
      await expect(chooser.getByRole("row", { name: /^Mine/ })).toContainText("4");
      await expect(chooser.getByRole("row", { name: /^Theirs/ })).toContainText("3");
      const held = await row();
      expect(held[0], "the refused hole was written anyway").toBe(3);
      expect(held.slice(0, 5)).toEqual([3, 5, null, null, 5]);
      await chooser.getByRole("button", { name: "Use theirs" }).click();
      await expect(chooser).toBeHidden();
      await goTo(c, 7);
      await c.getByRole("button", { name: /Par$/ }).click();
      await expect.poll(async () => (await row())[6], { timeout: 20_000, message: "phone C was stuck on the card it opened with" }).toBe(4);
      expect((await row()).slice(0, 7)).toEqual([3, 5, null, null, 5, 4, 4]);
    });
  } finally {
    await closeAll(...contexts);
  }
  expect(errors, "a page threw").toEqual([]);
});

/**
 * THE TWO WAYS A BEHIND PHONE STILL BLANKED ANOTHER PHONE'S HOLES (QA ruling TRAIN-28, 7 Dec 2026).
 * Worked from the ruling, not from the keeper's code. Phone A saved hole 1 = 3 and hole 2 = 5. Phone B opened the
 * blank card first and has since scored holes 5 and 6 (par, 4 each). The row must end [3, 5, _, _, 4, 4], B's
 * holes read "Sent", and B is never told the club's copy "does not say what this phone says".
 *
 *   race      B taps hole 6 while its hole-5 save is still out. The server answers the hole-5 save with A's holes,
 *             and the hole-6 card, built before that answer, must not go out as "B cleared holes 1 and 2".
 *   waiting   B saves hole 5 and then simply walks to the next tee. The answer holds A's holes, which B did not
 *             touch; that is a save that landed, not a refusal, and the retry (every 15 s) must not re-send a card
 *             that blanks them. A real wait: the retry is a timer in the page.
 */
test.describe("a behind phone", () => {
  // The first test owns the serial chain; these two stand alone, each on a row it clears for itself.
  test.describe.configure({ mode: "default" });

  /** Phone B's saves wait at the network until `letGo()`: the server-action POSTs only, counted so a hold that never fired fails. */
  async function holdSaves(page: Page) {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    let held = 0;
    await page.route("**/*", async (route) => {
      const req = route.request();
      if (req.method() !== "POST" || !req.headers()["next-action"]) return route.continue();
      held += 1;
      await gate;
      await route.continue().catch(() => {});
    });
    return { letGo: () => release(), held: () => held };
  }

  const holeSync = (page: Page, hole: number) => page.locator(".hole-nav-btn").nth(hole - 1).getAttribute("data-sync");

  /** The row cleared, then phone A and phone B both open the blank card, then A saves 3 and 5 and B is behind. */
  async function bothOpenThenASaves(browser: Browser, baseURL: string | undefined, use: Parameters<typeof phone>[2], errors: string[]) {
    await prisma.matchScorecard.deleteMany({ where: { matchId: ids.match } });
    const contexts = await Promise.all([1, 2].map(() => phone(browser, baseURL, use)));
    const [a, b] = await Promise.all(contexts.map((ctx) => ctx.newPage()));
    watchPageErrors(a, errors, "phone A");
    watchPageErrors(b, errors, "phone B");
    await openCard(a);
    await openCard(b);
    // A: a birdie (3) on hole 1, then a bogey (5) on hole 2; the pad moves on by itself after a score.
    await a.getByRole("button", { name: /Birdie$/ }).click();
    await expect(a.getByLabel("Strokes on hole 2")).toBeVisible();
    await a.getByRole("button", { name: /Bogey$/ }).click();
    await expect.poll(async () => (await row()).slice(0, 2), { timeout: 20_000, message: "phone A's two holes did not land" }).toEqual([3, 5]);
    return { contexts, a, b };
  }

  test("a behind phone's next hole, tapped while its last save is still out, keeps the other phone's holes", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    const { contexts, b } = await bothOpenThenASaves(browser, baseURL, testInfo.project.use, errors);
    try {
      const hold = await holdSaves(b);
      await test.step("phone B taps hole 5 and its save is held in flight", async () => {
        await goTo(b, 5);
        await b.getByRole("button", { name: /Par$/ }).click();
        await expect.poll(() => hold.held(), { timeout: 10_000, message: "phone B's hole-5 save never left the page, so the hold is not in force" }).toBeGreaterThan(0);
        expect((await row())[4], "the held save reached the server anyway").toBeNull();
      });
      await test.step("phone B taps hole 6 while that save is out, then the answer comes back", async () => {
        await goTo(b, 6);
        await b.getByRole("button", { name: /Par$/ }).click();
        hold.letGo();
        await expect.poll(async () => (await row())[5], { timeout: 30_000, message: "phone B's hole 6 did not land" }).toBe(4);
      });
      await test.step("the row still holds phone A's holes, and phone B's screen and holes say so", async () => {
        expect((await row()).slice(0, 6), "phone B's hole-6 save wrote blanks over phone A's holes 1 and 2").toEqual([3, 5, null, null, 4, 4]);
        // The pad moves on to hole 7 by itself 160 ms after the Par, and scrolls the strip as it goes: a press in that instant is no click.
        await expect(b.getByLabel("Strokes on hole 7"), "the pad did not move on by itself").toBeVisible();
        await goTo(b, 1);
        await expect(b.getByLabel("Strokes on hole 1"), "phone B's screen never took in phone A's hole 1").toHaveValue("3");
        for (const hole of [5, 6]) {
          await expect.poll(() => holeSync(b, hole), { timeout: 20_000, message: `phone B's hole ${hole} never read Sent` }).toBe("sent");
        }
        await expect(b.getByText(/does not say what this phone says/), "phone B was told the club's copy disagrees").toHaveCount(0);
        expect((await row()).slice(0, 6), "the row changed after the saves settled").toEqual([3, 5, null, null, 4, 4]);
      });
    } finally {
      await closeAll(...contexts);
    }
    expect(errors, "a page threw").toEqual([]);
  });

  /*
   * A PHONE'S OWN CORRECTION, PRESSED WHILE THAT HOLE'S SAVE IS STILL OUT (8 Dec 2026, CI run 47998684979).
   * The control above caught this only when the server was slow: Par on a hole, then straight back to Bogey before
   * the Par's answer came home. The Bogey's card was built on the blank read from before the Par, so the server
   * refused it, "hole 1 is now 4, you have 5", on every retry: the person's 5 never landed. Held here on purpose.
   */
  test("a phone that corrects its own hole while that hole's save is still out: the correction lands", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    await prisma.matchScorecard.deleteMany({ where: { matchId: ids.match } });
    const contexts = [await phone(browser, baseURL, testInfo.project.use)];
    try {
      const a = await contexts[0].newPage();
      watchPageErrors(a, errors, "phone A");
      await openCard(a);
      const hold = await holdSaves(a);
      await test.step("phone A taps Par on hole 1 and that save is held in flight", async () => {
        await a.getByRole("button", { name: /Par$/ }).click();
        await expect.poll(() => hold.held(), { timeout: 10_000, message: "phone A's hole-1 save never left the page, so the hold is not in force" }).toBeGreaterThan(0);
        expect((await row())[0], "the held save reached the server anyway").toBeNull();
      });
      await test.step("phone A goes back to hole 1 and presses Bogey while the Par is out, then the answer comes back", async () => {
        await goTo(a, 1);
        await a.getByRole("button", { name: /Bogey$/ }).click();
        hold.letGo();
        await expect.poll(async () => (await row())[0], { timeout: 30_000, message: "phone A's own correction of hole 1 was refused or lost" }).toBe(5);
      });
      await test.step("no refusal was shown, and hole 1 reads Sent", async () => {
        await expect.poll(() => holeSync(a, 1), { timeout: 20_000, message: "phone A's hole 1 never read Sent" }).toBe("sent");
        await expect(a.getByText(/hole 1 is now/), "phone A was refused a change to its own hole").toHaveCount(0);
        expect((await row())[0], "the row changed after the saves settled").toBe(5);
      });
    } finally {
      await closeAll(...contexts);
    }
    expect(errors, "a page threw").toEqual([]);
  });

  test("a behind phone that just waits past the retry window keeps the other phone's holes and reads Sent", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    const { contexts, b } = await bothOpenThenASaves(browser, baseURL, testInfo.project.use, errors);
    try {
      await test.step("phone B saves hole 5 and the row holds it beside phone A's holes", async () => {
        await goTo(b, 5);
        await b.getByRole("button", { name: /Par$/ }).click();
        await expect.poll(async () => (await row()).slice(0, 5), { timeout: 20_000, message: "phone B's hole 5 did not land" }).toEqual([3, 5, null, null, 4]);
      });
      await test.step("the retry window passes with phone B doing nothing", async () => {
        // RETRY_EVERY_MS is 15 s (pending-card.ts) and the page looks every 5 s: 25 s is past the longest a retry can take
        // to fire. A wait for an ABSENCE has nothing to poll for; the rows are read after it.
        await b.waitForTimeout(25_000);
      });
      await test.step("the row still holds phone A's holes, and hole 5 reads Sent with no refusal", async () => {
        expect((await row()).slice(0, 5), "a retry from phone B blanked phone A's holes").toEqual([3, 5, null, null, 4]);
        await expect.poll(() => holeSync(b, 5), { timeout: 20_000, message: "phone B's hole 5 never read Sent" }).toBe("sent");
        await expect(b.getByText(/does not say what this phone says/), "phone B was told the club's copy disagrees").toHaveCount(0);
        await goTo(b, 1);
        await expect(b.getByLabel("Strokes on hole 1"), "phone B's screen lost phone A's hole 1").toHaveValue("3");
      });
    } finally {
      await closeAll(...contexts);
    }
    expect(errors, "a page threw").toEqual([]);
  });
});
