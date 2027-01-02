import { createHmac } from "node:crypto";
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { test, expect, closeAll } from "./coverage";
import { FORGET_ME_ON_THIS_PHONE } from "../src/lib/domain/guest-waiting-words";
import { live } from "./live";
import { prisma, makeClub, makeEvent, dropClub, guestPass, type Club } from "./rounds-fixture";
import { DOORS, certify, changeMyCard, ownCard } from "./own-card";

/**
 * THE PLAYER'S NEW LOOK TAKES ITS SECOND-TAP ROWS (2 Jan 2027; QA 85.4, 93.1 and 93.4).
 *
 * The fault: a press is answered, what it stood on leaves, and something else's press comes up under the finger, so a repeat
 * tap does something nobody chose. Three places in a player's own screens were left for the new look, and are cured in it only
 * (today's screens are as they were). The rows are the ones taken out of `a-second-tap-in-the-last-places.spec.ts`, as written:
 *
 *   Forget me on this phone, under the name   the yes is drawn where the asking press began: it takes no tap for 0.6 s
 *   Confirm my card, a round code's card      the check gets shorter and the phone's Sign out comes up: Sign out asks first
 *   Certify my card, by code and on My card   Change my card comes up where Certify stood: it asks first
 *
 * NOTHING HERE WAITS ON A SLOW OR A FAST MACHINE, as in that spec. The first tap is a real one (`page.mouse`, on a pixel). The
 * repeat is made by the page itself, in the FIRST FRAME in which something else that can be pressed stands on that pixel: a
 * click of a finger's kind (`detail` 1) on whatever is there. The first walk taps the middle of the press; each other press that
 * came up under the rest of it is walked again with the first tap on that part. WHERE NOTHING COMES UP THE WALK PASSES AND SAYS
 * SO, so two rows do not leave it at that: Sign out is pressed by itself and must ask, and Change my card is tapped by the page
 * in the first frame it takes a tap, wherever it stands, and must ask too.
 *
 * The truth is read from the club's own rows (and, for a phone, from whether it still holds its way in), never from the screen.
 * At 393 and 320 (the phone and the small phone). The page's own scroll anchoring is switched off: Safari has none.
 */

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

/** The rooms' preview address: the one switch of the player's new look (`playerFrameShown`). */
const FRAME = "?stepper=1&build=1";

const secret = process.env.AUTH_SECRET ?? "dev-secret";
const sign = (v: string) => `${v}.${createHmac("sha256", secret).update(v).digest("base64url")}`;
const fingerprint = (v: string) => createHmac("sha256", secret).update(v).digest("base64url");
const newCode = () => `ZZ${Array.from({ length: 6 }, () => "ABCDEFGHJKMNPQRTWXYZ2346789"[Math.floor(Math.random() * 27)]).join("")}`;

/** Part of a press, as fractions of its width and height. */
type Part = { fx: number; fy: number };
const MIDDLE: Part = { fx: 0.5, fy: 0.5 };
/** The middle, and at most this many other parts of the press. */
const WALKS = 4;
/** A thumb's repeat is over by then: a tap made later than this after a press came is somebody choosing it. */
const REPEAT_BY_MS = 500;
const A_PRESS = /^the press "[^"]+"$/;

type Opened = { page: Page; context: BrowserContext; press: Locator };
type Place = {
  says: string;
  /** What a repeat tap nobody meant would have done, for the failing sentence. */
  harm: string;
  /** The screen opened again from nothing, and the press on it, live. `walk`: which one this is, from 0. */
  open: (walk: number) => Promise<Opened>;
  /** What the club holds, in words that name what and for whom. */
  stored: (context: BrowserContext) => Promise<string>;
  /** What the first tap alone leaves the club holding. */
  after: string | RegExp;
  /** The first tap sends a save (a question it only opens sends none). */
  sends: boolean;
  /** The press this row is for, by its words: it MUST meet a repeat tap, or the row has said nothing. */
  comes?: RegExp;
  /** The repeat goes to the press of these words in the first frame it takes a tap, wherever it stands. */
  chase?: string;
  /** The press chased only asks a question, however late it is tapped: it is never greyed for a time, so how soon the page drew it proves nothing. */
  asks?: boolean;
  /** Asked after the first walk, where the first tap alone was taken: where the press stood on the SCREEN, where the finger is, and how far the page was rolled. */
  then?: (o: Opened, stood: { top: number; bottom: number; rolled: number }) => Promise<void>;
};

/** The follower's phone on a round code whose group another phone keeps, as `a-second-tap-in-the-last-places.spec.ts` makes it. */
async function followsOnACode(club: Club, match = false) {
  const code = newCode();
  const m = await makeEvent(club, "Code Medal", {
    status: "live",
    stages: [],
    players: 2,
    flights: 1,
    event: { format: "match", playerAccess: "code", scoreEntryBy: "players", scoreEntryWindow: "during", scoreApproval: "players", attestBy: "marker" },
  });
  const [keeper, follower] = m.players;
  const round = await prisma.stage.create({
    data: {
      eventId: m.event.id,
      position: 0,
      scoringBasis: "gross",
      holes: 9,
      nine: "front",
      accessCode: code,
      scoreKeeping: "group",
      endCheck: "on",
      ...(match ? { type: "Single Match Stage", format: "Match Play" } : { type: "Stroke Play Round", format: "Individual Stroke Play" }),
      description: "Zz the code round",
    },
  });
  const group = [keeper.id, follower.id];
  await prisma.stage.update({
    where: { id: round.id },
    data: {
      teeSheetPublished: true,
      teeSheet: JSON.stringify({ savedAt: new Date().toISOString(), startType: "tee", groups: [{ name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: group }] }),
    },
  });
  await prisma.scoringKeeper.create({ data: { eventId: m.event.id, stageId: round.id, groupKey: `tee:${[...group].sort().join(",")}`, playerId: keeper.id } });
  if (match) {
    const holes = JSON.stringify(new Array(9).fill(null));
    await prisma.match.create({ data: { eventId: m.event.id, stageId: round.id, groupId: m.flights[0].id, round: 1, playerAId: keeper.id, playerBId: follower.id, teamAId: "", teamBId: "", holes } });
  }
  const mine = { eventId: m.event.id, stageId: round.id, playerId: follower.id };
  return {
    follower,
    /** The follower's phone, past the code: the cookie `/play` gives it. */
    enter: (context: BrowserContext, baseURL: string) =>
      context.addCookies([
        { name: "ng_play", value: sign(`${round.id}:${follower.id}:${Date.now() + 12 * 60 * 60 * 1000}:${fingerprint(`round-code:${code}`).slice(0, 16)}`), url: baseURL },
      ]),
    phone: async (context: BrowserContext) =>
      (await context.cookies()).some((c) => c.name === "ng_play" && c.value !== "") ? `${follower.name}'s phone is on the round` : `${follower.name}'s phone is SIGNED OUT of the round`,
    card: async () => (await prisma.scorecard.findFirst({ where: mine, select: { status: true } }))?.status ?? "gone",
    /** As the scorer's save writes it: every hole in, and nobody has confirmed it. */
    again: async () => {
      await prisma.scorecard.deleteMany({ where: mine });
      await prisma.scorecard.create({ data: { ...mine, strokes: JSON.stringify(new Array(9).fill(5)) } });
    },
  };
}

/** The saves this page sends from now on: how many, how many are still out, and when the last answer came. */
type Saves = { sent: number; out: number; heard: number };
const watched = new WeakMap<Page, Saves>();
function savesOf(page: Page): Saves {
  const known = watched.get(page);
  if (known) return known;
  const saves: Saves = { sent: 0, out: 0, heard: 0 };
  watched.set(page, saves);
  const mine = new Set<unknown>();
  page.on("request", (req) => {
    if (req.method() !== "POST" || !req.headers()["next-action"]) return;
    mine.add(req);
    saves.sent++;
    saves.out++;
  });
  const done = (req: unknown) => {
    if (!mine.delete(req)) return;
    saves.out--;
    saves.heard = Date.now();
  };
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  return saves;
}
/** Every save answered, and the screen given time to draw the answer. */
const settled = (saves: Saves, what: string) => expect.poll(() => saves.out === 0 && Date.now() - saves.heard > 600, { timeout: 30_000, message: `${what}: a save is still out` }).toBe(true);

/** The control a finger is about to tap, a little under the middle of the screen, and the page held still. */
async function stand(page: Page, control: Locator) {
  await control.scrollIntoViewIfNeeded();
  const r = (await control.boundingBox())!;
  await page.evaluate((top) => window.scrollBy(0, top - innerHeight * 0.55), r.y + r.height / 2);
  await page.waitForTimeout(250);
}

/** What the page says of one walk. */
type Repeat = {
  /** What the first tap came down on. */
  first: string;
  /** What the repeat came down on, or what stood there when nothing to press came. */
  second: string;
  /** ms between the spot changing (or the chased press coming) and the repeat; -1 where no repeat was made. */
  ms: number;
  /** The spot held something else after the first tap (or the chased press came). */
  changed: boolean;
  /** Other presses that stood under the REST of the tapped press at that moment, each with a part of it to tap. */
  near: Array<Part & { on: string }>;
};

/**
 * THE REPEAT TAP, MADE BY THE PAGE. From the next tap on: the page remembers its pixel and what it came down on, and in the
 * first frame in which another press that takes taps stands on that pixel it clicks it as a finger does (`detail` 1). Where
 * none comes (no save out, and half a second gone since the spot changed) it says what stood there. With `chase`, the repeat
 * goes instead to the press of those words, in the first frame it is on the page and not greyed. Answers through `zzRepeat`.
 */
async function arm(page: Page, chase: string) {
  await page.evaluate((chased) => {
    const w = window as unknown as { zzRepeat: Promise<unknown>; fetch: typeof fetch };
    const PRESS = "button, a[href], label, summary, input, select, [role='button'], [role='tab']";
    const words = (el: Element) => (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
    const greyed = (el: Element) => (el as HTMLButtonElement).disabled === true;
    const pressAt = (x: number, y: number) => document.elementFromPoint(x, y)?.closest(PRESS) ?? null;
    const say = (el: Element | null) => (el ? `the press "${words(el)}"${greyed(el) ? " (greyed)" : ""}${el.closest("[data-held]") ? " (held: it takes no tap yet)" : ""}` : "nothing to press");

    // The saves still out, so a press that is greyed while its answer is on the way is waited for.
    let out = 0;
    let quiet = performance.now();
    const real = w.fetch.bind(window);
    w.fetch = ((...a: Parameters<typeof fetch>) => {
      const how = a[1]?.method ?? (a[0] instanceof Request ? a[0].method : "GET");
      const post = how.toUpperCase() === "POST";
      if (post) out++;
      return real(...a).finally(() => {
        if (!post) return;
        out--;
        quiet = performance.now();
      });
    }) as typeof fetch;

    w.zzRepeat = new Promise((done) => {
      const first = (e: PointerEvent) => {
        removeEventListener("pointerdown", first, true);
        const x = e.clientX;
        const y = e.clientY;
        const tapped = pressAt(x, y);
        const was = tapped ? words(tapped) : "";
        const firstOn = say(tapped);
        const box = tapped?.getBoundingClientRect();
        const began = performance.now();
        let changedAt = 0;
        /** What else stands under the rest of the press that was tapped. */
        const near = (under: Element | null) => {
          const found: Array<{ fx: number; fy: number; on: string }> = [];
          if (!box || chased) return found;
          for (const fy of [0.5, 0.25, 0.75, 0.9]) {
            for (const fx of [0.1, 0.3, 0.7, 0.9, 0.5]) {
              const p = pressAt(box.left + box.width * fx, box.top + box.height * fy);
              if (!p || p === under || p === tapped || greyed(p)) continue;
              const on = say(p);
              if (!found.some((f) => f.on === on)) found.push({ fx, fy, on });
            }
          }
          return found;
        };
        const frame = () => {
          const now = performance.now();
          const p = chased ? (Array.from(document.querySelectorAll(PRESS)).find((el) => el !== tapped && words(el) === chased) ?? null) : pressAt(x, y);
          if (!changedAt && (chased ? p !== null : p !== tapped || (p !== null && words(p) !== was))) changedAt = now;
          if (out > 0) quiet = now;
          if (changedAt && p && !greyed(p)) {
            const answer = { first: firstOn, second: say(p), ms: Math.round(now - changedAt), changed: true, near: near(p) };
            p.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, clientX: x, clientY: y }));
            done(answer);
            return;
          }
          if (changedAt && now - Math.max(quiet, changedAt) > 500) {
            done({ first: firstOn, second: say(p), ms: -1, changed: true, near: near(p) });
            return;
          }
          if (!changedAt && now - began > 20_000) {
            done({ first: firstOn, second: chased ? `no press "${chased}" came` : "the press that was tapped, unchanged", ms: -1, changed: false, near: [] });
            return;
          }
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      };
      addEventListener("pointerdown", first, true);
    });
  }, chase);
}

/** The walks of one place, as `a-second-tap-in-the-last-places.spec.ts` makes them. Answers the last screen walked. */
async function walked(place: Place, annotations: Array<{ type: string; description?: string }>): Promise<Opened> {
  const parts: Part[] = [MIDDLE];
  /** What each repeat that was made came down on. */
  const cameUp: string[] = [];
  const holds = (held: string) => (typeof place.after === "string" ? held === place.after : place.after.test(held));
  let last: Opened | null = null;
  let wide = 0;

  for (let i = 0; i < parts.length && i < WALKS; i++) {
    const part = parts[i];
    const o = await place.open(i);
    last = o;
    const { page, press } = o;
    const saves = savesOf(page);
    wide = page.viewportSize()?.width ?? 0;
    await page.addStyleTag({ content: "* { overflow-anchor: none !important }" });
    await stand(page, press);
    const box = (await press.boundingBox())!;
    const rolled = await page.evaluate(() => window.scrollY);
    const at = { x: Math.round(box.x + box.width * part.fx), y: Math.round(box.y + box.height * part.fy) };
    await arm(page, place.chase ?? "");
    const sentBefore = saves.sent;
    // Asked before the tap, so a page that leaves (a phone signed out reloads) has answered first.
    const answer = page.evaluate(() => (window as unknown as { zzRepeat: Promise<unknown> }).zzRepeat).catch(() => null) as Promise<Repeat | null>;
    await page.mouse.click(at.x, at.y);
    const r = await answer;

    // Nothing is read until no save is out, and the screen has had time to send one.
    await page.waitForTimeout(700);
    await settled(saves, place.says);
    await page.waitForTimeout(300);
    await settled(saves, place.says);
    const held = await place.stored(o.context);
    if (r && r.ms >= 0) cameUp.push(r.second);

    const where = `${wide} px wide, the first tap at (${at.x}, ${at.y})${i ? `, ${Math.round(part.fx * 100)}% across the press and ${Math.round(part.fy * 100)}% down it` : ", the middle of the press"}`;
    const said = r
      ? `${place.says}, ${where}: it came down on ${r.first}; ${
          r.ms >= 0 ? `${r.ms} ms after ${place.chase ? "that press came" : "that spot changed"}, the repeat tap came down on ${r.second}` : `no repeat was made, for the spot held ${r.second}`
        }; saves sent ${saves.sent - sentBefore}; the club holds: ${held}`
      : `${place.says}, ${where}: the page left before it said what the taps came down on; the club holds: ${held}`;
    annotations.push({ type: "tries", description: said });

    // The fault itself first, so a red says it and not a control.
    expect.soft(holds(held), `a repeat tap ${place.harm}. It should hold "${String(place.after)}". ${said}`).toBe(true);
    expect(r, `CONTROL: ${said}`).not.toBeNull();
    expect(r!.first, `CONTROL: the first tap did not come down on a press that takes taps: ${said}`).toMatch(A_PRESS);
    expect(r!.changed, `CONTROL: the first tap was not taken: 20 s later nothing else stood there. ${said}`).toBe(true);
    if (place.sends) expect(saves.sent, `CONTROL: the first tap sent nothing to the club: ${said}`).toBeGreaterThan(sentBefore);
    if (place.chase) {
      expect(r!.ms, `CONTROL: the press "${place.chase}" took no tap from the page, so nothing was proved: ${said}`).toBeGreaterThanOrEqual(0);
      if (!place.asks) expect(r!.ms, `CONTROL: the press "${place.chase}" was greyed for longer than a repeat tap takes (the machine, not the app): ${said}`).toBeLessThanOrEqual(REPEAT_BY_MS);
    }
    if (i === 0 && place.then && holds(held)) await place.then(o, { top: box.y, bottom: box.y + box.height, rolled });

    // The rest of the press: each other press that came up under it is walked once, with the first tap on that part.
    if (i === 0) for (const n of r!.near) parts.push({ fx: n.fx, fy: n.fy });
  }
  // A row written for a press that does come up has said nothing where none did.
  if (place.comes) {
    const comes = place.comes;
    expect(
      cameUp.some((on) => comes.test(on)),
      `CONTROL: at ${wide} px no repeat tap came down on the press this row is for (${String(comes)}), so it has proved nothing. The repeats came down on: ${cameUp.join("; ") || "nothing"}`,
    ).toBe(true);
  }
  return last!;
}

test.beforeEach(({}, testInfo) => {
  test.skip(!["phone", "small-phone"].includes(testInfo.project.name), "the player's new look is walked at 393 and 320");
  test.setTimeout(300_000);
});

test.describe("@redesign the player's new look: a tap on the same spot does nothing nobody chose", () => {
  test("Forget me on this phone, under the name: the yes is drawn where the asking press began, and takes no tap from it", async ({ page, context, baseURL }, testInfo) => {
    const mark = `zz-pf2-forget-${testInfo.project.name}-${testInfo.workerIndex}w`;
    const club = await makeClub(mark);
    try {
      const m = await makeEvent(club, "Guest day", { status: "live", stages: [{}], players: 2 });
      const link = await guestPass(m.event.id, m.players[0].id);
      const held = `${m.players[0].name}, a guest: this phone holds their link`;
      await walked(
        {
          says: "Forget me on this phone, under the event's name in the new look",
          harm: "where the asking press stood forgot the guest on this phone, and nobody read the question",
          open: async () => {
            await context.addCookies([{ name: "ng_guest", value: link.cookie, url: baseURL! }]);
            await page.goto(`/me${FRAME}&bust=${Date.now()}`);
            await expect(page.locator("#player-theme.pf"), "CONTROL: the new look is not drawn at its preview address").toBeVisible({ timeout: 30_000 });
            const bar = page.locator("header.pf-bar");
            const press = bar.getByRole("button", { name: FORGET_ME_ON_THIS_PHONE });
            // The name opens with no script; the press under it is the page's, and is waited for.
            await bar.getByRole("navigation", { name: "Tournament" }).locator("summary").click();
            await expect(press, "CONTROL: the guest's menu does not offer Forget me on this phone").toBeVisible({ timeout: 30_000 });
            await live(press, "Forget me on this phone");
            return { page, context, press };
          },
          stored: async (ctx) => ((await ctx.cookies()).some((c) => c.name === "ng_guest" && c.value !== "") ? held : `${m.players[0].name}, a guest: this phone has FORGOTTEN their link`),
          // The press only asks.
          after: held,
          sends: false,
          comes: /^the press "Forget"( |$)/,
        },
        testInfo.annotations,
      );
      // CONTROL: it is still a press. Asked on a fresh load and read, the yes forgets this phone.
      const bar = page.locator("header.pf-bar");
      await page.goto(`/me${FRAME}&bust=${Date.now()}`);
      await bar.getByRole("navigation", { name: "Tournament" }).locator("summary").click();
      const ask = bar.getByRole("button", { name: FORGET_ME_ON_THIS_PHONE });
      await live(ask, "Forget me on this phone");
      await ask.click();
      await bar.getByRole("button", { name: "Forget", exact: true }).click();
      await expect.poll(async () => (await context.cookies()).some((c) => c.name === "ng_guest" && c.value !== ""), { timeout: 30_000, message: "CONTROL: read and pressed, the yes did not forget this phone" }).toBe(false);
    } finally {
      await dropClub(mark);
    }
  });

  test("Confirm my card on a round code's card that another phone keeps: the phone stays on the round and the card stays confirmed", async ({ page, context, baseURL }, testInfo) => {
    const mark = `zz-pf2-confirm-${testInfo.project.name}-${testInfo.workerIndex}w`;
    const club = await makeClub(mark);
    try {
      const c = await followsOnACode(club);
      await walked(
        {
          says: "Confirm my card on a round code's card that another phone keeps, in the new look",
          harm: "where the press stood did more than confirm the card: the phone lost the round, or the card was disputed",
          open: async () => {
            await c.again();
            await c.enter(context, baseURL!);
            await page.goto(`/play${FRAME}&bust=${Date.now()}`);
            const press = page.getByRole("region", { name: "Check your card" }).getByRole("button", { name: "Confirm my card" });
            await expect(press, "CONTROL: the phone that follows the group's card is not asked to confirm its own").toBeVisible({ timeout: 30_000 });
            await live(press, "Confirm my card");
            return { page, context, press };
          },
          stored: async (ctx) => `${c.follower.name}'s card is ${await c.card()}; ${await c.phone(ctx)}`,
          // Signed by its player; approved at once where the players settle it.
          after: new RegExp(`card is (certified|approved); ${c.follower.name}'s phone is on the round$`),
          sends: true,
        },
        testInfo.annotations,
      );
    } finally {
      await dropClub(mark);
    }
  });

  for (const on of ["card", "match"] as const) {
    test(`Sign out on a round code's ${on} asks first: one tap leaves nobody's round, Stay puts it back, and the yes still signs the phone out`, async ({ page, context, baseURL }, testInfo) => {
      const mark = `zz-pf2-signout-${on}-${testInfo.project.name}-${testInfo.workerIndex}w`;
      const club = await makeClub(mark);
      try {
        const c = await followsOnACode(club, on === "match");
        if (on === "card") await c.again();
        await c.enter(context, baseURL!);
        await page.goto(`/play${FRAME}&bust=${Date.now()}`);
        const main = page.getByRole("main");
        const signOut = main.getByRole("button", { name: "Sign out", exact: true });
        const yes = main.getByRole("button", { name: "Yes, sign out", exact: true });
        await expect(signOut, `CONTROL: the round code's ${on} has no Sign out`).toBeVisible({ timeout: 30_000 });
        await expect(main.getByText("Following this match"), "CONTROL: this is not the screen the row is for").toHaveCount(on === "match" ? 1 : 0);
        await live(signOut, "Sign out");

        await signOut.click();
        await expect(yes, "Sign out did not ask first: it stands under what gets shorter as it is answered, and a second tap met it").toBeVisible({ timeout: 15_000 });
        expect(await c.phone(context), "one tap on Sign out took the phone off its round").toBe(`${c.follower.name}'s phone is on the round`);
        await main.getByRole("button", { name: "Stay", exact: true }).click();
        await expect(signOut, "Stay did not put Sign out back").toBeVisible();
        expect(await c.phone(context)).toBe(`${c.follower.name}'s phone is on the round`);

        // CONTROL: it is still a way out. The yes takes its tap once it has been read.
        await signOut.click();
        await yes.click();
        await expect(page.getByLabel("Your code"), "CONTROL: asked and answered yes, the phone is still on its round").toBeVisible({ timeout: 30_000 });
        await page.goto(`/play${FRAME}&bust=${Date.now()}`);
        await expect(page.getByLabel("Your code"), "on a fresh load the phone is not asked for a round code").toBeVisible({ timeout: 30_000 });
        expect(await c.phone(context)).toBe(`${c.follower.name}'s phone is SIGNED OUT of the round`);
      } finally {
        await dropClub(mark);
      }
    });
  }

  for (const door of DOORS) {
    test(`Certify my card ${door.name}: Change my card asks first, and a tap as it comes opens no signed card`, async ({ browser, baseURL }, testInfo) => {
      const mark = `zz-pf2-certify-${door.key}-${testInfo.project.name}-${testInfo.workerIndex}w`;
      const phones: BrowserContext[] = [];
      const errors: string[] = [];
      try {
        // By code the players settle their cards (the 15 minutes); on My card the committee approves them.
        const card = await ownCard(mark, door, { staffApproves: door.key === "mine" });
        const row = { stageId_playerId: { stageId: card.stageId, playerId: card.ann.id } };
        const place = {
          harm: "opened a signed card again: the certificate was taken off, and nobody chose that",
          /** A phone that has never seen the card, and the card as nobody has certified it. */
          open: async (): Promise<Opened> => {
            await closeAll(...phones.splice(0));
            await prisma.scorecard.update({ where: row, data: { status: "entered", certifiedBy: "", certifiedAt: null } });
            const { page } = await card.phone(browser, baseURL!, testInfo.project.use, errors, "Ann's phone", phones);
            await page.goto(`${door.path}${FRAME}`);
            const press = certify(page);
            await expect(press, "CONTROL: a card with every hole in does not offer Certify my card in the new look").toBeVisible({ timeout: 30_000 });
            if (door.key === "mine") await expect(page.locator("#player-theme.pf"), "CONTROL: the new look is not drawn at its preview address").toBeVisible();
            await live(press, "Certify my card");
            return { page, context: page.context(), press };
          },
          stored: async () => `${card.ann.name}'s card is ${(await card.club()).status}`,
          after: `${card.ann.name}'s card is certified`,
          sends: true,
        };

        // The same spot, and each other part of the press under which something came up.
        await walked(
          {
            ...place,
            says: `Certify my card ${door.name}, in the new look`,
            then: async ({ page }, stood) => {
              // Where it comes up under the finger (at 320 on My card) the repeat has met it, and it asks: its yes stands there instead.
              const change = changeMyCard(page).or(page.getByRole("button", { name: "Change it", exact: true }));
              await expect(change, "CONTROL: the certified card offers neither Change my card nor its question").toBeVisible({ timeout: 15_000 });
              const stands = (await change.innerText()).trim();
              const box = (await change.boundingBox())!;
              // On the screen and not down the page: the card gets shorter as it is certified, and the finger stays where it is.
              const rolled = await page.evaluate(() => window.scrollY);
              const under = box.y + box.height / 2 > (stood.top + stood.bottom) / 2;
              const clear = Math.round(under ? box.y - stood.bottom : stood.top - (box.y + box.height));
              const measured = `${page.viewportSize()?.width} px: on the screen Certify stood from ${Math.round(stood.top)} to ${Math.round(stood.bottom)}, and ${stands} stands from ${Math.round(box.y)} to ${Math.round(box.y + box.height)}, ${clear} px clear ${under ? "under" : "over"} it (the page rolled ${Math.round(stood.rolled)}, then ${Math.round(rolled)})`;
              testInfo.annotations.push({ type: "answer", description: measured });
            },
          },
          testInfo.annotations,
        );

        // And wherever it stands: tapped by the page in the first frame it takes a tap.
        const { page } = await walked({ ...place, says: `Change my card ${door.name}, tapped as it comes to stand after Certify`, chase: "Change my card", asks: true }, testInfo.annotations);

        // The tap asked, and no more; and CONTROL: read and answered yes, it opens the card, and a fresh load offers Certify again.
        const yes = page.getByRole("button", { name: "Change it", exact: true });
        await expect(yes, "Change my card did not ask first: it comes up where Certify stood, and a second tap met it").toBeVisible({ timeout: 15_000 });
        await live(yes, "Change it");
        await yes.click();
        await expect.poll(async () => (await card.club()).status, { timeout: 30_000, message: "CONTROL: answered yes, Change my card did not open the card" }).toBe("entered");
        await page.goto(`${door.path}${FRAME}`);
        await expect(certify(page), "a card opened again does not offer Certify on a fresh load").toBeVisible({ timeout: 30_000 });
      } finally {
        await closeAll(...phones);
        await dropClub(mark);
      }
    });
  }
});

test.afterAll(async () => {
  await prisma.$disconnect();
});
