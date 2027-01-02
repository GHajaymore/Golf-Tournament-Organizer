import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { live } from "./live";
import { prisma, makeClub, makeEvent, dropClub, dayIn, memberSession, returnCard, signIn, signInWith, type Club } from "./rounds-fixture";
import { openSettingsTab } from "./settings-tabs";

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
 *   the first one's press is tapped, and the same spot again 250 ms later        → the club holds ONE: the one that was tapped
 *   the same, the club's answer held back 1.5 s, the second tap 250 ms after
 *   the line has LEFT the spot (a true repeat of a slow press)                   → still that one, and nobody else
 *   and the same spot a second after that, when it is read and meant             → the one standing there now, as it should
 *
 * WHERE A ROW NAMES ITS NEXT PRESS (`next`), THE REPEAT WAITS FOR THAT PRESS (QA 85.3 and 86.4, 2 Jan 2027). A guest approved
 * becomes one short line first and leaves a moment later, so the spot holds NO button before it holds the next guest's Approve.
 * A repeat timed from "the line has left" came down on nothing, and the row was green with the hold taken out. So there the
 * repeat is 250 ms after ANOTHER press that takes a tap has come to stand on the spot, by the page's own clock.
 *
 * AND THE GUESTS HAVE A CLUB OF THEIR OWN, WITH ONE MEMBER ON ITS ROSTER (2 Jan 2027). On a phone "Add from the club roster"
 * stands ABOVE the guests. A guest approved is given a row on the roster, so where the roster was EMPTY that card's five lines
 * ("The roster is empty. Everyone you add below …") became one ("Nobody is left to add from the roster."), everything under it
 * rose by about four lines more, and the next Approve came to rest above the finger: the row failed its own CONTROL, with the
 * hold in and with it out. It passed in the whole file only because the Members row before it had left a member in the shared
 * club. A club with a member who is not playing keeps that card as it is, and the next Approve comes to the spot.
 *
 * The rows, worst first (the whole class and its grades are in the sweep's table):
 *
 *   Mark settled, the organizer's ledger       a handover recorded as paid between two people nobody chose
 *   Mark settled, a player's own Money         the same, from the phone of the one who is owed
 *   Remove a member, Members                   a member nobody chose is gone from the roster, and there is no undo
 *   Accept an entry, Players                   somebody nobody accepted is in the field
 *   Decline an entry, Players                  an entry nobody declined is taken out, and they must enter again
 *   Approve a guest, Players                   a guest nobody approved is in the field
 *   Add them, Club settings' Staff & access    somebody nobody chose is let into the club's staff, as an Admin
 *   Decline, Club settings' Staff & access     somebody nobody answered is turned away
 *   Approve, the Bracket's results to approve  a result nobody read is on the draw, and its winner goes through
 *   Approve anyway, Score entry                a card nobody looked at is a result
 *
 * The page's own scroll anchoring is switched off, as in `prizes-two-taps.spec.ts`: Safari has none, and most players and
 * many secretaries hold an iPhone.
 *
 * Each try is written on the test: what each tap came down on, and what the club holds after it.
 *
 * THE OTHER WAY ROUND, after the table: "Remove member" pressed by the keyboard at once after the bin has asked is taken (a key is
 * never held). A mouse's click by name waits by itself: a press that is not yet taking taps says `aria-disabled` (`useSecondTap`).
 *
 * AND THE NEXT LIST UP: the last guest approved on Players takes the guests' card away, and an entrant's Accept stands where it was.
 */

// A save's answer is held back here: the service worker is kept out of its way.
test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

/** ms between the first tap and the second. */
const GAP_MS = 250;
/** Later than this and the second tap was no double tap: the machine was slow, and the row says nothing. */
const STILL_A_DOUBLE_TAP_MS = 450;
/** How long the club's answer to a save is held back in the walk's second part: a slow press, as on a course. */
const ANSWER_HELD_MS = 1_500;

type Made = {
  /** The tournament whose screens these are. */
  event: string;
  /** The club whose desk it is, where the row has its own; the file's otherwise. */
  club?: Club;
  /** A player's own session, where the screen is a player's; the desk's otherwise. */
  player?: string;
  /** The screens that may hold the list, in the order to look: the first that shows the three is the one walked. */
  screens: string[];
  /** The three people the presses are for, by the name the screen says. */
  people: string[];
  /** The way in to the list once the screen has drawn, where it is behind a tab. */
  open?: (page: Page) => Promise<unknown>;
  /** The three presses. */
  presses: (page: Page) => Locator;
  /** The words beside one press that say whose it is. */
  whose: (press: Locator) => Promise<string>;
  /** Who the club holds the press for, by name, in order. */
  stored: () => Promise<string[]>;
  /** The three put back as they were before anybody pressed. */
  again: () => Promise<unknown>;
};

type Row = {
  key: string;
  says: string;
  stores: string;
  /** The press that asks first, and the words of its yes: the pair of taps then stores nothing at all. */
  yes?: string;
  /** The words of the next person's press, where the spot is bare before that press stands on it: the repeat waits for it. */
  next?: string;
  make: () => Promise<Made>;
};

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

/** An entry awaiting approval is one line of a table. */
const tableLineOf = async (press: Locator) => (await press.locator("xpath=ancestor::tr[1]").textContent()) ?? "";

/** Three entries of one tournament awaiting approval, made again each time: a declined entry is gone, and an approved guest is on the roster. */
async function threeWaiting(of: Club, name: string, family: string, stage: { scoringBasis?: string }, entry: Record<string, unknown>) {
  const m = await makeEvent(of, name, { stages: [stage], players: 1 });
  const people = ["Acorn", "Birch", "Cedar"].map((n) => `${mark} ${n} ${family}`);
  const theirs = { eventId: m.event.id, name: { in: people } };
  return {
    event: m.event.id,
    screens: ["/registration"],
    people,
    /** Those no longer waiting: taken out, or in the field. */
    stored: async () => {
      const waiting = (await prisma.player.findMany({ where: { ...theirs, status: "pending" } })).map((p) => p.name);
      return sorted(people.filter((p) => !waiting.includes(p)));
    },
    again: async () => {
      await prisma.player.deleteMany({ where: theirs });
      await prisma.member.deleteMany({ where: { organizationId: of.orgId, name: { in: people } } });
      for (const [i, person] of people.entries()) {
        await prisma.player.create({ data: { eventId: m.event.id, name: person, email: "", handicap: 9.4 + i, seed: i + 2, status: "pending", ...entry } });
      }
    },
  };
}

/** Three people who typed this club's name when setting up their own, each waiting on the club's answer. One set for both presses. */
type Asking = { event: string; people: string[]; ids: string[]; nameOf: Map<string, string>; again: () => Promise<unknown> };
let asking: Promise<Asking> | undefined;
const threeAsking = (): Promise<Asking> =>
  (asking ??= (async () => {
    const m = await makeEvent(club, "Staff", { stages: [{}], players: 1 });
    const people = ["Acorn Garth", "Birch Garth", "Cedar Garth"].map((n) => `${mark} ${n}`);
    const ids: string[] = [];
    for (const [i, person] of people.entries()) {
      ids.push((await prisma.user.create({ data: { email: `${mark}-ask${i}@example.invalid`, name: person, password: "x:unusable", emailVerifiedAt: new Date() } })).id);
    }
    const theirs = { organizationId: club.orgId, userId: { in: ids } };
    return {
      event: m.event.id,
      people,
      ids,
      nameOf: new Map(ids.map((id, i) => [id, people[i]])),
      again: async () => {
        await prisma.organizationMember.deleteMany({ where: theirs });
        await prisma.joinRequest.deleteMany({ where: theirs });
        // A minute apart, so the list has one order.
        for (const [i, userId] of ids.entries()) {
          await prisma.joinRequest.create({ data: { organizationId: club.orgId, userId, createdAt: new Date(Date.now() - (ids.length - i) * 60_000) } });
        }
      },
    };
  })());

/** "Asked to join", the card of Staff & access that lists them. */
const askedToJoin = (page: Page) =>
  page.getByRole("main").locator(".card").filter({ has: page.locator(".card-title", { hasText: /^Asked to join/ }) }).last();
/** Somebody asking is one line: their name and address, the role to give, and the two presses. */
const askOf = async (press: Locator) => (await press.locator("xpath=../..").textContent()) ?? "";
/** Club settings opens on its first tab: Staff & access is tapped, once the tabs are live. */
async function staffAndAccess(page: Page) {
  await live(page.getByRole("main").getByRole("tab", { name: /^Staff & access\b/ }), "the Staff & access tab");
  await openSettingsTab(page, "Staff & access");
}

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
    yes: "Remove member",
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
          // Gone, or set inactive: that press stands beside the bin, a tap wide of its question's yes.
          const left = (await prisma.member.findMany({ where: { organizationId: club.orgId, name: { in: people }, status: "active" } })).map((x) => x.name);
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
        whose: tableLineOf,
        stored: async () => sorted((await prisma.player.findMany({ where: { id: { in: ids }, status: { not: "pending" } } })).map((p) => p.name)),
        again: () => prisma.player.updateMany({ where: { id: { in: ids } }, data: { status: "pending" } }),
      };
    },
  },
  {
    key: "decline",
    says: "Decline an entry on Players",
    stores: "an entry taken out",
    make: async () => {
      const three = await threeWaiting(club, "Declined", "Holt", {}, {});
      return { ...three, presses: (page) => page.getByRole("main").getByRole("button", { name: "Decline", exact: true }), whose: tableLineOf };
    },
  },
  {
    key: "guest",
    says: "Approve a guest on Players",
    stores: "a guest approved into the field",
    next: "Approve",
    make: async () => {
      // Their own club, whose roster holds one member who is not playing: "Add from the club roster", above the guests on a
      // phone, is then the same height before and after a guest is approved (see the head of this file).
      const own = await makeClub(`${mark}-guests`);
      await prisma.member.create({ data: { organizationId: own.orgId, name: `${mark} Elm Wray`, email: `${mark}-elm@example.invalid`, handicap: 12.4 } });
      // Every round gross: the committee's figure is not asked, so Approve is open beside each guest.
      const three = await threeWaiting(own, "Guests", "Wray", { scoringBasis: "gross" }, { standing: "guest" });
      return {
        ...three,
        club: own,
        presses: (page) => page.getByRole("main").getByTestId("guests-waiting").getByRole("button", { name: "Approve", exact: true }),
        whose: async (press) => (await press.locator("xpath=ancestor::*[@data-testid='guest-waiting-row'][1]").textContent()) ?? "",
      };
    },
  },
  {
    key: "staff-add",
    says: "Add them on Club settings' Staff & access",
    stores: "a place on the club's staff",
    make: async () => {
      const a = await threeAsking();
      return {
        event: a.event,
        screens: ["/organization"],
        people: a.people,
        open: staffAndAccess,
        presses: (page) => askedToJoin(page).getByRole("button", { name: "Add them", exact: true }),
        whose: askOf,
        stored: async () =>
          sorted((await prisma.organizationMember.findMany({ where: { organizationId: club.orgId, userId: { in: a.ids } } })).map((r) => a.nameOf.get(r.userId) ?? r.userId)),
        again: a.again,
      };
    },
  },
  {
    key: "staff-decline",
    says: "Decline on Club settings' Staff & access",
    stores: "a refusal to somebody asking to join",
    make: async () => {
      const a = await threeAsking();
      return {
        event: a.event,
        screens: ["/organization"],
        people: a.people,
        open: staffAndAccess,
        presses: (page) => askedToJoin(page).getByRole("button", { name: "Decline", exact: true }),
        whose: askOf,
        stored: async () =>
          sorted(
            (await prisma.joinRequest.findMany({ where: { organizationId: club.orgId, userId: { in: a.ids }, status: { not: "pending" } } })).map((r) => a.nameOf.get(r.userId) ?? r.userId),
          ),
        again: a.again,
      };
    },
  },
  {
    key: "bracket",
    says: "Approve a reported result on the Bracket",
    stores: "a result on the draw",
    make: async () => {
      // Eight by seed, launched: the quarter-finals are 1 v 8, 4 v 5, 3 v 6 and 2 v 7, and the first three each hold a report by their higher seed.
      const m = await makeEvent(club, "Knockout", {
        status: "live",
        stages: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
        players: 8,
        event: { shape: "knockout", format: "match", qualifyMode: "overall", qualifyOverall: 8, bracketMode: "single", launchedAt: new Date() },
      });
      const winners = [0, 3, 2].map((seed) => m.players[seed]);
      const nameOf = new Map(m.players.map((p) => [p.id, p.name]));
      const here = { eventId: m.event.id };
      return {
        event: m.event.id,
        screens: ["/bracket?view=draw"],
        people: winners.map((p) => p.name),
        presses: (page) => page.getByRole("main").locator("section[aria-labelledby='reported-results']").getByRole("button", { name: /^Approve: / }),
        whose: async (press) => (await press.getAttribute("aria-label")) ?? "",
        stored: async () => sorted((await prisma.bracketWinner.findMany({ where: here })).map((w) => nameOf.get(w.winnerId) ?? w.winnerId)),
        again: async () => {
          await prisma.bracketWinner.deleteMany({ where: here });
          await prisma.bracketReport.deleteMany({ where: here });
          // As the players' phones file them, a minute apart.
          for (const [i, p] of winners.entries()) {
            await prisma.bracketReport.create({
              data: { ...here, key: `winners-0-${i}`, winnerId: p.id, result: "2&1", reportedById: p.id, reportedBy: p.name, createdAt: new Date(Date.now() - (3 - i) * 60_000) },
            });
          }
        },
      };
    },
  },
  {
    key: "approve-anyway",
    says: "Approve anyway on Score entry",
    stores: "a card approved",
    make: async () => {
      // A medal played today, launched: three whole cards typed in that nobody has signed, so each waits on "Approve anyway".
      const { timeZone } = await prisma.organization.findUniqueOrThrow({ where: { id: club.orgId }, select: { timeZone: true } });
      const m = await makeEvent(club, "Cards", {
        status: "live",
        stages: [{ format: "Individual Stroke Play", scoringBasis: "gross", playedOn: dayIn(timeZone) }],
        players: 3,
        event: { launchedAt: new Date() },
      });
      for (const p of m.players) await returnCard(m.event.id, m.stages[0].id, p.id);
      const nameOf = new Map(m.players.map((p) => [p.id, p.name]));
      const here = { eventId: m.event.id };
      return {
        event: m.event.id,
        screens: [`/entry?round=${m.stages[0].id}`],
        people: m.players.map((p) => p.name),
        presses: (page) =>
          page.getByRole("main").locator(".card").filter({ has: page.locator(".card-title", { hasText: /^Approve this round$/ }) }).last().getByRole("button", { name: "Approve anyway", exact: true }),
        // A card needing attention is one line: the name, why, and the press.
        whose: lineOf,
        stored: async () => sorted((await prisma.scorecard.findMany({ where: { ...here, status: "approved" } })).map((c) => nameOf.get(c.playerId) ?? c.playerId)),
        again: () => prisma.scorecard.updateMany({ where: here, data: { status: "entered" } }),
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
        (window as unknown as { zzTapped?: Element | null }).zzTapped = b ?? null;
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
    if (m.open) await m.open(page);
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

/** From now on the club's answer to every save of this page reaches it late. Let go with `unrouteAll`. */
async function holdAnswers(page: Page) {
  await page.route("**/*", async (route) => {
    const req = route.request();
    if (req.method() !== "POST" || !req.headers()["next-action"]) return route.fallback();
    const response = await route.fetch();
    await new Promise<void>((ok) => setTimeout(ok, ANSWER_HELD_MS));
    await route.fulfill({ response });
  });
}

/** Resolves when something else stands on the spot the last tap came down on. */
const spotChanged = (page: Page, at: { x: number; y: number }) =>
  page.waitForFunction(
    ({ x, y }) => {
      const w = window as unknown as { zzTapped?: Element | null };
      return (document.elementFromPoint(x, y)?.closest("button") ?? null) !== w.zzTapped;
    },
    at,
    { polling: "raf", timeout: 20_000 },
  );

/**
 * Answers when ANOTHER press that takes a tap, saying `words`, stands on the spot the last tap came down on: not the one
 * tapped, not the bare line it left behind, not a greyed one. The answer is the moment the page saw it, on this machine's clock.
 */
async function nextStands(page: Page, at: { x: number; y: number }, words: string): Promise<number> {
  const seen = await page
    .waitForFunction(
      ({ x, y, words }) => {
        const w = window as unknown as { zzTapped?: Element | null };
        const b = document.elementFromPoint(x, y)?.closest("button") ?? null;
        return b !== null && b !== w.zzTapped && !b.disabled && (b.textContent ?? "").trim() === words ? Date.now() : 0;
      },
      { ...at, words },
      { polling: "raf", timeout: 20_000 },
    )
    .catch(() => null);
  if (!seen) {
    // Said with what did stand there and where the presses went, so a red names its own cause.
    const stood = await page
      .evaluate(
        ({ x, y, words }) => {
          const on = document.elementFromPoint(x, y);
          const b = on?.closest("button") ?? null;
          const what = b ? `the press "${(b.textContent ?? "").trim()}"${b.disabled ? " (greyed)" : ""}` : `no press ("${(on?.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 60)}")`;
          const middles = [...document.querySelectorAll("main button")]
            .filter((el) => (el.textContent ?? "").trim() === words)
            .map((el) => {
              const r = el.getBoundingClientRect();
              return `${Math.round(r.top)} to ${Math.round(r.bottom)}`;
            });
          return `the spot (${x}, ${y}) held ${what}; each "${words}" on the screen stood from top to bottom at ${middles.join(", ") || "nowhere"}`;
        },
        { ...at, words },
      )
      .catch(() => "the page could not be asked what stood there");
    throw new Error(`CONTROL: 20 s after the first tap no other "${words}" stood on the spot it came down on, so no repeat was made: ${stood}`);
  }
  return (await seen.jsonValue()) as number;
}

for (const row of ROWS) {
  test(`${row.says}: a repeat tap 250 ms after the first, or 250 ms after the line has left, takes nobody else; a tap a second later is taken`, async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const m = made.get(row.key)!;
    if (m.player) await signInWith(context, baseURL!, m.player, m.event);
    else await signIn(context, baseURL!, m.club ?? club, m.event);
    const saves = savesOf(page);

    /** The screen opened on the three, standing still, with its first press found. */
    const opened = async () => {
      await m.again();
      expect(await m.stored(), "CONTROL: the club already holds a press before anybody tapped").toEqual([]);
      const shown = await arrive(page, m);
      expect(shown, `CONTROL: none of ${m.screens.join(", ")} offers the three presses (the last showed ${shown})`).toBe(3);
      await page.addStyleTag({ content: "* { overflow-anchor: none !important }" });
      const press = m.presses(page).first();
      await live(m.presses(page));
      await stand(page, press);
      const words = (await m.whose(press)).trim();
      const first = m.people.find((p) => words.includes(p));
      expect(first, `CONTROL: the first press is beside "${words}", which names none of ${m.people.join(", ")}`).toBeTruthy();
      await noteTaps(page);
      return { press, first: first! };
    };
    const note = async (what: string) => {
      const held = await m.stored();
      const said = `${what}: the taps came down on ${(await landed(page)).join(" then ") || "nothing the page saw"}; the club holds ${row.stores} for ${held.join(", ") || "nobody"}`;
      testInfo.annotations.push({ type: "tries", description: said });
      return { held, said };
    };

    // 1. The pair: the press, and the same spot a quarter of a second later.
    {
      const { press, first } = await opened();
      const at = await middleOf(press);
      const sentBefore = saves.sent;
      const t0 = Date.now();
      await page.mouse.click(at.x, at.y);
      await until(t0 + GAP_MS);
      const gap = Date.now() - t0;
      await page.mouse.click(at.x, at.y);
      if (!row.yes) await expect.poll(() => saves.sent, { timeout: 20_000, message: "CONTROL: the first tap sent nothing" }).toBeGreaterThan(sentBefore);
      await page.waitForTimeout(700);
      await settled(saves, row.says);
      const { held, said } = await note(`${gap} ms apart`);
      expect(gap, `CONTROL: the second tap left this machine ${gap} ms after the first, which says nothing about a double tap`).toBeLessThan(STILL_A_DOUBLE_TAP_MS);
      expect.soft(held, `a double tap on one press stored ${row.stores} for somebody who was not tapped, or for nobody: ${said}`).toEqual(row.yes ? [] : [first]);
    }

    // 2. A slow answer, held back 1.5 s: the second tap comes 250 ms after the line has gone from under the finger.
    const { press, first } = await opened();
    let take = press;
    if (row.yes) {
      await press.click();
      take = page.getByRole("main").getByRole("button", { name: row.yes, exact: true });
      await expect(take, "the press did not ask first").toBeVisible();
      await page.waitForTimeout(800);
    }
    const at = await middleOf(take);
    await holdAnswers(page);
    await page.mouse.click(at.x, at.y);
    // The next person's press, where the row names it; the line's leaving, where the next press follows it at once.
    let left = 0;
    if (row.next) left = await nextStands(page, at, row.next);
    else {
      await spotChanged(page, at);
      left = Date.now();
    }
    await until(left + GAP_MS);
    await page.mouse.click(at.x, at.y);
    const after = Date.now() - left;
    await page.waitForTimeout(700);
    await settled(saves, row.says);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    const second = await note(`the answer held ${ANSWER_HELD_MS} ms, ${after} ms after ${row.next ? `the next "${row.next}" stood on the spot` : "the line left"}`);
    if (row.next) expect(after, `CONTROL: the repeat left this machine ${after} ms after the next press stood there, which is no repeat tap: ${second.said}`).toBeLessThan(STILL_A_DOUBLE_TAP_MS);
    expect(second.held, `a repeat tap on the spot where the press stood stored ${row.stores} for somebody who was not tapped: ${second.said}`).toEqual([first]);

    // 3. The next one is still offered, and a press on it that is meant is taken.
    await m.presses(page).first().click();
    if (row.yes) await page.getByRole("main").getByRole("button", { name: row.yes, exact: true }).click();
    await expect.poll(async () => (await m.stored()).length, { timeout: 20_000, message: "a press that was meant was not taken" }).toBe(2);
  });
}

test("Remove member pressed by the keyboard at once after the bin has asked is taken: a key is never held", async ({ page, context, baseURL }) => {
  test.setTimeout(90_000);
  const m = made.get("roster")!;
  await signIn(context, baseURL!, club, m.event);
  await m.again();
  expect(await arrive(page, m), "CONTROL: Members does not show the three bins").toBe(3);
  const bin = m.presses(page).first();
  await live(m.presses(page));
  const words = (await m.whose(bin)).trim();
  const first = m.people.find((p) => words.includes(p));
  expect(first, `CONTROL: the first bin is "${words}", which names none of ${m.people.join(", ")}`).toBeTruthy();
  await bin.focus();
  await page.keyboard.press("Enter");
  // No wait: the question's yes is focused and pressed as fast as a keyboard goes.
  await page.getByRole("main").getByRole("button", { name: "Remove member", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect.poll(m.stored, { timeout: 20_000, message: "the keyboard's yes, straight after the question, removed nobody or somebody else" }).toEqual([first]);
});

test("Players: the last guest approved brings up an entrant's Accept, and a tap as it comes accepts nobody; a press that is meant does", async ({ page, context, baseURL }) => {
  test.setTimeout(90_000);
  const m = await makeEvent(club, "Both lists", { stages: [{ scoringBasis: "gross" }], players: 1 });
  const [guest, entrant] = ["Acorn Lisle", "Birch Lisle"].map((n) => `${mark} ${n}`);
  for (const [i, name] of [guest, entrant].entries()) {
    await prisma.player.create({ data: { eventId: m.event.id, name, email: "", handicap: 9.4 + i, seed: i + 2, status: "pending", ...(i === 0 ? { standing: "guest" } : {}) } });
  }
  const waiting = async () => (await prisma.player.findMany({ where: { eventId: m.event.id, status: "pending" } })).map((p) => p.name).sort();
  await signIn(context, baseURL!, club, m.event.id);
  const saves = savesOf(page);
  await page.goto("/registration");
  const approve = page.getByRole("main").getByTestId("guests-waiting").getByRole("button", { name: "Approve", exact: true });
  const accept = page.getByRole("main").getByRole("button", { name: "Accept", exact: true });
  await expect(accept, "CONTROL: the entrant is not on the screen").toBeVisible({ timeout: 20_000 });
  await live(approve);
  await approve.click();
  // In the first frame without the guests' card the page itself taps Accept (detail 1, a finger's): no machine is too slow for it.
  const tapped = await page.waitForFunction(
    () => {
      if (document.querySelector("main [data-testid='guests-waiting']")) return "";
      const b = [...document.querySelectorAll("main button")].find((x) => x.textContent?.trim() === "Accept");
      b?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
      return b ? (b.closest("tr")?.textContent ?? "") : "";
    },
    undefined,
    { polling: "raf", timeout: 30_000 },
  );
  expect(await tapped.jsonValue(), "CONTROL: the tap came down on somebody else's line").toContain(entrant);
  await page.waitForTimeout(700);
  await settled(saves, "the guest approved");
  expect(await waiting(), "a tap as the entrants came up under the finger accepted somebody nobody chose").toEqual([entrant]);
  await accept.click();
  await expect.poll(waiting, { timeout: 20_000, message: "a press that was meant was not taken" }).toEqual([]);
});
