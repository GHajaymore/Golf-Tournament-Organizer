import type { BrowserContext, Locator, Page } from "@playwright/test";
import { expect } from "./coverage";
import { innerTextsOf } from "./firefox-two-worlds";
import { live } from "./live";
import { addDays, dayIn, gotoStages, makeEvent, openRound, prisma, signIn, type Club } from "./rounds-fixture";

/**
 * CARDS WITH A HOLE MISSING, AND THE SCREENS THAT SPEAK OF THEM (the January score release), shared by
 * `a-hole-with-no-score-says-its-cost.spec.ts` and `a-close-names-the-cards-it-closes-over.spec.ts`.
 *
 * The field is the papers' own: zz-Abe Roe, zz-Bea Lin, zz-Cy Ode, zz-Dee Fox and, where a card must still be out,
 * zz-Eli Moss. They are ENTERED in the opposite order, so a list that reads A to Z does so because it was sorted.
 * Everybody plays off 0, so gross is net and no figure waits on a stroke allowance.
 */

/** The club's own zone, told to every day a round is given. */
export const ZONE = "UTC";
export const today = () => dayIn(ZONE);
export const yesterday = () => addDays(today(), -1);

export const ABE = "zz-Abe Roe";
export const BEA = "zz-Bea Lin";
export const CY = "zz-Cy Ode";
export const DEE = "zz-Dee Fox";
export const ELI = "zz-Eli Moss";

type Strokes = (number | null)[];
/** Every hole a par 4. */
const FOURS: Strokes = new Array(18).fill(4);
/** A whole card of `n` over: a five on each of the last `n` holes. */
export const over = (n: number): Strokes => FOURS.map((par, i) => (i >= 18 - n ? par! + 1 : par));
/** `birdies` threes on the first holes and fours after. */
export const birdies = (n: number): Strokes => FOURS.map((par, i) => (i < n ? par! - 1 : par));
/** The same card with the hole at `place` (1 is the first on the card) left with no score. */
export const without = (place: number, strokes: Strokes): Strokes => strokes.map((s, i) => (i === place - 1 ? null : s));

export interface Entry {
  name: string;
  /** Left out: no card at all. */
  strokes?: Strokes;
  /** "approved" unless said. */
  status?: "entered" | "certified" | "approved";
}

/** 72, 73 and 75 in and approved, and Cy with no score on the 7th, approved: 68 on 17 holes, the lowest figure of all. */
export const FOUR_CARDS: Entry[] = [
  { name: ABE, strokes: over(0) },
  { name: BEA, strokes: over(1) },
  { name: CY, strokes: without(7, over(0)) },
  { name: DEE, strokes: over(3) },
];

export interface ShortDay {
  eventId: string;
  eventName: string;
  /** Round 1, the one the cards are in. */
  round1: string;
  round2: string;
  id: Record<string, string>;
}

/** A launched tournament of one round today (or two, the first played yesterday), its field and Round 1's cards. */
export async function shortDay(
  club: Club,
  name: string,
  opts: {
    format?: string;
    scoringBasis?: string;
    entries: Entry[];
    event?: Record<string, unknown>;
    /** Fields of Round 1 the shared fixture does not write: the nine, the holes. */
    round?: Record<string, unknown>;
    /** A second round cut to this many out of Round 1. */
    cutTo?: number;
  },
): Promise<ShortDay> {
  const format = opts.format ?? "Individual Stroke Play";
  const scoringBasis = opts.scoringBasis ?? "gross";
  const twoRounds = opts.cutTo !== undefined;
  const { event, stages } = await makeEvent(club, name, {
    status: "live",
    stages: [{ format, scoringBasis, playedOn: twoRounds ? yesterday() : today() }, ...(twoRounds ? [{ format, scoringBasis, playedOn: today() }] : [])],
    players: 0,
    event: {
      launchedAt: new Date(),
      customPars: JSON.stringify(FOURS),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      ...(opts.event ?? {}),
    },
  });
  if (opts.round) await prisma.stage.update({ where: { id: stages[0].id }, data: opts.round });
  if (twoRounds) await prisma.stage.update({ where: { id: stages[1].id }, data: { cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: opts.cutTo } });
  const id: Record<string, string> = {};
  for (const [i, e] of [...opts.entries].reverse().entries()) {
    const p = await prisma.player.create({
      data: { eventId: event.id, name: e.name, email: `${club.mark}-${event.id}-${i}@example.invalid`, handicap: 0, seed: i + 1, status: "confirmed" },
    });
    id[e.name] = p.id;
    if (!e.strokes) continue;
    const status = e.status ?? "approved";
    await prisma.scorecard.create({
      data: {
        eventId: event.id, stageId: stages[0].id, playerId: p.id, strokes: JSON.stringify(e.strokes), status,
        ...(status === "entered" ? {} : { certifiedBy: "zz marker", certifiedAt: new Date() }),
        ...(status === "approved" ? { approvedBy: "zz committee", approvedAt: new Date() } : {}),
      },
    });
  }
  return { eventId: event.id, eventName: event.name, round1: stages[0].id, round2: stages[1]?.id ?? "", id };
}

/** The secretary's browser, on this tournament. */
export const onto = (context: BrowserContext, baseURL: string, club: Club, day: ShortDay) => signIn(context, baseURL, club, day.eventId);

/** What the club holds, for a claim that nothing (or something) was written. */
export const roundClosed = async (stageId: string) => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { closedAt: true } })).closedAt !== null;
export const statusOf = async (day: ShortDay) => (await prisma.event.findUniqueOrThrow({ where: { id: day.eventId }, select: { status: true } })).status;

/* ------------------------------------------------------- Score entry, the cards to be approved */

/** Score entry at a round, and the card there that lists what is to be approved. */
export async function openApproval(page: Page, stageId: string): Promise<Locator> {
  await page.goto(`/entry?round=${stageId}&bust=${Date.now()}`);
  const panel = page.locator(".card").filter({ has: page.locator(".card-title", { hasText: /^Approve this round$/ }) }).last();
  await expect(panel, "Score entry draws no list of the round's cards to approve").toBeVisible({ timeout: 30_000 });
  return panel;
}

/** One player's row in either group of that list. */
export const rowOf = (panel: Locator, name: string): Locator => panel.locator("div").filter({ hasText: name }).last();

/** The folded group of approved cards, opened. */
export async function openApproved(panel: Locator, howMany: number): Promise<Locator> {
  const line = panel.locator("summary").filter({ hasText: `Approved (${howMany})` });
  await expect(line, "the approved cards are not counted").toBeVisible({ timeout: 20_000 });
  await line.click();
  const group = panel.locator("details[open]");
  await expect(group, "the approved cards did not open").toBeVisible();
  return group;
}

/** The names in a group, top to bottom, of those given. */
export async function orderIn(group: Locator, names: string[]): Promise<string[]> {
  const text = await group.innerText();
  return names.filter((n) => text.includes(n)).sort((a, b) => text.indexOf(a) - text.indexOf(b));
}

/** The cost said under any name on the list: none of them is what a round with nothing to lose reads. */
export const costs = (panel: Locator): Locator => panel.getByText(/no score, so/);

/* ------------------------------------------------------- closing a round */

/** Rounds & formats, at this round: its tick, and the question beside it. */
export async function roundTick(page: Page, stageId: string): Promise<{ tick: Locator; ask: Locator }> {
  await gotoStages(page);
  const card = await openRound(page, stageId);
  const tick = card.getByRole("checkbox", { name: /^This round is finished/ });
  await expect(tick, "the round has no tick to finish it").toBeVisible({ timeout: 20_000 });
  await live(tick, "This round is finished");
  return { tick, ask: card.getByRole("group", { name: "Close the round anyway?" }) };
}

/** The question reads this, whole, and nothing else. */
export async function expectAsked(ask: Locator, words: string): Promise<void> {
  await expect(ask.locator("p"), "the question is not the signed words").toHaveText(words, { timeout: 20_000 });
}

/** How many times a name is said. */
export async function timesSaid(where: Locator, name: string): Promise<number> {
  return (await where.innerText()).split(name).length - 1;
}

/* ------------------------------------------------------- the organizer's leaderboard */

/** One figure off the organizer's board: the player's cell under this heading, "" while it is not drawn. */
export async function boardFigure(page: Page, name: string, heading: string): Promise<string> {
  try {
    const table = page.locator("table.table").first();
    const heads = await innerTextsOf(table.locator("thead th"));
    const at = heads.findIndex((h) => h.trim().toLowerCase() === heading.toLowerCase());
    if (at < 0) return "";
    return (await table.locator("tbody tr").filter({ hasText: name }).first().locator("td").nth(at).innerText({ timeout: 2_000 })).trim();
  } catch {
    return "";
  }
}
