import { test, expect, type Page, type BrowserContext, type Browser } from "../coverage";
import { appendFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { eventFacts, MARK, PARS, SI, createTournament, becomesEnabled, memberSession, eachKeepsTheirOwn } from "./kit.mjs";
import { expectLaunched, pressComplete } from "../end-early";
import { openDisclosure } from "../console/index";
import { live } from "../live";
import { pageSidewaysPx } from "../overflow";
import { watchPageErrors } from "../page-errors";
import { innerTextsOf, textContentsOf } from "../firefox-two-worlds";
import { makeBoardPublic, readPublicBoard } from "../public-board";
import { certifiedLine, leaveWithNoSignal } from "../score-pad";

/**
 * SCENARIO — tournament L: an ordinary club's Saturday medal, walked whole (the launch check's F4, 27 Dec 2026).
 *
 * Twenty-four players, one net stroke round, prizes net first to third. Everything a secretary and her members do on
 * the day is DONE through the screens, from Publish to players to the results shown: the field typed in, six of it
 * put on a second set of tees of a higher par, four cards kept on phones (one of them with the signal lost and back),
 * twenty paper cards typed at the desk and approved, a player withdrawn after nine, a card with one hole never
 * holed out, the round closed, the results made final, the prizes awarded to the people each list offers, and the
 * public board and the report read.
 *
 * The one row no screen can write is the second set's own card (no screen writes a set's hole pars), so that set is
 * a row, as scenario J's Red set is.
 *
 * EVERY EXPECTED FIGURE BELOW IS WORKED BY HAND FROM THE RULES, never read from the app.
 *
 * The course: par 72 (the kit's card). White 72.0 / 113 / par 72. Blue 74.1 / 121, its own card par 73 (the 3rd is a
 * four off the Blues). Allowance 95%, individual stroke play.
 *
 *   Rules of Handicapping 6.1   Course Handicap = Index x Slope / 113 + (Course Rating - par)
 *   6.2a                        Playing Handicap = Course Handicap (unrounded) x 95%, rounded once, a half upwards
 *   6.2b                        tees of a higher par: the difference in par is added AFTER, here 73 - 72 = 1
 *
 *   White: Course Handicap = Index (113 / 113, and 72.0 - 72 = 0), so Playing Handicap = round(0.95 x Index).
 *   Blue:  Course Handicap = Index x 121 / 113 + 1.1, Playing Handicap = round(0.95 x that) + 1.
 *
 *   One absolute row: Callum Thirsk, 6.2 off Blue. 6.2 x 121 / 113 = 6.6389; + 1.1 = 7.7389; x 0.95 = 7.352, 7;
 *   + 1 for the higher par = 8. Gross 78, net 70.
 *
 *    #  player            tees   index   working                          PH   gross  net   to par (net - 72)
 *    1  Odette Marlby     White  14.3    13.585                           14    82    68    -4    phone, certified
 *    2  Callum Thirsk     Blue    6.2    7.7389 x .95 = 7.352, 7, + 1      8    78    70    -2    phone, signal lost
 *    3  Bram Ostler       White   7.4    7.03                              7    77    70    -2    paper
 *    4  Ines Halloway     Blue    2.1    3.3487 x .95 = 3.181, 3, + 1      4    75    71    -1    paper
 *    5  Rufus Penhale     White  +2.4    -2.28, plus 2                    -2    70    72     E    paper (a plus handicap GIVES two)
 *    6  Hester Quill      White   0.0    0                                 0    73    73    +1
 *    7  Jonty Averill     White   3.6    3.42                              3    77    74    +2
 *    8  Mabel Corrie      White   5.8    5.51                              6    81    75    +3
 *    9  Silas Brandreth   White   9.5    9.025                             9    85    76    +4
 *   10  Petra Loxley      White  11.1    10.545                           11    88    77    +5
 *   11  Dougal Finch      White  12.6    11.97                            12    90    78    +6
 *   12  Anwen Trask       White  15.2    14.44                            14    93    79    +7
 *   13  Cormac Yelland    White  16.9    16.055                           16    96    80    +8
 *   14  Freya Dunstan     White  18.4    17.48                            17    98    81    +9
 *   15  Idris Mallow      White  20.0    19.0                             19   101    82    +10
 *   16  Greta Vane        White  22.7    21.565                           22   105    83    +11
 *   17  Hamish Orrin      White  24.5    23.275                           23   107    84    +12
 *   18  Selma Kettle      White  27.9    26.505                           27   112    85    +13
 *   19  Nadia Pruett      Blue   10.4    12.2363 x .95 = 11.624, 12, + 1  13    99    86    +14
 *   20  Otis Ravenhall    Blue   17.5    19.8389 x .95 = 18.847, 19, + 1  20   107    87    +15
 *   21  Wilf Sarsby       Blue   25.3    28.1912 x .95 = 26.782, 27, + 1  28   116    88    +16
 *   22  Zelda Morcott     Blue   30.8    34.0805 x .95 = 32.376, 32, + 1  33   122    89    +17
 *   --  Tobin Ashcombe    White  13.7    13.015                           13   the 7th never holed out: 17 holes, 77
 *   --  Leda Farrant      White  21.0    19.95                            20   nine holes (45), then withdrew
 *
 * SECOND PLACE IS A COUNTBACK, AND THE STROKE FOR THE HIGHER PAR DECIDES IT (ruling 1, 27 Dec 2026; Committee
 * Procedures 5A(6)): Thirsk and Ostler are level on net 70. The last nine less half the playing handicap:
 *
 *   Thirsk  in 5 4 3 6 5 4 3 4 5 = 39, less 8 / 2 = 4    -> 35
 *   Ostler  in 5 5 3 5 4 4 3 4 6 = 39, less 7 / 2 = 3.5  -> 35.5     Thirsk second, Ostler third.
 *
 * With the par stroke left out of the fraction (7 for Thirsk) the last nines are level on 35.5 and the last six
 * (27 - 2.33 = 24.67 against 26 - 2.33 = 23.67) would put Ostler second: the wrong man takes the runner-up prize.
 *
 * THE CARD WITH A BLANK HOLE (Rule 3.3c: in stroke play every hole must be holed out): Ashcombe's seventeen holes
 * are 77, and his thirteen strokes all fall on holes he played (the 7th is stroke index 17), so a board that added
 * them up as a round would read net 64 and put him FIRST, four ahead of the winner. He must hold no place, take no
 * prize and move nobody else's place once the round is closed. While it is open his line must say how far round he
 * is: 17.
 */
const PHASE = process.env.PHASE ?? "L1";
const OUT = process.env.PROBE_DIR!;
const LOG = () => join(OUT, `five-${PHASE}.txt`);
const LMARK = `${MARK}-l24`;
export const L_NAME = `${MARK} Saturday Medal${process.env.RUN ? ` ${process.env.RUN}` : ""}`;
const L_EMAIL = `${LMARK}-club@example.invalid`;
const L_COURSE = `${LMARK} Saturday Links`;
const L_CITY = "Zedmere";
const L_CATALOGUE = `${LMARK}-catalogue`;
const YARDS = PARS.map((p: number, i: number) => (p === 3 ? 150 + i * 3 : p === 4 ? 360 + i * 4 : 500 + i * 2));
/** The Blue set's own card: the 3rd is a four from back there. Par 73. */
const BLUE_PARS = PARS.map((p: number, i: number) => (i === 2 ? 4 : p));
const BLUE = { name: "Blue", courseRating: 74.1, slopeRating: 121, par: 73 };
const PAR = 72;

const sum = (xs: readonly (number | null)[]) => xs.reduce<number>((a, b) => a + (b ?? 0), 0);

/** A card of a given gross: par, then one more stroke a hole from the hardest hole down, round again as needed. */
function cardOf(gross: number): number[] {
  const card = [...PARS] as number[];
  const hardestFirst = (SI as number[]).map((si, i) => ({ si, i })).sort((a, b) => a.si - b.si).map((x) => x.i);
  for (let k = 0; k < gross - PAR; k += 1) card[hardestFirst[k % 18]] += 1;
  return card;
}

interface Entry {
  name: string;
  tee: "White" | "Blue";
  /** As the secretary types it. */
  index: string;
  /** The Playing Handicap, from the table above. A plus handicap is negative. */
  ph: number;
  card: (number | null)[];
  gross: number;
  net: number;
  how: "phone" | "paper";
}
const paper = (name: string, tee: Entry["tee"], index: string, ph: number, gross: number, net: number): Entry => ({ name, tee, index, ph, card: cardOf(gross), gross, net, how: "paper" });

/** The twenty-two who return a card, IN THE ORDER THEY MUST FINISH. */
const FINISH: Entry[] = [
  { name: "Odette Marlby", tee: "White", index: "14.3", ph: 14, card: cardOf(82), gross: 82, net: 68, how: "phone" },
  { name: "Callum Thirsk", tee: "Blue", index: "6.2", ph: 8, card: [5, 5, 3, 5, 5, 4, 3, 4, 5, 5, 4, 3, 6, 5, 4, 3, 4, 5], gross: 78, net: 70, how: "phone" },
  { name: "Bram Ostler", tee: "White", index: "7.4", ph: 7, card: [5, 4, 3, 5, 5, 4, 3, 4, 5, 5, 5, 3, 5, 4, 4, 3, 4, 6], gross: 77, net: 70, how: "paper" },
  paper("Ines Halloway", "Blue", "2.1", 4, 75, 71),
  { name: "Rufus Penhale", tee: "White", index: "+2.4", ph: -2, card: [4, 4, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4, 4, 3, 4, 5], gross: 70, net: 72, how: "paper" },
  paper("Hester Quill", "White", "0.0", 0, 73, 73),
  paper("Jonty Averill", "White", "3.6", 3, 77, 74),
  paper("Mabel Corrie", "White", "5.8", 6, 81, 75),
  paper("Silas Brandreth", "White", "9.5", 9, 85, 76),
  paper("Petra Loxley", "White", "11.1", 11, 88, 77),
  paper("Dougal Finch", "White", "12.6", 12, 90, 78),
  paper("Anwen Trask", "White", "15.2", 14, 93, 79),
  paper("Cormac Yelland", "White", "16.9", 16, 96, 80),
  paper("Freya Dunstan", "White", "18.4", 17, 98, 81),
  paper("Idris Mallow", "White", "20.0", 19, 101, 82),
  paper("Greta Vane", "White", "22.7", 22, 105, 83),
  paper("Hamish Orrin", "White", "24.5", 23, 107, 84),
  paper("Selma Kettle", "White", "27.9", 27, 112, 85),
  paper("Nadia Pruett", "Blue", "10.4", 13, 99, 86),
  paper("Otis Ravenhall", "Blue", "17.5", 20, 107, 87),
  paper("Wilf Sarsby", "Blue", "25.3", 28, 116, 88),
  paper("Zelda Morcott", "Blue", "30.8", 33, 122, 89),
];
const [WINNER, SECOND, THIRD] = FINISH;
/** The 7th never holed out; a bogey on each of the other eight going out, par coming home: 77 through seventeen. */
const BLANK: Entry = { name: "Tobin Ashcombe", tee: "White", index: "13.7", ph: 13, card: PARS.map((p: number, i: number) => (i === 6 ? null : i < 9 ? p + 1 : p)), gross: 77, net: 64, how: "phone" };
/** Nine holes, a bogey each, then off the course. */
const GONE: Entry = { name: "Leda Farrant", tee: "White", index: "21.0", ph: 20, card: PARS.map((p: number, i: number) => (i < 9 ? p + 1 : null)), gross: 45, net: 0, how: "phone" };
const FIELD: Entry[] = [...FINISH, BLANK, GONE];
const emailOf = (e: Entry) => `${LMARK}-p-${String(FIELD.indexOf(e) + 1).padStart(2, "0")}@example.invalid`;
const toParWords = (n: number) => (n === 0 ? "E" : n > 0 ? `+${n}` : `${n}`);
/** A minus sign as a board may print it, read as the one on the keyboard. */
const plain = (s: string) => s.replace(/\u2212/g, "-").replace(/\u00a0/g, " ").trim();

const prisma = new PrismaClient();

test.use({ actionTimeout: 45_000, navigationTimeout: 60_000 });

test.beforeAll(() => {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(LOG(), "");
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

/** A fresh load of a screen. It waits for nothing but the load: each step waits for the control it is about to use. */
async function open(page: Page, path: string) {
  return page.goto(`${path}${path.includes("?") ? "&" : "?"}bust=${Date.now()}`);
}

async function read(page: Page, path: string, name: string, chars = 3000) {
  const res = await open(page, path);
  const text = (await page.locator("body").innerText()).replace(/\s+/g, " ");
  appendFileSync(LOG(), `\n## ${name} [${res?.status()} → ${new URL(page.url()).pathname}] sideways=${await pageSidewaysPx(page)}\n${text.slice(0, chars)}\n`);
  await page.screenshot({ path: join(OUT, `five-${PHASE}-${name}.png`), fullPage: false });
}

const note = (s: string) => appendFileSync(LOG(), `\n# ${s}\n`);

async function as(context: BrowserContext, baseURL: string, session: string) {
  await context.clearCookies();
  await context.addCookies([{ name: "ng_session", value: session, url: baseURL }]);
}

/** This scenario's own club and everything in it, and nothing else: found by its secretary's address. */
async function dropClub() {
  const secretary = await prisma.user.findUnique({ where: { email: L_EMAIL }, select: { id: true } });
  const orgIds = secretary
    ? (await prisma.organizationMember.findMany({ where: { userId: secretary.id, role: "owner" }, select: { organizationId: true } })).map((m) => m.organizationId)
    : [];
  await prisma.event.deleteMany({ where: { organizationId: { in: orgIds } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: `${LMARK}-` } } });
  await prisma.courseCatalog.deleteMany({ where: { id: L_CATALOGUE } });
  await prisma.course.deleteMany({ where: { name: { startsWith: LMARK } } });
}

/** The course as the directory holds it: one rated set, White 72.0 / 113 / par 72. */
async function courseInTheDirectory() {
  await prisma.courseCatalog.create({
    data: {
      id: L_CATALOGUE,
      name: L_COURSE,
      city: L_CITY,
      state: "NY",
      country: "US",
      par: PAR,
      pars: JSON.stringify(PARS),
      yards: JSON.stringify(YARDS),
      strokeIndex: JSON.stringify(SI),
      tees: JSON.stringify([{ name: "White", gender: "any", courseRating: 72.0, slopeRating: 113, par: PAR, yards: sum(YARDS) }]),
    },
  });
}

/** The second rated set on the club's course, with its own card of a higher par. "" until the course is stored. */
async function blueTees(): Promise<string> {
  const ev = await prisma.event.findFirst({ where: { name: L_NAME }, select: { courseId: true } });
  if (!ev?.courseId) return "";
  const has = await prisma.tee.findFirst({ where: { courseId: ev.courseId, name: BLUE.name }, select: { id: true } });
  if (has) return has.id;
  return (await prisma.tee.create({ data: { courseId: ev.courseId, ...BLUE, pars: JSON.stringify(BLUE_PARS), position: 5 }, select: { id: true } })).id;
}

/** The tournament's own row. */
const theEvent = () => prisma.event.findFirstOrThrow({ where: { name: L_NAME }, select: { id: true, defaultTeeId: true, onePrizePerPlayer: true } });

const playerNamed = async (name: string) => {
  const ev = await theEvent();
  return prisma.player.findFirstOrThrow({ where: { eventId: ev.id, name }, select: { id: true, name: true, email: true, status: true, handicap: true, teeId: true } });
};

/** What the club holds for one player's card: the holes, blank as null, and its status. Null when there is no card. */
async function clubHolds(stageId: string, name: string): Promise<{ strokes: (number | null)[]; status: string } | null> {
  const p = await playerNamed(name);
  const card = await prisma.scorecard.findFirst({ where: { stageId, playerId: p.id }, select: { strokes: true, status: true } });
  if (!card) return null;
  const strokes = (JSON.parse(card.strokes) as unknown[]).map((v) => (typeof v === "number" ? v : null));
  while (strokes.length < 18) strokes.push(null);
  return { strokes, status: card.status };
}
const holesOf = async (stageId: string, name: string) => (await clubHolds(stageId, name))?.strokes ?? null;
const statusOf = async (stageId: string, name: string) => (await clubHolds(stageId, name))?.status ?? "no card";

interface BoardRow {
  place: string;
  name: string;
  notes: string;
  thru: string;
  gross: string;
  net: string;
  toPar: string;
}
/** The committee's board, row by row, as it is printed. */
async function boardRows(page: Page): Promise<BoardRow[]> {
  const table = page.locator("table").first();
  await expect(table.locator("tbody tr").first(), "the board has no rows").toBeVisible({ timeout: 30_000 });
  const head = (await innerTextsOf(table.locator("thead tr").first().locator("th"))).map((t) => plain(t).toLowerCase());
  const col = (h: string) => head.findIndex((x) => x.startsWith(h));
  const [pi, ti, gi, ni, oi] = [col("player"), col("thru"), col("gross"), col("net"), col("to par")];
  expect([pi, ti, gi, ni, oi], `the board's columns are ${head.join(" | ")}`).not.toContain(-1);
  const trs = table.locator("tbody tr");
  const rows: BoardRow[] = [];
  for (let i = 0, n = await trs.count(); i < n; i++) {
    const cells = await innerTextsOf(trs.nth(i).locator("td"));
    const [name = "", ...rest] = (cells[pi] ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
    rows.push({ place: plain(cells[0] ?? "").split(/\s+/)[0] ?? "", name, notes: rest.join(" "), thru: plain(cells[ti] ?? ""), gross: plain(cells[gi] ?? ""), net: plain(cells[ni] ?? ""), toPar: plain(cells[oi] ?? "") });
  }
  return rows;
}

/** A member's phone, signed in as them, on My card with the card drawn. */
async function phoneOf(browser: Browser, baseURL: string, who: Entry, errors: string[]) {
  const p = await playerNamed(who.name);
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, baseURL, serviceWorkers: "block" });
  await ctx.addCookies([{ name: "ng_session", value: await memberSession(p.email, p.name), url: baseURL }]);
  const page = await ctx.newPage();
  watchPageErrors(page, errors, who.name);
  await open(page, "/me/card");
  await expect(page.getByRole("textbox", { name: /^Strokes on hole \d+$/ }).first(), `${who.name}'s card did not open`).toBeEnabled({ timeout: 30_000 });
  return { ctx, page };
}

/** The player puts a figure on each of these holes, as they play them. */
async function scoreHoles(page: Page, who: Entry, holes: number[]) {
  for (const h of holes) {
    const strokes = who.card[h - 1];
    if (strokes === null) continue;
    await page.getByRole("button", { name: new RegExp(`^Hole ${h},`) }).click();
    const box = page.getByRole("textbox", { name: `Strokes on hole ${h}`, exact: true });
    await expect(box).toBeEnabled();
    await box.fill(String(strokes));
    await expect(box, `the ${strokes} on hole ${h} was not taken on ${who.name}'s phone`).toHaveValue(String(strokes));
  }
}
const through = (who: Entry, n: number) => who.card.map((s, i) => (i < n ? s : null));
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

test("five L", async ({ page, context, browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== (process.env.PROJECT ?? "desktop"), "one project");
  test.setTimeout(Number(process.env.PHASE_TIMEOUT ?? 900_000));
  const errors: string[] = [];
  /** The phone that loses its signal: a page with no signal throws about the sends it could not make, and that is not the app wrong. */
  const noSignalErrors: string[] = [];
  watchPageErrors(page, errors, "the secretary");

  // CONTROL: the table above adds up before anything is asked of the app.
  for (const e of FINISH) {
    expect(sum(e.card), `${e.name}'s card does not add up to the gross in the table`).toBe(e.gross);
    expect(e.gross - e.ph, `${e.name}'s net in the table is not the gross less the playing handicap`).toBe(e.net);
  }
  expect(FINISH.map((e) => e.net), "the table is not in finishing order").toEqual([...FINISH.map((e) => e.net)].sort((a, b) => a - b));
  expect(sum(BLANK.card), "the seventeen holes are not 77").toBe(77);
  expect(sum(GONE.card), "the nine holes are not 45").toBe(45);
  expect(new Set(FIELD.map((e) => e.name)).size, "two players share a name").toBe(24);

  if (PHASE === "L1") await dropClub(); // the day starts from nothing, whatever an earlier run left
  await as(context, baseURL!, await memberSession(L_EMAIL, "Maud Secretary"));
  await eachKeepsTheirOwn(L_NAME);
  if (await eventFacts(L_NAME)) {
    await open(page, "/tournaments");
    const manage = page.getByRole("button", { name: `Manage ${L_NAME}` });
    if (await manage.count()) {
      await live(manage.first(), "Manage");
      await manage.first().click();
      await page.waitForURL(/\/dashboard/, { timeout: 60_000 });
    }
  }

  // ── L1: the secretary sets the day up and publishes it ────────────────────────────────────────────────────────────
  if (PHASE === "L1") {
    await test.step("a new club makes its Saturday medal", async () => {
      await courseInTheDirectory();
      await createTournament(page, L_NAME, "A series of rounds", L_EMAIL, "club");
    });

    await test.step("the day and the course", async () => {
      await open(page, "/event");
      const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
      await live(page.getByLabel("Tournament dates, first day"), "the tournament's dates");
      await page.getByLabel("Tournament dates, first day").fill(day);
      await page.getByLabel("Tournament dates, last day").fill(day);
      const course = page.getByRole("combobox", { name: "Golf course" });
      await course.click();
      await course.fill(L_COURSE);
      await page.locator('#course-picker-list [role="option"]', { hasText: L_CITY }).first().click();
      const save = page.locator("button.btn-primary", { hasText: /Save event|Adding the course/ });
      if ((await save.count()) && (await becomesEnabled(save))) {
        await save.click();
        await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeVisible({ timeout: 30_000 });
      }
      await expect.poll(async () => !!(await blueTees()), { message: "the tournament's course was never stored, so there is nowhere to put the Blue set", timeout: 30_000 }).toBe(true);
    });

    await test.step("the field plays the Whites unless it is put elsewhere, and anybody with the link may read the board", async () => {
      await open(page, "/event");
      const played = page.locator("#default-tee");
      await expect(played, "Tournament details offered no tees to choose").toBeEnabled({ timeout: 30_000 });
      const white = await played.locator("option", { hasText: /^White/ }).first().getAttribute("value");
      expect(white, "the course has no White set").toBeTruthy();
      await live(played);
      await played.selectOption(white!);
      const save = page.getByRole("button", { name: "Save settings" });
      await expect(save, "nothing offers to keep the tees").toBeEnabled({ timeout: 20_000 });
      await save.click();
      await expect
        .poll(async () => (await theEvent()).defaultTeeId, { message: "the tournament's tees were not stored", timeout: 20_000 })
        .toBe(white);
      await makeBoardPublic(page);
    });

    await test.step("twenty-four entries typed in, with decimal indexes and one plus handicap", async () => {
      await open(page, "/registration");
      await expect(page.getByLabel("Player name", { exact: true }), "Entries has no Add form").toBeVisible({ timeout: 30_000 });
      await live(page.getByLabel("Player name", { exact: true }), "the Add form");
      for (const [i, e] of FIELD.entries()) {
        await page.getByLabel("Player name", { exact: true }).fill(e.name);
        await page.getByRole("textbox", { name: /^Email · optional/ }).fill(emailOf(e));
        await page.getByLabel("Handicap", { exact: true }).fill(e.index);
        await page.getByRole("button", { name: "Add to field" }).click();
        await expect
          .poll(async () => prisma.player.count({ where: { eventId: (await theEvent()).id } }), { message: `${e.name} was not added to the field`, timeout: 30_000 })
          .toBe(i + 1);
        // And the screen has taken the answer in, so the next name is not typed into a form about to be emptied.
        await expect(page.getByText(e.name).first(), `${e.name} is not in the list on Entries`).toBeVisible({ timeout: 20_000 });
      }
      // CONTROL: what the club holds is what was typed, the plus handicap as one.
      for (const e of FIELD) {
        expect((await playerNamed(e.name)).handicap, `${e.name}'s index was not stored as typed`).toBeCloseTo(e.index.startsWith("+") ? -Number(e.index.slice(1)) : Number(e.index), 5);
      }
    });

    await test.step("six of them play the Blues", async () => {
      const blue = await blueTees();
      await open(page, "/registration");
      for (const e of FIELD.filter((x) => x.tee === "Blue")) {
        const tees = page.getByLabel(`Tees for ${e.name}`, { exact: true }).first();
        await expect(tees, `Entries offers no tees for ${e.name}`).toBeVisible({ timeout: 30_000 });
        await live(tees);
        await tees.selectOption(blue);
        await expect.poll(async () => (await playerNamed(e.name)).teeId, { message: `${e.name} was not put on the Blues`, timeout: 20_000 }).toBe(blue);
      }
      expect(await prisma.player.count({ where: { eventId: (await theEvent()).id, teeId: blue } }), "the Blues do not have their six").toBe(6);
    });

    await test.step("one stroke round, on NET", async () => {
      await open(page, "/stages");
      const add = page.getByRole("button", { name: /^Stroke play round/ });
      await expect(add, "Rounds does not offer a stroke play round").toBeVisible({ timeout: 30_000 });
      await live(add, "Stroke play round");
      if (!(await page.getByRole("button", { name: /^Round 1 · Stroke Play Round/ }).count())) {
        await add.click();
        const format = page.getByLabel("Format for every round added");
        await live(format);
        await format.selectOption("Stroke Play");
        await page.getByRole("button", { name: /^Add (1 )?stroke play rounds?/ }).click();
        await expect.poll(async () => (await eventFacts(L_NAME))!.stages.length, { message: "the round was not added", timeout: 30_000 }).toBe(1);
      }
      await open(page, "/stages");
      const header = page.getByRole("button", { name: /^Round 1 · Stroke Play Round/ });
      await live(header, "Round 1");
      await openDisclosure(header);
      const customize = page.getByRole("button", { name: /^Customize this round/ }).first();
      await openDisclosure(customize);
      await page.locator("label.seg-opt", { hasText: /^\s*Net\s*$/ }).first().click();
      await expect
        .poll(async () => (await prisma.stage.findFirst({ where: { eventId: (await theEvent()).id }, select: { scoringBasis: true } }))?.scoringBasis, { message: "the round was not put on net", timeout: 30_000 })
        .toBe("net");
      await eachKeepsTheirOwn(L_NAME);
    });

    await test.step("prizes: net first, second and third, one prize a player", async () => {
      await open(page, "/prizes");
      await live(page.getByRole("button", { name: "Top 3 overall" }), "Top 3 overall");
      await page.getByRole("button", { name: "Top 3 overall" }).click();
      await expect
        .poll(async () => (await prisma.prize.findMany({ where: { eventId: (await theEvent()).id }, orderBy: { position: "asc" }, select: { category: true } })).map((p) => p.category), { message: "the three placing prizes were not made", timeout: 30_000 })
        .toEqual(["Winner", "Runner-up", "Third place"]);
      await open(page, "/prizes");
      const box = page.getByLabel("One prize per player", { exact: true });
      await expect(box, "Prizes has not drawn its box").toBeEnabled({ timeout: 20_000 });
      await live(box);
      await box.check();
      await expect
        .poll(async () => (await theEvent()).onePrizePerPlayer, { message: "one prize per player was not stored", timeout: 20_000 })
        .toBe(true);
    });

    await test.step("Publish to players", async () => {
      await open(page, "/dashboard");
      await live(page.getByRole("button", { name: "Publish to players" }), "Publish to players");
      await page.getByRole("button", { name: "Publish to players" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Publish to players" }).click();
      await expectLaunched(page);
      await read(page, "/dashboard", "published", 2500);
    });
  }

  // ── L2: four members keep their own cards on their phones ─────────────────────────────────────────────────────────
  if (PHASE === "L2") {
    const r1 = (await eventFacts(L_NAME))!.stages[0];
    const open18 = range(1, 18);

    await test.step("the winner plays eighteen on her phone and certifies", async () => {
      const { ctx, page: phone } = await phoneOf(browser, baseURL!, WINNER, errors);
      await scoreHoles(phone, WINNER, open18);
      await expect.poll(() => holesOf(r1.id, WINNER.name), { message: `${WINNER.name}'s eighteen holes are not at the club`, timeout: 60_000 }).toEqual(WINNER.card);
      await expect(phone.getByRole("button", { name: "Certify my card", exact: true }), "the finished card cannot be certified").toBeEnabled({ timeout: 30_000 });
      await phone.getByRole("button", { name: "Certify my card", exact: true }).click();
      await expect(certifiedLine(phone), "her phone does not say the card is certified").toBeVisible({ timeout: 30_000 });
      await expect.poll(() => statusOf(r1.id, WINNER.name), { message: "the card is not certified at the club", timeout: 30_000 }).toBe("certified");
      await ctx.close();
    });

    await test.step("a phone loses its signal after twelve, keeps three holes, and sends them when it is back", async () => {
      const { ctx, page: phone } = await phoneOf(browser, baseURL!, SECOND, noSignalErrors);
      await scoreHoles(phone, SECOND, range(1, 12));
      await expect.poll(() => holesOf(r1.id, SECOND.name), { message: "the first twelve holes are not at the club", timeout: 60_000 }).toEqual(through(SECOND, 12));

      await ctx.setOffline(true);
      await scoreHoles(phone, SECOND, [13, 14, 15]);
      await expect(phone.locator('[role="status"]').first(), "no word of the lost signal on the phone").toContainText("No signal — your holes are saved on this phone and will send when it returns.", { timeout: 20_000 });
      expect(await holesOf(r1.id, SECOND.name), "CONTROL: a hole reached the club with no signal").toEqual(through(SECOND, 12));
      await leaveWithNoSignal(phone);

      await ctx.setOffline(false);
      await open(phone, "/me/card");
      await expect(phone.getByRole("textbox", { name: /^Strokes on hole \d+$/ }).first(), "the card did not open again").toBeEnabled({ timeout: 30_000 });
      await expect.poll(() => holesOf(r1.id, SECOND.name), { message: "the three holes kept on the phone never reached the club", timeout: 90_000 }).toEqual(through(SECOND, 15));

      await scoreHoles(phone, SECOND, [16, 17, 18]);
      await expect.poll(() => holesOf(r1.id, SECOND.name), { message: "the last three holes are not at the club", timeout: 60_000 }).toEqual(SECOND.card);
      await expect(phone.getByRole("button", { name: "Certify my card", exact: true }), "the finished card cannot be certified").toBeEnabled({ timeout: 30_000 });
      await phone.getByRole("button", { name: "Certify my card", exact: true }).click();
      await expect(certifiedLine(phone), "his phone does not say the card is certified").toBeVisible({ timeout: 30_000 });
      await expect.poll(() => statusOf(r1.id, SECOND.name), { message: "the card is not certified at the club", timeout: 30_000 }).toBe("certified");
      note(`the phone with no signal threw ${noSignalErrors.length} while it had none`);
      await ctx.close();
    });

    await test.step("a card with the 7th never holed out is not a certified card", async () => {
      const { ctx, page: phone } = await phoneOf(browser, baseURL!, BLANK, errors);
      await scoreHoles(phone, BLANK, open18);
      await expect.poll(() => holesOf(r1.id, BLANK.name), { message: "the seventeen holes are not at the club", timeout: 60_000 }).toEqual(BLANK.card);
      await expect(phone.getByRole("status").filter({ hasText: "Sent — 17 of 18 holes in" }), "his phone does not say seventeen of eighteen are in").toBeVisible({ timeout: 30_000 });
      // Rule 3.3c: a hole not holed out, so there is no card to certify. If the phone offers Certify, the press must not sign it.
      const certify = phone.getByRole("button", { name: "Certify my card", exact: true });
      const offered = await certify.count();
      if (offered) await certify.click();
      note(`Certify on a card with a blank hole: ${offered ? "offered, and pressed" : "not offered"}`);
      await read(phone, "/me/card", "blank-hole-card", 1500);
      expect(await statusOf(r1.id, BLANK.name), "a card with a hole not holed out was certified").toBe("entered");
      await ctx.close();
    });

    await test.step("a player keeps nine holes and walks in", async () => {
      const { ctx, page: phone } = await phoneOf(browser, baseURL!, GONE, errors);
      await scoreHoles(phone, GONE, range(1, 9));
      await expect.poll(() => holesOf(r1.id, GONE.name), { message: "the nine holes are not at the club", timeout: 60_000 }).toEqual(GONE.card);
      await expect(phone.getByRole("status").filter({ hasText: "Sent — 9 of 18 holes in" }), "her phone does not say nine of eighteen are in").toBeVisible({ timeout: 30_000 });
      await ctx.close();
    });
  }

  // ── L3: the desk — a withdrawal, twenty paper cards, the cards approved, the board while the round is open ─────────
  if (PHASE === "L3") {
    const r1 = (await eventFacts(L_NAME))!.stages[0];

    await test.step("she withdraws the player who walked in after nine", async () => {
      await open(page, "/registration");
      const row = page.locator("tr", { hasText: GONE.name }).first();
      await live(row.getByRole("button", { name: `Withdraw ${GONE.name}` }), "Withdraw");
      await row.getByRole("button", { name: `Withdraw ${GONE.name}` }).click();
      expect((await playerNamed(GONE.name)).status, "one press withdrew somebody without asking").toBe("confirmed");
      await row.getByRole("button", { name: "Withdraw", exact: true }).click();
      await expect.poll(async () => (await playerNamed(GONE.name)).status, { message: "she was not withdrawn", timeout: 20_000 }).toBe("withdrawn");
      expect(await holesOf(r1.id, GONE.name), "withdrawing her lost the nine holes she played").toEqual(GONE.card);
    });

    await test.step("twenty paper cards are typed in at the desk, and each is approved", async () => {
      await open(page, `/entry?round=${r1.id}`);
      for (const e of FINISH.filter((x) => x.how === "paper")) {
        const picker = page.getByLabel("Player", { exact: true });
        await expect(picker).toBeVisible({ timeout: 20_000 });
        const value = await picker.locator("option", { hasText: e.name }).first().getAttribute("value");
        expect(value, `${e.name} is not in Score entry's list`).toBeTruthy();
        await live(picker);
        await picker.selectOption(value!);
        const full = page.getByRole("button", { name: "Full card" });
        const first = page.getByLabel(/^Hole 1, par \d$/);
        await expect(full.or(first).first(), "Score entry drew neither the full card nor its button").toBeVisible({ timeout: 20_000 });
        if (await full.count()) await full.click();
        for (const [i, strokes] of e.card.entries()) await page.getByLabel(new RegExp(`^Hole ${i + 1}, par \\d$`)).fill(String(strokes));
        await page.getByRole("button", { name: /^Save scorecard/ }).click();
        await expect.poll(() => holesOf(r1.id, e.name), { message: `${e.name}'s paper card was not saved as typed`, timeout: 30_000 }).toEqual(e.card);
        // A typed card is "entered", not yet a result: she accepts it, named, on the same screen.
        // The row is the button's own parent: a box further out also holds the player's name before the row is drawn, and another's button.
        const row = page.getByRole("button", { name: "Approve anyway" }).locator("xpath=..").filter({ hasText: e.name });
        await expect(row, `${e.name}'s saved card is not offered for approval`).toBeVisible({ timeout: 20_000 });
        await row.getByRole("button", { name: "Approve anyway" }).click();
        await expect.poll(() => statusOf(r1.id, e.name), { message: `${e.name}'s card was not approved`, timeout: 30_000 }).toBe("approved");
      }
    });

    await test.step("the two cards certified on phones are approved together", async () => {
      await open(page, `/entry?round=${r1.id}`);
      const clean = page.getByRole("button", { name: "Approve 2 clean cards", exact: true });
      await expect(clean, "the two certified cards are not offered as the clean ones").toBeEnabled({ timeout: 30_000 });
      await live(clean, "Approve 2 clean cards");
      await clean.click();
      for (const e of [WINNER, SECOND]) await expect.poll(() => statusOf(r1.id, e.name), { message: `${e.name}'s certified card was not approved`, timeout: 30_000 }).toBe("approved");
      // And only those: the card with a blank hole is nobody's result.
      expect(await statusOf(r1.id, BLANK.name), "the blanket approval took a card with a hole not holed out").toBe("entered");
    });

    await test.step("the board while the round is open", async () => {
      await read(page, "/leaderboard", "board-open", 3500);
      const rows = await boardRows(page);
      const finished = rows.filter((r) => FINISH.some((e) => e.name === r.name));
      // In net order. The two level on net 70 are held to their order once the round is closed (L4): a tie is decided when
      // the competition is over, so here they are only held to be second and third between them.
      const inOrder = (names: string[]) => [names[0], [names[1], names[2]].sort().join(" / "), ...names.slice(3)];
      expect(inOrder(finished.map((r) => r.name)), "the twenty-two cards in are not in net order").toEqual(inOrder(FINISH.map((e) => e.name)));
      // Each row's strokes are that player's own tees' Playing Handicap: gross less net is the table's figure.
      const printed = new Map<string, string[]>(finished.map((r): [string, string[]] => [r.name, [r.gross, r.net, r.toPar]]));
      for (const e of FINISH) expect(printed.get(e.name), `${e.name}: gross, net and to par, off ${e.tee} with ${e.ph}`).toEqual([String(e.gross), String(e.net), toParWords(e.net - PAR)]);
      const blank = rows.find((r) => r.name === BLANK.name);
      expect(blank, `${BLANK.name} is not on the board`).toBeTruthy();
      expect(blank!.thru, "a card with a hole missing does not say how far round it is").toBe("17");
      const gone = rows.find((r) => r.name === GONE.name);
      expect(gone, `${GONE.name}, who played nine, is not on the results sheet`).toBeTruthy();
      expect(gone!.place, "a player who withdrew holds a place").toBe("—");
      expect(gone!.notes).toContain("WD — withdrew");
    });
  }

  // ── L4: the round is closed ───────────────────────────────────────────────────────────────────────────────────────
  if (PHASE === "L4") {
    const r1 = (await eventFacts(L_NAME))!.stages[0];
    const closedAt = async () => (await prisma.stage.findUniqueOrThrow({ where: { id: r1.id }, select: { closedAt: true } })).closedAt;

    await test.step("closing the round asks about the card that is not a result, by name", async () => {
      expect(await closedAt(), "CONTROL: the round was closed before she closed it").toBeNull();
      await open(page, "/stages");
      const header = page.getByRole("button", { name: /^Round 1 · Stroke Play Round/ });
      const box = page.getByRole("checkbox", { name: /^This round is finished/ });
      await live(header, "Round 1");
      await openDisclosure(header);
      await expect(box).toBeVisible({ timeout: 20_000 });
      await box.click();
      const ask = page.getByRole("group", { name: "Close the round anyway?" });
      await expect(ask, "the round closed, or was refused, without asking about the card with a hole missing").toContainText(BLANK.name, { timeout: 20_000 });
      note(`closing asks: ${(await ask.innerText()).replace(/\s+/g, " ")}`);
      // Nobody else's card is named: twenty-two are approved, and the player who withdrew owes none.
      for (const e of [...FINISH, GONE]) await expect(ask, `${e.name}'s card is named as not in`).not.toContainText(e.name);
      await ask.getByRole("button", { name: "Close anyway" }).click();
      await expect.poll(closedAt, { timeout: 20_000, message: "Close anyway did not close the round" }).not.toBeNull();
    });

    await test.step("the board once the round is closed: twenty-two places, by the table", async () => {
      await read(page, "/leaderboard", "board-closed", 3500);
      const rows = await boardRows(page);
      expect(rows.length, "the results sheet does not list the twenty-four").toBe(24);
      expect(
        rows.slice(0, 22).map((r) => [r.place, r.name, r.gross, r.net, r.toPar]),
        "the closed board is not the table worked from the Rules",
      ).toEqual(FINISH.map((e, i) => [String(i + 1), e.name, String(e.gross), String(e.net), toParWords(e.net - PAR)]));
      // Rule 3.3c: no score for the round, so no place — and not first on a net 64 of seventeen holes.
      const blank = rows.find((r) => r.name === BLANK.name)!;
      expect(blank, `${BLANK.name} is not on the results sheet`).toBeTruthy();
      expect(blank.place, "a card with a hole not holed out holds a place").toBe("—");
      expect(blank.notes, "the sheet does not say why he holds no place").toContain("Not ranked — 17 of 18 holes played");
      const gone = rows.find((r) => r.name === GONE.name)!;
      expect(gone.place, "a player who withdrew holds a place").toBe("—");
      expect(gone.notes).toContain("WD — withdrew");
    });

    await test.step("the public board, read by somebody with only the link, says the same", async () => {
      const pub = await readPublicBoard(page, baseURL!);
      appendFileSync(LOG(), `\n## public-board\n${pub.replace(/\s+/g, " ").slice(0, 3000)}\n`);
      // Place, name, F, the net score to par, as the link prints a row.
      const line = (place: number, e: Entry) => new RegExp(`\\b${place}\\s+${e.name}[\\s\\S]{0,80}?\\bF\\s+${e.net === PAR ? "E" : `${e.net > PAR ? "\\+" : "[-−]"}${Math.abs(e.net - PAR)}`}\\b`);
      const at = FINISH.slice(0, 6).map((e, i) => pub.search(line(i + 1, e)));
      expect(at, `one of the first six is missing or wrong on the public board:\n${pub.slice(0, 1500)}`).not.toContain(-1);
      expect([...at].sort((x, y) => x - y), "the public board is not in the table's order").toEqual(at);
      // Beneath everybody with a score for the round, not among them.
      expect(pub.indexOf(BLANK.name), `${BLANK.name} is listed among those with a score for the round`).toBeGreaterThan(pub.indexOf(FINISH[21].name));
    });
  }

  // ── L5: results final, the prizes, and what everybody else reads ──────────────────────────────────────────────────
  if (PHASE === "L5") {
    try {
      const facts = (await eventFacts(L_NAME))!;

      await test.step("Make results final", async () => {
        await open(page, "/dashboard");
        await pressComplete(page);
        const asked = page.getByRole("alertdialog");
        await expect(asked, "Make results final did not ask first").toBeVisible({ timeout: 15_000 });
        note(`making final asks: ${(await asked.innerText()).replace(/\s+/g, " ")}`);
        await asked.getByRole("button", { name: "Make results final" }).click();
        await expect.poll(async () => (await eventFacts(L_NAME))!.status, { message: "the confirm did not complete the tournament", timeout: 30_000 }).toBe("completed");
      });

      await test.step("each prize goes to the player its list offers, and they are the net first, second and third", async () => {
        await open(page, "/money");
        for (const [i, [category, who]] of ([["Winner", WINNER], ["Runner-up", SECOND], ["Third place", THIRD]] as const).entries()) {
          const list = page.getByLabel(`Winner of ${category}`).locator("visible=true").first();
          await expect(list, `there is no winner list for “${category}”`).toBeEnabled({ timeout: 30_000 });
          const wordsNow = async () => (await textContentsOf(list.locator("option"))).map((t) => t.trim());
          // One prize a player: the list marks ONE person as next, and it is the place this prize is for. Once a prize is given
          // the page is drawn again, and until then the next list still names the one who holds it.
          await expect
            .poll(async () => (await wordsNow()).filter((w) => w.endsWith("· next in line")), { message: `“${category}” does not offer ${who.name}, place ${i + 1}, as next in line`, timeout: 20_000 })
            .toEqual([`${i + 1}. ${who.name} · next in line`]);
          const words = await wordsNow();
          // Nobody without a score for the round is given a place in the list.
          for (const out of [BLANK, GONE]) expect(words.filter((w) => w.includes(out.name) && /^\d/.test(w)), `${out.name} is offered a place`).toEqual([]);
          const id = (await playerNamed(who.name)).id;
          const offer = list.locator("option", { hasText: "next in line" }).first();
          expect(await offer.getAttribute("value"), "the option offered would award somebody else").toBe(id);
          await live(list);
          await list.selectOption(id);
          await expect
            .poll(async () => (await prisma.prize.findFirst({ where: { eventId: facts.id, category }, select: { winnerId: true } }))?.winnerId, { message: `“${category}” was not recorded`, timeout: 30_000 })
            .toBe(id);
        }
      });

      await test.step("the public board still opens for somebody with only the link, and names the winner", async () => {
        const pub = await readPublicBoard(page, baseURL!);
        appendFileSync(LOG(), `\n## public-board-final\n${pub.replace(/\s+/g, " ").slice(0, 3000)}\n`);
        expect(pub, "the public board does not name the winner once the results are final").toContain(WINNER.name);
      });

      await test.step("the report: the champion, the places and the prize winners", async () => {
        const outsider = await browser.newContext({ baseURL });
        try {
          const report = await outsider.newPage();
          watchPageErrors(report, errors, "the report");
          await read(report, `/live/${facts.shareToken}/report`, "report", 3500);
          await expect(report.locator(".fr-crest").filter({ hasText: "Final report" }), "there is no final report").toBeVisible({ timeout: 30_000 });
          await expect(report.locator(".fr-champ-name"), "the report names another champion").toHaveText(WINNER.name);
          const trs = report.locator(".fr-board").first().locator("tbody tr");
          const placed: string[][] = [];
          for (let i = 0; i < 22; i++) {
            const cells = (await textContentsOf(trs.nth(i).locator("td"))).map((t) => plain(t));
            placed.push([cells[0] ?? "", (cells[1] ?? "").startsWith(FINISH[i].name) ? FINISH[i].name : cells[1] ?? "", cells[2] ?? "", cells[3] ?? ""]);
          }
          expect(placed, "the report's places are not the table worked from the Rules").toEqual(FINISH.map((e, i) => [String(i + 1), e.name, String(e.gross), String(e.net)]));
          const section = report.locator("section").filter({ has: report.getByRole("heading", { name: "Prize winners" }) });
          await expect(section, "the report has no prize winners").toBeVisible({ timeout: 30_000 });
          const lines = section.locator(".fr-other > div");
          const winners: string[][] = [];
          for (let i = 0, n = await lines.count(); i < n; i++) {
            const [prize = ""] = await textContentsOf(lines.nth(i).locator("span"));
            const [who = ""] = await textContentsOf(lines.nth(i).locator("b"));
            winners.push([prize.trim(), [WINNER, SECOND, THIRD].find((e) => who.includes(e.name))?.name ?? who.trim()]);
          }
          expect(winners, "the report's prize winners are not the net first, second and third").toEqual([["Winner", WINNER.name], ["Runner-up", SECOND.name], ["Third place", THIRD.name]]);
        } finally {
          await outsider.close();
        }
      });
    } finally {
      // A throwaway club: gone when its day is over, whether or not the day went well. L_KEEP=1 keeps it to be looked at.
      if (process.env.L_KEEP !== "1") await dropClub();
    }
  }

  appendFileSync(LOG(), `\n# page errors: ${errors.length}\n${errors.join("\n")}\n`);
});
