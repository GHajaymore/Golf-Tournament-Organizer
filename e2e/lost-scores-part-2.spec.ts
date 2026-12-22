import { createHmac } from "node:crypto";
import type { BrowserContext, Request } from "@playwright/test";
import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { signedInNow } from "../scripts/session-cookie.mjs";
import { live } from "./live";
import { ScoreEntryPage } from "./console/scoreEntry";
import { prisma, makeClub, dropClub, makeEvent, signInWith, CARD_PARS, type Club } from "./rounds-fixture";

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
 *   D19-AFTER-CLEAR  The secretary on Score entry, a singles match with three holes in: Clear, the club clears it and the
 *                    answer is lost; she taps hole 4. Holes 1 to 3 stay blank (QA's case 63). CONTROLS: the Clear answered,
 *                    and the Clear that never reached the club.
 *   N-C2C            Club staff as their own people: a helper (an assistant's account) keeps two players' stroke cards, and
 *                    another keeps a Best Ball side's cards, a whole round each with no signal; the page is closed; with the
 *                    signal back the page is opened again, every hole is still there and said to be unsaved, and Save puts
 *                    each card at the club, whole.
 *
 * Row titles: RED = wrong on main today, for the reason given; STAY or CONTROL = right on main, and must stay right. N-C2C's
 * rows say "(by Save)": main's ruling (`stale-card-save.spec.ts`, 12 Dec) is that a kept hole is never sent by itself, and
 * the launch list's words ("arrive once each when the signal returns") may mean without a press. That is asked of the Golf
 * Product Lead; a row sent by itself is owed if the answer is yes.
 *
 * A late request is posted by hand, as `stale-match-save.spec.ts` says why. Service workers are blocked (a route does not see
 * what one handles). Not serial: a red row must not hide the rows after it. Its own club, three tournaments, invented people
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
  medal: "", medalRound: "", bestBall: "",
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
  const made = await makeEvent(club, "Winter Medal", { status: "live", stages: [{}, { format: "Best Ball" }], players: 4 });
  ids.medal = made.event.id;
  ids.medalRound = made.stages[0].id;
  ids.bestBall = made.stages[1].id;
  people.medal = made.players.map((p) => ({ id: p.id, name: p.name }));
  const [m1, m2, m3, m4] = made.players;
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
    for (const id of [ids.cup, ids.singles, ids.medal].filter(Boolean)) await prisma.event.deleteMany({ where: { id } });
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
      noOtherErrors();
    });
  }
});

/* ── The secretary's Clear on Score entry ──────────────────────────────────────────────────────────────────────────── */

type ClearLine = "answered" | "stored, answer lost" | "never reached the club";

const singlesHoles = () => holesOf(ids.singlesMatch);
const holesWon = (page: Page) => page.getByText(/Holes won — .* 0 · .* 0/);

/**
 * The secretary opens the singles match with holes 1 to 3 in ("ABH"), presses Clear on the line given, then taps hole 4 to
 * Ailsa and waits for that save's whole answer. Returns the club's holes then.
 */
async function clearThenTap(page: Page, context: BrowserContext, baseURL: string, line: ClearLine): Promise<string> {
  await putHoles(ids.singlesMatch, "ABH");
  await context.clearCookies();
  await signInWith(context, baseURL, club!.session, ids.singles);
  let clearSettled = false;
  await page.route("**/entry**", async (route) => {
    const req = route.request();
    if (req.method() !== "POST" || (req.postData() ?? "") !== `["${ids.singlesMatch}"]`) return route.fallback();
    if (line === "answered") {
      await route.fallback();
      clearSettled = true;
      return;
    }
    if (line === "stored, answer lost") await route.fetch(); // the club runs it, and its answer goes no further
    await route.abort("connectionfailed").catch(() => undefined);
    clearSettled = true;
  });
  await new ScoreEntryPage(page).open(ids.singlesRound);
  const hole4 = page.getByRole("button", { name: "Hole 4 to Zz Ailsa", exact: true });
  await expect(page.getByRole("button", { name: "Hole 3 halved", exact: true }), "the card does not open on the club's three holes").toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  await live(hole4, "hole 4's button");

  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect.poll(() => clearSettled, { timeout: 30_000, message: "Clear's request never left the page: this step did not run" }).toBe(true);
  if (line === "answered") await expect(holesWon(page), "CONTROL: the answered Clear is not on the screen").toBeVisible({ timeout: 20_000 });
  // The screen has heard nothing back: it says so where Clear was pressed (`doClear`), so the next tap starts from what it knows.
  else await expect(page.getByRole("status").filter({ hasText: /not saved|may (already )?have gone through|cannot tell/i }).first(), "the lost Clear is not said on the screen").toBeVisible({ timeout: 20_000 });
  const cleared = line !== "never reached the club";
  expect(await singlesHoles(), cleared ? "CONTROL: the club did not run the Clear" : "CONTROL: a Clear that never arrived cleared the match").toBe(cleared ? "---------" : "ABH------");

  const answered = page.waitForResponse((r) => isHoleSave(ids.singlesMatch)(r.request()), { timeout: 30_000 });
  await hole4.click();
  await answered;
  return singlesHoles();
}

test.describe("D19-AFTER-CLEAR: the tap after a lost Clear does not send the old card", () => {
  const rows: { line: ClearLine; title: string; club: string; why: string }[] = [
    {
      line: "stored, answer lost",
      title: "RED: the club clears the match and the answer is lost; hole 4 is tapped: holes 1 to 3 stay blank, hole 4 is Ailsa's",
      club: "---A-----",
      why: "the tap after the lost Clear sent the old card: the cleared holes are back",
    },
    { line: "answered", title: "CONTROL: the Clear is answered; hole 4 is tapped: hole 4 alone", club: "---A-----", why: "the answered Clear came back" },
    {
      line: "never reached the club",
      title: "CONTROL: the Clear never reached the club; hole 4 is tapped: the match the club holds, and hole 4",
      club: "ABHA-----",
      why: "a Clear that never arrived took holes away",
    },
  ];
  for (const row of rows) {
    test(row.title, async ({ page, context, baseURL }, testInfo) => {
      walked(testInfo.project.name);
      test.setTimeout(150_000);
      const errs: string[] = [];
      watchPageErrors(page, errs, "the secretary");
      const after = await clearThenTap(page, context, baseURL!, row.line);
      expect(after, row.why).toBe(row.club);
      expect(errs.filter((e) => !/Load failed|Failed to fetch|NetworkError/.test(e))).toEqual([]);
    });
  }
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
      const hole = (page: Page, i: number) => page.getByLabel(`Hole ${i + 1}, par ${CARD_PARS[i]}`, { exact: true });
      const pickPlayer = async (page: Page, who: { name: string }) => {
        const picker = page.getByLabel("Player", { exact: true });
        const value = await picker.locator("option", { hasText: who.name }).first().getAttribute("value");
        await live(picker, "the player picker");
        await picker.selectOption(value!);
        const full = page.getByRole("button", { name: "Full card" });
        if (await full.count()) await full.click();
        await expect(hole(page, 0), `${who.name}'s card is not open`).toBeVisible({ timeout: 20_000 });
      };

      let page = await context.newPage();
      watchPageErrors(page, errs, "the helper");
      await new ScoreEntryPage(page).open(ids.medalRound);
      await context.setOffline(true);
      for (const [n, who] of [p1, p2].entries()) {
        await pickPlayer(page, who);
        for (const [i, s] of typedFor(n).entries()) await hole(page, i).fill(String(s));
        await page.getByRole("button", { name: /^Save scorecard/ }).click();
        await expect(page.locator("[data-not-saved]"), `${who.name}'s card is not said to be unsaved`).toContainText(who.name, { timeout: 20_000 });
      }
      expect(await strokesOf("scorecard", ids.medalRound, p1.id), "CONTROL: a card reached the club with no signal").toEqual([]);
      // The app is closed with no signal, and opened again once it is back.
      await page.close();
      await context.setOffline(false);
      page = await context.newPage();
      watchPageErrors(page, errs, "the helper, again");
      await new ScoreEntryPage(page).open(ids.medalRound);
      const notSaved = page.locator("[data-not-saved]");
      for (const [n, who] of [p1, p2].entries()) {
        await pickPlayer(page, who);
        for (const [i, s] of typedFor(n).entries()) await expect(hole(page, i), `${who.name}'s hole ${i + 1} was lost when the page closed`).toHaveValue(String(s));
        // The page's own word: a card already sent by an earlier press is not pressed for again.
        if (await notSaved.filter({ hasText: who.name }).count()) await page.getByRole("button", { name: /^Save scorecard/ }).click();
        await expect
          .poll(() => strokesOf("scorecard", ids.medalRound, who.id), { timeout: 30_000, message: `${who.name}'s card did not reach the club whole, once` })
          .toEqual([typedFor(n)]);
      }
      await expect(notSaved, "everything is at the club and the screen still says it is not").toHaveCount(0, { timeout: 20_000 });
      expect(errs.filter((e) => !/Load failed|Failed to fetch|NetworkError|ERR_INTERNET_DISCONNECTED/.test(e))).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test("CONTROL (by Save): a second helper keeps a Best Ball card for each side with no signal, closes the page, and with the signal back both reach the club once", async ({ browser, baseURL }, testInfo) => {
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
      await expect(page.locator("[data-not-saved]").first(), "the cards kept with no signal are not said to be unsaved").toContainText("Not saved yet", { timeout: 20_000 });
      expect(await strokesOf("teamScorecard", ids.bestBall, m1.id), "CONTROL: a card reached the club with no signal").toEqual([]);
      await page.close();
      await context.setOffline(false);
      page = await context.newPage();
      watchPageErrors(page, errs, "the team helper, again");
      await openCards(page);
      for (const { who, n } of cards) {
        for (const [i, s] of typedFor(n).entries()) await expect(hole(page, who.name, i), `${who.name}'s hole ${i + 1} was lost when the page closed`).toHaveValue(String(s));
      }
      await expect(page.locator("[data-not-saved]").first(), "opened again, the kept cards are not said to be unsaved").toContainText("Not saved yet");
      for (const { who, side, n } of cards) {
        if ((await strokesOf("teamScorecard", ids.bestBall, who.id)).length === 0) await sideSave(page, side).click();
        await expect
          .poll(() => strokesOf("teamScorecard", ids.bestBall, who.id), { timeout: 30_000, message: `${who.name}'s card did not reach the club whole, once` })
          .toEqual([typedFor(n)]);
      }
      await expect(page.locator("[data-not-saved]"), "everything is at the club and the screen still says it is not").toHaveCount(0, { timeout: 20_000 });
      expect(errs.filter((e) => !/Load failed|Failed to fetch|NetworkError|ERR_INTERNET_DISCONNECTED/.test(e))).toEqual([]);
    } finally {
      await context.close();
    }
  });
});
