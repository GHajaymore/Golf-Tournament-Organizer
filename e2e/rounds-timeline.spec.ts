import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn, gotoStages, CARD_PARS, dayIn, addDays } from "./rounds-fixture";
import { pressRadio } from "./press-radio";
import { innerTextsOf } from "./firefox-two-worlds"; // a Firefox 159 workaround; tripwire at Playwright 1.66
import { RoundsScreen } from "./console/rounds";

/**
 * ROUNDS & FORMATS, STEP 2 — "COURSE DAY" (`?view=timeline`, behind its switch; Ajay, 2 Nov).
 *
 * Ajay's test for it: "the main thing is ease of using the configuration and guided one". So this
 * walks it the way a new organizer meets it, at every width the suite runs:
 *
 *   guided        "Needs you" leads with the state machine's ONE next thing (PR 5c, J16) — here
 *                 Launch, refused in place with the dashboard's reason and way out — then each
 *                 round's own needs with what they cost the players; one filled button on screen
 *   opens it      a gap's "Open Round 3" opens that round's panel, which says the effect before it
 *                 happens and is laid out as the four numbered golf sections
 *   it clears     setting the date takes "Round 3 has no date" off the list, with no reload
 *   golf facts    the course's par strip draws every hole of the card; tee times as ticks
 *   fits          nothing scrolls sideways; every new control is a 44px target on a phone
 *   docked        at 1280 and wider there is no scrim: the rounds stay readable left of the panel
 *
 * The panel's own promises (focus, Escape, outside, one at a time, saves) are `rounds-panel.spec`.
 */

const markFor = (project: string) => `zz-rtime-${project}`;

test.describe.configure({ timeout: 120_000 });
test.use({ actionTimeout: 15_000 });
test.beforeAll(async () => {
  await dropClub("zz-rtime-").catch(() => {});
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

async function open(page: Page) {
  await page.goto(`/stages?view=timeline&bust=${Date.now()}`);
  await expect(page.locator("main h1")).toBeVisible();
}

test("the timeline guides: the next thing first with its consequence, opened in one press, cleared when set", async ({ page, context, baseURL }, testInfo) => {
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor(testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const today = dayIn("");
    const { event, stages, players } = await makeEvent(club, "Autumn Meeting", {
      stages: [{ playedOn: addDays(today, 7) }, { playedOn: addDays(today, 14) }, {}],
      players: 8,
    });
    const [r1, r2, r3] = stages;
    // Round 1 has its tee times: two groups of four, saved.
    await prisma.stage.update({
      where: { id: r1.id },
      data: {
        teeSheet: JSON.stringify({
          savedAt: new Date().toISOString(),
          startType: "tee",
          groups: [
            { name: "Group 1", startHole: 1, time: "8:00", playerIds: players.slice(0, 4).map((p) => p.id) },
            { name: "Group 2", startHole: 1, time: "8:10", playerIds: players.slice(4, 8).map((p) => p.id) },
          ],
        }),
      },
    });
    await signIn(context, baseURL!, club, event.id);
    await open(page);

    // ── the step, as the context bar says it (state machine PR 5c, J16) ──
    await expect(page.locator(".rt-hero-step .tag"), "the timeline's chip").toHaveText("Setting up");
    // The context bar draws no chip beside the track (one screen says it once, on for good 10 Dec 2026); the timeline's is the one.
    await expect(page.locator(".event-context-bar .tag")).toHaveCount(0);

    // ── guided: the machine's next thing first — Launch, refused in place with its reason and way
    //    out, exactly as the dashboard draws it — then each round's own needs, in setup order ──
    const needs = page.getByRole("region", { name: /Needs you/ });
    await expect(needs).toBeVisible();
    const lead = needs.locator(".rt-need-next");
    const launch = lead.getByRole("button", { name: "Publish to players" });
    await expect(launch, "the lead is not the machine's next action").toHaveAttribute("aria-disabled", "true");
    await expect(lead, "the refusal is not said in the lead").toContainText("This tournament has no dates");
    await expect(lead.getByRole("link", { name: "Open Event details" })).toHaveAttribute("href", "/event");
    const words = (await innerTextsOf(needs.locator(".rt-need-rest .rt-need-words"))).filter((w) => w.startsWith("Round"));
    expect(words, "Needs you is not in the order a round is set up").toEqual([
      "Round 2 has no tee times — players cannot see when they start.",
      "Round 3 has no date — players cannot see when they play.",
      "Round 3 has no tee times — players cannot see when they start.",
    ]);
    // The refusal is the lead, so its step is not a line again below it.
    await expect(needs.locator(".rt-need-rest .rt-need-words").filter({ hasText: /^Event details/ })).toHaveCount(0);
    // ── said once: the old "1 round has no date" notice does not repeat the Needs you line ──
    await expect(
      page.getByRole("button", { name: /rounds? (has|have) no date/ }),
      "the timeline says Round 3 has no date twice (Needs you and the old notice)",
    ).toHaveCount(0);
    const filled = page.locator("main .btn-primary").filter({ visible: true });
    await expect(filled, "more than one filled button on the screen").toHaveCount(1);
    await expect(filled).toHaveAttribute("aria-disabled", "true");
    // Round 2's tee times are a quiet link straight to its tee sheet.
    await expect(needs.getByRole("link", { name: "Tee times & draw for Round 2" })).toHaveAttribute("href", `/foursomes?round=${r2.id}`);
    // ── each round's chip names its first need — the same need its line says (D7) ──
    await expect(page.locator(`[id="round-${r2.id}"] .tag`).first()).toHaveText("No tee times");
    await expect(page.locator(`[id="round-${r3.id}"] .tag`).first()).toHaveText("No date");
    await expect(page.locator(`[id="round-${r1.id}"] .tag`).first()).toHaveText("Set up");

    // ── a round's facts on the spine: Round 1's two saved groups as ticks ──
    await expect(page.locator(`[id="round-${r1.id}"] .rt-tick`)).toHaveCount(2);
    await expect(page.locator(`[id="round-${r1.id}"] .rt-field-words`)).toContainText("8:00–8:10");

    // ── opened in one press, from the gap ──
    await needs.getByRole("button", { name: "Open Round 3" }).click();
    // Docked from 1280 the panel is a named region, not a modal dialog (`SidePanel`'s `dock`).
    const docked = page.viewportSize()!.width >= 1280;
    const panelRole = docked ? "region" : "dialog";
    const panel = page.getByRole(panelRole, { name: "Round 3" });
    await expect(panel).toBeVisible();
    await expect(panel.locator(".side-panel-kicker")).toContainText("Round 3 of 3");
    // The effect, before anything is touched — from what is stored.
    await expect(panel.locator(".rt-effect")).toContainText("8 players; no tee times yet");
    // The four golf sections, numbered, each saying what it decides.
    await expect(panel.locator(".rt-sect-title")).toHaveText(["Date & course", "Format & scoring", "Groups & pairings", "Extra rules"]);
    for (const line of await innerTextsOf(panel.locator(".rt-sect-decides"))) {
      expect(line.split(/\s+/).length, `a decides-line over 20 words: ${line}`).toBeLessThanOrEqual(20);
    }
    // The course as a scorecard: every hole of the card, par 3s and 5s marked.
    await expect(panel.locator(".rt-hole")).toHaveCount(CARD_PARS.length);
    await expect(panel.locator('.rt-hole[data-par="3"]')).toHaveCount(CARD_PARS.filter((p) => p === 3).length);

    // ── it fits: nothing sideways, the new controls thumb-sized on a phone ──
    const viewport = page.viewportSize()!;
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), "the page scrolls sideways").toBeLessThanOrEqual(0);
    if (viewport.width < 768) {
      const small = await page.evaluate(() =>
        // Not the way out inside a refusal's sentence: an inline link in running text, as the
        // dashboard's shared `RefusedAction` draws it (WCAG 2.5.8 exempts a link in a sentence).
        [...document.querySelectorAll(".rt-needs a, .rt-needs button, .rt-sect-link")]
          .filter((el) => !el.closest(".refused-action p"))
          .map((el) => ({ text: (el as HTMLElement).innerText.trim(), h: el.getBoundingClientRect().height }))
          .filter((t) => t.h > 0 && t.h < 44),
      );
      expect(small, "a new control is smaller than 44px on a phone").toEqual([]);
    }

    // ── docked at 1280 and wider: no scrim, and the rounds stay clear of the panel ──
    if (viewport.width >= 1280) {
      const dock = await page.evaluate((id) => {
        const backdrop = [...document.querySelectorAll(".side-panel-backdrop")].find((b) => !(b as HTMLElement).hidden)!;
        const panelBox = backdrop.querySelector(".side-panel")!.getBoundingClientRect();
        const row = document.querySelector(`[id="round-${id}"] button[aria-expanded]`)!.getBoundingClientRect();
        return { scrim: getComputedStyle(backdrop).backgroundColor, rowRight: row.right, panelLeft: panelBox.left };
      }, r1.id);
      expect(dock.scrim, "a scrim darkens the rounds at this width").toBe("rgba(0, 0, 0, 0)");
      expect(dock.rowRight, "the panel covers the rounds").toBeLessThanOrEqual(dock.panelLeft);
      // The list keeps a usable width beside the panel (it was about 430px at 1280).
      const listWidth = await page.locator(".rounds-timeline").evaluate((el) => el.getBoundingClientRect().width);
      expect(listWidth, "the rounds are squeezed beside the docked panel").toBeGreaterThanOrEqual(540);
    } else {
      testInfo.annotations.push({ type: "not walked", description: "docking: at this width the panel is over the list by design (full screen on a phone)" });
    }

    // ── it clears: a date set in the panel takes the gap off the list ──
    await panel.getByLabel("Date Round 3 is played").fill(addDays(today, 21));
    await expect
      .poll(async () => (await prisma.stage.findUniqueOrThrow({ where: { id: r3.id } })).playedOn, { message: "the date was not stored" })
      .toBe(addDays(today, 21));
    await page.keyboard.press("Escape");
    await expect(needs.locator(".rt-need-words").filter({ hasText: "Round 3 has no date" }), "the gap stayed listed after it was set").toHaveCount(0);

    // ── docked, another round is ONE press away: the list is not behind a modal ──
    if (docked) {
      const head = (id: string) => page.locator(`[id="round-${id}"] button[aria-expanded]`).first();
      await head(r3.id).click();
      await expect(panel).toBeVisible();
      await head(r1.id).click();
      await expect(page.getByRole("region", { name: "Round 1" }), "a press on another round did not switch the docked panel to it").toBeVisible();
      await expect(panel, "the first round's panel stayed open").toBeHidden();
      expect(await page.evaluate(() => getComputedStyle(document.body).overflow), "the docked panel locks the page").not.toBe("hidden");
    }
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

// R4: the same job through the redesigned screen, deleted at R17 with the old screen.
test.describe("@redesign", () => {
  test("a round with no day reads one setting short, and dating it closes the gap", async ({ page, context, baseURL }, testInfo) => {
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = `${markFor(testInfo.project.name)}-ring`;
    const club = await makeClub(mark);
    try {
      const today = dayIn("");
      const { event, stages } = await makeEvent(club, "Autumn Meeting", {
        stages: [{ playedOn: addDays(today, 7) }, { playedOn: addDays(today, 14) }, {}],
        players: 8,
      });
      await signIn(context, baseURL!, club, event.id);
      const screen = new RoundsScreen(page);
      const set = async (round: string) => {
        const words = await screen.column(round).locator("[data-round-ring]").innerText();
        return Number(words.match(/^(\d+) of \d+ set$/)?.[1] ?? Number.NaN);
      };
      await screen.open();
      expect(await set("Round 3"), "the undated round is not short of its day").toBeLessThan(await set("Round 1"));
      await screen.dayInput("Round 3").fill(addDays(today, 21));
      await expect.poll(async () => (await prisma.stage.findUniqueOrThrow({ where: { id: stages[2].id } })).playedOn, { message: "the day was not stored" }).toBe(addDays(today, 21));
      await page.reload();
      await expect(page.locator("[data-rounds-screen]")).toBeVisible();
      await expect(screen.dayInput("Round 3"), "the day typed did not survive a reload").toHaveValue(addDays(today, 21));
      expect(await set("Round 3"), "dating the round did not close the gap").toBe(await set("Round 1"));
    } finally {
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("Use the default on an undated round's Day stores the day the app proposed", async ({ page, context, baseURL }, testInfo) => {
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = `${markFor(testInfo.project.name)}-dflt`;
    const club = await makeClub(mark);
    try {
      const today = dayIn("");
      // Three rounds over a two-day event: a round a day, and the days run out, so Round 3 proposes the LAST day.
      const first = addDays(today, 7);
      const last = addDays(today, 8);
      const { event, stages } = await makeEvent(club, "Two Day Meeting", { stages: [{}, {}, {}], players: 4, event: { startOn: first, endOn: last } });
      await signIn(context, baseURL!, club, event.id);
      const screen = new RoundsScreen(page);
      await screen.open();
      expect((await prisma.stage.findUniqueOrThrow({ where: { id: stages[2].id } })).playedOn, "the proposal was stored before anybody pressed it").toBe("");
      await screen.column("Round 3").getByRole("button", { name: `Use the default (${last})` }).click();
      await expect.poll(async () => (await prisma.stage.findUniqueOrThrow({ where: { id: stages[2].id } })).playedOn, { message: "Use the default stored no day" }).toBe(last);
      await expect(screen.dayInput("Round 3")).toHaveValue(last);
      await page.reload();
      await expect(page.locator("[data-rounds-screen]")).toBeVisible();
      await expect(screen.dayInput("Round 3"), "the proposed day did not survive a reload").toHaveValue(last);
    } finally {
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  // R4c: a round added with no day takes the day the event proposes, written at add. The control is the SAME press on the old
  // screen (the switch off), which stores no day, as it always did. Dates are the club's own (rounds-fixture `dayIn`).
  test("a round added with no day stores the day the event proposes, and it is kept after a reload", async ({ page, context, baseURL }, testInfo) => {
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = `${markFor(testInfo.project.name)}-addday`;
    const club = await makeClub(mark);
    try {
      const first = addDays(dayIn(""), 7);
      const last = addDays(first, 1);
      // Two rounds, a day each, on a two-day event: the third is proposed the last day (the days run out).
      const { event } = await makeEvent(club, "Two Day Meeting", {
        stages: [{ playedOn: first }, { playedOn: last }],
        players: 4,
        event: { startOn: first, endOn: last, playerAccess: "both", scoreEntryBy: "players" },
      });
      await signIn(context, baseURL!, club, event.id);
      const screen = new RoundsScreen(page);
      await screen.open();

      // The event's answer is said on the tile first, so the added round can be seen to start with it.
      const tile = screen.scoringTile();
      await tile.getByRole("button", { name: "Change who keeps the card" }).click();
      await pressRadio(tile.getByRole("radio", { name: "Organizer only (paper cards)" }));
      await tile.getByRole("button", { name: "Save" }).click();
      await expect.poll(async () => (await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).scoreKeeping, { timeout: 15_000, message: "the event's answer was not saved" }).toBe("organizer");

      // Add a stroke play round, one round, the day left empty.
      await page.getByRole("button", { name: /^Add a round/ }).click();
      await page.getByRole("button", { name: /Stroke play round/ }).first().click();
      const add = page.getByRole("button", { name: "Add stroke play round" });
      await expect(add).toBeEnabled();
      await add.click();
      await expect(screen.column("Round 3"), "the new round did not arrive").toBeVisible();
      const added = () => prisma.stage.findFirstOrThrow({ where: { eventId: event.id, position: 2 } });
      await expect.poll(async () => (await added()).playedOn, { timeout: 15_000, message: "the proposed day was not stored at add" }).toBe(last);
      expect((await added()).scoreKeeping, "the new round did not start with the event's answer").toBe("organizer");

      await page.reload();
      await expect(page.locator("[data-rounds-screen]")).toBeVisible();
      await expect(screen.dayInput("Round 3"), "the stored day did not survive a reload").toHaveValue(last);
      // The app proposed this day and the club never chose it, so the mark is true: Default (`markOf`).
      const dayMark = screen.column("Round 3").locator('[data-setup-field="Day"] [data-mark="default"]');
      await expect(dayMark, "the day equals the proposal and says so").toBeVisible();
      await expect(dayMark).toHaveText("Default");
      // The day is stored, so nothing offers to store it again.
      await expect(screen.column("Round 3").getByRole("button", { name: /Use the default/ })).toHaveCount(0);
    } finally {
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("control: with the switch off, the same press stores no day", async ({ page, context, baseURL }, testInfo) => {
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = `${markFor(testInfo.project.name)}-addoff`;
    const club = await makeClub(mark);
    try {
      const first = addDays(dayIn(""), 7);
      const last = addDays(first, 1);
      const { event } = await makeEvent(club, "Two Day Old Screen", {
        stages: [{ playedOn: first }, { playedOn: last }],
        players: 4,
        event: { startOn: first, endOn: last },
      });
      await signIn(context, baseURL!, club, event.id);
      // The old screen: no preview query, so the redesigned Rounds is not shown to this request.
      await gotoStages(page);
      expect(page.url(), "this is the old screen, with no preview query").not.toContain("stepper");
      await page.getByRole("button", { name: /^Add a round/ }).click();
      await page.getByRole("button", { name: /Stroke play round/ }).first().click();
      const add = page.getByRole("button", { name: "Add stroke play round" });
      await expect(add).toBeEnabled();
      await add.click();
      await expect.poll(async () => prisma.stage.count({ where: { eventId: event.id } }), { timeout: 15_000, message: "the round was not added" }).toBe(3);
      expect((await prisma.stage.findFirstOrThrow({ where: { eventId: event.id, position: 2 } })).playedOn, "the old screen stored a day it never did").toBe("");
    } finally {
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
