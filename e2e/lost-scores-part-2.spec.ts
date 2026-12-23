import { createHmac } from "node:crypto";
import type { BrowserContext, Request } from "@playwright/test";
import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { signedInNow } from "../scripts/session-cookie.mjs";
import { live } from "./live";
import { ScoreEntryPage } from "./console/scoreEntry";
import { prisma, makeClub, dropClub, makeEvent, signInWith, dayIn, CARD_PARS, type Club } from "./rounds-fixture";

/**
 * LOST SCORES, PART 2: THE HARD CASES IN A BROWSER (Test Engineer, 22 Dec 2026). Written before the build, by somebody who
 * is not the builder. Each row is done as the person who would do it, on a real server, and the club's row is read back.
 * Four SERIOUS faults on the launch list:
 *
 *   D19-LATE-SAVE    Ailsa, on her own phone (`/me/match`): she gives the last hole to Edda by mistake and puts it right; the
 *                    mistake's save failed on the phone and reaches the club later, by hand (`arrivesLate`). Her last word
 *                    stands. STAY: after the committee signed the match off, nothing moves.
 *   D19-TAP-IN-SAVE  Ailsa again: hole 1 is Edda's; her tap giving it to herself reaches the club, and while it saves she gives
 *                    it back to Edda. Its answer lost, the club must still end with her last tap. CONTROL: the answer comes.
 *                    TOLD (B11): her 5 lands and its answer is lost, the secretary puts 4 at Score entry, her phone sends the
 *                    5 again: hole 1 reads "Changed" and the ruled sentence says her 5 is not on the card.
 *   D19-AFTER-CLEAR  The secretary on Score entry, a singles match with three holes in. A Clear whose answer is lost, or that
 *                    never reached the club, HOLDS the match: the old holes stay, nothing but Clear can be pressed, and the
 *                    ruled words say so; Clear again, "Match cleared.", and hole 4 alone. Answered first time: "Match
 *                    cleared." A reload with the Clear in doubt says what the club holds (B12).
 *   N-C2C            Club staff as their own people: a helper (an assistant's account) keeps two players' stroke cards, and
 *                    another keeps a Best Ball side's cards, a whole round each with no signal; the page is closed; with the
 *                    signal back the page is opened again, every hole is still there and said to be unsaved, and Save puts
 *                    each card at the club, whole. And finishing a round on the device that holds typing asks first (B10).
 *                    Run of 22 Dec on main: the stroke cards both came back, and that row was red by its own reading (it
 *                    looked at the "Not saved yet" line while a save was still out, when the line is not drawn). Of the
 *                    Best Ball cards only the first came back: a real loss, so that row is RED. The same loss without a
 *                    browser is `kept-side-cards-come-back.test.tsx`.
 *
 * THE GOLF RULING of 22 Dec (Golf Product Lead, `golf-ruling-lost-scores-part-2`) settles the words and the screens:
 *   Q1  the newest PRESS wins, never the newest arrival. Where the club holds the player's own newer press nothing is said
 *       and the hole reads Sent; where it holds somebody else's, the hole's chip reads "Changed" and the ruled sentence shows.
 *   Q2  a Clear is never guessed: until one is answered the match is held, and the ruled words say so.
 *   Q3  staff and team cards go by Save, never by themselves (main's ruling, confirmed); the `Not saved yet: …` line is main's.
 * Every ruled sentence is asserted WHOLE.
 *
 * Row titles: RED = wrong on main today, for the reason given; STAY or CONTROL = right on main, and must stay right.
 *
 * A late request is posted by hand, as `stale-match-save.spec.ts` says why. Service workers are blocked (a route does not see
 * what one handles). Not serial: a red row must not hide the rows after it. Its own club, four tournaments, invented people
 * and accounts, `@example.invalid`, marked `zz-lost-scores-2`, removed afterwards. Walked at phone and desktop size.
 */

test.use({ serviceWorkers: "block" });

const WALKED = ["phone", "desktop"];
/** Each worker adds its project and index, so one project's clean-up never takes another's rows. */
const MARK = "zz-lost-scores-2-walk";
const HOLES = 9;
const secret = process.env.AUTH_SECRET ?? "dev-secret";
const sign = (v: string) => `${v}.${createHmac("sha256", secret).update(v).digest("base64url")}`;

let club: Club | null = null;
const ids = {
  cup: "", cupMatch: "",
  singles: "", singlesRound: "", singlesMatch: "",
  medal: "", medalRound: "", bestBall: "", closeRound: "",
  ailsaMedal: "", ailsaRound: "", ailsaPlayer: "",
  users: [] as string[],
};
const cookies = { ailsa: "", helper: "", teamHelper: "" };
const people = { medal: [] as { id: string; name: string }[] };

test.beforeAll(async ({}, testInfo) => {
  if (!WALKED.includes(testInfo.project.name)) return;
  const key = `${MARK}-${testInfo.project.name}-${testInfo.workerIndex}`;
  await dropClub(key);
  club = await makeClub(key);
  const orgId = club.orgId;
  // The club's own day (CLAUDE.md, the club's clock): a round played today is the one a member's card and Score entry open.
  const zone = (await prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { timeZone: true } })).timeZone ?? "";
  const today = dayIn(zone);
  const eventOf = (name: string) =>
    prisma.event.create({
      data: {
        organizationId: orgId,
        name: `${key} ${name}`,
        status: "live",
        shape: "single",
        format: "match",
        dates: "",
        course: "Home",
        city: "",
        address: "",
        regDeadline: "",
        shareToken: `${key}-${name.replace(/\W+/g, "-")}-${Date.now()}`,
        customPars: JSON.stringify(new Array(18).fill(4)),
        customYards: JSON.stringify(new Array(18).fill(380)),
        customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
        scoreEntryBy: "players",
        scoreEntryWindow: "during",
      },
    });

  // A cup session kept by tapping who won each hole: Ailsa's own phone.
  const cup = await eventOf("Winter Cup");
  ids.cup = cup.id;
  const session = await prisma.stage.create({
    data: { eventId: cup.id, position: 0, type: "Team Session", format: "Four-Ball", description: "Sunday four-balls", scoringBasis: "gross", holes: HOLES, nine: "front", accessCode: "", lineupPublished: true },
  });
  const blues = await prisma.group.create({ data: { eventId: cup.id, name: "Blues", position: 0 } });
  const whites = await prisma.group.create({ data: { eventId: cup.id, name: "Whites", position: 1 } });
  const cupPlayer = (name: string, groupId: string, i: number) =>
    prisma.player.create({ data: { eventId: cup.id, groupId, name, email: `${key}-cup${i}@example.invalid`, status: "confirmed", seed: i + 1, handicap: 0 } });
  const a1 = await cupPlayer("Zz Ailsa", blues.id, 0);
  const a2 = await cupPlayer("Zz Bram", blues.id, 1);
  const b1 = await cupPlayer("Zz Edda", whites.id, 2);
  const b2 = await cupPlayer("Zz Finn", whites.id, 3);
  const carrier = await prisma.group.create({ data: { eventId: cup.id, name: "Four-Ball — session 0", position: 2, stageId: session.id, isCarrier: true } });
  const side = (name: string, flight: string, players: string[]) =>
    prisma.team.create({ data: { eventId: cup.id, stageId: session.id, name, clubGroupId: flight, members: { create: players.map((playerId, p) => ({ playerId, position: p })) } } });
  const sa = await side("Zz Ailsa & Zz Bram", blues.id, [a1.id, a2.id]);
  const sb = await side("Zz Edda & Zz Finn", whites.id, [b1.id, b2.id]);
  ids.cupMatch = (
    await prisma.match.create({
      data: { eventId: cup.id, stageId: session.id, groupId: carrier.id, round: 1, playerAId: "", playerBId: "", teamAId: sa.id, teamBId: sb.id, holes: JSON.stringify(new Array(HOLES).fill(null)) },
    })
  ).id;
  const ailsa = await prisma.user.create({ data: { email: a1.email, name: "Zz Ailsa", password: "x:unusable", emailVerifiedAt: new Date() } });
  ids.users.push(ailsa.id);
  await prisma.account.create({ data: { eventId: cup.id, email: a1.email, name: "Zz Ailsa", role: "player" } });
  cookies.ailsa = sign(signedInNow(ailsa.id));

  // Ailsa's own stroke card (`/me/card`) on a medal played today, with a second entry so the desk has a card to choose (B11).
  const ailsaDay = await makeEvent(club, "Ailsa Medal", {
    status: "live",
    stages: [{ scoringBasis: "gross", playedOn: today }],
    players: 0,
    event: { launchedAt: new Date(), scoreEntryBy: "players", scoreEntryWindow: "during" },
  });
  ids.ailsaMedal = ailsaDay.event.id;
  ids.ailsaRound = ailsaDay.stages[0].id;
  ids.ailsaPlayer = (
    await prisma.player.create({ data: { eventId: ailsaDay.event.id, name: "Zz Ailsa", email: a1.email, status: "confirmed", seed: 1, handicap: 0 } })
  ).id;
  await prisma.player.create({ data: { eventId: ailsaDay.event.id, name: "Zz Bram", email: `${key}-medal1@example.invalid`, status: "confirmed", seed: 2, handicap: 0 } });
  await prisma.account.create({ data: { eventId: ailsaDay.event.id, email: a1.email, name: "Zz Ailsa", role: "player" } });

  // A singles match on Score entry, kept by tapping who won each hole (gross match play's own answer).
  const singles = await eventOf("Singles Matchplay");
  ids.singles = singles.id;
  const rr = await prisma.stage.create({ data: { eventId: singles.id, position: 0, type: "Round Robin", format: "Match Play", description: "Group stage", scoringBasis: "gross", holes: HOLES } });
  ids.singlesRound = rr.id;
  const groupA = await prisma.group.create({ data: { eventId: singles.id, name: "Group A", position: 0 } });
  const single = (name: string, i: number) =>
    prisma.player.create({ data: { eventId: singles.id, groupId: groupA.id, name, email: `${key}-rr${i}@example.invalid`, status: "confirmed", seed: i + 1, handicap: 0 } });
  const ailsaRR = await single("Zz Ailsa", 0);
  const bramRR = await single("Zz Bram", 1);
  ids.singlesMatch = (
    await prisma.match.create({
      data: { eventId: singles.id, stageId: rr.id, groupId: groupA.id, round: 1, playerAId: ailsaRR.id, playerBId: bramRR.id, teamAId: "", teamBId: "", holes: JSON.stringify(new Array(HOLES).fill(null)) },
    })
  ).id;

  // A medal and a Best Ball round, for the club's staff.
  // The third round is played today and is the one B10 finishes; two entries' cards are in and approved, so the club's own
  // close check has a round that was played and nothing to ask about.
  const made = await makeEvent(club, "Winter Medal", { status: "live", stages: [{}, { format: "Best Ball" }, { playedOn: today }], players: 4 });
  ids.medal = made.event.id;
  ids.medalRound = made.stages[0].id;
  ids.bestBall = made.stages[1].id;
  ids.closeRound = made.stages[2].id;
  people.medal = made.players.map((p) => ({ id: p.id, name: p.name }));
  const [m1, m2, m3, m4] = made.players;
  for (const p of [m3, m4]) {
    await prisma.scorecard.create({
      data: { eventId: made.event.id, stageId: ids.closeRound, playerId: p.id, strokes: JSON.stringify(CARD_PARS.map((par) => par + 1)), status: "approved" },
    });
  }
  await prisma.team.create({ data: { eventId: made.event.id, stageId: ids.bestBall, name: "Zz Heron", seed: 1, members: { create: [m1, m2].map((p, position) => ({ playerId: p.id, position })) } } });
  await prisma.team.create({ data: { eventId: made.event.id, stageId: ids.bestBall, name: "Zz Plover", seed: 2, members: { create: [m3, m4].map((p, position) => ({ playerId: p.id, position })) } } });
  const staff = async (who: string, name: string) => {
    const email = `${key}-${who}@example.invalid`;
    const user = await prisma.user.create({ data: { email, name, password: "x:unusable", emailVerifiedAt: new Date() } });
    ids.users.push(user.id);
    await prisma.account.create({ data: { eventId: made.event.id, email, name, role: "assistant" } });
    return sign(signedInNow(user.id));
  };
  cookies.helper = await staff("helper", "Zz Corin Helper");
  cookies.teamHelper = await staff("teams", "Zz Tamsin Teamcard");
});

test.afterAll(async ({}, testInfo) => {
  if (!club) return;
  try {
    for (const id of [ids.cup, ids.singles, ids.medal, ids.ailsaMedal].filter(Boolean)) await prisma.event.deleteMany({ where: { id } });
    if (ids.users.length) await prisma.user.deleteMany({ where: { id: { in: ids.users } } });
  } finally {
    await dropClub(`${MARK}-${testInfo.project.name}-${testInfo.workerIndex}`);
  }
});

const walked = (project: string) => test.skip(!WALKED.includes(project), "walked at phone and desktop size");

/* ── Ailsa's own tap card ──────────────────────────────────────────────────────────────────────────────────────────── */

/** A match as the club holds it, a letter a hole and "-" for a blank: "A-B------". */
const holesOf = async (matchId: string) => {
  const row = await prisma.match.findUniqueOrThrow({ where: { id: matchId }, select: { holes: true } });
  return (JSON.parse(row.holes) as (string | null)[]).map((h) => h ?? "-").join("");
};
const cupHoles = () => holesOf(ids.cupMatch);
const putHoles = (matchId: string, holes: string, scoreStatus = "pending") =>
  prisma.match.update({
    where: { id: matchId },
    data: {
      holes: JSON.stringify(holes.padEnd(HOLES, "-").split("").map((h) => (h === "-" ? null : h))),
      resultOnly: "",
      forfeitedBy: "",
      scoreStatus,
      scoredAt: holes ? new Date() : null,
      confirmedById: null,
      confirmedBy: scoreStatus === "confirmed" ? "Zz Organizer" : "",
    },
  });

/** A match's hole save, and nothing else: its body starts with the match's id and a card. */
const isHoleSave = (matchId: string) => (req: Request) => req.method() === "POST" && (req.postData() ?? "").startsWith(`["${matchId}",[`);

type Save = { url: string; headers: Record<string, string>; body: string; answer: () => void; lose: () => void };

/**
 * Holds the first `count` hole saves of Ailsa's match. `stored`: the club runs the save at once, and only its answer is held.
 * Otherwise the request itself is held. Either way it stays out until the test calls `answer` or `lose`.
 */
async function holdSaves(page: Page, count: number, stored: boolean) {
  const held: Save[] = [];
  let taken = 0;
  const mine = isHoleSave(ids.cupMatch);
  await page.route("**/me/match**", async (route) => {
    const req = route.request();
    if (!mine(req)) return route.fallback();
    if (taken >= count) return route.fallback();
    taken += 1;
    const headers = await req.allHeaders();
    const response = stored ? await route.fetch() : null;
    const answered = await new Promise<boolean>((resolve) => {
      held.push({ url: req.url(), headers, body: req.postData() ?? "", answer: () => resolve(true), lose: () => resolve(false) });
    });
    if (!answered) return route.abort("internetdisconnected").catch(() => undefined);
    return (response ? route.fulfill({ response }) : route.continue()).catch(() => undefined);
  });
  return async (n: number) => {
    await expect.poll(() => held.length, { timeout: 30_000, message: `save ${n} never left the phone: this step did not run` }).toBeGreaterThanOrEqual(n);
    return held[n - 1];
  };
}

/** The old request, as it was sent, less what the request context sets itself. */
async function arrivesLate(page: Page, save: Save) {
  const headers = Object.fromEntries(Object.entries(save.headers).filter(([k]) => !["host", "content-length", "cookie", "connection"].includes(k.toLowerCase())));
  const res = await page.request.post(save.url, { headers, data: save.body });
  expect(res.status(), "CONTROL: the late save did not reach the action").toBe(200);
}

const strip = (page: Page, hole: number) => page.getByRole("button", { name: new RegExp(`^Hole ${hole},`) });
async function tap(page: Page, hole: number, winner: "Zz Ailsa" | "Zz Edda") {
  const group = page.getByRole("group", { name: `Who won hole ${hole}`, exact: true });
  // The hole's buttons may still be open from the tap before (the same hole, pressed again): open them only if they are not.
  if (!(await group.isVisible())) await strip(page, hole).click();
  await group.getByRole("button", { name: new RegExp(`^Hole ${hole} to .*${winner}`) }).click();
  await expect(strip(page, hole), `CONTROL: the tap on hole ${hole} was not taken`).toHaveAccessibleName(new RegExp(`won by .*${winner}`));
}
const saysSent = (page: Page, hole: number) => expect(strip(page, hole), `hole ${hole} is never called Sent`).toHaveAccessibleName(/, sent$/, { timeout: 45_000 });
/**
 * The words of the ruling's Q1 belong to a hole the club holds from SOMEBODY ELSE's press: every form of them says "is not
 * on the card" (a score, a pick-up, a blank, a tapped hole). Called only after a positive wait on the same page.
 */
const ownPressSaysNothing = async (page: Page) => {
  await expect(page.getByText("is not on the card"), "she is told a figure of hers is not on the card, and the club holds her own newer press").toHaveCount(0);
  await expect(page.getByText("changed at the club or on another phone"), "her own newer press is called a change at the club").toHaveCount(0);
};
/** The phone has nothing of this match waiting to go. */
const nothingWaiting = (page: Page) =>
  expect
    .poll(() => page.evaluate((id) => Object.keys(window.localStorage).some((k) => k.startsWith("tourneyhq:pending-card:") && k.endsWith(`:match-a:${id}`)), ids.cupMatch), {
      timeout: 45_000,
      message: "CONTROL: the phone still has a copy waiting to go",
    })
    .toBe(false);

const errors: string[] = [];
/** A save the test lost is the step's own doing. */
const noOtherErrors = () => expect(errors.filter((e) => !/Load failed|Failed to fetch|NetworkError/.test(e))).toEqual([]);

async function openHerCard(page: Page, baseURL: string, holes: string) {
  errors.length = 0;
  await putHoles(ids.cupMatch, holes);
  watchPageErrors(page, errors, "Ailsa");
  await page.context().clearCookies();
  await signInWith(page.context(), baseURL, cookies.ailsa, ids.cup);
  await page.goto(`/me/match?m=${encodeURIComponent(ids.cupMatch)}&bust=${Date.now()}`);
  await expect(strip(page, 1)).toBeVisible({ timeout: 30_000 });
}

/** She gives the last hole to Edda by mistake and puts it back. The mistake's save failed on the phone, and is returned. */
async function lastHolePutRight(page: Page, baseURL: string) {
  await openHerCard(page, baseURL, "HHHHHHHHA");
  const out = await holdSaves(page, 1, false);
  await tap(page, HOLES, "Zz Edda");
  const mistake = await out(1);
  await tap(page, HOLES, "Zz Ailsa");
  mistake.lose();
  await saysSent(page, HOLES);
  await nothingWaiting(page);
  expect(await cupHoles(), "CONTROL: the club has the last hole as she left it").toBe("HHHHHHHHA");
  return mistake;
}

test.describe("D19-LATE-SAVE: a delayed save never lands on top of a newer one", () => {
  test("RED: the save of a mistake on the last hole reaches the club after she put it right: her last word stands", async ({ page, baseURL }, testInfo) => {
    walked(testInfo.project.name);
    test.setTimeout(150_000);
    const mistake = await lastHolePutRight(page, baseURL!);
    await arrivesLate(page, mistake);
    expect(await cupHoles(), "the delayed save took the last hole, and the match, from the side that won it").toBe("HHHHHHHHA");
    // The ruling's Q1: the club holds her own newer press, so nothing is said. The hole reads Sent first (the page's own
    // word, a positive wait), and only then is the absence of the sentence read.
    await saysSent(page, HOLES);
    await ownPressSaysNothing(page);
    noOtherErrors();
  });

  test("STAY: the same save reaches the club after the committee signed the match off: nothing moves", async ({ page, baseURL }, testInfo) => {
    walked(testInfo.project.name);
    test.setTimeout(150_000);
    const mistake = await lastHolePutRight(page, baseURL!);
    await putHoles(ids.cupMatch, "HHHHHHHHA", "confirmed");
    await arrivesLate(page, mistake);
    expect(await cupHoles()).toBe("HHHHHHHHA");
    const { scoreStatus } = await prisma.match.findUniqueOrThrow({ where: { id: ids.cupMatch }, select: { scoreStatus: true } });
    expect(scoreStatus, "the late save undid the sign-off").toBe("confirmed");
    noOtherErrors();
  });
});

/* ── Score entry's stroke card, as the desk uses it ───────────────────────────────────────────────────────────────────── */

const deskHole = (page: Page, i: number) => page.getByLabel(`Hole ${i + 1}, par ${CARD_PARS[i]}`, { exact: true });
async function pickPlayer(page: Page, who: { name: string }) {
  const picker = page.getByLabel("Player", { exact: true });
  const value = await picker.locator("option", { hasText: who.name }).first().getAttribute("value");
  await live(picker, "the player picker");
  await picker.selectOption(value!);
  const full = page.getByRole("button", { name: "Full card" });
  if (await full.count()) await full.click();
  await expect(deskHole(page, 0), `${who.name}'s card is not open`).toBeVisible({ timeout: 20_000 });
}

/* ── Q1 told: the club holds somebody else's press (B11) ───────────────────────────────────────────────────────────────── */

/** The ruling's words for a score (Q1, "A score"), whole: hole 1, the club's 4, her 5. */
const HOLE_1_CHANGED = "Hole 1 is 4, changed at the club or on another phone. Your 5 is not on the card. If 5 is right, enter it again.";

test.describe("D19-LATE-SAVE, told: the club holds a newer press from somebody else", () => {
  test("RED: Ailsa's 5 on hole 1 reaches the club and its answer is lost; the secretary puts 4 at Score entry; Ailsa's phone sends the 5 again: hole 1 reads Changed, the sentence says her 5 is not on the card, and the 4 stands", async ({ page, browser, baseURL }, testInfo) => {
    walked(testInfo.project.name);
    test.setTimeout(240_000);
    expect(CARD_PARS[0], "CONTROL: hole 1 is not the par 4 the ruled sentence is worked for").toBe(4);
    await prisma.scorecard.deleteMany({ where: { stageId: ids.ailsaRound } });
    const clubHole1 = async () => {
      const row = await prisma.scorecard.findFirst({ where: { stageId: ids.ailsaRound, playerId: ids.ailsaPlayer }, select: { strokes: true } });
      return row ? ((JSON.parse(row.strokes) as (number | null)[])[0] ?? null) : null;
    };
    errors.length = 0;
    watchPageErrors(page, errors, "Ailsa");
    await page.context().clearCookies();
    await signInWith(page.context(), baseURL!, cookies.ailsa, ids.ailsaMedal);

    // Her saves, from the press on: the first reaches the club and its answer is lost; every one after waits at the gate
    // until the secretary's 4 is at the club, and then goes as it would (a route's delay, not a clock).
    let armed = false;
    let sends = 0;
    let resent = 0;
    let openGate = () => {};
    const gate = new Promise<void>((go) => (openGate = go));
    await page.route("**/me/card**", async (route) => {
      if (!armed || route.request().method() !== "POST") return route.fallback();
      sends += 1;
      if (sends === 1) {
        await route.fetch();
        return route.abort("internetdisconnected").catch(() => undefined);
      }
      await gate;
      const response = await route.fetch();
      await route.fulfill({ response }).catch(() => undefined);
      resent += 1;
    });

    await page.goto(`/me/card?bust=${Date.now()}`);
    const five = page.getByRole("group", { name: "Score for hole 1", exact: true }).getByRole("button", { name: /^5\s*\D/ });
    await expect(five, "Ailsa's card is not on the 1st with its pad live").toBeEnabled({ timeout: 30_000 });
    await live(five, "the 5 on hole 1");
    armed = true;
    await five.click();
    await expect.poll(clubHole1, { timeout: 30_000, message: "CONTROL: her 5 never reached the club" }).toBe(5);

    // The secretary, at her desk, puts hole 1 to 4.
    const desk = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    const deskErrors: string[] = [];
    try {
      await signInWith(desk, baseURL!, club!.session, ids.ailsaMedal);
      const deskPage = await desk.newPage();
      watchPageErrors(deskPage, deskErrors, "the secretary");
      await new ScoreEntryPage(deskPage).open(ids.ailsaRound);
      await pickPlayer(deskPage, { name: "Zz Ailsa" });
      await expect(deskHole(deskPage, 0), "CONTROL: the desk does not show the 5 the club holds").toHaveValue("5", { timeout: 20_000 });
      await deskHole(deskPage, 0).fill("4");
      await deskPage.getByRole("button", { name: /^Save scorecard/ }).click();
      await expect.poll(clubHole1, { timeout: 30_000, message: "CONTROL: the secretary's 4 never reached the club" }).toBe(4);
    } finally {
      await desk.close();
    }
    expect(deskErrors.filter((e) => !/Load failed|Failed to fetch|NetworkError/.test(e))).toEqual([]);

    // Her phone sends the 5 again, by itself, as it does with an unanswered save.
    openGate();
    await expect.poll(() => resent, { timeout: 60_000, message: "her phone never sent the 5 again: this step did not run" }).toBeGreaterThanOrEqual(1);
    await expect(page.getByText(HOLE_1_CHANGED).first(), "her phone does not say, in the ruled words, that her 5 is not on the card").toBeVisible({ timeout: 45_000 });
    await expect(page.getByRole("button", { name: /^Hole 1,/ }), "hole 1's chip does not read Changed").toHaveAccessibleName(/, changed$/);
    expect(await clubHole1(), "the 5 sent again went over the secretary's newer 4").toBe(4);
    // Told, not asked: nothing here is hers to choose (the ruling's Q1, rule b2).
    await expect(page.getByRole("alertdialog"), "she was asked to choose, and the club holds a newer press than hers").toHaveCount(0);
    noOtherErrors();
  });
});

test.describe("D19-TAP-IN-SAVE: a tap made while a hole is saving is kept", () => {
  for (const heard of [false, true]) {
    const title = heard
      ? "CONTROL: hole 1 is Edda's; Ailsa's tap giving it to herself is answered; she gives it back to Edda as it saves: Edda's"
      : "RED: hole 1 is Edda's; Ailsa's tap giving it to herself reaches the club and its answer is lost; the tap she made while it saved, back to Edda, is at the club";
    test(title, async ({ page, baseURL }, testInfo) => {
      walked(testInfo.project.name);
      test.setTimeout(150_000);
      await openHerCard(page, baseURL!, "B");
      const out = await holdSaves(page, 1, true);
      await tap(page, 1, "Zz Ailsa");
      const first = await out(1);
      expect(await cupHoles(), "CONTROL: the club ran her first tap").toBe("A--------");
      // While that save is out: hole 1 back to Edda, as it was.
      await tap(page, 1, "Zz Edda");
      if (heard) first.answer();
      else first.lose();
      await expect
        .poll(cupHoles, { timeout: 45_000, message: "the tap she made while hole 1 was saving is not at the club" })
        .toBe("B--------");
      await expect(strip(page, 1), "her screen does not show her last tap").toHaveAccessibleName(/won by .*Zz Edda/);
      // Her own newer press is what the club holds: Sent, and nothing said (the ruling's Q1, rows 11 and 12).
      await saysSent(page, 1);
      await ownPressSaysNothing(page);
      noOtherErrors();
    });
  }
});

/* ── The secretary's Clear on Score entry ──────────────────────────────────────────────────────────────────────────── */

type ClearLine = "answered" | "stored, answer lost" | "never reached the club";

/** The ruling's words (Q2), whole. */
const CLEAR_NOT_CONFIRMED = "Clear not confirmed: the club did not answer, so this match may or may not be cleared. Press Clear again.";
const MATCH_CLEARED = "Match cleared.";
const CLEAR_DID_NOT_REACH = "Clear did not reach the club. These are the holes it holds. Press Clear to clear them.";

const singlesHoles = () => holesOf(ids.singlesMatch);
/**
 * A Clear of the singles match. Main sends the match alone; the ruling's Clear carries its press after it (an object), so
 * both are a Clear. A hole save sends a card (`[`) and is not.
 */
const isClear = (req: Request) => {
  if (req.method() !== "POST") return false;
  const body = req.postData() ?? "";
  return body === `["${ids.singlesMatch}"]` || body.startsWith(`["${ids.singlesMatch}",{`);
};
const clearButton = (page: Page) => page.getByRole("button", { name: "Clear", exact: true });
const hole4ToAilsa = (page: Page) => page.getByRole("button", { name: "Hole 4 to Zz Ailsa", exact: true });
const hole3Halved = (page: Page) => page.getByRole("button", { name: "Hole 3 halved", exact: true });
/** Every hole button of the match: "Hole 4 to Zz Ailsa", "Hole 3 halved". */
const holeButtons = (page: Page) => page.getByRole("button", { name: /^Hole \d+ (to Zz (Ailsa|Bram)|halved)$/ });

/**
 * The secretary opens the singles match with holes 1 to 3 in ("ABH") and presses Clear. Only that FIRST Clear meets the line
 * given (held at the network by a route: answered, run and its answer lost, or lost on the way); every Clear after it is
 * answered as usual. Returns once the first Clear has settled at the network, with the club's holes checked.
 */
async function secretaryClears(page: Page, context: BrowserContext, baseURL: string, line: ClearLine) {
  await putHoles(ids.singlesMatch, "ABH");
  await context.clearCookies();
  await signInWith(context, baseURL, club!.session, ids.singles);
  const clears = { sent: 0, settled: 0 };
  await page.route("**/entry**", async (route) => {
    const req = route.request();
    if (!isClear(req)) return route.fallback();
    clears.sent += 1;
    if (clears.sent > 1 || line === "answered") {
      await route.fallback();
      clears.settled += 1;
      return;
    }
    if (line === "stored, answer lost") await route.fetch(); // the club runs it, and its answer goes no further
    await route.abort("connectionfailed").catch(() => undefined);
    clears.settled += 1;
  });
  await new ScoreEntryPage(page).open(ids.singlesRound);
  await expect(hole3Halved(page), "the card does not open on the club's three holes").toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  await live(hole4ToAilsa(page), "hole 4's button");

  const answered = line === "answered" ? page.waitForResponse((r) => isClear(r.request()), { timeout: 30_000 }) : null;
  await clearButton(page).click();
  await expect.poll(() => clears.settled, { timeout: 30_000, message: "Clear's request never left the page: this step did not run" }).toBeGreaterThanOrEqual(1);
  if (answered) await answered;
  const cleared = line !== "never reached the club";
  expect(await singlesHoles(), cleared ? "CONTROL: the club did not run the Clear" : "CONTROL: a Clear that never arrived cleared the match").toBe(cleared ? "---------" : "ABH------");
}

/** Clear pressed again, and its whole answer waited for. */
async function clearAgain(page: Page) {
  const answered = page.waitForResponse((r) => isClear(r.request()), { timeout: 30_000 });
  await clearButton(page).click();
  await answered;
}

/** Hole 4 to Ailsa, and that save's whole answer. Returns the club's holes then. */
async function tapHole4(page: Page): Promise<string> {
  const answered = page.waitForResponse((r) => isHoleSave(ids.singlesMatch)(r.request()), { timeout: 30_000 });
  await hole4ToAilsa(page).click();
  await answered;
  return singlesHoles();
}

/** The match held (Q2): the ruled words first (a positive wait), then the old holes kept, none pressable, and Clear open. */
async function matchIsHeld(page: Page) {
  await expect(page.getByText(CLEAR_NOT_CONFIRMED).first(), "the Clear in doubt is not said in the ruled words").toBeVisible({ timeout: 20_000 });
  await expect(hole3Halved(page), "the old holes are not kept on the screen while the Clear is in doubt").toHaveAttribute("aria-pressed", "true");
  const holes = holeButtons(page);
  const n = await holes.count();
  expect(n, "CONTROL: the match's hole buttons are not on the screen").toBeGreaterThan(0);
  for (let i = 0; i < n; i++) await expect(holes.nth(i), "a hole can be pressed while the Clear is in doubt").toBeDisabled();
  await expect(clearButton(page), "Clear cannot be pressed again while it is in doubt").toBeEnabled();
}

/** The match cleared and said so: the ruled words first, then a blank card that can be pressed. */
async function matchIsCleared(page: Page) {
  await expect(page.getByText(MATCH_CLEARED).first(), "the cleared match is not said in the ruled words").toBeVisible({ timeout: 20_000 });
  await expect(hole3Halved(page), "the cleared holes are still on the screen").toHaveAttribute("aria-pressed", "false");
  await expect(hole4ToAilsa(page), "the cleared card cannot be pressed").toBeEnabled();
  await expect(page.getByText(CLEAR_NOT_CONFIRMED), "the Clear is still said to be in doubt").toHaveCount(0);
}

/**
 * Before a reload: the page has taken in the lost Clear and said something about it, in main's words or the ruling's
 * (either is the page's own condition), so the reload is not a race with the page's own catch.
 */
async function tookInTheLostClear(page: Page) {
  await expect(page.getByText(/Clear not confirmed|Not saved/).first(), "the page never took in the lost Clear").toBeVisible({ timeout: 20_000 });
}

const noSecretaryErrors = (errs: string[]) => expect(errs.filter((e) => !/Load failed|Failed to fetch|NetworkError/.test(e))).toEqual([]);

test.describe("D19-AFTER-CLEAR: a Clear is never guessed", () => {
  // B5 and B7: until a Clear is answered the match is held; Clear again settles it, whether or not the first had landed.
  const held: { line: ClearLine; title: string }[] = [
    {
      line: "stored, answer lost",
      title: "RED: the club clears the match and the answer is lost: the match is held, its old holes kept and none pressable, in the ruled words; Clear again, “Match cleared.”, and hole 4 alone",
    },
    {
      line: "never reached the club",
      title: "RED: the Clear never reached the club: the match is held the same way; Clear again clears it, “Match cleared.”, and hole 4 alone",
    },
  ];
  for (const row of held) {
    test(row.title, async ({ page, context, baseURL }, testInfo) => {
      walked(testInfo.project.name);
      test.setTimeout(150_000);
      const errs: string[] = [];
      watchPageErrors(page, errs, "the secretary");
      await secretaryClears(page, context, baseURL!, row.line);
      await matchIsHeld(page);
      await clearAgain(page);
      await matchIsCleared(page);
      expect(await singlesHoles(), "Clear again did not clear the match").toBe("---------");
      expect(await tapHole4(page), "the tap after Clear again is not hole 4 alone").toBe("---A-----");
      noSecretaryErrors(errs);
    });
  }

  // B6: answered first time, and said so ("Match cleared.", never the bare "Saved").
  test("RED: the Clear is answered first time: “Match cleared.”, a blank card, and hole 4 alone", async ({ page, context, baseURL }, testInfo) => {
    walked(testInfo.project.name);
    test.setTimeout(150_000);
    const errs: string[] = [];
    watchPageErrors(page, errs, "the secretary");
    await secretaryClears(page, context, baseURL!, "answered");
    await matchIsCleared(page);
    expect(await tapHole4(page), "the answered Clear came back").toBe("---A-----");
    noSecretaryErrors(errs);
  });

  // B12: the Clear in doubt is kept on the device, so a reload says what the club holds.
  test("RED: the club clears the match and the answer is lost; the page is loaded again: “Match cleared.” and a blank card", async ({ page, context, baseURL }, testInfo) => {
    walked(testInfo.project.name);
    test.setTimeout(150_000);
    const errs: string[] = [];
    watchPageErrors(page, errs, "the secretary");
    await secretaryClears(page, context, baseURL!, "stored, answer lost");
    await tookInTheLostClear(page);
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Score entry" })).toBeVisible({ timeout: 30_000 });
    await matchIsCleared(page);
    expect(await singlesHoles()).toBe("---------");
    noSecretaryErrors(errs);
  });

  test("RED: the Clear never reached the club; the page is loaded again: the ruled words, and the club's holes, pressable", async ({ page, context, baseURL }, testInfo) => {
    walked(testInfo.project.name);
    test.setTimeout(150_000);
    const errs: string[] = [];
    watchPageErrors(page, errs, "the secretary");
    await secretaryClears(page, context, baseURL!, "never reached the club");
    await tookInTheLostClear(page);
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Score entry" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(CLEAR_DID_NOT_REACH).first(), "the Clear that never reached the club is not said in the ruled words").toBeVisible({ timeout: 20_000 });
    await expect(hole3Halved(page), "the holes the club holds are not on the card").toHaveAttribute("aria-pressed", "true");
    await expect(hole3Halved(page), "the club's holes cannot be pressed").toBeEnabled();
    await expect(hole4ToAilsa(page), "the club's card cannot be pressed").toBeEnabled();
    await expect(page.getByText(CLEAR_NOT_CONFIRMED), "after a reload the club's answer is known, and the Clear is still said to be in doubt").toHaveCount(0);
    expect(await singlesHoles()).toBe("ABH------");
    noSecretaryErrors(errs);
  });
});

/* ── N-C2C: club staff keep cards with no signal ───────────────────────────────────────────────────────────────────── */

const typedFor = (n: number) => CARD_PARS.map((par, i) => par + ((i + n) % 3 === 0 ? 1 : 0));
const strokesOf = async (table: "scorecard" | "teamScorecard", stageId: string, playerId: string) => {
  const rows =
    table === "scorecard"
      ? await prisma.scorecard.findMany({ where: { stageId, playerId }, select: { strokes: true } })
      : await prisma.teamScorecard.findMany({ where: { stageId, playerId }, select: { strokes: true } });
  return rows.map((r) => JSON.parse(r.strokes) as (number | null)[]);
};

test.describe("N-C2C: staff and team cards keep every score with no signal", () => {
  test("CONTROL (by Save): a helper keeps two players' whole cards with no signal, closes the page, and with the signal back every hole reaches the club once", async ({ browser, baseURL }, testInfo) => {
    walked(testInfo.project.name);
    test.setTimeout(240_000);
    const [p1, p2] = people.medal;
    await prisma.scorecard.deleteMany({ where: { stageId: ids.medalRound, playerId: { in: [p1.id, p2.id] } } });
    const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
    const errs: string[] = [];
    try {
      await signInWith(context, baseURL!, cookies.helper, ids.medal);
      // Main's words, confirmed by the ruling's Q3 (`notSavedWords`), whole: each card's name and its hole count.
      const waiting = `Not saved yet: ${p1.name} (18 holes), ${p2.name} (18 holes). Kept on this device only. Press Save scorecard.`;

      let page = await context.newPage();
      watchPageErrors(page, errs, "the helper");
      await new ScoreEntryPage(page).open(ids.medalRound);
      await context.setOffline(true);
      for (const [n, who] of [p1, p2].entries()) {
        await pickPlayer(page, who);
        for (const [i, s] of typedFor(n).entries()) await deskHole(page, i).fill(String(s));
        await page.getByRole("button", { name: /^Save scorecard/ }).click();
        await expect(page.locator("[data-not-saved]"), `${who.name}'s card is not said to be unsaved`).toContainText(who.name, { timeout: 20_000 });
      }
      await expect(page.locator("[data-not-saved]"), "the line under the card does not say, in main's words, what is waiting").toContainText(waiting);
      expect(await strokesOf("scorecard", ids.medalRound, p1.id), "CONTROL: a card reached the club with no signal").toEqual([]);
      // The app is closed with no signal, and opened again once it is back.
      await page.close();
      await context.setOffline(false);
      page = await context.newPage();
      watchPageErrors(page, errs, "the helper, again");
      await new ScoreEntryPage(page).open(ids.medalRound);
      const notSaved = page.locator("[data-not-saved]");
      const save = page.getByRole("button", { name: /^Save scorecard/ });
      // Opened again with the signal back, before any Save: the same words, for both cards.
      await expect(notSaved, "opened again, the line under the card does not say what is waiting").toContainText(waiting, { timeout: 20_000 });
      for (const [n, who] of [p1, p2].entries()) {
        await pickPlayer(page, who);
        for (const [i, s] of typedFor(n).entries()) await expect(deskHole(page, i), `${who.name}'s hole ${i + 1} was lost when the page closed`).toHaveValue(String(s));
        // The "Not saved yet" line is not drawn while a save is out, so it is read only when Save can be pressed again.
        await expect(save, "the save before this one never ended").toBeEnabled({ timeout: 30_000 });
        await expect(notSaved, `${who.name}'s card is not said to be unsaved before it is saved`).toContainText(who.name, { timeout: 20_000 });
        await save.click();
        await expect
          .poll(() => strokesOf("scorecard", ids.medalRound, who.id), { timeout: 30_000, message: `${who.name}'s card did not reach the club whole, once` })
          .toEqual([typedFor(n)]);
        await expect(save, `${who.name}'s card is at the club and its save never ended`).toBeEnabled({ timeout: 30_000 });
        await expect(notSaved.filter({ hasText: who.name }), `${who.name}'s card is at the club and is still said to be unsaved`).toHaveCount(0, { timeout: 20_000 });
      }
      await expect(notSaved, "everything is at the club and the screen still says it is not").toHaveCount(0, { timeout: 20_000 });
      expect(errs.filter((e) => !/Load failed|Failed to fetch|NetworkError|ERR_INTERNET_DISCONNECTED/.test(e))).toEqual([]);
    } finally {
      await context.close();
    }
  });

  // Main puts only the first kept card back, and takes the others off the device: they are blank, and nobody is told.
  test("RED: a second helper keeps a Best Ball card for each side with no signal, closes the page, and with the signal back both are still there and reach the club once", async ({ browser, baseURL }, testInfo) => {
    walked(testInfo.project.name);
    test.setTimeout(240_000);
    const [m1, , m3] = people.medal;
    await prisma.teamScorecard.deleteMany({ where: { stageId: ids.bestBall } });
    const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
    const errs: string[] = [];
    try {
      await signInWith(context, baseURL!, cookies.teamHelper, ids.medal);
      const hole = (page: Page, who: string, i: number) => page.getByLabel(`${who}, hole ${i + 1}, par ${CARD_PARS[i]}`, { exact: true });
      const sideSave = (page: Page, side: string) =>
        page.locator(".card", { has: page.getByRole("button", { name: /Save card/ }) }).filter({ hasText: side }).first().getByRole("button", { name: /Save card/ }).first();
      const openCards = async (page: Page) => {
        await new ScoreEntryPage(page).open(ids.bestBall);
        const full = page.getByRole("button", { name: "Full card" });
        await expect(full.or(hole(page, m1.name, 0)).first(), "Score entry has not drawn the Best Ball cards").toBeVisible({ timeout: 30_000 });
        if (await full.count()) await full.click();
        await expect(hole(page, m1.name, 0)).toBeVisible({ timeout: 20_000 });
      };
      const cards = [
        { who: m1, side: "Zz Heron", n: 0 },
        { who: m3, side: "Zz Plover", n: 1 },
      ];

      let page = await context.newPage();
      watchPageErrors(page, errs, "the team helper");
      await openCards(page);
      await context.setOffline(true);
      for (const { who, side, n } of cards) {
        for (const [i, s] of typedFor(n).entries()) await hole(page, who.name, i).fill(String(s));
        await sideSave(page, side).click();
      }
      // Main's words, confirmed by the ruling's Q3, whole: the card view's own press.
      const waiting = `Not saved yet: ${m1.name} (18 holes), ${m3.name} (18 holes). Kept on this device only. Press Save card.`;
      await expect(page.locator("[data-not-saved]").first(), "the cards kept with no signal are not said, in main's words, to be unsaved").toContainText(waiting, { timeout: 20_000 });
      expect(await strokesOf("teamScorecard", ids.bestBall, m1.id), "CONTROL: a card reached the club with no signal").toEqual([]);
      await page.close();
      await context.setOffline(false);
      page = await context.newPage();
      watchPageErrors(page, errs, "the team helper, again");
      await openCards(page);
      for (const { who, n } of cards) {
        for (const [i, s] of typedFor(n).entries()) await expect(hole(page, who.name, i), `${who.name}'s hole ${i + 1} was lost when the page closed`).toHaveValue(String(s));
      }
      await expect(page.locator("[data-not-saved]").first(), "opened again, the kept cards are not said to be unsaved").toContainText(waiting);
      for (const { who, side, n } of cards) {
        // The button reads "Saving…" while a save is out, and the "Not saved yet" line is not drawn: "Save card" is a save ended.
        await expect(sideSave(page, side), "the save before this one never ended").toBeEnabled({ timeout: 30_000 });
        await sideSave(page, side).click();
        await expect
          .poll(() => strokesOf("teamScorecard", ids.bestBall, who.id), { timeout: 30_000, message: `${who.name}'s card did not reach the club whole, once` })
          .toEqual([typedFor(n)]);
        await expect(sideSave(page, side), `${who.name}'s card is at the club and its save never ended`).toBeEnabled({ timeout: 30_000 });
      }
      await expect(page.locator("[data-not-saved]"), "everything is at the club and the screen still says it is not").toHaveCount(0, { timeout: 20_000 });
      expect(errs.filter((e) => !/Load failed|Failed to fetch|NetworkError|ERR_INTERNET_DISCONNECTED/.test(e))).toEqual([]);
    } finally {
      await context.close();
    }
  });
});

/* ── B10: finishing a round on the device that holds unsaved typing ─────────────────────────────────────────────────────── */

/** A whole sentence to find on the page, letter for letter, an apostrophe straight or curly. */
const wordForWord = (sentence: string) =>
  new RegExp(sentence.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/'/g, "['’]"));

test.describe("N-C2C, finishing the round: the device that holds unsaved typing asks first", () => {
  test("RED: a helper has typed two players' cards and not saved them, and ticks “This round is finished” on the same device: asked first; Go to Score entry keeps them; Finish without them finishes the round, and the typing is said once when the card is opened again", async ({ browser, baseURL }, testInfo) => {
    walked(testInfo.project.name);
    test.setTimeout(240_000);
    const [p1, p2] = people.medal;
    await prisma.scorecard.deleteMany({ where: { stageId: ids.closeRound, playerId: { in: [p1.id, p2.id] } } });
    await prisma.stage.update({ where: { id: ids.closeRound }, data: { closedAt: null } });
    const closedAt = async () => (await prisma.stage.findUniqueOrThrow({ where: { id: ids.closeRound }, select: { closedAt: true } })).closedAt;
    // Three holes each, typed and never saved.
    const typed = [typedFor(0).slice(0, 3), typedFor(1).slice(0, 3)];
    const waiting = `Not saved yet: ${p1.name} (3 holes), ${p2.name} (3 holes). Kept on this device only. Press Save scorecard.`;
    // The ruling's words (Q3, row B10), whole. The app writes its apostrophes curly or straight: either is the same word.
    const ask = wordForWord(`${p1.name}'s and ${p2.name}'s cards have scores typed on this device and not saved. Save them on Score entry first, or finish the round without them.`);
    const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
    const errs: string[] = [];
    try {
      await signInWith(context, baseURL!, cookies.helper, ids.medal);
      const page = await context.newPage();
      watchPageErrors(page, errs, "the helper");
      const screen = new ScoreEntryPage(page);
      await screen.open(ids.closeRound);
      for (const [n, who] of [p1, p2].entries()) {
        await pickPlayer(page, who);
        for (const [i, s] of typed[n].entries()) await deskHole(page, i).fill(String(s));
      }
      const notSaved = page.locator("[data-not-saved]");
      await expect(notSaved, "CONTROL: the typing is not said to be unsaved").toContainText(waiting, { timeout: 20_000 });

      const tick = () => screen.finishedTick(screen.closeSection());
      const asked = page.getByText(ask);
      const goThere = page.getByRole("button", { name: "Go to Score entry", exact: true });
      const without = page.getByRole("button", { name: "Finish without them", exact: true });

      await screen.openClose();
      await live(tick(), "the finished tick");
      await tick().click();
      await expect(asked.first(), "the round was finished over unsaved typing on this device without a word").toBeVisible({ timeout: 20_000 });
      await expect(goThere, "the question has no Go to Score entry").toBeVisible();
      await expect(without, "the question has no Finish without them").toBeVisible();
      expect(await closedAt(), "the round was finished before the question was answered").toBeNull();

      // Go to Score entry: there, with the typing still on the card, and the round still open.
      await goThere.click();
      await expect(page.getByRole("heading", { level: 1, name: "Score entry" })).toBeVisible({ timeout: 30_000 });
      await expect(page).toHaveURL(/\/entry/);
      await expect(notSaved, "Go to Score entry lost the typing").toContainText(waiting, { timeout: 20_000 });
      await expect(asked, "the question stayed after it was answered").toHaveCount(0);
      expect(await closedAt(), "Go to Score entry finished the round").toBeNull();

      // Asked again, and this time: Finish without them.
      await screen.openClose();
      await live(tick(), "the finished tick");
      await expect(tick(), "CONTROL: the round is not open on the screen").not.toBeChecked();
      await tick().click();
      await expect(asked.first(), "asked once, and not the second time").toBeVisible({ timeout: 20_000 });
      await without.click();
      // The club's own question about closing (`RoundCloseAsk`) is not this one: if the page asks it, it is answered as asked.
      const clubAsks = page.getByRole("group", { name: "Close the round anyway?" });
      await expect
        .poll(async () => (await tick().isChecked()) || (await clubAsks.isVisible()), { timeout: 30_000, message: "Finish without them did not finish the round" })
        .toBe(true);
      if (await clubAsks.isVisible()) await clubAsks.getByRole("button", { name: "Close anyway" }).click();
      await expect(tick(), "the round is not shown finished").toBeChecked({ timeout: 20_000 });
      await expect.poll(closedAt, { timeout: 20_000, message: "Finish without them did not finish the round at the club" }).not.toBeNull();
      expect(await strokesOf("scorecard", ids.closeRound, p1.id), "Finish without them sent the typing").toEqual([]);

      // The card opened again: the kept typing is said once, each score of it (`notPutBackWords`).
      await page.reload();
      await expect(page.getByRole("heading", { level: 1, name: "Score entry" })).toBeVisible({ timeout: 30_000 });
      for (const [n, who] of [p1, p2].entries()) {
        const said = `${who.name}: this device had scores not saved (${typed[n].map((s, i) => `hole ${i + 1}: ${s}`).join(", ")}).`;
        await expect(page.getByText(said).first(), `${who.name}'s kept typing is not said when the card is opened again`).toBeVisible({ timeout: 20_000 });
        await expect(page.getByText(said), `${who.name}'s kept typing is said more than once`).toHaveCount(1);
      }
      expect(errs.filter((e) => !/Load failed|Failed to fetch|NetworkError/.test(e))).toEqual([]);
    } finally {
      await context.close();
    }
  });
});
