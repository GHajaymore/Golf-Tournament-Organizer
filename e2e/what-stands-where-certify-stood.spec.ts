import type { BrowserContext, Locator, Page } from "@playwright/test";
import { test, expect, closeAll } from "./coverage";
import { live } from "./live";
import { prisma, dropClub } from "./rounds-fixture";
import { DOORS, certify, changeMyCard, ownCard, readsWhatCame } from "./own-card";

/**
 * WHAT STANDS WHERE "CERTIFY MY CARD" STOOD, on a round code's own card (the Negative Tester, 2 Jan 2027; QA 93.4).
 *
 * The phone that keeps its player's own card, every hole in. Certify is pressed; when it is answered it leaves, and the certified
 * line and then "Change my card" are drawn where it was (`PlayCardStep`, `CertifiedCard`). That press asks nothing and takes the
 * certificate off at the club (`cardQueue.change()`: a save that says "open"). So the question is what a second tap on the same
 * spot meets, and what the card's own row says after it.
 *
 * FOUR WALKS: the committee approves cards, and the players settle them (the 15 minutes); the first tap at the MIDDLE of the
 * press, and at its LOWER FIFTH. At the size and on the engine the run was started with: nothing here skips.
 *
 *   the first tap     a real one (`page.mouse`), on a pixel of the press, rolled into sight first
 *   its answer        held back 1.5 s on its way to the phone; the row is read while it is held: AFTER THE FIRST TAP
 *   the repeat        a real one on the SAME pixel, 250 ms after the press has left the page. The page itself says what that
 *                     tap came down on, at the moment it came down, and how long after the press left
 *   the row           read before, after the first tap, and after the repeat (no save still out)
 *
 * IT FAILS FOR ONE THING: the row is no longer certified after the repeat. Everything else it prints, on the test and on the
 * console: the press's box, the pixel, what stood there, what stood under the rest of the press, each status, what the person
 * sees after it, and whether one more press of Certify puts the certificate back. WHERE NOTHING THAT CAN BE PRESSED COMES UP
 * UNDER THE FINGER THE WALK PASSES AND SAYS SO: that says nothing of another size, engine or part of the press.
 *
 * The page's own scroll anchoring is switched off, as in `prizes-two-taps.spec.ts`: Safari has none.
 */

// The answer is held by `page.route`, which a service worker would go round.
test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

const ANSWER_HELD_MS = 1_500;
const REPEAT_AFTER_MS = 250;
/** A repeat later than this after the press left is not the walk that was ordered. */
const REPEAT_BY_MS = 1_200;
const TAG = "[where-certify-stood]";
const OPENED = "Your card is open again and is not certified. Change it, then certify it.";

/** Part of a press, as fractions of its width and height. */
type Part = { key: string; says: string; fx: number; fy: number };
const PARTS: Part[] = [
  { key: "middle", says: "the middle of the press", fx: 0.5, fy: 0.5 },
  // The middle of its lowest fifth.
  { key: "lower-fifth", says: "the lower fifth of the press", fx: 0.5, fy: 0.9 },
];
const SETTINGS = [
  { key: "staff", says: "the committee approves cards", staffApproves: true },
  { key: "players", says: "the players settle cards", staffApproves: false },
] as const;

/** The saves this page sends from now on: how many, how many are still out, and when the last answer came. */
type Saves = { sent: number; out: number; heard: number };
function savesOf(page: Page): Saves {
  const saves: Saves = { sent: 0, out: 0, heard: 0 };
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
async function quiet(page: Page, saves: Saves, what: string) {
  await page.waitForTimeout(700);
  await settled(saves, what);
  await page.waitForTimeout(300);
  await settled(saves, what);
}

/** The control a finger is about to tap, a little under the middle of the screen, and the page held still. */
async function stand(page: Page, control: Locator) {
  await control.scrollIntoViewIfNeeded();
  const r = (await control.boundingBox())!;
  await page.evaluate((top) => window.scrollBy(0, top - innerHeight * 0.55), r.y + r.height / 2);
  await page.waitForTimeout(250);
}

/** What the page says when the press that was tapped has left it, and 250 ms have gone. */
type Left = {
  /** What the first tap came down on. */
  first: string;
  /** ms from the first tap to the first frame without the press; -1: it never left. */
  leftAfter: number;
  /** What stood on the pixel 250 ms after the press left, before the repeat. */
  stood: string;
  /** What stood under the rest of where the press was, then. */
  rest: string[];
  /** Where "Change my card" was drawn then, or "not drawn". */
  change: string;
};
/** What the page says of the repeat, at the moment it came down. */
type Second = { x: number; y: number; on: string; pressed: boolean; ms: number };

/**
 * FROM THE NEXT TAP ON the page remembers its pixel and the press it came down on. In the first frame in which that press is no
 * longer on the page it starts 250 ms, then says what stands on the pixel (`zzLeft`). The tap after that is the repeat: what it
 * came down on is read as it comes down, before anything answers it (`zzSecond`).
 */
async function arm(page: Page, wait: number) {
  await page.evaluate((after) => {
    const w = window as unknown as { zzLeft: Promise<unknown>; zzSecond: Promise<unknown> };
    const PRESS = "button, a[href], label, summary, input, select, [role='button'], [role='tab']";
    const words = (el: Element) => (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
    const greyed = (el: Element) => (el as HTMLButtonElement).disabled === true;
    const pressAt = (x: number, y: number) => document.elementFromPoint(x, y)?.closest(PRESS) ?? null;
    const say = (el: Element | null) => (el ? `the press "${words(el)}"${greyed(el) ? " (greyed)" : ""}${el.closest("[data-held]") ? " (held: it takes no tap yet)" : ""}` : "");
    /** What a finger on that pixel is on: a press, or the words that are no press. */
    const on = (x: number, y: number) => {
      const el = document.elementFromPoint(x, y);
      if (!el) return { says: "nothing at all", pressed: false };
      const press = el.closest(PRESS);
      if (press) return { says: say(press), pressed: !greyed(press) && !press.closest("[data-held]") };
      return { says: `no press: <${el.tagName.toLowerCase()}> "${words(el)}"`, pressed: false };
    };
    let taps = 0;
    let leftAt = 0;
    let met: (value: unknown) => void = () => undefined;
    w.zzSecond = new Promise((ok) => {
      met = ok;
    });
    w.zzLeft = new Promise((done) => {
      const down = (e: PointerEvent) => {
        taps++;
        const x = e.clientX;
        const y = e.clientY;
        if (taps > 1) {
          removeEventListener("pointerdown", down, true);
          const under = on(x, y);
          met({ x, y, on: under.says, pressed: under.pressed, ms: leftAt ? Math.round(performance.now() - leftAt) : -1 });
          return;
        }
        const tapped = pressAt(x, y);
        const first = say(tapped) || on(x, y).says;
        const box = tapped?.getBoundingClientRect();
        const began = performance.now();
        const frame = () => {
          const now = performance.now();
          if (tapped && !tapped.isConnected) {
            leftAt = now;
            setTimeout(() => {
              const rest: string[] = [];
              if (box) {
                for (const fy of [0.1, 0.3, 0.5, 0.7, 0.9]) {
                  for (const fx of [0.1, 0.5, 0.9]) {
                    const under = on(box.left + box.width * fx, box.top + box.height * fy).says;
                    const line = `${Math.round(fx * 100)}% across, ${Math.round(fy * 100)}% down: ${under}`;
                    if (!rest.some((r) => r.endsWith(`: ${under}`))) rest.push(line);
                  }
                }
              }
              const again = Array.from(document.querySelectorAll("button")).find((b) => (b.textContent ?? "").trim() === "Change my card");
              const r = again?.getBoundingClientRect();
              done({
                first,
                leftAfter: Math.round(leftAt - began),
                stood: on(x, y).says,
                rest,
                change: r ? `x ${Math.round(r.left)} to ${Math.round(r.right)}, y ${Math.round(r.top)} to ${Math.round(r.bottom)}${again && greyed(again) ? " (greyed)" : ""}` : "not drawn",
              });
            }, after);
            return;
          }
          if (!tapped || now - began > 25_000) {
            done({ first, leftAfter: -1, stood: on(x, y).says, rest: [], change: "" });
            return;
          }
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      };
      addEventListener("pointerdown", down, true);
    });
  }, wait);
}

/** At most this long for something the page was asked; null where it did not say. */
const within = <T>(asked: Promise<T | null>, ms: number): Promise<T | null> => Promise.race([asked, new Promise<null>((none) => setTimeout(() => none(null), ms))]);

let walked: Page | null = null;
test.afterEach(async () => {
  if (walked && !walked.isClosed()) await walked.unrouteAll({ behavior: "ignoreErrors" }).catch(() => undefined);
  walked = null;
});

for (const setting of SETTINGS) {
  for (const part of PARTS) {
    test(`a round code's own card where ${setting.says}: what stands where Certify my card stood, and the card's row, after a tap at ${part.says} and one more on the same spot`, async ({ browser, baseURL }, testInfo) => {
      test.setTimeout(240_000);
      const mark = `zz-certstood-${setting.key}-${part.key}-${testInfo.project.name}-${testInfo.workerIndex}w`;
      const open: BrowserContext[] = [];
      const errors: string[] = [];
      const lines: string[] = [];
      const print = (line: string) => {
        lines.push(line);
        console.log(`${TAG} ${testInfo.project.name} ${setting.key} ${part.key}: ${line}`);
        testInfo.annotations.push({ type: "walk", description: line });
      };
      try {
        const card = await ownCard(mark, DOORS[0], { staffApproves: setting.staffApproves });
        /** The card's own row at the club. */
        const row = async () => {
          const held = await prisma.scorecard.findUnique({ where: { stageId_playerId: { stageId: card.stageId, playerId: card.ann.id } }, select: { status: true, certifiedAt: true } });
          return held ? { status: held.status, says: `${held.status}, ${held.certifiedAt ? "a certificate on it" : "no certificate on it"}` } : { status: "gone", says: "gone" };
        };
        const { page } = await card.phone(browser, baseURL!, testInfo.project.use, errors, "the phone that keeps the card", open);
        walked = page;
        const saves = savesOf(page);
        const size = page.viewportSize();
        const onTheRound = async () => ((await page.context().cookies()).some((c) => c.name === "ng_play" && c.value !== "") ? "the phone is on the round" : "THE PHONE IS SIGNED OUT OF THE ROUND");
        /** What the person has in front of them. */
        const sees = async () => {
          const shown = async (what: string, l: Locator) => `${what}: ${(await l.first().isVisible().catch(() => false)) ? "yes" : "no"}`;
          const alert = ((await page.getByRole("alert").first().textContent({ timeout: 500 }).catch(() => "")) ?? "").replace(/\s+/g, " ").trim();
          return [
            await shown("Certify my card", certify(page)),
            await shown("Change my card", changeMyCard(page)),
            await shown("the certified line", page.getByText(/^\s*Certified\. /)),
            await shown(`"${OPENED}"`, page.getByText(OPENED)),
            `a refusal: ${alert ? `"${alert}"` : "none"}`,
            await onTheRound(),
          ].join("; ");
        };

        const press = certify(page);
        await expect(press, "CONTROL: the card with every hole in does not offer Certify my card").toBeVisible({ timeout: 30_000 });
        await live(press, "Certify my card");
        await expect(press, "CONTROL: Certify my card takes no press").toBeEnabled();
        const before = await row();
        expect(before.status, "CONTROL: the card was not made as one nobody has certified").toBe("entered");

        // Every answer to a save of this page reaches it 1.5 s late, until the press has left; the row is read while it is held.
        const hold = { on: true, read: [] as Array<{ status: string; says: string }> };
        await page.route("**/*", async (route) => {
          const req = route.request();
          if (!hold.on || req.method() !== "POST" || !req.headers()["next-action"]) return route.fallback();
          try {
            const response = await route.fetch({ headers: { ...req.headers(), connection: "close" } });
            hold.read.push(await row());
            await new Promise<void>((ok) => setTimeout(ok, ANSWER_HELD_MS));
            await route.fulfill({ response });
          } catch {
            // The page left while its answer was held: the walk says so by what it did not record.
          }
        });

        await page.addStyleTag({ content: "* { overflow-anchor: none !important }" });
        await stand(page, press);
        const box = (await press.boundingBox())!;
        const at = { x: Math.round(box.x + box.width * part.fx), y: Math.round(box.y + box.height * part.fy) };
        print(`${size?.width} by ${size?.height}; Certify my card is drawn x ${Math.round(box.x)} to ${Math.round(box.x + box.width)}, y ${Math.round(box.y)} to ${Math.round(box.y + box.height)}; the pixel tapped is (${at.x}, ${at.y}), ${part.says}; the row before: ${before.says}`);
        expect(size !== null && at.y > 0 && at.y < size.height && at.x > 0 && at.x < size.width, `CONTROL: the pixel (${at.x}, ${at.y}) is not on the screen (${size?.width} by ${size?.height}): the press was not rolled into sight`).toBe(true);

        await arm(page, REPEAT_AFTER_MS);
        const sentBefore = saves.sent;
        const left = page.evaluate(() => (window as unknown as { zzLeft: Promise<unknown> }).zzLeft).catch(() => null) as Promise<Left | null>;
        await page.mouse.click(at.x, at.y);
        const l = await within(left, 60_000);
        hold.on = false;
        const afterFirst = hold.read[hold.read.length - 1] ?? null;
        print(
          l
            ? `the first tap came down on ${l.first}; ${l.leftAfter >= 0 ? `the press left the page ${l.leftAfter} ms after it` : "THE PRESS NEVER LEFT THE PAGE"}; saves sent ${saves.sent - sentBefore}, answers held ${hold.read.length}; the row after the first tap: ${afterFirst?.says ?? "not read (no answer was held)"}`
            : `the page did not say what the first tap came down on; the row: ${(await row()).says}`,
        );
        expect(l, "CONTROL: the page did not say what the first tap came down on").not.toBeNull();
        expect(l!.first, `CONTROL: the first tap, at (${at.x}, ${at.y}), did not come down on Certify my card`).toBe('the press "Certify my card"');
        expect(l!.leftAfter, `CONTROL: the first tap was not taken: Certify my card never left the page. ${await sees()}`).toBeGreaterThanOrEqual(0);
        expect(afterFirst, "CONTROL: no answer to the first tap was held, so the row was not read between the two taps").not.toBeNull();
        expect(afterFirst!.status, `CONTROL: the first tap did not certify the card: its row read ${afterFirst!.says}`).toMatch(/^(certified|approved)$/);

        // THE REPEAT: the same pixel, 250 ms after the press left. Asked before the tap, so a page that leaves has answered first.
        const second = page.evaluate(() => (window as unknown as { zzSecond: Promise<unknown> }).zzSecond).catch(() => null) as Promise<Second | null>;
        const sentByTheFirst = saves.sent;
        await page.mouse.click(at.x, at.y);
        const s = await within(second, 15_000);
        print(`250 ms after the press left, (${at.x}, ${at.y}) held: ${l!.stood}; Change my card was drawn: ${l!.change}; under the rest of where the press stood: ${l!.rest.join(" | ") || "nothing read"}`);
        await quiet(page, saves, "after the repeat");
        const afterSecond = await row();
        print(
          s
            ? `THE REPEAT came down at (${s.x}, ${s.y}), ${s.ms} ms after the press left, on: ${s.on}${s.pressed ? "" : " (nothing there takes a tap)"}; saves sent by it ${saves.sent - sentByTheFirst}; the row after the repeat: ${afterSecond.says}`
            : `the page did not say what the repeat came down on; the row after it: ${afterSecond.says}`,
        );
        const seen = await sees();
        print(`after the repeat the person sees: ${seen}`);

        const metChange = !!s && /^the press "Change my card"/.test(s.on);
        const stands = /^(certified|approved)$/.test(afterSecond.status);
        if (s && !s.pressed) print(`NOTHING THAT CAN BE PRESSED CAME UP UNDER THE FINGER at ${size?.width} px, ${part.says}: a pass here, which says nothing of another size, engine or part of the press`);
        if (s && s.pressed && !metChange) print(`THE REPEAT MET ANOTHER PRESS THAN Change my card: ${s.on}; ${await onTheRound()}`);
        if (metChange) {
          print(
            stands
              ? `THE REPEAT MET Change my card AND THE ROW IS STILL ${afterSecond.status}: the press wrote nothing at the club here. On the phone: ${seen}`
              : `THE REPEAT MET Change my card AND IT WROTE AT ONCE where ${setting.says}: the row went from ${afterFirst!.status} to ${afterSecond.status}`,
          );
        }

        // ONE MORE PRESS: where Certify is offered again, does it put the certificate back? Printed, and never the reason for a red.
        try {
          if (await certify(page).isVisible()) {
            await readsWhatCame();
            await certify(page).click({ timeout: 10_000 });
            await quiet(page, saves, "after one more press of Certify");
            print(`one more press of Certify my card: the row reads ${(await row()).says}; the person sees: ${await sees()}`);
          } else {
            print("Certify my card is not offered after the repeat, so no further press was made");
          }
        } catch (e) {
          print(`one more press of Certify my card was not made: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
        }
        if (errors.length) print(`the page's own errors: ${errors.join(" | ")}`);

        const walk = lines.join("\n");
        expect(s, `CONTROL: what the repeat came down on was not recorded, so this walk has proved nothing.\n${walk}`).not.toBeNull();
        expect(s!.x === at.x && s!.y === at.y, `CONTROL: the repeat came down at (${s!.x}, ${s!.y}), not on the pixel of the first tap (${at.x}, ${at.y}).\n${walk}`).toBe(true);
        expect(s!.ms >= REPEAT_AFTER_MS && s!.ms <= REPEAT_BY_MS, `CONTROL: the repeat came down ${s!.ms} ms after the press left, not between ${REPEAT_AFTER_MS} and ${REPEAT_BY_MS}: it is not the walk that was ordered.\n${walk}`).toBe(true);
        expect(
          stands,
          `A tap on the spot where Certify my card stood (${part.says}, ${size?.width} px, where ${setting.says}), ${s!.ms} ms after it left, met ${s!.on}, and the card is no longer certified: ` +
            `its row read ${before.says} before, ${afterFirst!.says} after the first tap, and ${afterSecond.says} after the second. Nobody chose to open a signed card.\n${walk}`,
        ).toBe(true);
      } finally {
        if (walked && !walked.isClosed()) await walked.unrouteAll({ behavior: "ignoreErrors" }).catch(() => undefined);
        await closeAll(...open);
        await dropClub(mark);
      }
    });
  }
}

test.afterAll(async () => {
  await prisma.$disconnect();
});
