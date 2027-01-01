import { test, expect, type Locator, type Page } from "./coverage";
import { seedTeeTimesDay, dropTeeTimesDay, withTeeTimes, withTeeTimesAs, type TeeTimesDay, type TeeTimesPage } from "./console/teeTimes";
import { watchPageErrors } from "./page-errors";
import { seedOrganizer, teardownOrganizer, medalEmail, memberSession, MEDAL_COURSE } from "./organizer-fixture.mjs";
import { expectLaunched } from "./end-early";
import { addDays, dayIn, dropClub, makeClub, makeEvent, prisma, type Club } from "./rounds-fixture";
import { live } from "./live";
import { innerTextsOf } from "./firefox-two-worlds";
import { pageSidewaysPx } from "./overflow";
import { savedBeforeReload } from "./save-settled";
import * as events from "./console/events";
import { EventScreen } from "./console/event";
import { newRoundsDrawn } from "./console/rounds";
import { faceDrawn } from "./console/which";

/**
 * THE TEE SHEET, FROM THE SECRETARY'S DRAW TO A MEMBER'S PHONE.
 *
 * "What time am I off, and who with?" is the first question every member
 * asks. This draws a sheet the way a club does — balanced on handicap, threes,
 * a two-tee start — publishes it, and reads it on a member's own screen.
 *
 * "Balanced handicap" sorts the field by index and deals it in a snake
 * (`grouping.ts`), so the groups are known before the draw:
 *
 *   indexes 2, 5, 9, 13, 17, 21 in threes
 *     Group 1   Alder (2), Dune (13), Elm (17)      hole 1   7:30 AM
 *     Group 2   Briar (5), Cedar (9), Fern (21)     hole 10  7:30 AM
 *
 * A split start sends the two groups off the 1st and the 10th at the same
 * time. Fern, the member, must see nothing before it is published, and then
 * her group, her time, the 10th and her two partners — on her own page and on
 * the dashboard.
 */

type Entrant = { name: string; index: string };
const FIELD: Entrant[] = [
  { name: "Elm Quayle", index: "17" },
  { name: "Briar Quayle", index: "5" },
  { name: "Fern Quayle", index: "21" },
  { name: "Alder Quayle", index: "2" },
  { name: "Dune Quayle", index: "13" },
  { name: "Cedar Quayle", index: "9" },
];
const MEMBER = "Fern Quayle";
const TOURNAMENT = "Saturday Medal — Draw Out";

test.beforeAll(async () => {
  const { session } = await seedOrganizer();
  process.env.ORGANIZER_SESSION = session;
});
test.afterAll(async () => {
  await teardownOrganizer();
});

async function open(page: Page, path: string, ready?: ReturnType<Page["locator"]>) {
  await page.goto(`${path}${path.includes("?") ? "&" : "?"}bust=${Date.now()}`);
  if (ready) await expect(ready, `${path} has not drawn the control the next step uses`).toBeVisible({ timeout: 20_000 });
}

test("the secretary draws and publishes the tee sheet; a member sees their time and partners", async ({ page, browser, baseURL }, testInfo) => {
  test.setTimeout(360_000);
  await page.context().addCookies([{ name: "ng_session", value: process.env.ORGANIZER_SESSION!, url: baseURL! }]);
  const errors: string[] = [];
  watchPageErrors(page, errors);

  await test.step("a one-round medal with six players, launched", async () => {
    await open(page, "/choose");
    const one = events.form(page, "gate");
    if ((await faceDrawn(page, "events", "the first tournament's form", { old: page.getByLabel("Tournament name"), new: one })) === "new") {
      // A single round is the answer already given.
      await expect(one, "the create never went live").toHaveAttribute("data-create-live", "true", { timeout: 30_000 });
      await events.setName(one, TOURNAMENT);
      await expect(events.row(one, "what")).toContainText("One round of stroke play");
      await events.createButton(one).click();
    } else {
      await page.getByLabel("Tournament name").fill(TOURNAMENT);
      await page.getByRole("button", { name: /^A single round/ }).click();
      await page.getByRole("button", { name: "Create tournament" }).click();
    }
    await page.waitForURL(/\/registration/, { timeout: 60_000 }); // a new tournament opens on Entries
    await page.goto("/dashboard");

    const details = new EventScreen(page);
    await open(page, "/event");
    const eventFace = await faceDrawn(page, "event", "Event details", { old: page.getByLabel("Tournament dates, first day"), new: details.root() });
    // Two days ahead, on the CLUB's clock (the club takes E2E_TZ): the sheet is saved at 07:30 and drawn again, and a group
    // that has teed off is never redrawn (the tee-sheet rule, PR 7c) — today's 07:30 may have gone by where the club is.
    const today = addDays(dayIn(process.env.E2E_TZ ?? ""), 2);
    const pickTheCourse = async (course: Locator) => {
      await course.click();
      await course.fill("Kingsbarn Heath");
      await page.locator('#course-picker-list [role="option"]', { hasText: "Dayton" }).first().click();
    };
    if (eventFace === "new") {
      await details.ready();
      await (await details.change("date")).getByLabel("First day").fill(today);
      await details.saveAndWait("date");
      await pickTheCourse((await details.change("course")).getByRole("combobox", { name: "Golf course" }));
      await details.saveAndWait("course");
      await expect(details.row("course")).toContainText(MEDAL_COURSE);
    } else {
      await page.getByLabel("Tournament dates, first day").fill(today);
      await page.getByLabel("Tournament dates, last day").fill(today);
      const course = page.getByRole("combobox", { name: "Golf course" });
      await pickTheCourse(course);
      await page.locator("button.btn-primary", { hasText: /Save event|Adding the course/ }).click();
      await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeVisible({ timeout: 20_000 });
      await expect(course).toHaveValue(MEDAL_COURSE);
    }

    await open(page, "/registration", page.getByLabel("Player name", { exact: true }));
    for (const [i, p] of FIELD.entries()) {
      await page.getByLabel("Player name", { exact: true }).fill(p.name);
      await page.getByRole("textbox", { name: /^Email · optional/ }).fill(medalEmail(i));
      // A new club is on Par, which since 2026-10-21 (A7) asks no mobile unless the organizer does.
      await expect(page.getByRole("textbox", { name: /^Mobile · required/ }), "Par still demands a mobile").toHaveCount(0);
      await page.getByLabel("Handicap", { exact: true }).fill(p.index);
      await page.getByRole("button", { name: "Add to field" }).click();
      await expect(page.getByText(p.name).first()).toBeVisible({ timeout: 20_000 });
    }

    await open(page, "/stages");
    const rounds = await newRoundsDrawn(page, page.getByRole("button", { name: /^Stroke play round/ }));
    if (rounds) {
      // The create made the round, on the event's day.
      await expect(rounds.round("Round 1")).toContainText(/stroke\splay,\s18\sholes/i);
      await expect(rounds.round("Round 2")).toHaveCount(0);
    } else {
      await page.getByRole("button", { name: /^Stroke play round/ }).click();
      await page.getByLabel("Format for every round added").selectOption("Stroke Play");
      await page.getByRole("button", { name: /^Add stroke play round/ }).click();
      await expect(page.getByRole("button", { name: /^Round 1 · Stroke Play Round/ })).toBeVisible({ timeout: 20_000 });
    }

    await open(page, "/dashboard", page.getByRole("button", { name: "Publish to players" }));
    await live(page.getByRole("button", { name: "Publish to players" }), "Publish to players");
    await page.getByRole("button", { name: "Publish to players" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Publish to players" }).click();
    await expectLaunched(page);
  });

  // The member's own phone, signed in as her.
  const memberCtx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined });
  const fernIndex = FIELD.findIndex((p) => p.name === MEMBER);
  await memberCtx.addCookies([{ name: "ng_session", value: await memberSession(medalEmail(fernIndex), MEMBER), url: baseURL! }]);
  const member = await memberCtx.newPage();
  watchPageErrors(member, errors, "member");

  try {
    await test.step("before it is published, the member sees no tee time", async () => {
      // Signed in as her: her Board tab marks her own row. Not Today's leaders
      // tiles — before anybody has a place Today hangs no leaders at all
      // (2026-10-10), so they cannot prove whose phone this is.
      await open(member, "/me/board", member.locator("main").getByText(/Quayle/i).first());
      await expect(member.locator("main")).toContainText(/Quayle/i);
      await open(member, "/me", member.locator("main").getByText(/your card|start my card/i).first());
      await expect(member.locator("main")).not.toContainText(/Group \d+ · \d/);
    });

    await test.step("the secretary draws threes, balanced on handicap, off two tees, and saves a draft", async () => {
      await open(page, "/foursomes", page.getByRole("button", { name: /^Balanced handicap/ }));
      await expect(page.getByRole("heading", { level: 1, name: "Tee times & draw" })).toBeVisible();
      await page.getByRole("button", { name: /^Balanced handicap/ }).click();
      await page.locator("label.seg-opt", { hasText: /^\s*3\s*$/ }).click();
      await page.locator("label.seg-opt", { hasText: /^\s*Split\s*$/ }).click();
      await page.getByLabel("First tee").fill("07:30");
      await page.getByRole("button", { name: /^Save sheet/ }).click();
      await expect(async () => {
        await open(page, "/foursomes");
        await expect(page.getByText("Saved as a draft — this is the sheet you saved.")).toBeVisible();
      }).toPass({ timeout: 20_000 });
      // A draft is the secretary's: the member still sees nothing.
      await open(member, "/me", member.locator("main").getByText(/your card|start my card/i).first());
      await expect(member.locator("main")).not.toContainText(/Group \d+ · \d/);
    });

    /**
     * THE NIGHT BEFORE, AS IT HAPPENED (2026-10-17). The draft is right; the
     * secretary comes back to publish it. A re-draw used to reopen at 8:00, and
     * "Save & publish" publishes what is ON SCREEN — so publishing a saved
     * draft meant rebuilding it by hand. Now a re-draw starts from the saved
     * times, and the draft is published as it stands.
     */
    await test.step("a re-draw starts from the saved times, and the saved draft is published as it stands", async () => {
      await page.getByRole("button", { name: /^Re-draw this sheet/ }).click();
      await expect(page.getByLabel("First tee")).toHaveValue("07:30");
      await page.getByRole("button", { name: "Close the draw controls" }).click();

      await page.getByRole("button", { name: /^Publish this sheet/ }).click();
      await page.getByRole("button", { name: "Publish the tee sheet" }).click();
      await expect(page.getByText("Published to players — this is the sheet they have.")).toBeVisible({ timeout: 20_000 });
      // Never the contradiction it used to print straight after publishing.
      await expect(page.getByText(/new draw/)).toHaveCount(0);

      await expect(async () => {
        await open(page, "/foursomes");
        await expect(page.getByText(/Published to players — this is the sheet they have/)).toBeVisible();
      }).toPass({ timeout: 20_000 });

      // The draw the secretary sees, group by group.
      const group = (n: number) => page.locator(".card").filter({ has: page.getByText(new RegExp(`^Group ${n}$`)) }).filter({ hasText: /Hole \d+ · / }).first();
      await expect(group(1)).toContainText("Hole 1 · 7:30 AM");
      for (const name of ["Alder Quayle", "Dune Quayle", "Elm Quayle"]) await expect(group(1)).toContainText(name);
      await expect(group(2)).toContainText("Hole 10 · 7:30 AM");
      for (const name of ["Briar Quayle", "Cedar Quayle", MEMBER]) await expect(group(2)).toContainText(name);
    });

    await test.step("the member sees their group, time, tee and partners", async () => {
      await open(member, "/me", member.locator("main").getByText(/Group 2 · 7:30 AM/));
      const me = await member.locator("main").innerText();
      expect(me, `the member's page does not give their tee time:\n${me}`).toMatch(/Group 2 · 7:30 AM/);
      expect(me).toMatch(/With Briar Quayle, Cedar Quayle/);
      expect(me).toMatch(/starting on hole 10/);

      await open(member, "/dashboard", member.locator("main").getByText(/You're in Group 2 — hole 10 at 7:30 AM\./));
      const dash = await member.locator("main").innerText();
      expect(dash, `the member's dashboard does not place them:\n${dash}`).toMatch(/You're in Group 2 — hole 10 at 7:30 AM\./);
    });

    await test.step("the prizes she is playing for are on her Board", async () => {
      // Ajay, 2026-10-05: players see the prizes of the tournament they are in.
      await open(page, "/prizes", page.getByLabel("Category"));
      for (const [category, amount] of [["Winner", "50"], ["Nearest the pin", "15"]] as const) {
        await page.getByLabel("Category").fill(category);
        // The add form's box ("Amount ($)"), not a prize already in the list.
        await page.getByRole("spinbutton", { name: /^Amount \(/ }).fill(amount);
        await page.getByRole("button", { name: "Add", exact: true }).click();
        // The visible copy: Prizes draws a table on a desktop and stacked rows
        // on a phone, with the same labelled box in both, and the stacked one
        // comes first in the page — hidden at 1280px. `.first()` alone waited
        // on that hidden box and failed every desktop run of #793.
        await expect(page.getByLabel(`Amount for ${category}`).filter({ visible: true }).first()).toBeVisible({
          timeout: 20_000,
        });
      }

      await open(member, "/me/board");
      const prizes = member.locator("section", { has: member.getByRole("heading", { name: /Prizes/ }) });
      await expect(prizes, "the member cannot see what she is playing for").toBeVisible();
      await expect(prizes).toContainText(/Winner\s*\$50\.00/);
      await expect(prizes).toContainText(/Nearest the pin\s*\$15\.00/);
    });
  } finally {
    await memberCtx.close();
  }
  expect(errors, "a screen threw").toEqual([]);
});

/**
 * @redesign: THE SAME DRAW ON THE REDESIGNED SCREEN (R9a). The secretary's sheet is the DRAW section of
 * Tee times & draw: its folded line says where the sheet stands, and the groups sit under it, where the
 * old Tee sheet drew them. Read from the fixture, a published Round 1 of two groups.
 * Service workers blocked. Memory: one browser context and one page, about 150 MB.
 */
test.describe("@redesign the draw on Tee times & draw", () => {
  const MARK = "zz-rd-teesheet";
  let day: TeeTimesDay;
  test.beforeAll(async () => {
    day = await seedTeeTimesDay(MARK);
  });
  test.afterAll(async () => {
    await dropTeeTimesDay(MARK);
  });

  test("the published sheet is the draw section's, with its groups under it", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await withTeeTimes(browser, baseURL!, testInfo, day, async (screen) => {
      await screen.open(day.round1);
      await expect(screen.room()).toContainText("Players can see it.");
      await expect(screen.section("draw")).toContainText("Group 1");
      await expect(screen.section("draw")).toContainText(day.placed[0].name);
    });
  });

  test("a LIVE stroke event's sheet is open: no locked-because-live banner over controls that work (the scope is teeSheet, not draw)", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await withTeeTimes(browser, baseURL!, testInfo, day, async (screen, page) => {
      await screen.open(day.round1);
      await expect(screen.section("draw").locator("[data-locked-once]")).toHaveAttribute("data-locked-once", "open");
      await expect(screen.section("draw").getByText(/locked/i)).toHaveCount(0);
      await expect(page.getByRole("heading", { level: 1, name: "Tee times & draw" })).toBeVisible();
    });
  });

  test("the secretary puts the player who is in no group into the group with room, and stays on the new screen", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await withTeeTimes(browser, baseURL!, testInfo, day, async (screen, page) => {
      await screen.open(day.round1);
      const card = (await screen.openSection("teeTimes")).locator('section[aria-label="Put in a group"]');
      await expect(card).toContainText("Not in a group yet (1)");
      const choose = card.getByLabel(`Group for ${day.unplaced.name}`);
      // Group 1 holds four (read from the fixture): only Group 2 is offered.
      await expect(choose.locator("option").nth(1)).toContainText("Group 2");
      await live(choose);
      await choose.selectOption({ index: 1 });
      await card.getByRole("button", { name: "Put in group" }).click();
      await expect
        .poll(async () => {
            const row = await prisma.stage.findUnique({ where: { id: day.round1 }, select: { teeSheet: true } });
            const groups = (JSON.parse(row?.teeSheet || "{}").groups ?? []) as { playerIds: string[] }[];
            return groups[1]?.playerIds ?? [];
          }, { timeout: 20_000, message: "the player was not put in Group 2" })
        .toContain(day.unplaced.id);
      // The refresh after the action keeps the new screen: the old Tee sheet is not what comes back.
      await expect(page.getByRole("heading", { level: 1, name: "Tee times & draw" })).toBeVisible();
      await expect(page).toHaveURL(/stepper=1/);
      // Look again, as the secretary would: the draw still lists the player, and nobody waits for a group.
      await page.reload();
      await expect(page.getByRole("heading", { level: 1, name: "Tee times & draw" })).toBeVisible();
      await expect(screen.section("draw")).toContainText(day.unplaced.name);
      // With nobody left in no group the card is not drawn at all (the first run showed "element(s) not found"), so count it.
      await expect(screen.section("teeTimes").locator('section[aria-label="Put in a group"]')).toHaveCount(0);
    });
  });
});

/**
 * @redesign: THE FOOT IS WHERE A SHEET IS SAVED AND PUBLISHED. A new draw is saved without showing it; the press then publishes it, and asks
 * once first. Nothing over the groups moves while the press changes, and what was published is there on another load.
 */
test.describe("@redesign the tee sheet saved and published from the card's foot", () => {
  const MARK = "zz-rd-teesheet-foot";
  let day: TeeTimesDay;
  test.beforeAll(async () => {
    day = await seedTeeTimesDay(MARK);
  });
  test.afterAll(async () => {
    await dropTeeTimesDay(MARK);
  });

  test("a draw is saved unseen, then published after one question, and is there on another load", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    await withTeeTimes(browser, baseURL!, testInfo, day, async (screen, page) => {
      const row = async () => prisma.stage.findUniqueOrThrow({ where: { id: day.round2 }, select: { teeSheet: true, teeSheetPublished: true } });
      const groupsStored = async () => (JSON.parse((await row()).teeSheet || "{}").groups ?? []).length;
      expect(await groupsStored(), "CONTROL: Round 2 already has a sheet").toBe(0);
      await screen.open(day.round2);
      const save = screen.foot().getByRole("button", { name: "Save sheet", exact: true });
      await live(save);
      await expect(screen.foot()).toContainText("This draw is not saved, and players can’t see it yet.");
      // Measured from the card, not from the glass: a tap may roll the page first, and that is the finger's doing.
      const top = async () => Math.round(((await page.locator("#group-1").boundingBox())?.y ?? -1) - ((await screen.room().boundingBox())?.y ?? 0));
      await save.click();
      await expect.poll(groupsStored, { timeout: 20_000, message: "the draw was not saved" }).toBeGreaterThan(0);
      expect((await row()).teeSheetPublished, "Save sheet showed it to the players").toBe(false);
      await expect(screen.room()).toContainText("Saved. Players can’t see it yet.");

      const publish = screen.foot().getByRole("button", { name: "Publish Round 2's tee times", exact: true });
      await live(publish);
      await expect(publish).not.toHaveAttribute("aria-disabled", "true");
      const before = await top();
      await publish.click();
      const sure = screen.foot().getByRole("button", { name: "Publish the tee sheet", exact: true });
      await expect(sure).toBeVisible();
      expect(Math.abs((await top()) - before), "the question moved the groups").toBeLessThanOrEqual(1);
      expect((await row()).teeSheetPublished, "the first press published it").toBe(false);
      await expect(sure).not.toHaveAttribute("aria-disabled", "true");
      await sure.click();
      await expect.poll(async () => (await row()).teeSheetPublished, { timeout: 20_000, message: "the sheet was not published" }).toBe(true);
      await expect(screen.room()).toContainText("Players can see it.");

      await page.reload();
      await expect(screen.room()).toContainText("Players can see it.");
      await expect(screen.foot().getByRole("button", { name: /^Publish/ }), "a shown sheet still offers its publish").toHaveCount(0);
      expect(await pageSidewaysPx(page), "the page slides sideways").toBeLessThanOrEqual(0);
    });
  });
});

/**
 * EACH ROUND IS DEALT ITS OWN FOURSOMES (F-TEESHEET-3, 18 Dec 2026). Every round's random draw used to be dealt from the
 * same number, so sixteen players who entered for two days were handed the same three partners on both.
 *
 * Why two draws can never match here by luck: the deal is worked out from the round's id and how many times it was dealt,
 * so the two rounds are given FIXED ids below and the same sixteen always stand in the same order. The same three draws
 * come out on every run. Worked out apart from the app (players by entry number):
 *   Round 1, first deal   1 6 9 13 · 2 8 12 14 · 3 5 10 16 · 4 7 11 15
 *   Round 2, first deal   1 3 5 11 · 2 6 13 16 · 4 7 10 12 · 8 9 14 15
 *   Round 2, reshuffled   1 6 11 12 · 2 9 15 16 · 3 5 8 10 · 4 7 13 14
 * The foursomes are compared as sets: who plays with whom, whatever order the groups or the names stand in.
 * Service workers blocked (`withTeeTimesAs`). Memory: one browser context and one page, about 150 MB.
 */
test.describe("the random draw of a two-round tournament", () => {
  const MARK = "zz-round-own-draw";
  let club: Club;
  let eventId = "";
  let names = new Map<string, string>();
  const ROUND_1 = `${MARK}-round-1`;
  const ROUND_2 = `${MARK}-round-2`;

  test.beforeAll(async () => {
    club = await makeClub(MARK, { timeZone: "UTC" });
    const made = await makeEvent(club, "Two Days", {
      status: "live",
      stages: [{ playedOn: addDays(dayIn("UTC"), 1) }, { playedOn: addDays(dayIn("UTC"), 2) }],
      players: 16,
    });
    eventId = made.event.id;
    for (const [i, id] of [ROUND_1, ROUND_2].entries()) await prisma.stage.update({ where: { id: made.stages[i].id }, data: { id } });
    await prisma.player.updateMany({ where: { eventId }, data: { handicap: 12 } });
    names = new Map(made.players.map((p) => [p.id, p.name]));
  });
  test.afterAll(async () => {
    await dropClub(MARK);
  });

  /** Who plays with whom, one line a group, in an order of their own so that only the company counts. */
  const company = (groups: string[][]) => groups.map((g) => [...g].sort().join(" + ")).sort();
  const onScreen = async (draw: Locator) =>
    company((await innerTextsOf(draw.locator('[id^="group-"]'))).map((card) => [...names.values()].filter((name) => card.includes(name))));
  const row = async (roundId: string) => (await prisma.stage.findUniqueOrThrow({ where: { id: roundId }, select: { teeSheet: true } })).teeSheet;
  const stored = async (roundId: string) =>
    company(((JSON.parse((await row(roundId)) || "{}").groups ?? []) as { playerIds: string[] }[]).map((g) => g.playerIds.map((id) => names.get(id) ?? id)));
  /** Sixteen in fours, everybody once. Without it two empty screens would be "the same". */
  const fourFours = (foursomes: string[], where: string) => {
    expect(foursomes.map((g) => g.split(" + ").length), `${where}: not four fours`).toEqual([4, 4, 4, 4]);
    expect(foursomes.flatMap((g) => g.split(" + ")).sort(), `${where}: somebody is missing or twice`).toEqual([...names.values()].sort());
  };
  const save = async (page: Page, screen: TeeTimesPage, roundId: string, shown: string[]) => {
    await screen.foot().getByRole("button", { name: "Save sheet" }).click();
    await expect.poll(() => stored(roundId), { timeout: 20_000, message: "what was stored is not what was on the screen" }).toEqual(shown);
    await savedBeforeReload(screen.foot());
    expect(await pageSidewaysPx(page), "the page scrolls sideways after Save sheet").toBeLessThanOrEqual(0);
  };

  test("each round is dealt its own foursomes, and each is stored and read back as it was shown", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    await withTeeTimesAs(browser, baseURL!, testInfo, { club, eventId }, async (screen, page) => {
      watchPageErrors(page, errors);
      let first: string[] = [];
      let firstRow = "";

      await test.step("Round 1: the draw on the screen is the one stored, and the one there after a reload", async () => {
        await screen.open(ROUND_1);
        const draw = await screen.openSection("draw");
        await expect(draw.getByRole("button", { name: "Reshuffle" }), "Round 1 does not offer a draw").toBeVisible();
        first = await onScreen(draw);
        fourFours(first, "Round 1");
        await save(page, screen, ROUND_1, first);
        firstRow = await row(ROUND_1);
        await page.reload();
        await screen.openSection("draw");
        await expect(draw.getByRole("button", { name: /Re-draw this sheet/ }), "Round 1 did not come back as a saved sheet").toBeVisible();
        expect(await onScreen(draw), "Round 1 came back with other groups").toEqual(first);
      });

      await test.step("Round 2: other foursomes than Round 1, the same ones after a reload", async () => {
        await screen.open(ROUND_2);
        const draw = await screen.openSection("draw");
        await expect(draw.getByRole("button", { name: "Reshuffle" }), "Round 2 does not offer a draw").toBeVisible();
        const dealt = await onScreen(draw);
        fourFours(dealt, "Round 2");
        expect(dealt, "Round 2 was dealt Round 1's foursomes").not.toEqual(first);
        await page.reload();
        await screen.openSection("draw");
        await expect(draw.getByRole("button", { name: "Reshuffle" })).toBeVisible();
        expect(await onScreen(draw), "Round 2's draw changed with nothing pressed").toEqual(dealt);
      });

      await test.step("Round 2 reshuffled and saved is stored as shown, and Round 1's stored sheet is not touched", async () => {
        const draw = screen.section("draw");
        const dealt = await onScreen(draw);
        await draw.getByRole("button", { name: "Reshuffle" }).click();
        await expect.poll(() => onScreen(draw), { timeout: 10_000, message: "Reshuffle dealt the same foursomes" }).not.toEqual(dealt);
        expect(await pageSidewaysPx(page), "the page scrolls sideways after Reshuffle").toBeLessThanOrEqual(0);
        const again = await onScreen(draw);
        fourFours(again, "Round 2 reshuffled");
        await save(page, screen, ROUND_2, again);
        await page.reload();
        await screen.openSection("draw");
        await expect(draw.getByRole("button", { name: /Re-draw this sheet/ }), "Round 2 did not come back as a saved sheet").toBeVisible();
        expect(await onScreen(draw), "Round 2 came back with other groups").toEqual(again);
        expect(await row(ROUND_1), "saving Round 2 changed Round 1's stored sheet").toBe(firstRow);
      });
    });
    expect(errors, "a screen threw").toEqual([]);
  });
});
