import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { keepCardOf } from "./keep-on-play";
import { live } from "./live";
import { overflowing, pageSidewaysPx } from "./overflow";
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
 * AND WHAT THE CHANGE MOVED, LOOKED AT ONCE (2 Jan 2027; the three points the Principal Engineer's read left for a browser):
 *   5. THE DESK'S LIST AT 320: eight four-balls with names as long as a pair's may be. Every match is reached and pressed, nothing
 *      is wider than the screen, a match is as tall after its first score as before it, and the room held for what a match may
 *      come to say is no more than that, with its words in the middle. The heights are in the annotations, with a picture.
 *   6. CONFIRM RESULT AT 320: it stands under the card now, where the deciding hole moves nothing. So Review on the Dashboard, and
 *      a match of the list that says "Awaiting approval", open the screen at it (UI/UX, 2 Jan 2027). Kept on cards, a round in
 *      sides lists its results to approve, and Review opens at that list.
 *   7. SUSPEND PLAY AT 821 AND WIDER: it takes no height, lies over no words and nothing lies over it, in today's frame (the
 *      strip folded) and in the new one (the rail in the strip's place). The stepper is drawn open on the event's home only,
 *      which has no list of matches: Score entry has no open state to walk.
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
const made = {} as Record<"own" | "code" | "cup" | "league" | "dots" | "words" | "review" | "onCards" | "suspend", Kept>;
const mail = (i: number) => `${mark}-p${i}@example.invalid`;

/**
 * Part 5's sixteen pairs, each within a letter or four of the longest name a pair may have (40, `TEAM_NAME_MAX`): the first eight
 * play the last eight. Invented, every one.
 */
const LONG_PAIRS = [
  "Zz Featherstone-Ravenscroft & Zz Yarrow",
  "Zz Fitzgerald-Montgomery & Zz Kinnaird",
  "Zz Cholmondeley-Warburton & Zz Lochhead",
  "Zz Haverford-Pennington & Zz Penhallow",
  "Zz Willoughby-Carrington & Zz Trevelyan",
  "Zz Ashworth-Greenhalgh & Zz Underhill",
  "Zz Macallister-Drummond & Zz Vanstone",
  "Zz Pemberton-Hargreaves & Zz Whitlock",
  "Zz Thistlewood-Marchbank & Zz Ashdown",
  "Zz Oglethorpe-Winterton & Zz Brackley",
  "Zz Kirkpatrick-Lennoxlove & Zz Coverdale",
  "Zz Blenkinsop-Rutherford & Zz Dunmore",
  "Zz Abercrombie-Sinclair & Zz Eastlake",
  "Zz Hetherington-Valance & Zz Fenwick",
  "Zz Wolstenholme-Bairdmore & Zz Garside",
  "Zz Carruthers-Dalrymple & Zz Hartwell",
];
type Eight = { event: string; round: string; matches: string[] };
let eight: Eight = { event: "", round: "", matches: [] };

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

/** Part 5's round: a cup session of eight four-balls kept by tapping, none begun, every pair under one of `LONG_PAIRS`. */
async function eightFourBalls(): Promise<Eight> {
  const tooLong = LONG_PAIRS.filter((n) => n.length > 40);
  if (LONG_PAIRS.length !== 16 || tooLong.length) throw new Error(`CONTROL: sixteen pairs of 40 letters at most, not ${LONG_PAIRS.length} with ${tooLong.join(", ") || "none"} too long`);
  const k = await kept("eight", ["Zz Ailsa Muir", "Zz Bram Hale", "Zz Edda Holt", "Zz Finn Reed"], {}, { type: "Team Session" });
  const first = await prisma.match.findUniqueOrThrow({ where: { id: k.match } });
  await prisma.team.update({ where: { id: first.teamAId }, data: { name: LONG_PAIRS[0] } });
  await prisma.team.update({ where: { id: first.teamBId }, data: { name: LONG_PAIRS[8] } });
  const clubs = await prisma.group.findMany({ where: { eventId: k.event, isCarrier: false }, orderBy: { position: "asc" } });
  const matches = [k.match];
  for (let i = 1; i < 8; i++) {
    const sides: string[] = [];
    for (const [s, clubGroup] of clubs.slice(0, 2).entries()) {
      const name = LONG_PAIRS[i + s * 8];
      const members: { playerId: string; position: number }[] = [];
      for (const [position, surname] of name.replace(/^Zz /, "").split(" & Zz ").entries()) {
        const n = i * 4 + s * 2 + position;
        const data = { eventId: k.event, groupId: clubGroup.id, name: `Zz ${["Ada", "Ben"][position]} ${surname}`, email: `${mark}-e${n}@example.invalid`, status: "confirmed", seed: n + 1, handicap: 6 + n };
        members.push({ playerId: (await prisma.player.create({ data })).id, position });
      }
      sides.push((await prisma.team.create({ data: { eventId: k.event, stageId: k.round, name, clubGroupId: clubGroup.id, members: { create: members } } })).id);
    }
    const data = { eventId: k.event, stageId: k.round, round: 1, playerAId: "", playerBId: "", groupId: first.groupId, teamAId: sides[0], teamBId: sides[1], holes: card("") };
    matches.push((await prisma.match.create({ data })).id);
  }
  return { event: k.event, round: k.round, matches };
}

/** A second match in a round of pairs, nobody having played in it, which Score entry draws first: it lists them by id. */
async function notPlayedAbove(k: Kept) {
  const first = await prisma.match.findUniqueOrThrow({ where: { id: k.match } });
  const sides: string[] = [];
  for (const [s, teamId] of [first.teamAId, first.teamBId].entries()) {
    const { clubGroupId } = await prisma.team.findUniqueOrThrow({ where: { id: teamId } });
    const members: { playerId: string; position: number }[] = [];
    for (const [position, name] of [["Zz Gwen Orme", "Zz Hugh Pask"], ["Zz Ines Quill", "Zz Joss Ryde"]][s].entries()) {
      const data = { eventId: k.event, groupId: clubGroupId!, name, email: `${mark}-n${s}${position}@example.invalid`, status: "confirmed", seed: 5 + s * 2 + position, handicap: 9 };
      members.push({ playerId: (await prisma.player.create({ data })).id, position });
    }
    const name = ["Zz Orme & Zz Pask", "Zz Quill & Zz Ryde"][s];
    sides.push((await prisma.team.create({ data: { eventId: k.event, stageId: k.round, name, clubGroupId, members: { create: members } } })).id);
  }
  const data = { id: `0${k.match}`, eventId: k.event, stageId: k.round, round: 1, playerAId: "", playerBId: "", groupId: first.groupId, teamAId: sides[0], teamBId: sides[1], holes: card("") };
  await prisma.match.create({ data });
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
  // Parts 5 to 7, each a cup session of its own: nothing the parts above do to a match is theirs, or the other way round.
  made.review = await kept("review", four, {}, { type: "Team Session" });
  await notPlayedAbove(made.review);
  made.onCards = await kept("oncards", four, {}, { type: "Team Session", matchKeptBy: "cards" });
  made.suspend = await kept("suspend", four, {}, { type: "Team Session" });
  eight = await eightFourBalls();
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

/* ── 5. The desk's list at 320 ─────────────────────────────────────────────────────────────────────────────────────── */

/** The secretary's own session, in one tournament of this club. */
async function atTheDesk(page: Page, baseURL: string, event: string): Promise<void> {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.context().clearCookies();
  await signInWith(page.context(), baseURL, club.session, event);
}

/**
 * The desk's list as it is drawn, in px down the page: each match's line, how many lines of words it says (`said`), how many it
 * holds room for (`held`), the px left empty under its words, and where the card's first answer starts.
 */
const listed = (page: Page) =>
  page.evaluate(() => {
    const nav = document.querySelector('nav[aria-label="Matches in this round"]');
    if (!nav) return null;
    const lines = [...nav.querySelectorAll("a")].map((link) => {
      const r = link.getBoundingClientRect();
      const at = { top: Math.round(r.top + scrollY), height: Math.round(r.height), left: r.left, right: r.right };
      const room = link.querySelector(".keeps-room");
      const words = room?.querySelector(":scope > span:not([data-room])");
      if (!room || !words) return { ...at, said: 0, held: 0, empty: 0, above: 0, under: 0, spare: 0 };
      const range = document.createRange();
      range.selectNodeContents(words);
      const rects = [...range.getClientRects()].filter((rect) => rect.width > 0);
      const tops = [...new Set(rects.map((rect) => Math.round(rect.top)))].sort((x, y) => x - y);
      const pitch = tops.length > 1 ? tops[1] - tops[0] : parseFloat(getComputedStyle(words).lineHeight) || (rects[0]?.height ?? 0) * 1.2;
      const held = pitch > 0 ? Math.round(room.getBoundingClientRect().height / pitch) : 0;
      const box = room.getBoundingClientRect();
      const longest = Math.max(...[...room.querySelectorAll(":scope > [data-room]")].map((el) => el.getBoundingClientRect().height));
      const above = Math.min(...rects.map((rect) => rect.top)) - box.top;
      const under = box.bottom - Math.max(...rects.map((rect) => rect.bottom));
      return { ...at, said: tops.length, held, empty: Math.round((held - tops.length) * pitch), above, under, spare: box.height - longest };
    });
    const box = nav.getBoundingClientRect();
    const first = document.querySelector(".sc-pick-row button")?.getBoundingClientRect();
    return { top: Math.round(box.top + scrollY), height: Math.round(box.height), lines, card: first ? Math.round(first.top + scrollY) : -1, screen: innerHeight, width: innerWidth };
  });

/** The eight, opened at the desk on the first of them, and the list as it stands before any score. */
async function eightOpened(page: Page, baseURL: string) {
  await prisma.match.updateMany({ where: { id: { in: eight.matches } }, data: { holes: card(""), scoreStatus: "pending", scoredAt: null, enteredBy: "" } });
  await atTheDesk(page, baseURL, eight.event);
  await page.goto(`/entry?round=${eight.round}&m=${eight.matches[0]}`);
  const lines = page.getByRole("main").getByRole("navigation", { name: "Matches in this round" }).getByRole("link");
  await expect(lines, "CONTROL: the list does not hold the eight").toHaveCount(8, { timeout: 30_000 });
  await live(lines.first());
  await expect(lines.first(), "CONTROL: a match does not say its two pairs").toContainText(/Zz .+ & Zz .+ v Zz .+ & Zz .+/);
  const list = await listed(page);
  if (!list) throw new Error("CONTROL: the list could not be measured");
  expect(page.viewportSize()?.width, "CONTROL: this is not a 320px screen").toBe(320);
  expect(list.lines.map((l) => l.said > 0 && l.held >= l.said), "CONTROL: a match's words or its room were not measured").toEqual(list.lines.map(() => true));
  return { lines, list };
}

test("the desk's list of eight four-balls at 320: every match is reached and pressed, and nothing is wider than the screen", async ({ page, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "small-phone", "the point is a 320px phone's");
  test.setTimeout(240_000);
  const { lines, list } = await eightOpened(page, baseURL!);
  const empty = list.lines.reduce((sum, l) => sum + l.empty, 0);
  testInfo.annotations.push({
    type: "heights",
    description:
      `the list is ${list.height} px, ${(list.height / list.screen).toFixed(1)} screens of ${list.screen}; with its words alone it would be ${list.height - empty}; ` +
      `each match ${list.lines.map((l) => `${l.height} (${l.said} lines said, room for ${l.held})`).join(", ")}; ` +
      `the list starts ${list.top} px down and the card's first answer ${list.card} px down, ${(list.card / list.screen).toFixed(1)} screens`,
  });
  await testInfo.attach("the desk's list at 320, eight four-balls, none begun", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

  expect.soft(await pageSidewaysPx(page), "the page scrolls sideways, px").toBeLessThanOrEqual(0);
  expect.soft(await overflowing(page), "something runs past the edge of the screen").toEqual([]);
  expect.soft(list.lines.filter((l) => l.left < 0 || l.right > 321).map((l) => `${Math.round(l.left)} to ${Math.round(l.right)}`), "a match of the list is wider than the screen").toEqual([]);

  // Every one of them, by its place in the list: the press lands, and the list says it is the one open.
  const pressed = new Set<string>();
  let open = "";
  for (let i = 0; i < 8; i++) {
    await test.step(`match ${i + 1} of 8 is pressed`, async () => {
      const line = lines.nth(i);
      const id = new URL((await line.getAttribute("href")) ?? "", baseURL).searchParams.get("m") ?? "";
      expect(eight.matches, `match ${i + 1} leads to no match of this round`).toContain(id);
      await live(line);
      await line.click({ timeout: 20_000 });
      await expect(lines.nth(i), `match ${i + 1} was pressed and is not the one open`).toHaveAttribute("aria-current", "page", { timeout: 20_000 });
      await expect(lines.and(page.locator('[aria-current="page"]')), "two matches say they are open").toHaveCount(1);
      await expect(page).toHaveURL(new RegExp(`[?&]m=${id}(&|$)`));
      pressed.add(id);
      open = id;
    });
  }
  expect(pressed.size, "eight different matches were not opened").toBe(8);

  // The card under the list is the match pressed: its first hole is tapped, and that match holds it. Its line says more, in the room it had.
  const was = (await listed(page))!.lines[7];
  await live(chip(page, 1));
  if (!(await row(page, 1).count())) await chip(page, 1).click();
  await answer(page, 1, "A").click();
  await expect.poll(async () => JSON.stringify(await held({ event: eight.event, round: eight.round, match: open })), { timeout: 20_000, message: "the tap is not the pressed match's" }).toBe(card("A"));
  await expect(lines.nth(7), "the match's line does not say where it stands").toContainText(" · ", { timeout: 20_000 });
  const now = (await listed(page))!.lines[7];
  testInfo.annotations.push({ type: "heights", description: `the eighth match: ${was.height} px and ${was.said} lines before its first score, ${now.height} px and ${now.said} lines after` });
  expect(now.said, "CONTROL: where it stands took no more room than its names").toBeGreaterThanOrEqual(was.said);
  expect.soft(Math.abs(now.height - was.height), "px a match of the list grew or shrank with its first score").toBeLessThanOrEqual(1);
  expect.soft(await overflowing(page), "with a score in, something runs past the edge of the screen").toEqual([]);
});

/**
 * The room is for "… 10 & 8 · Awaiting approval", which says the winning pair's name a second time. It is kept, so that no match
 * changes height (UI/UX, 2 Jan 2027); what is asked here is that it is no more than that line needs, and that the words stand in
 * the middle of it, so the spare room reads as the button's own.
 */
test("the desk's list at 320 holds room for the longest a match can say and no more, and its words stand in the middle of it", async ({ page, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "small-phone", "the point is a 320px phone's");
  test.setTimeout(120_000);
  const { list } = await eightOpened(page, baseURL!);
  testInfo.annotations.push({ type: "heights", description: `lines said and held, and px empty, match by match: ${list.lines.map((l) => `${l.said}/${l.held} (${l.empty} px)`).join(", ")}` });
  await testInfo.attach("the room held in the desk's list at 320", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  expect(Math.max(...list.lines.map((l) => l.empty)), "CONTROL: no match has room to spare, so where its words stand proves nothing").toBeGreaterThan(8);
  expect(list.lines.filter((l) => Math.abs(l.spare) > 1).map((l) => `${l.spare} px`), "a match holds another height than its longest words need").toEqual([]);
  const off = list.lines.flatMap((l, i) => (Math.abs(l.above - l.under) > 2 ? [`match ${i + 1}: ${l.above.toFixed(1)} px above its words, ${l.under.toFixed(1)} under`] : []));
  expect(off, "a match's words do not stand in the middle of their room").toEqual([]);
});

/* ── 6. Confirm result, from the Dashboard's Review ────────────────────────────────────────────────────────────────── */

const FIVE = [[0.5, 0.5], [0.05, 0.1], [0.95, 0.1], [0.05, 0.9], [0.95, 0.9]];
/** Is the whole of a button on the screen, with nothing fixed to the screen lying over its middle or its corners? */
async function inSight(page: Page, button: Locator, name: string) {
  const r = (await button.boundingBox())!;
  const points = FIVE.map(([x, y]) => [r.x + r.width * x, r.y + r.height * y]);
  const seen = await page.evaluate(
    (ask) => ({
      screen: innerHeight,
      down: scrollY,
      whole: document.documentElement.scrollHeight,
      met: ask.map(([x, y]) => document.elementFromPoint(x, y)?.closest("button")?.textContent?.trim() ?? "not a button"),
    }),
    points,
  );
  return { top: Math.round(r.y + seen.down), screen: seen.screen, whole: seen.whole, met: seen.met, clear: r.y >= 0 && r.y + r.height <= seen.screen && seen.met.every((w) => w === name) };
}

test("a result to approve, opened by the Dashboard's Review or by its line in the list at 320: Confirm result is in sight as the screen opens", async ({ page, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "small-phone", "the point is a 320px phone's");
  test.setTimeout(180_000);
  const m = made.review;
  // Zz Muir & Zz Hale took the first ten holes: 10 & 8, finished, and nobody has signed it off.
  await prisma.match.update({ where: { id: m.match }, data: { holes: card("AAAAAAAAAA"), scoreStatus: "pending", scoredAt: new Date(), enteredBy: "Zz Edda Holt" } });
  const status = async () => (await prisma.match.findUniqueOrThrow({ where: { id: m.match } })).scoreStatus;
  await atTheDesk(page, baseURL!, m.event);
  await page.goto("/dashboard");
  const needs = page.getByRole("main").getByRole("region", { name: "Needs you now" });
  await expect(needs, "CONTROL: the Dashboard does not ask for the result to be approved").toContainText("1 match result to approve", { timeout: 30_000 });
  const review = needs.getByRole("link", { name: /^Review/ });
  await live(review);
  await review.click();
  await expect(page, "Review did not open the match that waits").toHaveURL(new RegExp(`/entry\\?.*m=${m.match}`), { timeout: 30_000 });
  const signOff = page.getByRole("main").getByRole("group", { name: "Sign off this result" });
  const confirm = signOff.getByRole("button", { name: "Confirm result", exact: true });
  await expect(confirm).toBeVisible({ timeout: 30_000 });
  await live(confirm);
  // The screen opens where it opens: nothing is scrolled for it here.
  await page.waitForTimeout(500);

  const asOpened = await inSight(page, confirm, "Confirm result");
  const where =
    `Confirm result starts ${asOpened.top} px down a page of ${asOpened.whole}, ${(asOpened.top / asOpened.screen).toFixed(1)} screens of ${asOpened.screen}; ` +
    `in sight as the screen opens: ${asOpened.clear ? "yes" : `no (a finger there meets ${asOpened.met.join(", ")})`}`;
  testInfo.annotations.push({ type: "in sight", description: where });
  await testInfo.attach("Score entry as the Dashboard's Review opens it at 320", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  expect.soft(asOpened.clear, `Review did not open at Confirm result. ${where}`).toBe(true);

  // The other door: the round opened at its first match, which nobody has played, and the one that says "Awaiting approval" pressed in the list.
  await page.goto(`/entry?round=${m.round}`);
  const line = page.getByRole("main").getByRole("navigation", { name: "Matches in this round" }).getByRole("link").filter({ hasText: "· Awaiting approval" }).first();
  await expect(line, "the list names no match that waits for approval").toBeVisible({ timeout: 30_000 });
  await live(line);
  await expect(signOff, "CONTROL: the round opened at the match that waits, so the line has nothing to open").toHaveCount(0);
  await line.click();
  await expect(confirm).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await inSight(page, confirm, "Confirm result")).clear, { timeout: 10_000, message: "the match that waits for approval did not open at Confirm result" }).toBe(true);

  // And it is hers to press, wherever it stands: the result is signed off, and the Dashboard stops asking.
  await confirm.click();
  await expect.poll(status, { timeout: 20_000, message: "the result was not signed off" }).toBe("confirmed");
  await expect(signOff, "signed off, and still asked for").toHaveCount(0, { timeout: 20_000 });
  await page.goto("/dashboard");
  await expect(page.getByRole("main").getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("main").getByText("match result to approve")).toHaveCount(0);
});

test("a result to approve in a round of pairs kept on cards, opened by the Dashboard's Review at 320: the screen opens at the list of them", async ({ page, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "small-phone", "the point is a 320px phone's");
  test.setTimeout(120_000);
  const m = made.onCards;
  await prisma.match.update({ where: { id: m.match }, data: { holes: card("AAAAAAAAAA"), scoreStatus: "pending", scoredAt: new Date(), enteredBy: "Zz Edda Holt" } });
  await atTheDesk(page, baseURL!, m.event);
  const list = page.getByRole("main").getByText("Results awaiting approval (1)", { exact: true });
  const confirm = page.getByRole("main").getByRole("group", { name: "Sign off Zz Muir & Zz Hale v Zz Holt & Zz Reed" }).getByRole("button", { name: "Confirm result", exact: true });
  // Where the list stands on a screen opened at its top.
  await page.goto(`/entry?round=${m.round}`);
  await live(confirm);
  const fromTheTop = Math.round((await list.boundingBox())!.y);

  await page.goto("/dashboard");
  const review = page.getByRole("main").getByRole("region", { name: "Needs you now" }).getByRole("link", { name: /^Review/ });
  await live(review);
  await review.click();
  await expect(page, "Review did not open the match that waits").toHaveURL(new RegExp(`/entry\\?.*m=${m.match}`), { timeout: 30_000 });
  await live(confirm);
  // The address ends at a mark, and the mark is the list's own. Asked by name: on this screen an address whose mark is missing
  // happens to roll the page to much the same place, so where the list stands cannot tell the two apart.
  await expect(page, "Review's address names no mark").toHaveURL(/#sign-off$/);
  await expect(page.locator("#sign-off"), "the mark Review opens at is not on the list of results").toContainText("Results awaiting approval (1)");
  const at = async () => Math.round((await list.boundingBox())!.y);
  // And it stands 96 px down (the bars' height), clear of the bars above it.
  expect(fromTheTop, "CONTROL: the list stands at the top of the screen already, so this proves nothing").toBeGreaterThan(200);
  await expect.poll(at, { timeout: 10_000, message: `the screen did not open at the list: it stands ${fromTheTop} px down when nothing is scrolled` }).toBeLessThanOrEqual(120);
  const seen = await inSight(page, confirm, "Confirm result");
  testInfo.annotations.push({ type: "in sight", description: `the list stood ${fromTheTop} px down the screen, and ${await at()} px as Review opens it` });
  await testInfo.attach("Score entry of a round on cards, as Review opens it at 320", { body: await page.screenshot(), contentType: "image/png" });
  expect(seen.clear, `Confirm result is not in sight (a finger there meets ${seen.met.join(", ")})`).toBe(true);
});

/* ── 7. Suspend play, 821 and wider ────────────────────────────────────────────────────────────────────────────────── */

/**
 * Suspend play as it stands on Score entry, in px down the page: its own box, the right edge of the column the screen is drawn
 * in, what a pointer meets at its middle and corners, the words it lies over (each cut to what its own box shows of it, so a
 * line shortened with an ellipsis is not counted for the part nobody sees), and the tops of the heading, the list and the card.
 */
const suspendAt = (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector("main.app-main");
    const frame = main?.querySelector(".suspend-compact");
    const button = frame?.querySelector("button");
    if (!main || !frame || !button) return null;
    const s = button.getBoundingClientRect();
    const style = getComputedStyle(main);
    const edge = main.getBoundingClientRect().right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth);
    const met = [[0.5, 0.5], [0.05, 0.1], [0.95, 0.1], [0.05, 0.9], [0.95, 0.9]].map(
      ([x, y]) => document.elementFromPoint(s.left + s.width * x, s.top + s.height * y)?.closest("button")?.textContent?.trim() ?? "not a button",
    );
    const under: string[] = [];
    const walk = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const said = (node.textContent ?? "").trim();
      const parent = node.parentElement;
      if (!said || !parent || frame.contains(node) || !parent.checkVisibility()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of [...range.getClientRects()]) {
        let shown = { x0: rect.left, y0: rect.top, x1: rect.right, y1: rect.bottom };
        for (let up: Element | null = parent; up && up !== main; up = up.parentElement) {
          const cs = getComputedStyle(up);
          if (cs.overflowX === "visible" && cs.overflowY === "visible") continue;
          const clip = up.getBoundingClientRect();
          shown = { x0: Math.max(shown.x0, clip.left), y0: Math.max(shown.y0, clip.top), x1: Math.min(shown.x1, clip.right), y1: Math.min(shown.y1, clip.bottom) };
        }
        if (Math.min(shown.x1, s.right) - Math.max(shown.x0, s.left) > 1 && Math.min(shown.y1, s.bottom) - Math.max(shown.y0, s.top) > 1) under.push(said.slice(0, 40));
      }
    }
    const tops = ["h1", "nav.tap-round", ".sc-pick-row button"].map((q) => {
      const el = main.querySelector(q);
      return el ? Math.round(el.getBoundingClientRect().top + scrollY) : -1;
    });
    return { left: Math.round(s.left), right: s.right, top: Math.round(s.top + scrollY), bottom: Math.round(s.bottom + scrollY), edge, met, under, tops };
  });

test("Suspend play on Score entry at 821 and wider takes no height, lies over no words and is under nothing, in both frames", async ({ page, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "the point is a screen wider than 820px");
  test.setTimeout(240_000);
  const m = made.suspend;
  const wide = page.viewportSize()!;
  const suspend = page.getByRole("main").getByRole("button", { name: "Suspend play", exact: true });
  await prisma.match.update({ where: { id: m.match }, data: { holes: card(""), scoreStatus: "pending", scoredAt: null, enteredBy: "" } });
  await atTheDesk(page, baseURL!, m.event);

  // It comes to the desk with the day's first score, on the screen that score was tapped on.
  await page.goto(`/entry?round=${m.round}&m=${m.match}`);
  await live(chip(page, 1));
  if (!(await row(page, 1).count())) await chip(page, 1).click();
  await answer(page, 1, "A").click();
  await expect.poll(async () => JSON.stringify(await held(m)), { timeout: 20_000, message: "the first score was not kept" }).toBe(card("A"));
  await expect(suspend, "CONTROL: the day's first score did not bring Suspend play to the desk").toBeVisible({ timeout: 20_000 });

  const FRAMES = [
    ["today's frame, the strip folded", ""],
    ["the new frame, the rail in the strip's place", "&stepper=1&build=1"],
  ] as const;
  for (const [frame, query] of FRAMES) {
    for (const width of [821, wide.width]) {
      await test.step(`${frame}, ${width} wide`, async () => {
        const here = `${frame}, ${width} wide`;
        await page.setViewportSize({ width, height: wide.height });
        await page.goto(`/entry?round=${m.round}&m=${m.match}${query}`);
        await expect(suspend).toBeVisible({ timeout: 30_000 });
        await live(suspend);
        // CONTROL: the frame is the one named. The new one has its bar, and the strip stands aside for the rail.
        const strip = page.getByRole("main").getByRole("region", { name: "Where this tournament is" });
        await expect(page.locator(".sh-bar"), `${here}: the frame's own bar`).toHaveCount(query ? 1 : 0);
        if (query) await expect(strip, `${here}: the strip is drawn beside the rail`).toBeHidden();
        else await expect(strip, `${here}: no strip`).toBeVisible();

        const seen = await suspendAt(page);
        if (!seen) throw new Error(`CONTROL, ${here}: Suspend play could not be measured`);
        expect(seen.tops.every((t) => t >= 0), `CONTROL, ${here}: no heading, list or card (${seen.tops.join(", ")})`).toBe(true);
        // The same page with no Suspend play on it: what stood where, had it never come.
        await page.addStyleTag({ content: ".suspend-compact { display: none !important }" });
        await expect(suspend).toBeHidden();
        const bare = await page.evaluate(() =>
          ["h1", "nav.tap-round", ".sc-pick-row button"].map((q) => {
            const el = document.querySelector(`main.app-main ${q}`);
            return el ? Math.round(el.getBoundingClientRect().top + scrollY) : -1;
          }),
        );
        const lower = seen.tops.map((t, i) => t - bare[i]);
        testInfo.annotations.push({
          type: "suspend",
          description: `${here}: Suspend play ${seen.left} to ${Math.round(seen.right)} across (the column ends at ${Math.round(seen.edge)}), ${seen.top} to ${seen.bottom} down; heading, list and first answer at ${seen.tops.join(", ")}, and ${bare.join(", ")} without it`,
        });
        expect.soft(seen.met, `${here}: what a pointer meets on Suspend play`).toEqual(seen.met.map(() => "Suspend play"));
        expect.soft(seen.under, `${here}: words Suspend play lies over`).toEqual([]);
        expect.soft(Math.max(...lower.map((px) => Math.abs(px))), `${here}: px the heading, the list or the card stands lower for Suspend play (${lower.join(", ")})`).toBeLessThanOrEqual(1);
        expect.soft(Math.abs(seen.right - seen.edge), `${here}: px between Suspend play and the right edge of the screen's column`).toBeLessThanOrEqual(1);
        expect.soft(seen.bottom, `${here}: Suspend play reaches down beside the list of matches, which starts ${seen.tops[1]} px down`).toBeLessThanOrEqual(seen.tops[1]);
      });
    }
  }
});
