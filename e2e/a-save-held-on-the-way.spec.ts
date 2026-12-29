import { createHmac } from "node:crypto";
import type { BrowserContext, Request } from "@playwright/test";
import { test, expect, closeAll, type Page } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { pressRadio } from "./press-radio";
import { box, DOORS, hole, otherErrors, ownCard, press } from "./own-card";
import { dropClub, prisma as fixtureRows } from "./rounds-fixture";
import { signedInNow } from "../scripts/session-cookie.mjs";
import { marginToHoles } from "../src/lib/domain/match";
import { NOT_YET_SEEN_MS } from "../src/lib/domain/page-presses";
import { NO_NINES, readResultOnly, resultOnlyColumn } from "../src/lib/domain/result-only";

/**
 * A HOLE SAVE THAT IS HELD ON THE WAY: what a real browser decides and the unit rows cannot (the QA Director's list
 * for the lost scores, 20 Dec 2026: rows B5, B6 and 66). The unit rows call the saves directly. Next sends one page's
 * server actions one at a time, so only a browser shows when a second save leaves the phone, and only a real server
 * shows what an old request does when it is let go.
 *
 * Ailsa taps who won each hole of her own four-ball on her phone (`/me/match`). "Edda" on a hole stands for the other
 * figure. Each title says what was expected on main when it was written: RED (wrong), STAY (right), NEW (not known).
 *
 *   patience   the first save hangs: the next hole is sent all the same, and does not wait for it
 *   B5, R14    theirs comes in with one answer and mine is tapped again while the next save is out: mine stands
 *   B6         a save that failed on the phone lands after she put the last hole right: her last word stands
 *   B6         the same save lands after the committee signed the match off: nothing moves
 *   66         her save was stored and its answer lost, the organizer put the hole back, she taps on: the organizer's
 *              hole stands, the screen names it, and 15 and 45 seconds later the phone has asked for nothing more
 *   fault 1    a hole tapped by mistake over a Final result, and taken off before its save is answered: the result is back
 *   67         the match is left with a save out, opened again and scored on: the old answer leaves the newer hole on the phone
 *   69         a STROKE card by round code: the save of a 5 hangs, the card is opened again and the hole made 6, and the 5 arrives last:
 *              the club holds 6, the open card shows 6, and the page that was left sends nothing more (QA's ruling, 28 Dec 2026)
 *
 * B6 and 66 are cured since 24 Dec 2026: the phone says the order of its taps, and a hole somebody else has given since reads
 * "Changed", with a sentence that names it. Fault 1 and 67 are cured since 26 Dec 2026: the club knows whose tap took the result off, and
 * a page that was left takes nothing off the phone that it did not put there.
 *
 * A late request is posted by hand, as `stale-match-save.spec.ts` says why. The service worker is blocked (a route does
 * not see what it handles). Its own club, one tapped match, four invented players and two accounts, deleted afterwards.
 */

// Not serial: a row that is red must not hide the rows after it.
test.use({ serviceWorkers: "block" });

/**
 * PARKED until Part 2 of the lost-score fix (aim 8 Jan 2027, latest 15 Jan 2027; whoever builds Part 2 owns it). Said just before
 * the step that is wrong today, so a CONTROL that fails is still a red row, and so is a row that begins to pass: take its line out.
 * One row is left, "patience": Next sends one page's saves one at a time, which the order of the taps does not change.
 */
const PART_2 = "Part 2 of the lost-score fix: aim 8 Jan 2027, latest 15 Jan 2027";

const prisma = new PrismaClient();
const MARK = "zz-save-held";
const HOLES = 9;
const ids = { org: "", event: "", match: "", users: [] as string[] };
const secret = process.env.AUTH_SECRET ?? "dev-secret";
const sign = (v: string) => `${v}.${createHmac("sha256", secret).update(v).digest("base64url")}`;
let ailsaCookie = "";

test.beforeAll(async () => {
  const org = await prisma.organization.create({ data: { name: `${MARK} society`, kind: "society" } });
  ids.org = org.id;
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${MARK} Winter Cup`,
      status: "live",
      shape: "single",
      format: "match",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${MARK}-${Date.now()}`,
      customPars: JSON.stringify(new Array(18).fill(4)),
      customYards: JSON.stringify(new Array(18).fill(380)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      scoreEntryBy: "players",
      scoreEntryWindow: "during",
    },
  });
  ids.event = event.id;
  // A cup session kept by tapping who won each hole, as `stale-match-save.spec.ts` keeps its own.
  const stage = await prisma.stage.create({
    data: {
      eventId: event.id,
      position: 0,
      type: "Team Session",
      format: "Four-Ball",
      description: "Sunday four-balls",
      scoringBasis: "gross",
      holes: HOLES,
      nine: "front",
      accessCode: "",
      lineupPublished: true,
    },
  });
  const blues = await prisma.group.create({ data: { eventId: event.id, name: "Blues", position: 0 } });
  const whites = await prisma.group.create({ data: { eventId: event.id, name: "Whites", position: 1 } });
  const person = (name: string, groupId: string, i: number) =>
    prisma.player.create({
      data: { eventId: event.id, groupId, name, email: `${MARK}-${i}@example.invalid`, status: "confirmed", seed: i + 1, handicap: 0 },
    });
  const a1 = await person("Zz Ailsa", blues.id, 0);
  const a2 = await person("Zz Bram", blues.id, 1);
  const b1 = await person("Zz Edda", whites.id, 2);
  const b2 = await person("Zz Finn", whites.id, 3);
  const carrier = await prisma.group.create({
    data: { eventId: event.id, name: "Four-Ball — session 0", position: 2, stageId: stage.id, isCarrier: true },
  });
  const side = (name: string, flight: string, players: string[]) =>
    prisma.team.create({
      data: { eventId: event.id, stageId: stage.id, name, clubGroupId: flight, members: { create: players.map((playerId, p) => ({ playerId, position: p })) } },
    });
  const sa = await side("Zz Ailsa & Zz Bram", blues.id, [a1.id, a2.id]);
  const sb = await side("Zz Edda & Zz Finn", whites.id, [b1.id, b2.id]);
  const match = await prisma.match.create({
    data: {
      eventId: event.id,
      stageId: stage.id,
      groupId: carrier.id,
      round: 1,
      playerAId: "",
      playerBId: "",
      teamAId: sa.id,
      teamBId: sb.id,
      holes: JSON.stringify(new Array(HOLES).fill(null)),
    },
  });
  ids.match = match.id;
  const ailsa = await prisma.user.create({ data: { email: a1.email, name: "Zz Ailsa", password: "x:unusable", emailVerifiedAt: new Date() } });
  ids.users = [ailsa.id];
  await prisma.account.create({ data: { eventId: event.id, email: a1.email, name: "Zz Ailsa", role: "player" } });
  ailsaCookie = sign(signedInNow(ailsa.id));
});

test.afterAll(async () => {
  try {
    if (ids.event) await prisma.event.deleteMany({ where: { id: ids.event } });
    if (ids.users.length) await prisma.user.deleteMany({ where: { id: { in: ids.users } } });
    if (ids.org) await prisma.organization.deleteMany({ where: { id: ids.org } });
  } finally {
    await prisma.$disconnect();
  }
});

/** The match as the club holds it, a letter a hole and "-" for a blank: "A-B------". */
const club = async () => {
  const row = await prisma.match.findUniqueOrThrow({ where: { id: ids.match }, select: { holes: true } });
  return (JSON.parse(row.holes) as (string | null)[]).map((h) => h ?? "-").join("");
};
const put = (holes: string, scoreStatus = "pending", resultOnly = "") =>
  prisma.match.update({
    where: { id: ids.match },
    data: {
      holes: JSON.stringify(holes.padEnd(HOLES, "-").split("").map((h) => (h === "-" ? null : h))),
      scoreStatus,
      resultOnly,
      scoredAt: new Date(),
      confirmedById: null,
      confirmedBy: scoreStatus === "confirmed" ? "Zz Organizer" : "",
    },
  });

/** "Ailsa's side won 3&2", entered as a Final result. */
const RESULT = marginToHoles("A", "3&2", HOLES);
/** Whether what the match holds is a Final result, and not a card of holes: asked of the app's own reader of the mark. */
const isAResult = async () => readResultOnly(await prisma.match.findUniqueOrThrow({ where: { id: ids.match }, select: { holes: true, resultOnly: true } })) !== null;

/** This match's hole save, and nothing else: its body starts with the match's id and a card. */
const isHoleSave = (req: Request) => req.method() === "POST" && (req.postData() ?? "").startsWith(`["${ids.match}",[`);

type Save = { url: string; headers: Record<string, string>; body: string; answer: () => void; lose: () => void };

/**
 * Holds the first `count` hole saves. `stored`: the club has the save at once, and only its answer is held. Otherwise the
 * request itself is held. Either way it stays out until the test calls `answer` or `lose`. Every save is counted.
 */
async function holdSaves(page: Page, count: number, stored: boolean) {
  const held: Save[] = [];
  const seen = { saves: 0 };
  let taken = 0;
  await page.route("**/me/match**", async (route) => {
    const req = route.request();
    if (!isHoleSave(req)) return route.fallback();
    seen.saves += 1;
    if (taken >= count) return route.fallback();
    taken += 1;
    const headers = await req.allHeaders();
    const response = stored ? await route.fetch() : null;
    const answered = await new Promise<boolean>((resolve) => {
      held.push({ url: req.url(), headers, body: req.postData() ?? "", answer: () => resolve(true), lose: () => resolve(false) });
    });
    // Settled by the browser already (the page closed): there is nothing left to answer.
    if (!answered) return route.abort("internetdisconnected").catch(() => undefined);
    return (response ? route.fulfill({ response }) : route.continue()).catch(() => undefined);
  });
  const out = async (n: number) => {
    await expect.poll(() => held.length, { timeout: 30_000, message: `save ${n} never left the phone: this step did not run` }).toBeGreaterThanOrEqual(n);
    return held[n - 1];
  };
  return { out, seen, held };
}

/** The old request, as it was sent, less what the request context sets itself. */
async function arrivesLate(page: Page, save: Save) {
  const headers = Object.fromEntries(Object.entries(save.headers).filter(([k]) => !["host", "content-length", "cookie", "connection"].includes(k.toLowerCase())));
  const res = await page.request.post(save.url, { headers, data: save.body });
  expect(res.status(), "CONTROL: the late save did not reach the action").toBe(200);
}

const strip = (page: Page, hole: number) => page.getByRole("button", { name: new RegExp(`^Hole ${hole},`) });
async function tap(page: Page, hole: number, winner: "Zz Ailsa" | "Zz Edda") {
  await strip(page, hole).click();
  await page.getByRole("group", { name: `Who won hole ${hole}`, exact: true }).getByRole("button", { name: new RegExp(`^Hole ${hole} to .*${winner}`) }).click();
  await expect(strip(page, hole), `CONTROL: the tap on hole ${hole} was not taken`).toHaveAccessibleName(new RegExp(`won by .*${winner}`));
}
const saysSent = (page: Page, hole: number) =>
  expect(strip(page, hole), `hole ${hole} is never called Sent`).toHaveAccessibleName(/, sent$/, { timeout: 45_000 });

/** The phone has nothing waiting: its own copy of this match is gone, so no later save of its own can tidy up after the test. */
const nothingWaiting = (page: Page) =>
  expect
    .poll(() => page.evaluate((id) => Object.keys(window.localStorage).some((k) => k.startsWith("tourneyhq:pending-card:") && k.endsWith(`:match-a:${id}`)), ids.match), {
      timeout: 45_000,
      message: "CONTROL: the phone still has a copy waiting to go",
    })
    .toBe(false);

const MATCH_OVER = /Match over: .*3&2\. Nothing more to enter\./;
const errors: string[] = [];
async function open(page: Page, baseURL: string, holes: string, resultOnly = "") {
  errors.length = 0;
  await put(holes, "pending", resultOnly);
  watchPageErrors(page, errors, "Ailsa");
  await page.context().clearCookies();
  await page.context().addCookies([
    { name: "ng_session", value: ailsaCookie, url: baseURL },
    { name: "ng_active_event", value: sign(ids.event), url: baseURL },
  ]);
  await page.goto(`/me/match?m=${encodeURIComponent(ids.match)}&bust=${Date.now()}`);
  if (resultOnly) {
    // A match with a Final result opens on the result: she goes to the card herself.
    const card = page.getByRole("radio", { name: "Hole by hole" });
    await expect(page.getByRole("main").getByText(MATCH_OVER), "CONTROL: her phone does not show the result").toBeVisible({ timeout: 30_000 });
    await live(card, "her match card");
    await pressRadio(card);
  }
  await expect(strip(page, 1)).toBeVisible({ timeout: 30_000 });
}
/** A save the test lost is the step's own doing. */
const noOtherErrors = () => expect(errors.filter((e) => !/Load failed|Failed to fetch|NetworkError/.test(e))).toEqual([]);

test("patience NEW: a hole tapped while the save before it hangs is sent, and does not wait for it", async ({ page, baseURL }) => {
  test.setTimeout(150_000);
  await open(page, baseURL!, "");
  const { out, seen } = await holdSaves(page, 1, false);
  await tap(page, 1, "Zz Ailsa");
  const first = await out(1);
  await tap(page, 2, "Zz Ailsa");
  // The phone waits 20 seconds for a save and tries again every 5 (`SEND_PATIENCE_MS`, `usePendingCard`).
  const left = await expect
    .poll(() => seen.saves, { timeout: 60_000 })
    .toBeGreaterThanOrEqual(2)
    .then(() => true, () => false);
  first.answer();
  await expect.poll(club, { timeout: 45_000, message: "CONTROL: with the first save let go, both holes reach the club" }).toBe("AA-------");
  test.fail(true, PART_2);
  expect(left, "a minute after the first save hung, no second save had left the phone").toBe(true);
  noOtherErrors();
});

test("B5, R14 (Part 1) RED: their hole comes in with one answer, and mine is tapped again while the next save is out: mine stands", async ({ page, baseURL }) => {
  test.setTimeout(150_000);
  await open(page, baseURL!, "A");
  const { out } = await holdSaves(page, 2, true);
  await put("B");
  await tap(page, 2, "Zz Ailsa");
  const first = await out(1);
  await tap(page, 3, "Zz Ailsa");
  first.answer();
  const second = await out(2);
  await expect(strip(page, 1), "CONTROL: their hole 1 came in with the first answer").toHaveAccessibleName(/won by .*Zz Edda/, { timeout: 20_000 });
  // She has read it: a tap sooner than this answers what stood there before, where "Ailsa" pressed again takes the hole off.
  await page.waitForTimeout(NOT_YET_SEEN_MS * 2);
  await tap(page, 1, "Zz Ailsa");
  second.answer();
  await expect.poll(club, { timeout: 45_000, message: "hole 1 is not what she tapped last" }).toBe("AAA------");
  await expect(strip(page, 1)).toHaveAccessibleName(/won by .*Zz Ailsa/);
  noOtherErrors();
});

/** She gives the last hole to Edda by mistake and puts it back. The mistake's save failed on the phone, and is returned. */
async function lastHolePutRight(page: Page, baseURL: string) {
  await open(page, baseURL, "HHHHHHHHA");
  const { out } = await holdSaves(page, 1, false);
  await tap(page, HOLES, "Zz Edda");
  const mistake = await out(1);
  await tap(page, HOLES, "Zz Ailsa");
  mistake.lose();
  await saysSent(page, HOLES);
  await nothingWaiting(page);
  expect(await club(), "CONTROL: the club has the last hole as she left it").toBe("HHHHHHHHA");
  return mistake;
}

test("B6 (Part 2): the save of a mistake on the last hole lands after she put it right: her last word stands", async ({ page, baseURL }) => {
  test.setTimeout(150_000);
  const mistake = await lastHolePutRight(page, baseURL!);
  await arrivesLate(page, mistake);
  expect(await club(), "the old save took the last hole, and the match, from the side that won it").toBe("HHHHHHHHA");
  noOtherErrors();
});

test("B6 (Part 2) STAY: the same save lands after the committee signed the match off: nothing moves", async ({ page, baseURL }) => {
  test.setTimeout(150_000);
  const mistake = await lastHolePutRight(page, baseURL!);
  await put("HHHHHHHHA", "confirmed");
  await arrivesLate(page, mistake);
  expect(await club()).toBe("HHHHHHHHA");
  const { scoreStatus } = await prisma.match.findUniqueOrThrow({ where: { id: ids.match }, select: { scoreStatus: true } });
  expect(scoreStatus, "the late save undid the sign-off").toBe("confirmed");
  noOtherErrors();
});

test("case 66 (Part 2): the organizer put a hole back while her answer was lost: it stands, it is named, and the phone asks for nothing more", async ({ page, baseURL }) => {
  test.setTimeout(180_000);
  await open(page, baseURL!, "A");
  const { out, seen } = await holdSaves(page, 1, true);
  await tap(page, 1, "Zz Edda");
  const unheard = await out(1);
  expect(await club(), "CONTROL: the club stored her hole 1").toBe("B--------");
  await put("A");
  unheard.lose();
  await tap(page, 2, "Zz Ailsa");
  await saysSent(page, 2);
  await nothingWaiting(page);
  const asked = seen.saves;
  expect(await club(), "the organizer's hole 1 was written over by a save older than it").toBe("AA-------");
  const main = page.getByRole("main").first();
  // The one test that waits: what is on the screen 15 and 45 seconds on is the thing asked.
  for (const more of [15_000, 30_000]) {
    await page.waitForTimeout(more);
    await expect(strip(page, 1)).toHaveAccessibleName(/won by .*Zz Ailsa.*, changed$/);
    await expect(main, "the screen does not say which hole is different").toContainText(/\bhole 1\b/i);
    expect(seen.saves, "the phone went on sending").toBe(asked);
  }
  noOtherErrors();
});

test("fault 1: a hole tapped by mistake over a Final result is taken off before its save is answered: the result is back, by itself", async ({ page, baseURL }) => {
  test.setTimeout(150_000);
  const won = RESULT.map((h) => h ?? "-").join("");
  await open(page, baseURL!, won, resultOnlyColumn(RESULT, NO_NINES));
  const { out } = await holdSaves(page, 1, true);
  await tap(page, 4, "Zz Edda");
  const tapped = Date.now();
  const mistake = await out(1);
  expect(await club(), "CONTROL: the club stored the hole, and it took the result off").toBe("---B-----");
  // Pressed twice within 400 ms the card takes it for one tap, so she waits.
  await expect.poll(() => Date.now() - tapped, { timeout: 5_000 }).toBeGreaterThan(600);
  await strip(page, 4).click();
  await page.getByRole("group", { name: "Who won hole 4", exact: true }).getByRole("button", { name: /^Hole 4 to .*Zz Edda/ }).click();
  await expect(strip(page, 4), "CONTROL: the 4th did not come off again").toHaveAccessibleName(/not played/);
  mistake.answer();
  await expect.poll(async () => ({ holes: await club(), aResult: await isAResult() }), { timeout: 45_000, message: "the result she had tapped over is not on the match again" }).toEqual({ holes: won, aResult: true });
  await expect(page.getByRole("main").getByText(/changed elsewhere/), "she is told that somebody else changed the match").toHaveCount(0);
  // And it stands: the match as the club draws it now.
  await page.reload();
  await expect(page.getByRole("main").getByText(MATCH_OVER), "opened again, her phone does not show the result").toBeVisible({ timeout: 30_000 });
  expect({ holes: await club(), aResult: await isAResult() }).toEqual({ holes: won, aResult: true });
  noOtherErrors();
});

test("case 67: the match is left with a save out, opened again and scored on, and the first save is answered: the newer hole stays on the phone and reaches the club", async ({ page, baseURL }) => {
  test.setTimeout(150_000);
  await open(page, baseURL!, "");
  // Every save is held: what the newer page has not sent is on the phone, and nowhere else.
  const { out, held } = await holdSaves(page, Number.POSITIVE_INFINITY, false);
  await tap(page, 1, "Zz Ailsa");
  const first = await out(1);
  // Left inside the app, as she does it: the page is gone and its save goes on. A reload would end the save as well.
  await page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: "Board" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Board" }), "CONTROL: she did not get to the Board").toBeVisible({ timeout: 30_000 });
  await page.goBack();
  await expect(strip(page, 1), "CONTROL: opened again, her hole 1 is not on the card").toHaveAccessibleName(/won by .*Zz Ailsa/, { timeout: 30_000 });
  await tap(page, 2, "Zz Ailsa");
  // The only save that is let go, so the only answer that comes.
  const heard = page.waitForResponse((r) => isHoleSave(r.request()), { timeout: 30_000 });
  first.answer();
  await (await heard).finished();
  expect(await club(), "CONTROL: the first save landed, and hole 2 has not").toBe("A--------");
  // What that answer does to the phone it does at once and says nowhere. A second is ample.
  await page.waitForTimeout(1_000);
  await page.reload();
  await expect(strip(page, 2), "hole 2 was only on the phone, and the answer to the page she had left took it off").toHaveAccessibleName(/won by .*Zz Ailsa/, { timeout: 30_000 });
  await expect(strip(page, 1)).toHaveAccessibleName(/won by .*Zz Ailsa/);
  expect(await club(), "CONTROL: hole 2 is still on the phone alone").toBe("A--------");
  // The signal is back: nothing more is held, and what was on the way is lost.
  await page.unroute("**/me/match**");
  for (const save of held) save.lose();
  await expect.poll(club, { timeout: 45_000, message: "the newer hole never reached the club" }).toBe("AA-------");
  await saysSent(page, 2);
  noOtherErrors();
});

/**
 * ROW 69 (QA, 28 Dec 2026), by round code on a phone. A card by round code is left by opening it again: the page she leaves is the one still
 * open behind it, and its save goes on. Both pages are one phone (one set of cookies, one store), so the page opened again finds her 5 there.
 * A club of its own (`own-card.ts`): Ann's fours with the 3rd to play, nobody approves, dropped afterwards.
 */
test("row 69: a stroke card's save hangs, the card is opened again and the hole changed, and the first save arrives last: the newer score stands and the page she left sends nothing more", async ({ browser, baseURL }, info) => {
  test.skip(info.project.name !== "phone", "by round code, on a player's phone");
  test.setTimeout(150_000);
  const mark = "zz-save-held-69";
  const devices: BrowserContext[] = [];
  const said: string[] = [];
  let letGo = () => {};
  try {
    const card = await ownCard(mark, DOORS[0], { staffApproves: false });
    // The 3rd is still to be played. Over a figure the club holds, the card opened again asks which to keep: another row's matter.
    const played = [4, 4, null, 4, 4, 4, 4, 4, 4];
    await prisma.scorecard.update({ where: { stageId_playerId: { stageId: card.stageId, playerId: card.ann.id } }, data: { strokes: JSON.stringify(played) } });
    const third = async () => {
      const row = await prisma.scorecard.findUniqueOrThrow({ where: { stageId_playerId: { stageId: card.stageId, playerId: card.ann.id } }, select: { strokes: true } });
      return (JSON.parse(row.strokes) as (number | null)[])[2];
    };
    const { page: left } = await card.phone(browser, baseURL!, info.project.use, said, "the page she leaves", devices);
    // Every save of the card from this page is counted, and the first is held on its way: the club has not heard of it.
    const sent = { saves: 0, out: false };
    const held = new Promise<void>((go) => {
      letGo = go;
    });
    await left.route((url: URL) => url.pathname === "/play", async (route) => {
      const req = route.request();
      if (req.method() !== "POST" || !card.isSave(req.postData() ?? "")) return route.fallback();
      sent.saves += 1;
      if (sent.saves > 1) return route.fallback();
      sent.out = true;
      await held;
      await route.continue().catch(() => undefined);
    });
    await live(hole(left, 3), "her card");
    await press(left, 3, 5);
    await expect.poll(() => sent.out, { timeout: 45_000, message: "CONTROL: the save of the 5 never left the phone" }).toBe(true);
    expect(await third(), "CONTROL: the club has heard of the 5 already").toBeNull();

    const again = await left.context().newPage();
    watchPageErrors(again, said, "the card opened again");
    await again.goto("/play");
    await expect(hole(again, 3), "CONTROL: opened again, her card is not drawn").toBeVisible({ timeout: 30_000 });
    await live(hole(again, 3), "the card opened again");
    // What is drawn there has been on the screen a second: a press sooner is one made before it was read (NOT_YET_SEEN_MS).
    await again.waitForTimeout(NOT_YET_SEEN_MS * 2);
    await press(again, 3, 6);
    await expect.poll(third, { timeout: 45_000, message: "CONTROL: the 6 never reached the club" }).toBe(6);
    expect(sent.saves, "CONTROL: the page she left has sent more than the one save that is held").toBe(1);

    // The only save that is held, so the only answer the page she left is given.
    const heard = left.waitForResponse((r) => r.request().method() === "POST" && card.isSave(r.request().postData() ?? ""), { timeout: 30_000 });
    letGo();
    await (await heard).finished();
    // What that answer makes the page do it does at once and says nowhere. Three seconds is ample for a save of its own to leave and land.
    await left.waitForTimeout(3_000);
    expect({ club: await third(), saves: sent.saves }, "the older 5 went over the 6, or the page she left sent again").toEqual({ club: 6, saves: 1 });
    await hole(again, 3).click();
    await expect(box(again, 3), "the card she has open does not show her 6").toHaveValue("6");
  } finally {
    letGo();
    await closeAll(...devices);
    await dropClub(mark);
    await fixtureRows.$disconnect();
  }
  expect(otherErrors(said), said.join("\n")).toEqual([]);
});
