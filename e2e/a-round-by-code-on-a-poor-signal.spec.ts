import { test, expect, type Page, type BrowserContext, type Browser } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { keepCardOf } from "./keep-on-play";
import { certifiedLine, leaveWithNoSignal } from "./score-pad";

/**
 * A WHOLE ROUND BY ROUND CODE ON A POOR SIGNAL (launch check, journey 6, 28 Dec 2026; placed by QA the same day).
 *
 * The launch check found four steps of this journey with no browser test BY CODE that could go red: nobody keyed
 * holes 10 to 18 by code, nobody pressed Certify with no signal, nobody joined "kept with no signal, the round closed,
 * the signal back", and nobody read the player's own line on the board after Certify. `offline.spec` and J5 walk
 * `/me/card`, signed in; every by-code fixture was handicap 0, gross, eighteen par 4s, stroke index 1 to 18, so a wrong
 * stroke on that card could not show. This file walks the journey as the player who was handed a code on the first tee.
 *
 *   WALK A  the code, her name, ALL eighteen holes; the signal goes on the 4th tee and comes back on the 7th, goes again
 *           on the 13th and stays gone to the 18th green; Certify pressed with NO signal, what she is told, the signal
 *           back, Certify again; then her own line on the board, and the two others'.
 *   WALK B  one hole sent, two kept with no signal, the committee closes the round meanwhile, the signal comes back:
 *           what she is told at the hole and on the card's line, that neither hole EVER reads Sent, what the club holds.
 *   ROW 3   holes kept with no signal, the browser left with no signal and opened again on a card not certified: they
 *           go by themselves and the club holds them.
 *   F1      (fixme, cure live by 22 Jan 2027) holes kept, Sign out pressed: she is asked or told, the holes are still on
 *           the phone, the club holds nothing of them.
 *
 * Every "kept", "not sent" and "sent" sentence is the one the card draws in that very state, written out here and read
 * on the screen; and beside every one the club's ROW is read from the database, because a word on a screen is not what
 * was stored.
 *
 * THE FIGURES, BY HAND (Rules of Handicapping 6.1a, 6.2a and Appendix C; none of it through the app's own functions).
 * The course: par 72, Course Rating 71.3, Slope 128. Individual stroke play, net: 95% of the UNROUNDED course handicap,
 * rounded once. Everybody is off the same tees, so nothing is added for par (6.2b).
 *
 *     course handicap = index x 128 / 113 + (71.3 - 72)          playing = 95% of it, rounded once
 *
 *                 index    course handicap     x 0.95     plays off    rounded first (the fault)   the bare index x 0.95
 *     Juno         15.1    17.1044 - 0.7 = 16.4044   15.584      16         16 -> 15.2 -> 15            14.345 -> 14
 *     Barnaby      32.8    37.1540 - 0.7 = 36.4540   34.631      35         36 -> 34.2 -> 34            31.160 -> 31
 *     Odessa        4.3     4.8708 - 0.7 =  4.1708    3.962       4          4 ->  3.8 ->  4             4.085 ->  4
 *
 * Juno and Barnaby each tell the Rule from "round the course handicap, then take 95%", and from a card that reached no tees.
 *
 *     hole     1  2  3  4  5  6  7  8  9   out   10 11 12 13 14 15 16 17 18    in   total
 *     par      4  4  3  5  4  4  3  4  5    36    4  4  3  5  4  4  3  4  5    36     72
 *     S.I.     7  3 15  1 11  5 17  9 13          8 14 18  2 12 16  4 10  6
 *     Juno     5  4  4  6  5  4  3  5  6    42    5  4  3  6  5  5  4  4  7    43     85
 *     strokes  1  1  1  1  1  1  -  1  1     8    1  1  -  1  1  1  1  1  1     8     16   (S.I. 1 to 16: not the 7th, not the 12th)
 *     net      4  3  3  5  4  3  3  4  5    34    4  3  3  5  4  4  3  3  6    35     69
 *
 * THE ABSOLUTE ROW: Juno Applegarth, index 15.1, plays off 16, 85 gross, NET 69, three under the par of 72, SECOND.
 * Barnaby, 103 gross less 35, is net 68 and first; Odessa, 77 gross less 4, is net 73 and third, with the lowest gross
 * of the three: a board ranked on gross would have her first. Rounded first, Juno has no stroke on the 15th and is net 70.
 *
 * WHAT IT CANNOT SEE. The round is closed in Walk B by writing `closedAt`, not by the secretary's own press (the desk's
 * press has its own specs). The two other cards of Walk A are written by the fixture, as cards the club already holds.
 * The service worker is blocked, as in `honest-card.spec`: no step here opens a page with no signal, which cannot be done
 * by decision (`public/sw.js`). The twelve-hour session running out mid-round, and a take-over while the first phone holds
 * unsent holes, are not walked here yet (QA: by 12 Jan 2027).
 *
 * Phone and small-phone, and written to pass on the iPhone engine. Each test has its own club, deleted afterwards.
 */

const prisma = new PrismaClient();
const MARK = "zz-poorsignal";
const PHONES = ["phone", "small-phone"];
const ALPHABET = "ABCDEFGHJKMNPQRTWXYZ2346789";
const newCode = () => "ZZ" + Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join("");

const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
const SI = [7, 3, 15, 1, 11, 5, 17, 9, 13, 8, 14, 18, 2, 12, 16, 4, 10, 6];
const RATING = 71.3;
const SLOPE = 128;
const PAR = 72;

/** Invented, all of them. */
const JUNO = "Juno Applegarth";
const BARNABY = "Barnaby Quillfeather";
const ODESSA = "Odessa Marchbanks";
const PERPETUA = "Perpetua Dunmore";
const IGNATIUS = "Ignatius Fairweather";
const ROSALIND = "Rosalind Thackaberry";
const INDEX: Record<string, number> = { [JUNO]: 15.1, [BARNABY]: 32.8, [ODESSA]: 4.3, [PERPETUA]: 21.4, [IGNATIUS]: 9.7, [ROSALIND]: 18.2 };

const JUNO_CARD = [5, 4, 4, 6, 5, 4, 3, 5, 6, 5, 4, 3, 6, 5, 5, 4, 4, 7];
const BARNABY_CARD = [6, 6, 5, 7, 6, 5, 4, 6, 7, 6, 6, 4, 7, 6, 6, 5, 5, 6];
const ODESSA_CARD = [4, 5, 3, 5, 4, 4, 3, 5, 5, 4, 5, 3, 5, 4, 5, 3, 4, 6];

/** The hand figures of the table above, as literals: the board is held to these and to nothing read from the app. */
type Hand = { gross: number; received: number; net: number; toPar: string; place: string };
const HAND: Record<string, Hand> = {
  [BARNABY]: { gross: 103, received: 35, net: 68, toPar: "-4", place: "1" },
  [JUNO]: { gross: 85, received: 16, net: 69, toPar: "-3", place: "2" },
  [ODESSA]: { gross: 77, received: 4, net: 73, toPar: "+1", place: "3" },
};

/** The sentences, each as the card draws it in that state. */
const NO_SIGNAL_LINE = "No signal — your holes are saved on this phone and will send when it returns.";
const ON_YOUR_PHONE = "On your phone — it sends by itself";
const NOT_CERTIFIED_NO_SIGNAL = "Not certified, because there is no signal. Your scores are still on this phone. Press Certify again when the signal is back.";
const CERTIFY_PROMPT = "Certifying says these hole scores are correct. The committee accepts it after that.";
const ROUND_CLOSED = "The committee has closed this round, so nothing was saved. If a score is missing or wrong, tell the committee.";
const KEPT_SHOW_THE_COMMITTEE = "Your score is kept on this phone. Show this card to the committee.";

/** Nearest whole number, a half upwards, in whole-number arithmetic. */
const nearest = (n: number, d: number) => Math.floor((2 * n + d) / (2 * d));
/**
 * What an index plays off here, a second time and in whole numbers: the course handicap in 1,130ths of a stroke
 * (index in tenths x slope, plus rating less par in tenths x 113), 95% of it, rounded once.
 */
const playsOff = (index: number) => nearest((Math.round(index * 10) * SLOPE + (Math.round(RATING * 10) - PAR * 10) * 113) * 95, 1130 * 100);
/** The strokes on one hole off a playing handicap, by the hole's stroke index. */
const strokesOn = (playing: number, hole: number) => Math.floor(playing / 18) + (SI[hole - 1] <= playing % 18 ? 1 : 0);
const sum = (card: readonly number[]) => card.reduce((a, b) => a + b, 0);

type Club = { org: string; course: string; event: string; eventName: string; stage: string; code: string; token: string; players: Record<string, string> };

/** A throwaway club with one net medal round on a rated course and a round code, and the invented players named. */
async function aClub(tag: string, names: string[]): Promise<Club> {
  const code = newCode();
  const token = `${MARK}-${tag}-${code}`;
  const eventName = `${MARK} ${tag} Winter Medal`;
  const org = await prisma.organization.create({ data: { name: `${MARK} ${tag} society`, kind: "society" } });
  const course = await prisma.course.create({
    data: {
      organizationId: org.id,
      name: `${MARK} ${tag} course`,
      city: "",
      pars: JSON.stringify(PARS),
      yards: JSON.stringify(PARS.map((p) => p * 100)),
      strokeIndex: JSON.stringify(SI),
    },
  });
  const tee = await prisma.tee.create({ data: { courseId: course.id, name: `${MARK} White`, gender: "any", courseRating: RATING, slopeRating: SLOPE, par: PAR, position: 0 } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: eventName,
      status: "live",
      shape: "single",
      format: "stroke",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: token,
      customPars: JSON.stringify(PARS),
      customYards: JSON.stringify(PARS.map((p) => p * 100)),
      customStrokeIndex: JSON.stringify(SI),
      playerAccess: "code",
      scoreEntryBy: "players",
      scoreEntryWindow: "during",
      scoreApproval: "staff",
      leaderboardVisibility: "public",
    },
  });
  // The course is one of the tournament's venues before the round points at it: without the row no tee is the
  // tournament's and every player is priced off the bare index (`e2e-hand-made-tees-are-a-venue-of-the-event.test.ts`).
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId: course.id } });
  await prisma.event.update({ where: { id: event.id }, data: { courseId: course.id, defaultTeeId: tee.id } });
  const stage = await prisma.stage.create({
    data: {
      eventId: event.id,
      position: 0,
      type: "Stroke Play Round",
      format: "Stroke Play",
      scoringBasis: "net",
      handicapAllowance: 95,
      holes: 18,
      nine: "full",
      courseId: course.id,
      accessCode: code,
    },
  });
  const flight = await prisma.group.create({ data: { eventId: event.id, name: `${MARK} flight`, position: 0 } });
  const players: Record<string, string> = {};
  for (const [i, name] of names.entries()) {
    const p = await prisma.player.create({
      data: {
        eventId: event.id,
        groupId: flight.id,
        name,
        email: `${MARK}-${tag}-${i}@example.invalid`,
        status: "confirmed",
        seed: i + 1,
        handicap: INDEX[name],
        handicapType: "18",
        handicapSource: "manual",
      },
    });
    players[name] = p.id;
  }
  return { org: org.id, course: course.id, event: event.id, eventName, stage: stage.id, code, token, players };
}

async function removeClub(club: Club | null) {
  if (!club) return;
  await prisma.event.deleteMany({ where: { id: club.event } });
  await prisma.course.deleteMany({ where: { id: club.course } });
  await prisma.organization.deleteMany({ where: { id: club.org } });
}

test.afterAll(async () => {
  await prisma.$disconnect();
});

/** The card as the club holds it: one value a hole, and whether it is signed. */
async function atTheClub(club: Club, name: string) {
  const card = await prisma.scorecard.findFirst({
    where: { stageId: club.stage, playerId: club.players[name] },
    select: { strokes: true, status: true, certifiedBy: true, certifiedAt: true },
  });
  const raw = card ? (JSON.parse(card.strokes) as (number | null)[]) : [];
  return {
    strokes: Array.from({ length: 18 }, (_, i) => raw[i] ?? null),
    status: card?.status ?? "no card",
    certifiedBy: card?.certifiedBy ?? "",
    certifiedAt: card?.certifiedAt ?? null,
  };
}

/** `card` as far as hole `upTo`, and nothing after it. */
const asFarAs = (card: number[], upTo: number): (number | null)[] => card.map((s, i) => (i < upTo ? s : null));

async function phone(browser: Browser, baseURL: string | undefined, use: { viewport?: { width: number; height: number } | null; userAgent?: string }): Promise<BrowserContext> {
  return browser.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
    viewport: use.viewport ?? { width: 393, height: 851 },
    userAgent: use.userAgent,
    isMobile: true,
    hasTouch: true,
    // As in `honest-card.spec`: on the iPhone engine a save the service worker sends never meets a held route, and no
    // step here opens a page with no signal.
    serviceWorkers: "block",
  });
}

const chips = (page: Page) => page.locator(".hole-nav-btn");
const syncOf = (page: Page, hole: number) => chips(page).nth(hole - 1).getAttribute("data-sync");
const pad = (page: Page, hole: number) => page.getByRole("group", { name: `Score for hole ${hole}`, exact: true });
const cardLine = (page: Page, words: string) => page.getByRole("status").filter({ hasText: words });

/** The round code typed and her own name tapped, as on the first tee: then the card, taking taps. */
async function enter(page: Page, code: string, name: string) {
  await page.goto("/play");
  await expect(page.getByLabel("Your code"), "/play has not drawn its code box").toBeEnabled({ timeout: 20_000 });
  await page.getByLabel("Your code").fill(code);
  await page.getByRole("button", { name: "Continue" }).click();
  await keepCardOf(page, name);
  await expect(page.getByRole("heading", { level: 1, name }), "the card is not hers").toBeVisible({ timeout: 30_000 });
  // The keys are disabled until the page's script runs: enabled is the card taking taps.
  await expect(pad(page, 1).getByRole("button").first(), "the pad on the 1st never took taps").toBeEnabled({ timeout: 30_000 });
}

/** The hole has come up by itself, and its pad is the one on the screen. */
async function onHole(page: Page, hole: number) {
  await expect(page.getByLabel(`Strokes on hole ${hole}`, { exact: true }), `the card did not come to hole ${hole}`).toBeVisible({ timeout: 15_000 });
}

/** Her score on the hole the card has come to, on the pad's own key. The card moves on by itself; nothing here moves it. */
async function key(page: Page, hole: number, strokes: number) {
  await onHole(page, hole);
  // A key held for a moment after the card moves on is `aria-disabled`, which the press waits out.
  await pad(page, hole).getByRole("button", { name: new RegExp(`^${strokes}(\\D|$)`) }).click();
}

async function reads(page: Page, hole: number, sync: "phone" | "sent" | "refused") {
  await expect.poll(() => syncOf(page, hole), { timeout: 20_000, message: `hole ${hole} never read "${sync}"` }).toBe(sync);
}

/** What the phone's own storage keeps of an unsent card, one figure a hole: null where it keeps nothing. */
async function onThePhone(page: Page): Promise<(number | null)[]> {
  return page.evaluate(() => {
    const out: (number | null)[] = Array.from({ length: 18 }, () => null);
    for (const k of Object.keys(window.localStorage)) {
      if (!k.startsWith("tourneyhq:pending-card:")) continue;
      let card: unknown = null;
      try {
        card = JSON.parse(window.localStorage.getItem(k) ?? "null");
      } catch {
        card = null;
      }
      if (!Array.isArray(card)) continue;
      card.forEach((v: unknown, i: number) => {
        // A figure, or a figure with what was said of it ("H5": holed out in 5).
        const figure = typeof v === "number" ? v : typeof v === "string" && /^[HP]\d+$/.test(v) ? Number(v.slice(1)) : null;
        if (figure !== null && i < 18) out[i] = figure;
      });
    }
    return out;
  });
}

async function signalBack(ctx: BrowserContext, page: Page) {
  await ctx.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
}

/** One line of the board, held to the hand figures: the place, the net to par, and the working it opens. */
async function lineOnTheBoard(page: Page, name: string) {
  const hand = HAND[name];
  const row = page.locator("main li[data-flip-key]").filter({ hasText: name });
  await expect(row, `${name} is not on the board once`).toHaveCount(1, { timeout: 20_000 });
  await expect(row.locator(":scope > div > span").first(), `${name}'s place, by hand ${hand.place}`).toHaveText(hand.place, { timeout: 20_000 });
  const figure = row.locator("summary").last();
  await expect(figure, `${name}'s net to par, by hand ${hand.toPar}`).toHaveText(hand.toPar);
  await figure.tap();
  await expect(row.getByRole("note"), `${name}'s working`).toContainText(
    `${hand.toPar}: ${hand.gross} gross, less ${hand.received} strokes received, is net ${hand.net}, against a par of ${PAR} for the 18 holes played.`,
  );
  // The sentence lies over the lines beneath it (on Firefox over the next player's figure): a finger outside it puts it away. A tap, not a
  // click: in a context made with `isMobile`, Playwright's Firefox sends no pointerdown for a click, and that is what the app listens for.
  await page.getByRole("heading", { level: 1 }).tap();
  await expect(row.getByRole("note"), `${name}'s working is still open after a tap outside it`).toBeHidden();
}

test("CONTROL: the hand figures in this file agree with themselves", () => {
  expect(sum(PARS), "the card's par").toBe(PAR);
  expect([...SI].sort((a, b) => a - b), "the stroke indexes are not 1 to 18 once each").toEqual(Array.from({ length: 18 }, (_, i) => i + 1));
  expect([sum(JUNO_CARD), sum(BARNABY_CARD), sum(ODESSA_CARD)]).toEqual([HAND[JUNO].gross, HAND[BARNABY].gross, HAND[ODESSA].gross]);
  // What each plays off, worked a second time in whole numbers, is the literal of the table.
  expect([playsOff(INDEX[JUNO]), playsOff(INDEX[BARNABY]), playsOff(INDEX[ODESSA])]).toEqual([16, 35, 4]);
  for (const [name, card] of [[JUNO, JUNO_CARD], [BARNABY, BARNABY_CARD], [ODESSA, ODESSA_CARD]] as const) {
    const hand = HAND[name];
    const received = Array.from({ length: 18 }, (_, i) => strokesOn(hand.received, i + 1));
    expect(sum(received), `${name}: the strokes over eighteen holes`).toBe(hand.received);
    expect(sum(card) - sum(received), `${name}: net`).toBe(hand.net);
    expect(hand.net - PAR, `${name}: net to par`).toBe(Number(hand.toPar));
  }
  // The figures can tell the Rule from rounding first: Juno would play off 15, Barnaby off 34.
  expect([nearest(nearest(18537, 1130) * 95, 100), nearest(nearest(41193, 1130) * 95, 100)]).toEqual([15, 34]);
});

test("WALK A: eighteen holes by code as the signal comes and goes, Certify with no signal, and her own line on the board", async ({ browser, baseURL }, testInfo) => {
  test.skip(!PHONES.includes(testInfo.project.name), "a player with a round code is on a phone: 393 and 320");
  test.setTimeout(300_000);
  let club: Club | null = null;
  const ctx = await phone(browser, baseURL, testInfo.project.use);
  const errors: string[] = [];
  try {
    club = await aClub(`a-${testInfo.project.name}`, [JUNO, BARNABY, ODESSA]);
    // The two others are in already: cards the club holds, signed by their players.
    for (const [name, card] of [[BARNABY, BARNABY_CARD], [ODESSA, ODESSA_CARD]] as const) {
      await prisma.scorecard.create({
        data: { eventId: club.event, stageId: club.stage, playerId: club.players[name], strokes: JSON.stringify(card), status: "certified", certifiedBy: name, certifiedAt: new Date() },
      });
    }
    const page = await ctx.newPage();
    watchPageErrors(page, errors, `${JUNO}, by the code`);
    await enter(page, club.code, JUNO);
    const certify = page.getByRole("button", { name: "Certify my card" });

    /** Her score on a hole, and before it the strokes the card says she has there, against the hand table. */
    const play = async (hole: number) => {
      await onHole(page, hole);
      if (SI[hole - 1] <= HAND[JUNO].received) {
        await expect(page.getByText("• 1 shot on this hole", { exact: true }), `hole ${hole} is S.I. ${SI[hole - 1]} and she plays off 16: a stroke`).toBeVisible();
      } else {
        await expect(page.getByText(/shots? on this hole/), `hole ${hole} is S.I. ${SI[hole - 1]} and she plays off 16: no stroke`).toHaveCount(0);
      }
      await key(page, hole, JUNO_CARD[hole - 1]);
    };

    // ── 1 to 3, the signal good: each is sent, and the club holds it ─────────────────────────────────────────────
    for (const hole of [1, 2, 3]) await play(hole);
    for (const hole of [1, 2, 3]) await reads(page, hole, "sent");
    await expect(cardLine(page, "Sent — 3 of 18 holes in")).toBeVisible();
    expect((await atTheClub(club, JUNO)).strokes, "the card says Sent and the club does not hold holes 1 to 3").toEqual(asFarAs(JUNO_CARD, 3));

    // ── 4 to 6, no signal: kept, said, and NOT at the club ──────────────────────────────────────────────────────
    await ctx.setOffline(true);
    for (const hole of [4, 5, 6]) {
      await play(hole);
      await reads(page, hole, "phone");
    }
    await expect(cardLine(page, NO_SIGNAL_LINE), "three holes with no signal and the card's line does not say so").toBeVisible({ timeout: 15_000 });
    expect((await onThePhone(page)).slice(3, 6), "holes 4 to 6 are not in the phone's own storage").toEqual(JUNO_CARD.slice(3, 6));
    expect((await atTheClub(club, JUNO)).strokes, "the club holds a hole entered with no signal").toEqual(asFarAs(JUNO_CARD, 3));
    // The words at the hole: back to the 6th.
    await chips(page).nth(5).click();
    await expect(page.locator('[data-hole-sync="phone"]')).toContainText(ON_YOUR_PHONE);
    for (const hole of [1, 2, 3]) expect(await syncOf(page, hole), `hole ${hole} was sent before the signal went`).toBe("sent");

    // ── the signal back on the 7th tee: they go by themselves ───────────────────────────────────────────────────
    await signalBack(ctx, page);
    for (const hole of [4, 5, 6]) await reads(page, hole, "sent");
    await expect(cardLine(page, "Sent — 6 of 18 holes in")).toBeVisible();
    expect((await atTheClub(club, JUNO)).strokes, "the card says Sent and the club does not hold holes 4 to 6").toEqual(asFarAs(JUNO_CARD, 6));

    // ── 7 to 12, the signal good; the turn is crossed by the card itself ────────────────────────────────────────
    await chips(page).nth(6).click();
    for (const hole of [7, 8, 9, 10, 11, 12]) await play(hole);
    for (const hole of [7, 8, 9, 10, 11, 12]) await reads(page, hole, "sent");
    expect((await atTheClub(club, JUNO)).strokes, "the club does not hold holes 7 to 12").toEqual(asFarAs(JUNO_CARD, 12));

    // ── 13 to 18, no signal to the last green ───────────────────────────────────────────────────────────────────
    await ctx.setOffline(true);
    for (const hole of [13, 14, 15, 16, 17]) {
      await play(hole);
      await reads(page, hole, "phone");
    }
    await onHole(page, 18);
    await expect(certify, "Certify is offered with the 18th still to play").toHaveCount(0);
    await play(18);
    await reads(page, 18, "phone");
    await expect(page.getByText("18/18 holes", { exact: true })).toBeVisible();
    await expect(cardLine(page, NO_SIGNAL_LINE)).toBeVisible({ timeout: 15_000 });
    expect((await onThePhone(page)).slice(12), "a hole of the back nine entered with no signal is not in the phone's own storage").toEqual(JUNO_CARD.slice(12));
    expect((await atTheClub(club, JUNO)).strokes, "the club holds a hole of the back nine entered with no signal").toEqual(asFarAs(JUNO_CARD, 12));
    await chips(page).nth(17).click();
    await expect(page.locator('[data-hole-sync="phone"]')).toContainText(ON_YOUR_PHONE);
    // Her totals, by the hand table.
    await expect(page.getByText(`${HAND[JUNO].gross} gross`, { exact: true }), "her gross on the card").toBeVisible();
    await expect(page.getByText(`${HAND[JUNO].net} net`, { exact: true }), "her net on the card").toBeVisible();

    // ── Certify, pressed with NO signal ─────────────────────────────────────────────────────────────────────────
    await expect(page.getByText(CERTIFY_PROMPT, { exact: true })).toBeVisible();
    await expect(certify).toBeEnabled({ timeout: 10_000 });
    await certify.click();
    const notCertified = page.getByRole("alert").filter({ hasText: NOT_CERTIFIED_NO_SIGNAL });
    await expect(notCertified, "Certify with no signal did not say that nothing was certified").toBeVisible({ timeout: 20_000 });
    await expect(notCertified, "the sentence is not where she is looking").toBeInViewport();
    await expect(certifiedLine(page), "the card reads Certified and nothing reached the club").toHaveCount(0);
    await expect(certify, "Certify cannot be pressed again").toBeVisible();
    const unsigned = await atTheClub(club, JUNO);
    expect(unsigned.status, "the club holds a signature made with no signal").toBe("entered");
    expect(unsigned.certifiedAt).toBeNull();
    expect(unsigned.strokes).toEqual(asFarAs(JUNO_CARD, 12));
    for (const hole of [13, 14, 15, 16, 17, 18]) expect(await syncOf(page, hole), `hole ${hole} after Certify with no signal`).toBe("phone");

    // ── the signal back by the clubhouse: the holes go, and Certify is hers to press ─────────────────────────────
    await signalBack(ctx, page);
    for (const hole of [13, 14, 15, 16, 17, 18]) await reads(page, hole, "sent");
    await expect(cardLine(page, "Sent — 18 of 18 holes in")).toBeVisible();
    const whole = await atTheClub(club, JUNO);
    expect(whole.strokes, "the card says Sent and the club's card is not the card she entered").toEqual(JUNO_CARD);
    expect(whole.status, "the holes arriving signed the card by themselves").toBe("entered");
    await certify.click();
    await expect(certifiedLine(page), "the card does not say it is certified").toBeVisible({ timeout: 20_000 });
    await expect(notCertified, "the no-signal sentence is still up over a certified card").toHaveCount(0);
    await expect.poll(async () => (await atTheClub(club!, JUNO)).status, { timeout: 15_000, message: "the club's card is not certified" }).toBe("certified");
    const signed = await atTheClub(club, JUNO);
    expect(signed.certifiedBy, "the signature is not her own name").toBe(JUNO);
    expect(signed.certifiedAt).not.toBeNull();
    expect(signed.strokes, "the card signed is not the card she entered").toEqual(JUNO_CARD);

    // ── her own line on the board ───────────────────────────────────────────────────────────────────────────────
    const board = page.getByRole("link", { name: "Leaderboard" });
    await expect(board, "a public board is not offered from the card").toHaveAttribute("href", `/live/${club.token}`);
    await board.click();
    await expect(page.getByRole("heading", { level: 1, name: club.eventName }), "the link did not open the board").toBeVisible({ timeout: 30_000 });
    // Opened afresh, as `play-board.spec` does: the board she reads is the one drawn now.
    await page.goto(`/live/${club.token}?bust=${Date.now()}`);
    await expect(page.getByRole("heading", { level: 1, name: club.eventName })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Ranked by net strokes").first()).toBeVisible();
    await lineOnTheBoard(page, JUNO);
    await lineOnTheBoard(page, BARNABY);
    await lineOnTheBoard(page, ODESSA);
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await ctx.close();
    await removeClub(club);
  }
});

test("WALK B: holes kept with no signal, the committee closes the round, the signal comes back: told at the hole, never Sent, and the club holds neither", async ({ browser, baseURL }, testInfo) => {
  test.skip(!PHONES.includes(testInfo.project.name), "a player with a round code is on a phone: 393 and 320");
  test.setTimeout(180_000);
  let club: Club | null = null;
  const ctx = await phone(browser, baseURL, testInfo.project.use);
  const errors: string[] = [];
  const card = [5, 6, 4];
  try {
    club = await aClub(`b-${testInfo.project.name}`, [PERPETUA, BARNABY, ODESSA]);
    const page = await ctx.newPage();
    watchPageErrors(page, errors, `${PERPETUA}, by the code`);
    await enter(page, club.code, PERPETUA);

    // CONTROL: with a signal and the round open her hole is sent, so "never Sent" below is not a card that never sends.
    await key(page, 1, card[0]);
    await reads(page, 1, "sent");
    expect((await atTheClub(club, PERPETUA)).strokes.slice(0, 3)).toEqual([card[0], null, null]);

    await ctx.setOffline(true);
    for (const hole of [2, 3]) {
      await key(page, hole, card[hole - 1]);
      await reads(page, hole, "phone");
    }
    await expect(cardLine(page, NO_SIGNAL_LINE)).toBeVisible({ timeout: 15_000 });
    expect((await onThePhone(page)).slice(1, 3), "holes 2 and 3 are not in the phone's own storage").toEqual(card.slice(1));

    // At the desk meanwhile, the committee closes the round.
    await prisma.stage.update({ where: { id: club.stage }, data: { closedAt: new Date() } });
    // From here on, any moment at which hole 2 or 3 reads Sent is kept.
    await page.evaluate((holes) => {
      const seen = window as unknown as { zzEverSent: number[] };
      seen.zzEverSent = [];
      const look = () => {
        document.querySelectorAll(".hole-nav-btn").forEach((chip, i) => {
          if (holes.includes(i + 1) && chip.getAttribute("data-sync") === "sent" && !seen.zzEverSent.includes(i + 1)) seen.zzEverSent.push(i + 1);
        });
      };
      new MutationObserver(look).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-sync"] });
      look();
    }, [2, 3]);

    await signalBack(ctx, page);
    for (const hole of [2, 3]) await reads(page, hole, "refused");
    // The card's line, in the club's words.
    await expect(cardLine(page, `Not sent: ${ROUND_CLOSED}`), "the card's line does not say the round is closed").toBeVisible({ timeout: 15_000 });
    // And at the hole, where she pressed: back to the 2nd.
    await chips(page).nth(1).click();
    const atHole = page.locator('[data-hole-sync="refused"]');
    await expect(atHole).toContainText("Not sent");
    await expect(atHole, "the hole does not say why").toContainText(ROUND_CLOSED);
    await expect(atHole, "the hole does not say what to do").toContainText(KEPT_SHOW_THE_COMMITTEE);
    await expect(atHole, "the refusal is not where she is looking").toBeInViewport();
    await expect(page.getByRole("status").filter({ hasText: /^Sent/ }), "the card's line says Sent over a refusal").toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { zzEverSent: number[] }).zzEverSent), "a hole the closed round refused read Sent for a moment").toEqual([]);
    expect(await syncOf(page, 1), "the hole sent before the round closed").toBe("sent");

    // What the club holds, and what the phone still keeps for the committee to see.
    const held = await atTheClub(club, PERPETUA);
    expect(held.strokes.slice(0, 3), "a closed round took a hole").toEqual([card[0], null, null]);
    expect(held.status).toBe("entered");
    expect((await onThePhone(page)).slice(1, 3), "the refused holes are gone from the phone").toEqual(card.slice(1));
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await ctx.close();
    await removeClub(club);
  }
});

test("holes kept with no signal, the browser left and opened again on a card not certified: they go by themselves", async ({ browser, baseURL }, testInfo) => {
  test.skip(!PHONES.includes(testInfo.project.name), "a player with a round code is on a phone: 393 and 320");
  test.setTimeout(180_000);
  let club: Club | null = null;
  const ctx = await phone(browser, baseURL, testInfo.project.use);
  const errors: string[] = [];
  const card = [4, 5, 3];
  try {
    club = await aClub(`c-${testInfo.project.name}`, [IGNATIUS, BARNABY, ODESSA]);
    const page = await ctx.newPage();
    watchPageErrors(page, errors, `${IGNATIUS}, by the code`);
    await enter(page, club.code, IGNATIUS);
    await key(page, 1, card[0]);
    await reads(page, 1, "sent");

    await ctx.setOffline(true);
    for (const hole of [2, 3]) {
      await key(page, hole, card[hole - 1]);
      await reads(page, hole, "phone");
    }
    expect((await onThePhone(page)).slice(1, 3)).toEqual(card.slice(1));
    // The phone goes in a pocket with no signal: the page's last try fails as every one before it.
    await leaveWithNoSignal(page);
    expect((await atTheClub(club, IGNATIUS)).strokes.slice(0, 3), "CONTROL: the holes left the phone with no signal").toEqual([card[0], null, null]);

    // By the clubhouse, the signal back, the same phone opened on /play again: still her card, by the same code.
    await ctx.setOffline(false);
    await page.goto("/play");
    await expect(page.getByRole("heading", { level: 1, name: IGNATIUS }), "the card did not open again").toBeVisible({ timeout: 30_000 });
    await expect(chips(page).first()).toBeVisible();
    for (const hole of [2, 3]) await reads(page, hole, "sent");
    await expect(cardLine(page, "Sent — 3 of 18 holes in")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("3/18 holes", { exact: true })).toBeVisible();
    const held = await atTheClub(club, IGNATIUS);
    expect(held.strokes.slice(0, 4), "the holes kept on the phone are not the club's after it was opened again").toEqual([...card, null]);
    expect(held.status).toBe("entered");
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await ctx.close();
    await removeClub(club);
  }
});

/**
 * F1 (launch check 28 Dec 2026; QA the same day: MODERATE, the cure live by 22 Jan 2027, before the first club). By round
 * code, Sign out with a hole still on the phone asks nothing and says nothing: the press ends the session and the code
 * box that follows lists nothing the phone holds. FIXME until the cure: the first expectation is what the cure must do
 * (the words are Golf's and UI/UX's, due 8 Jan, so only "it names the hole" is held), and is red on today's code. The rest
 * is true today by reading (`leavePlay` ends the session and touches no kept hole) and must stay true: were the kept hole
 * DELETED by Sign out, that is serious the same hour (QA).
 */
test.fixme("F1: a hole kept on the phone, Sign out pressed: she is asked or told, the hole is still on the phone, and the club holds nothing of it", async ({ browser, baseURL }, testInfo) => {
  test.skip(!PHONES.includes(testInfo.project.name), "a player with a round code is on a phone: 393 and 320");
  test.setTimeout(180_000);
  let club: Club | null = null;
  const ctx = await phone(browser, baseURL, testInfo.project.use);
  let letGo: () => void = () => {};
  const gate = new Promise<void>((go) => (letGo = go));
  let held = 0;
  try {
    club = await aClub(`f1-${testInfo.project.name}`, [ROSALIND, BARNABY, ODESSA]);
    const stage = club.stage;
    const page = await ctx.newPage();
    await enter(page, club.code, ROSALIND);
    // Her card's saves wait at the network; Sign out, which names no round, goes through.
    await page.route(
      (url) => url.pathname === "/play",
      async (route) => {
        const sent = route.request();
        if (sent.method() === "POST" && (sent.postData() ?? "").includes(stage)) {
          held += 1;
          await gate;
        }
        await route.fallback().catch(() => undefined);
      },
    );
    await key(page, 1, 5);
    await reads(page, 1, "phone");
    await expect.poll(() => held, { message: "CONTROL: no save of the 1st was held" }).toBeGreaterThan(0);

    await page.getByRole("button", { name: "Sign out" }).click();
    // THE CURE: asked, or told, in words that name the hole.
    await expect(
      page.locator('[role="alertdialog"], [role="dialog"], [role="alert"], [role="status"]').filter({ hasText: /hole 1\b/i }).first(),
      "Sign out with a hole still on the phone asked nothing and said nothing",
    ).toBeVisible({ timeout: 15_000 });
    // TRUE TODAY, AND TO STAY: the hole is still on the phone, and the club holds nothing of it.
    expect((await onThePhone(page))[0], "Sign out took the kept hole off the phone").toBe(5);
    expect((await atTheClub(club, ROSALIND)).strokes[0], "the club holds a hole whose save never left").toBeNull();
  } finally {
    letGo();
    await ctx.close();
    await removeClub(club);
  }
});
