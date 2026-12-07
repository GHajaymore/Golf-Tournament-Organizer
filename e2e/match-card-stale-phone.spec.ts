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
 *   no signal  the same phone's page refreshes (the `RSC: 1` requests) are HELD, and it changes its own hole 2 twice
 *              more: each lands unrefused, which needs `read` to move on from the card each save returned (the
 *              `matchRead` update in PlayClient's `keepMatchCard`), not from the page's props. On a course the
 *              refresh is what is slow. Deleting that update turns this step red. CAVEAT: a server action's reply
 *              carries the refreshed tree itself, so if no separate refresh request is ever made the hold is idle
 *              and this step cannot tell the two apart; the repeat-spec mutation run is what shows which.
 *   keeps      a second phone, still showing the card as it was before either, saves hole 5: the first phone's
 *              holes 1 and 2 are still in the row
 *   refused    a third phone, also behind, saves hole 1 itself: refused in the screen's words naming the newer
 *              value, and the row is untouched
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

    await test.step("no signal: with the page's refreshes held, phone A changes its own saved hole twice and both land", async () => {
      const held: Array<() => Promise<void>> = [];
      await a.route("**/*", async (route) => {
        // A refresh of the page's data (a router refresh), not a document, a script or a save: hold, do not fulfil.
        if (route.request().headers()["rsc"] === "1" && !route.request().headers()["next-action"]) {
          held.push(() => route.continue().catch(() => {}));
          return;
        }
        await route.fallback();
      });
      try {
        await goTo(a, 2);
        await a.getByRole("button", { name: /Par$/ }).click();
        await expect.poll(async () => (await row()).slice(0, 2), { timeout: 20_000, message: "phone A's change to hole 2 did not land while its refresh was held" }).toEqual([3, 4]);
        await goTo(a, 2);
        await a.getByRole("button", { name: /Bogey$/ }).click();
        await expect.poll(async () => (await row()).slice(0, 2), { timeout: 20_000, message: "phone A's second change to hole 2 was refused or lost while its refresh was held" }).toEqual([3, 5]);
        await expect(a.getByText(/hole 2 is now/), "phone A was refused a change to its own hole while its refresh was held").toHaveCount(0);
      } finally {
        // Release what was held, then stop holding.
        for (const release of held) await release();
        await a.unroute("**/*");
      }
    });

    await test.step("phone B, still showing the old card, saves hole 5 and phone A's holes are still there", async () => {
      await goTo(b, 5);
      await b.getByRole("button", { name: /Par$/ }).click();
      await expect.poll(async () => (await row())[4], { timeout: 20_000, message: "phone B's hole 5 did not land" }).toBe(4);
      const held = await row();
      expect(held[0], "phone A's hole 1 was written over by a phone that had not seen it").toBe(3);
      expect(held[1], "phone A's hole 2 was written over by a phone that had not seen it").toBe(5);
    });

    await test.step("phone C, also behind, changes hole 1 itself: refused in words, row untouched", async () => {
      // C's pad is on hole 1: a par (4) against the birdie phone A saved.
      await c.getByRole("button", { name: /Par$/ }).click();
      await expect(
        c.getByText(/hole 1 is now 3, you have 4/).first(),
        "the screen did not say hole 1 was changed since it read the card",
      ).toBeVisible({ timeout: 20_000 });
      const held = await row();
      expect(held[0], "the refused hole was written anyway").toBe(3);
      expect(held.slice(0, 5)).toEqual([3, 5, null, null, 4]);
    });
  } finally {
    await closeAll(...contexts);
  }
  expect(errors, "a page threw").toEqual([]);
});
