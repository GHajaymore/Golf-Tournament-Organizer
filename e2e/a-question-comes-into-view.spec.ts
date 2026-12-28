import type { BrowserContext, Locator, Page, TestInfo } from "@playwright/test";
import { test, expect, closeAll } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, makeEvent, dropClub, signIn, signInWith, memberSession, dayIn, centre, CARD_PARS } from "./rounds-fixture";
import { aDevice, box, certify, DOORS, hole, ownCard, press } from "./own-card";
import { holdTheDate } from "./the-pages-date";
import { live } from "./live";

/**
 * TWO PEOPLE GAVE ONE HOLE A SCORE, AND SHE IS ASKED WHERE SHE CAN SEE IT (27 Dec 2026).
 *
 * Another device gives a hole a score while hers still shows it blank, and she gives it another. Nothing of hers goes over it: she is asked which is
 * right. The question is drawn above or below the card, and she is looking at the hole she pressed, so it comes to her. The hole, both answers and
 * both buttons are on the screen, with nothing over them, on each of the four screens that did not do it:
 *
 *   her own card in a match     two phones of one player, by strokes
 *   who won the hole            a player and her opponent. They agree on the 1st, and nobody is asked; on the 2nd they do not
 *   a casual round              two phones of the person who keeps it, on the full card
 *   a side's card               two screens at the desk
 *
 * AND CERTIFY, WHICH ANOTHER PHONE'S SCORE BRINGS UNDER HER THUMB. Her last hole is blank, so there is no button. Their 4 fills it, the button comes,
 * and she presses it in the first frame that has it: nobody has read a score in no time, so nothing is signed (Rule 3.3b) and she is told to check it.
 * Half a second later the same press signs. The page's date is held for both (`the-pages-date.ts`).
 *
 * Two devices in each, because a score written straight into the database has no number of its own and proves another case. The second is opened first
 * and closed as soon as its score is in. Own clubs `zz-asked-*`, invented names, `@example.invalid`, dropped in a `finally`.
 */
// An answer is held by `page.route`, which a service worker would go round.
test.use({ serviceWorkers: "block" });
test.describe.configure({ timeout: 150_000 });

type Hole = number | "A" | "B" | "H" | null;
const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const asked = (page: Page): Locator => page.getByRole("main").getByRole("alertdialog");

/** The question names this hole, and these two answers (each a pattern); and all of it that she needs is on the screen, with nothing over it. */
async function isAskedInView(page: Page, info: TestInfo, at: { hole: number; mine: string; theirs: string }) {
  const question = asked(page);
  await expect(question, "two people gave the hole a score, and nobody is asked").toBeVisible({ timeout: 30_000 });
  const [holes, mine, theirs] = [0, 1, 2].map((n) => question.getByRole("row").nth(n));
  await expect(holes).toContainText(new RegExp(`^Hole\\s*${at.hole}(\\D|$)`));
  await expect(mine).toHaveText(new RegExp(`^Mine\\s*${at.mine}$`));
  await expect(theirs).toHaveText(new RegExp(`^Theirs\\s*${at.theirs}$`));
  await info.attach("the question as it comes", { body: await page.screenshot(), contentType: "image/png" });

  const parts: [string, Locator][] = [
    ["the hole", holes],
    ["her answer", mine],
    ["the other answer", theirs],
    ["Use theirs", question.getByRole("button", { name: "Use theirs", exact: true })],
    ["Keep mine", question.getByRole("button", { name: "Keep mine", exact: true })],
  ];
  /** Off the screen, or with the tab bar or anything else over its top or its foot. */
  const notInView = async () => {
    const out: string[] = [];
    for (const [name, part] of parts) {
      // Where it is, and what it says, are asked of the element; what is drawn there is asked of the page, which is handed no element (e2e/firefox-two-worlds.ts).
      const place = await part.boundingBox();
      const words = await part.textContent();
      const whole =
        place !== null &&
        (await page.evaluate(
          ({ left, top, bottom, says }) => {
            if (top < 0 || bottom > window.innerHeight || left < 0) return false;
            const seenAt = (y: number) => {
              const drawn = document.elementFromPoint(left + 12, y)?.closest("tr, button");
              return !!drawn?.closest('[role="alertdialog"]') && drawn.textContent === says;
            };
            return seenAt(top + 6) && seenAt(bottom - 6);
          },
          { left: place.x, top: place.y, bottom: place.y + place.height, says: words },
        ));
      if (!whole) out.push(name);
    }
    return out;
  };
  await expect.poll(notInView, { timeout: 5_000, message: "she is asked, and this much of the question is not on her screen" }).toEqual([]);
}

/** A match of two on nine holes, and a phone signed in as whoever is asked for. */
async function aMatch(mark: string, kept: "cards" | "holes") {
  const club = await makeClub(mark, { timeZone: "UTC" });
  const { event, stages, players, flights } = await makeEvent(club, "Spring Round Robin", {
    status: "live",
    stages: [{ type: "Round Robin", format: "Match Play", scoringBasis: "gross", holes: 9, playedOn: dayIn("UTC") }],
    players: 2,
    flights: 1,
    event: { launchedAt: new Date(), format: "match", scoreEntryBy: "players", scoreEntryWindow: "during" },
  });
  await prisma.stage.update({
    where: { id: stages[0].id },
    data: { nine: "front", lineupPublished: true, ...(kept === "cards" ? { scoreInput: "gross-cards", matchKeptBy: "cards" } : {}) },
  });
  const [ann, ben] = players;
  const match = await prisma.match.create({
    data: {
      eventId: event.id, stageId: stages[0].id, groupId: flights[0].id, round: 1, playerAId: ann.id, playerBId: ben.id,
      holes: JSON.stringify(new Array<null>(9).fill(null)),
    },
  });
  const sessions = new Map<string, string>();
  for (const one of players) sessions.set(one.id, (await memberSession(event.id, one.email!, one.name)).session);
  return {
    ann,
    ben,
    match,
    opens: async (ctx: BrowserContext, baseURL: string, who: { id: string; name: string }, errors: string[]): Promise<Page> => {
      await signInWith(ctx, baseURL, sessions.get(who.id)!, event.id);
      const page = await ctx.newPage();
      watchPageErrors(page, errors, who.name);
      await page.goto(`/me/match?m=${encodeURIComponent(match.id)}`);
      await expect(hole(page, 1), `${who.name}'s match is not drawn`).toBeVisible({ timeout: 30_000 });
      await live(hole(page, 1), `${who.name}'s match`);
      return page;
    },
  };
}

const PHONES = ["phone", "small-phone"];

test("her own card in a match: the question is on her screen", async ({ browser, baseURL }, info) => {
  test.skip(!PHONES.includes(info.project.name), "a player's phone, at 393 and at 320");
  const mark = `zz-asked-card-${info.project.name}`;
  const open: BrowserContext[] = [];
  const errors: string[] = [];
  try {
    const { ann, match, opens } = await aMatch(mark, "cards");
    const second = async (): Promise<Hole> => {
      const row = await prisma.matchScorecard.findUnique({ where: { matchId_slot: { matchId: match.id, slot: "A" } } });
      return (JSON.parse(row?.strokes ?? "[]") as Hole[])[1] ?? null;
    };
    const other = await opens(await aDevice(browser, baseURL!, info.project.use, open), baseURL!, ann, errors);
    const hers = await opens(await aDevice(browser, baseURL!, info.project.use, open), baseURL!, ann, errors);
    await hole(hers, 2).click();
    await press(other, 2, 4);
    await expect.poll(second, { timeout: 20_000, message: "CONTROL: her other phone's 4 did not reach the club" }).toBe(4);
    await expect(box(hers, 2), "CONTROL: this phone had already heard of the 4").toHaveValue("");
    await press(hers, 2, 5);
    await closeAll(other.context());
    await isAskedInView(hers, info, { hole: 2, mine: "5", theirs: "4" });
    expect(await second(), "her 5 went over a 4 she had not seen").toBe(4);
  } finally {
    await closeAll(...open);
    await dropClub(mark);
    await prisma.$disconnect();
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("who won the hole: they agree on the 1st and nobody is asked; on the 2nd the question is on her screen", async ({ browser, baseURL }, info) => {
  test.skip(!PHONES.includes(info.project.name), "a player's phone, at 393 and at 320");
  const mark = `zz-asked-won-${info.project.name}`;
  const open: BrowserContext[] = [];
  const errors: string[] = [];
  try {
    const { ann, ben, match, opens } = await aMatch(mark, "holes");
    const firstTwo = async () => (JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: match.id } })).holes) as Hole[]).slice(0, 2);
    const give = async (page: Page, n: number, to: string) => {
      await hole(page, n).click();
      const who = page.getByRole("group", { name: `Who won hole ${n}`, exact: true });
      await who.getByRole("button", { name: new RegExp(`^Hole ${n} to ${literal(to)}`) }).click();
    };
    /** By the name, or by the first of it where that says which of the two. */
    const wonBy = (name: string) => `${literal(name.split(" ")[0])}( .+)? won`;
    const bens = await opens(await aDevice(browser, baseURL!, info.project.use, open), baseURL!, ben, errors);
    const anns = await opens(await aDevice(browser, baseURL!, info.project.use, open), baseURL!, ann, errors);
    const annsShows = (n: number) => expect(hole(anns, n), `CONTROL: her phone had already heard of Ben's hole ${n}`).toHaveAccessibleName(/not played/);

    await give(bens, 1, ann.name);
    await expect.poll(firstTwo, { timeout: 20_000, message: "CONTROL: Ben's 1st did not reach the club" }).toEqual(["A", null]);
    await annsShows(1);
    await give(anns, 1, ann.name);
    await expect(anns.getByRole("group", { name: "Who won hole 2", exact: true }), "they gave the 1st the same result, and her card did not go on to the 2nd").toBeVisible({ timeout: 20_000 });
    await expect(hole(anns, 1), "her 1st was not answered").toHaveAttribute("data-sync", "sent", { timeout: 20_000 });
    await expect(asked(anns), "they gave the 1st the same result, and she is asked").toHaveCount(0);

    await give(bens, 2, ben.name);
    await expect.poll(firstTwo, { timeout: 20_000, message: "CONTROL: Ben's 2nd did not reach the club" }).toEqual(["A", "B"]);
    await annsShows(2);
    await give(anns, 2, ann.name);
    await closeAll(bens.context());
    await isAskedInView(anns, info, { hole: 2, mine: wonBy(ann.name), theirs: wonBy(ben.name) });
    expect(await firstTwo(), "her 2nd went over a result she had not seen").toEqual(["A", "B"]);
  } finally {
    await closeAll(...open);
    await dropClub(mark);
    await prisma.$disconnect();
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("a casual round: the question is on the screen of whoever keeps it", async ({ browser, baseURL }, info) => {
  test.skip(!PHONES.includes(info.project.name), "kept on a phone, at 393 and at 320");
  const mark = `zz-asked-casual-${info.project.name}`;
  const open: BrowserContext[] = [];
  const errors: string[] = [];
  try {
    const club = await makeClub(mark, { timeZone: "UTC" });
    await prisma.organization.update({ where: { id: club.orgId }, data: { kind: "personal" } });
    const { event, stages, players } = await makeEvent(club, "Sunday Round", {
      status: "live",
      stages: [{ scoringBasis: "gross", playedOn: dayIn("UTC") }],
      players: 2,
      event: { launchedAt: new Date(), shape: "match" },
    });
    const ann = players[0];
    const first = async (): Promise<Hole> => {
      const row = await prisma.scorecard.findFirst({ where: { stageId: stages[0].id, playerId: ann.id } });
      return (JSON.parse(row?.strokes ?? "[]") as Hole[])[0] ?? null;
    };
    const firstHole = (page: Page) => page.getByLabel(`Hole 1, par ${CARD_PARS[0]}`, { exact: true });
    const opens = async (who: string): Promise<Page> => {
      const ctx = await aDevice(browser, baseURL!, info.project.use, open);
      await signIn(ctx, baseURL!, club, event.id);
      const page = await ctx.newPage();
      watchPageErrors(page, errors, who);
      await page.goto("/entry");
      const full = page.getByRole("button", { name: "See the full card" });
      await expect(full, `${who} does not open the round`).toBeVisible({ timeout: 30_000 });
      await live(full);
      await full.click();
      await page.getByLabel("Player", { exact: true }).selectOption(ann.id);
      await expect(firstHole(page), `${who} does not open Ann's card`).toHaveValue("");
      return page;
    };
    const other = await opens("the other phone");
    const mine = await opens("this phone");
    await firstHole(other).fill("4");
    await expect.poll(first, { timeout: 20_000, message: "CONTROL: the other phone's 4 did not reach the club" }).toBe(4);
    await centre(firstHole(mine));
    await expect(firstHole(mine), "CONTROL: this phone had already heard of the 4").toHaveValue("");
    await firstHole(mine).fill("5");
    await closeAll(other.context());
    await isAskedInView(mine, info, { hole: 1, mine: "5", theirs: "4" });
    expect(await first(), "the 5 went over a 4 this phone had not shown").toBe(4);
  } finally {
    await closeAll(...open);
    await dropClub(mark);
    await prisma.$disconnect();
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

// At 1280 too: the picture of the desk's own question is signed there.
test("a side's card at the desk: the question is on the screen of whoever saves second", async ({ browser, baseURL }, info) => {
  const mark = `zz-asked-side-${info.project.name}`;
  const open: BrowserContext[] = [];
  const errors: string[] = [];
  try {
    const club = await makeClub(mark, { timeZone: "UTC" });
    const { event, stages, players } = await makeEvent(club, "Best Ball Saturday", {
      status: "live",
      stages: [{ format: "Best Ball", playedOn: dayIn("UTC") }],
      players: 2,
      event: { launchedAt: new Date() },
    });
    await prisma.team.create({
      data: { eventId: event.id, stageId: stages[0].id, name: "Zz Heron", seed: 1, members: { create: players.map((p, position) => ({ playerId: p.id, position })) } },
    });
    // The second player's last hole: as far down as this side's cards go, and the question is drawn at the top of them.
    const ben = players[1];
    const last = async (): Promise<Hole> => {
      const row = await prisma.teamScorecard.findFirst({ where: { stageId: stages[0].id, playerId: ben.id } });
      return (JSON.parse(row?.strokes ?? "[]") as Hole[])[17] ?? null;
    };
    const lastHole = (page: Page) => page.getByLabel(`${ben.name}, hole 18, par ${CARD_PARS[17]}`, { exact: true });
    const saves = async (page: Page, strokes: number) => {
      await centre(lastHole(page));
      await expect(lastHole(page), "CONTROL: this screen had already heard of the other's score").toHaveValue("");
      await lastHole(page).fill(String(strokes));
      await page.getByRole("button", { name: "Save card" }).nth(1).click();
    };
    const opens = async (who: string): Promise<Page> => {
      const ctx = await aDevice(browser, baseURL!, info.project.use, open);
      await signIn(ctx, baseURL!, club, event.id);
      const page = await ctx.newPage();
      watchPageErrors(page, errors, who);
      await page.goto("/entry");
      const full = page.getByRole("button", { name: "Full card" });
      await expect(full.or(lastHole(page)).first(), `${who} does not draw the side's cards`).toBeVisible({ timeout: 30_000 });
      if (await full.count()) {
        await live(full);
        await full.click();
      }
      await expect(lastHole(page), `${who} does not draw the last hole`).toBeVisible({ timeout: 20_000 });
      await live(lastHole(page));
      return page;
    };
    const other = await opens("the other screen");
    const mine = await opens("this screen");
    await saves(other, 4);
    await expect.poll(last, { timeout: 20_000, message: "CONTROL: the other screen's 4 did not reach the club" }).toBe(4);
    await saves(mine, 5);
    await closeAll(other.context());
    await isAskedInView(mine, info, { hole: 18, mine: "5", theirs: "4" });
    expect(await last(), "the 5 went over a 4 this screen had not shown").toBe(4);
  } finally {
    await closeAll(...open);
    await dropClub(mark);
    await prisma.$disconnect();
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

type Pressed = { came: string; at: number };
test("Certify, pressed as another phone's 4 fills the last hole: nothing is signed and it is said; half a second later the same press signs", async ({ browser, baseURL }, info) => {
  test.skip(info.project.name !== "phone", "a player's own card on a phone: nothing here is about a width");
  const mark = "zz-asked-certify";
  const mine = DOORS[1];
  const open: BrowserContext[] = [];
  const errors: string[] = [];
  let letGo = () => {};
  try {
    const card = await ownCard(mark, mine);
    const key = { stageId_playerId: { stageId: card.stageId, playerId: card.ann.id } };
    const FOURS: Hole[] = new Array<number>(8).fill(4);
    await prisma.scorecard.update({ where: key, data: { strokes: JSON.stringify([...FOURS, null]) } });
    const club = async () => {
      const row = await prisma.scorecard.findUniqueOrThrow({ where: key });
      const strokes = JSON.parse(row.strokes) as Hole[];
      return { first: strokes[0], last: strokes[8] ?? null, status: row.status };
    };
    const { page: other } = await card.phone(browser, baseURL!, info.project.use, errors, "her other phone", open);
    const { page } = await card.phone(browser, baseURL!, info.project.use, errors, "Ann", open);
    // The date is the page's own from its first line on, so the card is opened again under it.
    await page.clock.install();
    await page.goto(mine.path);
    await expect(hole(page, 9), "her card is not drawn").toBeVisible({ timeout: 30_000 });
    await expect(box(page, 9).or(box(page, 1)).first(), "her pad is not live").toBeEnabled({ timeout: 30_000 });

    // The club has her save at once; its answer waits.
    let answered = false;
    const gate = new Promise<void>((go) => (letGo = go));
    await page.route((url) => url.pathname === mine.path, async (route) => {
      const req = route.request();
      if (req.method() !== "POST" || !card.isSave(req.postData() ?? "")) return route.fallback();
      const response = await route.fetch();
      answered = true;
      await gate;
      // The page may be closed by now, where the test has already failed.
      await route.fulfill({ response }).catch(() => undefined);
    });

    await press(other, 9, 4);
    await expect.poll(club, { timeout: 20_000, message: "CONTROL: the other phone's 4 did not reach the club" }).toEqual({ first: 4, last: 4, status: "entered" });
    await expect(hole(page, 9), "CONTROL: her phone had already heard of the 4").toHaveAccessibleName(/not played|not scored|blank/i);
    await press(page, 1, 5);
    await expect.poll(() => answered, { timeout: 20_000, message: "CONTROL: her 5 was not sent" }).toBe(true);
    expect(await club(), "CONTROL: her 5 is in beside the 4, and only its answer waits").toEqual({ first: 5, last: 4, status: "entered" });
    await expect(certify(page), "CONTROL: a card with a blank on it can be certified").toHaveCount(0);

    // In the first frame that has the button, it is pressed.
    await page.evaluate(() => {
      const here = window as unknown as { zzPressed?: Promise<Pressed> };
      here.zzPressed = new Promise<Pressed>((done) => {
        const start = performance.now();
        const look = () => {
          const button = [...document.querySelectorAll<HTMLButtonElement>("main button")].find((b) => b.textContent?.trim() === "Certify my card");
          if (button && !button.disabled) {
            const at = Date.now();
            button.click();
            done({ came: "pressed", at });
          } else if (performance.now() - start > 30_000) done({ came: button ? "the button takes no press" : "the button never came", at: Date.now() });
          else requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      });
    });
    const date = await holdTheDate(page);
    letGo();
    const met = await page.evaluate(async () => (await (window as unknown as { zzPressed?: Promise<Pressed> }).zzPressed) ?? { came: "nobody was looking", at: 0 });
    expect(met.came, "CONTROL: Certify was not pressed as the 4 came").toBe("pressed");
    test.skip(met.at !== date.at(), `INCOMPLETE: Certify was pressed ${met.at - date.at()} ms after the moment the page's date was held at, so the case was not made`);
    await expect(page.getByText("Hole 9 is now 4. Check it, then certify.").first(), "the 4 had only just come, and she is not told to check it").toBeVisible({ timeout: 20_000 });
    expect(await club(), "she signed a score nobody could have read").toEqual({ first: 5, last: 4, status: "entered" });

    await date.on(500);
    await certify(page).click();
    await date.runsAgain();
    await expect.poll(club, { timeout: 30_000, message: "she has checked it, and her signature did not go in" }).toEqual({ first: 5, last: 4, status: "certified" });
  } finally {
    letGo();
    await closeAll(...open);
    await dropClub(mark);
    await prisma.$disconnect();
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
