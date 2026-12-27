import { test, expect, closeAll, type Browser, type BrowserContext, type Page } from "./coverage";
import { prisma, dropClub } from "./rounds-fixture";
import { live } from "./live";
import { DOORS, box, certify, hole, otherErrors, ownCard, press, score, type Door, type OwnCard } from "./own-card";
import { CERTIFIED_LINE } from "../src/lib/domain/card-approval";
import { takenInWords } from "../src/lib/domain/card-write";
import { readSource } from "../src/lib/__tests__/source";

/**
 * CERTIFY, PRESSED WHILE A SAVE IS STILL OUT (27 Dec 2026), on both doors of a player's own card: by round code and signed in.
 *
 * Ann puts her last hole in and presses Certify in one breath, and on a course the hole is still on its way. Certify waits for it. Its
 * answer may bring a figure she has not seen, here a 5 on the 7th from her other phone. QA found on 26 Dec that the figure was drawn, the
 * card certified and the line about it taken off, all at once. A certificate says these hole scores are right (Rule 3.3b), so it is for the
 * card she was looking at:
 *
 *   a 5 comes with the answer   nothing is certified. The line names the hole and its figure, the 5 is on the card, and the next press certifies it
 *   CONTROL: nothing comes      the same press, with the save held the same way: that one press certifies
 *
 * A pick-up, a cleared hole, a score pressed meanwhile and the rest are rows of `a-certificate-is-a-press-on-every-hole` (the unit file;
 * the club's rows are its audit). Only a browser has the real button waiting on a real request, and the real page's own words after it.
 *
 * Eighteen holes, seventeen fours on them. What the page says is taken from the code that says it. Each test has its own club, dropped in a
 * `finally`; invented names, `@example.invalid`.
 */

// The saves are held by `page.route`, which a service worker would go round.
test.use({ serviceWorkers: "block" });

const PHONES = ["phone", "small-phone"];
const SEVENTH = 7;
const LAST = 18;

/** How each door's card ends the line on what the club changed, once Certify has brought it: the screen's own words, out of the screen. */
const SCREEN = { code: "PlayCardStep.tsx", mine: "PlayerCard.tsx" } as const;
function thenCertify(door: Door): string {
  const ending = /setClubChanged\(\(said\) => said\.replace\(\/Check it\\\.\$\/, "([^"]+)"\)\)/.exec(readSource("src", "components", SCREEN[door.key]));
  if (!ending) throw new Error(`${SCREEN[door.key]} does not end the line for Certify where this test reads it: read it where it is now`);
  return ending[1];
}

/** She reads a figure that has just come onto her card before she presses: a person's pause, and well over the half second a new one must have been on the screen. */
const readsWhatCame = () => new Promise<void>((read) => setTimeout(read, 1_000));

/** Ann's card of eighteen with the last hole still to come, and what the club holds of it. */
async function allButTheLast(mark: string, door: Door) {
  const card = await ownCard(mark, door);
  const row = { stageId_playerId: { stageId: card.stageId, playerId: card.ann.id } };
  await prisma.stage.update({ where: { id: card.stageId }, data: { holes: LAST } });
  await prisma.scorecard.update({ where: row, data: { strokes: JSON.stringify([...new Array<number>(LAST - 1).fill(4), null]) } });
  return {
    ...card,
    /** The two holes, the card's standing, and how many times it was certified, by the club's own record. */
    club: async () => {
      const { strokes, status, certifiedAt } = await prisma.scorecard.findUniqueOrThrow({ where: row });
      const holes = JSON.parse(strokes) as (number | null)[];
      const certificates = await prisma.auditLog.count({ where: { eventId: card.eventId, action: "card.certify" } });
      return { seventh: holes[SEVENTH - 1], last: holes[LAST - 1] ?? null, status, signed: certifiedAt !== null, certificates };
    },
  };
}
const NOT_CERTIFIED = { status: "entered", signed: false, certificates: 0 };
const CERTIFIED = { status: "certified", signed: true, certificates: 1 };

/** Every save of this card waits here from now until `letGo`; what is sent after that goes as it does. */
async function holdTheSaves(page: Page, path: string, isSave: OwnCard["isSave"]) {
  const out: (() => void)[] = [];
  let holding = true;
  await page.route((url: URL) => url.pathname === path, async (route) => {
    const body = route.request().method() === "POST" ? (route.request().postData() ?? "") : "";
    if (holding && isSave(body)) await new Promise<void>((go) => void out.push(go));
    await route.fallback().catch(() => undefined);
  });
  return {
    isOut: () => expect.poll(() => out.length, { timeout: 30_000, message: "CONTROL: the save of the last hole never left the phone" }).toBeGreaterThan(0),
    letGo: () => {
      holding = false;
      for (const go of out) go();
    },
  };
}

type Walk = { door: Door; card: Awaited<ReturnType<typeof allButTheLast>>; phone: (who: string) => Promise<Page> };
/** One test: a phone's two widths, its own club and phones, closed and dropped whatever happens. */
function walk(name: string, door: Door, title: string, body: (w: Walk) => Promise<void>) {
  test(`${door.name}: ${title}`, async ({ browser, baseURL }: { browser: Browser; baseURL?: string }, info) => {
    test.skip(!PHONES.includes(info.project.name), "a player's own card on a phone, at 393 and at 320");
    test.setTimeout(180_000);
    const mark = `zz-certifyout-${name}-${door.key}-${info.project.name}`;
    const errors: string[] = [];
    const open: BrowserContext[] = [];
    try {
      const card = await allButTheLast(mark, door);
      const phone = async (who: string) => {
        const { page } = await card.phone(browser, baseURL!, info.project.use, errors, who, open);
        // By its class and not its name: this is read in the page's own script world (e2e/firefox-two-worlds.ts).
        await live(page.locator(".hole-nav-btn"), who);
        return page;
      };
      await body({ door, card, phone });
      expect(otherErrors(errors)).toEqual([]);
    } finally {
      await closeAll(...open);
      await dropClub(mark);
      await prisma.$disconnect();
    }
  });
}

/**
 * The last hole is scored and its save held, `meanwhile` happens, and Certify is pressed with that save still out. Left there: the button waits,
 * the 7th on the screen is the 4 it was, and the club has neither the last hole nor a certificate.
 */
async function pressedWithTheSaveOut({ door, card }: Walk, page: Page, meanwhile: () => Promise<void>, seventh: number) {
  const saves = await holdTheSaves(page, door.path, card.isSave);
  await score(page, LAST, 4);
  await saves.isOut();
  await meanwhile();
  await hole(page, SEVENTH).click();
  await expect(box(page, SEVENTH), "CONTROL: this phone had already heard of the 7th").toHaveValue("4");
  await certify(page).click();
  await expect(certify(page), "CONTROL: Certify was not taken, or it did not wait for the save").toBeDisabled();
  await expect(box(page, SEVENTH), "CONTROL: the 7th changed before the save was answered").toHaveValue("4");
  expect(await card.club(), "CONTROL: the save is still out, and nothing is certified").toEqual({ seventh, last: null, ...NOT_CERTIFIED });
  return saves;
}

for (const door of DOORS) {
  walk("comes", door, "a 5 from her other phone comes with the save Certify waits for: nothing is certified, the 5 is said and shown, and the next press certifies it", async (w) => {
    const { card, phone } = w;
    const other = await phone("Ann's other phone");
    const page = await phone("Ann's phone");
    const theOtherGivesAFive = async () => {
      await press(other, SEVENTH, 5);
      await expect.poll(card.club, { timeout: 45_000, message: "CONTROL: the other phone's 5 did not reach the club by itself" }).toEqual({ seventh: 5, last: null, ...NOT_CERTIFIED });
    };
    const saves = await pressedWithTheSaveOut(w, page, theOtherGivesAFive, 5);
    saves.letGo();

    // Certify is over when the card says one of the two, and the line has this ending only then: so what the club holds is what the press did.
    const told = page.getByText(takenInWords("Your", [{ index: SEVENTH - 1, now: 5, had: 4, both: false }], 1, thenCertify(door)), { exact: true });
    const certified = page.getByText(CERTIFIED_LINE.approval, { exact: true });
    await expect(told.or(certified).first(), "Certify came to nothing: the card is not certified, and she is not told why").toBeVisible({ timeout: 30_000 });
    expect(await card.club(), "it was certified with a 5 on it that she had not seen").toEqual({ seventh: 5, last: 4, ...NOT_CERTIFIED });
    await expect(told, "the 5 came in while Certify waited, and she is not told of it").toBeVisible();
    await expect(certify(page), "she is told to certify it, and cannot").toBeEnabled({ timeout: 30_000 });
    await expect(box(page, SEVENTH), "the 5 is said, and the card does not show it").toHaveValue("5");

    await readsWhatCame();
    await certify(page).click();
    await expect(certified, "she has seen the 5, and the next press does not certify the card").toBeVisible({ timeout: 30_000 });
    expect(await card.club()).toEqual({ seventh: 5, last: 4, ...CERTIFIED });
  });

  walk("nothing", door, "CONTROL: nothing changed elsewhere, and Certify pressed while the save is out certifies with that one press", async (w) => {
    const page = await w.phone("Ann's phone");
    const saves = await pressedWithTheSaveOut(w, page, async () => {}, 4);
    saves.letGo();
    await expect(page.getByText(CERTIFIED_LINE.approval, { exact: true }), "nothing came with the save, and the one press did not certify the card").toBeVisible({ timeout: 30_000 });
    expect(await w.card.club()).toEqual({ seventh: 4, last: 4, ...CERTIFIED });
  });
}
