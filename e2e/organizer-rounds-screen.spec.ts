import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { clickAndExplain, whileWatching } from "./stalled-click";
import { seedOrganizer, teardownOrganizer, organizerEvent, returnACard } from "./organizer-fixture.mjs";
import { prisma as rrPrisma, makeClub as rrMakeClub, dropClub as rrDropClub, makeEvent as rrMakeEvent, signIn as rrSignIn } from "./rounds-fixture";
import { RoundsScreen } from "./console/rounds";
import { openDisclosure } from "./console/index";

/**
 * ROUNDS & FORMATS, AS A NEW ORGANIZER BUILDS THEM — the walk of 2026-10-16.
 *
 * Ajay set a tournament up himself and found the screen confusing; the walk that
 * followed (docs/walk-rounds-and-format-2026-10-16.md) found a stroke round that
 * accepted Match Play and was then marked done, an unplayed Round 1 chipped
 * "Played", round numbers that did not close up after a delete, a cut sentence
 * reading "16 and ties of 0", a knockout after a medal drawing two players, and
 * the controls about PLAY offered at setup. He asked for the screen to start as
 * a club plays and keep the rest under Customize. This does each of those as the
 * organizer would, on the screen, and reads what the screen then says.
 *
 *   the format list         a stroke round offers no Match Play; a bracket no Stroke Play
 *   a new round             starts Net, with its allowance under it
 *   setup                   no "finished" box, no scoring window, no Played chip
 *   the strip               Now on the step on screen
 *   the cut                 a rule until there is a field, ranked on the round
 *   a knockout after it     the top 16 overall, not two per flight
 *   a delete                the rounds left are numbered 1, 2 — on the list and the banner alike
 *   Customize               says Nothing changed; the tie rule in words
 */

const TOURNAMENT = "Autumn Meeting — Rounds Walk";

// A NEW ORGANIZER FOR EACH TEST: the club the app makes for them is on the free
// plan, which runs one tournament at a time, and each test builds its own.
// `seedOrganizer` tears the last one down first.
test.beforeEach(async ({ context, baseURL }) => {
  const { session } = await seedOrganizer();
  await context.addCookies([{ name: "ng_session", value: session, url: baseURL! }]);
});
test.afterAll(async () => {
  await teardownOrganizer();
});

async function open(page: Page, path: string, ready?: ReturnType<Page["locator"]>) {
  await page.goto(`${path}${path.includes("?") ? "&" : "?"}bust=${Date.now()}`);
  if (ready) await expect(ready, `${path} has not drawn the control the next step uses`).toBeVisible({ timeout: 20_000 });
}

/** The words of a <select>'s options. */
const optionsOf = async (page: Page, label: string) =>
  page.getByLabel(label).locator("option").allInnerTexts();

test("a new organizer sets up the rounds, and the screen starts as a club plays", async ({ page }) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);

  await test.step("create a series of rounds", async () => {
    await open(page, "/choose", page.getByLabel("Tournament name"));
    await page.getByLabel("Tournament name").fill(TOURNAMENT);
    await page.getByRole("button", { name: /^A series of rounds/ }).click();
    await page.getByRole("button", { name: "Create tournament" }).click();
    await page.waitForURL(/\/registration/, { timeout: 60_000 }); // a new tournament opens on Entries
    await page.goto("/dashboard");
  });

  await test.step("the format list holds only what the kind of round can be scored in", async () => {
    await open(page, "/stages", page.getByRole("button", { name: /^Add a round/ }).or(page.getByRole("button", { name: /^Stroke play round/ })));
    const add = page.getByRole("button", { name: /^Add a round/ });
    if (await add.count()) await add.click();
    const stroke = page.getByRole("button", { name: /^Stroke play round/ });
    await stroke.click();
    await expect(stroke, "the chosen kind of round does not say it is chosen").toHaveAttribute("aria-pressed", "true");
    // Chosen for the organizer, as clubs play it.
    await expect(page.getByLabel("Format for every round added")).toHaveValue("Stroke Play");
    const forStroke = await optionsOf(page, "Format for every round added");
    expect(forStroke.join(" | "), "a stroke round is offered Match Play").not.toMatch(/(^|\| )Match Play( \||$)/);
    expect(forStroke.some((o) => o.startsWith("Four-Ball — ")), "the look-alikes carry no words").toBe(true);
    expect(forStroke.some((o) => o.startsWith("Alternate Shot")), "one game listed twice").toBe(false);

    await page.getByRole("button", { name: /^Bracket/ }).click();
    await expect(page.getByLabel("Format for every round added")).toHaveValue("Match Play");
    const forBracket = await optionsOf(page, "Format for every round added");
    expect(forBracket.some((o) => o.startsWith("Stroke Play")), "a knockout is offered Stroke Play").toBe(false);
    expect(forBracket.some((o) => o.startsWith("Skins")), "a knockout is offered Skins").toBe(false);
  });

  await test.step("two stroke play rounds, which start off handicap", async () => {
    await page.getByRole("button", { name: /^Stroke play round/ }).click();
    // CLEARED AND RETYPED, as a secretary changes it (follow-up to #1544, F2): the box held 1 with a fallback of 1,
    // so a cleared box was refilled and "2" typed beside it read "12" — twelve rounds added.
    const howMany = page.getByLabel("How many rounds to add");
    await expect(howMany).toHaveValue("1");
    await howMany.fill("");
    await howMany.pressSequentially("2");
    await expect(howMany, "the cleared How many box was refilled beside what was typed").toHaveValue("2");
    const roundsBefore = (await organizerEvent(TOURNAMENT)).stages.length;
    await page.getByRole("button", { name: /^Add 2 stroke play rounds/ }).click();
    const r1 = page.getByRole("button", { name: /^Round 1 · Stroke Play Round/ });
    await expect(r1).toBeVisible({ timeout: 20_000 });
    await expect.poll(async () => (await organizerEvent(TOURNAMENT)).stages.length, { timeout: 20_000, message: "a cleared How many retyped as 2 did not add 2 rounds" }).toBe(roundsBefore + 2);
    await openDisclosure(r1);
    const card = page.locator(".card", { has: r1 });
    await expect(card.locator("label.seg-opt", { hasText: /^\s*Net\s*$/ }).locator("input")).toBeChecked();
    // The line itself, not the heading above it that carries the same words.
    await expect(card.getByText(/^Handicap allowance \d+%/)).toBeVisible();
  });

  await test.step("nothing about play before there is any", async () => {
    await open(page, "/stages", page.getByRole("button", { name: /^Round 1 · Stroke Play Round/ }));
    const r1 = page.getByRole("button", { name: /^Round 1 · Stroke Play Round/ });
    await openDisclosure(r1);
    const main = page.locator("main");
    await expect(main.getByRole("checkbox", { name: /^This round is finished/ })).toHaveCount(0);
    await expect(main.getByText("Scoring window")).toHaveCount(0);
    for (const chip of ["Played", "In play", "Upcoming"]) {
      await expect(main.locator(".tag", { hasText: new RegExp(`^${chip}$`) }), `a ${chip} chip at setup`).toHaveCount(0);
    }
    // The strip's Now is this screen.
    const here = page.locator('a[aria-current="step"]');
    await expect(here).toContainText("Rounds & formats");
    await expect(here).toContainText(/Now/i);
  });

  await test.step("the cut is a rule until there is a field", async () => {
    const box = page.getByRole("checkbox", { name: "Cut the field for Round 2" });
    await box.check();
    await expect(page.getByText("The top 16, and anyone tied with the last place, play Round 2. Nobody is entered yet.")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/Who plays Round 2, ranked on Round 1\./)).toBeVisible();
    await expect(page.getByText(/and ties of 0/)).toHaveCount(0);
  });

  await test.step("a knockout after the medal takes the top 16 overall", async () => {
    await open(page, "/stages", page.getByRole("button", { name: /^Add a round/ }));
    await page.getByRole("button", { name: /^Add a round/ }).click();
    await page.getByRole("button", { name: /^Bracket/ }).click();
    await page.getByRole("button", { name: /^Add bracket/ }).click();
    const ko = page.getByRole("button", { name: /^Round 3 · Bracket Stage/ });
    await expect(ko).toBeVisible({ timeout: 20_000 });
    await expect(async () => {
      await open(page, "/stages", page.getByRole("button", { name: /^Round 3 · Bracket Stage/ }));
      const head = page.getByRole("button", { name: /^Round 3 · Bracket Stage/ });
      await openDisclosure(head);
      const card = page.locator(".card", { has: head });
      await expect(card.locator("label.seg-opt", { hasText: /^\s*Overall\s*$/ }).locator("input")).toBeChecked();
    }).toPass({ timeout: 20_000 });
  });

  await test.step("delete Round 1, and every count on the screen closes up", async () => {
    await open(page, "/stages", page.getByRole("button", { name: /^Round 1 · Stroke Play Round/ }));
    const r1 = page.getByRole("button", { name: /^Round 1 · Stroke Play Round/ });
    await openDisclosure(r1);
    await page.getByRole("button", { name: "Delete Round 1" }).click();
    await expect(async () => {
      await open(page, "/stages");
      await expect(page.getByRole("button", { name: /^Round 1 · Stroke Play Round/ })).toHaveCount(1);
      await expect(page.getByRole("button", { name: /^Round 2 · Bracket Stage/ })).toHaveCount(1);
      await expect(page.getByRole("button", { name: /^Round 3 · / })).toHaveCount(0);
    }).toPass({ timeout: 20_000 });
  });

  await test.step("Customize says what is changed, and how a tie is broken", async () => {
    const r1 = page.getByRole("button", { name: /^Round 1 · Stroke Play Round/ });
    await openDisclosure(r1);
    const customize = page.getByRole("button", { name: /^Customize this round/ });
    // Closed, the bar names what is inside it and nothing was changed: "Ties",
    // with no list of changes after it (the panel's redundancy sweep, 2026-10-16).
    await expect(customize).toHaveText(/^Customize this round\s*Ties$/);
    await openDisclosure(customize);
    // First under Customize since 2026-10-16, as one line: the question and the rule in use.
    await expect(page.getByText(/countback on the card — the better last nine, then the last six, the last three and the last hole; anybody still level shares the place/)).toBeVisible();
  });

  expect(errors).toEqual([]);
});

/**
 * TWO ROUND ROBINS OF MATCH PLAY, THEN A KNOCKOUT — the shape Ajay asked to be
 * walked (2026-10-16): a club's match-play championship played in groups, with
 * the leaders going through to a bracket. It is where the two tiebreak
 * questions, carrying points forward, a cut between the group rounds and
 * qualifying per flight all meet on one screen.
 *
 *   the round-robin list    Match Play chosen for it; no Stroke Play offered
 *   Every round             one line for all three: Match Play · 18 holes · off handicap
 *   Round 1                 Before the next round on its face: carry forward into Round 2, the cut
 *   the two tiebreaks       named apart: the match on the day, then the table
 *   the knockout            after groups, the top players per flight — not overall
 */
test("a match-play championship in groups, then a knockout", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  const NAME = "Club Match Play — Groups and Knockout";

  await test.step("create a series of rounds", async () => {
    await open(page, "/choose", page.getByLabel("Tournament name"));
    await page.getByLabel("Tournament name").fill(NAME);
    await page.getByRole("button", { name: /^A series of rounds/ }).click();
    await page.getByRole("button", { name: "Create tournament" }).click();
    await page.waitForURL(/\/registration/, { timeout: 60_000 }); // a new tournament opens on Entries
    await page.goto("/dashboard");
  });

  await test.step("two round robins of match play, then a bracket", async () => {
    await open(page, "/stages", page.getByRole("button", { name: /^Add a round/ }).or(page.getByRole("button", { name: /^Round robin/ })));
    const add = page.getByRole("button", { name: /^Add a round/ });
    if (await add.count()) await add.click();
    await page.getByRole("button", { name: /^Round robin/ }).click();
    await expect(page.getByLabel("Format for every round added")).toHaveValue("Match Play");
    const forGroups = await optionsOf(page, "Format for every round added");
    expect(forGroups.some((o) => o.startsWith("Stroke Play")), "a round robin is offered Stroke Play").toBe(false);
    await page.getByLabel("How many rounds to add").fill("2");
    await page.getByRole("button", { name: /^Add 2 round robins/ }).click();
    // THE NEXT PRESS COMES AT ONCE, as a quick organizer's does: Bracket right after Add, not after
    // looking at the new rounds. CI run 41950657167 read the format as "" for 247s here. Bounded, so a
    // repeat fails in ten seconds with the value, not after four minutes.
    // A press that never returns (CI 43589900390, 41950657167: 240 s, no frames, no crash) says what the
    // page was doing after 20 s: main thread, dialog, covered or detached. See e2e/stalled-click.ts.
    await clickAndExplain(page, page.getByRole("button", { name: /^Bracket/ }), "Bracket after Add (Rounds & formats)", testInfo);
    // The wait that failed in both runs is this 10 s one: watched at 15 s, i.e. only if it overran its own bound.
    const formatSelect = page.getByLabel("Format for every round added");
    await whileWatching(page, formatSelect, "Format held after Bracket (Rounds & formats)", testInfo, () => expect(formatSelect).toHaveValue("Match Play", { timeout: 10_000 }), 15_000);
    await expect(page.getByRole("button", { name: /^Round 2 · Round Robin/ })).toBeVisible({ timeout: 20_000 });
    // And after the refresh has landed, the choice is still held and still sendable.
    await expect(page.getByLabel("Format for every round added")).toHaveValue("Match Play", { timeout: 10_000 });
    await expect(page.getByRole("button", { name: /^Add bracket/ })).toBeEnabled({ timeout: 10_000 });
    await page.getByRole("button", { name: /^Add bracket/ }).click();
    await expect(page.getByRole("button", { name: /^Round 3 · Bracket Stage/ })).toBeVisible({ timeout: 20_000 });
  });

  await test.step("one line says what every round shares", async () => {
    await open(page, "/stages");
    const every = page.getByRole("button", { name: /^Every round/ });
    await expect(every).toContainText("All 3: Match Play · 18 holes · net");
  });

  await test.step("Round 1 says what carries into Round 2, on its face", async () => {
    const r1 = page.getByRole("button", { name: /^Round 1 · Round Robin/ });
    await openDisclosure(r1);
    const card = page.locator(".card", { has: r1 });
    await expect(card.getByText("Before the next round")).toBeVisible();
    await expect(card.getByRole("radiogroup", { name: "Points into Round 2" })).toBeVisible();
    await expect(card.getByRole("checkbox", { name: "Cut the field for Round 2" })).toBeVisible();
  });

  /**
   * THE TIES, FIRST UNDER CUSTOMIZE, AND CHANGED THERE (2026-10-16). Ajay could
   * not find them — they were at the foot of Customize inside the points table.
   * The closed bar names them; inside, one line per question with the rule in
   * use, and Change opens the choices.
   */
  await test.step("the two tie questions are found, named apart, and changed", async () => {
    const r1 = page.getByRole("button", { name: /^Round 1 · Round Robin/ });
    const card = page.locator(".card", { has: r1 });
    const customize = card.getByRole("button", { name: /^Customize this round/ });
    await expect(customize, "the closed bar does not say the ties are inside").toContainText("Ties");
    await openDisclosure(customize);
    await expect(card.getByText("A match all square after 18")).toBeVisible();
    await expect(card.getByText("→ stays halved", { exact: true })).toBeVisible();
    await expect(card.getByText("Level in the table")).toBeVisible();
    // Change one: the card countback for a halved match, and the line says so after a reload.
    await card.getByRole("button", { name: "Change: A match all square after 18" }).click();
    await card.getByRole("button", { name: /Use the standard countback/ }).click();
    await expect(async () => {
      await open(page, "/stages", page.getByRole("button", { name: /^Round 1 · Round Robin/ }));
      const head = page.getByRole("button", { name: /^Round 1 · Round Robin/ });
      await openDisclosure(head);
      const c = page.locator(".card", { has: head });
      const cz = c.getByRole("button", { name: /^Customize this round/ });
      await openDisclosure(cz);
      await expect(c.getByText("→ card countback: last 9, 6, 3, then the last hole")).toBeVisible();
    }).toPass({ timeout: 20_000 });
  });

  await test.step("the knockout after groups takes the top players per flight", async () => {
    const ko = page.getByRole("button", { name: /^Round 3 · Bracket Stage/ });
    await openDisclosure(ko);
    const card = page.locator(".card", { has: ko });
    await expect(card.locator("label.seg-opt", { hasText: /^\s*Per flight\s*$/ }).locator("input")).toBeChecked();
  });

  /**
   * AJAY'S SHAPE (2026-10-16): "a bracket qualification round — a single match
   * play round of the 16 qualified from the 2nd round robin — the winner goes to
   * the winners' bracket and the loser to the consolation bracket". That is the
   * knockout's arrangement Main + plate, whose first round is the qualifying
   * match, with the top 16 overall from Round 2 — chosen on the knockout's own
   * card, where he was looking, not only on the Bracket screen.
   */
  await test.step("the knockout: 16 from Round 2, a qualifying match, winners on, losers to a plate", async () => {
    const ko = page.getByRole("button", { name: /^Round 3 · Bracket Stage/ });
    const card = page.locator(".card", { has: ko });
    // The arrangement, said once on the round: "Draw: Single bracket".
    await expect(card.getByText(/^Draw: /)).toBeVisible();
    await card.getByRole("button", { name: "Change", exact: true }).click();
    await card.getByRole("button", { name: /^Main \+ plate/ }).click();
    // Pressed until it takes: the arrangement above is still saving, and Firefox drops a press on a
    // choice that is disabled for that moment (2026-10-17) — a person would simply press again.
    const overall = card.locator("label.seg-opt", { hasText: /^\s*Overall\s*$/ });
    await expect(async () => {
      await overall.click();
      await expect(overall.locator("input")).toBeChecked({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    const top = card.getByRole("spinbutton");
    await top.fill("16");
    await top.blur();
    await expect(async () => {
      await open(page, "/stages");
      const head = page.getByRole("button", { name: /^Round 3 · Bracket Stage/ });
      await openDisclosure(head);
      const c = page.locator(".card", { has: head });
      await expect(c.getByText(/^Draw: Main \+ plate$/)).toBeVisible();
      await expect(c.getByText(/Lose in the first round and you go into the plate, a knockout of its own/)).toBeVisible();
      await expect(c.locator("label.seg-opt", { hasText: /^\s*Overall\s*$/ }).locator("input")).toBeChecked();
      await expect(c.getByRole("spinbutton")).toHaveValue("16");
    }).toPass({ timeout: 20_000 });
    // And the closed row says it, in the words of the sheet.
    await page.getByRole("button", { name: /^Round 3 · Bracket Stage/ }).click();
    await expect(page.getByRole("button", { name: /^Round 3 · Bracket Stage/ })).toContainText("Top 16 overall");
  });

  /**
   * THE BRACKET SCREEN, BEFORE A BALL IS STRUCK (2026-10-16). Shown to Ajay, it
   * said "Seeded from qualification" over a cutoff of 0, named the plate twice,
   * counted nobody into the plate, never mentioned third place, and headed the
   * sidebar's round tools "Round 2 · Match Play" with nothing drawn anywhere.
   */
  await test.step("the bracket says what is true before anybody has played", async () => {
    const ko = page.getByRole("button", { name: /^Round 3 · Bracket Stage/ });
    await openDisclosure(ko);
    const card = page.locator(".card", { has: ko });
    // The tick follows the press, without waiting for the server.
    const third = card.getByRole("checkbox", { name: /Play-off for third place/ });
    await third.check();
    await expect(third).toBeChecked();
    await expect(async () => {
      await open(page, "/bracket");
      await expect(page.getByText(/^Third place$/i)).toBeVisible();
    }).toPass({ timeout: 20_000 });
    await expect(page.getByText("The two beaten semi-finalists")).toBeVisible();
    await expect(page.getByText(/Nothing before the draw has been played, so it is in entry order for now/)).toBeVisible();
    await expect(page.getByText(/Seeded from qualification/)).toHaveCount(0);
    // One name for the plate, not "Main + plate" then "+ Plate".
    await expect(page.locator(".tag", { hasText: /^\+ Plate$/ })).toHaveCount(0);
    // The round tools are headed by the first round, not the last round robin.
    await expect(page.getByText(/^Round 2 · Match Play$/i)).toHaveCount(0);
    // In the sidebar on a desktop, inside the closed Menu drawer on a phone.
    await expect(page.getByText(/^Round 1 · Match Play$/i).first()).toBeAttached();
    await open(page, "/stages");
  });

  /**
   * EVERY ROUND LEAVES A ROUND THAT HAS BEGUN ALONE, AND SAYS SO (2026-10-16; the
   * QA manager on the review panel). A card is returned for Round 1 — written as
   * a row, since the tournament is not live — and the whole series is moved to
   * scratch from the one line. Round 1 must keep its handicap, the screen must
   * name it before and after the press, and the other two must change.
   */
  await test.step("Every round changes the rounds not begun, and names the one it left", async () => {
    const before = await organizerEvent(NAME);
    await returnACard(before.id, before.stages[0].id);
    await open(page, "/stages");
    const every = page.getByRole("button", { name: /^Every round/ });
    await every.click();
    await page.getByRole("radiogroup", { name: "Handicap for every round" }).locator("label.seg-opt", { hasText: /^\s*Gross\s*$/ }).click();
    await expect(page.getByText("Changes Round 2, Round 3 to gross. Play has begun in Round 1, so it stays as it is.")).toBeVisible();
    await page.getByRole("button", { name: "Apply to the 2 unplayed rounds" }).click();
    await expect(page.getByRole("status").filter({ hasText: "2 rounds changed." })).toContainText(
      "Left as they were, because play has begun: Round 1 — change those on their own cards.",
      { timeout: 20_000 },
    );
    // Read back from the rows, not from the sentence.
    const after = await organizerEvent(NAME);
    expect(after.stages.map((s) => s.scoringBasis)).toEqual([before.stages[0].scoringBasis, "gross", "gross"]);
    expect(before.stages[0].scoringBasis, "the control: Round 1 was not already scratch").not.toBe("gross");
  });

  expect(errors).toEqual([]);
});

// R4: the round builder through the redesigned screen (the same AddRoundPanel), deleted at R17 with the old screen.
test.describe("@redesign", () => {
  test("a round is added from the builder and arrives as a column", async ({ page, context, baseURL }, testInfo) => {
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = `zz-orr-redesign-${testInfo.project.name}`;
    const club = await rrMakeClub(mark);
    try {
      const { event, stages } = await rrMakeEvent(club, "Summer Medal", { stages: [{}] });
      await rrSignIn(context, baseURL!, club, event.id);
      const screen = new RoundsScreen(page);
      await screen.open();
      await expect(screen.column("Round 1")).toBeVisible();
      await page.getByRole("button", { name: /^Add a round/ }).click();
      await page.getByRole("button", { name: /Stroke play round/ }).first().click();
      await page.getByRole("button", { name: /^Add stroke play round$/i }).click();
      await expect.poll(async () => rrPrisma.stage.count({ where: { eventId: event.id } }), { message: "the round was not added" }).toBe(stages.length + 1);
      await expect(screen.column("Round 2")).toBeVisible();
      // Looked at again: the added round is still a column after a reload.
      await page.reload();
      await expect(page.locator("[data-rounds-screen]")).toBeVisible();
      await expect(screen.column("Round 2"), "the added round is not a column after a reload").toBeVisible();
      expect(await rrPrisma.stage.count({ where: { eventId: event.id } }), "the reload changed the number of rounds").toBe(stages.length + 1);
    } finally {
      await rrDropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
