import { test, expect, type BrowserContext, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, returnCard, signIn, CARD_PARS, type Club } from "./rounds-fixture";
import { openDisclosure, openFold } from "./console/index";
import { innerTextsOf } from "./firefox-two-worlds";
import { live } from "./live";

/**
 * TWO WHO STOP AFTER 15: IS THE HOST OF A CASUAL ROUND OFFERED THE PRESS THAT ENDS IT? (QA, 2 Jan 2027, 96.3, part 2.)
 *
 * A casual match with $9 skins is won 5 and 3, and the two walk in. The skins are over on the holes that were played (Golf
 * Product Lead, 2 Jan 2027), and the press that says so exists: "This round is finished". By reading, no screen of a casual
 * round draws it, so the skins are never worked out and the round is deleted about a day later. "No press anywhere" is a
 * negative nobody had walked. This walks it, as the HOST, on a phone.
 *
 *   1. THE WALK (expected RED if the fault is real). From the page the host stands on, every link that page holds is
 *      followed, and every link of those, three deep. Each address is printed (`[walk casual] …`), so the log shows the
 *      walk's reach. The test FAILS, in plain words, when no screen reached offers "This round is finished".
 *   2. THE CONTROL. The same search, from an organizer's own page on an ordinary tournament round with cards in, finds the
 *      press. A search that cannot find the press where it is proves nothing by not finding it.
 *   3. THE WAY ROUND. What the app answers a casual host who TYPES the event's own addresses (`/stages`, `/entry`): does the
 *      page open, does it offer the press, and if it is pressed, does the round close and are the skins paid? Not settled
 *      by reading; this row says which, and fails in plain words where there is no way round.
 *
 * THE ROUND, written to the table as `match-setup.ts` writes one (a personal club, `shape: "match"`, one Round Robin round of
 * Match Play kept on gross cards, the round's own skins pot with both stakes confirmed): Ann v Bea, both scratch. Holes 1 to
 * 10 are won in turn, Ann the odd ones; Ann wins 11 to 15: 5 up with 3 to play. Nobody plays 16, 17 or 18. The host is Ann.
 *
 * WORKED BY HAND, from the rules of skins: no hole halved, so fifteen skins, Ann 10 and Bea 5. The pot is 2 x $9.00 =
 * $18.00, shared by the skins won: $1.20 a skin. Ann 10 x $1.20 = $12.00 less her $9.00: +$3.00. Bea 5 x $1.20 = $6.00 less
 * $9.00: -$3.00. One handover: Bea pays Ann $3.00. (Shared over eighteen holes it would be +$1.00, with $3.00 left over.)
 *
 * WHAT IT CANNOT SEE: a press drawn only after another press (a menu that is not in the page until it is opened), other
 * than a round's own card on Rounds & formats, which is opened; and a friend on the code, who is not the host.
 */

const ANN = "Ann Zed";
const BEA = "Bea Zed";
/** Won 5 and 3: "A" a hole to Ann, "B" to Bea, "." not played. */
const AFTER_15 = "ABABABABABAAAAA...";
const PRESS = /This round is finished/;
const MAX_SCREENS = 80;
const MAX_DEPTH = 3;
const MAX_OF_ONE_PATH = 3;
const NOT_A_SCREEN = /^\/(api|_next)\/|\.(pdf|csv|ics|png|jpe?g|svg|xlsx?|json|txt|xml|webmanifest)$|(log|sign)-?out/i;

interface Visit {
  address: string;
  from: string;
  depth: number;
  status: number | null;
  arrived: string;
  heading: string;
  /** The page opened and drew a heading or its main part: a page that did not is not read as holding nothing. */
  read: boolean;
  /** Controls named "This round is finished": a tick, a button or a link, folded away or not. */
  offers: number;
  /** How many times the words are on the page at all. */
  words: number;
  links: string[];
  note: string;
}

/** One address for one screen: no host, no fragment, no cache-buster, the query in one order. Null for what is not a screen of this site. */
function screenAddress(href: string, base: string): string | null {
  let u: URL;
  try {
    u = new URL(href, base);
  } catch {
    return null;
  }
  if (u.origin !== new URL(base).origin || NOT_A_SCREEN.test(u.pathname)) return null;
  u.searchParams.delete("bust");
  u.searchParams.delete("_rsc");
  u.searchParams.sort();
  const query = u.searchParams.toString();
  return `${u.pathname.replace(/\/+$/, "") || "/"}${query ? `?${query}` : ""}`;
}

/** THE SEARCH, the same for the casual round and for the control: every control on the page named "This round is finished". */
async function pressesOffered(page: Page): Promise<number> {
  const tick = page.locator("label", { hasText: PRESS }).locator('input[type="checkbox"]');
  const button = page.getByRole("button", { name: PRESS, includeHidden: true });
  const link = page.getByRole("link", { name: PRESS, includeHidden: true });
  return (await tick.count()) + (await button.count()) + (await link.count());
}

/** Rounds & formats draws a round's controls only once its card is open: each round's card is opened, until the press is seen. */
async function pressesOnceRoundsAreOpen(page: Page): Promise<number> {
  let offers = await pressesOffered(page);
  const cards = page.locator('main [id^="round-"]');
  const n = Math.min(await cards.count(), 4);
  for (let i = 0; i < n && offers === 0; i += 1) {
    const head = cards.nth(i).locator("button[aria-expanded]").first();
    if ((await head.count()) === 0 || !(await head.isVisible())) continue;
    await openDisclosure(head).then(
      () => true,
      () => false,
    );
    offers = await pressesOffered(page);
  }
  return offers;
}

/** Whether the browser still holds this host and this event: a link that signs somebody else in is not a screen of this round. */
async function stillThisRound(context: BrowserContext, club: Club, activeEvent: string): Promise<boolean> {
  const cookies = await context.cookies();
  const session = cookies.find((c) => c.name === "ng_session")?.value ?? "";
  const active = cookies.find((c) => c.name === "ng_active_event")?.value ?? "";
  return session.startsWith(`${club.userId}~`) && active === activeEvent;
}

/** Opens one address and reads it: what answered, whether it offers the press, and the links it holds. */
async function look(page: Page, address: string, from: string, depth: number): Promise<Visit> {
  const seen: Visit = { address, from, depth, status: null, arrived: "", heading: "", read: false, offers: 0, words: 0, links: [], note: "" };
  try {
    const answer = await page.goto(address, { waitUntil: "domcontentloaded", timeout: 30_000 });
    seen.status = answer?.status() ?? null;
  } catch (e) {
    const why = String(e).split("\n")[0];
    // A link that hands over a file is not a screen, and is read as such.
    seen.read = /download is starting/i.test(why);
    seen.note = seen.read ? "a file, not a screen" : `did not open: ${why}`;
    return seen;
  }
  seen.arrived = screenAddress(page.url(), page.url()) ?? page.url();
  // Nothing is read as absent from a page that has not drawn: its heading or its main part first, then React's hold of it.
  seen.read = await page
    .locator("h1, main")
    .first()
    .waitFor({ state: "visible", timeout: 20_000 })
    .then(
      () => true,
      () => false,
    );
  if (!seen.read) {
    seen.note = "opened, and drew no heading and no main part";
    return seen;
  }
  const taken = await page
    .waitForFunction(
      () => {
        const el = document.querySelector("h1") ?? document.querySelector("main");
        return !!el && Object.keys(el).some((k) => k.startsWith("__reactFiber$"));
      },
      undefined,
      { timeout: 8_000 },
    )
    .then(
      () => true,
      () => false,
    );
  if (!taken) seen.note = "React never took the page over; read as the server drew it";
  await page.waitForTimeout(250);
  seen.heading = ((await innerTextsOf(page.locator("h1")))[0] ?? "").replace(/\s+/g, " ").trim();
  seen.offers = await pressesOnceRoundsAreOpen(page);
  seen.words = await page.getByText(PRESS).count();
  const anchors = page.locator("a[href]:not([download])");
  const n = Math.min(await anchors.count(), 400);
  const links = new Set<string>();
  for (let i = 0; i < n; i += 1) {
    const href = await anchors
      .nth(i)
      .getAttribute("href", { timeout: 2_000 })
      .catch(() => null);
    const to = href ? screenAddress(href, page.url()) : null;
    if (to) links.add(to);
  }
  seen.links = [...links];
  return seen;
}

const lineOf = (who: string, v: Visit): string =>
  `[walk ${who}] ${v.status ?? "---"} ${v.address}${v.arrived && v.arrived !== v.address ? ` -> ${v.arrived}` : ""} | "${v.heading}" | This round is finished: ${v.offers} press, ${v.words} in words | ${v.links.length} links | from ${v.from}, ${v.depth} deep${v.note ? ` | ${v.note}` : ""}`;

/**
 * THE WALK: from `start`, every link the page holds, and every link of those, `MAX_DEPTH` deep. Links are found on the
 * pages, never listed here. Every address is printed as it is read.
 */
async function walkFrom(
  page: Page,
  context: BrowserContext,
  who: string,
  start: string,
  club: Club,
  o: { stopAtThePress: boolean },
): Promise<{ visits: Visit[]; notFollowed: string[] }> {
  const activeEvent = (await context.cookies()).find((c) => c.name === "ng_active_event")?.value ?? "";
  const ours = (await context.cookies()).filter((c) => c.name === "ng_session" || c.name === "ng_active_event");
  const visits: Visit[] = [];
  const known = new Set<string>([start]);
  const ofOnePath = new Map<string, number>();
  const notFollowed: string[] = [];
  const queue: Array<{ address: string; from: string; depth: number }> = [{ address: start, from: "where the host stands", depth: 0 }];
  while (queue.length > 0) {
    const next = queue.shift()!;
    if (visits.length >= MAX_SCREENS) {
      notFollowed.push(next.address);
      continue;
    }
    const seen = await look(page, next.address, next.from, next.depth);
    if (!(await stillThisRound(context, club, activeEvent))) {
      // Whatever that page offers is another session's. The host is signed back in, and the page counts for nothing.
      seen.note = `${seen.note ? `${seen.note}; ` : ""}this address changed who is signed in or which event is open: not a screen of this round`;
      seen.offers = 0;
      seen.links = [];
      await context.clearCookies();
      await context.addCookies(ours);
    }
    visits.push(seen);
    console.log(lineOf(who, seen));
    if (o.stopAtThePress && seen.offers > 0) break;
    if (next.depth >= MAX_DEPTH) continue;
    for (const to of seen.links) {
      if (known.has(to)) continue;
      known.add(to);
      const path = to.split("?")[0];
      const sofar = ofOnePath.get(path) ?? 0;
      if (sofar >= MAX_OF_ONE_PATH) {
        notFollowed.push(to);
        continue;
      }
      ofOnePath.set(path, sofar + 1);
      queue.push({ address: to, from: seen.address, depth: next.depth + 1 });
    }
  }
  console.log(`[walk ${who}] ${visits.length} addresses read; ${visits.filter((v) => v.offers > 0).length} offer the press; ${notFollowed.length} not followed${notFollowed.length ? `: ${notFollowed.join(", ")}` : ""}`);
  return { visits, notFollowed };
}

/** The casual match stopped after 15, its host signed in on this phone. Dropped by the caller's `finally`. */
async function casualRoundStoppedAfter15(context: BrowserContext, baseURL: string, mark: string): Promise<{ club: Club; eventId: string; stageId: string }> {
  const club = await makeClub(mark, { plan: "free", planTermsApply: true });
  await prisma.organization.update({ where: { id: club.orgId }, data: { kind: "personal" } });
  const host = await prisma.user.findUniqueOrThrow({ where: { id: club.userId } });
  const course = await prisma.course.create({
    data: {
      organizationId: club.orgId,
      name: `${mark} Fairway Meadows`,
      pars: JSON.stringify(CARD_PARS),
      strokeIndex: JSON.stringify([7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14]),
      yards: JSON.stringify(new Array(18).fill(380)),
    },
    select: { id: true, name: true },
  });
  const { event, stages, players } = await makeEvent(club, "Sunday Match", {
    status: "live",
    stages: [{ type: "Round Robin", format: "Match Play", scoringBasis: "gross" }],
    players: 2,
    event: {
      shape: "match",
      format: "match",
      moneyMode: "none",
      course: course.name,
      courseId: course.id,
      customPars: "",
      customStrokeIndex: "",
      // Set up a few hours ago: the round still has most of its day.
      expiresAt: new Date(Date.now() + 20 * 60 * 60_000),
    },
  });
  const stageId = stages[0].id;
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId: course.id } });
  await prisma.stage.update({ where: { id: stageId }, data: { scoreInput: "gross-cards", courseId: course.id } });
  const group = await prisma.group.create({ data: { eventId: event.id, name: "A", position: 0 }, select: { id: true } });
  // The host plays in it, under their own address. Both scratch.
  await prisma.player.update({ where: { id: players[0].id }, data: { name: ANN, email: host.email, handicap: 0, groupId: group.id } });
  await prisma.player.update({ where: { id: players[1].id }, data: { name: BEA, handicap: 0, groupId: group.id } });
  const match = await prisma.match.create({
    data: {
      eventId: event.id,
      stageId,
      groupId: group.id,
      round: 1,
      playerAId: players[0].id,
      playerBId: players[1].id,
      holes: JSON.stringify([...AFTER_15].map((won) => (won === "." ? null : won))),
    },
    select: { id: true },
  });
  // Par on a hole won, one over on a hole lost, nothing on a hole not played.
  for (const slot of ["A", "B"] as const) {
    const strokes = [...AFTER_15].map((won, hole) => (won === "." ? null : CARD_PARS[hole] + (won === slot ? 0 : 1)));
    await prisma.matchScorecard.create({ data: { eventId: event.id, matchId: match.id, slot, strokes: JSON.stringify(strokes) } });
  }
  // $9 each into the round's own pot, as the set-up screen writes it.
  await prisma.skinsPot.create({
    data: {
      eventId: event.id,
      stageId,
      net: false,
      scope: "full",
      groupKey: "",
      buyInCents: 900,
      entrants: { create: players.map((p) => ({ playerId: p.id, confirmed: true })) },
    },
  });
  await signIn(context, baseURL, club, event.id);
  return { club, eventId: event.id, stageId };
}

/** The page the host stands on: the round's one screen, reached as a host reaches it. The state before any close, read off it. */
async function whereTheHostStands(page: Page, stageId: string): Promise<string> {
  await page.goto(`/dashboard?bust=${Date.now()}`);
  await expect(page.getByRole("heading", { level: 1, name: "The round" }), "PRECONDITION: the host is not shown the casual round's one screen").toBeVisible({ timeout: 30_000 });
  await expect(page.locator("[data-match-line]"), "PRECONDITION: the round's screen does not say the match was won 5 and 3").toContainText("5&3", { timeout: 20_000 });
  const money = page.locator('section[aria-label="The money"]');
  await expect(money, "PRECONDITION: the round's screen draws no money card, so the skins are not on this round").toBeVisible();
  const said = (await money.innerText()).replace(/\s+/g, " ").trim();
  console.log(`[before the close] ${new URL(page.url()).pathname} | the money card: ${said}`);
  expect(said, "BEFORE THE CLOSE three holes could still be played, and the round's screen already prints a handover").not.toMatch(/ pays [^\n]*\$\d/);
  const stage = await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { closedAt: true } });
  expect(stage.closedAt, "PRECONDITION: the round is already closed").toBeNull();
  return screenAddress(page.url(), page.url()) ?? "/entry";
}

const listed = (visits: Visit[]): string => visits.map((v) => `${v.address}${v.arrived && v.arrived !== v.address ? ` (-> ${v.arrived})` : ""}`).join(", ");

test.beforeEach(async ({}, testInfo) => {
  // A phone's walk, as `casual-round.spec.ts` is: a round at the course is kept on one. The search is the same at any size.
  test.skip(testInfo.project.name !== "phone", "a casual round is kept on a phone; one size answers the question");
});

test("a casual round stopped after 15 holes: some screen its host reaches by a link offers This round is finished", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(600_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "host");
  const mark = `zz-finish-casual-${testInfo.project.name}`;
  try {
    const { club, stageId } = await casualRoundStoppedAfter15(context, baseURL!, mark);
    const start = await whereTheHostStands(page, stageId);
    const { visits, notFollowed } = await walkFrom(page, context, "casual", start, club, { stopAtThePress: false });

    // The walk is only a "no" if it was a walk: the host's own page was read, it led somewhere, and every page opened drew.
    expect(visits[0]?.read, "the page the host stands on could not be read, so the walk says nothing").toBe(true);
    expect(visits.length, `the page the host stands on holds no link the walk could follow: ${listed(visits)}`).toBeGreaterThan(1);
    const unread = visits.filter((v) => !v.read);
    expect(
      unread.map((v) => `${v.address}: ${v.note}`),
      "THE WALK IS INCOMPLETE, NOT A VERDICT: these linked addresses could not be read, so a press on one of them would have been missed",
    ).toEqual([]);
    // The host is still the host at the end of it: a walk that lost its session would have read sign-in pages.
    await page.goto(`${start}${start.includes("?") ? "&" : "?"}bust=${Date.now()}`);
    await expect(page.getByRole("heading", { level: 1, name: "The round" }), "the host was no longer shown the round at the end of the walk, so the walk says nothing").toBeVisible({ timeout: 30_000 });

    const offering = visits.filter((v) => v.offers > 0);
    console.log(`[walk casual] VERDICT: ${offering.length ? `the press is offered on ${listed(offering)}` : "no linked screen offers the press"}`);
    expect(
      offering.map((v) => v.address),
      `NO SCREEN A CASUAL ROUND LINKS TO OFFERS "This round is finished". The host stood on ${start} with the match won 5 and 3 and $9 skins on the round; ` +
        `the walk followed every link it found, ${MAX_DEPTH} deep, and read ${visits.length} addresses: ${listed(visits)}. ` +
        `${notFollowed.length ? `Not followed (more than ${MAX_OF_ONE_PATH} spellings of one page, or past ${MAX_SCREENS} addresses): ${notFollowed.join(", ")}. ` : ""}` +
        "Two who stop early cannot end the round, so their skins are never worked out (QA 96.3).",
    ).not.toEqual([]);
    if (errors.length) console.log(`[walk casual] the pages threw: ${errors.join(" | ")}`);
  } finally {
    await dropClub(mark);
  }
});

test("CONTROL: the same search finds This round is finished on an ordinary tournament round, from the links of the organizer's own page", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(600_000);
  const mark = `zz-finish-control-${testInfo.project.name}`;
  try {
    const club = await makeClub(mark);
    const { event, stages, players } = await makeEvent(club, "Autumn Medal", {
      status: "live",
      stages: [{ format: "Stroke Play", scoringBasis: "gross" }],
      players: 2,
    });
    // A round with cards in is a round under way: the organizer is offered its close.
    for (const p of players) await returnCard(event.id, stages[0].id, p.id);
    await signIn(context, baseURL!, club, event.id);

    await page.goto(`/dashboard?bust=${Date.now()}`);
    await expect(page.locator("h1").first(), "PRECONDITION: the organizer's own page did not draw").toBeVisible({ timeout: 30_000 });
    const start = screenAddress(page.url(), page.url()) ?? "/dashboard";
    const { visits } = await walkFrom(page, context, "control", start, club, { stopAtThePress: true });
    const offering = visits.filter((v) => v.offers > 0);
    expect(
      offering.map((v) => v.address),
      `THE SEARCH CANNOT FIND THE PRESS WHERE IT IS: an organizer of a live stroke round with both cards in has "This round is finished", and the walk from ${start} ` +
        `did not see it on any of ${visits.length} addresses: ${listed(visits)}. Until this is green, the casual walk's "no press" proves nothing.`,
    ).not.toEqual([]);
    // It is the organizer's own round that offers it, and it is not yet ticked.
    const stage = await prisma.stage.findUniqueOrThrow({ where: { id: stages[0].id }, select: { closedAt: true } });
    expect(stage.closedAt, "the control's round was closed by a walk that presses nothing").toBeNull();
  } finally {
    await dropClub(mark);
  }
});

test("THE WAY ROUND: a casual host who types the event's Rounds and Score entry addresses is offered the press, it closes the round, and the skins are paid Ann +$3.00", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "host");
  const mark = `zz-finish-typed-${testInfo.project.name}`;
  try {
    const { stageId } = await casualRoundStoppedAfter15(context, baseURL!, mark);
    await whereTheHostStands(page, stageId);

    // What a host could type: the two screens an organizer closes a round on, and Score entry at this round.
    const typed = ["/stages", "/entry", `/entry?round=${stageId}`];
    const answers: Visit[] = [];
    let offeredAt = "";
    for (const address of typed) {
      const seen = await look(page, address, "typed by the host", 0);
      answers.push(seen);
      console.log(lineOf("typed", seen));
      if (seen.offers > 0) {
        offeredAt = address;
        break;
      }
    }
    const answered = answers.map((v) => `${v.address} answered ${v.status ?? "nothing"}${v.arrived && v.arrived !== v.address ? `, and sent the host to ${v.arrived}` : ""}, "${v.heading}", ${v.offers} press${v.note ? ` (${v.note})` : ""}`).join("; ");
    expect(
      offeredAt,
      `THERE IS NO WAY ROUND: a casual host who types the event's own addresses is not offered "This round is finished" either. ${answered}.`,
    ).not.toBe("");
    console.log(`[typed] the press is offered at ${offeredAt}`);

    // It is pressed, as the host would: the fold it is in is opened, the tick is pressed, and a question is answered yes.
    const tick = page.locator("label", { hasText: PRESS }).locator('input[type="checkbox"]').first();
    const fold = page.locator('[data-section="close-round"]').getByRole("button").first();
    if (!(await tick.isVisible()) && (await fold.count()) > 0) await openFold(fold);
    await expect(tick, `${offeredAt} holds the tick, and the host cannot bring it into view`).toBeVisible({ timeout: 20_000 });
    await live(tick, "This round is finished");
    // A casual round asks in its own words (UI/UX Lead, 2 Jan 2027); a tournament's are kept for the way round that reaches one.
    const ask = page.getByRole("group", { name: /^(Finish|Close) the round anyway\?$/ });
    const refusal = page.locator('p.form-error[role="alert"]');
    const isClosed = async (): Promise<boolean> => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { closedAt: true } })).closedAt !== null;
    const answer = async (): Promise<"closed" | "asked" | "refused" | ""> => ((await isClosed()) ? "closed" : (await ask.count()) > 0 ? "asked" : (await refusal.count()) > 0 ? "refused" : "");
    await tick.click();
    await expect.poll(answer, { timeout: 30_000, message: `the tick at ${offeredAt} was pressed and nothing answered: not closed, not asked, not refused` }).not.toBe("");
    if ((await answer()) === "asked") {
      console.log(`[typed] the press asked first: ${(await ask.innerText()).replace(/\s+/g, " ").trim()}`);
      await ask.getByRole("button", { name: /^(Finish|Close) anyway$/ }).click();
      await expect
        .poll(async () => ((await answer()) === "asked" ? "" : await answer()), { timeout: 30_000, message: "the question's yes was pressed and nothing answered" })
        .not.toBe("");
    }
    const ended = await answer();
    const words = ended === "refused" ? (await refusal.first().innerText()).replace(/\s+/g, " ").trim() : "";
    console.log(`[typed] the press at ${offeredAt} was answered: ${ended}${words ? `: ${words}` : ""}`);
    expect(ended, `THE WAY ROUND DOES NOT CLOSE THE ROUND: the host pressed "This round is finished" at ${offeredAt} and was told: ${words}`).toBe("closed");
    await expect(tick, "the round is closed, and the screen it was closed on does not show the tick ticked").toBeChecked({ timeout: 20_000 });

    // The skins, paid on the holes that were played: on the round's one screen, then in full.
    await page.goto(`/entry?bust=${Date.now()}`);
    const money = page.locator('section[aria-label="The money"]');
    await expect(money, "the closed round's screen draws no money card").toBeVisible({ timeout: 30_000 });
    console.log(`[after the close] /entry | the money card: ${(await money.innerText()).replace(/\s+/g, " ").trim()}`);
    await expect(money, "THE ROUND CLOSED AND THE SKINS WERE NOT PAID on the round's screen: $18.00 over fifteen skins is $1.20, so Bea pays Ann $3.00").toContainText(`${BEA} pays ${ANN} $3.00`, { timeout: 20_000 });
    await page.goto(`/group-games?bust=${Date.now()}`);
    const result = page.getByRole("region", { name: "Where the money ends up" });
    await expect(result, "the money in full draws no result for the closed round").toBeVisible({ timeout: 30_000 });
    await expect(result).toContainText(`${BEA} pays ${ANN} $3.00`);
    const positions = (await innerTextsOf(result.locator("[data-position]"))).map((p) => p.replace(/\s+/g, " ").trim()).sort();
    expect(positions, "where each player ends up: Ann 10 x $1.20 less $9.00, Bea 5 x $1.20 less $9.00").toEqual([`${ANN} +$3.00`, `${BEA} \u2212$3.00`].sort());
    if (errors.length) console.log(`[typed] the pages threw: ${errors.join(" | ")}`);
  } finally {
    await dropClub(mark);
  }
});
