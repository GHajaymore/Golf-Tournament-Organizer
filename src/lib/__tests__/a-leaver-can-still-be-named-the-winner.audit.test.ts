import "dotenv/config";
import { isValidElement, type ReactElement } from "react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * SOMEBODY WHO HAS LEFT CAN STILL BE NAMED A CONTEST'S WINNER, AND STILL BE TAKEN OFF IT (slot 17; the Golf Product Lead's fifth sheet of
 * 24 Dec 2026, 3.2; CX-18 and CX-19). Hard cases written before the build by the Test Engineer, not the builder. RED today, by reading.
 *
 * FROM THE PAGE TO THE CLUB, as slot 13b's `a-leaver-has-a-box-in-every-pot` does it for the pot: Prizes & side games is asked for its page
 * over real rows, the very card it draws is pressed, what the card sent is given to the real door, and the page is read again. So these
 * rows know nothing of how the card is told of her, and go red if the page forgets to say. The card alone, with the chip of somebody
 * disqualified, is `a-refused-winner-is-said-beside-the-winner-names.test.tsx`.
 *
 *   npx vitest run --config vitest.audit.config.ts a-leaver-can-still-be-named-the-winner
 */
const jar = vi.hoisted(() => new Map<string, string>());
/** What the card sent, kept instead of stored: it is mounted in a stand-in document, and the club is not asked from inside it. */
const card = vi.hoisted(() => ({ sent: [] as unknown[][] }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: <T,>(fn: T) => fn }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/prizes",
}));
// Who is looking is the secretary's own sign-in, and no redesigned screen is shown. Nothing else of the page is mocked.
vi.mock("@/lib/page-helpers", async (original) => ({
  ...(await original<object>()),
  requireScreen: async () => (await import("@/lib/auth")).getSession(),
}));
vi.mock("@/lib/services/screens-shown", async (original) => ({
  ...(await original<object>()),
  screensShownFor: async () => new Set(),
  keepingPreview: async (path: string) => path,
}));
vi.mock("@/app/actions/contests", async (original) => ({
  ...(await original<object>()),
  setContestWinners: async (...args: unknown[]) => {
    card.sent.push(args);
    return { ok: true };
  },
}));

import PrizesPage from "@/app/(app)/prizes/page";
import { createSession, setActiveEvent } from "@/lib/auth";
import { moneyClub } from "./money-fixture";
import { act, pressable, type Pressable } from "./pressable";
import { leftChip } from "./who-was-shown-as-the-winner";

/** The door itself. */
const { setContestWinners } = (await vi.importActual<object>("@/app/actions/contests")) as {
  setContestWinners: (...args: unknown[]) => Promise<{ ok: boolean; error?: string }>;
};

const prisma = new PrismaClient();
const MARK = "zz-leaver-wins";
const club = moneyClub(prisma, MARK);
const noUsers = () => prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });

beforeAll(async () => {
  await club.open();
  await noUsers();
}, 60_000);
beforeEach(() => void card.sent.splice(0));
afterAll(async () => {
  try {
    await club.scrub();
    await noUsers();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

/** A round with a contest at $10 a head: Lettice is in and paid, and Perpetua has withdrawn, leaving in it what `hers` says. */
async function perpetuaHasLeft(hers: { confirmed: boolean; won: boolean }) {
  const e = await club.event();
  const stageId = await e.stage();
  const Perpetua = await e.player("Perpetua", { seed: 5, status: "withdrawn" });
  const Lettice = await e.player("Lettice", { seed: 6 });
  const { id: contest } = await prisma.contest.create({
    data: {
      eventId: e.eventId, stageId, kind: "closest-pin", name: "zz nearest the pin", hole: 7, buyInCents: 1000, entryMode: "opt-in",
      entrants: { create: [{ playerId: Lettice, confirmed: true }, { playerId: Perpetua, ...hers }] },
    },
    select: { id: true },
  });
  const email = `${MARK}.secretary@example.invalid`;
  const user = await prisma.user.upsert({
    where: { email }, update: {}, create: { email, name: `${MARK} secretary`, password: "x:unusable", emailVerifiedAt: new Date() }, select: { id: true },
  });
  await prisma.account.create({ data: { eventId: e.eventId, email, name: `${MARK} secretary`, role: "admin" } });
  jar.clear();
  await createSession(user.id);
  await setActiveEvent(e.eventId);
  return {
    stageId, Perpetua, Lettice,
    winners: async () => (await prisma.contestEntry.findMany({ where: { contestId: contest, won: true }, select: { playerId: true } })).map((r) => r.playerId),
  };
}

type Part = ReactElement<Record<string, unknown>>;
/** Every part of a page as it was handed over, whatever they are nested in. None of them is drawn yet. */
function partsOf(node: unknown): Part[] {
  if (Array.isArray(node)) return node.flatMap((n) => partsOf(n));
  if (!isValidElement(node)) return [];
  const part = node as unknown as Part;
  return [part, ...Object.values(part.props).flatMap((value) => partsOf(value))];
}
async function contestsCard(stageId: string): Promise<Part> {
  const cards = partsOf(await PrizesPage({ searchParams: Promise.resolve({ round: stageId }) })).filter((p) => "sideGames" in p.props && "contests" in p.props);
  if (cards.length !== 1) throw new Error(`STAGING: ${cards.length} contest cards on the page`);
  return cards[0];
}
/** On the page as it is now: every chip that reads exactly this, and whether it is on. `go` presses one. */
async function chipsOnThePage(stageId: string, says: string, go?: (chip: Pressable, press: (n: Pressable) => void) => void): Promise<boolean[]> {
  const on = await pressable(await contestsCard(stageId));
  try {
    const chips = on.box.all().filter((n) => n.nodeName === "BUTTON" && n.getAttribute("aria-pressed") !== null && n.textContent.trim() === says);
    const lit = chips.map((n) => n.getAttribute("aria-pressed") === "true");
    if (go && chips.length > 0) {
      go(chips[0], (n) => on.press(n));
      await act(async () => {
        await new Promise((done) => setTimeout(done, 0));
      });
    }
    return lit;
  } finally {
    on.close(); // the stand-in document is put away before the club is asked anything
  }
}
const HERS = leftChip(`${MARK} Perpetua`);

describe("a winner's chip for somebody who has left, on Prizes & side games", () => {
  it("CX-18 Perpetua paid, hit the closest ball and went home hurt: her chip is there, and pressing it names her", async () => {
    const d = await perpetuaHasLeft({ confirmed: true, won: false });
    expect(await chipsOnThePage(d.stageId, HERS, (chip, press) => press(chip)), "nobody can name her").toEqual([false]);
    expect(card.sent, "the chip was pressed and sent nothing").toHaveLength(1);
    expect(await setContestWinners(...card.sent[0])).toMatchObject({ ok: true });
    expect(await d.winners()).toEqual([d.Perpetua]);
    expect(await chipsOnThePage(d.stageId, HERS)).toEqual([true]);
  });

  it("CX-19 she holds the prize and has no stake in it: her chip is there; pressed off, she is off and it goes", async () => {
    const d = await perpetuaHasLeft({ confirmed: false, won: true });
    expect(await chipsOnThePage(d.stageId, HERS, (chip, press) => press(chip)), "she cannot be taken off").toEqual([true]);
    expect(card.sent, "the chip was pressed and sent nothing").toHaveLength(1);
    expect(await setContestWinners(...card.sent[0])).toMatchObject({ ok: true });
    expect(await d.winners()).toEqual([]);
    expect(await chipsOnThePage(d.stageId, HERS)).toEqual([]);
    expect(await chipsOnThePage(d.stageId, `${MARK} Lettice`), "CONTROL: in the pot, and among the winners to press").toEqual([true, false]);
  });
});
