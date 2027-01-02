import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * WHAT MUST HOLD WHICHEVER WAY THE QUESTION COMES OUT (QA, 2 Jan 2027, 95.2). The question itself, its doors and its sums
 * are in `a-pot-waits-on-a-players-money.audit.test.ts`; these are its controls, in a file of their own so that a list of
 * planted faults has a green to start from. The same rounds, the same reads (`a-pot-waits-rows.ts`).
 *
 *   1. The two rules find what they look for, on words and figures written here.
 *   2. With nothing waiting, the round is final, the ledger says nothing waits, and the pages print the whole of it. A
 *      casual round's row says provisional for good (nobody closes one), and its page never prints that word.
 *   3. With the match still out, the round is not called final and the page says nothing is settled yet.
 *
 * WORKED BY HAND, from the stakes, as in the question's file. Skins at $9 each, an $18 pot, nothing halved.
 *   All 18 played, Ann 10 skins and Bea 8: $1 a skin. Ann +$1.00, Bea -$1.00. With $10 on the match: Ann +$11.00.
 *   Closed after 15, Ann 10 skins and Bea 5: $18 over fifteen skins is $1.20. Ann $12.00 less $9: +$3.00. Bea -$3.00.
 *   After 12 holes Ann has won 7 and Bea 5: 2 up with 6 to play. What Ann has riding is her $9, in one game.
 *
 * TourneyHQ calculates and records money. It never moves it.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-pot-waits-on-a-players-money-controls.audit.test.ts
 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (f: unknown) => f }));
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ get: () => undefined })), headers: vi.fn(async () => new Map()) }));
vi.mock("@/lib/auth", () => ({ getSession: async () => null }));
// The pages are drawn as the screens draw them, and pressed by nobody.
vi.mock("@/app/actions/expenses", () => {
  const done = async () => ({ ok: true });
  return { addExpense: done, updateExpense: done, removeExpense: done, recordSettlement: done, removeSettlement: done };
});
vi.mock("@/app/actions/contests", () => ({ requestContestEntry: async () => ({ ok: true }) }));
vi.mock("@/app/actions/side-games", () => ({ requestSideGameEntry: async () => ({ ok: true }) }));
vi.mock("@/app/actions/skins", () => ({ requestSkinsEntry: async () => ({ ok: true }) }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/me/money",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/use-keeping-preview", () => ({ useKeepingPreview: () => (href: string) => href }));

import { PrismaClient } from "@prisma/client";
import { AFTER_12, ALL_18, calledFinalThenChanged, lastWordWithNoWait, potWaitsRows, readOf, type Figures } from "./a-pot-waits-rows";
import { moneyClub } from "./money-fixture";

const TAG = "zz-pot-waits-held";
const prisma = new PrismaClient();
const club = moneyClub(prisma, TAG);
const rows = potWaitsRows(prisma, club, TAG);
beforeAll(club.open, 60_000);
afterAll(async () => {
  try {
    await club.scrub();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

const LONG = 60_000;
const read = (over: Partial<Figures>): Figures => ({ final: true, provisional: false, potWaits: false, matches: [1, 1], yourTotalCents: 0, standing: {}, gamesWait: false, ...over });

describe("1. CONTROLS of the two rules, on words and figures written here", () => {
  it("a page: a result with no word of a wait is found, and the same result beside the wait is not", () => {
    expect(lastWordWithNoWait("The pots Every round is in, and no pot changed hands.")).toEqual(["no pot changed hands"]);
    expect(lastWordWithNoWait("You're up on this round +$10.00 Ann +$10.00 Bea \u2212$10.00")).toEqual(["You're up", "+$10.00", "+$10.00", "\u2212$10.00"]);
    expect(lastWordWithNoWait("You're square $0.00 A game with money in it is not final yet. What everybody owes can change until then.")).toEqual([]);
    expect(lastWordWithNoWait("The pots Nothing settled yet.")).toEqual([]);
    expect(readOf("Round 1 \u00b7 provisional until the round is closed +$1.00")).toEqual({ claims: ["+$1.00"], waits: ["provisional until the round is closed"] });
    expect(lastWordWithNoWait("The ledger Nothing recorded yet. $9.00 in")).toEqual([]);
  });

  it("the figures: a change after a round called final is found, and one after a round not called final is not", () => {
    const after = read({ yourTotalCents: 100, standing: { Ann: 100, Bea: -100 } });
    expect(calledFinalThenChanged(read({ gamesWait: true }), after)).toEqual([
      "Ann stood at 0 cents on a round called final (the ledger said a game waits), and stands at 100 now",
      "Bea stood at 0 cents on a round called final (the ledger said a game waits), and stands at -100 now",
      "Ann's total read 0 cents on a round called final (the ledger said a game waits), and reads 100 now",
    ]);
    expect(calledFinalThenChanged(read({ final: false, gamesWait: true }), after)).toEqual([]);
    expect(calledFinalThenChanged(read({ potWaits: true, gamesWait: true }), after), "the row said itself that its pot waits").toEqual([]);
    expect(calledFinalThenChanged(after, after)).toEqual([]);
  });
});

describe("2. with nothing waiting: final, and the whole of it on the page", () => {
  it("a casual match played to the 18th, skins alone: Ann +$1.00 in the figures and on all three pages", async () => {
    const r = await rows.casualMatch({ matchBet: false });
    await r.holesAre(ALL_18);
    expect(await rows.figures(r)).toEqual(read({ provisional: true, yourTotalCents: 100, standing: { Ann: 100, Bea: -100 } }));
    const { pots, money, ledger } = await rows.pages(r);
    expect(pots).toContain("You're up on this round +$1.00");
    expect(pots).toContain("Ann +$1.00");
    expect(readOf(pots).waits, pots).toEqual([]);
    expect(money).toContain("You're owed $1.00");
    expect(ledger).toContain("$1.00 over 1 handover");
  }, LONG);

  it("the same with $10 on the match: Ann +$11.00", async () => {
    const r = await rows.casualMatch({ matchBet: true });
    await r.holesAre(ALL_18);
    expect(await rows.figures(r)).toEqual(read({ provisional: true, yourTotalCents: 1100, standing: { Ann: 1100, Bea: -1100 } }));
    const { pots, money } = await rows.pages(r);
    expect(pots).toContain("You're up on this round +$11.00");
    expect(money).toContain("You're owed $11.00");
  }, LONG);

  it("a tournament's singles, closed after 15 holes: official, Ann +$3.00 at $1.20 a skin, and no page says provisional", async () => {
    const r = await rows.tournamentSingles({ signedOff: true });
    await r.close();
    expect(await rows.figures(r)).toEqual(read({ matches: [2, 2], yourTotalCents: 300, standing: { Ann: 300, Bea: -300 } }));
    const { pots, money, ledger } = await rows.pages(r);
    expect(pots).toContain("You're up over the whole tournament +$3.00");
    expect(readOf(pots).waits, pots).toEqual([]);
    expect(money).toContain("You're owed $3.00");
    expect(ledger).toContain("$3.00 over 1 handover");
  }, LONG);

  it("a tournament's singles with every hole in and the round not closed: Ann +$1.00, and the page says provisional until the close", async () => {
    const r = await rows.tournamentSingles({ signedOff: true });
    await r.holesAre(ALL_18);
    expect(await rows.figures(r)).toEqual(read({ provisional: true, matches: [2, 2], yourTotalCents: 100, standing: { Ann: 100, Bea: -100 } }));
    const { pots } = await rows.pages(r);
    expect(pots).toContain("You're up over the whole tournament +$1.00");
    expect(readOf(pots).waits, pots).toEqual(["provisional until the round is closed"]);
  }, LONG);
});

describe("3. with the match still out: not called final", () => {
  it("a casual match after 12 holes, Ann 2 up: no figure, her $9 in one game still to play, and nothing settled yet", async () => {
    const r = await rows.casualMatch({ matchBet: false, holes: AFTER_12 });
    expect(await rows.figures(r)).toEqual(read({ final: false, matches: [1, 0], gamesWait: true }));
    const { pots } = await rows.pages(r);
    expect(pots).toContain("in 1 game still to play");
    expect(pots).toContain("$9.00 in");
    expect(pots).toContain("Nothing settled yet");
    expect(readOf(pots).claims, pots).toEqual([]);
  }, LONG);

  /**
   * QA 96.5: the control of the thirteenth's cure. At 12 holes the round is not called final, so its row does not say a pot
   * waits under a round called final, and Money and the ledger, with no list, print what they always printed: no sentence that
   * a game is not final yet, and nobody "square so far" (UI/UX Lead, 2 Jan 2027: "At 12 holes nothing here changes").
   */
  it("CONTROL at 12 holes: Money and the ledger with no list do not say a pot waits under a final round, and nobody is square so far", async () => {
    const r = await rows.casualMatch({ matchBet: false, holes: AFTER_12 });
    expect((await rows.figures(r)).final, "fixture: the match is still out, so the round is not called final").toBe(false);
    const { money, ledger, moneyHasAList, ledgerHasAList } = await rows.pages(r);
    expect([moneyHasAList, ledgerHasAList], "fixture: nothing is owed or paid yet, so there is no list").toEqual([false, false]);
    for (const [page, words] of [["Money", money], ["the ledger", ledger]] as const) {
      expect(words, `${page} says a game is not final yet at 12 holes, with no list: ${words}`).not.toContain("is not final yet");
      expect(words, `${page} says "so far" at 12 holes: ${words}`).not.toContain("so far");
    }
  }, LONG);
});
