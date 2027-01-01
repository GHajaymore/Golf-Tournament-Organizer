import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { live } from "./live";
import { prisma, makeClub, makeEvent, dropClub, memberSession, signIn, signInWith, type Club } from "./rounds-fixture";

/**
 * A SECOND TAP TAKES NOBODY ELSE (the Negative Tester's sweep of the whole class, 1 Jan 2027).
 *
 * The fault proved on Prizes' tick-in (`prizes-two-taps.spec.ts`) is not that screen's own. Wherever a list takes a row away
 * when the club's answer lands, the next row's press comes up on the same spot, and a thumb that comes down there again has
 * stored something for a person nobody chose. A finger does not find a button by its name: it comes down where it came down
 * before. So every tap after the first is `page.mouse` on a REMEMBERED PIXEL, and the truth is read from the club's own rows,
 * never from the screen.
 *
 * One table, one walk. Each row is a screen with THREE people on it and one press beside each:
 *
 *   the first one's press is tapped, and the same spot again 250 ms later   → the club holds ONE: the one that was tapped
 *   and the same spot once more, after the answer has come back            → still that one, and nobody else
 *
 * The rows, worst first (the whole class and its grades are in the sweep's table):
 *
 *   Mark settled, the organizer's ledger       a handover recorded as paid between two people nobody chose
 *   Mark settled, a player's own Money         the same, from the phone of the one who is owed
 *   Remove a member, Members                   a member nobody chose is gone from the roster, and there is no undo
 *   Accept an entry, Players                   somebody nobody accepted is in the field
 *
 * The page's own scroll anchoring is switched off, as in `prizes-two-taps.spec.ts`: Safari has none, and most players and
 * many secretaries hold an iPhone.
 *
 * Each try is written on the test: how far apart the taps were, when the answer came, what each tap came down on, and what
 * the club holds after the pair and after the third.
 */

test.use({ storageState: { cookies: [], origins: [] } });

/** ms between the first tap and the second. */
const GAP_MS = 250;
/** Later than this and the second tap was no double tap: the machine was slow, and the row says nothing. */
const STILL_A_DOUBLE_TAP_MS = 450;

type Made = {
  /** The tournament whose screens these are. */
  event: string;
  /** A player's own session, where the screen is a player's; the desk's otherwise. */
  player?: string;
  /** The screens that may hold the list, in the order to look: the first that shows the three is the one walked. */
  screens: string[];
  /** The three people the presses are for, by the name the screen says. */
  people: string[];
  /** The three presses. */
  presses: (page: Page) => Locator;
  /** The words beside one press that say whose it is. */
  whose: (press: Locator) => Promise<string>;
  /** Who the club holds the press for, by name, in order. */
  stored: () => Promise<string[]>;
  /** The three put back as they were before anybody pressed. */
  again: () => Promise<unknown>;
};

type Row = { key: string; says: string; stores: string; make: () => Promise<Made> };

let club: Club;
let mark = "";
const made = new Map<string, Made>();

const sorted = (names: string[]) => [...names].sort();

/** Four in a tournament, one bill of 40.00 paid by the first and split evenly: the other three each owe the first 10.00. */
async function aBillOfFour(name: string) {
  const m = await makeEvent(club, name, { stages: [{}], players: 4, event: { moneyMode: "split" } });
  const [payer, ...owing] = m.players;
  await prisma.expense.create({
    data: {
      eventId: m.event.id,
      description: `${mark} minibus to the course`,
      amountCents: 4000,
      paidBy: payer.id,
      createdBy: "zz",
      shares: { create: m.players.map((p) => ({ playerId: p.id })) },
    },
  });
  const nameOf = new Map(m.players.map((p) => [p.id, p.name]));
  return {
    event: m.event.id,
    round: m.stages[0].id,
    payer,
    people: owing.map((p) => p.name),
    stored: async () => sorted((await prisma.settlement.findMany({ where: { eventId: m.event.id } })).map((s) => nameOf.get(s.fromPlayerId) ?? s.fromPlayerId)),
    again: () => prisma.settlement.deleteMany({ where: { eventId: m.event.id } }),
  };
}

const markSettled = (page: Page) => page.getByRole("main").getByRole("button", { name: "Mark settled", exact: true });
/** A handover is one line: the two names, the amount and its press. */
const lineOf = async (press: Locator) => (await press.locator("xpath=..").textContent()) ?? "";

const ROWS: Row[] = [
  {
    key: "ledger",
    says: "Mark settled on the organizer's ledger",
    stores: "a handover recorded as paid",
    make: async () => {
      const bill = await aBillOfFour("Ledger");
      // The ledger is drawn once: on Prizes & side games while Winners & money is not shown, on Winners & money when it is.
      return { ...bill, screens: [`/prizes?round=${bill.round}`, `/money?round=${bill.round}`], presses: markSettled, whose: lineOf };
    },
  },
  {
    key: "my-money",
    says: "Mark settled on a player's own Money",
    stores: "a handover recorded as paid",
    make: async () => {
      const bill = await aBillOfFour("My money");
      const { session } = await memberSession(bill.event, bill.payer.email, bill.payer.name);
      return { ...bill, player: session, screens: ["/me/money"], presses: markSettled, whose: lineOf };
    },
  },
  {
    key: "roster",
    says: "Remove a member on Members",
    stores: "a member taken off the roster",
    make: async () => {
      const m = await makeEvent(club, "Roster", { stages: [{}], players: 1 });
      const people = ["Acorn Vale", "Birch Vale", "Cedar Vale"].map((n) => `${mark} ${n}`);
      return {
        event: m.event.id,
        screens: ["/roster"],
        people,
        presses: (page) => page.getByRole("main").getByRole("button", { name: /^Remove .+ from the roster$/ }),
        whose: async (press) => (await press.getAttribute("aria-label")) ?? "",
        stored: async () => {
          const left = (await prisma.member.findMany({ where: { organizationId: club.orgId, name: { in: people } } })).map((x) => x.name);
          return sorted(people.filter((p) => !left.includes(p)));
        },
        again: async () => {
          await prisma.member.deleteMany({ where: { organizationId: club.orgId, name: { in: people } } });
          await prisma.member.createMany({ data: people.map((name, i) => ({ organizationId: club.orgId, name, email: `${mark}-m${i}@example.invalid`, handicap: 9.4 + i })) });
        },
      };
    },
  },
  {
    key: "accept",
    says: "Accept an entry on Players",
    stores: "an entry accepted into the field",
    make: async () => {
      const m = await makeEvent(club, "Entries", { stages: [{}], players: 4 });
      const asked = m.players.slice(0, 3);
      const ids = asked.map((p) => p.id);
      return {
        event: m.event.id,
        screens: ["/registration"],
        people: asked.map((p) => p.name),
        presses: (page) => page.getByRole("main").getByRole("button", { name: "Accept", exact: true }),
        whose: async (press) => (await press.locator("xpath=ancestor::tr[1]").textContent()) ?? "",
        stored: async () => sorted((await prisma.player.findMany({ where: { id: { in: ids }, status: { not: "pending" } } })).map((p) => p.name)),
        again: () => prisma.player.updateMany({ where: { id: { in: ids } }, data: { status: "pending" } }),
      };
    },
  },
];

test.beforeAll(async ({}, testInfo) => {
  mark = `zz-second-tap-${testInfo.project.name}-${testInfo.workerIndex}`;
  club = await makeClub(mark);
  for (const row of ROWS) made.set(row.key, await row.make());
});

test.afterAll(async () => {
  await dropClub(mark);
});

const middleOf = async (button: Locator) => {
  const r = (await button.boundingBox())!;
  return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
};
const until = (at: number) => new Promise<void>((ok) => setTimeout(ok, Math.max(0, at - Date.now())));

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

/** What each tap came down on, written by the page as it happens. */
async function noteTaps(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { zzLanded: string[] };
    w.zzLanded = [];
    addEventListener(
      "pointerdown",
      (e) => {
        const b = document.elementFromPoint(e.clientX, e.clientY)?.closest("button");
        w.zzLanded.push(b ? `"${(b.getAttribute("aria-label") ?? b.textContent ?? "").trim()}"${b.disabled ? " (greyed)" : ""}` : "no button");
      },
      true,
    );
  });
}
const landed = (page: Page) => page.evaluate(() => (window as unknown as { zzLanded: string[] }).zzLanded);

/** The control a finger is about to tap, a little under the middle of the screen, and the page held still. */
async function stand(page: Page, control: Locator) {
  await control.scrollIntoViewIfNeeded();
  const { y } = await middleOf(control);
  await page.evaluate((top) => window.scrollBy(0, top - innerHeight * 0.55), y);
  await page.waitForTimeout(250);
}

/** The first of the row's screens that shows the three presses, opened and standing still. Answers how many it shows. */
async function arrive(page: Page, m: Made): Promise<number> {
  let shown = 0;
  for (const screen of m.screens) {
    await page.goto(`${screen}${screen.includes("?") ? "&" : "?"}bust=${Date.now()}`);
    await expect(page.getByRole("main"), `CONTROL: ${screen} did not draw`).toBeVisible({ timeout: 20_000 });
    // Up to ten seconds for the list, then the next screen that may hold it.
    for (let i = 0; i < 20; i++) {
      shown = await m.presses(page).count();
      if (shown === 3) break;
      await page.waitForTimeout(500);
    }
    if (shown === 3) break;
  }
  return shown;
}

for (const row of ROWS) {
  test(`${row.says}: three on the screen, the first one's press tapped twice 250 ms apart and once more after its answer, and the club holds one`, async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const m = made.get(row.key)!;
    if (m.player) await signInWith(context, baseURL!, m.player, m.event);
    else await signIn(context, baseURL!, club, m.event);
    const saves = savesOf(page);
    await m.again();
    expect(await m.stored(), "CONTROL: the club already holds a press before anybody tapped").toEqual([]);

    const shown = await arrive(page, m);
    expect(shown, `CONTROL: none of ${m.screens.join(", ")} offers the three presses (the last showed ${shown})`).toBe(3);
    await page.addStyleTag({ content: "* { overflow-anchor: none !important }" });
    const presses = m.presses(page);
    await live(presses);
    await stand(page, presses.first());
    const words = (await m.whose(presses.first())).trim();
    const first = m.people.find((p) => words.includes(p));
    expect(first, `CONTROL: the first press is beside "${words}", which names none of ${m.people.join(", ")}`).toBeTruthy();
    await noteTaps(page);
    const at = await middleOf(presses.first());

    // The pair: the press, and the same spot a quarter of a second later.
    const sentBefore = saves.sent;
    const t0 = Date.now();
    await page.mouse.click(at.x, at.y);
    await until(t0 + GAP_MS);
    const t1 = Date.now();
    await page.mouse.click(at.x, at.y);
    await expect.poll(() => saves.sent, { timeout: 20_000, message: "CONTROL: the first tap sent nothing" }).toBeGreaterThan(sentBefore);
    await settled(saves, row.says);
    const answered = saves.heard - t0;
    const afterThePair = await m.stored();

    // And once more, on the same spot, now that the answer is on the screen.
    await page.mouse.click(at.x, at.y);
    // A save that tap started, where there is one, has left by now; `settled` then waits for its answer.
    await page.waitForTimeout(700);
    await settled(saves, row.says);
    const afterTheThird = await m.stored();
    const cameDownOn = await landed(page);

    const said =
      `tapped the press beside ${first}, the same spot again ${t1 - t0} ms later (the last answer came ${answered} ms after the first tap), and once more after it; ` +
      `the taps came down on ${cameDownOn.join(" then ") || "nothing the page saw"}; ` +
      `the club holds ${row.stores} for ${afterThePair.join(", ") || "nobody"} after the pair and for ${afterTheThird.join(", ") || "nobody"} after the third`;
    testInfo.annotations.push({ type: "tries", description: said });

    expect(t1 - t0, `CONTROL: the second tap left this machine ${t1 - t0} ms after the first, which says nothing about a double tap`).toBeLessThan(STILL_A_DOUBLE_TAP_MS);
    expect.soft(afterThePair, `a double tap on one press stored ${row.stores} for somebody who was not tapped, or for nobody: ${said}`).toEqual([first]);
    expect(afterTheThird, `a tap on the spot where the press stood stored ${row.stores} for somebody who was not tapped: ${said}`).toEqual([first]);
  });
}
