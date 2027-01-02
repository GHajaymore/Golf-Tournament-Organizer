import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * A ROUND WITH MATCHES IS CALLED FINAL WHEN EVERY MATCH IS OVER, WHILE ITS SKINS STILL WAIT FOR THE LAST HOLES. DOES A
 * PLAYER'S OWN MONEY, OR THE ORGANIZER'S, PRINT THAT AS THE LAST WORD? On real rows (QA, 2 Jan 2027, 95.2).
 *
 * A question, asked the way `a-settle-up-print-is-the-last-word.audit.test.ts` asks its own: read, let the thing that was
 * waiting happen, read again. No row here is written to come out one way, and none holds a cure. What must hold whichever
 * way these come out is in `a-pot-waits-on-a-players-money-controls.audit.test.ts`, so that file can be green on its own.
 *
 * WHAT IS READ
 *   the figures   the round's own row of `roundMoneyFor` (`final`, `standing`) and `yourTotalCents`, beside `moneyFor`'s
 *                 `gamesWait`. Rule: `calledFinalThenChanged`.
 *   the pages     `RoundMoney` as `/me/money` draws it, and `MoneyClient` and `OrganizerLedger`, from the views the pages
 *                 themselves read (`money-shown.ts`), drawn to their words. Rule: `lastWordWithNoWait`: a result ("You're
 *                 square", "You're up", "no pot changed hands", a signed figure) on a page with no word that a game waits.
 *                 `/me/money` puts `RoundMoney` under "More" where there is a ledger and no stake on a round still out:
 *                 the same component with the same view, so it is read once.
 *
 * WHICH OF THESE THE APP'S OWN DOORS MAKE (read from the code, 2 Jan 2027; nothing here was pressed)
 *   (a) A casual match with skins, won before the 18th, and the holes after it. As the note at the top of the settle-up
 *       file has it: `planMatch`, `saveSideGame` for the $10, `savePlayMatchCard` for each card. The card's sink refuses a
 *       closed round, a signed-off result and a dispute (`mayWriteMatch`, `services/match-membership.ts`); it does not ask
 *       whether the match is over, and nobody signs or closes a casual round. MADE.
 *   (b) A tournament's singles on gross cards with a skins game on the round. Match Play offers "Every stroke" (`formats.ts`,
 *       `SCORE_WORDS`); a skins game is refused only on a shared ball or one card a side (`perPlayerPotRefusal`). MADE.
 *       - not signed off, then 16 to 18: the players' own door takes them while the result is still pending. MADE.
 *       - signed off, then 16 to 18: the players' doors refuse a confirmed result (`SIGNED_OFF_MATCH_REFUSAL`). The desk's
 *         `saveMatchScorecard` (`actions/tournament.ts`) asks neither that nor the close in the lines I read; `forThisDraw`
 *         was not read. NOT MADE BY A PLAYER; THE DESK NOT ESTABLISHED.
 *       - not closed, then the close: `setRoundClosed`. MADE. A closed round has no hole to come, so the pot pays on the
 *         holes played (`skinsPotFor`).
 *       - closed, then 16 to 18: the players' doors refuse a closed round (`roundClosedRefusal`). The desk's door is
 *         PRESSED in the thirteenth row (QA 96.2): it is a committee's correction, and the row reads what the desk is told.
 *   (c) The field's own ticked pot on a tournament (QA 96.5): its stakes are in the organizer's hand, so the ledger has a
 *       list of its own. Asked in the last `describe`.
 *   NOT ASKED HERE: a match kept with no cards, and two who stop after 15 for good: the finish press's own files.
 *
 * WORKED BY HAND, from the stakes. Par 4 on every hole, everybody scratch, gross. Ann v Bea: holes 1 to 10 are won in turn,
 *   Ann the odd ones; Ann wins 11 to 15. After 15 she is 5 up with 3 to play: won 5 and 3.
 *   Skins, $9 each, an $18 pot, no hole halved, so nothing carries.
 *     After 15 holes: Ann 10 skins, Bea 5, and three holes to come. Nothing is decided.
 *     Bea wins 16, 17 and 18: Ann 10, Bea 8, eighteen skins, $1 a skin. Ann $10 less her $9: +$1.00. Bea $8 less $9: -$1.00.
 *     Closed after 15: the three holes are never played. Fifteen skins share $18: $1.20 a skin. Ann 10 x $1.20 = $12.00 less
 *       her $9: +$3.00. Bea 5 x $1.20 = $6.00 less $9: -$3.00.
 *   "The match" at $10 (the casual round only): Bea pays Ann $10.00. With the skins played out: Ann +$11.00.
 *
 * TourneyHQ calculates and records money. It never moves it.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-pot-waits-on-a-players-money.audit.test.ts
 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (f: unknown) => f }));
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ get: () => undefined })), headers: vi.fn(async () => new Map()) }));
// Nobody is signed in for the first twelve rows. The thirteenth is pressed by the desk.
const who = vi.hoisted(() => ({ session: null as Record<string, unknown> | null }));
vi.mock("@/lib/auth", () => ({ getSession: async () => who.session, setActiveEvent: async () => {} }));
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
import { saveMatchScorecard } from "@/app/actions/tournament";
import { ALL_18, calledFinalThenChanged, lastWordWithNoWait, potWaitsRows, type Figures, type PotRound } from "./a-pot-waits-rows";
import { moneyClub } from "./money-fixture";

const TAG = "zz-pot-waits-asked";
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

/** CONTROL for every row: at the first read every match is over, and the ledger says a game of the round waits. */
async function theSkinsReallyWait(r: PotRound, matches: number): Promise<Figures> {
  const before = await rows.figures(r);
  expect(before.matches, "fixture: every match of the round is over").toEqual([matches, matches]);
  expect(before.gamesWait, "fixture: the skins wait for 16, 17 and 18").toBe(true);
  expect([before.final, before.potWaits], "the round is called final and its row does not say that its pot waits").toEqual([true, true]);
  return before;
}

/** CONTROL for a row that ends with every hole in: the figures are the ones worked by hand, and nothing waits. */
async function thenReads(r: PotRound, standing: Record<string, number>): Promise<Figures> {
  const after = await rows.figures(r);
  expect([after.gamesWait, after.standing, after.yourTotalCents], "fixture: what was waiting has happened, by hand").toEqual([false, standing, standing.Ann]);
  return after;
}

describe("(a) a casual match with skins, won 5 and 3: the figures, before and after holes 16 to 18", () => {
  it("skins alone: is any figure of a round called final changed by the three holes?", async () => {
    const r = await rows.casualMatch({ matchBet: false });
    const before = await theSkinsReallyWait(r, 1);
    await r.holesAre(ALL_18);
    const after = await thenReads(r, { Ann: 100, Bea: -100 });
    expect(calledFinalThenChanged(before, after)).toEqual([]);
  }, LONG);

  it("with $10 on the match: is any figure of a round called final changed by the three holes?", async () => {
    const r = await rows.casualMatch({ matchBet: true });
    const before = await theSkinsReallyWait(r, 1);
    await r.holesAre(ALL_18);
    const after = await thenReads(r, { Ann: 1100, Bea: -1100 });
    expect(calledFinalThenChanged(before, after)).toEqual([]);
  }, LONG);
});

describe("(a) the same casual match, drawn while the skins wait: the words on the page", () => {
  it("skins alone, the pots as /me/money draws them: is a result printed with no word that a game waits?", async () => {
    const r = await rows.casualMatch({ matchBet: false });
    await theSkinsReallyWait(r, 1);
    const { pots } = await rows.pages(r);
    expect(lastWordWithNoWait(pots), pots).toEqual([]);
  }, LONG);

  it("with $10 on the match, the pots as /me/money draws them: is a result printed with no word that a game waits?", async () => {
    const r = await rows.casualMatch({ matchBet: true });
    await theSkinsReallyWait(r, 1);
    const { pots } = await rows.pages(r);
    expect(lastWordWithNoWait(pots), pots).toEqual([]);
  }, LONG);

  it("skins alone, the player's Money with no list yet: is a result printed with no word that a game waits?", async () => {
    const r = await rows.casualMatch({ matchBet: false });
    await theSkinsReallyWait(r, 1);
    const { money, moneyHasAList } = await rows.pages(r);
    expect(moneyHasAList, "fixture: nothing is owed or paid yet, so there is no list").toBe(false);
    expect(lastWordWithNoWait(money), money).toEqual([]);
  }, LONG);

  it("skins alone, the organizer's ledger with no list yet: is a result printed with no word that a game waits?", async () => {
    const r = await rows.casualMatch({ matchBet: false });
    await theSkinsReallyWait(r, 1);
    const { ledger, ledgerHasAList } = await rows.pages(r);
    expect(ledgerHasAList, "fixture: nothing is owed or paid yet, so there is no list").toBe(false);
    expect(lastWordWithNoWait(ledger), ledger).toEqual([]);
  }, LONG);
});

describe("(b) a tournament's singles on gross cards, skins in, both matches won 5 and 3, the round not closed: the figures", () => {
  it("results not signed off yet: is any figure of a round called final changed by holes 16 to 18?", async () => {
    const r = await rows.tournamentSingles({ signedOff: false });
    const before = await theSkinsReallyWait(r, 2);
    await r.holesAre(ALL_18);
    const after = await thenReads(r, { Ann: 100, Bea: -100 });
    expect(calledFinalThenChanged(before, after)).toEqual([]);
  }, LONG);

  it("results signed off: is any figure of a round called final changed by holes 16 to 18?", async () => {
    const r = await rows.tournamentSingles({ signedOff: true });
    const before = await theSkinsReallyWait(r, 2);
    await r.holesAre(ALL_18);
    const after = await thenReads(r, { Ann: 100, Bea: -100 });
    expect(calledFinalThenChanged(before, after)).toEqual([]);
  }, LONG);

  it("results signed off, and the round is then closed with 16 to 18 never played: is any figure of a round called final changed by the close?", async () => {
    const r = await rows.tournamentSingles({ signedOff: true });
    const before = await theSkinsReallyWait(r, 2);
    await r.close();
    const after = await thenReads(r, { Ann: 300, Bea: -300 });
    expect(calledFinalThenChanged(before, after)).toEqual([]);
  }, LONG);
});

describe("(b) the same singles, drawn while the skins wait and the round is not closed: the words on the page", () => {
  it("the pots as /me/money draws them: is a result printed with no word that a game waits?", async () => {
    const r = await rows.tournamentSingles({ signedOff: true });
    await theSkinsReallyWait(r, 2);
    const { pots } = await rows.pages(r);
    expect(lastWordWithNoWait(pots), pots).toEqual([]);
  }, LONG);

  it("the player's Money with no list yet: is a result printed with no word that a game waits?", async () => {
    const r = await rows.tournamentSingles({ signedOff: true });
    await theSkinsReallyWait(r, 2);
    const { money, moneyHasAList } = await rows.pages(r);
    expect(moneyHasAList, "fixture: nothing is owed or paid yet, so there is no list").toBe(false);
    expect(lastWordWithNoWait(money), money).toEqual([]);
  }, LONG);

  it("the organizer's ledger with no list yet: is a result printed with no word that a game waits?", async () => {
    const r = await rows.tournamentSingles({ signedOff: true });
    await theSkinsReallyWait(r, 2);
    const { ledger, ledgerHasAList } = await rows.pages(r);
    expect(ledgerHasAList, "fixture: nothing is owed or paid yet, so there is no list").toBe(false);
    expect(lastWordWithNoWait(ledger), ledger).toEqual([]);
  }, LONG);
});

/**
 * THE THIRTEENTH, THROUGH THE DESK'S OWN DOOR (QA 96.2; rewritten 2 Jan 2027). No player's door takes a hole on a closed
 * round. The desk's does: `saveMatchScorecard`, pressed here as the organizer, once for each side's card. That is a
 * committee's correction of a card, and the figure moves because the card moved: the first figure was right for the cards
 * it had, so a changed figure is NOT this row's finding. What the row asks is the cell of the grid nobody read: WHAT THE DESK
 * IS TOLD when a closed round's pot moves under its press. Told nothing, the money of a round printed as official changed
 * with no word to the one who changed it (QA graded that MODERATE if so).
 *
 * By hand: closed after 15, Ann 10 skins and Bea 5 of fifteen, $1.20 a skin: Ann +$3.00. With Bea's 3s on 16, 17 and 18
 * entered against Ann's 4s: Ann 10, Bea 8 of eighteen, $1.00 a skin: Ann $10.00 less $9.00 is +$1.00, Bea -$1.00.
 */
describe("(b) the round closed after 15 holes, and the desk then enters holes 16 to 18 on both cards", () => {
  const told: string[] = [];
  let wasPressed = false;
  it("the cards are taken, the closed round's pot moves with them from +$3.00 to +$1.00, and nothing waits", async () => {
    const r = await rows.tournamentSingles({ signedOff: true });
    await r.close();
    const before = await rows.figures(r);
    expect([before.final, before.provisional, before.gamesWait, before.standing], "fixture: closed, official, nothing waits, $1.20 a skin").toEqual([true, false, false, { Ann: 300, Bea: -300 }]);

    const match = await prisma.match.findFirstOrThrow({ where: { stageId: r.stageId, playerAId: r.e.id.Ann }, select: { id: true } });
    who.session = { eventId: r.e.eventId, email: `${TAG}.desk@example.invalid`, name: "zz Rowan", role: "admin", viewRole: "admin" };
    try {
      for (const slot of ["A", "B"] as const) {
        const answer = await saveMatchScorecard(match.id, slot, [...ALL_18].map((won) => (won === slot ? 3 : 4)));
        expect(answer, `the desk's door did not take side ${slot}'s card on the closed round`).toMatchObject({ ok: true });
        if (answer.ok && "said" in answer && answer.said) told.push(answer.said);
      }
    } finally {
      who.session = null;
    }
    const stored = await prisma.matchScorecard.findMany({ where: { matchId: match.id }, select: { slot: true, strokes: true }, orderBy: { slot: "asc" } });
    expect(stored.map((card) => (JSON.parse(card.strokes) as (number | null)[]).slice(15)), "holes 16 to 18 are not on the cards the desk saved").toEqual([[4, 4, 4], [3, 3, 3]]);

    const after = await rows.figures(r);
    expect(after.standing, "the card moved and the pot did not move with it: 18.00 over 18 skins, Ann 10 and Bea 8").toEqual({ Ann: 100, Bea: -100 });
    expect(after.gamesWait, "every hole is in on a closed round, and a game waits").toBe(false);
    wasPressed = true;
  }, LONG);

  // KNOWN LIMIT (QA 99.1, the change of Fri 29 Jan 2027, which takes `.fails` off): red is what is expected until then. CONTROL: the row above really pressed.
  it.fails("KNOWN LIMIT: the desk is told that its press moved the money of a closed round", () => {
    if (!wasPressed) return;
    expect(told.join(" "), "THE DESK IS TOLD NOTHING: its press moved the money of a closed round from +$3.00 to +$1.00 and the answer says no word of it").not.toBe("");
  }, LONG);
});

/**
 * (c) THE FIELD'S OWN TICKED POT ON A TOURNAMENT (QA 96.5). The same singles, and the skins are the field's pot with Ann's and
 * Bea's stakes ticked as paid in: the organizer holds them, so the ledger has a list of its own while the pot waits. The
 * rule of a page is the same: no result printed with no word that a game waits. Closed after 15, by hand as above: +$3.00.
 */
describe("(c) a tournament's singles with the field's own ticked skins pot, both matches won 5 and 3", () => {
  it("while the pot waits: do the pots, Money or the ledger print a result with no word that a game waits?", async () => {
    const r = await rows.tournamentSingles({ signedOff: true, field: true });
    await theSkinsReallyWait(r, 2);
    const { pots, money, ledger } = await rows.pages(r);
    expect({ pots: lastWordWithNoWait(pots), money: lastWordWithNoWait(money), ledger: lastWordWithNoWait(ledger) }, `${pots} | ${money} | ${ledger}`).toEqual({ pots: [], money: [], ledger: [] });
  }, LONG);

  it("CONTROL: closed after 15 with 16 to 18 never played, the field's pot pays Ann +$3.00 at $1.20 a skin and nothing waits", async () => {
    const r = await rows.tournamentSingles({ signedOff: true, field: true });
    await theSkinsReallyWait(r, 2);
    await r.close();
    await thenReads(r, { Ann: 300, Bea: -300 });
  }, LONG);
});
