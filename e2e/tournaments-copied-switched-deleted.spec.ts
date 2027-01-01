import { test, expect, type Locator, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn, returnCard, addDays, dayIn, centre, saidBeside, NAMES } from "./rounds-fixture";
import * as events from "./console/events";
import { faceDrawn } from "./console/which";
import { live } from "./live";

/**
 * A SECRETARY'S TOURNAMENTS: last year's copied, the old one opened again, and
 * a practice one deleted — on "Your tournaments", as the secretary does it.
 *
 * `cloneEvent`, `switchEvent` and `deleteEvent` were performed by no browser
 * test (the reach baseline, 2026-10-21):
 *
 *   a copy        "Start from: Spring Medal" copies the SETUP — both rounds with
 *                 their format, holes and basis, the course card — and none of
 *                 the field, the cards or the money; it starts as a draft with
 *                 no dates, and the secretary is taken into it
 *   a knockout    "Start from: Match Play — knockout" makes one net bracket, and the
 *                 secretary lands on its Entries
 *   Manage        opens the other tournament: the console is in it, and its
 *                 field is the one shown
 *   on Par        a club on the free plan runs one tournament at a time, so the
 *                 copy is REFUSED, said beside Create, and nothing is made
 *   delete        asked first ("Keep" deletes nothing); then the tournament and
 *                 every row of it is gone — field, rounds, cards, pot — and the
 *                 club's other tournament is exactly as it was
 *
 * WHAT IT CANNOT SEE: a tournament switched from the clash notice
 * (`TournamentClashNotice`, which goes on to a screen of its own choosing), and
 * what `clone.ts` carries field by field — `clone.test.ts` holds the lists.
 */

const WALKED = ["desktop", "phone"];
const markFor = (what: string, project: string) => `zz-tcs-${what}-${project}`;

test.describe.configure({ timeout: 180_000 });
test.use({ actionTimeout: 15_000 });
test.beforeAll(async () => {
  await dropClub("zz-tcs-").catch(() => {});
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

async function openTournaments(page: Page) {
  await page.goto(`/tournaments?bust=${Date.now()}`);
  expect(new URL(page.url()).pathname, "sent away from Your tournaments — not signed in?").toBe("/tournaments");
}

/** Which create the Events screen draws: the switcher's own form, or the one create with a Copy press on each row. Live before it is touched. */
async function createDrawn(page: Page) {
  const own = page.getByLabel("Create a new tournament", { exact: true });
  const one = events.form(page, "events");
  const face = await faceDrawn(page, "events", "Events' create", { old: own, new: one });
  if (face === "new") await expect(one, "the create never went live").toHaveAttribute("data-create-live", "true", { timeout: 30_000 });
  else await live(own, "Create a new tournament");
  return face;
}

async function playedMedal(club: Awaited<ReturnType<typeof makeClub>>, name: string, status = "completed") {
  const made = await makeEvent(club, name, {
    status,
    stages: [
      { format: "Stroke Play", holes: 18, scoringBasis: "net", playedOn: "2026-04-11" },
      { format: "Stroke Play", holes: 9, scoringBasis: "gross", playedOn: "2026-04-12" },
    ],
    players: 4,
  });
  for (const p of made.players) await returnCard(made.event.id, made.stages[0].id, p.id);
  const pot = await prisma.skinsPot.create({ data: { eventId: made.event.id, stageId: made.stages[0].id, buyInCents: 500, net: true } });
  await prisma.skinsEntry.createMany({ data: made.players.map((p) => ({ potId: pot.id, playerId: p.id })) });
  return made;
}

test("last year's medal is copied without its field, cards or money, and Manage opens the old one again", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("copy", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const spring = await playedMedal(club, "Spring Medal");
    const springName = spring.event.name;
    const copyName = `${mark} Autumn Medal`;
    await signIn(context, baseURL!, club, spring.event.id);

    await openTournaments(page);
    let where: Page | Locator = page;
    let create = page.getByRole("button", { name: "Create tournament" });
    if ((await createDrawn(page)) === "new") {
      // The medal's own row carries the Copy; what comes across and what never does is said in the box it opens.
      where = page.locator(`[data-copy-this="${spring.event.id}"]`);
      await page.getByRole("button", { name: `Copy ${springName}`, exact: true }).click();
      await where.getByLabel("Name of the copy", { exact: true }).fill(copyName);
      await expect(where.locator("[data-copy-takes]")).toHaveText("Copies the settings, rounds, courses and side games. Never the players, scores, money or access codes.");
      create = where.getByRole("button", { name: "Create the copy", exact: true });
    } else {
      await page.getByLabel("Create a new tournament", { exact: true }).fill(copyName);
      await page.getByLabel("Start from", { exact: true }).selectOption({ label: springName });
      await expect(page.getByText(/Copies the settings, rounds, courses and side games from .*Spring Medal — never its players, scores, money or access codes\./)).toBeVisible();
    }
    // Every door to a copy asks the first day (setup audit item 8): the entry window and rounds move with it.
    await where.getByLabel("First day", { exact: true }).fill("2099-06-12");
    await centre(create);
    await create.click();
    await page.waitForURL(/\/dashboard/, { timeout: 30_000 });

    const copy = await prisma.event.findFirst({ where: { organizationId: club.orgId, name: copyName }, include: { stages: { orderBy: { position: "asc" } } } });
    expect(copy, "no tournament was made by the copy").toBeTruthy();
    // The setup: both rounds, as they were.
    expect(
      copy!.stages.map((s) => ({ type: s.type, format: s.format, holes: s.holes, basis: s.scoringBasis })),
      "the copy's rounds are not the medal's rounds",
    ).toEqual(spring.stages.map((s) => ({ type: s.type, format: s.format, holes: s.holes, basis: s.scoringBasis })));
    expect({ pars: copy!.customPars, si: copy!.customStrokeIndex }).toEqual({ pars: spring.event.customPars, si: spring.event.customStrokeIndex });
    // Not the field, the cards or the money — and a new tournament, not last year's running on.
    expect(await prisma.player.count({ where: { eventId: copy!.id } }), "the copy carried the field").toBe(0);
    expect(await prisma.scorecard.count({ where: { eventId: copy!.id } }), "the copy carried cards").toBe(0);
    // The skins GAME comes across (2026-10-24: "keep … side games"); the money in it never does.
    expect(await prisma.skinsPot.count({ where: { eventId: copy!.id } }), "the copy lost the skins game").toBe(1);
    expect(await prisma.skinsEntry.count({ where: { pot: { eventId: copy!.id } } }), "the copy carried the skins money").toBe(0);
    expect({ status: copy!.status, startOn: copy!.startOn, sameLink: copy!.shareToken === spring.event.shareToken }).toEqual({
      status: "draft",
      startOn: "2099-06-12",
      sameLink: false,
    });
    // The medal itself is untouched.
    expect(await prisma.scorecard.count({ where: { eventId: spring.event.id } })).toBe(4);

    // The secretary is IN the copy: its field is empty, its rounds are the medal's.
    await page.goto(`/registration?bust=${Date.now()}`);
    await expect(page.locator("main h1"), "the copy's Entries screen did not open").toBeVisible();
    await expect(page.getByLabel("Player name"), "the copy's Entries screen did not draw its add-a-player form").toBeVisible();
    await expect(page.locator("main").getByText(NAMES[0]), "the copy's entries show last year's field").toHaveCount(0);

    // ── Manage: back into the medal ──
    await openTournaments(page);
    const manage = page.getByRole("button", { name: `Manage ${springName}`, exact: true });
    await centre(manage);
    await manage.click();
    await page.waitForURL(/\/dashboard/, { timeout: 30_000 });
    await openTournaments(page);
    const springRow = page.locator("tbody tr").filter({ hasText: springName });
    await expect(springRow.getByText("Managing", { exact: true }), "Manage did not make the medal the tournament being run").toBeVisible();
    await page.goto(`/registration?bust=${Date.now()}`);
    // The control for the empty field above: the same words find the medal's entry here.
    await expect(page.locator("main").getByText(NAMES[0]).first(), "after Manage, the medal's field is not the one shown").toBeVisible();
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/** The knockout start (14 Dec 2026): picked under "Start from", it makes one bracket and lands on Entries, where its field is made. */
test("a knockout is started from the list, and the secretary lands on its Entries", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("ko", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const { event } = await makeEvent(club, "Spring Medal", { stages: [{}], players: 4 });
    await signIn(context, baseURL!, club, event.id);
    await openTournaments(page);
    const name = `${mark} Singles Knockout`;
    if ((await createDrawn(page)) === "new") {
      const one = events.form(page, "events");
      await events.chooseWhat(one, "A knockout");
      await events.save(one, "what");
      await events.setName(one, name);
      const create = events.createButton(one);
      await centre(create);
      await create.click();
    } else {
      await page.getByLabel("Create a new tournament", { exact: true }).fill(name);
      await page.getByLabel("How is it played?", { exact: true }).selectOption({ label: "A knockout" });
      await page.getByLabel("Start from", { exact: true }).selectOption({ label: "Match Play — knockout" });
      const create = page.getByRole("button", { name: "Create tournament" });
      await centre(create);
      await create.click();
    }
    await page.waitForURL(/\/registration/, { timeout: 60_000 });
    await expect(page.getByLabel("Player name", { exact: true }), "the knockout's Entries did not open").toBeVisible({ timeout: 30_000 });
    const made = await prisma.event.findFirstOrThrow({ where: { organizationId: club.orgId, name }, include: { stages: true } });
    expect({ shape: made.shape, bracketMode: made.bracketMode, rounds: made.stages.map((s) => [s.type, s.format, s.scoringBasis]) }).toEqual({
      shape: "knockout",
      bracketMode: "single",
      rounds: [["Bracket Stage", "Match Play", "net"]],
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("on the free plan a second tournament is refused beside Create, and nothing is made", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("par", testInfo.project.name);
  const club = await makeClub(mark, { plan: "free", planTermsApply: true });
  try {
    const { event } = await makeEvent(club, "Club Championship", { stages: [{}], players: 4 });
    await signIn(context, baseURL!, club, event.id);
    await openTournaments(page);
    // The copy is asked for in the switcher's form, or by the Copy press on the championship's own row.
    const again = `${mark} Championship again`;
    let where: Page | Locator = page;
    let create = page.getByRole("button", { name: "Create tournament" });
    if ((await createDrawn(page)) === "new") {
      where = page.locator(`[data-copy-this="${event.id}"]`);
      await page.getByRole("button", { name: `Copy ${event.name}`, exact: true }).click();
      await where.getByLabel("Name of the copy", { exact: true }).fill(again);
      create = where.getByRole("button", { name: "Create the copy", exact: true });
    } else {
      await page.getByLabel("Create a new tournament", { exact: true }).fill(again);
      await page.getByLabel("Start from", { exact: true }).selectOption({ label: event.name });
    }
    await where.getByLabel("First day", { exact: true }).fill("2099-06-12");
    await centre(create);
    await create.click();
    const refused = where.locator(".form-error").filter({ hasText: /\S/ });
    await expect(refused, "a second tournament on the free plan was not refused in words").toBeVisible({ timeout: 20_000 });
    await saidBeside(refused, create, "a copy past the free plan's one tournament");
    expect(new URL(page.url()).pathname, "a refused copy still moved the secretary on").toBe("/tournaments");
    expect(await prisma.event.count({ where: { organizationId: club.orgId } }), "the refused copy was made anyway").toBe(1);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("a practice tournament is deleted only when asked twice, with every row of it, and nothing of the other", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("del", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const keep = await playedMedal(club, "Club Championship", "live");
    const practice = await playedMedal(club, "Practice Day", "draft");
    await signIn(context, baseURL!, club, keep.event.id);
    const rowsOf = async (eventId: string) => ({
      event: await prisma.event.count({ where: { id: eventId } }),
      players: await prisma.player.count({ where: { eventId } }),
      rounds: await prisma.stage.count({ where: { eventId } }),
      cards: await prisma.scorecard.count({ where: { eventId } }),
      pots: await prisma.skinsPot.count({ where: { eventId } }),
    });
    const whole = { event: 1, players: 4, rounds: 2, cards: 4, pots: 1 };
    expect(await rowsOf(practice.event.id)).toEqual(whole);

    await openTournaments(page);
    const name = practice.event.name;
    const bin = page.getByRole("button", { name: `Delete ${name}`, exact: true });
    await centre(bin);
    await bin.click();
    // Asked first — and keeping it keeps it.
    await expect(page.getByRole("button", { name: `Delete ${name} for good`, exact: true })).toBeVisible();
    await page.getByRole("button", { name: `Keep ${name}`, exact: true }).click();
    await expect(page.getByRole("button", { name: `Delete ${name} for good`, exact: true })).toHaveCount(0);
    expect(await rowsOf(practice.event.id), "Keep deleted something").toEqual(whole);

    await bin.click();
    await page.getByRole("button", { name: `Delete ${name} for good`, exact: true }).click();
    // THE SECRETARY STAYS ON THE LIST (GPL ruling, 11 Dec 2026): one row fewer and a line saying what went, never another event's Home.
    const said = page.locator("[data-deleted-notice]");
    await expect(said, "the delete did not say what went").toHaveText(`\u201C${name}\u201D was deleted, with its 4 players and every score.`, { timeout: 30_000 });
    expect(new URL(page.url()).pathname, "deleting an event moved the secretary off the Events list").toBe("/tournaments");
    expect(new URL(page.url()).search, "the deleted event's name is in the address").toBe("");
    // The notice clears its cookie once it has said the line (after hydration), so wait for that before the next visit.
    await expect.poll(async () => (await context.cookies()).some((c) => c.name === "thq-deleted"), { message: "the line's cookie was never cleared" }).toBe(false);
    // The event they were in is the one they are still in: deleting another row leaves it alone.
    await expect(page.locator("tbody tr").filter({ hasText: keep.event.name }).getByText("Managing", { exact: true })).toBeVisible();
    await expect
      .poll(() => rowsOf(practice.event.id), { message: "the deleted tournament left rows behind" })
      .toEqual({ event: 0, players: 0, rounds: 0, cards: 0, pots: 0 });
    expect(await rowsOf(keep.event.id), "deleting one tournament touched the other").toEqual(whole);
    expect(await prisma.organization.count({ where: { id: club.orgId } }), "deleting a tournament took the club").toBe(1);

    await openTournaments(page);
    await expect(page.locator("tbody tr").filter({ hasText: keep.event.name }), "the other tournament is not listed").toHaveCount(1);
    await expect(page.locator("tbody tr").filter({ hasText: name }), "the deleted tournament is still listed").toHaveCount(0);
    await expect(page.getByText("1 total", { exact: true })).toBeVisible();
    // Said once: a fresh visit has nothing to say.
    await expect(page.locator("[data-deleted-notice]"), "the line was said again on the next visit").toHaveCount(0);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * THE LIST READS TRUE AND LINES UP (Ajay, 2026-10-26, on his own list):
 *
 *   alignment     the bin was drawn only on rows its reader could delete, so
 *                 Manage sat further right on every other row
 *   not deletable a row with no bin said nothing about why; now the bin is
 *                 there and, pressed, says only an organizer may delete it
 *   dates passed  a draft a month after its last day read "Draft"
 *   same name     two tournaments called the same could not be told apart
 *   what goes     the question before deleting says the players and scores go too
 */
test("the list lines up, says why a tournament cannot be deleted, and reads true about dates and names", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("rows", testInfo.project.name);
  const away = `${mark}-away`;
  const club = await makeClub(mark);
  const other = await makeClub(away);
  try {
    // Live is a day of play (N-LIVE): its round is on the club's today.
    const live = await makeEvent(club, "Club Championship", { status: "live", stages: [{ playedOn: await clubsToday(club) }], players: 2 });
    const passed = await makeEvent(club, "Summer Matchplay", {
      stages: [{}],
      players: 3,
      event: { startOn: "2025-07-30", endOn: "2025-09-26", dates: "30 Jul – 26 Sep 2025" },
    });
    // Since 2026-11-01 only one of a name may be in play (`one-name-in-play.spec.ts`), so the
    // older twin is last year's, completed.
    const twinA = await makeEvent(club, "Spring Medal", { status: "completed", stages: [{}] });
    const twinB = await makeEvent(club, "Spring Medal", { stages: [{}] });
    await prisma.event.update({ where: { id: twinA.event.id }, data: { createdAt: new Date("2026-03-02T12:00:00Z") } });
    await prisma.event.update({ where: { id: twinB.event.id }, data: { createdAt: new Date("2026-04-06T12:00:00Z") } });
    // Another club's tournament the secretary helps with, and may not delete.
    const fixture = await makeEvent(other, "Away Fixture", { stages: [{}] });
    await prisma.account.create({
      data: { eventId: fixture.event.id, name: "Rowan Secretary", email: `${mark}-secretary@example.invalid`, role: "assistant" },
    });
    await signIn(context, baseURL!, club, live.event.id);
    await openTournaments(page);
    const row = (name: string) => page.locator("tbody tr").filter({ hasText: name });

    // ── the status says what is true ──
    await expect(row("Summer Matchplay").locator(".tag")).toHaveText("Dates passed, not published");
    await expect(row("Club Championship").locator(".tag").first()).toHaveText("Live");
    // Undated, so nothing has passed: it reads its ordinary status. The fixture stores
    // "draft", the one Setting up step before launch (G1; the only pre-launch word since A045).
    await expect(row("Away Fixture").locator(".tag")).toHaveText("Setting up");

    // ── two of one name are told apart, and a name used once is not dated ──
    const twins = row("Spring Medal");
    await expect(twins).toHaveCount(2);
    // The first cell of EACH twin row (a bare `.first()` took one cell of the first row only).
    const said = await twins.locator("td:first-child").allInnerTexts();
    expect(said.length, "both twins' name cells").toBe(2);
    // Undated twins: told apart by the day each was created (`tellApart`).
    for (const s of said) expect(s, "a twin without the day it was created").toMatch(/\bcreated \S.*2026/);
    expect(new Set(said).size, "two twins read the same").toBe(2);
    await expect(row("Summer Matchplay").locator("td").first()).not.toContainText("created");

    // ── every bin and every Manage stand in one column ──
    const edges = await page.locator("tbody [data-row-actions]").evaluateAll((boxes) =>
      boxes.map((b) => {
        const kids = [...b.children].map((c) => c.getBoundingClientRect());
        return { primary: Math.round(kids[0].right), bin: Math.round(kids[1].left) };
      }),
    );
    expect(edges.length, "rows with actions").toBe(5);
    expect(new Set(edges.map((e) => e.bin)).size, `the bins are not in one column: ${JSON.stringify(edges)}`).toBe(1);
    expect(new Set(edges.map((e) => e.primary)).size, `Manage is not in one column: ${JSON.stringify(edges)}`).toBe(1);

    // ── a tournament the reader may not delete says so, where the bin was pressed ──
    // By the FULL names the fixture gives (each carries its mark): a short name here made the
    // "no bin" check pass by matching nothing at all.
    const away = fixture.event.name;
    await expect(row("Away Fixture").getByRole("button", { name: `Why can't I delete ${away}?`, exact: true }), "the control: the reason button is there").toHaveCount(1);
    await expect(row("Away Fixture").getByRole("button", { name: `Delete ${away}`, exact: true })).toHaveCount(0);
    const why = row("Away Fixture").getByRole("button", { name: `Why can't I delete ${away}?`, exact: true });
    await centre(why);
    await why.click();
    await expect(row("Away Fixture").getByRole("status")).toHaveText("Only an organizer of this tournament can delete it.");
    expect(await prisma.event.count({ where: { id: fixture.event.id } }), "asking why deleted it").toBe(1);

    // ── asking before deleting says what goes with it, and Keep keeps it ──
    const bin = row("Summer Matchplay").getByRole("button", { name: `Delete ${passed.event.name}`, exact: true });
    await centre(bin);
    await bin.click();
    await expect(row("Summer Matchplay")).toContainText("Delete with its 3 players and every score?");
    await page.getByRole("button", { name: `Keep ${passed.event.name}`, exact: true }).click();
    expect(await prisma.event.count({ where: { id: passed.event.id } }), "Keep deleted it").toBe(1);
  } finally {
    await dropClub(away);
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/** The club's own day, read from its row. */
const clubsToday = async (club: { orgId: string }) =>
  dayIn((await prisma.organization.findUniqueOrThrow({ where: { id: club.orgId }, select: { timeZone: true } })).timeZone);

/**
 * DELETING THE EVENT YOU ARE IN STAYS ON THE LIST, AND SAYS WHERE YOU ARE NOW (GPL ruling, 11 Dec 2026): never dropped on another event's
 * Home with its live buttons. And the Events list says what the club's Home says: a launched event whose first day has not come reads
 * Upcoming, never Live. A round played two days ago that nobody closed reads Play over (N-NOTCLOSED).
 */
test("deleting the event you are in stays on the Events list, names the one you are in now, and an event ahead reads Upcoming", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("in", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    // The fixture’s own facts: the older one is the one deleted, the newer one is what the secretary lands in (the most recent survivor).
    const going = await makeEvent(club, "Practice Day", { status: "draft", stages: [{}], players: 1 });
    const ahead = await makeEvent(club, "Autumn Open", { status: "live", stages: [{ playedOn: "2099-06-12" }], players: 2 });
    // Played two days ago by the club's clock, its card in, and nobody closed it: no golf is being played today (N-NOTCLOSED).
    const notClosed = await makeEvent(club, "Winter Greensomes", { status: "live", stages: [{ playedOn: addDays(await clubsToday(club), -2) }], players: 1 });
    await returnCard(notClosed.event.id, notClosed.stages[0].id, notClosed.players[0].id);
    await prisma.event.update({ where: { id: going.event.id }, data: { createdAt: new Date("2026-03-02T12:00:00Z") } });
    await prisma.event.update({ where: { id: ahead.event.id }, data: { createdAt: new Date("2026-04-06T12:00:00Z") } });
    await prisma.event.update({ where: { id: notClosed.event.id }, data: { createdAt: new Date("2026-02-02T12:00:00Z") } });
    await signIn(context, baseURL!, club, going.event.id);
    await openTournaments(page);
    await expect(page.locator("tbody tr").filter({ hasText: notClosed.event.name }).locator(".tag").first(), "a round nobody closed still reads Live on the list").toHaveText("Play over");
    // Upcoming until the club's first day, with no dot: the same word Home's status card says.
    await expect(page.locator("tbody tr").filter({ hasText: ahead.event.name }).locator(".tag").first(), "an event ahead reads Live on the list").toHaveText("Upcoming");

    const name = going.event.name;
    await page.getByRole("button", { name: `Delete ${name}`, exact: true }).click();
    await page.getByRole("button", { name: `Delete ${name} for good`, exact: true }).click();
    const said = page.locator("[data-deleted-notice]");
    await expect(said, "the delete did not say what went and where the secretary is now").toHaveText(
      `\u201C${name}\u201D was deleted, with its 1 player and every score. You are now in \u201C${ahead.event.name}\u201D.`,
      { timeout: 30_000 },
    );
    expect(new URL(page.url()).pathname, "deleting the event they were in dropped the secretary off the list").toBe("/tournaments");
    await expect(page.locator("tbody tr").filter({ hasText: name }), "the deleted event is still listed").toHaveCount(0);
    await expect(page.locator("tbody tr").filter({ hasText: ahead.event.name }).getByText("Managing", { exact: true }), "the most recent survivor is not the one being managed").toBeVisible();
    await expect(page.getByText("2 total", { exact: true })).toBeVisible();
    await expect.poll(async () => (await context.cookies()).some((c) => c.name === "thq-deleted"), { message: "the line\u2019s cookie was never cleared" }).toBe(false);
    await page.reload();
    await expect(page.locator("tbody tr").filter({ hasText: ahead.event.name }), "the list did not draw after a reload").toHaveCount(1);
    await expect(page.locator("[data-deleted-notice]"), "a reload said it again").toHaveCount(0);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
