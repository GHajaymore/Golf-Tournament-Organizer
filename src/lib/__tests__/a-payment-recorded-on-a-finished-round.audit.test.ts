import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * A PAYMENT RECORDED ON A FINISHED CASUAL ROUND, AND THE FINISH THEN TAKEN BACK: THE TREASURER'S SIX STEPS, on real rows and
 * through the app's own doors (Treasurer, 2 Jan 2027; design of 2 Jan 2027, cure 2, step 5). Written before the build.
 *
 * THE FIRST HARD CASE IS HERE (Treasurer: "not proved by a run"): after the untick, is a casual round's pot among the games
 * that wait? Everything in step 3 hangs on it: a payment already recorded runs back as a line, and that line waits, with no
 * press, only if the pot it was paid for is counted as a game that is not final.
 *
 * THE ROUND: Ann v Bea, a casual match on gross stroke cards, $9.00 skins each, no bet on the match. Par 4, both scratch.
 * Holes 1 to 10 won in turn, Ann the odd ones; Ann wins 11 to 15: won 5 and 3. Nobody scores 16, 17 or 18. Ann set it up.
 * THE DOORS: the tick and the untick are `setRoundClosed`, as the host. A payment is `recordSettlement`, pressed by whoever
 * paid it. Holes 16 to 18 in step 4 are written to the cards' table, as the fixture's first holes are.
 * THE TWO SCREENS: the round's own money card, as its screen is handed it (`casualMoney`); and the settle-up that Money and
 * the organizer's ledger are handed (`moneyFor`), with Ann's and Bea's Money and the ledger drawn to their words.
 *
 * EVERY SUM BY HAND, from the stakes and the skins. "Ann paid" is read as the Treasurer read it: the $3.00 owed to Ann is
 * recorded as paid, Bea to Ann.
 *
 *   0. Open after 15, skins 10 to 5.   Pot 2 x 9.00 = 18.00. Nothing is final: three holes could still be played.
 *        the card: no handover, not "Everyone's square", the sentence that a game waits.   settle-up: no line, a game waits.
 *   1. Finished.   Fifteen skins: 18.00 / 15 = 1.20.  Ann 10 x 1.20 = 12.00 - 9.00 = +3.00.  Bea 5 x 1.20 = 6.00 - 9.00 = -3.00.
 *        the card: "Bea pays Ann $3.00".   settle-up: Bea > Ann 3.00, asked in full. Ann is owed 3.00, Bea owes 3.00.
 *   2. Bea's 3.00 recorded.   3.00 - 3.00 = 0.
 *        the card: "Everyone's square."   settle-up: no line; one payment in the record.
 *   3. Unticked.   The skins count as nothing while they wait. Bea has paid 3.00 against nothing, so the line runs back:
 *        Ann > Bea 3.00. Ann holds 3.00 of Bea's. What waits is the lesser of the line and what is held: min(3.00, 3.00) =
 *        3.00. Asked now: 3.00 - 3.00 = 0.00.
 *        the card: the sentence again, no handover, not square.   settle-up: Ann > Bea 3.00, all of it waiting, no press:
 *        a press on it is refused in words and nothing is recorded. Ann stands at -3.00 with 3.00 waiting, Bea at +3.00.
 *        Ann reads "Bea has paid you $3.00 ... Nothing to hand back now." and her figure "$3.00 waits for a game"; Bea reads
 *        "You have paid Ann $3.00 ... It is counted when the game is final."; the ledger says the line "Waits for a game
 *        that is not final yet."
 *   3b. Ticked again on the same cards.   +3.00 and -3.00 again, 3.00 paid: 0.
 *        the card: "Everyone's square."   settle-up: no line. The payment row is the one row it was: same id, same cents.
 *   4. Instead: 16 to 18 are played and Bea wins all three. Every hole is in, so the round finishes itself.
 *        Skins 10 to 8 of eighteen: 18.00 / 18 = 1.00.  Ann 10.00 - 9.00 = +1.00.  Bea 8.00 - 9.00 = -1.00.
 *        Bea has paid 3.00 and owes 1.00: Ann hands back 3.00 - 1.00 = 2.00.
 *        the card: "Ann pays Bea $2.00".   settle-up: Ann > Bea 2.00, asked in full with its press. Nothing waits.
 *   5. Ann's 2.00 recorded.   Bea: out 3.00, in 2.00 = -1.00, which is what she lost. Ann: in 3.00, out 2.00 = +1.00. Sum 0.
 *        the card: "Everyone's square."   settle-up: no line. Two payments in the record, 3.00 and 2.00; neither is removed.
 *
 * NOT ASSERTED: "$9.00 each" on the card at step 0 (the Treasurer's table has it; no ruling says which line prints it).
 *
 * TourneyHQ calculates and records money. It never moves it.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-payment-recorded-on-a-finished-round.audit.test.ts
 */
const who = vi.hoisted(() => ({
  session: null as Record<string, unknown> | null,
  play: null as { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null,
}));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (f: unknown) => f }));
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ get: () => undefined })), headers: vi.fn(async () => new Map()) }));
vi.mock("@/lib/auth", () => ({ getSession: async () => who.session, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => who.play, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/me/money",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/use-keeping-preview", () => ({ useKeepingPreview: () => (href: string) => href }));

import { PrismaClient } from "@prisma/client";
import { stillToSettle } from "@/lib/domain/money-layout";
import { LINE_WAITS } from "@/lib/domain/settle-waits";
import { finishPressRows, type FinishRound } from "./a-finish-press-rows";
import { potWaitsRows } from "./a-pot-waits-rows";
import { moneyClub } from "./money-fixture";

const TAG = "zz-paid-then-unticked";
const prisma = new PrismaClient();
const club = moneyClub(prisma, TAG);
const rows = finishPressRows(prisma, club, TAG, {
  signIn: (session) => {
    who.session = session;
  },
  onCode: (play) => {
    who.play = play;
  },
});
const drawn = potWaitsRows(prisma, club, TAG);
beforeAll(club.open, 60_000);
afterAll(async () => {
  try {
    await club.scrub();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

const LONG = 90_000;
const A_GAME_WAITS = stillToSettle([], true);
const AFTER_15 = { Ann: "343434343433333...", Bea: "434343434344444..." };
/** Step 4: they played on, and Bea's 3s beat Ann's 4s on 16, 17 and 18. */
const ALL_18 = { Ann: "343434343433333444", Bea: "434343434344444333" };
const NOTHING_OWED = { gamesWait: false, lines: [], stands: {} };

/** FIXTURE, asked once: the cards are the ones the sums were worked from. */
function theCardsAreTheOnesWorked(): void {
  const won = (mine: string, theirs: string) => [...mine].filter((strokes, hole) => strokes !== "." && strokes < theirs[hole]).length;
  expect([won(AFTER_15.Ann, AFTER_15.Bea), won(AFTER_15.Bea, AFTER_15.Ann)], "fixture: after 15, 10 skins to Ann and 5 to Bea").toEqual([10, 5]);
  expect([won(ALL_18.Ann, ALL_18.Bea), won(ALL_18.Bea, ALL_18.Ann)], "fixture: played out, 10 skins to Ann and 8 to Bea").toEqual([10, 8]);
}

/** The steps, each pressed as the person who would, each checked as it is taken. */
const open = () => rows.casualMatch({ holes: "ABABABABABAAAAA...", cards: AFTER_15 });
async function finished(): Promise<FinishRound> {
  const r = await open();
  expect(await rows.finish(r), "step 1: the tick asked or refused on even holes").toMatchObject({ ok: true });
  return r;
}
async function paid(): Promise<FinishRound> {
  const r = await finished();
  expect(await rows.paid(r, "Bea", "Ann", 300), "step 2: Bea's $3.00 was not taken").toEqual({ ok: true });
  return r;
}
async function unticked(): Promise<FinishRound> {
  const r = await paid();
  expect(await rows.untick(r), "step 3: the untick asked or refused").toMatchObject({ ok: true });
  expect(await rows.closedAt(r), "step 3: the round is still finished").toBeNull();
  return r;
}
async function playedOut(): Promise<FinishRound> {
  const r = await unticked();
  await rows.setCards(r.e, r.matchId, ALL_18);
  return r;
}

describe("the Treasurer's six steps, on the round's money card and on the settle-up", () => {
  it("step 0, open after 15: no handover, not square, a game is said to wait; nothing is owed", async () => {
    theCardsAreTheOnesWorked();
    const r = await open();
    const card = await rows.moneyCard(r);
    expect([card.handovers, card.square, card.waits]).toEqual([[], false, A_GAME_WAITS]);
    expect(await rows.settleUp(r)).toEqual({ gamesWait: true, lines: [], stands: {} });
  }, LONG);

  it("step 1, finished: Bea pays Ann $3.00 on the card; one line, Bea to Ann $3.00, asked in full", async () => {
    const r = await finished();
    const card = await rows.moneyCard(r);
    expect([card.handovers, card.square, card.waits]).toEqual([["Bea pays Ann $3.00"], false, ""]);
    expect(await rows.settleUp(r), "18.00 over 15 skins is 1.20: Ann 12.00 less 9.00, Bea 6.00 less 9.00").toEqual({ gamesWait: false, lines: ["Bea>Ann 300 waits 0"], stands: { Ann: [300, 0], Bea: [-300, 0] } });
    expect(await rows.moneyOf(r, "Ann")).toContain("You're owed $3.00");
    const beas = await rows.moneyOf(r, "Bea");
    expect(beas, beas).toContain("You owe");
    expect(beas, beas).toContain("$3.00");
  }, LONG);

  it("step 2, the payment recorded: Everyone's square on the card; no line, and one payment in the record", async () => {
    const r = await paid();
    const card = await rows.moneyCard(r);
    expect([card.handovers, card.square, card.waits], "3.00 owed, 3.00 paid").toEqual([[], true, ""]);
    expect(await rows.settleUp(r)).toEqual(NOTHING_OWED);
    expect((await rows.payments(r)).length).toBe(1);
  }, LONG);

  it("THE FIRST HARD CASE, step 3, unticked: the pot is among the games that wait, so the line back, Ann to Bea $3.00, waits whole and is never asked", async () => {
    const r = await unticked();
    const settle = await rows.settleUp(r);
    expect(settle.gamesWait, "after the untick the casual round's pot is not a game that waits").toBe(true);
    expect(settle.lines, "Bea paid 3.00 against a pot that now counts as nothing: the line runs back, and min(3.00 line, 3.00 held) waits").toEqual(["Ann>Bea 300 waits 300"]);
    expect(settle.stands, "Ann holds Bea's 3.00 and is asked for none of it").toEqual({ Ann: [-300, 300], Bea: [300, 300] });
  }, LONG);

  it("step 3 on the round's card: the sentence again, no handover, and not Everyone's square", async () => {
    const r = await unticked();
    const card = await rows.moneyCard(r);
    expect(card.handovers, "a handover is printed on a round that is open again").toEqual([]);
    expect(card.square, "Everyone's square, while Ann holds $3.00 of Bea's and the pot waits").toBe(false);
    expect(card.waits).toBe(A_GAME_WAITS);
  }, LONG);

  it("step 3, the payment stays and the line takes no press: a press on it by Ann is refused in words, and nothing is recorded", async () => {
    const r = await unticked();
    const before = await rows.payments(r);
    expect(before.length, "the untick removed the payment: it is a fact and stays").toBe(1);
    const refused = "Not recorded. $3.00 from Ann to Bea waits for a game that is not final yet. It is worked out when the game is final.";
    const anns = await rows.paid(r, "Ann", "Bea", 300);
    expect([anns.ok, rows.bare(anns.error ?? "")]).toEqual([false, refused]);
    expect(await rows.payments(r), "a refused press wrote or changed a payment").toEqual(before);
  }, LONG);

  it("step 3 in words: Ann reads that Bea has paid her and there is nothing to hand back now, Bea that it is counted when the game is final, and the ledger that the line waits", async () => {
    const r = await unticked();
    const anns = await rows.moneyOf(r, "Ann");
    expect(anns, anns).toContain("Bea has paid you $3.00");
    expect(anns, anns).toContain("Nothing to hand back now.");
    expect(anns, anns).toContain("$3.00 waits for a game");
    expect(anns, `Ann is called square or told she owes while the line waits: ${anns}`).not.toMatch(/You're square(?! so far)|You owe \$3\.00/);
    const beas = await rows.moneyOf(r, "Bea");
    expect(beas, beas).toContain("You have paid Ann $3.00");
    expect(beas, beas).toContain("It is counted when the game is final.");
    const { ledger } = await drawn.pages(r);
    expect(ledger, ledger).toContain(LINE_WAITS);
  }, LONG);

  it("step 3b, ticked again on the same cards: Everyone's square, no line, and the payment is the row it was", async () => {
    const r = await unticked();
    const before = await rows.payments(r);
    expect(await rows.finish(r), "the second tick asked or refused on the same even holes").toMatchObject({ ok: true });
    const card = await rows.moneyCard(r);
    expect([card.handovers, card.square, card.waits], "+3.00 and -3.00 again, and 3.00 paid").toEqual([[], true, ""]);
    expect(await rows.settleUp(r)).toEqual(NOTHING_OWED);
    expect(await rows.payments(r), "the payment row changed across an untick and a tick").toEqual(before);
    expect((await rows.stands(r)).standing, "the figure of the second finish is not the figure of the first").toEqual({ Ann: 300, Bea: -300 });
  }, LONG);

  it("step 4, instead 16 to 18 are played and Bea wins them: the round finishes itself, Ann pays Bea $2.00, asked in full, and nothing waits", async () => {
    const r = await playedOut();
    expect(await rows.closedAt(r), "fixture: nobody ticked it; every hole is in").toBeNull();
    expect((await rows.stands(r)).standing, "18.00 over 18 skins is 1.00: Ann 10.00 less 9.00, Bea 8.00 less 9.00").toEqual({ Ann: 100, Bea: -100 });
    const card = await rows.moneyCard(r);
    expect([card.handovers, card.square, card.waits], "Bea paid 3.00 and owes 1.00: 2.00 comes back").toEqual([["Ann pays Bea $2.00"], false, ""]);
    expect(await rows.settleUp(r)).toEqual({ gamesWait: false, lines: ["Ann>Bea 200 waits 0"], stands: { Ann: [-200, 0], Bea: [200, 0] } });
  }, LONG);

  it("step 5, Ann's $2.00 recorded: Everyone's square, no line, and both payments are in the record, $3.00 and $2.00", async () => {
    const r = await playedOut();
    const first = await rows.payments(r);
    expect(await rows.paid(r, "Ann", "Bea", 200), "the $2.00 that is asked in full was not taken").toEqual({ ok: true });
    const card = await rows.moneyCard(r);
    expect([card.handovers, card.square, card.waits], "Bea out 3.00, in 2.00; Ann in 3.00, out 2.00").toEqual([[], true, ""]);
    expect(await rows.settleUp(r)).toEqual(NOTHING_OWED);
    const record = await rows.payments(r);
    expect(record.map((row) => (JSON.parse(row) as { cents: number }).cents), "a payment was removed or merged").toEqual([300, 200]);
    expect(record[0], "the first payment was rewritten by the second").toBe(first[0]);
  }, LONG);
});

describe("CONTROL: with no payment recorded, an untick leaves nothing to run back", () => {
  it("finished and unticked with nothing paid: the pot waits, and there is no line at all", async () => {
    const r = await finished();
    expect(await rows.untick(r)).toMatchObject({ ok: true });
    expect(await rows.settleUp(r)).toEqual({ gamesWait: true, lines: [], stands: {} });
  }, LONG);
});
