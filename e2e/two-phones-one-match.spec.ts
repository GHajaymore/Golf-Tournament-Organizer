import { createHmac } from "node:crypto";
import { test, expect, closeAll, type Browser, type BrowserContext, type Page, type TestInfo } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { signedInNow } from "../scripts/session-cookie.mjs";
import { pressRadio } from "./press-radio";
import { live } from "./live";

/**
 * TWO PHONES ON ONE MATCH: A PRESS IS ABOUT THE RESULT ITS OWN SCREEN SHOWS (19 Dec 2026).
 *
 * The desk and the starter each have Score entry open on the same singles match. What one enters, the other has not seen,
 * and every press the other then makes is answered with what the club holds, and changes nothing:
 *
 *   a result against a hole      the desk's 3&2 stands; the starter's tap, and a stroke, on a blank card are refused
 *   a result against Clear       the starter's Clear is refused, naming the result: one open since before it was entered,
 *                                one on its way while it was changed, and one over a concession
 *   a confirm after it changed   Confirm result and Dispute name the new result and judge nothing; reloaded, Confirm works
 *   a list approved              two of three are signed off, and the third is named, with its new result, and still waits
 *   a player's own phone         "Confirm the result" held on the air while the result is corrected confirms nothing
 *
 * Each answer is read on the screen AND from the row. Nothing is stubbed: a save that is held goes on to the server as it
 * was sent (`holdPresses` counts it, so a hold that never fired fails the step).
 *
 * Its own club, tournaments and invented people with @example.invalid addresses, deleted afterwards. Memory: three signed-in
 * pages at most, about 450 MB.
 */

test.describe.configure({ mode: "serial" });

const prisma = new PrismaClient();
const MARK = "zz-two-phones";
const secret = process.env.AUTH_SECRET ?? "dev-secret";
const sign = (v: string) => `${v}.${createHmac("sha256", secret).update(v).digest("base64url")}`;
const fingerprint = (v: string) => createHmac("sha256", secret).update(v).digest("base64url");
const CODE = `ZZ${Array.from({ length: 6 }, () => "ABCDEFGHJKMNPQRTWXYZ2346789"[Math.floor(Math.random() * 27)]).join("")}`;
const ids = { org: "", event: "", singles: "", match: "", list: "", listed: [] as string[], codeEvent: "", codeStage: "", codeMatch: "", codeAilsa: "", codeBram: "", users: [] as string[] };
let desk = "";
let starter = "";

type Hole = "A" | "B" | "H" | null;
/** A whole card: the holes A won, then those halved, then those not played. */
const card = (won: number, halved: number, length: number): Hole[] => Array.from({ length }, (_, i) => (i < won ? "A" : i < won + halved ? "H" : null));
/** Won 3&2: three up with two to play, so sixteen holes of eighteen. */
const THREE_AND_TWO = card(3, 13, 18);
/** What the row holds of each, read by `row` below. */
const IS_3_AND_2 = { status: "pending", played: 16, aUp: 3, forfeitedBy: "" };
const IS_2_AND_1 = { status: "pending", played: 17, aUp: 2, forfeitedBy: "" };
const IS_BLANK = { status: "pending", played: 0, aUp: 0, forfeitedBy: "" };

const eventData = (name: string) => ({
  name: `${MARK} ${name}`,
  status: "live",
  shape: "single",
  format: "match",
  dates: "",
  course: "Home",
  city: "",
  address: "",
  regDeadline: "",
  shareToken: `${MARK}-${name.replace(/\s+/g, "-")}-${Date.now()}`,
  customPars: JSON.stringify(new Array(18).fill(4)),
  customYards: JSON.stringify(new Array(18).fill(380)),
  customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
});

async function field(eventId: string, tag: string, names: string[]) {
  const flight = await prisma.group.create({ data: { eventId, name: "Group A", position: 0 } });
  const players: string[] = [];
  for (const [i, name] of names.entries()) {
    const p = await prisma.player.create({
      data: { eventId, groupId: flight.id, name, email: `${MARK}-${tag}-${i}@example.invalid`, status: "confirmed", seed: i + 1, handicap: 0 },
    });
    players.push(p.id);
  }
  const draw = async (stageId: string, a: string, b: string, holes: Hole[]) =>
    (
      await prisma.match.create({
        data: { eventId, stageId, groupId: flight.id, round: 1, playerAId: a, playerBId: b, teamAId: "", teamBId: "", holes: JSON.stringify(holes) },
      })
    ).id;
  return { players, draw };
}

test.beforeAll(async () => {
  const org = await prisma.organization.create({ data: { name: `${MARK} society`, kind: "society" } });
  ids.org = org.id;

  // The desk's tournament: one match alone in its round, and a round of fifteen with three results waiting.
  const event = await prisma.event.create({ data: { organizationId: org.id, ...eventData("Autumn Singles") } });
  ids.event = event.id;
  const round = (position: number, description: string) =>
    prisma.stage.create({ data: { eventId: event.id, position, type: "Round Robin", format: "Match Play", description, scoringBasis: "gross", holes: 18 } });
  ids.singles = (await round(0, "Zz the one match")).id;
  ids.list = (await round(1, "Zz the long list")).id;
  const { players, draw } = await field(event.id, "desk", ["Zz Ailsa", "Zz Bram", "Zz Edda", "Zz Finn", "Zz Gwen", "Zz Hugh"]);
  ids.match = await draw(ids.singles, players[0], players[1], card(0, 0, 18));
  for (let a = 0; a < players.length; a += 1) {
    for (let b = a + 1; b < players.length; b += 1) {
      // Ailsa v Bram, Edda v Finn and Gwen v Hugh are played; the other twelve are not.
      const played = a % 2 === 0 && b === a + 1;
      const id = await draw(ids.list, players[a], players[b], played ? THREE_AND_TWO : card(0, 0, 18));
      if (played) ids.listed.push(id);
    }
  }
  for (const name of ["Zz Desk", "Zz Starter"]) {
    const email = `${MARK}-${name.slice(3).toLowerCase()}@example.invalid`;
    const user = await prisma.user.create({ data: { email, name, password: "x:unusable" } });
    ids.users.push(user.id);
    await prisma.account.create({ data: { eventId: event.id, email, name, role: "admin" } });
  }
  [desk, starter] = ids.users.map((id) => sign(signedInNow(id)));

  // A tournament scored by the players on a round code, whose other side checks the result.
  const codeEvent = await prisma.event.create({
    data: {
      organizationId: org.id,
      ...eventData("Code Singles"),
      playerAccess: "code",
      scoreEntryBy: "players",
      scoreEntryWindow: "during",
      scoreApproval: "players",
      attestBy: "marker",
    },
  });
  ids.codeEvent = codeEvent.id;
  ids.codeStage = (
    await prisma.stage.create({
      data: {
        eventId: codeEvent.id,
        position: 0,
        type: "Single Match Stage",
        format: "Match Play",
        description: "Zz the code round",
        scoringBasis: "gross",
        holes: 9,
        nine: "front",
        accessCode: CODE,
        scoreKeeping: "group",
        endCheck: "on",
      },
    })
  ).id;
  const pair = await field(codeEvent.id, "code", ["Zz Ailsa", "Zz Bram"]);
  [ids.codeAilsa, ids.codeBram] = pair.players;
  ids.codeMatch = await pair.draw(ids.codeStage, ids.codeAilsa, ids.codeBram, card(0, 0, 9));
});

test.afterAll(async () => {
  try {
    await prisma.event.deleteMany({ where: { id: { in: [ids.event, ids.codeEvent].filter(Boolean) } } });
    if (ids.users.length) await prisma.user.deleteMany({ where: { id: { in: ids.users } } });
    if (ids.org) await prisma.organization.deleteMany({ where: { id: ids.org } });
  } finally {
    await prisma.$disconnect();
  }
});

test.beforeEach(async () => {
  await prisma.matchScorecard.deleteMany({ where: { matchId: ids.match } });
  await prisma.match.update({
    where: { id: ids.match },
    data: {
      holes: JSON.stringify(card(0, 0, 18)),
      resultOnly: "",
      forfeitedBy: "",
      scoreStatus: "pending",
      scoredAt: null,
      confirmedById: null,
      confirmedBy: "",
      attestedBy: "[]",
    },
  });
});

const row = async (id = ids.match) => {
  const m = await prisma.match.findUniqueOrThrow({ where: { id }, select: { holes: true, scoreStatus: true, forfeitedBy: true } });
  const holes = JSON.parse(m.holes) as Hole[];
  return {
    status: m.scoreStatus,
    played: holes.filter((h) => h !== null).length,
    aUp: holes.filter((h) => h === "A").length - holes.filter((h) => h === "B").length,
    forfeitedBy: m.forfeitedBy,
  };
};

/** A phone of its own: its own cookies, and no service worker, which would send a held save past the page. */
async function ownBrowser(browser: Browser, info: TestInfo, cookies: Array<{ name: string; value: string }>): Promise<BrowserContext> {
  const baseURL = info.project.use.baseURL!;
  const ctx = await browser.newContext({ ...info.project.use, baseURL, storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });
  await ctx.addCookies(cookies.map((c) => ({ ...c, url: baseURL })));
  return ctx;
}

async function phone(browser: Browser, info: TestInfo, cookies: Array<{ name: string; value: string }>, errors: string[], who: string): Promise<Page> {
  const page = await (await ownBrowser(browser, info, cookies)).newPage();
  watchPageErrors(page, errors, who);
  return page;
}

const staffPhone = (browser: Browser, info: TestInfo, session: string, errors: string[], who: string) =>
  phone(browser, info, [{ name: "ng_session", value: session }, { name: "ng_active_event", value: sign(ids.event) }], errors, who);

const clear = (page: Page) => page.getByRole("button", { name: "Clear", exact: true });
/** The match's own tag; the list beside it carries one too. */
const tag = (page: Page, label: string) => page.locator(".tag", { hasText: label }).last();
const says = (page: Page, words: string | RegExp) => expect(page.getByText(words).first()).toBeVisible({ timeout: 20_000 });

/** Score entry, opened afresh and taken over by React. */
async function openEntry(page: Page, stageId: string) {
  await page.goto(`/entry?round=${stageId}&bust=${Date.now()}`);
  await expect(clear(page), "Score entry does not draw the match").toBeVisible({ timeout: 30_000 });
  await live(clear(page), "the match's card");
}

/** Opens the Final result form (once a page). */
async function openResultForm(page: Page) {
  await page.getByRole("button", { name: /Enter it a different way/ }).click();
  await page.getByRole("button", { name: /Final result only/ }).click();
}

/** Ailsa's win by this margin, entered on this phone and kept by the club. */
async function ailsaWins(page: Page, margin: string, kept: typeof IS_BLANK, id = ids.match) {
  await pressRadio(page.getByRole("radio", { name: "Zz Ailsa" }));
  await page.getByPlaceholder("3&2").fill(margin);
  await page.getByRole("button", { name: /Apply result/ }).click();
  await expect.poll(() => row(id), { timeout: 20_000, message: `the ${margin} was not stored` }).toEqual(kept);
  await expect(tag(page, "Pending confirmation")).toBeVisible({ timeout: 20_000 });
}

/** This page's presses wait at the network until `letGo()`; everything else goes as it is. */
async function holdPresses(page: Page) {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  let held = 0;
  await page.route("**/*", async (route) => {
    const req = route.request();
    if (req.method() !== "POST" || !req.headers()["next-action"]) return route.continue();
    held += 1;
    await gate;
    await route.continue().catch(() => {});
  });
  return { letGo: () => release(), held: () => held };
}

test("a result entered on one phone is not written over by a hole or a stroke from another that never saw it", async ({ browser }, info) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  const a = await staffPhone(browser, info, desk, errors, "the desk");
  const b = await staffPhone(browser, info, starter, errors, "the starter");
  const c = await staffPhone(browser, info, starter, errors, "the starter's other phone");
  try {
    await test.step("all three open the blank match; the desk enters 3&2", async () => {
      await openEntry(a, ids.singles);
      await openEntry(b, ids.singles);
      await openEntry(c, ids.singles);
      await openResultForm(a);
      await ailsaWins(a, "3&2", IS_3_AND_2);
    });

    await test.step("the starter taps the 1st to Bram: refused in words, and the result stands", async () => {
      await b.getByRole("button", { name: "Hole 1 to Zz Bram", exact: true }).click();
      await says(b, /This match was changed elsewhere/);
      expect(await row(), "a hole from a blank card was written over the desk's result").toEqual(IS_3_AND_2);
    });

    await test.step("a stroke typed on a blank full card: refused naming the result, and no card is kept", async () => {
      await c.getByRole("button", { name: /Enter it a different way/ }).click();
      await c.getByRole("button", { name: /Full scorecard/ }).click();
      await c.getByRole("button", { name: "Full card", exact: true }).click();
      await c.locator("input[data-score-cell]").first().fill("5");
      await says(c, /This match already has a result: Zz Ailsa won 3&2\. Your strokes were not saved over it\./);
      expect(await row(), "a stroke was worked out over the desk's result").toEqual(IS_3_AND_2);
      expect(await prisma.matchScorecard.count({ where: { matchId: ids.match } }), "a refused stroke left a card behind").toBe(0);
    });

    await test.step("reloaded, the starter reads the desk's result", async () => {
      await openEntry(b, ids.singles);
      await expect(tag(b, "Pending confirmation")).toBeVisible({ timeout: 20_000 });
      expect(await row()).toEqual(IS_3_AND_2);
    });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await closeAll(a.context(), b.context(), c.context());
  }
});

test("Clear takes off only what its own screen shows: not a result, a changed result or a concession it never saw", async ({ browser }, info) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  const a = await staffPhone(browser, info, desk, errors, "the desk");
  const b = await staffPhone(browser, info, starter, errors, "the starter");
  try {
    await test.step("Clear on a card opened blank: the 3&2 entered since is named, and stays", async () => {
      await openEntry(a, ids.singles);
      await openEntry(b, ids.singles);
      await openResultForm(a);
      await ailsaWins(a, "3&2", IS_3_AND_2);
      await clear(b).click();
      await says(b, /This match has a result you have not seen: Zz Ailsa won 3&2\. Nothing was cleared\./);
      expect(await row(), "a Clear took off a result nobody on that phone had seen").toEqual(IS_3_AND_2);
    });

    await test.step("a Clear on its way while the result is changed takes off nothing", async () => {
      await ailsaWins(a, "2&1", IS_2_AND_1);
      await openEntry(b, ids.singles);
      await expect(tag(b, "Pending confirmation"), "CONTROL: the starter does not see the 2&1").toBeVisible({ timeout: 20_000 });
      const hold = await holdPresses(b);
      await clear(b).click();
      await expect.poll(hold.held, { timeout: 15_000, message: "the Clear never left the phone: this step did not run" }).toBeGreaterThan(0);
      await ailsaWins(a, "3&2", IS_3_AND_2);
      hold.letGo();
      await says(b, /This match has a result you have not seen: Zz Ailsa won 3&2\. Nothing was cleared\./);
      expect(await row(), "a Clear of the 2&1 took off the 3&2").toEqual(IS_3_AND_2);
      await b.unroute("**/*");
    });

    await test.step("reloaded, the starter sees the result and clears it", async () => {
      await openEntry(b, ids.singles);
      await expect(tag(b, "Pending confirmation")).toBeVisible({ timeout: 20_000 });
      await clear(b).click();
      await expect.poll(() => row(), { timeout: 20_000, message: "a Clear of the result on the screen did not empty it" }).toEqual(IS_BLANK);
      await says(b, /Holes won — .* 0 · .* 0/);
    });

    await test.step("a concession the starter was not told of is kept, and named", async () => {
      await openEntry(b, ids.singles);
      await openEntry(a, ids.singles);
      await a.getByRole("button", { name: /Bram concedes/ }).click();
      await a.getByRole("button", { name: "Record it" }).click();
      await expect.poll(async () => (await row()).forfeitedBy, { timeout: 20_000, message: "CONTROL: the concession was not stored" }).not.toBe("");
      const conceded = await row();
      await clear(b).click();
      await says(b, /This match has a result you have not seen: Zz Ailsa won by concession\. Nothing was cleared\./);
      expect(await row(), "a Clear over a blank card took off a concession").toEqual(conceded);
    });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await closeAll(a.context(), b.context());
  }
});

test("Confirm result and Dispute are about the result on the screen: one changed since is named, and judged only after a reload", async ({ browser }, info) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  const a = await staffPhone(browser, info, desk, errors, "the desk");
  const b = await staffPhone(browser, info, starter, errors, "the starter");
  try {
    await test.step("the starter reads 3&2; the desk corrects it to 2&1", async () => {
      await openEntry(a, ids.singles);
      await openResultForm(a);
      await ailsaWins(a, "3&2", IS_3_AND_2);
      await openEntry(b, ids.singles);
      await expect(tag(b, "Pending confirmation")).toBeVisible({ timeout: 20_000 });
      await ailsaWins(a, "2&1", IS_2_AND_1);
    });

    await test.step("Confirm result signs nothing, and says what the result is now", async () => {
      await b.getByRole("button", { name: "Confirm result" }).click();
      await says(b, /This match has a result you have not seen: Zz Ailsa won 2&1\. Nothing was confirmed\./);
      await expect(tag(b, "Pending confirmation"), "the screen says confirmed over a result that is not").toBeVisible();
      expect(await row(), "a result nobody on that phone had seen was confirmed").toEqual(IS_2_AND_1);
    });

    await test.step("Dispute holds nothing off the board either", async () => {
      await b.getByRole("button", { name: "Dispute", exact: true }).click();
      await says(b, /This match has a result you have not seen: Zz Ailsa won 2&1\. Nothing was disputed\./);
      expect(await row(), "a result nobody on that phone had seen was disputed").toEqual(IS_2_AND_1);
    });

    await test.step("reloaded, the starter confirms the 2&1", async () => {
      await openEntry(b, ids.singles);
      await b.getByRole("button", { name: "Confirm result" }).click();
      await expect(tag(b, "Confirmed")).toBeVisible({ timeout: 20_000 });
      expect(await row()).toEqual({ ...IS_2_AND_1, status: "confirmed" });
    });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await closeAll(a.context(), b.context());
  }
});

test("a list approved signs off only the results it showed, and names the one that changed", async ({ browser }, info) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  const a = await staffPhone(browser, info, desk, errors, "the desk");
  const b = await staffPhone(browser, info, starter, errors, "the starter");
  const waiting = (page: Page, n: number) => page.getByRole("button", { name: `Awaiting approval ${n}`, exact: true });
  const changed = ids.listed[0];
  try {
    await test.step("both open the round; the desk corrects Ailsa v Bram to 2&1", async () => {
      await openEntry(a, ids.list);
      await openEntry(b, ids.list);
      await waiting(b, 3).click();
      await waiting(a, 3).click();
      await a.getByRole("button", { name: /Zz Ailsa v Zz Bram/ }).click();
      await openResultForm(a);
      await ailsaWins(a, "2&1", IS_2_AND_1, changed);
    });

    await test.step("the starter approves the three it shows: two are signed off, the third is named", async () => {
      await b.getByRole("button", { name: "Approve 3 shown results" }).click();
      await says(b, "Approved 2 results. Not approved: Zz Ailsa v Zz Bram (the result is now: Zz Ailsa won 2&1). Reload to see what changed.");
      await expect(waiting(b, 1), "the list marks a match approved that is not").toBeVisible({ timeout: 20_000 });
      expect(await row(changed), "a result the starter never saw was signed off").toEqual(IS_2_AND_1);
      for (const id of ids.listed.slice(1)) expect((await row(id)).status, "a result the starter did see was left out").toBe("confirmed");
    });

    await test.step("reloaded, the third is approved too", async () => {
      await openEntry(b, ids.list);
      await waiting(b, 1).click();
      await b.getByRole("button", { name: "Approve 1 shown result" }).click();
      await says(b, "Approved 1 result.");
      expect(await row(changed)).toEqual({ ...IS_2_AND_1, status: "confirmed" });
    });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await closeAll(a.context(), b.context());
  }
});

test("a player's Confirm on its way while the result is corrected confirms nothing, and says the new one", async ({ browser }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  const entered = (holes: Hole[]) =>
    prisma.match.update({ where: { id: ids.codeMatch }, data: { holes: JSON.stringify(holes), enteredById: ids.codeAilsa, scoreStatus: "pending", scoredAt: new Date() } });
  // Ailsa's phone entered it: 5&4, five up with four to play.
  await entered(card(5, 0, 9));
  // The play session a phone holds once its player has tapped their name (`createPlaySession`).
  const session = sign(`${ids.codeStage}:${ids.codeBram}:${Date.now() + 12 * 60 * 60 * 1000}:${fingerprint(`round-code:${CODE}`).slice(0, 16)}`);
  const bram = await phone(browser, info, [{ name: "ng_play", value: session }], errors, "Bram's phone");
  try {
    const check = bram.getByRole("region", { name: "Check the result" });
    const confirm = check.getByRole("button", { name: "Confirm the result" });
    await test.step("Bram's phone asks about the 5&4 it shows", async () => {
      await bram.goto(`/play?bust=${Date.now()}`);
      await expect(check.locator('[data-check="result"]')).toContainText("5&4", { timeout: 30_000 });
      await live(confirm, "Confirm the result");
    });

    await test.step("his Confirm is held; Ailsa's phone corrects the result to 4&3; the Confirm lands on neither", async () => {
      const hold = await holdPresses(bram);
      await confirm.click();
      await expect.poll(hold.held, { timeout: 15_000, message: "the Confirm never left the phone: this step did not run" }).toBeGreaterThan(0);
      await entered(card(4, 2, 9));
      hold.letGo();
      await expect(check).toContainText("This match has a result you have not seen: Zz Ailsa won 4&3. Nothing was confirmed.", { timeout: 20_000 });
      expect((await row(ids.codeMatch)).status, "a result Bram never saw was confirmed in his name").toBe("pending");
      await bram.unroute("**/*");
    });

    await test.step("his phone now asks about the 4&3, and he confirms that", async () => {
      await bram.goto(`/play?bust=${Date.now()}`);
      await expect(check.locator('[data-check="result"]')).toContainText("4&3", { timeout: 30_000 });
      await live(confirm, "Confirm the result");
      await confirm.click();
      await expect(check).toContainText("Both sides agree. The result is confirmed.", { timeout: 20_000 });
      expect((await row(ids.codeMatch)).status).toBe("confirmed");
    });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await closeAll(bram.context());
  }
});
