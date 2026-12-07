import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, returnCard, signIn, centre, type Club } from "./rounds-fixture";
import { pressRadio } from "./press-radio";

/**
 * WHO SIGNS OFF A RESULT IS SHUT ONCE A CARD IS IN — DRAWN SHUT WITH ITS REASON, NOT OFFERED AND THEN REFUSED
 * (Golf Product Lead's ruling, 7 Dec 2026; the same shape as `tees-shut-once-frozen.spec.ts`).
 *
 * `scoreApproval` and `attestBy` were read live, so a change at 10 a.m. judged the morning's pending results under a rule
 * the players did not sign in under. The server refuses a CHANGE while an open round has a card in it or a result waits
 * (`signOffSettingsState`); Players & scoring draws both controls shut, with the reason, from the same reader.
 *
 * Walked as the Organizer, on ONE live two-round medal in its own club (not the seeded club: the console crawl,
 * `every-control.spec.ts`, operates the seeded events and skips a control drawn disabled, so it never presses this one):
 *
 *   before any card         → both controls pressable; "Players confirm between themselves" is stored on Save settings
 *   the screen is held as drawn, and a first card comes in (another tab, the database)
 *                           → the press the screen still offered is refused, in words, where the press was; nothing stored
 *   reloaded                → both controls (and "How many playing partners must confirm") shut, the one-line note under them
 *   the round closed, its card not yet signed
 *                           → still shut, the note says how many results wait
 *   its card signed off     → pressable again, with "Applies from the next card"; "An organizer approves each card" is
 *                           stored, and the signed-off card is exactly as it was
 *
 * The sentences are written out here, not taken from the app, so the words the organizer reads are what is held. The server's
 * refusal on real rows is `a-sign-off-setting-is-shut-once-play-is-under-way.audit.test.ts`. The round is closed through the
 * database, as the committee's act on Score entry would (`closed-round-refuses-a-tap.spec.ts` holds that press).
 *
 * Own zz-marked club, invented names, `@example.invalid`, dropped in `afterAll`. Service workers blocked (a save spec's rule on
 * WebKit). Memory: one context and one page, about 150 MB. One size: the refusal is the server's answer, the same at every width.
 */

const WALKED = ["desktop"];
const MARK = "zz-signoff";
let club: Club;

const CARDS_IN = "Cards are already in for this round, so who signs off a result cannot change now. Close the round first, or change it before the next round starts.";
const FIXED_NOTE = "Fixed for this round. Cards are already in.";
const WAITING = "1 result is still waiting to be signed off. Settle them first, then change who signs off.";
const NEXT_CARD = "Applies from the next card. Cards already signed off stay as they are.";
const STAFF = /^An organizer approves each card/;
const PLAYERS = /^Players confirm between themselves/;
const OTHER_SIDE = /^Somebody from the other side/;

test.beforeAll(async ({}, testInfo) => {
  if (!WALKED.includes(testInfo.project.name)) return;
  club = await makeClub(MARK);
});

test.afterAll(async ({}, testInfo) => {
  try {
    if (WALKED.includes(testInfo.project.name)) await dropClub(MARK);
  } finally {
    await prisma.$disconnect();
  }
});

test("who signs off a result is free before the first card, refused on a stale screen once a card is in, shut on reload, and free again once the round is closed and settled", async ({ browser, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "one size: the refusal is the server's answer, the same at every width");
  test.setTimeout(180_000);
  // The fixture's facts, read back rather than assumed: a live medal with two open rounds, nobody scored, the committee approving.
  const made = await makeEvent(club, "Signoff Medal", { status: "live", stages: [{}, {}], players: 3, event: { launchedAt: new Date(), scoreApproval: "staff", attestBy: "marker" } });
  const [r1, r2] = made.stages;
  const eventId = made.event.id;
  expect(await prisma.scorecard.count({ where: { eventId } }), "the fixture already has a card").toBe(0);
  expect(r1.closedAt, "Round 1 is already closed").toBeNull();
  expect(r2.closedAt, "Round 2 is already closed").toBeNull();
  const rule = async () => {
    const e = await prisma.event.findUniqueOrThrow({ where: { id: eventId } });
    return `${e.scoreApproval}/${e.attestBy}`;
  };

  const errors: string[] = [];
  const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  try {
    const page = await context.newPage();
    watchPageErrors(page, errors, "organizer");
    await signIn(context, baseURL!, club, eventId);

    const open = async () => {
      await page.goto(`/event?bust=${Date.now()}`);
      // Waits for the card itself, so an empty half-loaded page cannot pass a check that something is absent.
      const staff = page.getByRole("radio", { name: STAFF });
      await expect(staff, "Players & scoring draws no Who signs off a result").toHaveCount(1);
      await centre(staff);
      return staff;
    };
    const card = page.locator("[data-this-tournament]");
    const save = () => card.getByRole("button", { name: /^Save settings/ });
    const refusal = () => page.locator('[role="alert"]:not(#__next-route-announcer__)').filter({ hasText: CARDS_IN });

    // ── before any card: pressable, nothing said, and stored ──────────────────────────────
    const staff = await open();
    const players = page.getByRole("radio", { name: PLAYERS });
    await expect(staff, "Who signs off a result is shut with no card anywhere").toBeEnabled();
    await expect(players).toBeEnabled();
    await expect(page.getByTestId("sign-off-door"), "a reason is said while nothing is shut").toHaveCount(0);
    await expect(page.getByTestId("sign-off-between"), "the next-card note is said before any card").toHaveCount(0);
    await pressRadio(players);
    await save().click();
    await expect.poll(rule, { timeout: 20_000, message: "Players confirm between themselves was not stored" }).toBe("players/marker");
    // The save has answered and the screen has taken it (the button reads Saved) before the card arrives behind it. The database
    // shows the setting a moment before the action's reply (which carries the redrawn screen) lands; a card put in between is
    // drawn INTO that reply and the screen comes back already shut (first CI run, 7 Dec: "the screen drawn before the card is
    // already shut"). Nothing on this screen polls (`LiveRefresh` is not here), so once Saved shows it stays as drawn.
    await expect(card.getByRole("button", { name: "Saved", exact: true }), "the first save never read Saved").toBeVisible({ timeout: 20_000 });

    // ── a card comes in while the screen is still as drawn: the press is refused in words, and nothing is stored ──
    // (`LiveRefresh` does not run on this screen, so nothing redraws it; the press is the server's to refuse.)
    await returnCard(eventId, r1.id, made.players[0].id);
    expect(await prisma.scorecard.count({ where: { eventId, stageId: r1.id } }), "the card did not arrive").toBe(1);
    await expect(staff, "the screen drawn before the card is already shut").toBeEnabled();
    await centre(staff);
    await pressRadio(staff);
    await save().click();
    await expect(refusal(), "the refusal was not said where the press was").toBeVisible({ timeout: 20_000 });
    await expect(refusal()).toBeInViewport();
    expect(await rule(), "a refused press wrote the setting").toBe("players/marker");

    // ── reloaded: both controls shut, and the reason under the heading ──────────────────────
    await open();
    await expect(page.getByRole("radio", { name: STAFF })).toBeDisabled();
    await expect(page.getByRole("radio", { name: PLAYERS })).toBeDisabled();
    const attest = page.getByRole("radio", { name: OTHER_SIDE });
    await expect(attest, "How many playing partners must confirm is not drawn under players").toHaveCount(1);
    await expect(attest, "How many playing partners must confirm is offered while play is under way").toBeDisabled();
    await expect(page.getByTestId("sign-off-door")).toContainText(FIXED_NOTE);
    await expect(page.getByTestId("sign-off-door")).toBeInViewport();
    await expect(page.getByTestId("sign-off-between")).toHaveCount(0);

    // ── Round 1 closed, its card not yet signed: still shut, and the count is said ─────────
    await prisma.stage.update({ where: { id: r1.id }, data: { closedAt: new Date() } });
    await open();
    await expect(page.getByRole("radio", { name: STAFF }), "closing the round opened the setting with a result still waiting").toBeDisabled();
    await expect(page.getByTestId("sign-off-door")).toContainText(WAITING);

    // ── the card signed off: pressable, with what it does and does not reach; stored; the card untouched ──
    await prisma.scorecard.updateMany({ where: { eventId, stageId: r1.id }, data: { status: "approved" } });
    const signedOff = await prisma.scorecard.findFirstOrThrow({ where: { eventId, stageId: r1.id } });
    await open();
    await expect(page.getByRole("radio", { name: STAFF })).toBeEnabled();
    await expect(page.getByTestId("sign-off-door")).toHaveCount(0);
    await expect(page.getByTestId("sign-off-between")).toContainText(NEXT_CARD);
    await pressRadio(page.getByRole("radio", { name: STAFF }));
    await save().click();
    await expect.poll(rule, { timeout: 20_000, message: "An organizer approves each card was not stored once the round was closed and settled" }).toBe("staff/marker");
    expect(await prisma.scorecard.findUniqueOrThrow({ where: { id: signedOff.id } }), "a signed-off card was touched by the change").toEqual(signedOff);
    await expect(refusal()).toHaveCount(0);

    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await context.close().catch(() => {});
  }
});
