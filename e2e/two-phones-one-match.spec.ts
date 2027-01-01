import { createHmac } from "node:crypto";
import { test, expect, closeAll, type Browser, type BrowserContext, type Page, type TestInfo } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { signedInNow } from "../scripts/session-cookie.mjs";
import { pressRadio } from "./press-radio";
import { live } from "./live";
import { keepCardOf } from "./keep-on-play";
import { concedesAsItIsSaved } from "./concedes-as-it-is-saved";
import { NO_NINES, readResultOnly, resultOnlyColumn } from "../src/lib/domain/result-only";

/**
 * TWO PHONES ON ONE MATCH: A PRESS IS ABOUT THE RESULT ITS OWN SCREEN SHOWS (19 Dec 2026).
 *
 * The desk and the starter each have Score entry open on the same singles match. What one enters, the other has not seen,
 * and every press the other then makes is answered with what the club holds, and changes nothing:
 *
 *   a result against a hole      the desk's 3&2 stands; the starter's tap, and a stroke, on a blank card are refused
 *   a result against Clear       the starter's Clear is refused, naming the result: one open since before it was entered,
 *                                one on its way while it was changed, and one over a concession
 *   a Clear with no answer       the club cleared it and the desk never heard; the starter begins it again, on one player's
 *                                strokes or on taps; the desk's second Clear is refused until it has reloaded and seen them
 *   a Clear with no answer,      a 3&2 with a stroke or a hole over it that had no signal: Clear lands, its answer is lost, and the
 *   over a score not saved       stroke or the hole is taken off with the signal back. Nobody enters a result, so the club has none
 *   a score over a result        a stroke, and a hole, put over the desk's 3&2 and taken off again with nothing else pressed: the
 *                                club has the 3&2 back, the screen shows it, and nothing waits to be saved
 *   a confirm after it changed   Confirm result and Dispute name the new result and judge nothing; reloaded, Confirm works
 *   a result against a           Bram's concession is recorded as the desk's result for him is being saved: the desk is asked,
 *   concession                   by name. No leaves the concession; yes, the Committee's decision, replaces it
 *   the same, recorded hours     the starter's page is from before it: asked at every press, and a no leaves it. Reloaded, the page
 *   before                       draws “Conceded by”, and the result then replaces it with no question
 *   a hole over a concession     an organizer keeps his own halved match on his phone, and Bram has conceded it. A hole tapped and
 *                                taken off leaves the concession: the phone sends the result back by itself, and nobody pressed one
 *   a list approved              two of three are signed off, and the third is named, with its new result, and still waits
 *   a player's own phone         "Confirm the result", and "That's not right", held on the air while the result is corrected
 *                                judge nothing
 *   a phone with no signal       a player's stroke kept through the desk's 3&2: the result stands, the phone says it and keeps
 *                                the stroke, does not send it over and over, and it goes in by itself once the desk clears the
 *                                match. From the round code, and signed in at My match
 *
 * Each answer is read on the screen AND from the row. Nothing is stubbed: a save that is held goes on to the server as it
 * was sent (`holdPresses` counts it, so a hold that never fired fails the step), and an answer that is lost was given first.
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
const newCode = () => `ZZ${Array.from({ length: 6 }, () => "ABCDEFGHJKMNPQRTWXYZ2346789"[Math.floor(Math.random() * 27)]).join("")}`;
const CODE = newCode();
const CARDS_CODE = newCode();
const ids = { org: "", event: "", singles: "", match: "", list: "", listed: [] as string[], codeEvent: "", codeStage: "", codeMatch: "", codeAilsa: "", codeBram: "", cardsEvent: "", cardsStage: "", cardsMatch: "", users: [] as string[] };
let desk = "";
let starter = "";
/** Bram, signed in as himself at the tournament kept on stroke cards. */
let bramSignedIn = "";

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

  // A tournament whose players keep their own strokes, on a round code or signed in; the desk may enter a result.
  const cardsEvent = await prisma.event.create({
    data: {
      organizationId: org.id,
      ...eventData("Stroke Cards"),
      playerAccess: "code",
      scoreEntryBy: "players",
      scoreEntryWindow: "during",
    },
  });
  ids.cardsEvent = cardsEvent.id;
  ids.cardsStage = (
    await prisma.stage.create({
      data: {
        eventId: cardsEvent.id,
        position: 0,
        type: "Round Robin",
        format: "Match Play",
        description: "Zz the stroke cards",
        scoringBasis: "gross",
        scoreInput: "gross-cards",
        matchKeptBy: "cards",
        holes: 18,
        accessCode: CARDS_CODE,
        lineupPublished: true,
      },
    })
  ).id;
  const onCards = await field(cardsEvent.id, "cards", ["Zz Ailsa", "Zz Bram"]);
  ids.cardsMatch = await onCards.draw(ids.cardsStage, onCards.players[0], onCards.players[1], card(0, 0, 18));
  await prisma.account.create({ data: { eventId: cardsEvent.id, email: `${MARK}-desk@example.invalid`, name: "Zz Desk", role: "admin" } });
  // Signed in at the address his own entry carries (`field`).
  const bram = await prisma.user.create({ data: { email: `${MARK}-cards-1@example.invalid`, name: "Zz Bram", password: "x:unusable" } });
  ids.users.push(bram.id);
  await prisma.account.create({ data: { eventId: cardsEvent.id, email: bram.email, name: "Zz Bram", role: "player" } });
  bramSignedIn = sign(signedInNow(bram.id));
});

test.afterAll(async () => {
  try {
    await prisma.event.deleteMany({ where: { id: { in: [ids.event, ids.codeEvent, ids.cardsEvent].filter(Boolean) } } });
    if (ids.users.length) await prisma.user.deleteMany({ where: { id: { in: ids.users } } });
    if (ids.org) await prisma.organization.deleteMany({ where: { id: ids.org } });
  } finally {
    await prisma.$disconnect();
  }
});

test.beforeEach(async () => {
  const shared = { in: [ids.match, ids.cardsMatch] };
  await prisma.matchScorecard.deleteMany({ where: { matchId: shared } });
  await prisma.match.updateMany({
    where: { id: shared },
    data: {
      holes: JSON.stringify(card(0, 0, 18)),
      resultOnly: "",
      under: "",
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

const staffPhone = (browser: Browser, info: TestInfo, session: string, errors: string[], who: string, eventId = ids.event) =>
  phone(browser, info, [{ name: "ng_session", value: session }, { name: "ng_active_event", value: sign(eventId) }], errors, who);

const clear = (page: Page) => page.getByRole("button", { name: "Clear", exact: true });
/** Clear asks first, on the line under it. */
const pressClear = async (page: Page) => {
  await clear(page).click();
  await page.getByRole("button", { name: "Clear the match", exact: true }).click();
};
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
      await pressClear(b);
      await says(b, /This match has a result you have not seen: Zz Ailsa won 3&2\. Nothing was cleared\./);
      expect(await row(), "a Clear took off a result nobody on that phone had seen").toEqual(IS_3_AND_2);
    });

    await test.step("a Clear on its way while the result is changed takes off nothing", async () => {
      await ailsaWins(a, "2&1", IS_2_AND_1);
      await openEntry(b, ids.singles);
      await expect(tag(b, "Pending confirmation"), "CONTROL: the starter does not see the 2&1").toBeVisible({ timeout: 20_000 });
      const hold = await holdPresses(b);
      await pressClear(b);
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
      await pressClear(b);
      await expect.poll(() => row(), { timeout: 20_000, message: "a Clear of the result on the screen did not empty it" }).toEqual(IS_BLANK);
      await says(b, /Holes won — .* 0 · .* 0/);
    });

    await test.step("a concession the starter was not told of is kept, and named", async () => {
      await openEntry(b, ids.singles);
      await openEntry(a, ids.singles);
      await a.getByRole("button", { name: /Zz B\. concedes/ }).click();
      await a.getByRole("button", { name: "Record it" }).click();
      await expect.poll(async () => (await row()).forfeitedBy, { timeout: 20_000, message: "CONTROL: the concession was not stored" }).not.toBe("");
      const conceded = await row();
      await pressClear(b);
      await says(b, /This match has a result you have not seen: Zz Ailsa won by concession\. Nothing was cleared\./);
      expect(await row(), "a Clear over a blank card took off a concession").toEqual(conceded);
    });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await closeAll(a.context(), b.context());
  }
});

test("a Clear whose answer never came back, pressed again: what the other phone entered since stands, and is cleared only once it has been seen", async ({ browser }, info) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  const a = await staffPhone(browser, info, desk, errors, "the desk");
  const b = await staffPhone(browser, info, starter, errors, "the starter");
  /** A card as far as its last hole with anything on it. */
  const played = <T>(json: string) => {
    const holes = JSON.parse(json) as (T | null)[];
    return holes.slice(0, holes.reduce<number>((n, h, i) => (h === null ? n : i + 1), 0));
  };
  /** Everything the club holds of the match: who won each hole, and each stroke card. */
  const held = async () => {
    const { holes } = await prisma.match.findUniqueOrThrow({ where: { id: ids.match }, select: { holes: true } });
    const cards = await prisma.matchScorecard.findMany({ where: { matchId: ids.match }, orderBy: { slot: "asc" }, select: { slot: true, strokes: true } });
    return { holes: played<Hole>(holes), cards: cards.map((c) => `${c.slot}: ${played<number>(c.strokes).join(" ")}`) };
  };
  const NOTHING = { holes: [], cards: [] };
  const holeTo = (page: Page, n: number, who: string) => page.getByRole("button", { name: `Hole ${n} to ${who}`, exact: true });
  try {
    await test.step("the desk opens a match three holes old, on strokes, and presses Clear: it lands, and the answer is lost on its way back", async () => {
      const strokes = (each: number) => JSON.stringify(Array.from({ length: 18 }, (_, i) => (i < 3 ? each : null)));
      await prisma.matchScorecard.createMany({
        data: [
          { eventId: ids.event, matchId: ids.match, slot: "A", strokes: strokes(4) },
          { eventId: ids.event, matchId: ids.match, slot: "B", strokes: strokes(5) },
        ],
      });
      await prisma.match.update({ where: { id: ids.match }, data: { holes: JSON.stringify(card(3, 0, 18)) } });
      await openEntry(a, ids.singles);
      await says(a, /Holes won — .* 3 · .* 0(?!\d)/);
      let lost = 0;
      await a.route("**/*", async (route) => {
        const req = route.request();
        if (req.method() !== "POST" || !req.headers()["next-action"]) return route.continue();
        // The club has the press and has answered it in full; only then is the answer dropped.
        await route.fetch();
        lost += 1;
        await route.abort();
      });
      await pressClear(a);
      await says(a, "We cannot tell whether that match was cleared. Reload to see what the club holds before you press Clear again.");
      expect(lost, "CONTROL: no answer was lost, so this step did not run").toBeGreaterThan(0);
      await a.unroute("**/*");
      expect(await held(), "CONTROL: the Clear whose answer was lost did not land").toEqual(NOTHING);
    });

    await test.step("the starter enters one player's 6 on the 1st; Clear pressed again at the desk is refused, and the 6 stands", async () => {
      await openEntry(b, ids.singles);
      await b.getByRole("button", { name: /Enter it a different way/ }).click();
      await b.getByRole("button", { name: /Full scorecard/ }).click();
      await b.getByRole("button", { name: "Full card", exact: true }).click();
      const first = b.locator("main input[data-score-cell]").first();
      await first.fill("6");
      await expect.poll(held, { timeout: 20_000, message: "CONTROL: the starter's 6 was not stored" }).toEqual({ holes: [], cards: ["A: 6"] });
      await pressClear(a);
      await says(a, "This match has scores you have not seen, on 1 hole. Nothing was cleared. Reload to see them, then clear it if that is right.");
      expect(await held(), "a second Clear took off a stroke the desk had never seen").toEqual({ holes: [], cards: ["A: 6"] });
      // The starter, who can see it, takes it off.
      await pressClear(b);
      await expect(first, "the starter's own Clear did not empty the card").toHaveValue("", { timeout: 20_000 });
      expect(await held()).toEqual(NOTHING);
    });

    await test.step("the starter taps two holes to Bram; Clear pressed again at the desk is refused, and they stand", async () => {
      await openEntry(b, ids.singles);
      await holeTo(b, 1, "Zz Bram").click();
      await holeTo(b, 2, "Zz Bram").click();
      await expect.poll(held, { timeout: 20_000, message: "CONTROL: the starter's two holes were not stored" }).toEqual({ holes: ["B", "B"], cards: [] });
      await pressClear(a);
      await says(a, "This match has scores you have not seen, on 2 holes. Nothing was cleared. Reload to see them, then clear it if that is right.");
      expect(await held(), "a second Clear emptied a match the starter had begun again").toEqual({ holes: ["B", "B"], cards: [] });
    });

    await test.step("reloaded, the desk reads the starter's two holes and nothing of the old card; a hole tapped changes that hole only", async () => {
      await openEntry(a, ids.singles);
      await says(a, /Holes won — .* 0 · .* 2(?!\d)/);
      for (const n of [1, 2]) await expect(holeTo(a, n, "Zz Bram"), `the ${n} does not show who won it`).toHaveAttribute("aria-pressed", "true");
      await expect(holeTo(a, 3, "Zz Ailsa"), "a hole of the old card came back").toHaveAttribute("aria-pressed", "false");
      await expect(a.getByText(/Not saved yet/), "something of the old card is waiting to be sent").toHaveCount(0);
      await holeTo(a, 3, "Zz Ailsa").click();
      await expect.poll(held, { timeout: 20_000, message: "the desk's hole was not stored by itself" }).toEqual({ holes: ["B", "B", "A"], cards: [] });
    });

    await test.step("CONTROL: the desk has now seen it all, and Clear takes it off", async () => {
      await pressClear(a);
      await says(a, /Holes won — .* 0 · .* 0(?!\d)/);
      expect(await held(), "a Clear of what the screen shows did not empty the match").toEqual(NOTHING);
    });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await closeAll(a.context(), b.context());
  }
});

test("a result cleared with no answer, and a stroke or a hole put over it and taken off: the club is not given the result back", async ({ browser }, info) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  const a = await staffPhone(browser, info, desk, errors, "the desk");
  /** Until `back`, a press never leaves (none), or is done at the club and its answer dropped (answer lost). */
  const signal = async (how: "none" | "answer lost") => {
    let failed = 0;
    await a.route("**/*", async (route) => {
      const req = route.request();
      if (req.method() !== "POST" || !req.headers()["next-action"]) return route.continue();
      if (how === "answer lost") await route.fetch();
      failed += 1;
      await route.abort();
    });
    return { failed: () => failed, back: () => a.unroute("**/*") };
  };
  /** The 3&2 as the match's own head has it. */
  const onTheScreen = a.getByText("16 played · 2 to play");
  const held = async () => {
    const { resultOnly } = await prisma.match.findUniqueOrThrow({ where: { id: ids.match }, select: { resultOnly: true } });
    return { ...(await row()), isAResult: resultOnly !== "" };
  };
  const firstStroke = a.locator("main input[data-score-cell]").first();
  const firstToBram = a.getByRole("button", { name: "Hole 1 to Zz Bram", exact: true });
  const scores = [
    { what: "a stroke", when: "before", putOn: () => firstStroke.fill("5"), takeOff: () => firstStroke.fill("") },
    { what: "a hole", when: "after", putOn: () => firstToBram.click(), takeOff: () => firstToBram.click() },
  ];
  try {
    for (const { what, when, putOn, takeOff } of scores) {
      const withNoSignal = async () => {
        const none = await signal("none");
        await putOn();
        await expect.poll(none.failed, { timeout: 15_000, message: `CONTROL: ${what} was never sent, so this step did not run` }).toBeGreaterThan(0);
        await expect(onTheScreen, `CONTROL: ${what} is not over the result`).toHaveCount(0);
        await none.back();
      };
      await test.step(`the desk opens a match held as 3&2, to put ${what} over it`, async () => {
        await prisma.matchScorecard.deleteMany({ where: { matchId: ids.match } });
        await openEntry(a, ids.singles);
        await openResultForm(a);
        await ailsaWins(a, "3&2", IS_3_AND_2);
        await openEntry(a, ids.singles);
        await expect(onTheScreen).toBeVisible({ timeout: 20_000 });
        expect(await held(), "CONTROL: it is not held as a Final result").toEqual({ ...IS_3_AND_2, isAResult: true });
        if (what === "a stroke") {
          await a.getByRole("button", { name: /Enter it a different way/ }).click();
          await a.getByRole("button", { name: /Full scorecard/ }).click();
          await a.getByRole("button", { name: "Full card", exact: true }).click();
        }
      });

      await test.step(`Clear lands and its answer is lost; ${what}, put on ${when} it with no signal, never got there`, async () => {
        if (when === "before") await withNoSignal();
        const lost = await signal("answer lost");
        await pressClear(a);
        await says(a, "We cannot tell whether that match was cleared. Reload to see what the club holds before you press Clear again.");
        expect(lost.failed(), "CONTROL: no answer was lost, so this step did not run").toBeGreaterThan(0);
        await lost.back();
        if (when === "after") await withNoSignal();
        expect(await held(), "CONTROL: the Clear whose answer was lost did not land").toEqual({ ...IS_BLANK, isAResult: false });
      });

      await test.step(`${what} is taken off with the signal back: the club has no result, and the screen shows none`, async () => {
        await takeOff();
        // The first save since the page was opened that is answered: whatever it starts after it is answered too.
        await expect(a.getByRole("status").filter({ hasText: /^\s*Saved/ }).first(), "taking it off was not saved").toBeVisible({ timeout: 20_000 });
        expect(await held(), "a result nobody entered after the Clear is at the club").toEqual({ ...IS_BLANK, isAResult: false });
        await expect(onTheScreen, "the cleared result is back on the screen").toHaveCount(0);
        await expect(a.getByText(/Not saved yet/), "something is still waiting to be sent").toHaveCount(0);
      });
    }
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await closeAll(a.context());
  }
});

test("a result comes back when the stroke or the hole put over it is taken off, with nothing else pressed", async ({ browser }, info) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  const a = await staffPhone(browser, info, desk, errors, "the desk");
  /** The 3&2 as the match's own head has it. */
  const onTheScreen = a.getByText("16 played · 2 to play");
  const held = async () => {
    // The mark holds only while the card is the one it names, so it is asked the way the app asks it.
    const mark = await prisma.match.findUniqueOrThrow({ where: { id: ids.match }, select: { holes: true, resultOnly: true } });
    return { ...(await row()), isAResult: readResultOnly(mark) !== null };
  };
  const RESULT = { ...IS_3_AND_2, isAResult: true };
  const firstStroke = a.locator("main input[data-score-cell]").first();
  const firstToBram = a.getByRole("button", { name: "Hole 1 to Zz Bram", exact: true });
  const fullCard = async () => {
    await a.getByRole("button", { name: /Enter it a different way/ }).click();
    await a.getByRole("button", { name: /Full scorecard/ }).click();
    await a.getByRole("button", { name: "Full card", exact: true }).click();
  };
  const over = [
    { what: "a stroke", open: fullCard, putOn: () => firstStroke.fill("5"), takeOff: () => firstStroke.fill(""), stillOn: () => expect(firstStroke).toHaveValue("5"), then: { ...IS_BLANK, isAResult: false }, control: firstStroke },
    { what: "a hole", open: async () => {}, putOn: () => firstToBram.click(), takeOff: () => firstToBram.click(), stillOn: () => expect(firstToBram).toHaveAttribute("aria-pressed", "true"), then: { ...IS_BLANK, played: 1, aUp: -1, isAResult: false }, control: firstToBram },
  ];
  try {
    await test.step("the desk enters 3&2", async () => {
      await openEntry(a, ids.singles);
      await openResultForm(a);
      await ailsaWins(a, "3&2", IS_3_AND_2);
    });
    for (const { what, open, control, putOn, takeOff, stillOn, then } of over) {
      for (const reopened of [false, true]) {
        await test.step(`${what} put over it is saved, and taken off ${reopened ? "once the page has been opened again" : "on the same page"}: the 3&2 is back`, async () => {
          await openEntry(a, ids.singles);
          await expect(onTheScreen, "CONTROL: the result is not on the screen").toBeVisible({ timeout: 20_000 });
          await open();
          await putOn();
          await expect.poll(held, { timeout: 20_000, message: `CONTROL: ${what} did not go over the result` }).toEqual(then);
          await expect(onTheScreen).toHaveCount(0);
          if (reopened) {
            await openEntry(a, ids.singles);
            await open();
            await expect(control).toBeVisible();
            await stillOn();
            await expect(onTheScreen).toHaveCount(0);
          }
          await takeOff();
          await expect.poll(held, { timeout: 20_000, message: "the club did not put the result back" }).toEqual(RESULT);
          await expect(onTheScreen, "the result is at the club and not on the screen").toBeVisible({ timeout: 20_000 });
          await expect(a.getByText(/Not saved yet/), "something is still waiting to be sent").toHaveCount(0);
        });
      }
    }
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await closeAll(a.context());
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

test("a result typed at the desk as a concession is recorded: the desk is asked, no leaves the concession, and yes replaces it", async ({ browser }, info) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  const a = await staffPhone(browser, info, desk, errors, "the desk");
  const { playerBId: bram } = await prisma.match.findUniqueOrThrow({ where: { id: ids.match }, select: { playerBId: true } });
  const ASKED = "This match has been entered somewhere else since you opened it: Zz Bram conceded. Replace that with Zz Bram won 2&1?";
  const asked: string[] = [];
  let yes = false;
  a.on("dialog", (d) => {
    asked.push(d.message());
    void (yes ? d.accept() : d.dismiss());
  });
  /** Bram's win by 2&1, typed at the desk and applied as his concession is being recorded. */
  const bramWinsAsHeConcedes = async () => {
    await openEntry(a, ids.singles);
    await openResultForm(a);
    await pressRadio(a.getByRole("radio", { name: "Zz Bram" }));
    await a.getByPlaceholder("3&2").fill("2&1");
    const apply = a.getByRole("button", { name: /Apply result/ });
    await expect(apply).toBeEnabled();
    await concedesAsItIsSaved(prisma, { matchId: ids.match, by: bram }, () => apply.click());
  };
  try {
    await test.step("asked who conceded, the desk says no: the concession stands, and the screen says so", async () => {
      await bramWinsAsHeConcedes();
      await says(a, "Not saved. The club has Zz Bram conceded, entered somewhere else. Reload to see it.");
      expect(asked, "the desk was not asked, or was asked something else").toEqual([ASKED]);
      expect(await row(), "the answer was no, and the concession did not stand").toEqual({ ...IS_BLANK, forfeitedBy: bram });
    });

    await test.step("the same again, and the desk says yes: the concession comes off and Bram has won 2&1", async () => {
      await prisma.match.update({ where: { id: ids.match }, data: { forfeitedBy: "" } });
      yes = true;
      await bramWinsAsHeConcedes();
      await expect.poll(() => row(), { timeout: 20_000, message: "the answer was yes, and the result was not stored" }).toEqual({ status: "pending", played: 17, aUp: -2, forfeitedBy: "" });
      await expect(a.getByRole("status").filter({ hasText: /^\s*Saved/ }).first(), "the desk is not told it was saved").toBeVisible({ timeout: 20_000 });
      expect(asked, "a yes was asked for more than once, or not at all").toEqual([ASKED, ASKED]);
    });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await closeAll(a.context());
  }
});

// Golf Product Lead, 24 Dec 2026, sheet s, cases 6 and 11.
test("a result typed at a second desk, over a concession its page is too old to show: asked each time, and a no leaves it; reloaded, it is replaced with no question", async ({ browser }, info) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  const b = await staffPhone(browser, info, starter, errors, "the starter");
  const { playerBId: bram } = await prisma.match.findUniqueOrThrow({ where: { id: ids.match }, select: { playerBId: true } });
  const ASKED = "This match has been entered somewhere else since you opened it: Zz Bram conceded. Replace that with Zz Bram won 2&1?";
  const asked: string[] = [];
  b.on("dialog", (d) => {
    asked.push(d.message());
    void d.dismiss();
  });
  const conceded = { ...IS_BLANK, forfeitedBy: bram };
  /** Bram's 2&1 applied, and the club's whole answer read. */
  const bramWins = async () => {
    await pressRadio(b.getByRole("radio", { name: "Zz Bram" }));
    await b.getByPlaceholder("3&2").fill("2&1");
    const apply = b.getByRole("button", { name: /Apply result/ });
    await expect(apply).toBeEnabled({ timeout: 20_000 });
    const answer = b.waitForResponse((r) => r.request().method() === "POST" && !!r.request().headers()["next-action"], { timeout: 20_000 });
    await apply.click();
    await (await answer).finished();
  };
  try {
    await test.step("the starter's page is open on the blank match; the organizer records that Bram conceded", async () => {
      await openEntry(b, ids.singles);
      await openResultForm(b);
      await prisma.match.update({ where: { id: ids.match }, data: { forfeitedBy: bram, scoredAt: new Date() } });
    });

    await test.step("Bram's 2&1, applied twice: asked who conceded each time, and a no writes nothing", async () => {
      for (const times of [1, 2]) {
        await bramWins();
        await expect.poll(() => asked, { timeout: 20_000, message: `press ${times}: the starter was not asked, or was asked something else` }).toEqual(new Array(times).fill(ASKED));
        await says(b, "Not saved. The club has Zz Bram conceded, entered somewhere else. Reload to see it.");
        expect(await row(), `press ${times}: the answer was no, and the concession did not stand`).toEqual(conceded);
      }
    });

    await test.step("CONTROL: reloaded, the page says who conceded, and the 2&1 replaces it, asked nothing", async () => {
      await openEntry(b, ids.singles);
      await says(b, "Conceded by Zz Bram.");
      await openResultForm(b);
      await bramWins();
      await expect.poll(() => row(), { timeout: 20_000, message: "a concession the page showed was not replaced" }).toEqual({ status: "pending", played: 17, aUp: -2, forfeitedBy: "" });
      expect(asked, "asked about a concession the page itself shows").toHaveLength(2);
    });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await closeAll(b.context());
  }
});

test("an organizer's own match on a phone, conceded: a hole tapped and taken off leaves the concession, and the match opened again says who conceded", async ({ browser }, info) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  const { playerBId: bram } = await prisma.match.findUniqueOrThrow({ where: { id: ids.match }, select: { playerBId: true } });
  const halved = card(0, 18, 18);
  await prisma.match.update({ where: { id: ids.match }, data: { holes: JSON.stringify(halved), resultOnly: resultOnlyColumn(halved, NO_NINES), scoredAt: new Date(), forfeitedBy: bram } });
  // Zz Ailsa herself runs the tournament: an organizer, signed in at the address her own entry carries (`field`).
  const ailsa = await prisma.user.create({ data: { email: `${MARK}-desk-0@example.invalid`, name: "Zz Ailsa", password: "x:unusable" } });
  ids.users.push(ailsa.id);
  await prisma.account.create({ data: { eventId: ids.event, email: ailsa.email, name: "Zz Ailsa", role: "admin" } });
  /** Lines in Recent changes that say a concession was replaced. Another test of this file writes some. */
  const replaced = () => prisma.auditLog.count({ where: { eventId: ids.event, detail: { contains: "was replaced by" } } });
  const before = await replaced();
  const CONCEDED = { status: "pending", played: 18, aUp: 0, forfeitedBy: bram };
  const page = await staffPhone(browser, info, sign(signedInNow(ailsa.id)), errors, "Ailsa's own phone");
  const opens = async () => {
    await page.goto(`/me/match?m=${encodeURIComponent(ids.match)}&bust=${Date.now()}`);
    await says(page, "Zz Bram conceded this match, so Zz Ailsa is the winner.");
  };
  try {
    await test.step("her page says who conceded, and she goes to the holes", async () => {
      expect(await row(), "CONTROL: halved, and conceded").toEqual(CONCEDED);
      await opens();
      const byHole = page.getByRole("radio", { name: "Hole by hole" });
      await live(byHole, "the way the match is entered");
      await pressRadio(byHole);
    });

    await test.step("the 1st to Bram, and off again before the club has answered", async () => {
      const toBram = page.getByRole("button", { name: "Hole 1 to Zz Bram", exact: true });
      const hold = await holdPresses(page);
      await toBram.click();
      await expect.poll(hold.held, { timeout: 15_000, message: "the hole never left the phone: this step did not run" }).toBeGreaterThan(0);
      await page.getByRole("button", { name: /^Hole 1, won by Zz Bram/ }).click();
      await toBram.click();
      await expect(page.getByRole("button", { name: /^Hole 1, not played/ }), "CONTROL: the hole is off again").toBeVisible();
      hold.letGo();
    });

    await test.step("the phone sends the halved match back by itself: it is not taken, she is told why, and the concession stands", async () => {
      await says(page, "Not saved. This match has been entered somewhere else since you opened it: Zz Bram conceded. Reload to see it. If that is wrong, enter the result again.");
      expect(await row(), "a hole tapped and taken off took the concession with it").toEqual({ status: "pending", played: 1, aUp: -1, forfeitedBy: bram });
      expect(await replaced(), "Recent changes says that somebody replaced it").toBe(before);
      await page.unroute("**/*");
    });

    await test.step("opened again, the page still says who conceded", async () => {
      await opens();
      expect((await row()).forfeitedBy).toBe(bram);
    });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await closeAll(page.context());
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

/** The code round's result, as Ailsa's phone enters it. */
const entered = (holes: Hole[]) =>
  prisma.match.update({ where: { id: ids.codeMatch }, data: { holes: JSON.stringify(holes), enteredById: ids.codeAilsa, scoreStatus: "pending", scoredAt: new Date() } });

/** Bram's phone on the round code: the play session it holds once he has tapped his name (`createPlaySession`). */
const bramOnTheCode = (browser: Browser, info: TestInfo, errors: string[]) =>
  phone(
    browser,
    info,
    [{ name: "ng_play", value: sign(`${ids.codeStage}:${ids.codeBram}:${Date.now() + 12 * 60 * 60 * 1000}:${fingerprint(`round-code:${CODE}`).slice(0, 16)}`) }],
    errors,
    "Bram's phone",
  );

test("a player's \"That's not right\" on its way while the result is corrected disputes nothing, and says the new one", async ({ browser }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  // Ailsa's phone entered it: 5&4, five up with four to play.
  await entered(card(5, 0, 9));
  const bram = await bramOnTheCode(browser, info, errors);
  try {
    const check = bram.getByRole("region", { name: "Check the result" });
    const notRight = check.getByRole("button", { name: "That’s not right" });
    const tellThem = check.getByRole("button", { name: "Yes, it’s not right" });
    await test.step("Bram's phone shows the 5&4, and he says it is not right", async () => {
      await bram.goto(`/play?bust=${Date.now()}`);
      await expect(check.locator('[data-check="result"]')).toContainText("5&4", { timeout: 30_000 });
      await live(notRight, "That's not right");
      await notRight.click();
      await expect(tellThem).toBeVisible();
    });

    await test.step("his press is held; Ailsa's phone corrects the result to 4&3; nothing is held off the board", async () => {
      const hold = await holdPresses(bram);
      await tellThem.click();
      await expect.poll(hold.held, { timeout: 15_000, message: "the dispute never left the phone: this step did not run" }).toBeGreaterThan(0);
      await entered(card(4, 2, 9));
      hold.letGo();
      await expect(check).toContainText("This match has a result you have not seen: Zz Ailsa won 4&3. Nothing was disputed.", { timeout: 20_000 });
      expect((await row(ids.codeMatch)).status, "a result Bram never saw was disputed in his name").toBe("pending");
      await bram.unroute("**/*");
    });

    await test.step("his phone now shows the 4&3, and that one he may dispute", async () => {
      await bram.goto(`/play?bust=${Date.now()}`);
      await expect(check.locator('[data-check="result"]')).toContainText("4&3", { timeout: 30_000 });
      await live(notRight, "That's not right");
      await notRight.click();
      await tellThem.click();
      await expect(check.locator('[data-check="disputed"]')).toBeVisible({ timeout: 20_000 });
      expect((await row(ids.codeMatch)).status).toBe("disputed");
    });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await closeAll(bram.context());
  }
});

test("a player's Confirm on its way while the result is corrected confirms nothing, and says the new one", async ({ browser }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  // Ailsa's phone entered it: 5&4, five up with four to play.
  await entered(card(5, 0, 9));
  const bram = await bramOnTheCode(browser, info, errors);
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

/** Each way Bram opens his own stroke card of the match: the round code, as himself; or signed in, at My match. */
const DOORS = [
  {
    name: "the round code",
    open: async (browser: Browser, info: TestInfo, errors: string[]) => {
      const bram = await phone(browser, info, [], errors, "Bram's phone, on the round code");
      await bram.goto("/play");
      const code = bram.getByLabel("Your code");
      await expect(code, "/play has not drawn its code box").toBeEnabled({ timeout: 20_000 });
      await code.fill(CARDS_CODE);
      await bram.getByRole("button", { name: "Continue" }).click();
      await keepCardOf(bram, "Zz Bram");
      return bram;
    },
  },
  {
    name: "My match",
    open: async (browser: Browser, info: TestInfo, errors: string[]) => {
      const bram = await phone(
        browser,
        info,
        [{ name: "ng_session", value: bramSignedIn }, { name: "ng_active_event", value: sign(ids.cardsEvent) }],
        errors,
        "Bram's phone, signed in",
      );
      await bram.goto(`/me/match?m=${encodeURIComponent(ids.cardsMatch)}&bust=${Date.now()}`);
      return bram;
    },
  },
] as const;

for (const door of DOORS) {
  test(`a stroke kept with no signal, then sent over the desk's result, from ${door.name}`, async ({ browser }, info) => {
    test.skip(info.project.name === "desktop", "a player's phone on the course: 393 and 320 wide");
    test.setTimeout(240_000);
    const errors: string[] = [];
    const a = await staffPhone(browser, info, desk, errors, "the desk", ids.cardsEvent);
    const bram = await door.open(browser, info, errors);
    /** This phone's saves of this match, answered or not. */
    let sends = 0;
    bram.on("request", (req) => {
      if (req.method() === "POST" && req.headers()["next-action"] && (req.postData() ?? "").includes(ids.cardsMatch)) sends += 1;
    });
    const hole1 = bram.getByLabel("Strokes on hole 1", { exact: true });
    const par = bram.getByRole("button", { name: /Par$/ });
    const cards = () => prisma.matchScorecard.findMany({ where: { matchId: ids.cardsMatch }, select: { slot: true, strokes: true } });
    const refused = bram.getByText(/Not sent: This match already has a result: Zz Ailsa won 3&2\. Your strokes were not saved over it\./).first();
    try {
      await test.step("Bram's card is open when the signal goes, and his 4 on the 1st stays on his phone", async () => {
        await expect(bram.getByText(/Your own card, hole by hole/)).toBeVisible({ timeout: 30_000 });
        await expect(hole1).toBeVisible({ timeout: 30_000 });
        await live(par, "Bram's score keys");
        await bram.context().setOffline(true);
        await par.first().click();
        await says(bram, /No signal/);
        expect(await cards(), "CONTROL: the stroke reached the club with the signal off").toEqual([]);
      });

      await test.step("the desk enters 3&2 off the paper card", async () => {
        await openEntry(a, ids.cardsStage);
        await openResultForm(a);
        await ailsaWins(a, "3&2", IS_3_AND_2, ids.cardsMatch);
      });

      await test.step("the signal returns: the result stands, no card is kept, and his phone says why", async () => {
        sends = 0;
        await bram.context().setOffline(false);
        await expect(refused, "the phone does not say the match has a result").toBeVisible({ timeout: 30_000 });
        expect(sends, "CONTROL: the stroke was never sent, so nothing refused it").toBeGreaterThan(0);
        expect(await row(ids.cardsMatch), "a stroke kept with no signal was worked out over the desk's result").toEqual(IS_3_AND_2);
        expect(await cards(), "a refused stroke left a card behind").toEqual([]);
      });

      await test.step("his stroke is still on his screen, read as Not sent", async () => {
        await bram.getByRole("button", { name: /^Hole 1,/ }).click();
        await expect(hole1).toHaveValue("4");
        await expect(bram.locator(".hole-nav-btn").first()).toHaveAttribute("data-sync", "refused");
      });

      await test.step("it is not sent over and over", async () => {
        const before = sends;
        // A refused card is asked again on the queue's own clock, every 15 seconds (`RETRY_EVERY_MS`), and no faster: 20
        // seconds hold two at the most. A wait for an absence has nothing to poll for.
        await bram.waitForTimeout(20_000);
        expect(sends - before, "a refused stroke is being sent again and again").toBeLessThanOrEqual(2);
        expect(await row(ids.cardsMatch), "a later send was taken over the desk's result").toEqual(IS_3_AND_2);
        await expect(refused).toBeVisible();
      });

      // Cleared stays clear until a person enters it again: his 4 is from before the Clear, so it is put to him.
      await test.step("the desk clears the match, as the phone's words say: his phone asks about the stroke, and Keep mine puts it in", async () => {
        await openEntry(a, ids.cardsStage);
        await pressClear(a);
        await expect.poll(() => row(ids.cardsMatch), { timeout: 20_000, message: "the desk's Clear did not empty the match" }).toEqual(IS_BLANK);
        const keep = bram.getByRole("button", { name: "Keep mine", exact: true });
        await expect(keep, "his phone never asked about the stroke it holds").toBeVisible({ timeout: 45_000 });
        expect(await cards(), "a stroke from before the Clear went in with nobody asked").toEqual([]);
        await keep.click();
        await expect
          .poll(async () => (await cards()).map((c) => `${c.slot}:${(JSON.parse(c.strokes) as (number | null)[])[0]}`), {
            timeout: 45_000,
            message: "Keep mine was pressed, and the stroke never went in",
          })
          .toEqual(["B:4"]);
        await expect(bram.getByRole("status").filter({ hasText: /^Sent$/ })).toBeVisible({ timeout: 20_000 });
      });
      expect(errors, errors.join("\n")).toEqual([]);
    } finally {
      await closeAll(a.context(), bram.context());
    }
  });
}
