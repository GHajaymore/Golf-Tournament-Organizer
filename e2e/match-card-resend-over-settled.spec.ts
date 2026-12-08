import { createHmac } from "node:crypto";
import { test, expect, type Page } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { signedInNow } from "../scripts/session-cookie.mjs";
import { RECOVERED_MATCH_SETTLED, SYNC_WORDS } from "../src/lib/domain/pending-card";
import { KEPT_MATCH_SETTLED_REFUSAL } from "../src/lib/domain/kept-match-save";

/**
 * A PHONE THAT COMES BACK ONLINE DOES NOT UNDO A MATCH THE CLUB HAS SETTLED (QA gate on #1554, 7 Dec 2026, TOP).
 *
 * The finding (a wrong result): the player's own match card (`MatchKeeper`, at `/me/match`) keeps each tap on the
 * phone and sends it by itself when the signal returns, and the server's `saveMatchHoles` refused such an unpressed
 * save (one that names no starting card) only over a STORED "confirmed" (`unanchoredMatchSave`). Over a match the
 * committee had DISPUTED, or one a side had CONCEDED, it wrote: the match went back to pending with the sign-off
 * wiped, and (outside a cup) the concession was cleared. Nobody pressed anything, and nobody was told.
 *
 * The fix, in two places: the card holds a kept copy over a match drawn settled and says so in its own sentence
 * (`RECOVERED_MATCH_SETTLED`, as the staff card does), and the sink refuses any save over a settled match that was not
 * pressed on a settled card (`keptMatchSaveRefusal`, `KEPT_MATCH_SETTLED_REFUSAL`) — which is what catches a retry
 * from a page that never closed.
 *
 * The person: Zz Ailsa, signed in to the player app, keeping her own singles match. She taps hole 1 with signal
 * (stored), then hole 2 on the course with none (kept on the phone, never "Sent"). While she walks on, the committee
 * settles the match at the club: Zz Bram's side concedes, or the result is disputed.
 *
 *   CONTROL, open    nothing is settled; she opens her match again with signal, and the kept hole 2 is sent and lands.
 *                    It proves the walk's resend runs, so the held results below are the fix and not a dead resend.
 *   concession       she opens it again: the concession stands, hole 2 is not written, and the card says why
 *   dispute          the same over a disputed result
 *   signed off       the same over a result the committee signed off
 *   page left open   she never closes the page: the signal returns, the card retries by itself, and the SERVER refuses
 *                    it in words over the concession recorded meanwhile — the row untouched
 *
 * An auto-confirmed match (an effective status, never stored) is the same sink and is held by
 * `a-tap-card-resends-nothing-over-a-settled-match.audit.test.ts`: it needs a finished card and a day's wait.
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

/** Ailsa's phone, signed in, with service workers blocked — opened again from what it `kept`, when given. */
async function ailsaPhone(
  browser: import("@playwright/test").Browser,
  baseURL: string,
  project: object,
  kept?: Awaited<ReturnType<import("@playwright/test").BrowserContext["storageState"]>>,
) {
  const phone = await browser.newContext({ ...project, baseURL, serviceWorkers: "block", ...(kept ? { storageState: kept } : {}) });
  await phone.clearCookies();
  await phone.addCookies([
    { name: "ng_session", value: ailsaCookie, url: baseURL },
    { name: "ng_active_event", value: sign(ids.event), url: baseURL },
  ]);
  return phone;
}

/** Hole 1 tapped with signal and stored; hole 2 tapped with none, kept on the phone and not at the club. */
async function tapOneThenTwoOffline(phone: import("@playwright/test").BrowserContext, first: Page) {
  await first.goto(matchUrl());
  await expect(first.getByRole("group", { name: "Who won hole 1" })).toBeVisible({ timeout: 30_000 });
  await tap(first, 1);
  await expect.poll(firstTwo, { timeout: 20_000, message: "CONTROL: hole 1 was not stored with signal" }).toBe("A,");

  await phone.setOffline(true);
  await first.evaluate(() => window.dispatchEvent(new Event("offline")));
  await tap(first, 2);
  // The card's OFFLINE state, in the player's voice (`SYNC_WORDS.player.offline`: "…saved on this phone and will
  // send when it returns"). Not the staff card's words ("kept on this phone"), which this line never shows, and never
  // "Sent": a tap that reached the club reads Sent, so this fails if hole 2 went anywhere.
  await expect(statusLine(first)).toHaveText(SYNC_WORDS.player.offline, { timeout: 20_000 });
  expect(JSON.parse((await phoneCopy(first)) ?? "null")?.slice(0, 2), "the phone does not hold both taps").toEqual(["A", "A"]);
  expect(await firstTwo(), "CONTROL: hole 2 reached the club with no signal").toBe("A,");
}

/**
 * Ailsa taps hole 1 with signal and hole 2 with none, then loses the tab; the club settles the match (or not); she
 * opens it again with signal. Returns once the page has drawn the card and taken up its kept copy, with whether the
 * card said the club's copy is settled.
 */
async function walk(browser: import("@playwright/test").Browser, baseURL: string, project: object, settle: () => Promise<void>) {
  let phone = await ailsaPhone(browser, baseURL, project);
  const errors: string[] = [];
  try {
    const first = await phone.newPage();
    watchPageErrors(first, errors, "Ailsa");
    await tapOneThenTwoOffline(phone, first);
    /**
     * The tab is lost with hole 2 unsent: the WHOLE phone is put away while it still has no signal, its storage kept.
     * Not `first.close()`, which answers while the tab is still closing and outside the offline switch, so the tab can
     * send its kept hole on the way out (`staff-card-offline.spec.ts`, `putThePhoneAway`; docs/claude/e2e-traps.md).
     */
    const kept = await phone.storageState();
    await phone.close();
    expect(await firstTwo(), "the closed tab sent hole 2 on its way out: nothing is left kept on the phone").toBe("A,");

    await settle();

    // Her phone again, with signal, holding what it kept.
    phone = await ailsaPhone(browser, baseURL, project, kept);
    const second = await phone.newPage();
    watchPageErrors(second, errors, "Ailsa");
    await second.goto(matchUrl());
    await expect(second.getByRole("group", { name: /^Who won hole \d+$/ }).first()).toBeVisible({ timeout: 30_000 });
    // The card has taken the kept copy up and either sent it (the row changes) or said what it did instead.
    const said = second.getByRole("status").filter({ hasText: /Not sent|signed off|settled|changed elsewhere/ });
    await expect
      .poll(async () => (await firstTwo()) === "A,A" || (await said.count()) > 0, { timeout: 30_000, message: "the reopened card neither sent its kept hole nor said why not: this step did not run" })
      .toBe(true);
    const heldSaid = (await second.getByRole("status").filter({ hasText: RECOVERED_MATCH_SETTLED }).count()) > 0;
    return { errors, heldSaid };
  } finally {
    await phone.close();
  }
}

test("CONTROL: with nothing settled at the club, the hole kept on the phone is sent when the card is opened again", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(150_000);
  const { errors, heldSaid } = await walk(browser, baseURL!, testInfo.project.use, async () => {});
  await expect.poll(firstTwo, { timeout: 20_000, message: "the kept hole 2 never reached an open match" }).toBe("A,A");
  expect((await row()).scoreStatus).toBe("pending");
  expect(heldSaid, "an open match was called settled").toBe(false);
  expect(errors).toEqual([]);
});

test("a hole kept on the phone is not sent over a concession the club recorded meanwhile", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(150_000);
  const { errors, heldSaid } = await walk(browser, baseURL!, testInfo.project.use, async () => {
    await prisma.match.update({ where: { id: ids.match }, data: { forfeitedBy: ids.b } });
  });
  const after = await row();
  expect(after.forfeitedBy, "the concession was cleared with nobody pressing anything").toBe(ids.b);
  expect((JSON.parse(after.holes) as (string | null)[])[1], "the phone's kept hole 2 was written over a conceded match").toBeNull();
  expect(heldSaid, "the card did not say the club's copy is settled").toBe(true);
  expect(errors).toEqual([]);
});

test("a hole kept on the phone is not sent over a result the committee disputed meanwhile", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(150_000);
  const { errors, heldSaid } = await walk(browser, baseURL!, testInfo.project.use, async () => {
    await prisma.match.update({ where: { id: ids.match }, data: { scoreStatus: "disputed" } });
  });
  const after = await row();
  expect(after.scoreStatus, "the dispute was undone with nobody pressing anything").toBe("disputed");
  expect((JSON.parse(after.holes) as (string | null)[])[1], "the phone's kept hole 2 was written over a disputed match").toBeNull();
  expect(heldSaid, "the card did not say the club's copy is settled").toBe(true);
  expect(errors).toEqual([]);
});

test("a hole kept on the phone is not sent over a result the committee signed off meanwhile, and the card says why", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(150_000);
  const { errors, heldSaid } = await walk(browser, baseURL!, testInfo.project.use, async () => {
    await prisma.match.update({ where: { id: ids.match }, data: { scoreStatus: "confirmed", confirmedBy: "Zz Committee" } });
  });
  const after = await row();
  expect(after.scoreStatus, "the resend undid the sign-off").toBe("confirmed");
  expect(await firstTwo(), "the resend wrote hole 2 over a signed-off result").toBe("A,");
  expect(heldSaid, "the card did not say the club's copy is settled").toBe(true);
  expect(errors).toEqual([]);
});

test("a page left open retries by itself when the signal returns, and the club refuses it over a concession recorded meanwhile", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(150_000);
  const phone = await ailsaPhone(browser, baseURL!, testInfo.project.use);
  const errors: string[] = [];
  try {
    const page = await phone.newPage();
    watchPageErrors(page, errors, "Ailsa");
    await tapOneThenTwoOffline(phone, page);

    // The committee records Bram's concession at the club while Ailsa is still out of signal, the page open.
    await prisma.match.update({ where: { id: ids.match }, data: { forfeitedBy: ids.b } });

    // The signal returns. Nobody presses anything: the card sends its kept hole by itself, and the server says no.
    await phone.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(
      page.getByRole("status").filter({ hasText: KEPT_MATCH_SETTLED_REFUSAL }),
      "the retry was not refused in words where the player looks (or was never sent)",
    ).toBeVisible({ timeout: 30_000 });
    const after = await row();
    expect(after.forfeitedBy, "the retry cleared the concession").toBe(ids.b);
    expect(after.scoreStatus).toBe("pending");
    expect(await firstTwo(), "the retry wrote hole 2 over a conceded match").toBe("A,");
    // Still kept on the phone, for the committee to see: a refusal is not a loss.
    expect(JSON.parse((await phoneCopy(page)) ?? "null")?.slice(0, 2), "the refused holes were dropped from the phone").toEqual(["A", "A"]);
    expect(errors).toEqual([]);
  } finally {
    await phone.close();
  }
});
