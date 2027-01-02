import type { Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { keepCardOf } from "./keep-on-play";
import { live } from "./live";
import { prisma, makeClub, dropClub, sessionOf, signInWith, type Club } from "./rounds-fixture";

/**
 * A MATCH CARD STANDS STILL WHILE ITS HOLES ARE TAPPED (1 Jan 2027).
 *
 * The card that is kept by tapping who won each hole is one card behind six doors: a player's own match, a round code, a cup's
 * four-ball and a league's, each on the player's own screen and at the desk. Lines over its three answers used to come, grow
 * and go as a hole was saved, by 20 to 170 px: the next tap came down on nothing, or on Next, and the one after that was kept
 * for the hole after. What changes stands under the card now, or has its room from the start.
 *
 *   1. ONE ROW A CARD: the three answers, Previous and Next within 1 px of where they stood, in every frame from before a press
 *      until two seconds after its answer, at the five moments below. A hole taken back is watched at the end of the page too: a
 *      page that gets shorter moves the card there, and nowhere else.
 *   2. THREE PRESSES: a hole is taken back, the other side is pressed near the foot of its answer, and pressed again where the
 *      card did not take it. The result is the first hole's, and the second hole has none.
 *   3. SIGNED OFF UNDER THE CARD: at the page's end Confirm result and Reopen are clear of a phone's own bar, and do what they say.
 *   4. SHOTS THAT COME AND GO: in a net match a hole says who has a shot on it, as a dot on an answer (one against one) or in
 *      words over the answers (two against two). Stepped from a hole with none to one with a shot and back, and saved, the
 *      answers, Previous and Next stay within 1 px, and so does the name on each answer.
 *
 * SCROLL ANCHORING IS OFF HERE: where a browser has it, it hides a card that moves at some places of a page and not at others.
 */

test.use({ serviceWorkers: "block" });

const HOLES = 18;
type Kept = { event: string; round: string; match: string };
const card = (letters: string) => JSON.stringify(Array.from({ length: HOLES }, (_, i) => (letters[i] ?? "-").replace("-", "") || null));

/**
 * THE TWO NET MATCHES OF PART 4, AND THEIR SHOTS WORKED BY HAND (Rules of Handicapping 6.1, 6.2a and Appendix C).
 * No tees are rated here, so a Course Handicap is the Handicap Index itself; the allowance is taken of that, unrounded, and
 * rounded once; stroke index 1 to 18 is holes 1 to 18 in order, so somebody given n shots has them on holes 1 to n.
 *
 *   ONE AGAINST ONE, match play, 100%: 2.4 plays off 2 and 9.6 off 10. The higher is given the difference, 8: a shot on
 *   holes 1 to 8 and none from the 9th. (At a medal's 95% it would be 2 and 9, and the 8th would have none.)
 *
 *   TWO AGAINST TWO, four-ball match play, 90%, each off the lowest of the four:
 *       3.4 x 0.9 =  3.06 ->  3     gives, and gets none
 *      12.9 x 0.9 = 11.61 -> 12     9 shots
 *      13.3 x 0.9 = 11.97 -> 12     9 shots
 *      13.8 x 0.9 = 12.42 -> 12     9 shots    (rounded before the allowance it is 14 x 0.9 = 12.6 -> 13, and a shot on the 10th)
 *   So all three have a shot on holes 1 to 9, and nobody has one from the 10th.
 *
 * NO HOLE HAS TWO: somebody given 19 or more has a shot on every hole, so a hole with two never stands beside a hole with none.
 */
const SHOT_INDEXES = { dots: [2.4, 9.6], words: [3.4, 12.9, 13.3, 13.8] };
const SHOT_FOUR = ["Zz Ailsa Muir", "Zz Bartholomew Hale", "Zz Evangeline Tarn", "Zz Fitzwilliam Reed"];

let club: Club;
let mark = "";
/** The player whose own cards these are. */
let player = "";
let code = "";
const users: string[] = [];
const made = {} as Record<"own" | "code" | "cup" | "league" | "dots" | "words", Kept>;
const mail = (i: number) => `${mark}-p${i}@example.invalid`;

/** A tournament of this club with one round and one match of it, kept by tapping: two players, or two pairs. */
async function kept(name: string, names: string[], event: object, stage: object, indexes: number[] = [2, 9, 14, 21]): Promise<Kept> {
  const e = await prisma.event.create({
    data: {
      organizationId: club.orgId, name: `${mark} ${name}`, status: "live", shape: "single", format: "match", dates: "", course: "Home", city: "",
      address: "", regDeadline: "", shareToken: `${mark}-${name}`, scoreEntryBy: "players", scoreEntryWindow: "during", launchedAt: new Date(),
      customPars: JSON.stringify(new Array(HOLES).fill(4)),
      customYards: JSON.stringify(new Array(HOLES).fill(380)),
      customStrokeIndex: JSON.stringify(Array.from({ length: HOLES }, (_, i) => i + 1)),
      ...event,
    },
  });
  const pairs = names.length === 4;
  const s = await prisma.stage.create({
    data: {
      eventId: e.id, position: 0, type: "Round Robin", format: pairs ? "Four-Ball" : "Match Play", scoringBasis: "gross", holes: HOLES, lineupPublished: true,
      ...(pairs ? { matchKeptBy: "holes" } : { scoreInput: "hole-results" }), ...stage,
    },
  });
  const groups: { id: string }[] = [];
  for (const [i, g] of (pairs ? ["Zz Heron", "Zz Plover"] : ["Group A"]).entries()) groups.push(await prisma.group.create({ data: { eventId: e.id, name: g, position: i } }));
  const field: string[] = [];
  for (const [i, n] of names.entries()) {
    const data = { eventId: e.id, groupId: groups[pairs && i > 1 ? 1 : 0].id, name: n, email: mail(i), status: "confirmed", seed: i + 1, handicap: indexes[i] };
    field.push((await prisma.player.create({ data })).id);
  }
  await prisma.account.create({ data: { eventId: e.id, email: mail(0), name: names[0], role: "player" } });
  const match = { eventId: e.id, stageId: s.id, round: 1, playerAId: "", playerBId: "", teamAId: "", teamBId: "", holes: card("") };
  if (!pairs) {
    const m = await prisma.match.create({ data: { ...match, groupId: groups[0].id, playerAId: field[0], playerBId: field[1] } });
    return { event: e.id, round: s.id, match: m.id };
  }
  const carrier = await prisma.group.create({ data: { eventId: e.id, name: "Four-Ball", position: 2, stageId: s.id, isCarrier: true } });
  const side = async (i: number) =>
    (await prisma.team.create({
      data: {
        eventId: e.id, stageId: s.id, name: ["Zz Muir & Zz Hale", "Zz Holt & Zz Reed"][i], clubGroupId: groups[i].id,
        members: { create: field.slice(i * 2, i * 2 + 2).map((playerId, position) => ({ playerId, position })) },
      },
    })).id;
  const m = await prisma.match.create({ data: { ...match, groupId: carrier.id, teamAId: await side(0), teamBId: await side(1) } });
  return { event: e.id, round: s.id, match: m.id };
}

test.beforeAll(async ({}, testInfo) => {
  mark = `zz-still-${testInfo.project.name}-${testInfo.workerIndex}`;
  await dropClub(mark);
  club = await makeClub(mark);
  code = "ZZ" + Array.from({ length: 6 }, () => "ABCDEFGHJKMNPQRTWXYZ2346789"[Math.floor(Math.random() * 27)]).join("");
  const u = await prisma.user.create({ data: { email: mail(0), name: "Zz Ailsa Muir", password: "x:unusable", emailVerifiedAt: new Date() } });
  users.push(u.id);
  player = sessionOf(u.id);
  const two = ["Zz Ailsa Muir", "Zz Bram Hale"];
  const four = [...two, "Zz Edda Holt", "Zz Finn Reed"];
  made.own = await kept("own", two, {}, {});
  made.code = await kept("code", two, { playerAccess: "code" }, { accessCode: code });
  made.cup = await kept("cup", four, {}, { type: "Team Session" });
  // Net, so a hole names who has a shot there: a line that is longer on one hole than on the next.
  made.league = await kept("league", four, { shape: "series", format: "stroke" }, { scoringBasis: "net" });
  // The two matches of part 4: their handicap indexes are worked into shots where SHOT_INDEXES is written.
  made.dots = await kept("dots", two, {}, { scoringBasis: "net" }, SHOT_INDEXES.dots);
  made.words = await kept("words", SHOT_FOUR, { shape: "series", format: "stroke" }, { scoringBasis: "net" }, SHOT_INDEXES.words);
});

test.afterAll(async () => {
  try {
    await dropClub(mark);
  } finally {
    await prisma.user.deleteMany({ where: { id: { in: users } } });
  }
});

// A press read from the club's own row can be stored before its answer is back: nothing is left on its way when a test ends.
test.afterEach(async ({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

/** The desk before the player's own screen: Suspend play comes to the desk with a tournament's first score, and then it stays. */
const CARDS = {
  "a player's own match": ["own", "player"],
  "a round code's match": ["code", "code"],
  "a cup match at the desk": ["cup", "desk"],
  "a cup match on the player's own screen": ["cup", "player"],
  "a league match at the desk": ["league", "desk"],
  "a league match on the player's own screen": ["league", "player"],
} as const;
type Card = keyof typeof CARDS;
/** Part 4's two: not among the six above, so the moments of part 1 are not walked on them as well. */
const SHOT_CARDS = {
  "a net match on the player's own screen": ["dots", "player"],
  "a net four-ball on the player's own screen": ["words", "player"],
} as const;
type ShotCard = keyof typeof SHOT_CARDS;

const row = (page: Page, n: number) => page.getByRole("group", { name: `Who won hole ${n}`, exact: true });
const answer = (page: Page, n: number, side: "A" | "B") => row(page, n).locator(`[data-result="${side}"]`);
const chip = (page: Page, n: number) => page.getByRole("button", { name: new RegExp(`^Hole ${n}, `) });
const held = async (m: Kept) => JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: m.match } })).holes) as (string | null)[];

type Saves = { sent: number; out: number; heard: number };
/** The match opened as the club holds it, at one hole, its answers well down the screen. Each save's answer takes half a second more. */
async function opened(page: Page, baseURL: string, c: Card | ShotCard, letters: string, hole: number): Promise<Saves> {
  const [which, door]: readonly [keyof typeof made, "player" | "code" | "desk"] = { ...CARDS, ...SHOT_CARDS }[c];
  const m = made[which];
  const begun = letters !== "";
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.goto("about:blank");
  await prisma.match.update({
    where: { id: m.match },
    data: { holes: card(letters), scoreStatus: "pending", scoredAt: begun ? new Date() : null, enteredBy: begun ? "Zz Edda Holt" : "" },
  });
  await page.context().clearCookies();
  if (door !== "code") await signInWith(page.context(), baseURL, door === "player" ? player : club.session, m.event);
  await page.goto(door === "player" ? `/me/match?m=${m.match}` : door === "desk" ? `/entry?round=${m.round}&m=${m.match}` : "/play");
  // What the moment before left on this phone is not this one's.
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  if (door === "code") {
    await expect(page.getByLabel("Your code")).toBeEnabled({ timeout: 20_000 });
    await page.getByLabel("Your code").fill(code);
    await page.getByRole("button", { name: "Continue" }).click();
    await keepCardOf(page, "Zz Ailsa Muir");
  }
  await live(chip(page, hole));
  // The scroll bar of a desktop stands from the start: one that comes as the page grows moves it all sideways by half its own width.
  await page.addStyleTag({ content: "* { overflow-anchor: none !important } html { overflow-y: scroll !important }" });
  const saves: Saves = { sent: 0, out: 0, heard: 0 };
  await page.route("**/*", async (route) => {
    const req = route.request();
    if (req.method() !== "POST" || !(req.postData() ?? "").includes(m.match)) return route.fallback();
    saves.sent++;
    saves.out++;
    // A connection of its own for each save: one left idle between two saves may be closed by the server as the next is sent.
    const response = await route.fetch({ headers: { ...req.headers(), connection: "close" } });
    await new Promise((ok) => setTimeout(ok, 500));
    await route.fulfill({ response }).catch(() => {});
    saves.out--;
    saves.heard = Date.now();
  });
  if (!(await row(page, hole).count())) await chip(page, hole).click();
  await expect(answer(page, hole, "A")).toBeEnabled();
  await scrolledTo(page, hole, 0.7);
  return saves;
}
/** The answers so far down the screen, or as near to it as the page's own end lets them stand. */
async function scrolledTo(page: Page, hole: number, part: number): Promise<void> {
  const { y } = (await row(page, hole).boundingBox())!;
  await page.evaluate(([top, at]) => window.scrollBy({ top: top - innerHeight * at, behavior: "instant" }), [y, part]);
  await page.waitForTimeout(250);
}
const middleOf = async (page: Page, hole: number, side: "A" | "B", down = 0.5) => {
  const r = (await answer(page, hole, side).boundingBox())!;
  return { x: r.x + r.width / 2, y: r.y + r.height * down };
};
const pressAt = (page: Page, at: { x: number; y: number }, touch: boolean) => (touch ? page.touchscreen.tap(at.x, at.y) : page.mouse.click(at.x, at.y));

/**
 * Every frame from now: the furthest an answer, Previous or Next has been from where it stands now, and how many of them there are.
 * Measured from the phone's tabs where they are shown: a phone's own bar grows and shrinks the window, and carries the tabs with it.
 * `names`: the name written on each answer is watched too, line by line. A dot that comes beside it must not push it along.
 */
const watched = (page: Page, names = false) =>
  page.evaluate((withNames) => {
    const read = () => {
      const tabs = document.querySelector(".sp-foot")?.getBoundingClientRect();
      const from = tabs && tabs.height > 0 ? tabs.top : 0;
      const presses = [...document.querySelectorAll('.sc-pick-row button, [role="group"][aria-label="Holes"] button')].map((b) => b.getBoundingClientRect());
      const lines = [...document.querySelectorAll(".sc-pick-row button")].flatMap((b) => {
        if (!withNames || !b.firstChild) return [];
        const words = document.createRange();
        words.selectNode(b.firstChild);
        return [...words.getClientRects()];
      });
      return { presses: presses.length, at: [...presses, ...lines].flatMap((r) => [r.left, r.right, r.top - from, r.bottom - from]) };
    };
    const was = read();
    const seen = { presses: was.presses, moved: 0, frames: 0 };
    (window as unknown as { zzSeen: typeof seen }).zzSeen = seen;
    const look = () => {
      const now = read().at;
      seen.frames++;
      seen.moved = Math.max(seen.moved, now.length === was.at.length ? Math.max(...now.map((v, i) => Math.abs(v - was.at[i]))) : 9999);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, names);
const seenBy = (page: Page) => page.evaluate(() => (window as unknown as { zzSeen: { presses: number; moved: number; frames: number } }).zzSeen);

/* ── 1. The card stands still ──────────────────────────────────────────────────────────────────────────────────────── */

const MOMENTS = [
  { at: "a first hole", letters: "", hole: 1, then: "A" },
  { at: "a match begun earlier", letters: "---A", hole: 1, then: "A--A" },
  { at: "the only hole taken back", letters: "A", hole: 1, then: "" },
  { at: "the only hole taken back, at the page's end", letters: "A", hole: 1, then: "", end: true },
  { at: "the hole that decides", letters: "AAAAAAAAA", hole: 10, then: "AAAAAAAAAA" },
  { at: "a deciding hole taken back", letters: "AAAAAAAAAA", hole: 10, then: "AAAAAAAAA" },
  { at: "a deciding hole taken back, at the page's end", letters: "AAAAAAAAAA", hole: 10, then: "AAAAAAAAA", end: true },
] as const;

for (const c of Object.keys(CARDS) as Card[]) {
  test(`${c} stands still`, async ({ page, baseURL, hasTouch }, testInfo) => {
    test.setTimeout(240_000);
    for (const moment of MOMENTS) {
      await test.step(moment.at, async () => {
        const saves = await opened(page, baseURL!, c, moment.letters, moment.hole);
        if ("end" in moment) await scrolledTo(page, moment.hole, 0.2);
        await watched(page);
        await pressAt(page, await middleOf(page, moment.hole, "A"), !!hasTouch);
        await expect.poll(() => saves.sent > 0 && saves.out === 0, { timeout: 20_000, message: `${moment.at}: the press was not sent and answered` }).toBe(true);
        await page.waitForTimeout(2_000);
        const seen = await seenBy(page);
        testInfo.annotations.push({ type: "moved", description: `${c}, ${moment.at}: ${seen.moved.toFixed(1)} px in ${seen.frames} frames` });
        expect(JSON.stringify(await held(made[CARDS[c][0]])), `${moment.at}: the club holds the press`).toBe(card(moment.then));
        expect(seen.presses, "three answers, Previous and Next").toBe(5);
        expect(seen.frames, "nothing was watched").toBeGreaterThan(20);
        expect.soft(seen.moved, `${moment.at}: px an answer, Previous or Next moved`).toBeLessThanOrEqual(1);
      });
    }
  });
}

/* ── 2. Three presses ──────────────────────────────────────────────────────────────────────────────────────────────── */

test("a hole taken back and tapped for the other side is that hole's", async ({ page, baseURL, hasTouch }) => {
  test.setTimeout(180_000);
  for (const c of ["a player's own match", "a round code's match", "a cup match on the player's own screen"] as const) {
    await test.step(c, async () => {
      const m = made[CARDS[c][0]];
      const saves = await opened(page, baseURL!, c, "A", 1);
      const other = await middleOf(page, 1, "B", 0.9);
      await pressAt(page, await middleOf(page, 1, "A"), !!hasTouch);
      await expect.poll(() => saves.sent > 0 && saves.out === 0, { timeout: 20_000 }).toBe(true);
      await page.waitForTimeout(300);
      await pressAt(page, other, !!hasTouch);
      await page.waitForTimeout(600);
      // Somebody whose tap the strip does not show taps that side again, on the card as it stands by then.
      if (/not played/.test((await chip(page, 1).getAttribute("aria-label")) ?? "")) {
        const again = (await page.locator('.sc-pick-row [data-result="B"]').boundingBox())!;
        await pressAt(page, { x: again.x + again.width / 2, y: again.y + again.height / 2 }, !!hasTouch);
      }
      await expect.poll(async () => JSON.stringify(await held(m)), { timeout: 20_000, message: "the result is not the first hole's alone" }).toBe(card("B"));
      await expect.poll(() => saves.out === 0 && Date.now() - saves.heard > 1_000, { timeout: 20_000 }).toBe(true);
      expect(JSON.stringify(await held(m)), "the second hole was given a result").toBe(card("B"));
    });
  }
});

/* ── 3. Signed off under the card ──────────────────────────────────────────────────────────────────────────────────── */

for (const c of ["a cup match at the desk", "a league match at the desk"] as const) {
  test(`${c} is confirmed and reopened at the page's end`, async ({ page, baseURL, hasTouch }) => {
    test.setTimeout(120_000);
    const m = made[CARDS[c][0]];
    const saves = await opened(page, baseURL!, c, "AAAAAAAAAA", 10);
    for (const [name, becomes] of [["Confirm result", "confirmed"], ["Reopen", "pending"]] as const) {
      await test.step(name, async () => {
        const button = page.getByRole("button", { name, exact: true });
        await live(button);
        await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
        await page.waitForTimeout(250);
        const r = (await button.boundingBox())!;
        // Its middle and a little in from each corner: nothing fixed to the screen lies over any of it.
        const points = [[0.5, 0.5], [0.05, 0.1], [0.95, 0.1], [0.05, 0.9], [0.95, 0.9]].map(([x, y]) => [r.x + r.width * x, r.y + r.height * y]);
        const there = await page.evaluate((at) => at.map(([x, y]) => document.elementFromPoint(x, y)?.closest("button")?.textContent?.trim() ?? "not a button"), points);
        expect(there, `${name}: what a finger meets on it`).toEqual(points.map(() => name));
        await pressAt(page, { x: r.x + r.width / 2, y: r.y + r.height / 2 }, !!hasTouch);
        await expect.poll(async () => (await prisma.match.findUniqueOrThrow({ where: { id: m.match } })).scoreStatus, { timeout: 20_000 }).toBe(becomes);
        await expect.poll(() => saves.out, { timeout: 20_000 }).toBe(0);
      });
    }
  });
}

/* ── 4. Shots that come and go ─────────────────────────────────────────────────────────────────────────────────────── */

/** The last hole with a shot, the hole after it, which has none, and the halves the club holds before them (`SHOT_INDEXES`). */
const SHOT_HOLES = {
  "a net match on the player's own screen": { shot: 8, none: 9, halved: "HHHHHHH" },
  "a net four-ball on the player's own screen": { shot: 9, none: 10, halved: "HHHHHHHH" },
} as const;
const THREE_WITH_A_SHOT = "Shots here: Zz Bartholomew Hale, Zz Evangeline Tarn, Zz Fitzwilliam Reed";
const NOBODY_HAS_ONE = "No shots on this hole";

test("a net match's shots come and go and the card stands still", async ({ page, baseURL, hasTouch }, testInfo) => {
  test.setTimeout(120_000);
  for (const c of Object.keys(SHOT_CARDS) as ShotCard[]) {
    await test.step(c, async () => {
      const { shot, none, halved } = SHOT_HOLES[c];
      /** The card a hole is drawn on: the words about its shots stand on it, over the answers. */
      const cardOf = (n: number) => row(page, n).locator("xpath=..");
      /** CONTROL: what a hole says about shots is there where the Rules give one, and is not there on the hole after. */
      const says = async (n: number) => {
        await expect(row(page, n)).toBeVisible();
        if (c === "a net match on the player's own screen") {
          await expect(answer(page, n, "B")).toHaveAttribute("aria-label", `Hole ${n} to Zz Bram Hale${n === shot ? ", who gets a shot" : ""}`);
          if (n === shot) await expect(answer(page, n, "B"), "the dot of a shot").toContainText("•");
          else await expect(answer(page, n, "B"), "a dot on a hole with no shot").not.toContainText("•");
          await expect(answer(page, n, "A")).toHaveAttribute("aria-label", `Hole ${n} to Zz Ailsa Muir`);
          await expect(answer(page, n, "A"), "a dot for the player who gives the shots").not.toContainText("•");
        } else {
          await expect(cardOf(n).getByText(n === shot ? THREE_WITH_A_SHOT : NOBODY_HAS_ONE, { exact: true })).toBeVisible();
          await expect(cardOf(n).getByText(n === shot ? NOBODY_HAS_ONE : "Shots here")).toHaveCount(0);
        }
      };
      const stepped = async (name: "Previous" | "Next", to: number) => {
        const r = (await page.getByRole("group", { name: "Holes", exact: true }).getByRole("button", { name }).boundingBox())!;
        await pressAt(page, { x: r.x + r.width / 2, y: r.y + r.height / 2 }, !!hasTouch);
        await says(to);
      };

      const saves = await opened(page, baseURL!, c, halved, none);
      // Higher up than the other parts have it: Previous and Next are pressed here too, clear of a phone's tabs.
      await scrolledTo(page, none, 0.45);
      await says(none);
      await watched(page, true);
      await stepped("Previous", shot);
      await stepped("Next", none);
      await stepped("Previous", shot);
      // The hole with a shot is saved, and the card goes on by itself to the hole with none.
      await pressAt(page, await middleOf(page, shot, "A"), !!hasTouch);
      await expect.poll(() => saves.sent > 0 && saves.out === 0, { timeout: 20_000, message: `${c}: the press was not sent and answered` }).toBe(true);
      await says(none);
      await page.waitForTimeout(1_000);
      const seen = await seenBy(page);
      testInfo.annotations.push({ type: "moved", description: `${c}: ${seen.moved.toFixed(1)} px in ${seen.frames} frames` });
      expect(JSON.stringify(await held(made[SHOT_CARDS[c][0]])), "the club holds the hole that was saved").toBe(card(`${halved}A`));
      expect(seen.presses, "three answers, Previous and Next").toBe(5);
      expect(seen.frames, "nothing was watched").toBeGreaterThan(20);
      expect.soft(seen.moved, `${c}: px an answer, its name, Previous or Next moved between a hole with a shot and one with none`).toBeLessThanOrEqual(1);
    });
  }
});
