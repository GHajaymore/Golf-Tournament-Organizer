import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * TWO WHO STOP AFTER 15: ONCE THE ROUND IS CLOSED, THE SKINS ARE PAID ON THE HOLES THAT WERE PLAYED. On real rows (QA, 2 Jan
 * 2027, 96.3, part 1: "the server half Golf relies on").
 *
 * The question this file answers is only the server's: IF a casual round is closed, is the money right and does anything
 * still wait? Whether anybody is OFFERED the press that closes one is the browser's question
 * (`e2e/a-casual-round-stopped-early-can-be-finished.spec.ts`). The round is closed here the way
 * `a-pot-waits-rows.ts` closes one: `Stage.closedAt` written, which is the mark `setRoundClosed` leaves. The action itself
 * is not called (its gate reads a session, and its question, `roundCloseCheck`, is the browser walk's to meet).
 *
 * THE ROUND (`a-pot-waits-rows.ts`, `casualMatch`): Ann v Bea, a casual match kept on gross cards, par 4 on every hole, both
 * scratch. Holes 1 to 10 are won in turn, Ann the odd ones; Ann wins 11 to 15. She is 5 up with 3 to play: won 5 and 3. Nobody
 * plays 16, 17 or 18. Skins at a $9 stake each, gross, the round's own pot.
 *
 * WORKED BY HAND, from the rules of skins and the stakes, not from the code:
 *   A skin is a hole won outright. No hole was halved, so nothing carries: fifteen holes, fifteen skins. Ann won the five odd
 *   holes of 1 to 10 and then 11 to 15: 5 + 5 = 10 skins. Bea won the five even holes: 5 skins. 10 + 5 = 15.
 *   The pot is the stakes: 2 x $9.00 = $18.00. It is shared by the skins WON, not by the holes of the course: a hole nobody
 *   played is no skin (the ruling of 6 Dec 2026 in `docs/claude/money.md`).
 *     a skin is worth  $18.00 / 15 = $1.20
 *     Ann   10 x $1.20 = $12.00, less her $9.00 stake:  +$3.00
 *     Bea    5 x $1.20 =  $6.00, less her $9.00 stake:  -$3.00      (+3.00 - 3.00 = 0: money only changes hands)
 *   With $10 on the match as well: Bea pays Ann $10.00 for the match. Ann +$13.00, Bea -$13.00.
 *   The other route to the same figure, as a check: Bea put in $9.00 and takes out a third of the pot (5 of 15), $6.00, so she
 *   is $3.00 down, and the only other player is Ann.
 *   WHAT IT IS NOT: $18.00 / 18 holes = $1.00 a skin would give Ann $10.00, +$1.00, and leave $3.00 of the pot with nobody.
 *   That +$1.00 is the right figure only for the round played out with Bea winning 16, 17 and 18 (10 skins to 8).
 *
 * BEFORE THE CLOSE nothing is decided: three holes could still be played, so no figure of the skins is anybody's. The row
 * asks only that: the ledger says a game waits, nobody has a figure, and no page prints one. What the pages print INSTEAD
 * while it waits is the thirteenth fault's question (`a-pot-waits-on-a-players-money.audit.test.ts`), and is not asked here.
 *
 * TourneyHQ calculates and records money. It never moves it.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-casual-round-stopped-early-pays-its-skins-at-the-close.audit.test.ts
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
import { AFTER_15, potWaitsRows, readOf, type PotRound } from "./a-pot-waits-rows";
import { moneyClub } from "./money-fixture";

const TAG = "zz-stopped-after-15";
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
/** A figure with its sign, as the pages print one: "+$3.00", "−$3.00". */
const A_SIGNED_FIGURE = /[+\u2212-]\$\d+\.\d\d/g;
const MINUS = "\u2212";
/** Whoever stands at something: a player at nothing may be in a round's standing or left out of it, and either is no figure. */
const notAtNothing = (standing: Record<string, number>): Record<string, number> => Object.fromEntries(Object.entries(standing).filter(([, cents]) => cents !== 0));

/** FIXTURE, asked in every row: the cards are the ones the sums above were worked from. 10 holes to Ann, 5 to Bea, 3 unplayed. */
function theCardsAreTheOnesWorked(): void {
  const won = (side: string) => [...AFTER_15].filter((hole) => hole === side).length;
  expect([won("A"), won("B"), won(".")], "fixture: 10 skins to Ann, 5 to Bea, three holes nobody played").toEqual([10, 5, 3]);
  expect(AFTER_15.slice(15), "fixture: the three holes nobody played are 16, 17 and 18").toBe("...");
}

/** The state before the close, which every row starts from: the match is over, and the skins wait. */
async function stoppedAfter15(r: PotRound): Promise<void> {
  theCardsAreTheOnesWorked();
  const before = await rows.figures(r);
  expect(before.matches, "fixture: the one match of the round is over (won 5 and 3)").toEqual([1, 1]);
  expect(before.gamesWait, "before the close the ledger does not say that a game of the round waits").toBe(true);
}

describe("a casual match with $9 skins, stopped after 15 holes with the skins 10 to 5", () => {
  it("before the close: the skins wait, nobody has a figure from them, and no page prints one", async () => {
    const r = await rows.casualMatch({ matchBet: false });
    await stoppedAfter15(r);
    const before = await rows.figures(r);
    expect(notAtNothing(before.standing), "a figure of the skins was given while three holes could still be played").toEqual({});
    expect(before.yourTotalCents, "Ann's total holds skins money while three holes could still be played").toBe(0);
    const { pots, money, moneyHasAList, ledgerHasAList } = await rows.pages(r);
    expect(pots.match(A_SIGNED_FIGURE), pots).toBeNull();
    expect(money, money).not.toContain("You're owed");
    expect(money, money).not.toContain("$3.00");
    expect([moneyHasAList, ledgerHasAList], "a handover is listed while three holes could still be played").toEqual([false, false]);
  }, LONG);

  it("closed as setRoundClosed leaves it: Ann +$3.00, Bea -$3.00 at $1.20 a skin, and nothing waits", async () => {
    const r = await rows.casualMatch({ matchBet: false });
    await stoppedAfter15(r);
    await r.close();
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: r.stageId }, select: { closedAt: true } })).closedAt, "fixture: the round is closed").not.toBeNull();

    const after = await rows.figures(r);
    expect(after.gamesWait, "the round is closed, no hole is to come, and the ledger still says a game waits").toBe(false);
    expect(after.final, "the round is closed with its match over, and its row is not final").toBe(true);
    expect(after.standing, "18.00 over 15 skins is 1.20: Ann 10 x 1.20 less 9.00, Bea 5 x 1.20 less 9.00").toEqual({ Ann: 300, Bea: -300 });
    expect(after.yourTotalCents, "Ann's own total").toBe(300);
    expect(after.standing.Ann + after.standing.Bea, "money only changes hands").toBe(0);

    const { pots, money, ledger } = await rows.pages(r);
    expect(pots, pots).toContain("You're up on this round +$3.00");
    expect(pots, pots).toContain("Ann +$3.00");
    expect(pots, pots).toContain(`Bea ${MINUS}$3.00`);
    expect(readOf(pots).waits, `the pots still say something waits: ${pots}`).toEqual([]);
    expect(money, money).toContain("You're owed $3.00");
    expect(readOf(money).waits, `Money still says something waits: ${money}`).toEqual([]);
    expect(ledger, ledger).toContain("$3.00 over 1 handover");
    expect(readOf(ledger).waits, `the ledger still says something waits: ${ledger}`).toEqual([]);
    // Not the figure of a pot shared over the eighteen holes of the course.
    expect(pots, "the pot was shared over holes nobody played").not.toContain("+$1.00");
  }, LONG);

  it("the same with $10 on the match, closed: Ann +$13.00, Bea -$13.00", async () => {
    const r = await rows.casualMatch({ matchBet: true });
    await stoppedAfter15(r);
    await r.close();
    const after = await rows.figures(r);
    expect(after.gamesWait, "the round is closed and the ledger still says a game waits").toBe(false);
    expect(after.standing, "3.00 of skins and 10.00 for the match").toEqual({ Ann: 1300, Bea: -1300 });
    expect(after.yourTotalCents, "Ann's own total").toBe(1300);
    const { pots, money } = await rows.pages(r);
    expect(pots, pots).toContain("You're up on this round +$13.00");
    expect(readOf(pots).waits, `the pots still say something waits: ${pots}`).toEqual([]);
    expect(money, money).toContain("You're owed $13.00");
  }, LONG);

  it("closed and then opened again: the skins wait again, and the $3.00 is nobody's", async () => {
    const r = await rows.casualMatch({ matchBet: false });
    await stoppedAfter15(r);
    await r.close();
    expect((await rows.figures(r)).standing, "fixture: the close paid the skins").toEqual({ Ann: 300, Bea: -300 });
    // As unticking "This round is finished" leaves it.
    await prisma.stage.update({ where: { id: r.stageId }, data: { closedAt: null } });
    const opened = await rows.figures(r);
    expect(opened.gamesWait, "the round is open again with three holes to come, and the ledger does not say a game waits").toBe(true);
    expect(notAtNothing(opened.standing), "the figure of the close is still given on a round that is open again").toEqual({});
    expect(opened.yourTotalCents, "Ann's total still holds the $3.00 of a close that was taken back").toBe(0);
    const { pots, moneyHasAList } = await rows.pages(r);
    expect(pots.match(A_SIGNED_FIGURE), pots).toBeNull();
    expect(moneyHasAList, "a handover is still listed on a round that is open again").toBe(false);
  }, LONG);
});
