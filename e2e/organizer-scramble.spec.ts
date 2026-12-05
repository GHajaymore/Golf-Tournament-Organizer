import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { seedOrganizer, teardownOrganizer, medalEmail, MEDAL_PARS, MEDAL_COURSE } from "./organizer-fixture.mjs";
import { makeBoardPublic, readPublicBoard } from "./public-board";
import { expectLaunched } from "./end-early";

/**
 * A FOUR-PERSON TEXAS SCRAMBLE ON NET, RUN FROM NOTHING — the society day and
 * the charity day, which is most of the golf a club's members play as a team.
 *
 * A side plays off a share of its players' course handicaps, lowest first:
 * 25%, 20%, 15% and 10% (the WHS recommended allowance for a four-person
 * scramble; `SCRAMBLE_WEIGHTS_4`), summed and rounded once. The tee is rated
 * 72.0 / 113 over par 72, so a course handicap is the index:
 *
 *   side     indexes          share                         plays off  gross  net
 *   Eagles   0, 2, 4, 6       0 + 0.4 + 0.6 + 0.6 = 1.6         2       62    60
 *   Hackers  18, 22, 26, 30   4.5 + 4.4 + 3.9 + 3.0 = 15.8     16       70    54
 *
 * Net turns gross upside down: the Hackers win. A flat 25% of the combined
 * total plays the sides off 3 and 24, and the shares taken highest-first plays
 * them off 3 and 18 — either prints a different table.
 */

type Side = { name: string; members: { name: string; index: string }[]; playsOff: number; gross: number; net: number };
const SIDES: Side[] = [
  {
    name: "Eagles",
    members: [
      { name: "Ash Quayle", index: "0" },
      { name: "Birch Quayle", index: "2" },
      { name: "Cherry Quayle", index: "4" },
      { name: "Damson Quayle", index: "6" },
    ],
    playsOff: 2,
    gross: 62,
    net: 60,
  },
  {
    name: "Hackers",
    members: [
      { name: "Elder Quayle", index: "18" },
      { name: "Fir Quayle", index: "22" },
      { name: "Gorse Quayle", index: "26" },
      { name: "Hazel Quayle", index: "30" },
    ],
    playsOff: 16,
    gross: 70,
    net: 54,
  },
];
const PAR = MEDAL_PARS.reduce((a: number, b: number) => a + b, 0);
const TOURNAMENT = "Society Day — Texas Scramble";

test.beforeAll(async () => {
  const { session } = await seedOrganizer();
  process.env.ORGANIZER_SESSION = session;
});
test.afterAll(async () => {
  await teardownOrganizer();
});
test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([{ name: "ng_session", value: process.env.ORGANIZER_SESSION!, url: baseURL! }]);
});

async function open(page: Page, path: string, ready?: ReturnType<Page["locator"]>) {
  await page.goto(`${path}${path.includes("?") ? "&" : "?"}bust=${Date.now()}`);
  if (ready) await expect(ready, `${path} has not drawn the control the next step uses`).toBeVisible({ timeout: 20_000 });
}

/** A side's card: birdies on the first holes until it is `toPar` under, pars after. */
const card = (toPar: number) => MEDAL_PARS.map((p: number, i: number) => p + (i < Math.abs(toPar) ? Math.sign(toPar) : 0));

test("a new organizer runs a four-person scramble on net", async ({ page, baseURL }) => {
  test.setTimeout(420_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);

  await test.step("create, date and course", async () => {
    await open(page, "/choose", page.getByLabel("Tournament name"));
    await page.getByLabel("Tournament name").fill(TOURNAMENT);
    await page.getByRole("button", { name: /^A single round/ }).click();
    await page.getByRole("button", { name: "Create tournament" }).click();
    await page.waitForURL(/\/registration/, { timeout: 60_000 }); // a new tournament opens on Entries
    await page.goto("/dashboard");

    await open(page, "/event", page.getByLabel("Tournament dates, first day"));
    const today = new Date().toISOString().slice(0, 10);
    await page.getByLabel("Tournament dates, first day").fill(today);
    await page.getByLabel("Tournament dates, last day").fill(today);
    const course = page.getByRole("combobox", { name: "Golf course" });
    await course.click();
    await course.fill("Kingsbarn Heath");
    await page.locator('#course-picker-list [role="option"]', { hasText: "Dayton" }).first().click();
    await page.locator("button.btn-primary", { hasText: /Save event|Adding the course/ }).click();
    await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(course).toHaveValue(MEDAL_COURSE);
  });

  await test.step("enter the eight players", async () => {
    await open(page, "/registration", page.getByLabel("Player name", { exact: true }));
    const everyone = SIDES.flatMap((s) => s.members);
    for (const [i, p] of everyone.entries()) {
      await page.getByLabel("Player name", { exact: true }).fill(p.name);
      await page.getByRole("textbox", { name: /^Email · optional/ }).fill(medalEmail(i));
      // A new club is on Par, which since 2026-10-21 (A7) asks no mobile unless the organizer does.
      await expect(page.getByRole("textbox", { name: /^Mobile · required/ }), "Par still demands a mobile").toHaveCount(0);
      await page.getByLabel("Handicap", { exact: true }).fill(p.index);
      await page.getByRole("button", { name: "Add to field" }).click();
      await expect(page.getByText(p.name).first()).toBeVisible({ timeout: 20_000 });
    }
  });

  await test.step("one Texas Scramble round, on net", async () => {
    await open(page, "/stages", page.getByRole("button", { name: /^Stroke play round/ }));
    await page.getByRole("button", { name: /^Stroke play round/ }).click();
    await page.getByLabel("Format for every round added").selectOption("Texas Scramble");
    await page.getByRole("button", { name: /^Add stroke play round/ }).click();
    const customize = page.getByRole("button", { name: /^Customize this round/ });
    await expect(customize).toBeVisible({ timeout: 20_000 });
    // On the face of the round since 2026-10-16, not behind Customize.
    await page.locator("label.seg-opt", { hasText: /^\s*Net\s*$/ }).click();
    await expect(async () => {
      await open(page, "/stages");
      await expect(page.locator("label.seg-opt", { hasText: /^\s*Net\s*$/ }).locator("input")).toBeChecked();
    }).toPass({ timeout: 20_000 });
  });

  await test.step("the two sides, picked by the committee", async () => {
    await open(page, "/teams", page.getByLabel("Add a team"));
    // A refused press says so and never says Saved beside it (B137). The box stops typing at the limit, so the
    // too-long name is set the way a paste past it would arrive.
    await page.getByLabel("Add a team").evaluate((el: HTMLInputElement) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, "Z".repeat(200));
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.getByRole("button", { name: "Add team" }).click();
    await expect(page.getByText(/Keep the team's name to \d+ characters/), "the refusal is not said").toBeVisible({ timeout: 20_000 });
    // Settled first (the button is pressable again), so the absence below is not read before the press ends.
    await expect(page.getByRole("button", { name: "Add team" })).toBeEnabled({ timeout: 20_000 });
    await expect(page.getByText("Saved", { exact: true }), "a refused press says Saved").toHaveCount(0);
    await page.getByLabel("Add a team").fill("");
    for (const side of SIDES) {
      await page.getByLabel("Add a team").fill(side.name);
      await page.getByRole("button", { name: "Add team" }).click();
      await expect(page.getByLabel(`Name of ${side.name}`)).toBeVisible({ timeout: 20_000 });
    }
    for (const side of SIDES) {
      const cardEl = page.locator(".card", { has: page.getByLabel(`Name of ${side.name}`) });
      for (const m of side.members) {
        await cardEl.getByRole("button", { name: "Add player" }).click();
        const pick = page.getByLabel(`Add a player to ${side.name}`);
        const value = await pick.locator("option", { hasText: m.name }).getAttribute("value");
        await pick.selectOption(value!);
        await expect(cardEl.getByText(m.name)).toBeVisible({ timeout: 20_000 });
      }
      // The share of handicaps the side plays off, worked by hand above.
      await expect(cardEl.getByText(`Plays off ${side.playsOff}`), `${side.name} plays off the wrong handicap`).toBeVisible();
    }
  });

  await test.step("launch", async () => {
    await makeBoardPublic(page);
    await open(page, "/dashboard", page.getByRole("button", { name: "Launch tournament" }));
    await page.getByRole("button", { name: "Launch tournament" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Launch tournament" }).click();
    await expectLaunched(page);
  });

  await test.step("each side's card", async () => {
    for (const side of SIDES) {
      await open(page, "/entry", page.getByRole("button", { name: "Full card" }).or(page.getByLabel(`${side.name}, hole 1, par ${MEDAL_PARS[0]}`)).first());
      const full = page.getByRole("button", { name: "Full card" });
      if (await full.count()) await full.click();
      for (const [i, strokes] of card(side.gross - PAR).entries()) {
        await page.getByLabel(`${side.name}, hole ${i + 1}, par ${MEDAL_PARS[i]}`).fill(String(strokes));
      }
      const cardEl = page.locator(".card", { hasText: side.name }).filter({ has: page.getByRole("button", { name: /Save card/ }) }).first();
      await cardEl.getByRole("button", { name: /Save card/ }).click();
      await expect(cardEl.getByText(`${side.gross} gross · ${side.net} net · 18 holes`)).toBeVisible({ timeout: 20_000 });
    }
  });

  await test.step("the team board, on net", async () => {
    await open(page, "/leaderboard", page.locator("main").getByText(/Texas Scramble · 2 sides · lowest net wins/));
    const board = await page.locator("main").innerText();
    expect(board).toMatch(/Texas Scramble · 2 sides · lowest net wins/);
    // A row: side, its players, plays off, holes, gross, net.
    const order = [...SIDES].sort((a, b) => a.net - b.net);
    const at = order.map((s) =>
      board.search(new RegExp(`${s.name}\\s*\\n[^\\n]*\\s+${s.playsOff}\\s+18\\s+${s.gross}\\s+${s.net}\\b`)),
    );
    expect(at, `a side is missing or carries the wrong figures:\n${board}`).not.toContain(-1);
    expect([...at].sort((a, b) => a - b), "the board is not in net order").toEqual(at);
  });

  await test.step("the link the club sends its members says the same", async () => {
    const pub = await readPublicBoard(page, baseURL!);
    expect(pub).toMatch(/Texas Scramble · 2 sides · lowest net wins/);
    // A row: the side, its players, plays off, holes, gross, net, net to par.
    const order = [...SIDES].sort((a, b) => a.net - b.net);
    const at = order.map((s) =>
      pub.search(new RegExp(`${s.name}\\s*\\n[^\\n]*\\s+${s.playsOff}\\s+18\\s+${s.gross}\\s+${s.net}\\s+[-−]${PAR - s.net}\\b`)),
    );
    expect(at, `a side is missing or carries the wrong figures on the public board:\n${pub}`).not.toContain(-1);
    expect([...at].sort((a, b) => a - b), "the public board is not in net order").toEqual(at);
  });

  /**
   * P42: A SCRAMBLE STILL HAS A CLOSEST TO THE PIN. Every player hits their own
   * tee shot on the par 3, and the committee names the PLAYER who finished
   * nearest — never the side. Free: the app keeps no per-player money on a
   * shared-ball round, so a stake typed anyway is refused beside the press
   * (`contestStakeRefusal`), and the board names the winner by name.
   */
  await test.step("a free closest to the pin, won by a player and named on the board; a paid one refused beside the press", async () => {
    const KP = "Nearest the flag";
    const WINNER = SIDES[0].members[1].name;
    const contests = () => page.locator("section.card", { has: page.locator(".card-kicker", { hasText: "You name the winner" }) }).first();
    await open(page, "/prizes", contests());
    let card = contests();
    await expect(card, "the scramble round offers the pots the scores settle").not.toContainText("Settled by the scores");

    // ── paid: refused beside the press, nothing started ─────────────────────
    await card.getByRole("button", { name: "Add a game" }).click();
    await card.getByLabel("Game", { exact: true }).selectOption({ label: "Closest to the pin" });
    await card.getByLabel("Hole (optional)").fill("3");
    await card.getByLabel("Name", { exact: true }).fill(KP);
    await expect(card.getByLabel("Stake per player"), "the stake does not open at 0 on a scramble").toHaveValue("0");
    await expect(card, "the card does not say before the press why no stake is taken").toContainText("played for the honour here");
    await card.getByLabel("Stake per player").fill("5");
    const start = card.getByRole("button", { name: "Start this game" });
    await start.click();
    const refused = card.locator('p[role="alert"]').filter({ hasText: "can only be free" });
    await expect(refused, "a paid closest to the pin on a scramble is not refused in words").toBeVisible({ timeout: 20_000 });
    const pressAt = await start.boundingBox();
    const saidAt = await refused.boundingBox();
    expect(saidAt!.y - (pressAt!.y + pressAt!.height), "the refusal is not beside the press").toBeLessThan(120);
    await expect(card.getByText("Saved", { exact: true }), "a refused start says Saved (B137)").toHaveCount(0);
    await expect(card.getByRole("button", { name: "Remove this game" }), "CONTROL: a refused paid contest was started").toHaveCount(0);

    // ── free: started ───────────────────────────────────────────────────────
    await card.getByLabel("Stake per player").fill("0");
    await start.click();
    await expect(card.getByRole("button", { name: "Start this game" }), "the free contest was not started").toHaveCount(0, { timeout: 20_000 });
    await open(page, "/prizes", contests());
    card = contests();
    const kp = card.locator("div", { hasText: KP }).filter({ has: page.getByRole("button", { name: /^Remove (this game|the game)$/ }) }).last();
    await expect(kp, "the free contest is not on the organizer's screen").toBeVisible();
    await expect(kp).toContainText("Free · for the honour");
    await expect(kp, "a free contest shows a pot").not.toContainText(" pot");

    // ── won by a PLAYER, from the whole field: nobody had to be put in a pot first ──
    const winners = kp.locator("div", { has: page.locator(":scope > .card-kicker", { hasText: /^Winner/ }) }).last();
    await expect(winners.getByRole("button", { name: SIDES[0].name, exact: true }), "a side is offered as the winner").toHaveCount(0);
    await winners.getByRole("button", { name: WINNER, exact: true }).click();
    await expect(winners.getByRole("button", { name: WINNER, exact: true }), "the winner was not recorded").toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
    await open(page, "/prizes", contests());
    await expect(contests().locator("div", { hasText: KP }).filter({ has: page.getByRole("button", { name: /^Remove (this game|the game)$/ }) }).last()).toContainText("For the honour — nobody pays or is paid.");

    // ── the board the club sends its members names the player ───────────────
    await open(page, "/event");
    const link = (await page.locator("code", { hasText: "/live/" }).first().innerText()).trim();
    const outsider = await page.context().browser()!.newContext({ baseURL });
    try {
      const pub = await outsider.newPage();
      watchPageErrors(pub, errors);
      await pub.goto(`${new URL(link, "http://x").pathname}?bust=${Date.now()}`);
      const line = pub.getByRole("region", { name: "Contests" }).getByRole("listitem").filter({ hasText: `${KP} · 3rd` });
      await expect(line, "the public board does not show the scramble's closest to the pin").toBeVisible({ timeout: 20_000 });
      await expect(line, "the public board does not name the player who won it").toContainText(WINNER);
      await expect(line, "the public board names a side as the winner").not.toContainText(SIDES[0].name);
    } finally {
      await outsider.close();
    }
  });

  expect(errors, "a screen threw").toEqual([]);
});
