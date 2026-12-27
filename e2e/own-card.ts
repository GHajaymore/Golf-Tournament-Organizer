import { expect, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { prisma, makeClub, makeEvent, signInWith, memberSession, dayIn } from "./rounds-fixture";
import { keepCardOf } from "./keep-on-play";
import { watchPageErrors } from "./page-errors";

/**
 * A PLAYER'S OWN CARD OF NINE HOLES, ALL IN, ON EITHER OF ITS TWO DOORS: `/play` by round code and `/me/card` signed in. Ann's card
 * holds nine fours nobody has certified. For the specs of a certified card (26 Dec 2026); invented names, `@example.invalid`.
 */

const ALPHABET = "ABCDEFGHJKMNPQRTWXYZ2346789";
const roundCode = () => "ZZ" + Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join("");

export const DOORS = [
  { key: "code", name: "by round code", path: "/play" },
  { key: "mine", name: "signed in", path: "/me/card" },
] as const;
export type Door = (typeof DOORS)[number];
export const hole = (page: Page, n: number): Locator => page.getByRole("button", { name: new RegExp(`^Hole ${n},`) });

/** A device of the test's own, with no worker (one would go round a save a test holds). It is on `open`, the list the test closes, before anything can go wrong on it. */
export async function aDevice(browser: Browser, baseURL: string, device: object, open: BrowserContext[]): Promise<BrowserContext> {
  const ctx = await browser.newContext({ ...device, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  open.push(ctx);
  return ctx;
}

/** `staffApproves`: the committee accepts each card; without it nobody does, and a certified card opens for 15 minutes. */
export async function ownCard(mark: string, door: Door, { staffApproves = true }: { staffApproves?: boolean } = {}) {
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
      scoreApproval: staffApproves ? "staff" : "players",
      ...(door.key === "code" ? { playerAccess: "code" } : {}),
    },
  });
  const stageId = stages[0].id;
  const ann = players[0];
  await prisma.scorecard.create({ data: { eventId: event.id, stageId, playerId: ann.id, strokes: JSON.stringify(new Array(9).fill(4)), status: "entered" } });
  const code = roundCode();
  if (door.key === "code") await prisma.stage.update({ where: { id: stageId }, data: { accessCode: code, nine: "front" } });
  const session = door.key === "mine" ? (await memberSession(event.id, ann.email!, ann.name)).session : "";
  return {
    society,
    eventId: event.id,
    stageId,
    ann,
    /** The 7th and the signature, as the club's row holds them. */
    club: async () => {
      const row = await prisma.scorecard.findUniqueOrThrow({ where: { stageId_playerId: { stageId, playerId: ann.id } } });
      return { seventh: (JSON.parse(row.strokes) as (number | null)[])[6], status: row.status };
    },
    /** One of Ann's phones, open on her card. `open`: the test's devices, which it closes. */
    phone: async (browser: Browser, baseURL: string, device: object, errors: string[], who: string, open: BrowserContext[]): Promise<{ page: Page }> => {
      const ctx = await aDevice(browser, baseURL, device, open);
      const page = await ctx.newPage();
      watchPageErrors(page, errors, who);
      if (door.key === "code") {
        await page.goto("/play");
        await expect(page.getByLabel("Your code")).toBeEnabled({ timeout: 20_000 });
        await page.getByLabel("Your code").fill(code);
        await page.getByRole("button", { name: "Continue" }).click();
        await keepCardOf(page, ann.name);
      } else {
        await signInWith(ctx, baseURL, session, event.id);
        await page.goto("/me/card");
      }
      await expect(hole(page, 7), `${who} never drew the card`).toBeVisible({ timeout: 30_000 });
      return { page };
    },
    /** Is this POST a save of Ann's card? It opens with the card itself, or names whose it is first. */
    isSave: (body: string) => body.startsWith(door.key === "code" ? "[[" : `["${stageId}","${ann.id}",[`),
  };
}
export type OwnCard = Awaited<ReturnType<typeof ownCard>>;

export const box = (page: Page, n: number): Locator => page.getByLabel(`Strokes on hole ${n}`, { exact: true });
export const certify = (page: Page): Locator => page.getByRole("button", { name: "Certify my card", exact: true });
/**
 * She reads the score that has just come onto her card. A press within half a second of it is a press made before it was read, and Certify
 * says it again instead of signing it (27 Dec 2026). Pressing sooner is the business of `a-question-comes-into-view.spec.ts`.
 */
export const readsWhatCame = () => new Promise<void>((read) => setTimeout(read, 1_000));
export const changeMyCard = (page: Page): Locator => page.getByRole("button", { name: "Change my card", exact: true });
export const keepTheCertified = (page: Page): Locator => page.getByRole("button", { name: "Keep the certified card", exact: true });

/** Press a figure on the card's own pad. Nothing is asked of the card after it, which the club's answer may already have shut. */
export async function press(page: Page, n: number, strokes: number) {
  await hole(page, n).click();
  await page.getByRole("group", { name: `Score for hole ${n}`, exact: true }).getByRole("button", { name: new RegExp(`^${strokes}\\D`) }).click();
}
/** The same, then back to the hole, which shows it: the card moves on by itself. */
export async function score(page: Page, n: number, strokes: number) {
  await press(page, n, strokes);
  await hole(page, n).click();
  await expect(box(page, n), `CONTROL: the ${strokes} on hole ${n} was not taken`).toHaveValue(String(strokes));
}

export type Late = { url: string; headers: Record<string, string>; body: string };
/** No signal for this card's saves and nothing else: none arrives, and the first is kept, to be let go later. */
export async function noSignalForTheCard(page: Page, path: string, isSave: (body: string) => boolean) {
  const kept: { first: Late | null; tried: number } = { first: null, tried: 0 };
  const here = (url: URL) => url.pathname === path;
  await page.route(here, async (route) => {
    const req = route.request();
    const body = req.method() === "POST" ? (req.postData() ?? "") : "";
    if (!isSave(body)) return route.fallback();
    const headers = await req.allHeaders();
    kept.first ??= { url: req.url(), headers, body };
    kept.tried += 1;
    await route.abort("internetdisconnected").catch(() => undefined);
  });
  return {
    first: async (): Promise<Late> => {
      await expect.poll(() => kept.first !== null, { timeout: 45_000, message: "CONTROL: the save never left the phone" }).toBe(true);
      if (kept.first === null) throw new Error("CONTROL: the save never left the phone");
      return kept.first;
    },
    tried: () => kept.tried,
    returns: () => page.unroute(here),
  };
}
/** The next save of this card reaches the club and its answer reaches nobody; the ones after it go as they do. Answers how many were lost. */
export async function losesTheNextAnswer(page: Page, path: string, isSave: (body: string) => boolean) {
  const lost = { answers: 0 };
  await page.route((url: URL) => url.pathname === path, async (route) => {
    const body = route.request().method() === "POST" ? (route.request().postData() ?? "") : "";
    if (lost.answers > 0 || !isSave(body)) return route.fallback();
    lost.answers += 1;
    await route.fetch(); // the club has it, and its answer goes no further
    await route.abort("connectionfailed").catch(() => undefined);
  });
  return () => lost.answers;
}
/** The old request, as it was sent, less what the request context sets itself. */
export async function arrivesLate(page: Page, save: Late) {
  const headers = Object.fromEntries(Object.entries(save.headers).filter(([k]) => !["host", "content-length", "cookie", "connection"].includes(k.toLowerCase())));
  const res = await page.request.post(save.url, { headers, data: save.body });
  expect(res.status(), "CONTROL: the late save did not reach the action").toBe(200);
}
/** The phone keeps no card that is still to go. */
export const nothingWaiting = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => Object.keys(window.localStorage).filter((k) => k.startsWith("tourneyhq:pending-card:")).length), {
      timeout: 45_000,
      message: "the phone still has a card to send",
    })
    .toBe(0);
/** A save the test lost is the step's own doing. */
export const otherErrors = (errors: string[]) => errors.filter((e) => !/Load failed|Failed to fetch|NetworkError/.test(e));
