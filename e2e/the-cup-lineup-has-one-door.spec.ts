import { test, expect, type Browser, type Locator, type Page, type TestInfo } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn, signInWith, memberSession, gotoStages, openRound } from "./rounds-fixture";
import { live } from "./live";
import { overflowing, pageSidewaysPx, softlyInsideTheEdge } from "./overflow";

/**
 * A TEAM CUP'S LINEUP IS CHANGED ON TEAM CUP, AND EVERY OTHER SCREEN SAYS SO (H10, 14 Dec 2026), as its secretary meets it
 * on a laptop and on a phone, before the cup is published:
 *
 *   Teams & pairs       the pair is there to read, with no control on it and the way to Team cup
 *   Rounds & formats    four-ball made singles ASKS, with the number of matches; Keep keeps them; the yes clears them
 *   Team cup            the singles has somebody who has withdrawn: it is named on the match, and is not announced
 *
 * WHAT IT CANNOT SEE: the presses refused at the server, the waits and the doors with no button for it
 * (`the-cup-lineup-has-one-door.test.tsx`, `every-door-that-changes-a-lineup.audit.test.ts`).
 *
 * The two teams are the fixture's two flights, two players each. A throwaway club, dropped in `finally`. Nothing is stubbed,
 * so the service worker is left alone. One page, about 150 MB.
 */
const WALKED = ["desktop", "phone"];

test("the secretary finds the lineup on Team cup only, is asked before a new format clears it, and cannot announce a player who has gone", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "a laptop and a phone: the narrowest phone proves nothing more here");
  test.setTimeout(150_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  const mark = `zz-cup-door-${testInfo.project.name}`;
  const club = await makeClub(mark);
  try {
    const { event, stages, players, flights } = await makeEvent(club, "Autumn Cup", {
      stages: [
        { type: "Team Session", format: "Four-Ball", scoringBasis: "net" },
        { type: "Team Session", format: "Match Play", scoringBasis: "net" },
      ],
      players: 4,
      flights: 2,
      event: { format: "match" },
    });
    const [fourball, singles] = stages;
    await prisma.stage.update({ where: { id: fourball.id }, data: { description: "Morning pairs" } });
    await prisma.stage.update({ where: { id: singles.id }, data: { description: "Sunday singles" } });
    const [a1, a2, b1, b2] = players;
    const holes = JSON.stringify(new Array(18).fill(null));
    const pair = async (who: typeof players, flightId: string) =>
      prisma.team.create({
        data: {
          eventId: event.id, stageId: fourball.id, name: who.map((p) => p.name).join(" & "), clubGroupId: flightId,
          members: { create: who.map((p, position) => ({ playerId: p.id, position })) },
        },
      });
    const [aces, blues] = [await pair([a1, a2], flights[0].id), await pair([b1, b2], flights[1].id)];
    await prisma.match.create({ data: { eventId: event.id, stageId: fourball.id, groupId: flights[0].id, round: 1, playerAId: "", playerBId: "", teamAId: aces.id, teamBId: blues.id, holes } });
    await prisma.match.create({ data: { eventId: event.id, stageId: singles.id, groupId: flights[0].id, round: 1, playerAId: a1.id, playerBId: b1.id, holes } });
    const matchesIn = (stageId: string) => prisma.match.count({ where: { eventId: event.id, stageId } });
    await signIn(context, baseURL!, club, event.id);

    await test.step("Teams & pairs: the pairs to read, no control on them, and the way to Team cup", async () => {
      await page.goto(`/teams?round=${fourball.id}&bust=${Date.now()}`);
      const main = page.locator("main");
      await expect(main.locator("[data-cup-pairs]")).toContainText("These pairs are the cup lineup. Change them on Team cup.", { timeout: 20_000 });
      // The pair is drawn, so the controls missing below are missing from a card that is there.
      await expect(main.getByText(aces.name, { exact: true })).toBeVisible();
      for (const name of ["Remove team", "Add player", "Add team", "Draw sides automatically", `Remove ${a1.name}`]) {
        await expect(main.getByRole("button", { name, exact: true }), `Teams & pairs still offers "${name}" on a cup's pair`).toHaveCount(0);
      }
      await expectFits(page);
      await main.getByRole("link", { name: "Open Team cup" }).click();
      await expect(page.getByRole("region", { name: "Morning pairs lineup" })).toBeVisible({ timeout: 20_000 });
    });

    await test.step("Rounds & formats: four-ball made singles asks first; Keep keeps the match, and the yes takes it out", async () => {
      await gotoStages(page);
      const card = await openRound(page, fourball.id);
      const format = card.getByLabel(/^Format for /);
      await live(format, "the session's format");
      await format.selectOption("Match Play");
      const asked = card.getByText("Its 1 match is for pairs, so it is taken out and you pick again.");
      await expect(asked, "the change was not asked about").toBeVisible({ timeout: 20_000 });
      await expect(card.getByText("This makes the session singles.")).toBeVisible();
      expect(await matchesIn(fourball.id), "the lineup was cleared before the answer").toBe(1);

      await card.getByRole("button", { name: "Keep Four-Ball" }).click();
      await expect(asked).toHaveCount(0);
      await expect(format, "Keep did not put the format back").toHaveValue("Four-Ball");
      expect(await matchesIn(fourball.id)).toBe(1);

      await format.selectOption("Match Play");
      await card.getByRole("button", { name: "Change and clear the lineup" }).click();
      await expect.poll(() => matchesIn(fourball.id), { message: "the lineup was not cleared on the yes" }).toBe(0);
      expect((await prisma.stage.findUniqueOrThrow({ where: { id: fourball.id } })).format).toBe("Match Play");
      expect(await matchesIn(singles.id), "another session's lineup went with it").toBe(1);
    });

    await test.step("Team cup: a singles with somebody who has withdrawn is named, and is not announced", async () => {
      await prisma.player.update({ where: { id: a1.id }, data: { status: "withdrawn" } });
      await page.goto(`/cup?bust=${Date.now()}`);
      const lineup = page.getByRole("region", { name: "Sunday singles lineup" });
      await expect(lineup.getByRole("listitem", { name: `${a1.name} v ${b1.name}` })).toContainText(`${a1.name} is out of the event.`, { timeout: 20_000 });
      const announce = lineup.getByRole("button", { name: "Announce lineup" });
      await live(announce, "Announce lineup");
      await announce.click();
      await lineup.getByRole("button", { name: "Announce to everyone" }).click();
      const why = `${a1.name} is out of the event and is in this lineup. Remove that match and pick another player, then announce it.`;
      await expect(page.locator('main p[role="alert"]').filter({ hasText: why }), "the refusal is not said").toBeVisible({ timeout: 20_000 });
      expect((await prisma.stage.findUniqueOrThrow({ where: { id: singles.id } })).lineupPublished).toBe(false);
      await expectFits(page);
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

async function expectFits(page: Page) {
  expect(await pageSidewaysPx(page), "the screen scrolls sideways").toBeLessThanOrEqual(1);
}

/**
 * THE CUP'S SESSIONS, AS LINKS ON SCORE ENTRY, ON A SCREEN 320 WIDE (QA, 23 Dec 2026). Each says the session's name and how it is
 * played, and a name may be 24 characters (`SESSION_NAME_MAX`): "Saturday morning matches · Four-Ball" is 36. That is at the edge,
 * so it is measured as an ordinary club writes it AND in capitals, as a club that shouts its programme does; a red says which.
 * Nothing is pressed. Its own club (`zz-wide-sessions`), dropped in the `finally`.
 */
test("the links between a cup's sessions stay on a screen 320 wide", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "small-phone", "one width is the question: 320");
  test.setTimeout(120_000);
  const mark = "zz-wide-sessions";
  const club = await makeClub(mark);
  const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  try {
    const { event, stages } = await makeEvent(club, "Autumn Cup", {
      status: "live",
      stages: [{ type: "Team Session", format: "Four-Ball" }, { type: "Team Session", format: "Foursomes" }],
      players: 4,
      flights: 2,
      event: { format: "match" },
    });
    const names = ["Saturday morning matches", "SUNDAY AFTERNOON MATCHES"];
    for (const [i, s] of stages.entries()) await prisma.stage.update({ where: { id: s.id }, data: { description: names[i] } });
    await signIn(ctx, baseURL!, club, event.id);
    const page = await ctx.newPage();
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto(`/entry?round=${stages[0].id}&bust=${Date.now()}`);
    const nav = page.getByRole("navigation", { name: "Cup sessions" });
    await expect(nav.getByRole("link"), "Score entry does not list both sessions").toHaveCount(2);
    for (const name of names) await softlyInsideTheEdge(page, name, "Score entry, a cup's sessions", '[aria-label="Cup sessions"]');
    expect(await overflowing(page), "Score entry of a cup: something runs past the edge").toEqual([]);
  } finally {
    await ctx.close();
    await dropClub(mark);
  }
});

/**
 * A CUP FOUR-BALL KEPT ON CARDS, WHEN A PARTNER LEAVES THE FIELD AND IS PUT BACK (#1603; QA 103.3 point 1; golf's ruling of
 * 2 Jan 2027, Q1 to Q3). Walked as the desk and as the partner who plays on, at a phone's width first. Written from QA's line
 * and golf's own case, not from the code. Every player is scratch and the sessions are gross, par 4 on every hole, so no
 * stroke is given anywhere and every hole is decided by the figures on the cards alone.
 *
 * Ann and Bea (Aces) play Cal and Dee (Blues) in two announced sessions. Every press is the screen's: Withdraw and Put back
 * on Entries, Disqualify and Reinstate on the Disqualification panel of the same screen. Nothing is called from here. The
 * cards and each match as the cards give it are the starting point, written as Score entry leaves them.
 *
 * THE SATURDAY FOUR-BALL, the cup's second session, every card in (golf's Q3 case)
 *   Ann   3 on the 1st and 2nd, 4 on every other hole, and PICKED UP on the 12th.
 *   Bea   5 on every hole but the 12th, where she returned nothing.
 *   Cal   4 on every hole.        Dee   5 on every hole.
 *
 *   BY HAND (Rule 23.2: a side's score for a hole is the lower of its two; Rule 3.2a: the lower score wins the hole)
 *   holes 1, 2       Aces 3 (Ann) v Blues 4 (Cal)    Aces win     2 up after two
 *   holes 3 to 11    Aces 4 (Ann) v Blues 4 (Cal)    halved       2 up after eleven
 *   hole 12          Ann is out of the hole, Bea has no score yet; Blues 4 (Cal)
 *   holes 13 to 18   Aces 4 (Ann) v Blues 4 (Cal)    halved
 *   With Bea in the field her blank on the 12th is a score still to come: seventeen holes decided, ACES 2 UP, the 12th open,
 *   no point to anybody yet.
 *   With Bea out of the field nobody plays the 12th for the Aces (Rule 23.4: Ann may play on alone, and she picked up), so
 *   the Blues win it (Rule 3.2b). Two holes to one with fifteen halved: 2 - 1 = ACES WIN 1 UP after eighteen. One point to
 *   the Aces, none to the Blues. A match decided on its cards cannot be conceded (Rule 3.2b(1)), so the desk is not told to.
 *   With Bea back in the field the 12th is a score still to come again: ACES 2 UP, the 12th open, and the point is nobody's.
 *
 * THE FRIDAY FOUR-BALL, the cup's first session, stopped by the light with nine holes in and nine still to play (golf's Q3
 * acceptance: "a begun four-ball with holes still to play")
 *   Ann and Cal 4 on each of holes 1 to 9, Bea and Dee 5: Aces 4 v Blues 4 nine times, ALL SQUARE thru 9.
 *   With Bea out, Ann's 4 is still the Aces' score on each of the nine (Rule 23.4): all square thru 9, and the match goes on.
 *   This is the match the desk is told about, in the sentence as the cup words change has it, once, and with no bare
 *   "Concede it on Team cup."
 *   It is the EARLIER session on purpose: golf's Q2 keeps a result as recorded once something has been played on it, so a
 *   session with holes in AFTER the decided match would keep the Saturday result when Bea is put back. Here nothing follows.
 *
 * WHAT IT CANNOT SEE: a closed round, a knockout, the prize taken back, and the other two ways out of the field (the
 * member's own withdrawal, a replacement on the tee sheet): those are the real-rows tests of the same change.
 *
 * Two browser contexts (the desk, Ann's phone), about 250 MB. Saves through the app, so the service worker is blocked. A
 * throwaway club for each way out, dropped in `finally`.
 */
const HOLES_IN_A_ROUND = 18;
const [ANN, BEA, CAL, DEE] = ["Ann Thistlewood", "Bea Marlowe-Quist", "Cal Ostrander", "Dee Vanterpool"];
const [ACES, BLUES] = ["Aces", "Blues"];
const FRIDAY = "Friday four-ball";
const SATURDAY = "Saturday four-ball";
const THE_MATCH = `${ANN} & ${BEA} v ${CAL} & ${DEE}`;
/** The desk is told of the match that goes on, as the cup words change has it (golf's Q3, without "and the cards decide it"). */
const PLAYS_ON = `${BEA} is in the four-ball: ${THE_MATCH}. ${ANN} may play on alone (Rule 23.4). Concede it on Team cup only if ${ANN} stops too.`;

type Cell = number | null | "P";
/** A card of one figure over the first `played` holes. The holes named, by their NUMBER, hold something else: null for nothing returned, "P" for picked up. */
function cardOf(figure: number, over: Record<number, Cell> = {}, played = HOLES_IN_A_ROUND): { strokes: string; pickedUp: string } {
  const cells = Array.from({ length: HOLES_IN_A_ROUND }, (_, i): Cell => (i >= played ? null : (i + 1) in over ? over[i + 1] : figure));
  return { strokes: JSON.stringify(cells.map((c): number | null => (c === "P" ? null : c))), pickedUp: JSON.stringify(cells.map((c): boolean => c === "P")) };
}
type Won = "A" | "H" | null;
const SESSIONS: { name: string; holes: Won[]; cards: { strokes: string; pickedUp: string }[] }[] = [
  {
    name: FRIDAY,
    holes: Array.from({ length: HOLES_IN_A_ROUND }, (_, i): Won => (i < 9 ? "H" : null)),
    cards: [cardOf(4, {}, 9), cardOf(5, {}, 9), cardOf(4, {}, 9), cardOf(5, {}, 9)],
  },
  {
    name: SATURDAY,
    // The Aces' first two, the 12th still to come, fifteen halves.
    holes: Array.from({ length: HOLES_IN_A_ROUND }, (_, i): Won => (i < 2 ? "A" : i === 11 ? null : "H")),
    cards: [cardOf(4, { 1: 3, 2: 3, 12: "P" }), cardOf(5, { 12: null }), cardOf(4), cardOf(5)],
  },
];

/** What the cup's board says of the Saturday match, the cup's points and how many matches are decided. */
type CupReads = { saturday: string | RegExp; points: [string, string]; decided: string };
/** Bea in the field: 2 up with the 12th to come, no point yet. */
const TWELFTH_OPEN: CupReads = { saturday: /^◀ 2 UP thru \d+$/, points: ["0", "0"], decided: "0 of 2 matches decided · 2 on the course" };
/** Bea out of the field: the 12th is the Blues', the Aces win 1 up, the point is theirs. */
const ACES_ONE_UP: CupReads = { saturday: "◀ 1 UP", points: ["1", "0"], decided: "1 of 2 matches decided · 1 on the course" };

/** A live cup of two teams of two, both four-balls announced and kept on cards, the cards in as the header has them. */
async function cupOnCards(mark: string) {
  const club = await makeClub(mark);
  const { event, stages, players, flights } = await makeEvent(club, "Autumn Cup", {
    status: "live",
    stages: [
      { type: "Team Session", format: "Four-Ball", scoringBasis: "gross" },
      { type: "Team Session", format: "Four-Ball", scoringBasis: "gross" },
    ],
    players: 4,
    flights: 2,
    event: {
      format: "match",
      leaderboardVisibility: "public",
      customPars: JSON.stringify(new Array(HOLES_IN_A_ROUND).fill(4)),
      customStrokeIndex: JSON.stringify(Array.from({ length: HOLES_IN_A_ROUND }, (_, i) => i + 1)),
    },
  });
  for (const [i, name] of [ANN, BEA, CAL, DEE].entries()) await prisma.player.update({ where: { id: players[i].id }, data: { name, handicap: 0 } });
  for (const [i, name] of [ACES, BLUES].entries()) await prisma.group.update({ where: { id: flights[i].id }, data: { name } });
  const [ann, bea, cal, dee] = players.map((p) => p.id);
  const matchIds: string[] = [];
  for (const [i, session] of SESSIONS.entries()) {
    const stageId = stages[i].id;
    await prisma.stage.update({ where: { id: stageId }, data: { description: session.name, matchKeptBy: "cards", lineupPublished: true } });
    // As Team cup's Add match leaves it: the session's own carrier, a pair a side belonging to its team, one match between them.
    const carrier = await prisma.group.create({ data: { eventId: event.id, stageId, isCarrier: true, name: "Four-Ball — cup session", position: 10 + i } });
    const pair = (ids: string[], names: string[], flightId: string) =>
      prisma.team.create({
        data: { eventId: event.id, stageId, name: names.join(" & "), clubGroupId: flightId, members: { create: ids.map((playerId, position) => ({ playerId, position })) } },
      });
    const aces = await pair([ann, bea], [ANN, BEA], flights[0].id);
    const blues = await pair([cal, dee], [CAL, DEE], flights[1].id);
    const match = await prisma.match.create({
      data: { eventId: event.id, stageId, groupId: carrier.id, round: 1, playerAId: "", playerBId: "", teamAId: aces.id, teamBId: blues.id, holes: JSON.stringify(session.holes) },
    });
    // One card a player, filed under the player's own side and this match.
    const balls: [string, string][] = [[ann, aces.id], [bea, aces.id], [cal, blues.id], [dee, blues.id]];
    for (const [b, [playerId, teamId]] of balls.entries()) {
      await prisma.teamScorecard.create({ data: { eventId: event.id, stageId, teamId, matchId: match.id, playerId, ...session.cards[b] } });
    }
    matchIds.push(match.id);
  }
  const partner = await memberSession(event.id, `${mark}-p0@example.invalid`, ANN);
  return { club, eventId: event.id, beaId: bea, saturdayId: matchIds[1], annSession: partner.session };
}

/** One session's match on the cup's board: the same board on Team cup and on a player's Board. */
function matchOn(page: Page, session: string) {
  return page
    .getByRole("region", { name: "The cup" })
    .locator("div")
    .filter({ has: page.locator("h3", { hasText: session }) })
    .getByRole("listitem")
    .filter({ hasText: ANN });
}

/** Open a screen that draws the cup's board and read the Saturday match, the points and the count on it. */
async function cupReads(page: Page, path: string, who: string, want: CupReads) {
  await page.goto(`${path}?bust=${Date.now()}`);
  const cup = page.getByRole("region", { name: "The cup" });
  await expect(cup, `${who}: the cup's board is not drawn`).toBeVisible({ timeout: 30_000 });
  await expect(matchOn(page, SATURDAY).getByText(want.saturday, { exact: true }), `${who}: the Saturday four-ball does not read as the cards give it`).toBeVisible({ timeout: 20_000 });
  // The Friday match goes on, whoever is in the field: Ann's 4 is the Aces' score on each of its nine holes.
  await expect(matchOn(page, FRIDAY).getByText("A/S thru 9", { exact: true }), `${who}: the Friday four-ball is not all square thru 9`).toBeVisible();
  const score = cup.locator(".keep-grid").first().locator(":scope > div");
  await expect(score.nth(0), `${who}: the ${ACES}' points`).toHaveText(`${want.points[0]}${ACES}`);
  await expect(score.nth(1), `${who}: the ${BLUES}' points`).toHaveText(`${want.points[1]}${BLUES}`);
  await expect(cup, `${who}: the count of matches decided`).toContainText(want.decided);
}

/** The armed half of a two-tap press: it takes no tap for a moment after it comes up, so it is pressed once it does. */
async function pressTheYes(within: Locator, name: string) {
  await expect(within.getByRole("button", { name: "Keep", exact: true }), `"${name}" did not ask first`).toBeVisible();
  const yes = within.getByRole("button", { name, exact: true });
  await expect(yes).not.toHaveAttribute("aria-disabled", "true");
  await yes.click();
}

async function aPartnerLeavesAndComesBack({ browser, baseURL }: { browser: Browser; baseURL: string | undefined }, testInfo: TestInfo, way: "withdrawn" | "disqualified") {
  test.setTimeout(240_000);
  const errors: string[] = [];
  const mark = `zz-cup-left-${way === "withdrawn" ? "wd" : "dq"}-${testInfo.project.name}`;
  const options = { ...testInfo.project.use, baseURL, serviceWorkers: "block" as const, storageState: { cookies: [], origins: [] } };
  const secretary = await browser.newContext(options);
  const member = await browser.newContext(options);
  try {
    const cup = await cupOnCards(mark);
    await signIn(secretary, baseURL!, cup.club, cup.eventId);
    await signInWith(member, baseURL!, cup.annSession, cup.eventId);
    const desk = await secretary.newPage();
    const phone = await member.newPage();
    watchPageErrors(desk, errors, "the desk");
    watchPageErrors(phone, errors, "Ann");
    const statusOf = async () => (await prisma.player.findUniqueOrThrow({ where: { id: cup.beaId }, select: { status: true } })).status;
    const twelfth = async () => (JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: cup.saturdayId }, select: { holes: true } })).holes) as (string | null)[])[11];
    const panel = desk.locator("section", { has: desk.locator(".card-title", { hasText: /^\s*Disqualification\s*$/ }) }).first();

    await test.step("CONTROL: with Bea in the field the Saturday four-ball is 2 up with the 12th to come, and no point is given", async () => {
      await cupReads(desk, "/cup", "Team cup, before", TWELFTH_OPEN);
      await cupReads(phone, "/me/board", "Ann's Board, before", TWELFTH_OPEN);
    });

    await test.step(`Bea is ${way} at the desk, which is told Ann may play on and is not told to concede`, async () => {
      await desk.goto(`/registration?bust=${Date.now()}`);
      if (way === "withdrawn") {
        const row = desk.locator("tr", { hasText: BEA }).first();
        const ask = row.getByRole("button", { name: `Withdraw ${BEA}` });
        await live(ask, `Withdraw ${BEA}`);
        await ask.click();
        expect(await statusOf(), "one press withdrew somebody without asking").toBe("confirmed");
        await pressTheYes(row, "Withdraw");
      } else {
        await expect(panel, "the committee has nowhere to rule somebody out").toBeVisible({ timeout: 20_000 });
        await live(panel.getByLabel("Player"), "the Disqualification panel's player");
        await panel.getByLabel("Player").selectOption({ label: BEA });
        await panel.getByLabel("Reason (goes on the record)").fill("zz-cup did not come back to finish the Friday four-ball");
        await panel.getByRole("button", { name: "Disqualify", exact: true }).click();
        expect(await statusOf(), "one press disqualified somebody without asking").toBe("confirmed");
        await pressTheYes(panel, "Disqualify");
      }
      const told = way === "withdrawn" ? desk.getByRole("status").filter({ hasText: `${BEA} is out.` }) : panel.getByRole("status");
      // The whole answer of the press, on the screen, before anything else is opened.
      await expect(told, `the desk is not told of the four-ball that goes on, in the sentence "${PLAYS_ON}"`).toContainText(PLAYS_ON, { timeout: 30_000 });
      expect(await statusOf(), "Bea is still in the field").toBe(way);
      const words = (await told.textContent()) ?? "";
      // Once: the Friday match. The Saturday match is decided on its cards by her leaving, so it is not named at all.
      expect(words.split(PLAYS_ON).length - 1, `the desk was told "${words}"`).toBe(1);
      await expect(told, "the desk is told to concede a four-ball the partner may finish").not.toContainText("Concede it on Team cup.");
      await expect(told).not.toContainText("Concede them on Team cup.");
      await expect(told).not.toContainText(/Replace them or concede/);
    });

    await test.step("Team cup and Ann's Board read the result the cards now give: the Aces 1 up, and the point", async () => {
      expect(await twelfth(), "nobody plays the 12th for the Aces, so it is the Blues' (Rules 23.4, 3.2b)").toBe("B");
      await cupReads(desk, "/cup", `Team cup, Bea ${way}`, ACES_ONE_UP);
      await cupReads(phone, "/me/board", `Ann's Board, Bea ${way}`, ACES_ONE_UP);
    });

    await test.step(`${way === "withdrawn" ? "Put back" : "Reinstate"} returns Bea to the field`, async () => {
      await desk.goto(`/registration?bust=${Date.now()}`);
      if (way === "withdrawn") {
        const gone = desk.locator('section[aria-label="Withdrawn"]');
        await expect(gone, "the withdrawn player is on no list").toContainText(BEA, { timeout: 20_000 });
        const back = gone.locator("li", { hasText: BEA }).getByRole("button", { name: "Put back" });
        await live(back, "Put back");
        await back.click();
        await expect(desk.getByRole("status").filter({ hasText: `${BEA} is back in the field.` }), "Put back did not answer").toBeVisible({ timeout: 30_000 });
      } else {
        const listed = panel.getByRole("list", { name: "Disqualified" }).locator("li", { hasText: BEA });
        const ask = listed.getByRole("button", { name: "Reinstate", exact: true });
        await live(ask, "Reinstate");
        await ask.click();
        expect(await statusOf(), "one press reinstated somebody without asking").toBe("disqualified");
        await pressTheYes(listed, "Reinstate");
        // The screen's own answer: she can be chosen again among the players in the field.
        await expect(panel.getByLabel("Player").locator("option", { hasText: BEA }), "Reinstate did not return her to the field on the screen").toHaveCount(1, { timeout: 30_000 });
      }
      await expect.poll(statusOf, { timeout: 20_000, message: "Bea is not back in the field" }).toBe("confirmed");
    });

    await test.step("the hole and the point are returned: 2 up with the 12th to come, and no point given", async () => {
      expect(await twelfth(), "the 12th is a score still to come again, with Bea back in the field").toBe(null);
      await cupReads(desk, "/cup", "Team cup, Bea back", TWELFTH_OPEN);
      await cupReads(phone, "/me/board", "Ann's Board, Bea back", TWELFTH_OPEN);
    });
  } finally {
    await secretary.close();
    await member.close();
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
}

test("a partner withdrawn from a cup four-ball kept on cards: the cards decide it, the desk is told her partner may play on, and Put back returns the hole and the point", async ({ browser, baseURL }, testInfo) => {
  await aPartnerLeavesAndComesBack({ browser, baseURL }, testInfo, "withdrawn");
});

test("a partner disqualified from a cup four-ball kept on cards: the cards decide it, the desk is told the same, and Reinstate returns the hole and the point", async ({ browser, baseURL }, testInfo) => {
  await aPartnerLeavesAndComesBack({ browser, baseURL }, testInfo, "disqualified");
});
