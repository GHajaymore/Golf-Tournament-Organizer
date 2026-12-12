import { createHmac } from "node:crypto";
import { test, expect, type Page } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { signedInNow } from "../scripts/session-cookie.mjs";

/**
 * A PHONE THAT COMES BACK ONLINE DOES NOT UNDO A MATCH THE CLUB HAS SETTLED (QA gate on #1554, 7 Dec 2026).
 *
 * The finding (TOP, a wrong result): the player's own match card (`MatchKeeper`, at `/me/match`) keeps each tap on
 * the phone and sends it by itself when the signal returns, and the server's `saveMatchHoles` refuses such an
 * unpressed save (one that names no starting card) only over a STORED "confirmed" (`unanchoredMatchSave`). Over a
 * match the committee has DISPUTED, or one a side has CONCEDED, it writes: the match goes back to pending with the
 * sign-off wiped, and (outside a cup) the concession is cleared. Nobody pressed anything, and nobody was told.
 *
 * The person: Zz Ailsa, signed in to the player app, keeping her own singles match. She taps hole 1 with signal
 * (stored), then hole 2 on the course with none (kept on the phone, never "Sent"). While she walks on, the committee
 * settles the match at the club: Zz Bram's side concedes, or the result is disputed. She gets signal back and opens
 * her match again; the card takes up its kept copy and sends it.
 *
 *   concession   the concession stands, and hole 2 is not written
 *   dispute      the match is still disputed, and hole 2 is not written
 *   CONTROL      the same walk over a result the committee SIGNED OFF is refused in words ("signed off"), the row
 *                untouched: it proves the resend reaches the server, so the two tests above fail for the
 *                right reason and not because the resend never came. It passes on main.
 *
 * The two settled-at-club tests are `test.fail` on main: the fix (the sink refuses an unpressed resend over a match
 * settled at the club, `matchIsSettledAtClub`) comes from a separate builder, who removes the marks. An auto-confirmed
 * match (an effective status, never stored) is the same sink and is held by that builder's audit test: it needs a
 * finished card, and a phone cannot hold more holes than a finished card has.
 *
 * The committee's act is written to the row (it is the other person's phone and is not under test); the player's
 * is pressed. Service workers are blocked. Its own club, tournament, two invented players and one match.
 */

test.describe.configure({ mode: "serial" });
test.use({ serviceWorkers: "block" });

const prisma = new PrismaClient();
const MARK = "zz-resend-settled";
const ids = { org: "", event: "", match: "", a: "", b: "", users: [] as string[] };
const secret = process.env.AUTH_SECRET ?? "dev-secret";
const sign = (v: string) => `${v}.${createHmac("sha256", secret).update(v).digest("base64url")}`;
let ailsaCookie = "";

test.beforeAll(async () => {
  const org = await prisma.organization.create({ data: { name: `${MARK} club`, kind: "club" } });
  ids.org = org.id;
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${MARK} Spring Matchplay`,
      status: "live",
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
  const group = await prisma.group.create({ data: { eventId: event.id, name: `${MARK} flight`, position: 0 } });
  const stage = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Round Robin", format: "Match Play", scoringBasis: "gross", holes: 18 },
  });
  const [a, b] = await Promise.all(
    ["Zz Ailsa", "Zz Bram"].map((name, i) =>
      prisma.player.create({
        data: { eventId: event.id, groupId: group.id, name, email: `${MARK}-${i}@example.invalid`, status: "confirmed", seed: i + 1, handicap: 0 },
      }),
    ),
  );
  ids.a = a.id;
  ids.b = b.id;
  ids.match = (
    await prisma.match.create({
      data: { eventId: event.id, stageId: stage.id, groupId: group.id, round: 1, playerAId: a.id, playerBId: b.id, holes: JSON.stringify(new Array(18).fill(null)) },
    })
  ).id;
  const ailsa = await prisma.user.create({ data: { email: a.email, name: "Zz Ailsa", password: "x:unusable" } });
  await prisma.account.create({ data: { eventId: event.id, email: a.email, name: "Zz Ailsa", role: "player" } });
  ids.users = [ailsa.id];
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

const row = () => prisma.match.findUniqueOrThrow({ where: { id: ids.match }, select: { holes: true, scoreStatus: true, forfeitedBy: true } });
const firstTwo = async () => (JSON.parse((await row()).holes) as (string | null)[]).slice(0, 2).join(",");
const matchUrl = () => `/me/match?m=${encodeURIComponent(ids.match)}&bust=${Date.now()}`;
const statusLine = (page: Page) => page.getByRole("status").filter({ hasText: /phone|Sent|Not sent|signed off|settled|changed elsewhere/ }).first();
const tap = (page: Page, hole: number) =>
  page.getByRole("group", { name: `Who won hole ${hole}` }).getByRole("button", { name: new RegExp(`^Hole ${hole} to Zz Ailsa`) }).click();
const phoneCopy = (page: Page) =>
  page.evaluate((matchId) => {
    const key = Object.keys(window.localStorage).find((k) => k.startsWith("tourneyhq:pending-card:") && k.endsWith(`:match-a:${matchId}`));
    return key ? window.localStorage.getItem(key) : null;
  }, ids.match);

test.beforeEach(async () => {
  await prisma.match.update({
    where: { id: ids.match },
    data: { holes: JSON.stringify(new Array(18).fill(null)), scoreStatus: "pending", forfeitedBy: "", scoredAt: null, confirmedById: null, confirmedBy: "" },
  });
});

/**
 * Ailsa taps hole 1 with signal and hole 2 with none, then loses the tab; the club settles the match; she opens it
 * again with signal. Returns once the page has drawn the card and taken up its kept copy.
 */
async function walk(browser: import("@playwright/test").Browser, baseURL: string, project: object, settle: () => Promise<void>) {
  const phone = await browser.newContext({ ...project, baseURL, serviceWorkers: "block" });
  const errors: string[] = [];
  try {
    await phone.clearCookies();
    await phone.addCookies([
      { name: "ng_session", value: ailsaCookie, url: baseURL },
      { name: "ng_active_event", value: sign(ids.event), url: baseURL },
    ]);
    const first = await phone.newPage();
    watchPageErrors(first, errors, "Ailsa");
    await first.goto(matchUrl());
    await expect(first.getByRole("group", { name: "Who won hole 1" })).toBeVisible({ timeout: 30_000 });
    await tap(first, 1);
    await expect.poll(firstTwo, { timeout: 20_000, message: "CONTROL: hole 1 was not stored with signal" }).toBe("A,");

    await phone.setOffline(true);
    await first.evaluate(() => window.dispatchEvent(new Event("offline")));
    await tap(first, 2);
    await expect(statusLine(first)).toContainText("kept on this phone", { timeout: 20_000 });
    expect(JSON.parse((await phoneCopy(first)) ?? "null")?.slice(0, 2), "the phone does not hold both taps").toEqual(["A", "A"]);
    expect(await firstTwo(), "CONTROL: hole 2 reached the club with no signal").toBe("A,");
    await first.close();

    await settle();

    await phone.setOffline(false);
    const second = await phone.newPage();
    watchPageErrors(second, errors, "Ailsa");
    await second.goto(matchUrl());
    await expect(second.getByRole("group", { name: /^Who won hole \d+$/ }).first()).toBeVisible({ timeout: 30_000 });
    // The card has taken the kept copy up and either sent it (the row changes) or said what it did instead.
    const said = second.getByRole("status").filter({ hasText: /Not sent|signed off|settled|changed elsewhere/ });
    await expect
      .poll(async () => (await firstTwo()) === "A,A" || (await said.count()) > 0, { timeout: 30_000, message: "the reopened card neither sent its kept hole nor said why not: this step did not run" })
      .toBe(true);
    return errors;
  } finally {
    await phone.close();
  }
}

test("a hole kept on the phone is not sent over a concession the club recorded meanwhile", async ({ browser, baseURL }, testInfo) => {
  test.fail(true, "FINDING (QA gate 1554, TOP): saveMatchHoles refuses an unpressed resend only over a stored 'confirmed'; over a concession it writes, wipes the sign-off and clears the concession");
  test.setTimeout(150_000);
  const errors = await walk(browser, baseURL!, testInfo.project.use, async () => {
    await prisma.match.update({ where: { id: ids.match }, data: { forfeitedBy: ids.b } });
  });
  const after = await row();
  expect(after.forfeitedBy, "the concession was cleared with nobody pressing anything").toBe(ids.b);
  expect((JSON.parse(after.holes) as (string | null)[])[1], "the phone's kept hole 2 was written over a conceded match").toBeNull();
  expect(errors).toEqual([]);
});

test("a hole kept on the phone is not sent over a result the committee disputed meanwhile", async ({ browser, baseURL }, testInfo) => {
  test.fail(true, "FINDING (QA gate 1554, TOP): saveMatchHoles refuses an unpressed resend only over a stored 'confirmed'; over a disputed match it writes and sets it back to pending");
  test.setTimeout(150_000);
  const errors = await walk(browser, baseURL!, testInfo.project.use, async () => {
    await prisma.match.update({ where: { id: ids.match }, data: { scoreStatus: "disputed" } });
  });
  const after = await row();
  expect(after.scoreStatus, "the dispute was undone with nobody pressing anything").toBe("disputed");
  expect((JSON.parse(after.holes) as (string | null)[])[1], "the phone's kept hole 2 was written over a disputed match").toBeNull();
  expect(errors).toEqual([]);
});

test("CONTROL: a hole kept on the phone is refused in words over a result the committee signed off, and the row stands", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(150_000);
  const phone = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
  const errors: string[] = [];
  try {
    await phone.clearCookies();
    await phone.addCookies([
      { name: "ng_session", value: ailsaCookie, url: baseURL! },
      { name: "ng_active_event", value: sign(ids.event), url: baseURL! },
    ]);
    const first = await phone.newPage();
    watchPageErrors(first, errors, "Ailsa");
    await first.goto(matchUrl());
    await expect(first.getByRole("group", { name: "Who won hole 1" })).toBeVisible({ timeout: 30_000 });
    await tap(first, 1);
    await expect.poll(firstTwo, { timeout: 20_000, message: "CONTROL: hole 1 was not stored with signal" }).toBe("A,");
    await phone.setOffline(true);
    await first.evaluate(() => window.dispatchEvent(new Event("offline")));
    await tap(first, 2);
    await expect(statusLine(first)).toContainText("kept on this phone", { timeout: 20_000 });
    await first.close();

    await prisma.match.update({ where: { id: ids.match }, data: { scoreStatus: "confirmed", confirmedBy: "Zz Committee" } });

    await phone.setOffline(false);
    const second = await phone.newPage();
    watchPageErrors(second, errors, "Ailsa");
    await second.goto(matchUrl());
    // Said where the player looks, which is also what proves the resend reached the server.
    await expect(
      second.getByRole("status").filter({ hasText: /signed off/ }),
      "the kept copy was never sent again, so nothing proves the server refused it",
    ).toBeVisible({ timeout: 30_000 });
    const after = await row();
    expect(after.scoreStatus, "the resend undid the sign-off").toBe("confirmed");
    expect(await firstTwo(), "the resend wrote hole 2 over a signed-off result").toBe("A,");
    expect(errors).toEqual([]);
  } finally {
    await phone.close();
  }
});
