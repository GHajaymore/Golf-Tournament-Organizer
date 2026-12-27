import { test, expect, type Page, type Browser, type TestInfo } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { playScratch } from "./round-basis";
import { seedOrganizer, teardownOrganizer, medalEmail, memberSession } from "./organizer-fixture.mjs";
import { pressRadio } from "./press-radio";
import { expectLaunched } from "./end-early";
import { live } from "./live";
import { statusFixture, prisma } from "./status-fixture";
import { memberSession as playerSession, signInWith } from "./rounds-fixture";
import { expectButtonInsideTheEdge, LONG_NAMES, pageSidewaysPx } from "./overflow";

/**
 * A PLAYER REPORTS THEIR OWN KNOCKOUT TIE, AND THE COMMITTEE APPROVES IT.
 *
 * Ajay's rule of 2026-09-28: "player may enter it but organizer/club needs to
 * approve it". So a report is a REQUEST — it moves nothing on the draw until
 * the organizer says so — and both players can see it is waiting.
 *
 *   draw        seeded on handicap: Alder (1) v Dune (4), Briar (2) v Cedar (3)
 *   Dune        reports from his phone: "I won", 2&1
 *   Alder       sees the report waiting on his own phone
 *   organizer   sees "A result to approve", the draw not yet moved, approves
 *   draw        the semi holds 2&1 and Dune's next tie is the final
 */

type Entrant = { name: string; index: string };
// Entry order, not seed order; Dune is entered first so his address is medalEmail(0).
const FIELD: Entrant[] = [
  { name: "Dune Quayle", index: "20" },
  { name: "Briar Quayle", index: "8" },
  { name: "Cedar Quayle", index: "14" },
  { name: "Alder Quayle", index: "0" },
];
const TOURNAMENT = "Club Knockout — Players Report";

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

/** A player's own phone, signed in as them. */
async function phoneOf(browser: Browser, testInfo: TestInfo, baseURL: string, name: string) {
  const i = FIELD.findIndex((p) => p.name === name);
  const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined });
  await ctx.addCookies([{ name: "ng_session", value: await memberSession(medalEmail(i), name), url: baseURL }]);
  return ctx;
}

test("a player reports their knockout tie; the organizer approves it and the draw moves", async ({ page, browser, baseURL }, testInfo) => {
  test.setTimeout(360_000);
  await page.context().addCookies([{ name: "ng_session", value: process.env.ORGANIZER_SESSION!, url: baseURL! }]);
  const errors: string[] = [];
  watchPageErrors(page, errors);

  await test.step("a four-player knockout, launched", async () => {
    await open(page, "/choose", page.getByLabel("Tournament name"));
    await page.getByLabel("Tournament name").fill(TOURNAMENT);
    await page.getByRole("button", { name: /^A knockout/ }).click();
    await page.getByRole("button", { name: "Create tournament" }).click();
    await page.waitForURL(/\/registration/, { timeout: 60_000 }); // a new tournament opens on Entries

    await open(page, "/event", page.getByLabel("Tournament dates, first day"));
    const today = new Date().toISOString().slice(0, 10);
    await page.getByLabel("Tournament dates, first day").fill(today);
    await page.getByLabel("Tournament dates, last day").fill(today);
    await page.getByRole("button", { name: "Save event" }).click();
    await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeVisible({ timeout: 20_000 });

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

    await open(page, "/stages", page.getByRole("button", { name: /^Bracket/ }));
    await page.getByRole("button", { name: /^Bracket/ }).click();
    await page.getByLabel("Format for every round added").selectOption("Match Play");
    await page.getByRole("button", { name: /^Add bracket/ }).click();
    await expect(page.getByRole("button", { name: /^Round 1 · Bracket Stage/ })).toBeVisible({ timeout: 20_000 });
    // A scratch knockout: Gross, which a new round is not unless the organizer
    // chooses it (the club default since 2026-10-16). A net one needs a course
    // card before launch, and this walk's course has none.
    await playScratch(page, "Round 1 · Bracket Stage");

    await open(page, "/dashboard", page.getByRole("button", { name: "Publish to players" }));
    await live(page.getByRole("button", { name: "Publish to players" }), "Publish to players");
    await page.getByRole("button", { name: "Publish to players" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Publish to players" }).click();
    await expectLaunched(page);
  });

  const duneCtx = await phoneOf(browser, testInfo, baseURL!, "Dune Quayle");
  const alderCtx = await phoneOf(browser, testInfo, baseURL!, "Alder Quayle");
  const dune = await duneCtx.newPage();
  const alder = await alderCtx.newPage();
  watchPageErrors(dune, errors, "dune");
  watchPageErrors(alder, errors, "alder");

  try {
    await test.step("Dune reports beating the top seed, 2&1", async () => {
      await open(dune, "/me");
      await expect(dune.getByText("Semi-final v Alder Quayle")).toBeVisible({ timeout: 20_000 });
      await dune.getByRole("button", { name: "Report the result" }).click();
      await pressRadio(dune.getByRole("radio", { name: "I won" }));
      await dune.getByLabel("By how much (optional)").fill("2&1");
      await dune.getByRole("button", { name: /^Send to the organi[sz]er/ }).click();
      await expect(dune.getByText(/You won 2&1 — you reported it\. Waiting for the organi[sz]er to approve it\./)).toBeVisible({ timeout: 20_000 });
    });

    await test.step("Alder sees the report waiting, on his own phone", async () => {
      await open(alder, "/me");
      await expect(alder.getByText(/Dune Quayle won 2&1 — Dune Quayle reported it\. Waiting for the organi[sz]er/)).toBeVisible({ timeout: 20_000 });
    });

    await test.step("the organizer sees it, the draw not yet moved, and approves", async () => {
      await open(page, "/bracket?view=draw");
      await expect(page.getByText("A result to approve")).toBeVisible();
      await expect(page.getByText(/Alder Quayle v Dune Quayle: Dune Quayle won 2&1/)).toBeVisible();
      await expect(page.getByText("Reported by Dune Quayle")).toBeVisible();
      // A report is a request: no result is on the draw yet.
      await expect(page.getByRole("textbox", { name: /^Result of Alder Quayle v Dune Quayle/ })).toHaveCount(0);

      await page.getByRole("button", { name: /^Approve: Dune Quayle won Alder Quayle v Dune Quayle/ }).click();
      await expect(page.getByText("A result to approve")).toHaveCount(0, { timeout: 20_000 });
      await expect(async () => {
        await open(page, "/bracket?view=draw");
        await expect(page.getByRole("textbox", { name: /^Result of Alder Quayle v Dune Quayle, Semi-finals$/ })).toHaveValue("2&1");
      }).toPass({ timeout: 20_000 });
    });

    await test.step("Dune's next tie is the final", async () => {
      await open(dune, "/me");
      await expect(dune.getByText(/Final v the winner of Briar Quayle v Cedar Quayle/)).toBeVisible({ timeout: 20_000 });
    });
  } finally {
    await duneCtx.close();
    await alderCtx.close();
  }
  expect(errors, "a screen threw").toEqual([]);
});

/**
 * A KNOCKOUT RESULT, RECORDED ON SCORE ENTRY BY THE SECRETARY ON A PHONE
 * (simplicity review, cut 3, 2026-11-14).
 *
 * The bracket recorded a winner on one tap of a 13.5 px seat, with no confirm
 * and no undo. On Score entry a knockout round is now its ties as a list: two
 * name buttons per tie, the card saying who goes through with Undo on it, Change
 * result on a decided tie, and Approve on a tie a player reported. Walked here as the
 * secretary would, on the phone projects (393 and 320 wide):
 *
 *   semi-final 1   margin typed, the higher seed pressed, "goes through", Undo,
 *                  then the other player pressed (the result that stands)
 *   semi-final 2   reported by a player (written as their phone's report writes
 *                  it, `BracketReport`), "Needs approval (1)", approved on the tie
 *   the Final      recorded by one press
 *   Change result  on semi-final 1 is REFUSED where the press was, naming the
 *                  Final; the way out (take the Final back first) works
 *   the record     every taking-back is an audit line naming the secretary
 *
 * Nothing is removed: "See the whole draw" still opens the bracket.
 *
 * The draw is read off the fixture (`seed` 1–4: 1 v 4 and 2 v 3), never assumed
 * from the names. Its own throwaway club (`zz-status-ko-ties-*`, not the organizer fixture above), deleted in
 * `finally`. Saves through the app, so the service worker is blocked (WebKit's
 * save rule). Light: four players, one round.
 */

test("the secretary records, undoes, approves and changes knockout results on Score entry, on a phone", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "desktop", "the walk is the secretary's phone; the desktop draws the same list");
  test.setTimeout(240_000);
  const errors: string[] = [];
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "ko-ties",
    players: 4,
    saves: true,
    event: { shape: "knockout", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single", status: "live" },
    rounds: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
  });
  try {
    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);
    // The fixture's own seeds decide the draw: 1 v 4 and 2 v 3.
    const players = await prisma.player.findMany({ where: { eventId: f.eventId }, select: { id: true, name: true, seed: true }, orderBy: { seed: "asc" } });
    const [s1, s2, s3, s4] = players;
    const stageId = f.stageIds[0];
    const row = (key: string) => page.locator(`[data-tie="${key}"]`);
    // Each card says what its last press did, on the card: the way back is where the thumb is.
    const saidOn = (key: string) => row(key).getByRole("status");
    const order = () => page.locator("[data-tie]").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.tie));
    const stored = () => prisma.bracketWinner.findMany({ where: { eventId: f.eventId }, select: { key: true, winnerId: true, result: true }, orderBy: { key: "asc" } });

    await test.step("Score entry opens the knockout as its ties, with the draw one press away", async () => {
      await open(page, `/entry?round=${stageId}`);
      await expect(page.getByRole("heading", { name: "Ties" })).toBeVisible({ timeout: 30_000 });
      await expect(row("winners-0-0")).toContainText(`${s1.name} v ${s4.name}`);
      await expect(row("winners-0-1")).toContainText(`${s2.name} v ${s3.name}`);
      // No halves in a knockout (Rule 3.2a(4)): two names and nothing else to press.
      await expect(page.getByRole("button", { name: /halve/i })).toHaveCount(0);
      // How it ended and the margin are folded away: the usual result is the name alone.
      await expect(row("winners-0-0").getByLabel(`Margin, ${s1.name} v ${s4.name} (optional)`)).toBeHidden();
      await expect(page.getByRole("link", { name: "See the whole draw" })).toHaveAttribute("href", "/bracket");
    });

    await test.step("a result recorded with one press says on its card who goes through, and Undo there takes it back", async () => {
      const opened = await order();
      await row("winners-0-0").getByText("How it ended, or the margin").click();
      await row("winners-0-0").getByLabel(`Margin, ${s1.name} v ${s4.name} (optional)`).fill("3&2");
      await row("winners-0-0").getByRole("button", { name: `${s1.name} won` }).click();
      await expect(saidOn("winners-0-0")).toHaveText(`Semi-finals: ${s1.name} goes through.`, { timeout: 20_000 });
      await expect.poll(stored, { timeout: 20_000 }).toEqual([{ key: "winners-0-0", winnerId: s1.id, result: "3&2" }]);
      // The list does not move under the thumb.
      expect(await order(), "the list reordered after a press").toEqual(opened);

      await row("winners-0-0").getByRole("button", { name: `Undo, ${s1.name} v ${s4.name}` }).click();
      await expect(saidOn("winners-0-0")).toContainText("Taken back:", { timeout: 20_000 });
      await expect.poll(stored, { timeout: 20_000 }).toEqual([]);
      // The tie is back to its two names.
      await row("winners-0-0").getByRole("button", { name: `${s4.name} won` }).click();
      await expect(saidOn("winners-0-0")).toHaveText(`Semi-finals: ${s4.name} goes through.`, { timeout: 20_000 });
    });

    await test.step("a tie a player reported is approved on the tie itself", async () => {
      // As the player's phone files it (`reportBracketResult`); the report's own walk is the test above.
      await prisma.bracketReport.create({ data: { eventId: f.eventId, key: "winners-0-1", winnerId: s3.id, result: "2&1", reportedById: s3.id, reportedBy: s3.name } });
      await open(page, `/entry?round=${stageId}`);
      await expect(page.getByRole("link", { name: "Needs approval (1)" })).toHaveAttribute("href", "#tie-winners-0-1");
      await expect(row("winners-0-1")).toContainText(`Reported by ${s3.name}: ${s3.name} won 2&1`);
      await row("winners-0-1").getByRole("button", { name: `Approve: ${s3.name} won ${s2.name} v ${s3.name}` }).click();
      await expect(saidOn("winners-0-1")).toHaveText(`Semi-finals: ${s3.name} goes through.`, { timeout: 20_000 });
      await expect(page.getByRole("link", { name: /^Needs approval/ })).toHaveCount(0);
    });

    await test.step("the Final is recorded by one press", async () => {
      await expect(row("winners-1-0")).toContainText(`${s4.name} v ${s3.name}`, { timeout: 20_000 });
      await row("winners-1-0").getByRole("button", { name: `${s3.name} won` }).click();
      // The Final's OWN card, and the row read back: the approval above already said "goes through".
      await expect(saidOn("winners-1-0")).toHaveText(`Final: ${s3.name} goes through.`, { timeout: 20_000 });
      await expect.poll(async () => (await stored()).find((r) => r.key === "winners-1-0")?.winnerId, { timeout: 20_000 }).toBe(s3.id);
    });

    await test.step("Change result on a semi-final is refused where the press was, naming the Final and linking it, and the way out works", async () => {
      const before = await stored();
      // The Final's press is answered on its card BEFORE the screen is redrawn; the redraw then turns "1 more tie
      // waits" into "Every tie has a result.", one line shorter on a 320 px phone, and moves every card up. A press
      // made in between lands where the button was and does nothing (nightly 44124418761, Firefox only).
      await expect(page.getByText("Every tie has a result."), "the list is not redrawn after the Final").toBeVisible({ timeout: 20_000 });
      await row("winners-0-0").getByRole("button", { name: `Change result, ${s1.name} v ${s4.name}` }).click();
      const refused = row("winners-0-0").getByRole("alert");
      await expect(refused).toContainText(
        `Final: ${s4.name} v ${s3.name} already has a result, and this tie's winner played in it. Take that result back first with Change result on its card (on the Bracket, tap its winner again), then change this one.`,
        { timeout: 20_000 },
      );
      await expect(refused.getByRole("link", { name: "Go to that tie" })).toHaveAttribute("href", "#tie-winners-1-0");
      expect(await stored(), "a refused change moved the draw").toEqual(before);

      await refused.getByRole("link", { name: "Go to that tie" }).click();
      await row("winners-1-0").getByRole("button", { name: new RegExp(`^(Undo|Change result), ${s4.name} v ${s3.name}$`) }).click();
      await expect(saidOn("winners-1-0")).toContainText("Taken back:", { timeout: 20_000 });
      await row("winners-0-0").getByRole("button", { name: `Change result, ${s1.name} v ${s4.name}` }).click();
      await expect(row("winners-0-0").getByRole("button", { name: `${s1.name} won` })).toBeVisible({ timeout: 20_000 });
      await row("winners-0-0").getByRole("button", { name: `${s1.name} won` }).click();
      await expect(saidOn("winners-0-0")).toHaveText(`Semi-finals: ${s1.name} goes through.`, { timeout: 20_000 });
    });

    await test.step("every result taken back is on the record, with who took it back", async () => {
      const lines = await prisma.auditLog.findMany({ where: { eventId: f.eventId, action: "knockout.undo" }, select: { actor: true, detail: true }, orderBy: { createdAt: "asc" } });
      expect(lines.map((l) => l.detail)).toEqual([
        `Semi-finals: ${s1.name} beat ${s4.name} 3&2: taken back on Score entry`,
        `Final: ${s3.name} beat ${s4.name}: taken back on Score entry`,
        `Semi-finals: ${s4.name} beat ${s1.name}: taken back on Score entry`,
      ]);
      expect(new Set(lines.map((l) => l.actor))).toEqual(new Set(["Zz Status Organizer"]));
    });

    await test.step("the phone never scrolls sideways", async () => {
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(over).toBeLessThanOrEqual(0);
    });
    expect(errors).toEqual([]);
  } finally {
    await f.done();
  }
});

/**
 * THE TWO PLAYERS REPORT DIFFERENT WINNERS, each on their own phone (Golf Product Lead, 24 Dec 2026, fourteenth sheet, section 1,
 * "Follows"). A tie holds one report, the last. A desk that opens the page afterwards is told that the other player reported the other
 * result, and when, on Score entry's card and on the Bracket's list, before it approves; and Recent changes keeps both reports.
 */
test("two players report different winners: the desk is told before it approves, on Score entry and on the Bracket", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "ko-two-reports",
    players: 4,
    saves: true,
    event: { shape: "knockout", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single", status: "live" },
    rounds: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
  });
  const phones: Awaited<ReturnType<Browser["newContext"]>>[] = [];
  const addresses: string[] = [];
  try {
    const [s1, , , s4] = await prisma.player.findMany({ where: { eventId: f.eventId }, select: { id: true, name: true, email: true }, orderBy: { seed: "asc" } });
    /** One player reports winning, by this much, on their own phone. */
    const reportsWinning = async (who: typeof s1, margin: string, press: "Report the result" | "Change the report") => {
      addresses.push(who.email);
      await prisma.user.deleteMany({ where: { email: who.email } });
      const phone = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });
      phones.push(phone);
      await signInWith(phone, baseURL!, (await playerSession(f.eventId, who.email, who.name)).session, f.eventId);
      const page = await phone.newPage();
      watchPageErrors(page, errors, who.name);
      const begin = page.getByRole("button", { name: press, exact: true });
      await open(page, "/me", begin);
      await live(begin);
      await begin.click();
      await pressRadio(page.getByRole("radio", { name: "I won" }));
      await page.getByLabel("By how much (optional)").fill(margin);
      await page.getByRole("button", { name: /^Send to the organi[sz]er/ }).click();
      await expect(page.getByText(new RegExp(`^You won ${margin} — you reported it\\.`))).toBeVisible({ timeout: 20_000 });
    };
    const waiting = () => prisma.bracketReport.findMany({ where: { eventId: f.eventId }, select: { winnerId: true, result: true, createdAt: true } });

    await reportsWinning(s1, "3&2", "Report the result");
    const [first] = await waiting();
    // The club is in New York (`statusFixture`): the hour and minute its clock showed, two figures each.
    const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(first.createdAt);
    await reportsWinning(s4, "1 up", "Change the report");
    expect((await waiting()).map(({ winnerId, result }) => ({ winnerId, result })), "CONTROL: one report a tie, the last").toEqual([{ winnerId: s4.id, result: "1 up" }]);

    const told = `${s1.name} reported the other result at ${clock}. Ask both players before you approve.`;
    const desk = await f.ctx.newPage();
    watchPageErrors(desk, errors, "the desk");
    const approve = desk.getByRole("main").getByRole("button", { name: `Approve: ${s4.name} won ${s1.name} v ${s4.name}`, exact: true });
    for (const [name, path, card] of [
      ["Score entry", `/entry?round=${f.stageIds[0]}`, desk.locator('[data-tie="winners-0-0"]')],
      ["the Bracket's list", "/bracket?view=draw", desk.getByRole("region", { name: "A result to approve", exact: true })],
    ] as const) {
      await test.step(`${name} says so, under the report that waits`, async () => {
        await open(desk, path, approve);
        await expect(card, "the desk sees one report and no sign that the players disagree").toContainText(told);
      });
    }
    const lines = await prisma.auditLog.findMany({ where: { eventId: f.eventId, detail: { startsWith: "Report replaced:" } }, select: { detail: true } });
    expect(lines.map((l) => l.detail)).toEqual([`Report replaced: ${s1.name} reported beating ${s4.name} 3&2 at ${clock}; ${s4.name} then reported beating ${s1.name} 1 up.`]);
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    for (const phone of phones) await phone.close().catch(() => {});
    await f.done();
    await prisma.user.deleteMany({ where: { email: { in: addresses } } });
  }
});

/**
 * "<NAME> WON" ON SCORE ENTRY'S LIST OF TIES, ON A SCREEN 320 WIDE (QA, 23 Dec 2026): each of the two buttons carries a player's
 * whole name at 15px on a plain `.btn`. Its style asks for `overflow-wrap: anywhere`, which does nothing under the class's
 * `white-space: nowrap`. The first tie is 1 v 4 off the seeds, both with long names. Measured, not pressed: no result is recorded.
 * Its own club (`zz-status-ko-names-*`), deleted in the `finally`.
 */
test("the two buttons that record who won a tie stay on a screen 320 wide when the names are long", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "small-phone", "one width is the question: 320");
  test.setTimeout(120_000);
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "ko-names",
    players: 4,
    event: { shape: "knockout", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single", status: "live" },
    rounds: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
  });
  try {
    for (const [i, seed] of [1, 4].entries()) await prisma.player.updateMany({ where: { eventId: f.eventId, seed }, data: { name: LONG_NAMES[i] } });
    const page = await f.ctx.newPage();
    await page.setViewportSize({ width: 320, height: 568 });
    const tie = page.locator('[data-tie="winners-0-0"]');
    await open(page, `/entry?round=${f.stageIds[0]}`, tie);
    for (const name of LONG_NAMES) await expect(tie.locator("button.btn", { hasText: `${name} won` }), `${name} is not in the first tie`).toBeVisible();
    await expectButtonInsideTheEdge(page, " won", "Score entry, a knockout's ties");
  } finally {
    await f.done();
  }
});

/**
 * TWO PAGES OPEN ON ONE TIE (golf, 24 Dec 2026, part 4): a press says which winner its page showed, and is taken only while that is still
 * so. The secretary and an assistant each have Score entry open before anything is recorded. The first records the top seed. The second,
 * whose page still shows the tie open, presses the other player: refused in words on that tie, the result stands and the record holds one
 * line. Reloaded, the second page shows the result that is in. Score entry does not redraw itself, so the older page stays old. Its own
 * club (`zz-status-ko-two-desks-*`), deleted in the `finally`. Light: four players, one round.
 */
test("two pages open on one tie: the older one's press is refused in words, and the result that is in stands", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "ko-two-desks",
    players: 4,
    saves: true,
    event: { shape: "knockout", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single", status: "live" },
    rounds: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
  });
  try {
    const [s1, , , s4] = await prisma.player.findMany({ where: { eventId: f.eventId }, select: { id: true, name: true }, orderBy: { seed: "asc" } });
    const theTie = (page: Page) => page.locator('[data-tie="winners-0-0"]');
    const press = (page: Page, name: string) => theTie(page).getByRole("button", { name: `${name} won`, exact: true });
    const stored = () => prisma.bracketWinner.findMany({ where: { eventId: f.eventId }, select: { key: true, winnerId: true } });
    const lines = async () => (await prisma.auditLog.findMany({ where: { eventId: f.eventId, action: { startsWith: "knockout." } }, select: { action: true } })).map((l) => l.action);
    const theTopSeed = [{ key: "winners-0-0", winnerId: s1.id }];
    const first = await f.ctx.newPage();
    const older = await f.ctx.newPage();
    watchPageErrors(first, errors, "the first desk");
    watchPageErrors(older, errors, "the older page");

    await test.step("both pages show the tie open", async () => {
      for (const page of [first, older]) {
        await open(page, `/entry?round=${f.stageIds[0]}`, press(page, s4.name));
        await live(press(page, s4.name));
      }
    });

    await test.step("the first records the top seed", async () => {
      await press(first, s1.name).click();
      await expect(theTie(first).getByRole("status")).toHaveText(`Semi-finals: ${s1.name} goes through.`, { timeout: 20_000 });
      expect(await stored()).toEqual(theTopSeed);
      expect(await lines()).toEqual(["knockout.result"]);
    });

    await test.step("the older page presses the other player: refused on that tie, and nothing is written", async () => {
      await expect(press(older, s4.name), "CONTROL: the older page has drawn the result by itself").toBeVisible();
      await press(older, s4.name).click();
      await expect(theTie(older).getByRole("alert"), "the older press was not refused in the ruling's words").toHaveText(
        `That tie already has a result: ${s1.name} beat ${s4.name}, so nothing was recorded. Reload to see the draw as it is.`,
        { timeout: 20_000 },
      );
      await expect(theTie(older).getByRole("status"), "a refused press also says who goes through").toHaveCount(0);
      expect(await stored(), "the older press replaced the result").toEqual(theTopSeed);
      expect(await lines(), "a refused press left a line on the record").toEqual(["knockout.result"]);
    });

    await test.step("reloaded, the older page shows the result that is in", async () => {
      await open(older, `/entry?round=${f.stageIds[0]}`, theTie(older).getByRole("button", { name: /^Change result, / }));
      await expect(theTie(older)).toContainText(`${s1.name} won`);
    });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await f.done();
  }
});

/**
 * THE REPORT IS REPLACED WHILE THE DESK HAS THE PAGE OPEN (Golf Product Lead, 24 Dec 2026, fourteenth sheet, section 1, R2 and R11).
 * The top seed reports 3&2 and both of the desk's screens show it; the fourth seed then reports the other result, 1 up. Approve is
 * pressed on each screen as it was drawn: each is refused in words that name the report that waits, and nothing is recorded.
 * The reports are written as the players' phones file them; the filing's own walk is the first test of this file.
 */
test("a report replaced after the page was loaded: Approve on Score entry and on the Bracket is refused in words, and once reloaded it is taken", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "ko-report-replaced",
    players: 4,
    saves: true,
    event: { shape: "knockout", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single", status: "live" },
    rounds: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
  });
  try {
    const [s1, , , s4] = await prisma.player.findMany({ where: { eventId: f.eventId }, select: { id: true, name: true }, orderBy: { seed: "asc" } });
    const pair = `${s1.name} v ${s4.name}`;
    const tie = { eventId: f.eventId, key: "winners-0-0" };
    const reports = (by: typeof s1, result: string) => ({ winnerId: by.id, result, reportedById: by.id, reportedBy: by.name, players: `${s1.id}|${s4.id}` });
    const stored = async () => ({
      results: await prisma.bracketWinner.findMany({ where: { eventId: f.eventId }, select: { winnerId: true, result: true } }),
      waiting: await prisma.bracketReport.findMany({ where: { eventId: f.eventId }, select: { winnerId: true, result: true, reportedById: true } }),
      lines: await prisma.auditLog.count({ where: { eventId: f.eventId, action: { startsWith: "knockout." } } }),
    });
    const approve = (page: Page, winner: string) => page.getByRole("main").getByRole("button", { name: `Approve: ${winner} won ${pair}`, exact: true });
    const onScoreEntry = (page: Page) => page.locator('[data-tie="winners-0-0"]');
    const toApprove = (page: Page) => page.getByRole("region", { name: "A result to approve", exact: true });
    const SCREENS = { entry: `/entry?round=${f.stageIds[0]}`, bracket: "/bracket?view=draw" };

    await prisma.bracketReport.create({ data: { ...tie, ...reports(s1, "3&2") } });
    const entry = await f.ctx.newPage();
    const bracket = await f.ctx.newPage();
    watchPageErrors(entry, errors, "Score entry");
    watchPageErrors(bracket, errors, "the Bracket");

    await test.step("both screens show the top seed's report", async () => {
      for (const [page, path] of [[entry, SCREENS.entry], [bracket, SCREENS.bracket]] as const) {
        await open(page, path, approve(page, s1.name));
        await live(approve(page, s1.name));
      }
    });

    await prisma.bracketReport.update({ where: { eventId_key: tie }, data: reports(s4, "1 up") });
    const waits = { results: [], waiting: [{ winnerId: s4.id, result: "1 up", reportedById: s4.id }], lines: 0 };
    const refused = `That report has changed since this page was loaded: ${s4.name} reported beating ${s1.name} 1 up, so nothing was recorded. Reload to see the report as it is.`;

    for (const [name, page, card] of [["Score entry", entry, onScoreEntry(entry)], ["the Bracket's list", bracket, toApprove(bracket)]] as const) {
      await test.step(`${name}: Approve on the report as it was drawn is refused, and the report that waits still waits`, async () => {
        await expect(approve(page, s1.name), "CONTROL: the page has drawn the newer report by itself").toBeVisible();
        await approve(page, s1.name).click();
        await expect(card.getByRole("alert"), "the press was not refused in the ruling's words").toHaveText(refused, { timeout: 20_000 });
        await expect(card.getByText(/goes through/), "a refused press also says who goes through").toHaveCount(0);
        expect(await stored(), "a report nobody at this desk had read was recorded or set aside").toEqual(waits);
      });
    }

    await test.step("loaded again, Score entry shows the fourth seed's report, and Approve records it and says so", async () => {
      await open(entry, SCREENS.entry, approve(entry, s4.name));
      await expect(onScoreEntry(entry)).toContainText(`Reported by ${s4.name}: ${s4.name} won 1 up`);
      await live(approve(entry, s4.name));
      await approve(entry, s4.name).click();
      await expect(onScoreEntry(entry).getByRole("status")).toHaveText(`Semi-finals: ${s4.name} goes through.`, { timeout: 20_000 });
      expect(await stored()).toEqual({ results: [{ winnerId: s4.id, result: "1 up" }], waiting: [], lines: 1 });
    });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await f.done();
  }
});

/**
 * A RESULT RECORDED WHILE A PLAYER'S REPORT WAITS SAYS WHAT THE REPORT SAID (Golf Product Lead, 24 Dec 2026, sixteenth sheet). The fourth
 * seed reports beating the top seed after the desk's page is up, so nothing on it says so. The desk records the top seed: the result
 * stands, the report is answered, and the page says whose claim was set aside and when it was made. The words outlive the page drawing
 * itself again, and stay on a screen 320 wide with the longest names there are. Each place a first result is recorded, one after the
 * other on one tie; the result is taken out of the fixture between them. Its own club (`zz-status-ko-set-aside-*`), deleted in the
 * `finally`. Light: four players, one round.
 */
test("a result recorded while a report waits says what the report said, on Score entry, To play and the draw, on a screen 320 wide", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "small-phone", "one width is the question: 320");
  test.setTimeout(240_000);
  const errors: string[] = [];
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "ko-set-aside",
    players: 4,
    saves: true,
    event: { shape: "knockout", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single", status: "live" },
    rounds: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
  });
  try {
    for (const [i, seed] of [1, 4].entries()) await prisma.player.updateMany({ where: { eventId: f.eventId, seed }, data: { name: LONG_NAMES[i] } });
    const [s1, , , s4] = await prisma.player.findMany({ where: { eventId: f.eventId }, select: { id: true, name: true }, orderBy: { seed: "asc" } });
    const tie = { eventId: f.eventId, key: "winners-0-0" };
    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);
    await page.setViewportSize({ width: 320, height: 568 });
    const card = page.locator('[data-tie="winners-0-0"]');
    const row = page.locator('[data-tie-row="winners-0-0"]');
    const words = page.locator("[data-report-answered]");
    const lines: string[] = [];

    /** `opens` is on the page while the tie has no result, and `drawn` once the page has drawn the one recorded. */
    const DOORS = [
      {
        where: "Score entry",
        path: `/entry?round=${f.stageIds[0]}`,
        opens: card.getByRole("button", { name: `${s1.name} won`, exact: true }),
        records: () => card.getByRole("button", { name: `${s1.name} won`, exact: true }).click(),
        drawn: () => expect(card.getByRole("button", { name: `Undo, ${s1.name} v ${s4.name}`, exact: true })).toBeVisible({ timeout: 20_000 }),
      },
      {
        where: "To play",
        path: "/bracket",
        opens: row.getByRole("button", { name: "Record result", exact: true }),
        records: async () => {
          await pressRadio(row.getByRole("radio", { name: `${s1.name} won`, exact: true }));
          await row.getByRole("button", { name: "Record result", exact: true }).click();
        },
        // Two ties were ready to play; one is left.
        drawn: () => expect(page.getByText(/^1 tie is ready to play\./)).toBeVisible({ timeout: 20_000 }),
      },
      {
        where: "the draw",
        path: "/bracket?view=draw",
        opens: card.locator("button.bracket-seat", { hasText: s1.name }),
        records: () => card.locator("button.bracket-seat", { hasText: s1.name }).click(),
        drawn: () => expect(page.getByRole("textbox", { name: `Result of ${s1.name} v ${s4.name}, Semi-finals`, exact: true })).toBeVisible({ timeout: 20_000 }),
      },
    ];
    for (const { where, path, opens, records, drawn } of DOORS) {
      await test.step(`${where}: the desk is told of the claim it has set aside`, async () => {
        await open(page, path, opens);
        await live(opens);
        // Filed as the player's phone files it, once the desk's page is up; the filing's own walk is the first test of this file.
        const { createdAt } = await prisma.bracketReport.create({ data: { ...tie, winnerId: s4.id, result: "1 up", reportedById: s4.id, reportedBy: s4.name, players: `${s1.id}|${s4.id}` } });
        // The club is in New York (`statusFixture`): the hour and minute its clock showed, two figures each.
        const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(createdAt);
        const said = `${s4.name} reported beating ${s1.name} 1 up at ${clock}`;
        const told = `${said}. That report was set aside: ${s1.name} is recorded as the winner. Ask both players if you had not seen it.`;
        await records();
        await expect(words, "the desk was not told that a player claimed this tie").toHaveText(told, { timeout: 20_000 });
        await drawn();
        await expect(words, "the words went when the page drew the result").toHaveText(told);
        const box = (await words.boundingBox())!;
        expect(box.x, "the words start left of the screen").toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, "the words run past the right edge").toBeLessThanOrEqual(321);
        expect(await pageSidewaysPx(page), "the page scrolls sideways").toBeLessThanOrEqual(0);
        expect(await prisma.bracketWinner.findMany({ where: { eventId: f.eventId }, select: { key: true, winnerId: true, result: true } })).toEqual([{ key: tie.key, winnerId: s1.id, result: "" }]);
        expect(await prisma.bracketReport.count({ where: { eventId: f.eventId } }), "the report was not answered").toBe(0);
        lines.push(`Report set aside: ${said}; the club recorded ${s1.name} as the winner.`);
        await prisma.bracketWinner.deleteMany({ where: { eventId: f.eventId } });
      });
    }
    const kept = await prisma.auditLog.findMany({ where: { eventId: f.eventId, detail: { startsWith: "Report set aside:" } }, select: { detail: true } });
    expect(kept.map((l) => l.detail).sort(), "a claim set aside is not on Recent changes, or is there twice").toEqual(lines.sort());
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await f.done();
  }
});
