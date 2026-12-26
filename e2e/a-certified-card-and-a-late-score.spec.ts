import { test, expect, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signInWith, memberSession, dayIn } from "./rounds-fixture";
import { keepCardOf } from "./keep-on-play";
import { watchPageErrors } from "./page-errors";
import { leaveWithNoSignal } from "./score-pad";

/**
 * A CERTIFIED CARD, AND A SCORE THAT LANDS LATE (case 4 of the ruling on a signed card, 26 Dec 2026), on both doors of a player's own card.
 *
 *   1  the player certifies nine fours;
 *   2  with no signal a 6 is put on the 7th, and the page is left. One save of it is still on its way;
 *   3  the page is opened again. It is certified, it holds the 6, and it asks: this phone's 6, or the club's 4?
 *   4  the player chooses the club's 4, and the save of the 6 lands, AFTER the choice or BEFORE it.
 *
 *   after    the club holds the 4 and the card is certified, on the phone and at the club, and after a reload
 *   before   the 6 took the certificate off, so the 4 goes back on, the phone does not say Certified, and Certify is offered and signs it
 *
 * The last row is a round where the players sign and nobody approves: the certificate is the last word there, so no one would find the 6.
 *
 * Until then "Use theirs" on a certified card sent nothing, so a 6 landing after it stood at the club, under a phone that said
 * Certified with a 4 (Rule 3.3b: a player answers for the hole scores they certified).
 *
 * The rule, the phone and the row by themselves: `a-certificate-is-a-press-on-every-hole` (the unit file and the audit). Only a browser
 * has the real store, the page left and opened again, and the old request let go at a real server. The late save is posted by hand, as
 * `stale-match-save.spec.ts` says why. Each test has its own club, invented names, `@example.invalid`, dropped in a `finally`.
 */

// The saves are held by `page.route`, which a service worker would go round.
test.use({ serviceWorkers: "block" });

const ALPHABET = "ABCDEFGHJKMNPQRTWXYZ2346789";
const roundCode = () => "ZZ" + Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join("");
const FOURS = new Array<number>(9).fill(4);

const DOORS = [
  { key: "code", name: "by round code", path: "/play" },
  { key: "mine", name: "signed in", path: "/me/card" },
] as const;

const hole = (page: Page, n: number) => page.getByRole("button", { name: new RegExp(`^Hole ${n},`) });
const box = (page: Page, n: number) => page.getByLabel(`Strokes on hole ${n}`, { exact: true });
const certify = (page: Page) => page.getByRole("button", { name: "Certify my card", exact: true });
const certified = (page: Page) => page.getByRole("button", { name: "Certified", exact: true });
/** The club's score, by either name of its button in the question. */
const theirs = (page: Page) => page.getByRole("button", { name: /^(Use theirs|Discard them)$/ });

const ROWS = [
  { door: DOORS[0], approval: "staff", landings: ["after", "before"] },
  { door: DOORS[1], approval: "staff", landings: ["after", "before"] },
  { door: DOORS[0], approval: "players", landings: ["after"] },
] as const;

/** Press a figure on the card's own pad, then go back to the hole: the card moves on by itself. */
async function score(page: Page, n: number, strokes: number) {
  await hole(page, n).click();
  await page.getByRole("group", { name: `Score for hole ${n}`, exact: true }).getByRole("button", { name: new RegExp(`^${strokes}\\D`) }).click();
  await hole(page, n).click();
  await expect(box(page, n), `CONTROL: the ${strokes} on hole ${n} was not taken`).toHaveValue(String(strokes));
}

type Late = { url: string; headers: Record<string, string>; body: string };
/** No signal for this card's saves and nothing else: none arrives, and the first is kept, to be let go later. */
async function noSignalForTheCard(page: Page, path: string, isSave: (body: string) => boolean) {
  const kept: { first: Late | null } = { first: null };
  const here = (url: URL) => url.pathname === path;
  await page.route(here, async (route) => {
    const req = route.request();
    const body = req.method() === "POST" ? (req.postData() ?? "") : "";
    if (!isSave(body)) return route.fallback();
    const headers = await req.allHeaders();
    kept.first ??= { url: req.url(), headers, body };
    await route.abort("internetdisconnected").catch(() => undefined);
  });
  return {
    first: async (): Promise<Late> => {
      await expect.poll(() => kept.first !== null, { timeout: 45_000, message: "CONTROL: the 6 never left the phone" }).toBe(true);
      if (kept.first === null) throw new Error("CONTROL: the 6 never left the phone");
      return kept.first;
    },
    returns: () => page.unroute(here),
  };
}
/** The old request, as it was sent, less what the request context sets itself. */
async function arrivesLate(page: Page, save: Late) {
  const headers = Object.fromEntries(Object.entries(save.headers).filter(([k]) => !["host", "content-length", "cookie", "connection"].includes(k.toLowerCase())));
  const res = await page.request.post(save.url, { headers, data: save.body });
  expect(res.status(), "CONTROL: the late save did not reach the action").toBe(200);
}
/** The phone keeps no card that is still to go. */
const nothingWaiting = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => Object.keys(window.localStorage).filter((k) => k.startsWith("tourneyhq:pending-card:")).length), {
      timeout: 45_000,
      message: "the phone still has a card to send",
    })
    .toBe(0);

for (const { door, approval, landings } of ROWS) {
  const signs = approval === "players" ? ", where nobody approves" : "";
  for (const lands of landings) {
    test(`a certified card ${door.name}${signs}: the club's 4 is chosen over a 6 made with no signal, and the 6 lands ${lands} that`, async ({ page, baseURL }, info) => {
      test.skip(info.project.name !== "phone", "a player's own card on a phone: nothing here is about a width");
      test.setTimeout(240_000);
      const mark = `zz-certlate-${door.key}-${lands}-${approval}`;
      const errors: string[] = [];
      try {
        const society = await makeClub(mark, { timeZone: "UTC" });
        const { event, stages, players } = await makeEvent(society, "Autumn Meeting", {
          status: "live",
          stages: [{ scoringBasis: "gross", holes: 9, ...(door.key === "mine" ? { playedOn: dayIn("UTC") } : {}) }],
          players: 2,
          flights: 1,
          event: {
            launchedAt: new Date(),
            customPars: JSON.stringify(new Array(18).fill(4)),
            customYards: JSON.stringify(new Array(18).fill(380)),
            customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
            scoreEntryBy: "players",
            scoreEntryWindow: "during",
            scoreApproval: approval,
            ...(door.key === "code" ? { playerAccess: "code" } : {}),
          },
        });
        const stageId = stages[0].id;
        const ann = players[0];
        await prisma.scorecard.create({ data: { eventId: event.id, stageId, playerId: ann.id, strokes: JSON.stringify(FOURS), status: "entered" } });
        /** The 7th and the signature, as the club's row holds them. */
        const club = async () => {
          const row = await prisma.scorecard.findUniqueOrThrow({ where: { stageId_playerId: { stageId, playerId: ann.id } } });
          return { seventh: (JSON.parse(row.strokes) as (number | null)[])[6], status: row.status };
        };

        await page.context().clearCookies();
        watchPageErrors(page, errors, "the player");
        if (door.key === "code") {
          const code = roundCode();
          await prisma.stage.update({ where: { id: stageId }, data: { accessCode: code, nine: "front" } });
          await page.goto("/play");
          await expect(page.getByLabel("Your code")).toBeEnabled({ timeout: 20_000 });
          await page.getByLabel("Your code").fill(code);
          await page.getByRole("button", { name: "Continue" }).click();
          await keepCardOf(page, ann.name);
          await expect(page.getByRole("heading", { level: 1 })).toContainText(ann.name, { timeout: 30_000 });
        } else {
          const { session } = await memberSession(event.id, ann.email!, ann.name);
          await signInWith(page.context(), baseURL!, session, event.id);
          await page.goto("/me/card");
        }

        // 1. Nine fours, certified by the player.
        await expect(certify(page)).toBeEnabled({ timeout: 30_000 });
        await certify(page).click();
        await expect(certified(page), "the phone does not say the card is certified").toBeVisible({ timeout: 30_000 });
        expect(await club(), "CONTROL: certified at the club").toEqual({ seventh: 4, status: "certified" });

        // 2. A 6 on the 7th with no signal, and the page is left. Its save opens with the card itself, or names whose it is first.
        const signal = await noSignalForTheCard(page, door.path, (body) => body.startsWith(door.key === "code" ? "[[" : `["${stageId}","${ann.id}",[`));
        await score(page, 7, 6);
        const six = await signal.first();
        await leaveWithNoSignal(page);
        await signal.returns();
        expect(await club(), "CONTROL: the 6 is not at the club when the page is left").toEqual({ seventh: 4, status: "certified" });

        // 3. Opened again: the player is asked, and nothing has gone.
        await page.goto(door.path);
        await expect(theirs(page), "the player is not asked about the 6 on this phone").toBeVisible({ timeout: 30_000 });
        expect(await club(), "something was sent while the player was being asked").toEqual({ seventh: 4, status: "certified" });

        // 4. The 6 lands, before the choice or after it.
        if (lands === "before") {
          await arrivesLate(page, six);
          expect(await club(), "CONTROL: the player's own 6 is in, and took the certificate off").toEqual({ seventh: 6, status: "entered" });
          await theirs(page).click();
          await expect.poll(club, { timeout: 45_000, message: "the club does not hold the 4 that was chosen" }).toEqual({ seventh: 4, status: "entered" });
          await expect(certify(page), "Certify is not offered again").toBeEnabled({ timeout: 30_000 });
          await expect(certified(page), "the phone says Certified over a card that is not").toHaveCount(0);
          await nothingWaiting(page);
          await certify(page).click();
          await expect(certified(page)).toBeVisible({ timeout: 30_000 });
        } else {
          await theirs(page).click();
          await expect(theirs(page)).toHaveCount(0, { timeout: 30_000 });
          await nothingWaiting(page);
          await arrivesLate(page, six);
        }
        expect(await club(), "the club does not hold the card the player certified").toEqual({ seventh: 4, status: "certified" });
        await expect(certified(page)).toBeVisible();
        await page.reload();
        await expect(certified(page), "after a reload the phone does not say Certified").toBeVisible({ timeout: 30_000 });
        await hole(page, 7).click();
        await expect(box(page, 7), "after a reload the phone shows another score than the club holds").toHaveValue("4");
        // A save the test lost is the step's own doing.
        expect(errors.filter((e) => !/Load failed|Failed to fetch|NetworkError/.test(e))).toEqual([]);
      } finally {
        await dropClub(mark);
        await prisma.$disconnect();
      }
    });
  }
}
