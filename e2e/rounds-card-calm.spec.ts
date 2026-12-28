import { test, expect, type Locator } from "./coverage";
import { expectAtLeastPx } from "./at-least-px";
import { RoundsScreen } from "./console/rounds";
import { expectFitsAt320, pageSidewaysPx } from "./overflow";
import { watchPageErrors } from "./page-errors";
import { pressRadio } from "./press-radio";
import { prisma, makeClub, dropClub, makeEvent, returnCard, signIn, signInWith, sessionOf, type Club } from "./rounds-fixture";

/**
 * ROUNDS & FORMATS, WITH THE CONDITIONS OF PLAY ON ONE CARD (RD-08), as the secretary of a small club does it at the screen's building
 * address (`/stages?stepper=1&build=1`). Her journey: the event is made, she reads how it is played, changes what is different this
 * time, and goes on to entries.
 *
 *   read        a standard medal: the round and its four conditions, each with where it comes from, "All standard", nothing open
 *   changed     Scoring to Gross in three presses: kept, counted, the Allowance line gone with it, the same on a fresh load, and back
 *   the round   its day and its holes are one Save, and nothing is written before it; another line waits for it
 *   fixed       published over two rounds: the cut is Fixed, the reason once, the correction beside it, none of it offered to an assistant
 *   corrected   a round with a card in: Correct, what it does is said, and nothing is written until the button that names the card
 *   the draw    Round 1 is over: the card's own press for Round 2's pairings leads to drawing them, and they are drawn
 *   fits        375 and 320 px wide: no sideways scroll, nothing pressed under 44 px
 *
 * WHAT IT CANNOT SEE: the arithmetic of an allowance (the audit and matrix tests hold it), a league of many weeks and a cup (the
 * `@redesign` blocks of rounds-locked-once, rounds-timeline and organizer-cup).
 *
 * Service workers are blocked because this spec saves (WebKit). One page at a time, one small club a test, about 150 MB.
 */
const WALKED = ["desktop", "phone"];
test.use({ serviceWorkers: "block", actionTimeout: 15_000 });
test.describe.configure({ timeout: 150_000 });
test.afterAll(async () => {
  await prisma.$disconnect();
});

const markFor = (what: string, project: string) => `zz-rcc-${what}-${project}`;
const DAY = "2099-06-13";
const NEXT_DAY = "2099-06-14";
const EVENT = { startOn: DAY, endOn: NEXT_DAY, dates: "Jun 13, 2099" };
const stored = (id: string) => prisma.stage.findUniqueOrThrow({ where: { id } });

/** A second person of the same club's event, with the assistant's role on it. */
async function assistantOf(club: Club, eventId: string): Promise<string> {
  const email = `${club.mark}-assistant@example.invalid`;
  const user = await prisma.user.create({ data: { email, name: "Zz Assistant", password: "x:unusable", emailVerifiedAt: new Date() } });
  await prisma.account.create({ data: { eventId, name: "Zz Assistant", email, role: "assistant" } });
  return sessionOf(user.id);
}

/** Every press in `where` that is on the screen, with how high it stands. */
async function pressHeights(where: Locator): Promise<{ says: string; height: number }[]> {
  const presses = where.locator(".r-press, .r-more-press, .r-second, .c-primary, .r-option");
  const out: { says: string; height: number }[] = [];
  for (let i = 0; i < (await presses.count()); i += 1) {
    const box = await presses.nth(i).boundingBox();
    if (box) out.push({ says: ((await presses.nth(i).textContent()) ?? "").trim(), height: box.height });
  }
  return out;
}

test.describe("@redesign the rounds and their conditions on one card", () => {
  test("a standard medal is read whole; Scoring is changed, is there on a fresh load, and goes back to the standard", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = markFor("read", testInfo.project.name);
    const club = await makeClub(mark);
    try {
      const { event, stages } = await makeEvent(club, "Spring Medal", { stages: [{ playedOn: DAY }], event: EVENT });
      await signIn(context, baseURL!, club, event.id);
      const screen = new RoundsScreen(page);
      await screen.open();

      // READ: the round, then what it is played under and where each answer comes from.
      await expect(screen.round("Round 1")).toContainText("Stroke play, 18 holes");
      await expect(screen.row("scoring")).toContainText("Net");
      await expect(screen.row("scoring")).toContainText("Gross is shown beside it.");
      await expect(screen.row("allowance")).toContainText("95% of course handicap");
      await expect(screen.row("allowance")).toContainText("The recommended allowance for individual stroke play");
      await expect(screen.row("ties")).toContainText("Countback");
      await expect(screen.row("cards")).toContainText("Signed by marker and player");
      await expect(screen.root().getByText("All standard", { exact: true })).toBeVisible();
      await expect(screen.root().locator(".r-editor"), "a line is open on arrival").toHaveCount(0);
      await expect(screen.row("cut"), "a cut is asked of a one-round medal").toHaveCount(0);
      expect(await screen.filled().count(), "more than one filled button").toBeLessThanOrEqual(1);

      // Details reads the method and changes nothing.
      await expect(await screen.change("ties")).toContainText("the better last 9 holes wins");
      await expect(screen.dock().getByRole("button", { name: /^Save / }), "reading the method offers a Save").toHaveCount(0);
      await screen.row("ties").getByRole("button", { name: "Close Ties" }).click();

      // CHANGED: Change, Gross, Save.
      await pressRadio((await screen.change("scoring")).getByRole("radio", { name: /^Gross No handicap/ }));
      expect((await stored(stages[0].id)).scoringBasis, "the pick was written before Save").toBe("net");
      await screen.save("Save scoring").click();
      await expect(screen.said()).toContainText("Scoring saved.", { timeout: 20_000 });
      await expect(screen.row("scoring")).toContainText("Changed for this event");
      await expect(screen.root().getByText("1 changed")).toBeVisible();
      await expect(screen.row("allowance"), "a gross round still says an allowance").toHaveCount(0);
      expect((await stored(stages[0].id)).scoringBasis).toBe("gross");

      await screen.reload();
      await expect(screen.row("scoring"), "Gross was not there on a fresh load").toContainText("Net is shown beside it.");
      await expect(screen.row("scoring")).toContainText("Changed for this event");

      await screen.row("scoring").getByRole("button", { name: "Use the standard for Scoring" }).click();
      await expect(screen.row("allowance"), "the allowance did not come back with net").toContainText("95% of course handicap", { timeout: 20_000 });
      await expect(screen.root().getByText("All standard", { exact: true })).toBeVisible();
      expect((await stored(stages[0].id)).scoringBasis).toBe("net");
    } finally {
      await dropClub(mark).catch(() => {});
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("a round's day and holes are one Save; another line waits for it, and Cancel puts it back", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = markFor("round", testInfo.project.name);
    const club = await makeClub(mark);
    try {
      const { event, stages } = await makeEvent(club, "Spring Medal", { stages: [{ playedOn: DAY }], event: EVENT });
      await signIn(context, baseURL!, club, event.id);
      const screen = new RoundsScreen(page);
      await screen.open();
      const line = screen.round("Round 1");

      const editor = await screen.change(line);
      await editor.getByLabel("Day", { exact: true }).fill(NEXT_DAY);
      await pressRadio(editor.getByRole("radio", { name: "9 holes" }));
      // ONE LINE AT A TIME: Allowance waits while this one holds a change.
      await screen.press(screen.row("allowance")).click();
      await expect(screen.dock()).toContainText("Save or cancel this line first.");
      await expect(screen.editorOf(screen.row("allowance"))).toHaveCount(0);
      await screen.dock().getByRole("button", { name: "Cancel" }).click();
      await expect(screen.editorOf(line)).toHaveCount(0);
      await expect(line).toContainText("Stroke play, 18 holes");
      expect(await stored(stages[0].id), "Cancel wrote something").toMatchObject({ playedOn: DAY, holes: 18 });

      const again = await screen.change(line);
      await expect(again.getByLabel("Day", { exact: true }), "what was cancelled is still in the box").toHaveValue(DAY);
      await again.getByLabel("Day", { exact: true }).fill(NEXT_DAY);
      await pressRadio(again.getByRole("radio", { name: "9 holes" }));
      await screen.saveAndWait("Save Round 1", "Round 1 saved.");
      await expect.poll(() => stored(stages[0].id), { message: "the day and the holes were not kept together" }).toMatchObject({ playedOn: NEXT_DAY, holes: 9, format: "Stroke Play" });

      await screen.reload();
      await expect(line).toContainText("Stroke play, 9 holes");
      await expect((await screen.change(line)).getByLabel("Day", { exact: true }), "the new day was not there on a fresh load").toHaveValue(NEXT_DAY);
    } finally {
      await dropClub(mark).catch(() => {});
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("published, the cut is fixed and the card says why once; a round with a card in is corrected by name, and an assistant is offered neither", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = markFor("fixed", testInfo.project.name);
    const club = await makeClub(mark);
    try {
      const { event, stages, players } = await makeEvent(club, "Two Day Medal", { stages: [{ playedOn: DAY }, { playedOn: NEXT_DAY }], event: EVENT });
      await signIn(context, baseURL!, club, event.id);
      const screen = new RoundsScreen(page);
      await screen.open();
      await expect(screen.row("cut")).toContainText("Everyone plays Round 2");
      await expect(screen.press(screen.row("cut")), "CONTROL: the cut has no Change before publishing").toBeVisible();
      await expect(screen.lockNotes()).toHaveCount(0);

      // Published, and the first card of each round is in.
      await prisma.event.update({ where: { id: event.id }, data: { status: "live", launchedAt: new Date() } });
      for (const s of stages) await returnCard(event.id, s.id, players[0].id);
      await screen.reload();
      await expect(screen.row("cut")).toHaveAttribute("data-row-state", "locked");
      await expect(screen.row("cut")).toContainText("Fixed");
      await expect(screen.press(screen.row("cut")), "the fixed cut still offers its Change").toHaveCount(0);
      await expect(screen.lockNotes()).toHaveCount(1);
      await expect(screen.lockNotes()).toContainText("The cut is fixed.");
      await expect(screen.lockNotes()).toContainText("fixed when you published");
      await expect(screen.lockNotes().getByRole("button", { name: "Make a committee correction" })).toBeVisible();

      // Round 1's allowance, put right: what it does is said, and only the button that names the card writes it.
      const allowance = screen.row("allowance");
      await expect(allowance.getByRole("button", { name: "Correct Allowance" })).toBeVisible();
      const editor = await screen.change("allowance");
      await pressRadio(editor.getByRole("radio", { name: "Round 1" }));
      await pressRadio(editor.getByRole("radio", { name: /^100%/ }));
      await expect(editor.locator("[data-consequence]")).toContainText("Every net score in Round 1 (1 card) is worked out again.");
      expect((await stored(stages[0].id)).handicapAllowance, "a scored round was changed before it was confirmed").toBe(0);
      await screen.save("Change it for 1 card").click();
      await expect(screen.said()).toContainText("Allowance saved.", { timeout: 20_000 });
      await expect.poll(async () => (await stored(stages[0].id)).handicapAllowance, { message: "the correction was not stored" }).toBe(100);
      expect((await stored(stages[1].id)).handicapAllowance, "Round 2 was changed with it").toBe(0);
      await screen.reload();
      await expect(allowance).toContainText("Round 1: 100%");

      // The assistant reads all of it, and is offered nothing that would be refused.
      await context.clearCookies();
      await signInWith(context, baseURL!, await assistantOf(club, event.id), event.id);
      await screen.open();
      await expect(allowance).toContainText("Round 1: 100%");
      await expect(screen.lockNotes()).toContainText("Only the Organizer can make a committee correction.");
      await expect(screen.root().getByRole("button", { name: "Make a committee correction" })).toHaveCount(0);
      for (const row of ["scoring", "allowance", "cut", "cards"] as const) await expect(screen.press(screen.row(row)), `an assistant is offered ${row}`).toHaveCount(0);
      // CONTROL: the day is a staff press, so the round's own line still opens for them.
      await expect((await screen.change(screen.round("Round 2"))).getByLabel("Day", { exact: true })).toHaveValue(NEXT_DAY);
    } finally {
      await dropClub(mark).catch(() => {});
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("Round 1 is over: the press that names Round 2's pairings leads to drawing them, and never to the form that adds a round", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = markFor("pairings", testInfo.project.name);
    const club = await makeClub(mark);
    try {
      const { event, stages, players, flights } = await makeEvent(club, "Winter Singles", {
        status: "live", players: 4, flights: 1, event: { ...EVENT, format: "match", launchedAt: new Date() },
        stages: [{ type: "Round Robin", format: "Match Play", playedOn: DAY }, { type: "Round Robin", format: "Match Play", playedOn: NEXT_DAY }],
      });
      const holes = JSON.stringify([...Array(10).fill("A"), ...Array(8).fill("H")]);
      for (const [a, b] of [[players[0], players[1]], [players[2], players[3]]]) {
        await prisma.match.create({ data: { eventId: event.id, stageId: stages[0].id, groupId: flights[0].id, round: 1, playerAId: a.id, playerBId: b.id, holes } });
      }
      await prisma.stage.update({ where: { id: stages[0].id }, data: { closedAt: new Date() } });
      await signIn(context, baseURL!, club, event.id);
      const screen = new RoundsScreen(page);
      await screen.open();
      // With every room of the new look shown, as here, a round is drawn on Tee times. While it is still drawn on this card the same
      // press opens that line instead: `rounds-rows.test.ts` and `rounds-card.test.tsx`.
      const press = screen.dock().getByRole("link", { name: /^Generate Round.2 pairings$/ });
      await expect(press, "the press that names Round 2's pairings does not go where they are drawn").toBeVisible();
      expect(await prisma.match.count({ where: { stageId: stages[1].id } }), "CONTROL: Round 2 is drawn already").toBe(0);

      await press.click();
      await page.waitForURL((to) => to.pathname === "/foursomes" && to.searchParams.get("round") === stages[1].id);
      await page.getByRole("button", { name: /^Draw Round.2's matches$/ }).click();
      await expect.poll(() => prisma.match.count({ where: { stageId: stages[1].id } }), { message: "Round 2 was not drawn", timeout: 20_000 }).toBeGreaterThan(0);
      expect(await prisma.stage.count({ where: { eventId: event.id } }), "a round was added").toBe(2);
      // Drawn: it is not offered again.
      await screen.open();
      await expect(screen.dock().getByText(/pairings/)).toHaveCount(0);
    } finally {
      await dropClub(mark).catch(() => {});
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("the card and an open line fit 375 and 320 px, and every press is 44 px high", async ({ page, context, baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "measured once, on the phone project");
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = markFor("fit", testInfo.project.name);
    const club = await makeClub(mark);
    try {
      const { event } = await makeEvent(club, "Two Day Medal", { stages: [{ playedOn: DAY }, { playedOn: NEXT_DAY }], event: EVENT });
      await signIn(context, baseURL!, club, event.id);
      const screen = new RoundsScreen(page);
      await page.setViewportSize({ width: 375, height: 812 });
      await screen.open();
      const cut = await screen.change("cut");
      await pressRadio(cut.getByRole("radio", { name: /^The top players/ }));
      await cut.getByLabel("How many go through").fill("2");
      expect(await pageSidewaysPx(page), "the page scrolls sideways at 375px with the cut open").toBeLessThanOrEqual(0);
      const open = await pressHeights(screen.root());
      expect(open.length, "CONTROL: no press was measured").toBeGreaterThan(8);
      for (const p of open) expectAtLeastPx(p.height, 44, `"${p.says}" at 375px`);
      await screen.saveAndWait("Save the cut", "The cut is saved.");
      await expect(screen.row("cut")).toContainText("Top 2");

      // Measured on the page's own region: the card's foot is drawn as wide as the phone, 14px past the card on each side.
      await expectFitsAt320(page, page.locator("main"), "Rounds & formats", [screen.press(screen.round("Round 1")), screen.press(screen.row("scoring")), screen.press(screen.row("cut")), screen.customise()]);
      await expect(screen.row("cut"), "the cut was not there on a fresh load").toContainText("Top 2");
    } finally {
      await dropClub(mark).catch(() => {});
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
